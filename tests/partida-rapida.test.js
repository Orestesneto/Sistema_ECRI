const assert = require('node:assert/strict');
const test = require('node:test');

const arquivo = require.resolve('../backend/config/database');
const caminhoPg = require.resolve('pg', { paths: [require('node:path').dirname(arquivo)] });

// Banco simulado: só anota as consultas e guarda a versão das tabelas.
async function partir(estado) {
  const consultas = [];
  class Pool {
    async query(texto, valores) {
      consultas.push(texto);
      if (/SELECT valor FROM configuracoes/.test(texto)) {
        if (estado.erro) throw Object.assign(new Error('falhou'), { code: estado.erro });
        return { rows: estado.versao ? [{ valor: estado.versao }] : [], rowCount: 0 };
      }
      if (/INSERT INTO configuracoes/.test(texto)) [estado.versao] = valores;
      return { rows: /^\s*SELECT id/.test(texto) ? [{ id: 1 }] : [], rowCount: 0 };
    }
  }
  require.cache[caminhoPg] = { id: caminhoPg, filename: caminhoPg, loaded: true, exports: { Pool } };
  delete require.cache[arquivo];
  await require(arquivo).initDb();
  return consultas;
}

test('partida confere as tabelas só quando a versão muda', async t => {
  const anterior = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgres://teste/x?sslmode=disable';
  t.after(() => {
    if (anterior === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = anterior;
    delete require.cache[arquivo];
    delete require.cache[caminhoPg];
  });

  const estado = { erro: '42P01' };
  assert.ok((await partir(estado)).length > 50, 'banco novo cria tudo');
  delete estado.erro;

  const rapida = await partir(estado);
  assert.equal(rapida.length, 2);
  assert.match(rapida[1], /DELETE FROM pagamentos/, 'a limpeza de taxas duplicadas continua em toda partida');

  estado.versao = 'antiga';
  assert.ok((await partir(estado)).length > 50, 'versão diferente confere tudo de novo');

  estado.erro = '08006';
  await assert.rejects(partir(estado), /falhou/, 'falha de conexão não é confundida com banco novo');
});
