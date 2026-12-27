const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'ecri-movimentos-'));
process.env.DATABASE = path.join(pasta, 'teste.db');
process.env.SKIP_DB_SEED = '1';
if (!process.env.TESTE_POSTGRES) delete process.env.DATABASE_URL;
const database = require('../backend/config/database');
const { filtroPessoasVisiveis, transferirVinculosParaUsuario } = require('../backend/utils/acessoMovimentos');

const JOVENS = 'JOVENS EJC CASADOS';
const ORIGENS = ['EC', 'EJC', 'ECC', JOVENS, 'ECRI', 'EAC'];

async function visiveis(movimento, tipo = 'usuario') {
  const filtro = filtroPessoasVisiveis(movimento, tipo, 'p');
  const tabela = tipo === 'usuario' ? 'usuarios' : 'pessoas_externas';
  const linhas = await database.all(`SELECT p.nome_completo AS nome FROM ${tabela} p WHERE ${filtro.sql}`, filtro.params);
  return linhas.map(linha => linha.nome).sort();
}

test('acesso aos cadastros compartilhados por movimento', async t => {
  await database.initDb();
  for (const origem of ORIGENS) {
    const { lastID } = await database.run(
      `INSERT INTO usuarios (email, senha, nome_completo, nome_cracha, telefone, movimento_origem, status, equipe)
       VALUES (?, 'x', ?, 'X', '83999999999', ?, 'confirmado', 'Escrita')`, [`${origem}@teste`, origem, origem]
    );
    await database.run(
      `INSERT INTO pessoas_externas (nome_completo, nome_cracha, telefone, movimento_origem, equipe, criado_por)
       VALUES (?, 'X', '83999999999', ?, 'Escrita', ?)`, [origem, origem, lastID]
    );
  }

  const regras = {
    ECC: ['ECC'],
    EC: ['EC', 'ECC'],
    EJC: ['ECC', 'EJC'],
    ECRI: [...ORIGENS].sort(),
    EAC: ['EAC', 'EC', 'ECC', 'EJC', JOVENS].sort(),
    DESCONHECIDO: []
  };
  for (const [movimento, esperado] of Object.entries(regras)) {
    await t.test(`${movimento} vê somente o permitido`, async () => {
      assert.deepEqual(await visiveis(movimento), esperado);
      assert.deepEqual(await visiveis(movimento, 'externo'), esperado);
    });
  }

  await t.test('quem fez EJC e depois ECC aparece uma vez, também para o ECC', async () => {
    const pessoa = await database.get("SELECT id FROM usuarios WHERE nome_completo = 'EJC'");
    await database.run("INSERT INTO pessoa_movimentos (usuario_id, movimento) VALUES (?, 'ECC')", [pessoa.id]);
    assert.deepEqual(await visiveis('ECC'), ['ECC', 'EJC']);
    assert.deepEqual(await visiveis('EJC'), ['ECC', 'EJC']);
  });

  await t.test('correção da origem no cadastro vale na hora', async () => {
    await database.run("UPDATE usuarios SET movimento_origem = 'EC' WHERE nome_completo = 'ECC'");
    assert.deepEqual(await visiveis('ECC'), ['EJC']);
  });

  await t.test('regra removida não volta quando o sistema reinicia', async () => {
    await database.run("DELETE FROM movimento_acessos WHERE movimento = 'EC' AND origem_visivel = 'ECC'");
    const { criarTabelasMovimentos } = require('../backend/utils/acessoMovimentos');
    await criarTabelasMovimentos({ executar: database.run, obter: database.get, usingPostgres: database.usingPostgres });
    assert.deepEqual(await visiveis('EC', 'externo'), ['EC']);
  });

  await t.test('vínculos acompanham quem deixa de ser externo', async () => {
    const externo = await database.get("SELECT id FROM pessoas_externas WHERE nome_completo = 'EAC'");
    const usuario = await database.get("SELECT id FROM usuarios WHERE nome_completo = 'EAC'");
    await database.run("INSERT INTO movimento_participacoes (pessoa_externa_id, movimento, status) VALUES (?, 'EAC', 'confirmado')", [externo.id]);
    await transferirVinculosParaUsuario(database, externo.id, usuario.id);
    const vinculo = await database.get("SELECT usuario_id, status FROM movimento_participacoes WHERE movimento = 'EAC'");
    assert.deepEqual([vinculo.usuario_id, vinculo.status], [usuario.id, 'confirmado']);
  });
});
