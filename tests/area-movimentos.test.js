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
const CPF_DIRIGENTE = { EC: '86288366757', EAC: '98765432100' };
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
  await criarUsuario('DIRIGENTE EC', 'EC', '83900000011', { cpf: CPF_DIRIGENTE.EC });
  await criarUsuario('DIRIGENTE EAC', 'EAC', '83900000012', { cpf: CPF_DIRIGENTE.EAC });
  const casal = await criarUsuario('CASAL', 'ECC', '83900000002');
  const jovem = await criarUsuario('JOVEM', 'EJC', '83900000003');
  const admin = await criarUsuario('ADMIN ECRI', 'ECRI', '83900000004', { perfil: 'equipe_dirigente' });
  const tokenEcri = jwt.sign({ id: admin, perfil: 'equipe_dirigente' }, process.env.JWT_SECRET);
  const dev = (await api('/desenvolvimento/login', { metodo: 'POST', dados: { usuario: 'dev', senha: 'dev-teste' } })).corpo.token;
  const liberar = async movimento => {
    const { id } = await database.get('SELECT id FROM usuarios WHERE cpf = ?', [CPF_DIRIGENTE[movimento] || CPF]);
    return api('/desenvolvimento/movimentos/dirigentes', { token: dev, metodo: 'POST', dados: { usuario_id: id, movimento } });
  };
  const entrar = (movimento, data = NASCIMENTO, cpf = CPF_DIRIGENTE[movimento] || CPF) => api('/movimentos/login', { metodo: 'POST', dados: { cpf, movimento, data_nascimento: data } });
  let token;

  await t.test('entra com CPF e data de nascimento só no movimento liberado', async () => {
    assert.equal((await entrar('ECC')).status, 401, 'ainda não liberado');
    assert.equal((await liberar('XYZ')).status, 400);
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
    const dados = {
      nome_encontro: 'ECC 2027', valor_blusa: '40', valor_taxa_jovem: '0', valor_taxa_casal: '80,50', equipes: ['Bandinha', 'Cozinha'],
      reuniao_entrega_pastas: true, reuniao_revelacao_equipes: true, parar_pedidos_blusa: true, parar_novos_cadastros: false, parar_pagamentos_mercado_pago: false
    };
    await database.run("INSERT INTO configuracoes (chave, valor) VALUES ('ECC:valor_taxa', '50')");
    const inicial = (await api('/movimentos/sessao', { token })).corpo.configuracoes;
    assert.deepEqual([inicial.valor_taxa_jovem, inicial.valor_taxa_casal], [50, 50], 'aproveita a taxa única antiga');
    assert.deepEqual([inicial.reuniao_entrega_pastas, inicial.reuniao_revelacao_equipes, inicial.parar_novos_cadastros], [true, true, false], 'nada muda até salvar');
    const salvar = extra => api('/movimentos/configuracoes', { token, metodo: 'PUT', dados: { ...dados, ...extra } });
    assert.equal((await salvar({ equipes: ['Cozinha'] })).status, 400, 'equipe em uso não pode sair');
    assert.equal((await salvar({ valor_taxa_casal: '' })).status, 400);
    assert.deepEqual((await salvar()).corpo, { ...dados, valor_blusa: 40, valor_taxa_jovem: 0, valor_taxa_casal: 80.5 });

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
      dados: { nome_completo: 'adolescente  teste', telefone: '83944444444', paroquia: 'Guia', ano_encontro: '2025', movimento_origem: 'ECC', menor: false, ...extra }
    });
    assert.equal((await cadastrar(tokenEac, { nome_completo: 'SO' })).status, 400);
    assert.equal((await cadastrar(tokenEac, { ano_encontro: '' })).status, 400);
    const { status, corpo } = await cadastrar(tokenEac);
    assert.equal(status, 201);
    assert.deepEqual([corpo.nome_completo, corpo.movimento_origem], ['ADOLESCENTE TESTE', 'EAC']);
    assert.equal((await cadastrar(tokenEac)).status, 400, 'mesma pessoa');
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

  await t.test('EAC: responsável obrigatório para menor e telefone de família liberado', async () => {
    const tokenEac = (await entrar('EAC')).corpo.token;
    const responsavel = { nome: 'Mae Teste', telefone: '83977777777', autorizado: true };
    const cadastrar = extra => api('/movimentos/pessoas', {
      token: tokenEac, metodo: 'POST',
      dados: { nome_completo: 'IRMAO UM', telefone: '83955555555', paroquia: 'Guia', ano_encontro: '2025', menor: true, responsavel, ...extra }
    });
    assert.equal((await cadastrar({ menor: undefined })).status, 400);
    assert.equal((await cadastrar({ responsavel: undefined })).status, 400);
    assert.equal((await cadastrar({ responsavel: { ...responsavel, autorizado: false } })).status, 400);
    const primeiro = await cadastrar();
    assert.equal(primeiro.status, 201, 'mesmo telefone de um casal do ECC');
    assert.equal((await cadastrar()).status, 400, 'mesma pessoa duas vezes');
    assert.equal((await cadastrar({ nome_completo: 'IRMAO DOIS' })).status, 201);

    const url = `/movimentos/pessoas/externo/${primeiro.corpo.id}/responsavel`;
    assert.equal((await api(url, { token: tokenEac })).corpo.nome, 'MAE TESTE');
    assert.equal((await api(url, { token })).status, 404, 'ECC não vê o responsável');
    assert.equal((await api(url, { token: tokenEac, metodo: 'PUT', dados: { ...responsavel, nome: 'Pai Teste' } })).status, 200);
    assert.equal((await api(url, { token: tokenEac })).corpo.nome, 'PAI TESTE');
  });

  await t.test('excluir uma pessoa não apaga quem tem o mesmo telefone', async () => {
    const existe = async id => Boolean(await database.get('SELECT id FROM usuarios WHERE id = ?', [id]));
    for (const [origem, telefone] of [['EAC', '83966666666'], ['ECRI', '83988888888']]) {
      const filho = await criarUsuario(`FILHO ${origem}`, origem, telefone);
      const irmao = await criarUsuario(`IRMAO ${origem}`, origem, telefone);
      const mae = await criarUsuario(`MAE ${origem}`, 'EC', telefone);
      await database.run("INSERT INTO pagamentos (usuario_id, tipo, valor) VALUES (?, 'taxa', 10)", [mae]);
      const { status, corpo } = await api(`/dirigentes/usuarios/${filho}`, { token: tokenEcri, metodo: 'DELETE' });
      assert.deepEqual([status, corpo.total_excluidos], [200, 1]);
      assert.deepEqual([await existe(filho), await existe(irmao), await existe(mae)], [false, true, true]);
      assert.ok(await database.get('SELECT id FROM pagamentos WHERE usuario_id = ?', [mae]));
      assert.ok(await database.get('SELECT id FROM usuarios_excluidos WHERE usuario_id = ?', [filho]));
    }
  });

  await t.test('cadastro público do EAC exige responsável só para menores', async () => {
    const { menorDeIdade } = require('../backend/utils/responsavel');
    const hoje = new Date(2026, 5, 10);
    assert.deepEqual(['10062008', '11062008', '31022000', ''].map(d => menorDeIdade(d, hoje)), [false, true, true, true]);
    const registrar = extra => api('/auth/registro', { metodo: 'POST', dados: {
      cpf: '11144477735', data_nascimento: '01012015', nome_completo: 'IRMAO TRES', nome_cracha: 'TRES', telefone: '83955555555',
      paroquia: 'GUIA', movimento_origem: 'EAC', ano_encontro: '2025', foto_perfil: 'data:image/png;base64,iVBORw0KGgo=',
      restricao_medica: 'nao', restricao_alimentar: 'nao', restricao_medicacao: 'nao', toca_instrumento: 'nao', canta: 'nao', ...extra
    } });
    assert.match((await registrar()).corpo.erro, /responsável/);
    const antes = Number((await database.get("SELECT COUNT(*) AS n FROM pessoas_externas WHERE movimento_origem = 'EAC'")).n);
    const criado = await registrar({ responsavel: { nome: 'Mae Teste', telefone: '83977777777', autorizado: true } });
    assert.equal(criado.status, 201, criado.corpo.erro);
    assert.equal((await database.get('SELECT nome FROM responsaveis WHERE usuario_id = ?', [criado.corpo.usuario_id])).nome, 'MAE TESTE');
    const depois = Number((await database.get("SELECT COUNT(*) AS n FROM pessoas_externas WHERE movimento_origem = 'EAC'")).n);
    assert.equal(depois, antes, 'não assume o cadastro de um irmão');
  });

  await t.test('reuniões e chamada ficam dentro do movimento', async () => {
    const tokenEc = (await entrar('EC')).corpo.token;
    const dados = { titulo: 'Preparação', data: '2027-02-10', hora: '19:30', local: 'Salão', equipe: 'Bandinha' };
    const criar = extra => api('/movimentos/reunioes', { token, metodo: 'POST', dados: { ...dados, ...extra } });
    for (const invalido of [{ data: '2027-02-31' }, { hora: '25:00' }, { titulo: '' }, { equipe: 'Inexistente' }]) {
      assert.equal((await criar(invalido)).status, 400);
    }
    const { status, corpo: reuniao } = await criar();
    assert.equal(status, 201);
    const url = `/movimentos/reunioes/${reuniao.id}`;
    assert.deepEqual((await api('/movimentos/reunioes', { token })).corpo, [{ ...dados, id: reuniao.id, minha_presenca: '', pode_gerenciar: true }]);
    assert.deepEqual((await api('/movimentos/reunioes', { token: tokenEc })).corpo, []);
    for (const [caminho, metodo] of [[url, 'PUT'], [url, 'DELETE'], [`${url}/presencas`, 'GET'], [`${url}/presencas`, 'PUT']]) {
      assert.equal((await api(caminho, { token: tokenEc, metodo, dados: metodo === 'GET' ? undefined : dados })).status, 404);
    }

    const chamada = async () => (await api(`${url}/presencas`, { token })).corpo;
    assert.deepEqual((await chamada()).map(p => [p.nome_completo, p.presenca]), [['CASAL', '']], 'só confirmados da equipe');
    const marcar = (id, presenca) => api(`${url}/presencas`, { token, metodo: 'PUT', dados: { presencas: [{ tipo: 'usuario', id, presenca }] } });
    assert.equal((await marcar(dirigente, 'presente')).status, 400, 'fora da lista');
    assert.equal((await marcar(casal, 'talvez')).status, 400);
    assert.equal((await marcar(casal, 'falta')).status, 200);
    assert.equal((await marcar(casal, 'presente')).status, 200);
    assert.equal((await chamada())[0].presenca, 'presente');
    assert.equal((await marcar(casal, '')).status, 200);
    assert.equal((await chamada())[0].presenca, '');
    await marcar(casal, 'presente');
    assert.equal((await api(url, { token, metodo: 'PUT', dados: { ...dados, titulo: 'Outra', equipe: '' } })).corpo.titulo, 'Outra');
    assert.equal((await api(url, { token, metodo: 'DELETE' })).status, 200);
    assert.equal(Number((await database.get('SELECT COUNT(*) AS n FROM movimento_presencas')).n), 0);
  });

  await t.test('perfis: coordenador cuida da equipe e equipista só de si', async () => {
    const cpfCoord = '11144477735';
    const cpfEquip = '12345678909';
    await database.run('UPDATE usuarios SET cpf = NULL WHERE cpf = ?', [cpfCoord]);
    const coord = await criarUsuario('COORD', 'ECC', '83910000001', { cpf: cpfCoord });
    const equip = await criarUsuario('EQUIP', 'ECC', '83910000002', { cpf: cpfEquip });
    const fora = await criarUsuario('FORA', 'ECC', '83910000003');
    const por = (quem, caminho, metodo = 'GET', dados) => api(`/movimentos${caminho}`, { token: quem, metodo, dados });
    const escalar = (id, dados) => por(token, `/pessoas/usuario/${id}/participacao`, 'PUT', { status: 'confirmado', ...dados });

    assert.equal((await escalar(coord, { perfil: 'equipe_dirigente' })).status, 400, 'dirigente só pela Área Exclusiva');
    assert.equal((await escalar(coord, { perfil: 'coordenador' })).status, 400, 'coordenador precisa de equipe');
    assert.equal((await escalar(coord, { perfil: 'coordenador', equipe: 'Cozinha' })).status, 200);
    assert.equal((await escalar(equip, { equipe: 'Cozinha' })).status, 200);
    assert.equal((await escalar(fora, { equipe: 'Bandinha' })).status, 200);
    const tCoord = (await entrar('ECC', NASCIMENTO, cpfCoord)).corpo.token;
    const tEquip = (await entrar('ECC', NASCIMENTO, cpfEquip)).corpo.token;
    assert.equal((await entrar('EC', NASCIMENTO, cpfEquip)).status, 401);

    assert.deepEqual((await por(tCoord, '/pessoas')).corpo.map(p => p.nome_completo), ['COORD', 'EQUIP']);
    assert.equal((await por(tCoord, `/pessoas/usuario/${fora}/participacao`, 'PUT', { status: 'negou' })).status, 404);
    const mudanca = await por(tCoord, `/pessoas/usuario/${equip}/participacao`, 'PUT', { status: 'pendente', equipe: 'Bandinha', perfil: 'coordenador' });
    assert.deepEqual(mudanca.corpo, { perfil: 'equipista', status: 'pendente', equipe: 'Cozinha', coordena: false }, 'ignora equipe e perfil');
    await escalar(equip, { equipe: 'Cozinha' });
    assert.equal((await por(tCoord, `/pessoas/usuario/${equip}/restricoes`)).status, 200);
    assert.equal((await por(tCoord, `/pessoas/usuario/${fora}/restricoes`)).status, 404);

    for (const quem of [tCoord, tEquip]) {
      assert.equal((await por(quem, '/pessoas', 'POST', {})).status, 403);
      assert.equal((await por(quem, '/configuracoes', 'PUT', {})).status, 403);
      assert.equal((await por(quem, `/pessoas/usuario/${equip}/contato`, 'PUT', {})).status, 403);
      assert.deepEqual(Object.keys((await por(quem, '/sessao')).corpo.configuracoes), ['nome_encontro']);
    }
    assert.equal((await por(tEquip, '/pessoas')).status, 403);
    assert.equal((await por(tEquip, `/pessoas/usuario/${equip}/restricoes`)).status, 403);
    assert.equal((await por(tEquip, `/pessoas/usuario/${equip}/participacao`, 'PUT', { status: 'confirmado' })).status, 403);

    const base0 = base;
    const reuniaoBase = { titulo: 'R', data: '2027-03-01', hora: '20:00', local: 'Salão' };
    const geral = (await por(token, '/reunioes', 'POST', { ...reuniaoBase, titulo: 'Geral' })).corpo;
    await por(token, '/reunioes', 'POST', { ...reuniaoBase, titulo: 'Só Bandinha', equipe: 'Bandinha' });
    const daEquipe = (await por(tCoord, '/reunioes', 'POST', { ...reuniaoBase, titulo: 'Cozinha', equipe: 'Bandinha' })).corpo;
    assert.equal(daEquipe.equipe, 'Cozinha', 'coordenador cria só para a própria equipe');
    assert.equal((await por(tEquip, '/reunioes', 'POST', reuniaoBase)).status, 403);
    assert.equal((await por(tCoord, `/reunioes/${geral.id}`, 'DELETE')).status, 404);
    assert.equal((await por(tCoord, `/reunioes/${daEquipe.id}/presencas`, 'PUT', { presencas: [{ tipo: 'usuario', id: equip, presenca: 'presente' }] })).status, 200);
    assert.equal((await por(tEquip, `/reunioes/${daEquipe.id}/presencas`)).status, 404);
    const doEquipista = (await por(tEquip, '/reunioes')).corpo;
    assert.deepEqual(doEquipista.map(r => [r.titulo, r.minha_presenca, r.pode_gerenciar]).sort(), [['Cozinha', 'presente', false], ['Geral', '', false]]);

    assert.equal((await por(tEquip, '/meu-perfil')).corpo.equipe, 'Cozinha');
    assert.equal((await por(tEquip, '/meu-perfil', 'PUT', { telefone: '83910000009', paroquia: 'Guia' })).status, 200);
    assert.equal((await database.get('SELECT telefone FROM usuarios WHERE id = ?', [equip])).telefone, '83910000009');

    const png = 'data:image/png;base64,iVBORw0KGgo=';
    for (const id of [equip, fora, coord]) await database.run('UPDATE usuarios SET foto_perfil = ? WHERE id = ?', [png, id]);
    const abrir = async link => (await fetch(base0 + link)).status;
    const fotoDe = async (quem, id) => (await por(quem, '/pessoas')).corpo.find(p => p.id === id && p.tipo === 'usuario').foto;
    const doDirigente = await fotoDe(token, fora);
    const doCoord = await fotoDe(tCoord, equip);
    const propria = (await por(tEquip, '/meu-perfil')).corpo.foto;
    assert.deepEqual([await abrir(doDirigente), await abrir(doCoord), await abrir(propria)], [200, 200, 200]);
    assert.equal(await fotoDe(token, casal), '', 'sem foto não gera link');
    assert.equal(await abrir(doCoord.replace(`/${equip}?`, `/${fora}?`)), 401, 'trocar a pessoa invalida o link');
    assert.equal(await abrir(doCoord.replace(/e=\d+/, 'e=9999999999999')), 401, 'trocar o vencimento invalida o link');
    assert.equal(await abrir(doCoord.split('?')[0]), 401);
    const { criarLinkFoto } = require('../backend/utils/credenciaisMovimento');
    const forjar = (usuarioId, id) => criarLinkFoto({ tipo: 'usuario', id, usuarioId, movimento: 'ECC' });
    assert.equal(await abrir(forjar(coord, fora)), 404, 'coordenador não abre foto de outra equipe');
    assert.equal(await abrir(forjar(equip, coord)), 404, 'equipista só abre a própria');
    await escalar(equip, { equipe: 'Bandinha' });
    assert.equal(await abrir(doCoord), 404, 'mudou de equipe, o link antigo deixa de abrir');
    await escalar(equip, { equipe: 'Cozinha' });

    await escalar(coord, { status: 'desistiu' });
    assert.equal((await por(tCoord, '/pessoas')).status, 403, 'coordenador que desiste perde o acesso à equipe');
  });

  await t.test('ECRI não exclui quem é usado por outro movimento', async () => {
    const excluir = (caminho, quem) => api(caminho, { token: quem, metodo: 'DELETE' });
    assert.equal((await excluir(`/dirigentes/usuarios/${casal}`, tokenEcri)).status, 409);
    assert.equal((await excluir(`/desenvolvimento/usuarios/${casal}`, dev)).status, 409);
    assert.equal((await excluir(`/dirigentes/usuarios/${jovem}`, tokenEcri)).status, 200);
  });

  await t.test('cada pessoa dirige um movimento só, definido pela área de desenvolvimento', async () => {
    const caminho = '/desenvolvimento/movimentos/dirigentes';
    const cpf = '39053344705';
    const fulano = await criarUsuario('FULANO', 'ECC', '83920000001', { cpf });
    const definir = movimento => api(caminho, { token: dev, metodo: 'POST', dados: { usuario_id: fulano, movimento } });
    const tokenFulano = jwt.sign({ id: fulano, perfil: 'equipista' }, process.env.JWT_SECRET);
    const painelEcri = async () => (await api('/dirigentes/usuarios-opcoes', { token: tokenFulano })).status;
    const noEcri = (acao, id = fulano) => api(`/dirigentes/${acao}/${id}`, { token: tokenEcri, metodo: 'PUT' });

    assert.equal((await api(caminho, { token: tokenEcri, metodo: 'POST', dados: { usuario_id: fulano, movimento: 'ECRI' } })).status, 403);
    assert.equal(await painelEcri(), 403);
    assert.equal((await definir('ECRI')).status, 201);
    assert.equal((await definir('ECRI')).status, 201, 'repetir não é conflito');
    assert.equal(await painelEcri(), 200);
    for (const movimento of ['EJC', 'EAC']) assert.equal((await definir(movimento)).status, 409);

    const comoCoordenador = await api(`/movimentos/pessoas/usuario/${fulano}/participacao`, {
      token, metodo: 'PUT', dados: { status: 'confirmado', perfil: 'coordenador', equipe: 'Cozinha' }
    });
    assert.equal(comoCoordenador.status, 200, 'nos outros pode ser coordenador');
    const naLista = async () => (await api(caminho, { token: dev })).corpo.dirigentes.filter(d => d.usuario_id === fulano);
    assert.deepEqual(await naLista(), [{
      usuario_id: fulano, nome_completo: 'FULANO', movimento: 'ECRI', outros: [{ movimento: 'ECC', perfil: 'coordenador' }]
    }]);

    assert.equal((await noEcri('escalar-equipista')).status, 403, 'dirigente do ECRI não rebaixa dirigente');
    assert.equal((await noEcri('escalar-coordenador')).status, 403);
    assert.equal((await noEcri('escalar-coordenador', casal)).status, 200);
    assert.equal((await fetch(`${base}/api/dirigentes/escalar-dirigente/${casal}`, { method: 'PUT', headers: { Authorization: `Bearer ${tokenEcri}` } })).status, 404);
    const escalarDev = await api(`/desenvolvimento/escalar/${casal}`, { token: dev, metodo: 'PUT', dados: { perfil: 'equipe_dirigente' } });
    assert.equal(escalarDev.status, 400, 'só pela aba própria');

    assert.equal((await api(`${caminho}/ECRI/${fulano}`, { token: dev, metodo: 'DELETE' })).status, 200);
    assert.equal(await painelEcri(), 403, 'perde o painel do ECRI na hora');
    assert.deepEqual(await naLista(), []);
    assert.equal((await definir('EJC')).status, 201);
    assert.equal((await definir('ECRI')).status, 409);
  });

  await t.test('eventos e faltas são do dirigente e ficam isolados por movimento', async () => {
    const tokenEc = (await entrar('EC')).corpo.token;
    const ev = (caminho, metodo, dados, quem = token) => api(`/movimentos/eventos${caminho}`, { token: quem, metodo, dados });
    const dados = { nome: 'ECC 2027', data_evento: '2027-05-01', data_termino: '2027-05-03' };
    assert.equal((await ev('', 'POST', { ...dados, data_termino: '2027-04-30' })).status, 400);
    assert.equal((await ev('', 'POST', { ...dados, data_evento: '2027-02-30' })).status, 400);
    assert.equal((await ev('', 'POST', { ...dados, nome: ' ' })).status, 400);
    const { status, corpo: evento } = await ev('', 'POST', dados);
    assert.equal(status, 201);
    const escalar = (escalacoes, quem) => ev(`/${evento.id}/escalacoes`, 'PUT', { escalacoes }, quem);
    const item = { tipo: 'usuario', id: casal, papel: 'coordenador' };
    assert.equal((await escalar([item])).status, 200);
    assert.equal((await escalar([item, { ...item, id: dirigente, papel: 'equipista' }])).status, 200, 'salvar de novo substitui');
    for (const ruim of [[{ ...item, id: jovem }], [{ ...item, papel: 'x' }], [item, item], null, [null]]) assert.equal((await escalar(ruim)).status, 400);
    const [salvo] = (await ev('')).corpo;
    assert.deepEqual(salvo.escalados.map(e => [e.id, e.papel]).sort(), [[casal, 'coordenador'], [dirigente, 'equipista']].sort());
    assert.deepEqual((await ev('', 'GET', undefined, tokenEc)).corpo, []);
    assert.equal((await escalar([], tokenEc)).status, 404);
    assert.equal((await ev(`/${evento.id}`, 'DELETE', undefined, tokenEc)).status, 404);

    await api(`/movimentos/pessoas/usuario/${casal}/participacao`, { token, metodo: 'PUT', dados: { status: 'confirmado', equipe: 'Cozinha' } });
    for (const presenca of ['falta', 'falta', 'presente']) {
      const { corpo } = await api('/movimentos/reunioes', { token, metodo: 'POST', dados: { titulo: 'F', data: '2027-01-10', hora: '19:30', local: 'S' } });
      assert.equal((await api(`/movimentos/reunioes/${corpo.id}/presencas`, { token, metodo: 'PUT', dados: { presencas: [{ tipo: 'usuario', id: casal, presenca }] } })).status, 200);
    }
    const faltas = async quem => (await api('/movimentos/reunioes/faltas', { token: quem })).corpo.find(p => p.tipo === 'usuario' && p.id === casal);
    assert.deepEqual(await faltas(token), { tipo: 'usuario', id: casal, presentes: 1, justificadas: 0, faltas: 2 });
    assert.equal(await faltas(tokenEc), undefined);

    await database.run("UPDATE movimento_participacoes SET perfil = 'coordenador', equipe = 'Cozinha' WHERE movimento = 'EC' AND usuario_id = (SELECT id FROM usuarios WHERE cpf = ?)", [CPF_DIRIGENTE.EC]);
    assert.equal((await ev('', 'GET', undefined, tokenEc)).status, 403, 'coordenador não vê eventos');
    assert.equal((await api('/movimentos/reunioes/faltas', { token: tokenEc })).status, 403);
    await liberar('EC');
    assert.equal((await ev(`/${evento.id}`, 'DELETE')).status, 200);
    assert.equal(Number((await database.get('SELECT COUNT(*) AS n FROM movimento_evento_pessoas')).n), 0);
  });

  await t.test('resumo: lista de espera, impedimento e histórico só deste movimento', async () => {
    const tokenEc = (await entrar('EC')).corpo.token;
    const url = `/movimentos/pessoas/usuario/${casal}`;
    const por = (quem, caminho, metodo, dados) => api(url + caminho, { token: quem, metodo, dados });
    const ver = async quem => (await api('/movimentos/pessoas', { token: quem })).corpo.find(p => p.tipo === 'usuario' && p.id === casal);
    assert.equal((await por(token, '/impedimento', 'PUT', { impedida: true, motivos: [] })).status, 400);
    assert.equal((await por(token, '/impedimento', 'PUT', { impedida: true, motivos: ['Outros'] })).status, 400);
    assert.equal((await por(token, '/impedimento', 'PUT', { impedida: true, motivos: ['Outros'], outro: 'teste' })).status, 200);
    assert.equal((await por(token, '/lista-espera', 'PUT', { lista_espera: true })).status, 200);
    let visto = await ver(token);
    assert.deepEqual([visto.impedida, visto.impedimento.outro, visto.impedimento.cadastrado_por_nome, visto.lista_espera], [true, 'teste', 'DIRIGENTE', true]);
    assert.equal(visto.status, 'confirmado', 'marcar não muda a participação');
    assert.equal(visto.equipe, 'Cozinha');
    const noEc = await ver(tokenEc);
    assert.deepEqual([noEc.impedida, noEc.impedimento, noEc.lista_espera], [false, null, false]);
    const noEcri = await database.get('SELECT pessoa_impedida_servir AS i, lista_espera AS l FROM usuarios WHERE id = ?', [casal]);
    assert.deepEqual([Number(noEcri.i || 0), Number(noEcri.l || 0)], [0, 0]);

    const { corpo: reuniao } = await api('/movimentos/reunioes', { token, metodo: 'POST', dados: { titulo: 'E', data: '2027-01-11', hora: '19:30', local: 'S' } });
    const naChamada = async () => (await api(`/movimentos/reunioes/${reuniao.id}/presencas`, { token })).corpo.some(p => p.id === casal && p.tipo === 'usuario');
    assert.equal(await naChamada(), false, 'lista de espera fica fora da chamada');
    await por(token, '/lista-espera', 'PUT', { lista_espera: false });
    await por(token, '/impedimento', 'PUT', { impedida: false });
    assert.equal(await naChamada(), true);
    visto = await ver(token);
    assert.deepEqual([visto.impedida, visto.impedimento, visto.lista_espera], [false, null, false]);

    assert.equal((await por(token, '/auditoria')).corpo.edicao.nome, 'DIRIGENTE');
    assert.deepEqual((await por(tokenEc, '/auditoria')).corpo, { inclusao: null, edicao: null, servicos: [] });
    await database.run("UPDATE movimento_participacoes SET perfil = 'coordenador', equipe = 'Cozinha' WHERE movimento = 'EC' AND usuario_id = (SELECT id FROM usuarios WHERE cpf = ?)", [CPF_DIRIGENTE.EC]);
    for (const [caminho, dados] of [['/lista-espera', { lista_espera: true }], ['/impedimento', { impedida: true, motivos: ['Outros'], outro: 'x' }]]) {
      assert.equal((await por(tokenEc, caminho, 'PUT', dados)).status, 403);
    }
    await liberar('EC');
    assert.equal((await api(`/movimentos/pessoas/usuario/${jovem}/lista-espera`, { token, metodo: 'PUT', dados: { lista_espera: true } })).status, 404);
  });

  await t.test('meu perfil completo grava os mesmos campos do ECRI', async () => {
    const { corpo: { token: tokenEc } } = await entrar('EC');
    const { corpo: antes } = await api('/movimentos/meu-perfil', { token: tokenEc });
    const dados = {
      telefone: antes.telefone, paroquia: 'Nossa Senhora da Guia', nome_cracha: 'Cracha Novo', ano_encontro: '2020',
      restricao_medica: 'Asma', restricao_alimentar: 'Não', restricao_medicacao: 'Não',
      toca_instrumento: 'sim', instrumentos: 'violao', canta: 'nao', equipes_servidas: ['BANDINHA'], perfil: 'x', cpf: '1'
    };
    const salvar = extra => api('/movimentos/meu-perfil', { token: tokenEc, metodo: 'PUT', dados: { ...dados, ...extra } });
    for (const invalido of [{ ano_encontro: '12' }, { ano_encontro: '' }, { nome_cracha: ' ' }, { restricao_medica: '' }, { foto_perfil: 'texto' }]) {
      assert.equal((await salvar(invalido)).status, 400, JSON.stringify(invalido));
    }
    assert.equal((await salvar()).status, 200);
    const depois = (await api('/movimentos/meu-perfil', { token: tokenEc })).corpo;
    assert.deepEqual(
      [depois.nome_cracha, depois.ano_encontro, depois.restricao_medica, depois.instrumentos, depois.equipes_servidas, depois.paroquia],
      ['Cracha Novo', '2020', 'Asma', 'VIOLAO', '["BANDINHA"]', 'NOSSA SENHORA DA GUIA']
    );
    assert.equal(depois.senha, undefined);
    const foto = 'data:image/png;base64,iVBORw0KGgo=';
    const lerFoto = async () => (await database.get('SELECT foto_perfil AS f, cpf FROM usuarios WHERE cpf = ?', [CPF_DIRIGENTE.EC])).f;
    assert.equal((await salvar({ foto_perfil: foto })).status, 200);
    assert.equal((await salvar({ foto_perfil: null })).status, 200);
    assert.equal(await lerFoto(), foto, 'salvar sem foto nova mantém a atual');
  });

  await t.test('dirigente também pode coordenar uma equipe sem perder o acesso', async () => {
    const buscarDirigente = () => database.get('SELECT id FROM usuarios WHERE cpf = ?', [CPF_DIRIGENTE.EC]);
    const { id } = await buscarDirigente();
    assert.equal((await liberar('EC')).status, 201);
    const { corpo: { token: tEc } } = await entrar('EC');
    const escalar = dados => api(`/movimentos/pessoas/usuario/${id}/participacao`, { token: tEc, metodo: 'PUT', dados: { status: 'confirmado', ...dados } });
    const perfil = () => database.get("SELECT perfil, coordena, equipe FROM movimento_participacoes WHERE movimento = 'EC' AND usuario_id = ?", [id]);
    assert.equal((await escalar({ coordena: true })).status, 400, 'coordenador precisa de equipe');
    assert.deepEqual((await escalar({ coordena: true, equipe: 'Bandinha' })).corpo, { perfil: 'equipe_dirigente', status: 'confirmado', equipe: 'Bandinha', coordena: true });
    assert.equal((await api('/movimentos/sessao', { token: tEc })).corpo.perfil, 'equipe_dirigente');
    const visto = (await api('/movimentos/pessoas', { token: tEc })).corpo.find(p => p.tipo === 'usuario' && p.id === id);
    assert.deepEqual([visto.perfil, visto.coordena], ['equipe_dirigente', true]);
    assert.equal((await escalar({ equipe: 'Bandinha' })).corpo.coordena, true, 'mudar outra coisa mantém');
    assert.equal((await escalar({ status: 'desistiu' })).corpo.coordena, false);

    // Quem não é dirigente não recebe a marcação; o perfil dele já diz se coordena.
    const comum = await criarUsuario('SEM CARGO', 'EC', '83977000111');
    const outro = await api(`/movimentos/pessoas/usuario/${comum}/participacao`, { token: tEc, metodo: 'PUT', dados: { status: 'confirmado', equipe: 'Bandinha', coordena: true } });
    assert.deepEqual([outro.corpo.perfil, outro.corpo.coordena], ['equipista', false]);

    // Ao deixar de ser dirigente continua coordenador, e ao voltar a ser não perde a coordenação.
    await escalar({ coordena: true, equipe: 'Bandinha' });
    const dirigentes = (metodo, final = '', dados) => api(`/desenvolvimento/movimentos/dirigentes${final}`, { token: dev, metodo, dados });
    assert.equal((await dirigentes('DELETE', `/EC/${id}`)).status, 200);
    let linha = await perfil();
    assert.deepEqual([linha.perfil, Number(linha.coordena), linha.equipe], ['coordenador', 0, 'Bandinha']);
    assert.equal((await dirigentes('POST', '', { usuario_id: id, movimento: 'EC' })).status, 201);
    linha = await perfil();
    assert.deepEqual([linha.perfil, Number(linha.coordena)], ['equipe_dirigente', 1]);
    await escalar({ coordena: false, equipe: '' });
  });

  await t.test('opções do encontro liberam as telas e param cadastros só do próprio movimento', async () => {
    const [cpfC, cpfE] = ['39053344705', '98765432100'];
    await database.run('UPDATE usuarios SET cpf = NULL WHERE cpf IN (?, ?)', [cpfC, cpfE]);
    const c = await criarUsuario('OPCAO COORD', 'ECC', '83920000001', { cpf: cpfC });
    const e = await criarUsuario('OPCAO EQUIP', 'ECC', '83920000002', { cpf: cpfE });
    for (const [id, perfil] of [[c, 'coordenador'], [e, 'equipista']]) {
      await database.run("INSERT INTO movimento_participacoes (usuario_id, movimento, perfil, status, equipe) VALUES (?, 'ECC', ?, 'confirmado', 'Cozinha')", [id, perfil]);
    }
    const tC = (await entrar('ECC', NASCIMENTO, cpfC)).corpo.token;
    const tE = (await entrar('ECC', NASCIMENTO, cpfE)).corpo.token;
    const { configuracoes } = (await api('/movimentos/sessao', { token })).corpo;
    const salvar = async extra => assert.equal((await api('/movimentos/configuracoes', { token, metodo: 'PUT', dados: { ...configuracoes, ...extra } })).status, 200);
    const acessos = async () => Promise.all([[tC, '/pessoas'], [tC, '/reunioes'], [tC, '/meu-perfil'], [tE, '/reunioes'], [token, '/pessoas']]
      .map(async ([quem, caminho]) => (await api(`/movimentos${caminho}`, { token: quem })).status));
    const equipe = async () => { const { corpo } = await api('/movimentos/meu-perfil', { token: tE }); return [corpo.equipe, corpo.equipes_reveladas]; };
    const reuniao = { titulo: 'Secreta', data: '2027-04-01', hora: '20:00', local: 'Salão', equipe: 'Cozinha' };
    await api('/movimentos/reunioes', { token, metodo: 'POST', dados: reuniao });
    const veReuniao = async () => (await api('/movimentos/reunioes', { token: tE })).corpo.some(item => item.titulo === 'Secreta');

    assert.deepEqual(await acessos(), [200, 200, 200, 200, 200]);
    assert.deepEqual([await equipe(), await veReuniao()], [['Cozinha', true], true]);
    const foto = async () => {
      await database.run("UPDATE usuarios SET foto_perfil = 'data:image/png;base64,iVBORw0KGgo=' WHERE id = ?", [e]);
      return (await api('/movimentos/pessoas', { token: tC })).corpo.find(p => p.id === e).foto;
    };
    const linkFoto = await foto();
    const abrirFoto = async () => (await fetch(new URL(linkFoto, base))).status;
    assert.equal(await abrirFoto(), 200);

    await salvar({ reuniao_entrega_pastas: false, reuniao_revelacao_equipes: false, parar_novos_cadastros: true });
    assert.deepEqual(await acessos(), [403, 403, 200, 200, 200]);
    assert.equal(await abrirFoto(), 404);
    assert.equal((await api('/movimentos/sessao', { token: tC })).corpo.pastas_entregues, false);
    assert.deepEqual([await equipe(), await veReuniao()], [['', false], false]);

    assert.deepEqual((await api('/auth/configuracoes-publicas')).corpo.movimentos_encerrados, ['ECC']);
    const registrar = async origem => api('/auth/registro', { metodo: 'POST', dados: { movimento_origem: origem } });
    assert.match((await registrar('ecc')).corpo.erro, /ECC estão encerrados/);
    assert.equal((await registrar('EC')).status, 400, 'os outros movimentos continuam abertos');
    await salvar({});
  });

  await t.test('log de login: só de dirigentes, nas duas entradas, visível só no desenvolvimento', async () => {
    const [cpfD, cpfE] = ['40150260393', '40251270408'];
    const d = await criarUsuario('LOG DIRIGENTE', 'ECC', '83930000001', { cpf: cpfD });
    const e = await criarUsuario('LOG EQUIPISTA', 'ECC', '83930000002', { cpf: cpfE });
    for (const [id, perfil] of [[d, 'equipe_dirigente'], [e, 'equipista']]) {
      await database.run("INSERT INTO movimento_participacoes (usuario_id, movimento, perfil, status) VALUES (?, 'ECC', ?, 'confirmado')", [id, perfil]);
    }
    const logins = async (id, quem = dev) => api(`/desenvolvimento/movimentos/dirigentes/${id}/logins`, { token: quem });
    assert.deepEqual((await logins(d)).corpo, { total: 0, logins: [] });
    const inicio = Date.now();
    assert.equal((await entrar('ECC', '01011990', cpfD)).status, 401);
    assert.equal((await entrar('ECC', NASCIMENTO, cpfD)).status, 200);
    assert.equal((await api('/auth/login', { metodo: 'POST', dados: { cpf: cpfD, data_nascimento: NASCIMENTO } })).status, 200);
    assert.equal((await entrar('ECC', NASCIMENTO, cpfE)).status, 200);
    const { total, logins: lista } = (await logins(d)).corpo;
    assert.deepEqual([total, lista.map(item => item.movimento)], [2, ['ECRI', 'ECC']], 'senha errada não conta');
    assert.ok(lista.every(item => item.entrou_em >= inicio && item.entrou_em <= Date.now()));
    assert.equal((await logins(e)).corpo.total, 0, 'equipista não é registrado');
    assert.equal((await logins(d, tokenEcri)).status, 403);

    await database.run('ALTER TABLE registros_login RENAME TO registros_login_fora');
    assert.equal((await entrar('ECC', NASCIMENTO, cpfD)).status, 200, 'falha no registro não impede a entrada');
    await database.run('ALTER TABLE registros_login_fora RENAME TO registros_login');
  });

  await t.test('busca pessoas por nome, telefone ou CPF para definir o dirigente', async () => {
    const jose = await criarUsuario('JOSÉ DA CONCEIÇÃO', 'EC', '(83) 98877-6655', { cpf: '15350946056' });
    const semCpf = await criarUsuario('JOSE SEM CPF', 'EC', '83988770000');
    const buscar = async (busca, token = dev) => api(`/desenvolvimento/movimentos/pessoas?busca=${encodeURIComponent(busca)}`, { token });
    const ids = async busca => (await buscar(busca)).corpo.pessoas.map(p => p.id);
    for (const busca of ['conceicao jose', '988776655', '(83) 98877-6655', '153.509.460-56']) assert.deepEqual(await ids(busca), [jose], busca);
    assert.deepEqual((await ids('José')).sort(), [jose, semCpf].sort());
    assert.deepEqual(await ids('jo'), []);
    assert.deepEqual(await ids('---'), []);
    const [achado] = (await buscar('conceicao')).corpo.pessoas;
    assert.equal('cpf' in achado, false);
    assert.equal((await buscar('jose', tokenEcri)).status, 403);
    const definir = usuario_id => api('/desenvolvimento/movimentos/dirigentes', { token: dev, metodo: 'POST', dados: { usuario_id, movimento: 'EC' } });
    assert.equal((await definir(semCpf)).status, 400, 'sem CPF não conseguiria entrar');
    assert.equal((await definir(undefined)).status, 404);
  });

  await t.test('quem deixa de ser dirigente perde os poderes na hora', async () => {
    assert.equal((await api(`/desenvolvimento/movimentos/dirigentes/ECC/${dirigente}`, { token: dev, metodo: 'DELETE' })).status, 200);
    assert.equal((await api('/movimentos/pessoas', { token })).status, 403);
    assert.equal((await api('/movimentos/sessao', { token })).corpo.perfil, 'equipista');
    await database.run("DELETE FROM movimento_participacoes WHERE movimento = 'ECC' AND usuario_id = ?", [dirigente]);
    assert.equal((await api('/movimentos/sessao', { token })).status, 401);
  });

  await t.test('cinco datas erradas bloqueiam a conta', async () => {
    for (let i = 0; i < 5; i += 1) assert.equal((await entrar('EC', '01011900')).status, 401);
    assert.equal((await entrar('EC')).status, 429);
  });
});
