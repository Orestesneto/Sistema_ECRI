const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'ecri-confirmacao-'));
process.env.DATABASE = path.join(pasta, 'teste.db');
delete process.env.DATABASE_URL;
const database = require('../backend/config/database');

test('confirmação atômica: CPF, falhas intermediárias, repetição e concorrência', async t => {
  await database.initDb();
  let handler;
  let falhar = false;
  let tokenAtual;
  const router = { get() {}, put(url, acao) { handler = acao; } };
  const mocks = {
    express: { Router: () => router },
    jsonwebtoken: { verify: () => tokenAtual },
    bcryptjs: { hash: async () => 'hash-teste' },
    '../config/database': database,
    '../utils/movimentoOrigem': { normalizarMovimentoOrigem: x => x, movimentoOrigemValido: () => true, movimentoOrigemCasal: () => false },
    '../utils/cpf': { apenasNumeros: x => String(x || '').replace(/\D/g, ''), cpfValido: () => true },
    '../utils/anoEncontro': { normalizarAnoEncontro: x => x, anoEncontroValido: () => true },
    '../utils/telefone': { normalizarCampoTelefoneContato: x => x, validarTelefoneUnico: async () => ({ valido: true }) },
    '../utils/paroquia': { normalizarParoquia: x => x, paroquiaValida: () => true },
    '../utils/financeiroExternos': require('../backend/utils/financeiroExternos'),
    '../utils/acessoMovimentos': require('../backend/utils/acessoMovimentos'),
    '../utils/foto': { processarFotoPerfil: async () => ({ fotoPerfil: 'foto' }) },
    '../utils/historico': { registrarHistorico: async () => { if (falhar) throw new Error('falha simulada após INSERT'); } }
  };
  const contexto = { require: nome => { if (!(nome in mocks)) throw Error(nome); return mocks[nome]; }, module: {}, process, console: { error() {} } };
  vm.runInNewContext(fs.readFileSync('backend/routes/confirmacao.js', 'utf8'), contexto);
  const body = {
    nome_completo: 'TESTE', nome_cracha: 'TESTE', telefone: '83999999999', paroquia: 'TESTE',
    movimento_origem: 'ECRI', ano_encontro: '2024', toca_instrumento: 'nao', canta: 'nao',
    status: 'confirmado', cpf: '52998224725', data_nascimento: '01012000', foto_perfil: 'foto'
  };
  async function externo(jti) {
    const r = await database.run(`INSERT INTO pessoas_externas (nome_completo, nome_cracha, telefone, movimento_origem, equipe, criado_por) VALUES ('TESTE', 'TESTE', '83999999999', 'ECRI', 'Escrita', 1)`);
    tokenAtual = { id: r.lastID, tipo: 'externo', jti };
    return r.lastID;
  }
  async function enviar() {
    const resposta = { codigo: 200, status(c) { this.codigo = c; return this; }, json(d) { this.dados = d; } };
    await handler({ params: { token: 'teste' }, body }, resposta);
    return resposta;
  }
  try {
    await t.test('falha após inserir não deixa cadastro parcial nem consome link', async () => {
      const id = await externo('falha');
      falhar = true;
      assert.equal((await enviar()).codigo, 500);
      assert.equal(await database.get('SELECT id FROM usuarios WHERE cpf = ?', [body.cpf]), undefined);
      assert.ok(await database.get('SELECT id FROM pessoas_externas WHERE id = ?', [id]));
      assert.equal(await database.get('SELECT jti FROM tokens_confirmacao_utilizados WHERE jti = ?', ['falha']), undefined);
      falhar = false;
    });
    await t.test('duas requisições simultâneas geram um cadastro e respondem sucesso', async () => {
      const id = await externo('concorrente');
      await database.run('INSERT INTO pagamentos_externos (pessoa_externa_id, valor) VALUES (?, 100)', [id]);
      const respostas = await Promise.all([enviar(), enviar()]);
      assert.deepEqual(respostas.map(r => r.codigo), [200, 200]);
      assert.equal((await database.get('SELECT COUNT(*) AS total FROM usuarios WHERE cpf = ?', [body.cpf])).total, 1);
      const origem = await database.get('SELECT cpf, status FROM pessoas_externas WHERE id = ?', [id]);
      assert.equal(origem.cpf, body.cpf);
      assert.equal(origem.status, 'confirmado');
      const pagos = await database.all('SELECT p.valor FROM pagamentos p JOIN usuarios u ON u.id = p.usuario_id WHERE u.cpf = ?', [body.cpf]);
      assert.deepEqual(pagos.map(p => p.valor), [100], 'pagamento segue para o novo cadastro, uma vez só');
      assert.equal(await database.get('SELECT id FROM pagamentos_externos WHERE pessoa_externa_id = ?', [id]), undefined);
      assert.equal((await enviar()).dados.confirmacao_concluida, true);
    });
    await t.test('CPF de outro cadastro é rejeitado sem gravar alterações', async () => {
      const id = await externo('cpf-repetido');
      assert.equal((await enviar()).codigo, 400);
      assert.equal((await database.get('SELECT COUNT(*) AS total FROM usuarios WHERE cpf = ?', [body.cpf])).total, 1);
      assert.ok(await database.get('SELECT id FROM pessoas_externas WHERE id = ?', [id]));
    });
  } finally {
    await new Promise(resolve => database.db.close(resolve));
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});
