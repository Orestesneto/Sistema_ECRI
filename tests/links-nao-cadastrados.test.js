const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fonte = fs.readFileSync('frontend/js/dirigentes.js', 'utf8');

test('lista protegida inclui apenas externos escalados sem cadastro existente', async () => {
  const rota = fs.readFileSync('backend/routes/coordenador.js', 'utf8');
  let handler;
  let perfis;
  const contexto = {
    router: { get: (url, token, perfil, acao) => { handler = acao; } },
    verificarToken: () => {}, verificarPerfil: valores => { perfis = valores; },
    database: { all: async sql => sql.includes('FROM usuarios')
      ? [{ cpf: '12345678900', nome_completo: 'CADASTRADO' }]
      : [
        { id: 1, cpf: '12345678900', equipe: 'Escrita' },
        { id: 2, equipe: 'SEM EQUIPE' },
        { id: 3, equipe: '   ' },
        { id: 4, nome_completo: 'SEM CADASTRO', equipe: 'Escrita' }
      ] },
    equipeSemEquipe: equipe => equipe.trim().toUpperCase() === 'SEM EQUIPE',
    filtrarExternosJaCadastrados: require('../backend/utils/cadastroParticipantes').filtrarExternosJaCadastrados,
    gerarTokenConfirmacao: pessoa => `token-${pessoa.tipo_cadastro}-${pessoa.id}`,
    obterBaseUrl: () => 'https://sistema-ecri.vercel.app', encodeURIComponent, console
  };
  vm.createContext(contexto);
  vm.runInContext(rota.slice(rota.indexOf("router.get('/nao-cadastrados-escalados'"), rota.indexOf("router.get('/participantes-equipe'")), contexto);
  assert.equal(perfis.join(','), 'equipe_dirigente');
  let resultado;
  await handler({}, { json: dados => { resultado = dados; } });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].id, 4);
  assert.match(resultado[0].link_confirmacao_whatsapp, /confirmacao\.html\?token=token-externo-4$/);
  assert.equal('cpf' in resultado[0], false);
});

function funcao(inicio, fim, contexto = {}) {
  vm.createContext(contexto);
  vm.runInContext(fonte.slice(fonte.indexOf(inicio), fonte.indexOf(fim, fonte.indexOf(inicio))), contexto);
  return contexto;
}

test('salva a mensagem no servidor e recupera ao reabrir o modal', async () => {
  const elementos = {
    mensagemLinksNaoCadastrados: { value: 'Olá [NOME], equipe [EQUIPE]: [LINK]', defaultValue: 'Padrão' },
    btnSalvarMensagemNaoCadastrados: {}, statusMensagemNaoCadastrados: {}
  };
  let salva = '';
  const c = funcao('async function carregarMensagemNaoCadastrados', 'async function abrirModalLinksNaoCadastrados', {
    API_URL: '/api', getHeaders: () => ({}),
    document: { getElementById: id => elementos[id] },
    fetch: async (url, opcoes) => {
      if (opcoes.method === 'PUT') salva = JSON.parse(opcoes.body).mensagem;
      return { ok: true, json: async () => ({ mensagem: salva }) };
    }
  });
  await c.salvarMensagemNaoCadastrados();
  assert.equal(salva, 'Olá [NOME], equipe [EQUIPE]: [LINK]');
  elementos.mensagemLinksNaoCadastrados.value = 'Texto alterado sem salvar';
  await c.carregarMensagemNaoCadastrados();
  assert.equal(elementos.mensagemLinksNaoCadastrados.value, salva);
  assert.equal(elementos.btnSalvarMensagemNaoCadastrados.disabled, false);
});

test('contatos aceitam DDD 55, código do Brasil, formatação e casal', () => {
  const c = funcao('function obterContatosLinkNaoCadastrado', 'async function abrirModalLinksNaoCadastrados');
  assert.equal(c.obterContatosLinkNaoCadastrado('(55) 99999-9999')[0].telefone, '55999999999');
  assert.equal(c.obterContatosLinkNaoCadastrado('+55 (83) 99999-9999')[0].telefone, '83999999999');
  assert.equal(c.obterContatosLinkNaoCadastrado('Esposa: 83999999999 | Marido: 8388888888').length, 2);
  assert.equal(c.obterContatosLinkNaoCadastrado('inválido').length, 0);
});

for (const [plataforma, ua, prefixo] of [
  ['Android Chrome', 'Mozilla Android Chrome Mobile', 'whatsapp://send?'],
  ['Android WebView', 'Mozilla Android wv', 'whatsapp://send?'],
  ['Safari iOS', 'Mozilla iPhone Safari', 'https://wa.me/'],
  ['desktop', 'Mozilla Windows Chrome', 'https://wa.me/']
]) {
  test(`abertura de WhatsApp em ${plataforma}`, () => {
    const c = funcao('function montarUrlAberturaWhatsAppDirigente', 'function fecharJanelaWhatsAppPendenteDirigente', {
      navigator: { userAgent: ua }, window: { location: { href: 'https://sistema-ecri.vercel.app' } }, URL, URLSearchParams
    });
    assert.ok(c.montarUrlAberturaWhatsAppDirigente('https://wa.me/5583999999999?text=Participa%C3%A7%C3%A3o').startsWith(prefixo));
  });
}

test('envio usa link já preparado e mantém gesto do usuário', () => {
  const pessoa = { id: 8, telefone: '83999999999', link_confirmacao_whatsapp: 'https://example.com/link' };
  let enviado;
  const c = funcao('function enviarLinkNaoCadastrado', 'async function enviarLinkConfirmacaoModalEscalar', {
    linksNaoCadastradosCache: [pessoa],
    document: { getElementById: () => ({ value: 'Olá [NOME], [LINK] — [EQUIPE]' }) },
    obterContatosLinkNaoCadastrado: () => [{ telefone: pessoa.telefone }],
    enviarLinkConfirmacaoParticipanteDirigente: (...args) => { enviado = args; }
  });
  c.enviarLinkNaoCadastrado(0, 0);
  assert.equal(enviado[0], 8);
  assert.equal(enviado[1], 'externo');
  assert.equal(enviado[2].link_confirmacao_whatsapp, pessoa.link_confirmacao_whatsapp);
  assert.equal(enviado[4], 'Olá [NOME], [LINK] — [EQUIPE]');
});

test('mensagem substitui todos os campos sem interpretar valores como modelos', () => {
  const c = funcao('function personalizarMensagemParticipacao', 'function enviarLinkConfirmacaoParticipanteDirigente');
  const mensagem = c.personalizarMensagemParticipacao('Olá [NOME]!\n[EQUIPE]\n[LINK]\n[NOME]', {
    nome_completo: 'José $& [LINK]', equipe: 'Escrita', link_confirmacao_whatsapp: 'https://example.com/?a=1&b=2'
  });
  assert.equal(mensagem, 'Olá José $& [LINK]!\nEscrita\nhttps://example.com/?a=1&b=2\nJosé $& [LINK]');
});
