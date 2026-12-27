const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
if (!process.env.TESTE_POSTGRES) {
  process.env.DATABASE = path.join(require('node:fs').mkdtempSync(path.join(require('node:os').tmpdir(), 'ecri-encerrar-')), 'teste.db');
  delete process.env.DATABASE_URL;
}
process.env.SKIP_DB_SEED = '1';
process.env.JWT_SECRET = 'segredo-apenas-para-teste-local';
const express = require('express');
const jwt = require('jsonwebtoken');
const database = require('../backend/config/database');
const { assinarSessao } = require('../backend/utils/credenciaisMovimento');
const { transferirVinculosParaUsuario } = require('../backend/utils/acessoMovimentos');

let servidor, base, dirigente;
let telefone = 83900000000;

async function criar(tipo, nome, dados = {}) {
  const campos = {
    nome_completo: nome, nome_cracha: nome, telefone: String(++telefone), movimento_origem: 'ECC', status: 'confirmado',
    ...(tipo === 'usuarios' ? { email: `${nome}@teste`, senha: 'x', perfil: 'equipista' } : { criado_por: dirigente }), ...dados
  };
  const nomes = Object.keys(campos);
  return (await database.run(
    `INSERT INTO ${tipo} (${nomes.join(', ')}) VALUES (${nomes.map(() => '?').join(', ')})`, Object.values(campos)
  )).lastID;
}
const ler = (tipo, id) => database.get(`SELECT equipe, perfil, status, evento_id FROM ${tipo} WHERE id = ?`, [id]);

async function api(caminho, { metodo = 'GET', dados, token } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: dados && JSON.stringify(dados)
  });
  return { status: res.status, corpo: await res.json() };
}

before(async () => {
  await database.initDb();
  const app = express();
  app.use(express.json());
  app.use('/api/dirigentes', require('../backend/routes/dirigentes'));
  app.use('/api/movimentos', require('../backend/routes/movimentos'));
  servidor = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  base = `http://127.0.0.1:${servidor.address().port}/api`;
  dirigente = await criar('usuarios', 'DIRIGENTE', { perfil: 'equipe_dirigente', equipe: 'EQUIPE DIRIGENTE' });
});
after(() => { servidor.closeAllConnections(); servidor.close(); });

test('ECRI: encerrar devolve todos ao padrão e guarda onde cada um serviu', async () => {
  const token = jwt.sign({ id: dirigente, perfil: 'equipe_dirigente' }, process.env.JWT_SECRET);
  const evento = async nome => (await api('/dirigentes/eventos', {
    metodo: 'POST', token, dados: { nome, data_evento: '2026-12-05', data_termino: '2026-12-06' }
  })).corpo.evento_id;
  const id = await evento('ECRI 2026');
  const outro = await evento('RETIRO');
  const encerrar = (dados, quem = token) => api(`/dirigentes/eventos/${id}/encerrar`, { metodo: 'POST', token: quem, dados });
  const servicos = async (tipo, pessoa) => (await api(`/dirigentes/historico-servicos/${tipo}/${pessoa}`, { token })).corpo;

  const equipista = await criar('usuarios', 'EQUIPISTA', { equipe: 'Boa Acao', evento_id: id });
  const coordenador = await criar('usuarios', 'COORDENADOR', { equipe: 'Bandinha', perfil: 'coordenador' });
  const pendente = await criar('usuarios', 'PENDENTE', { equipe: 'Bandinha', status: 'pendente' });
  const espera = await criar('usuarios', 'ESPERA', { equipe: 'Bandinha', lista_espera: 1 });
  const ocupado = await criar('usuarios', 'OCUPADO', { equipe: 'Bandinha', evento_id: outro });
  const dirigenteEscalado = await criar('usuarios', 'DIRIGENTE DOIS', { equipe: 'Escrita', perfil: 'equipe_dirigente' });
  const externo = await criar('pessoas_externas', 'SEM CADASTRO', { equipe: 'Escrita', perfil: 'coordenador' });
  // Fez o cadastro depois: o registro antigo continua no banco.
  await database.run('UPDATE usuarios SET cpf = ? WHERE id = ?', ['52998224725', equipista]);
  const antigo = await criar('pessoas_externas', 'EQUIPISTA', { equipe: 'Boa Acao', cpf: '52998224725' });

  const tokenCoordenador = jwt.sign({ id: coordenador, perfil: 'coordenador' }, process.env.JWT_SECRET);
  assert.equal((await encerrar({ confirmar: true }, tokenCoordenador)).status, 403);
  assert.deepEqual((await encerrar({})).corpo, { total: 6, no_historico: 4 });
  assert.equal((await ler('usuarios', equipista)).equipe, 'Boa Acao', 'a prévia não altera nada');

  assert.deepEqual((await encerrar({ confirmar: true })).corpo, { total: 6, no_historico: 4 });
  for (const pessoa of [equipista, coordenador, pendente, espera]) {
    const { equipe, perfil } = await ler('usuarios', pessoa);
    assert.deepEqual([equipe, perfil], ['SEM EQUIPE', 'equipista']);
  }
  assert.equal((await ler('usuarios', equipista)).status, 'confirmado', 'o status não muda');
  assert.equal((await ler('usuarios', ocupado)).equipe, 'Bandinha', 'quem está em outro evento aberto continua');
  assert.deepEqual(Object.values(await ler('usuarios', dirigenteEscalado)).slice(0, 2), ['SEM EQUIPE', 'equipe_dirigente']);
  assert.equal((await ler('usuarios', dirigente)).equipe, 'EQUIPE DIRIGENTE');
  assert.deepEqual(Object.values(await ler('pessoas_externas', externo)).slice(0, 2), ['SEM EQUIPE', 'sem_cadastro']);
  assert.equal((await ler('pessoas_externas', antigo)).equipe, 'SEM EQUIPE');

  assert.deepEqual(await servicos('usuario', equipista), ['ECRI 2026 - Boa Ação']);
  assert.deepEqual(await servicos('usuario', coordenador), ['ECRI 2026 - Bandinha (Coordenador)']);
  assert.deepEqual(await servicos('externo', externo), ['ECRI 2026 - Escrita (Coordenador)']);
  for (const [tipo, pessoa] of [['usuario', pendente], ['usuario', espera], ['externo', antigo]]) assert.deepEqual(await servicos(tipo, pessoa), []);

  assert.equal((await encerrar({ confirmar: true })).status, 409, 'não encerra duas vezes');
  const escalar = await api(`/dirigentes/escalar-equipe/${equipista}`, { metodo: 'PUT', token, dados: { equipe: 'Bandinha', evento_id: id } });
  assert.equal(escalar.status, 400, 'não escala em evento encerrado');
  assert.ok((await api('/dirigentes/eventos', { token })).corpo.find(item => item.id === id).encerrado_em);

  // O histórico acompanha quem se cadastra depois.
  const novo = await criar('usuarios', 'RECEM CADASTRADO');
  await transferirVinculosParaUsuario(database, externo, novo);
  assert.deepEqual(await servicos('usuario', novo), ['ECRI 2026 - Escrita (Coordenador)']);
});

test('movimentos: encerrar só mexe no próprio movimento', async () => {
  const chefe = await criar('usuarios', 'CHEFE ECC', { equipe: 'Bandinha' });
  const pessoa = await criar('usuarios', 'PESSOA ECC');
  const participar = (usuario, movimento, perfil, equipe, coordena = 0) => database.run(
    `INSERT INTO movimento_participacoes (usuario_id, movimento, perfil, status, equipe, coordena) VALUES (?, ?, ?, 'confirmado', ?, ?)`,
    [usuario, movimento, perfil, equipe, coordena]
  );
  await participar(chefe, 'ECC', 'equipe_dirigente', 'Bandinha', 1);
  await participar(pessoa, 'ECC', 'coordenador', 'Boa Acao');
  await participar(pessoa, 'EC', 'coordenador', 'Escrita');
  const token = assinarSessao({ usuarioId: chefe, movimento: 'ECC' });
  const { corpo: evento } = await api('/movimentos/eventos', {
    metodo: 'POST', token, dados: { nome: 'ECC 2027', data_evento: '2027-05-01', data_termino: '2027-05-02' }
  });
  const encerrar = dados => api(`/movimentos/eventos/${evento.id}/encerrar`, { metodo: 'POST', token, dados });
  assert.deepEqual((await encerrar({ confirmar: false })).corpo, { total: 2, no_historico: 2 });
  assert.equal((await encerrar({ confirmar: true })).status, 200);

  const participacoes = await database.all(
    'SELECT movimento, perfil, equipe, coordena FROM movimento_participacoes WHERE usuario_id IN (?, ?) ORDER BY id', [chefe, pessoa]
  );
  assert.deepEqual(participacoes.map(item => [item.movimento, item.perfil, item.equipe, Number(item.coordena)]), [
    ['ECC', 'equipe_dirigente', '', 0], ['ECC', 'equipista', '', 0], ['EC', 'coordenador', 'Escrita', 0]
  ]);
  assert.equal((await ler('usuarios', chefe)).equipe, 'Bandinha', 'a equipe do ECRI não muda');
  const auditoria = await api(`/movimentos/pessoas/usuario/${pessoa}/auditoria`, { token });
  assert.deepEqual(auditoria.corpo.servicos, ['ECC 2027 - Boa Ação (Coordenador)']);
  assert.equal((await encerrar({ confirmar: true })).status, 409);
  const escala = await api(`/movimentos/eventos/${evento.id}/escalacoes`, { metodo: 'PUT', token, dados: { escalacoes: [] } });
  assert.equal(escala.status, 400);
});
