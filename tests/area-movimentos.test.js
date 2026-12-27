const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
process.env.DATABASE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ecri-area-')), 'teste.db');
process.env.SKIP_DB_SEED = '1';
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.DEV_USUARIO = 'dev';
process.env.DEV_SENHA = 'dev-teste';
if (!process.env.TESTE_POSTGRES) delete process.env.DATABASE_URL;
const app = require('../backend/server');
const database = require('../backend/config/database');

const CPF = '52998224725';
const NASCIMENTO = '15031980';
let base;

async function api(caminho, { token, metodo = 'GET', dados } = {}) {
  const resposta = await fetch(`${base}/api${caminho}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: dados && JSON.stringify(dados)
  });
  return { status: resposta.status, corpo: await resposta.json() };
}

async function criarUsuario(nome, movimento, telefone, extra = {}) {
  const { lastID } = await database.run(
    `INSERT INTO usuarios (email, senha, nome_completo, nome_cracha, telefone, paroquia, movimento_origem, cpf, perfil, status, equipe, restricao_medica)
     VALUES (?, ?, ?, 'X', ?, 'GUIA', ?, ?, ?, 'confirmado', 'Escrita', 'asma')`,
    [`${nome}@teste`, await bcrypt.hash(NASCIMENTO, 4), nome, telefone, movimento, extra.cpf || null, extra.perfil || 'equipista']
  );
  return lastID;
}

test('área dos movimentos', async t => {
  await database.initDb();
  const servidor = app.listen(0);
  await new Promise(resolve => servidor.once('listening', resolve));
  base = `http://127.0.0.1:${servidor.address().port}`;
  t.after(() => { servidor.closeAllConnections(); servidor.close(); });

  const dirigente = await criarUsuario('DIRIGENTE', 'ECC', '83900000001', { cpf: CPF });
  const casal = await criarUsuario('CASAL', 'ECC', '83900000002');
  const jovem = await criarUsuario('JOVEM', 'EJC', '83900000003');
  const admin = await criarUsuario('ADMIN ECRI', 'ECRI', '83900000004', { perfil: 'equipe_dirigente' });
  const tokenEcri = jwt.sign({ id: admin, perfil: 'equipe_dirigente' }, process.env.JWT_SECRET);
  const dev = (await api('/desenvolvimento/login', { metodo: 'POST', dados: { usuario: 'dev', senha: 'dev-teste' } })).corpo.token;
  const liberar = movimento => api('/desenvolvimento/movimentos/dirigentes', { token: dev, metodo: 'POST', dados: { cpf: CPF, movimento } });
  const entrar = (movimento, data = NASCIMENTO, cpf = CPF) => api('/movimentos/login', { metodo: 'POST', dados: { cpf, movimento, data_nascimento: data } });
  let token;

  await t.test('entra com CPF e data de nascimento só no movimento liberado', async () => {
    assert.equal((await entrar('ECC')).status, 401, 'ainda não liberado');
    assert.equal((await liberar('ECRI')).status, 400);
    assert.equal((await liberar('ECC')).status, 201);
    assert.equal((await entrar('ECC', '01012000')).status, 401);
    assert.equal((await entrar('ECC', '')).status, 401);
    assert.equal((await entrar('EJC')).status, 401);
    assert.equal((await entrar('ECRI')).status, 401);
    const { status, corpo } = await entrar('ecc', '15/03/1980', '529.982.247-25');
    assert.equal(status, 200);
    token = corpo.token;
  });

  await t.test('sessões do ECRI e dos movimentos não se misturam', async () => {
    for (const caminho of ['/dirigentes/usuarios', '/coordenador/reunioes', '/equipista/perfil', '/notificacoes',
      '/almoxarifado/itens', '/desenvolvimento/carografo']) {
      const { status } = await api(caminho, { token });
      assert.ok([401, 403].includes(status), `${caminho} respondeu ${status}`);
    }
    assert.ok([401, 403].includes((await fetch(`${base}/api/fotos/usuario/${jovem}?token=${token}`)).status));
    assert.equal((await api('/dirigentes/usuarios', { token: tokenEcri })).status, 200);
    assert.equal((await api('/movimentos/pessoas', { token: tokenEcri })).status, 401);
    assert.equal((await api('/movimentos/pessoas')).status, 401);
  });

  await t.test('lista só o permitido, sem CPF nem dados de saúde', async () => {
    const { corpo } = await api('/movimentos/pessoas', { token });
    assert.deepEqual(corpo.map(p => p.nome_completo), ['CASAL', 'DIRIGENTE']);
    assert.ok(corpo.every(p => !('cpf' in p) && !('restricao_medica' in p)));
  });

  await t.test('pessoa fora do alcance responde 404 em todas as rotas', async () => {
    for (const [acao, metodo] of [['contato', 'PUT'], ['participacao', 'PUT'], ['restricoes', 'GET']]) {
      const dados = metodo === 'PUT' ? { status: 'confirmado', telefone: '83911111111', paroquia: 'X' } : undefined;
      assert.equal((await api(`/movimentos/pessoas/usuario/${jovem}/${acao}`, { token, metodo, dados })).status, 404);
      assert.equal((await api(`/movimentos/pessoas/constructor/${jovem}/${acao}`, { token, metodo, dados })).status, 404);
    }
  });

  await t.test('participação não altera o ECRI e libera restrições só ao confirmar', async () => {
    const url = `/movimentos/pessoas/usuario/${casal}`;
    assert.equal((await api(`${url}/restricoes`, { token })).status, 403);
    assert.equal((await api(`${url}/participacao`, { token, metodo: 'PUT', dados: { status: 'confirmado', equipe: 'Inexistente' } })).status, 400);
    assert.equal((await api(`${url}/participacao`, { token, metodo: 'PUT', dados: { status: 'confirmado', equipe: 'Bandinha' } })).status, 200);
    assert.equal((await api(`${url}/restricoes`, { token })).corpo.restricao_medica, 'asma');
    assert.equal((await database.get('SELECT equipe FROM usuarios WHERE id = ?', [casal])).equipe, 'Escrita');
  });

  await t.test('dirigente pode mudar a própria participação sem perder o acesso', async () => {
    const resposta = await api(`/movimentos/pessoas/usuario/${dirigente}/participacao`, { token, metodo: 'PUT', dados: { status: 'pendente' } });
    assert.equal(resposta.status, 200);
    assert.equal((await api('/movimentos/sessao', { token })).status, 200);
  });

  await t.test('contato compartilhado: histórico e sem revelar nome de outro cadastro', async () => {
    const editar = telefone => api(`/movimentos/pessoas/usuario/${casal}/contato`, { token, metodo: 'PUT', dados: { telefone, paroquia: 'Guia' } });
    const duplicado = await editar('83900000003');
    assert.equal(duplicado.status, 400);
    assert.doesNotMatch(duplicado.corpo.erro, /JOVEM/);
    assert.equal((await editar('83955555555')).status, 200);
    assert.equal((await database.get('SELECT telefone FROM usuarios WHERE id = ?', [casal])).telefone, '83955555555');
    const { detalhes } = await database.get("SELECT detalhes FROM historico WHERE acao = 'contato_editado_por_movimento'");
    assert.equal(JSON.parse(detalhes).antes.telefone, '83900000002');
  });

  await t.test('configurações ficam isoladas por movimento', async () => {
    const dados = { nome_encontro: 'ECC 2027', valor_taxa: '80,50', valor_blusa: '40', equipes: ['Bandinha', 'Cozinha'] };
    const salvar = extra => api('/movimentos/configuracoes', { token, metodo: 'PUT', dados: { ...dados, ...extra } });
    assert.equal((await salvar({ equipes: ['Cozinha'] })).status, 400, 'equipe em uso não pode sair');
    assert.equal((await salvar({ valor_taxa: '' })).status, 400);
    assert.deepEqual((await salvar()).corpo, { ...dados, valor_taxa: 80.5, valor_blusa: 40 });

    await liberar('EC');
    const tokenEc = (await entrar('EC')).corpo.token;
    assert.equal((await api('/movimentos/sessao', { token: tokenEc })).corpo.configuracoes.nome_encontro, 'EC');
    const vistaEc = (await api('/movimentos/pessoas', { token: tokenEc })).corpo.find(p => p.id === casal);
    assert.deepEqual([vistaEc.status, vistaEc.equipe], ['', ''], 'situação no ECC não aparece para o EC');
  });

  await t.test('EAC cadastra pessoas e só quem pode as vê', async () => {
    await liberar('EAC');
    const tokenEac = (await entrar('EAC')).corpo.token;
    const cadastrar = (quem, extra) => api('/movimentos/pessoas', {
      token: quem, metodo: 'POST',
      dados: { nome_completo: 'adolescente  teste', telefone: '83944444444', paroquia: 'Guia', ano_encontro: '2025', movimento_origem: 'ECC', ...extra }
    });
    assert.equal((await cadastrar(tokenEac, { nome_completo: 'SO' })).status, 400);
    assert.equal((await cadastrar(tokenEac, { ano_encontro: '' })).status, 400);
    const { status, corpo } = await cadastrar(tokenEac);
    assert.equal(status, 201);
    assert.deepEqual([corpo.nome_completo, corpo.movimento_origem], ['ADOLESCENTE TESTE', 'EAC']);
    assert.equal((await cadastrar(tokenEac)).status, 400, 'telefone repetido');
    assert.equal((await cadastrar(token, { telefone: '83933333333' })).status, 400, 'ECC exige casal');

    const ve = async quem => (await api('/movimentos/pessoas', { token: quem })).corpo.some(p => p.nome_completo === 'ADOLESCENTE TESTE');
    assert.equal(await ve(tokenEac), true);
    assert.equal(await ve(token), false);
    const participacao = await api(`/movimentos/pessoas/externo/${corpo.id}/participacao`, { token: tokenEac, metodo: 'PUT', dados: { status: 'confirmado' } });
    assert.equal(participacao.status, 200);
    const ecri = (await api('/dirigentes/pessoas-externas', { token: tokenEcri })).corpo;
    assert.ok(ecri.some(p => p.nome_completo === 'ADOLESCENTE TESTE'));
  });

  await t.test('cadastro público aceita EAC, com taxa de jovem', async () => {
    const { movimentoOrigemValido } = require('../backend/utils/movimentoOrigem');
    const { obterTaxasPorMovimento } = require('../backend/utils/precoTaxa');
    assert.equal(movimentoOrigemValido('eac'), true);
    const taxas = await obterTaxasPorMovimento(database);
    assert.equal(taxas.EAC, taxas.EJC);
  });

  await t.test('ECRI não exclui quem é usado por outro movimento', async () => {
    const excluir = (caminho, quem) => api(caminho, { token: quem, metodo: 'DELETE' });
    assert.equal((await excluir(`/dirigentes/usuarios/${casal}`, tokenEcri)).status, 409);
    assert.equal((await excluir(`/desenvolvimento/usuarios/${casal}`, dev)).status, 409);
    assert.equal((await excluir(`/dirigentes/usuarios/${jovem}`, tokenEcri)).status, 200);
  });

  await t.test('remover o acesso derruba a sessão na hora', async () => {
    assert.equal((await api(`/desenvolvimento/movimentos/dirigentes/ECC/${dirigente}`, { token: dev, metodo: 'DELETE' })).status, 200);
    assert.equal((await api('/movimentos/pessoas', { token })).status, 401);
  });

  await t.test('cinco datas erradas bloqueiam a conta', async () => {
    for (let i = 0; i < 5; i += 1) assert.equal((await entrar('EC', '01011900')).status, 401);
    assert.equal((await entrar('EC')).status, 429);
  });
});
