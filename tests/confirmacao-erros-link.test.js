const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function carregar({ erroToken, erroBanco }) {
  const handlers = {};
  const database = {
    get: async () => { throw erroBanco; },
    transaction: async acao => acao()
  };
  const mocks = {
    express: { Router: () => ({ get: (url, h) => { handlers.get = h; }, put: (url, h) => { handlers.put = h; } }) },
    jsonwebtoken: { verify: () => { if (erroToken) throw erroToken; return { tipo: 'externo', id: 1, jti: 'teste' }; } },
    '../config/database': database
  };
  vm.runInNewContext(fs.readFileSync('backend/routes/confirmacao.js', 'utf8'), {
    require: nome => mocks[nome] || {}, module: {}, process, console: { error() {} }
  });
  return handlers;
}

for (const metodo of ['get', 'put']) {
  for (const [caso, opcoes, codigo, motivo] of [
    ['banco indisponível', { erroBanco: new Error('conexão interrompida') }, 500, 'ERRO_CONFIRMACAO'],
    ['expiração real', { erroToken: { name: 'TokenExpiredError' } }, 401, 'LINK_EXPIRADO'],
    ['assinatura inválida', { erroToken: { name: 'JsonWebTokenError' } }, 401, 'LINK_INVALIDO']
  ]) {
    test(`${metodo}: ${caso}`, async () => {
      const handlers = carregar(opcoes);
      const res = { status(c) { this.codigo = c; return this; }, json(d) { this.dados = d; } };
      await handlers[metodo]({ params: { token: 'teste' }, body: {} }, res);
      assert.equal(res.codigo, codigo);
      assert.equal(res.dados.codigo, motivo);
      if (codigo === 500) assert.doesNotMatch(res.dados.erro, /expir|inválido/);
    });
  }
}
