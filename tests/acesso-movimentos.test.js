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
const { filtroPessoasVisiveis, migrarCadastrosParaEcri } = require('../backend/utils/acessoMovimentos');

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

  await t.test('antes da migração ninguém fica visível', async () => {
    assert.deepEqual(await visiveis('ECRI'), []);
  });

  await t.test('migração vincula todos ao ECRI e pode ser repetida', async () => {
    const esperado = { cadastros: 12, origens: 12, participacoes: 12 };
    assert.deepEqual(await migrarCadastrosParaEcri(database), esperado);
    assert.deepEqual(await migrarCadastrosParaEcri(database), esperado);
  });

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
    await migrarCadastrosParaEcri(database);
    assert.deepEqual(await visiveis('ECC'), ['ECC', 'EJC'], 'origem manual foi preservada');
  });

  await t.test('correção da origem no cadastro retira o acesso antigo', async () => {
    await database.run("UPDATE usuarios SET movimento_origem = 'EC' WHERE nome_completo = 'ECC'");
    await migrarCadastrosParaEcri(database);
    assert.deepEqual(await visiveis('ECC'), ['EJC']);
  });

  await t.test('status em outro movimento não altera o do ECRI', async () => {
    const { id } = await database.get("SELECT id FROM usuarios WHERE nome_completo = 'EC'");
    await database.run("INSERT INTO movimento_participacoes (usuario_id, movimento, status) VALUES (?, 'EC', 'pendente')", [id]);
    await migrarCadastrosParaEcri(database);
    const linhas = await database.all('SELECT movimento, status FROM movimento_participacoes WHERE usuario_id = ? ORDER BY movimento', [id]);
    assert.deepEqual(linhas.map(l => [l.movimento, l.status]), [['EC', 'pendente'], ['ECRI', 'confirmado']]);
  });
});
