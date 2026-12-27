const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('bloqueia segundo toque durante processamento da foto e libera após falha', async () => {
  const fonte = fs.readFileSync('frontend/js/confirmacao.js', 'utf8');
  let submit;
  let rejeitarFoto;
  let conversoes = 0;
  const botao = { disabled: false };
  const contexto = {
    document: { getElementById: id => id === 'formConfirmacao'
      ? { addEventListener: (evento, handler) => { submit = handler; } }
      : id === 'btnEnviarConfirmacao' ? botao : { files: [{ size: 100 }] } },
    fotoPerfilAtualConfirmacao: '', fotoPerfilTipoAceito: () => true,
    TAMANHO_MAXIMO_FOTO_BYTES: 1000,
    converterParaBase64: () => { conversoes++; return new Promise((resolve, reject) => { rejeitarFoto = reject; }); },
    mostrarCamposPendentesConfirmacao: () => false,
    mostrarAlerta() {}
  };
  vm.runInNewContext(fonte.slice(fonte.indexOf('let envioConfirmacaoEmAndamento'), fonte.indexOf('function aplicarModoDesistenciaConfirmacao')), contexto);
  const primeira = submit({ preventDefault() {} });
  assert.equal(botao.disabled, true);
  await submit({ preventDefault() {} });
  assert.equal(conversoes, 1);
  rejeitarFoto(new Error('Falha simulada'));
  await primeira;
  assert.equal(botao.disabled, false);
});
