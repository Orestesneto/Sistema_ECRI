const { MOVIMENTO_JOVENS_EJC_CASADOS, normalizarMovimentoOrigem } = require('./movimentoOrigem');

// Movimentos que possuem equipe dirigente própria. Jovens casados é apenas uma origem.
const MOVIMENTOS_OPERACIONAIS = ['ECRI', 'ECC', 'EC', 'EJC', 'EAC'];
// O ECRI continua nas telas e tabelas originais; os demais usam /api/movimentos.
const MOVIMENTOS_COM_AREA_PROPRIA = MOVIMENTOS_OPERACIONAIS.filter(item => item !== 'ECRI');

// Valores iniciais. Depois da primeira carga, vale o que estiver em movimento_acessos.
const ACESSOS_PADRAO = {
  ECC: ['ECC'],
  EC: ['EC', 'ECC'],
  EJC: ['EJC', 'ECC'],
  ECRI: ['EC', 'EJC', 'ECC', MOVIMENTO_JOVENS_EJC_CASADOS, 'ECRI', 'EAC'],
  EAC: ['EC', 'EJC', 'ECC', MOVIMENTO_JOVENS_EJC_CASADOS, 'EAC']
};

const COLUNA_POR_TIPO = { usuario: 'usuario_id', externo: 'pessoa_externa_id' };

async function criarTabelasMovimentos({ executar, obter, usingPostgres }) {
  const id = usingPostgres ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
  const data = usingPostgres ? 'TIMESTAMP' : 'DATETIME';
  const pessoa = `
      usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE,
      pessoa_externa_id INTEGER REFERENCES pessoas_externas(id) ON DELETE CASCADE,`;
  const umaPessoa = 'CHECK ((usuario_id IS NULL) <> (pessoa_externa_id IS NULL))';

  await executar(`
    CREATE TABLE IF NOT EXISTS movimento_acessos (
      id ${id},
      movimento TEXT NOT NULL,
      origem_visivel TEXT NOT NULL,
      UNIQUE(movimento, origem_visivel)
    )
  `);

  // Encontros adicionais, além do movimento_origem do cadastro.
  await executar(`
    CREATE TABLE IF NOT EXISTS pessoa_movimentos (
      id ${id},${pessoa}
      movimento TEXT NOT NULL,
      data_criacao ${data} DEFAULT CURRENT_TIMESTAMP,
      ${umaPessoa},
      UNIQUE(movimento, usuario_id),
      UNIQUE(movimento, pessoa_externa_id)
    )
  `);

  // Situação da pessoa em cada movimento, exceto o ECRI, que segue nas colunas do cadastro.
  await executar(`
    CREATE TABLE IF NOT EXISTS movimento_participacoes (
      id ${id},${pessoa}
      movimento TEXT NOT NULL,
      perfil TEXT,
      status TEXT,
      equipe TEXT,
      evento_id INTEGER,
      lista_espera INTEGER DEFAULT 0,
      pessoa_impedida_servir INTEGER DEFAULT 0,
      pessoa_impedida_motivos TEXT,
      data_criacao ${data} DEFAULT CURRENT_TIMESTAMP,
      ${umaPessoa},
      UNIQUE(movimento, usuario_id),
      UNIQUE(movimento, pessoa_externa_id)
    )
  `);

  // Responsável por menores de idade, com a data em que autorizou o uso dos dados.
  await executar(`
    CREATE TABLE IF NOT EXISTS responsaveis (
      id ${id},
      usuario_id INTEGER UNIQUE REFERENCES usuarios(id) ON DELETE CASCADE,
      pessoa_externa_id INTEGER UNIQUE REFERENCES pessoas_externas(id) ON DELETE CASCADE,
      nome TEXT NOT NULL,
      telefone TEXT NOT NULL,
      registrado_por INTEGER,
      autorizado_em ${data} DEFAULT CURRENT_TIMESTAMP,
      ${umaPessoa}
    )
  `);

  // Equipe vazia significa reunião para todos os confirmados.
  await executar(`
    CREATE TABLE IF NOT EXISTS movimento_reunioes (
      id ${id},
      movimento TEXT NOT NULL,
      titulo TEXT NOT NULL,
      data TEXT NOT NULL,
      hora TEXT NOT NULL,
      local TEXT NOT NULL,
      equipe TEXT NOT NULL DEFAULT '',
      criada_por INTEGER,
      data_criacao ${data} DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await executar(`
    CREATE TABLE IF NOT EXISTS movimento_presencas (
      id ${id},${pessoa}
      reuniao_id INTEGER NOT NULL REFERENCES movimento_reunioes(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      registrada_por INTEGER,
      ${umaPessoa},
      UNIQUE(reuniao_id, usuario_id),
      UNIQUE(reuniao_id, pessoa_externa_id)
    )
  `);

  await executar(`
    CREATE TABLE IF NOT EXISTS movimento_eventos (
      id ${id},
      movimento TEXT NOT NULL,
      nome TEXT NOT NULL,
      data_evento TEXT NOT NULL,
      data_termino TEXT NOT NULL,
      criado_por INTEGER,
      data_criacao ${data} DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await executar(`
    CREATE TABLE IF NOT EXISTS movimento_evento_pessoas (
      id ${id},${pessoa}
      evento_id INTEGER NOT NULL REFERENCES movimento_eventos(id) ON DELETE CASCADE,
      papel TEXT NOT NULL,
      ${umaPessoa},
      UNIQUE(evento_id, usuario_id),
      UNIQUE(evento_id, pessoa_externa_id)
    )
  `);

  // Onde a pessoa serviu em cada evento encerrado, inclusive do ECRI. O nome fica gravado mesmo se o evento for excluído.
  await executar(`
    CREATE TABLE IF NOT EXISTS historico_servicos (
      id ${id},${pessoa}
      movimento TEXT NOT NULL,
      evento_id INTEGER NOT NULL,
      evento_nome TEXT NOT NULL,
      equipe TEXT NOT NULL,
      papel TEXT NOT NULL,
      data_criacao ${data} DEFAULT CURRENT_TIMESTAMP,
      ${umaPessoa}
    )
  `);

  await executar(`
    CREATE TABLE IF NOT EXISTS tentativas_login_movimento (
      id ${id},
      usuario_id INTEGER UNIQUE NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      tentativas INTEGER NOT NULL DEFAULT 0,
      bloqueado_ate BIGINT NOT NULL DEFAULT 0
    )
  `);

  // Quando cada dirigente entrou, em milissegundos para não depender do fuso do banco.
  await executar(`
    CREATE TABLE IF NOT EXISTS registros_login (
      id ${id},
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      movimento TEXT NOT NULL,
      entrou_em BIGINT NOT NULL
    )
  `);
  await executar('CREATE INDEX IF NOT EXISTS idx_registros_login_usuario ON registros_login (usuario_id, entrou_em)');

  // Só na primeira carga: uma regra removida depois não pode voltar ao reiniciar.
  if (await obter('SELECT id FROM movimento_acessos LIMIT 1')) return;
  const pares = MOVIMENTOS_OPERACIONAIS.flatMap(
    movimento => ACESSOS_PADRAO[movimento].map(origem => [movimento, origem])
  );
  await executar(
    `INSERT INTO movimento_acessos (movimento, origem_visivel)
     VALUES ${pares.map(() => '(?, ?)').join(', ')}
     ON CONFLICT (movimento, origem_visivel) DO NOTHING`,
    pares.flat()
  );
}

// Trecho de WHERE com as pessoas visíveis ao movimento. Sem regra cadastrada, ninguém aparece.
// Vale a origem do cadastro e também os encontros adicionais em pessoa_movimentos.
function filtroPessoasVisiveis(movimento, tipo, alias) {
  const coluna = COLUNA_POR_TIPO[tipo];
  if (!coluna) throw new Error(`Tipo de cadastro inválido: ${tipo}`);
  if (!/^[a-z_]+$/i.test(alias || '')) throw new Error('Alias de tabela inválido');
  const codigo = normalizarMovimentoOrigem(movimento);

  return {
    sql: `(
      UPPER(TRIM(${alias}.movimento_origem)) IN (
        SELECT ma.origem_visivel FROM movimento_acessos ma WHERE ma.movimento = ?
      )
      OR EXISTS (
        SELECT 1 FROM pessoa_movimentos pm
        JOIN movimento_acessos ma ON ma.origem_visivel = pm.movimento
        WHERE pm.${coluna} = ${alias}.id AND ma.movimento = ?
      )
    )`,
    params: [codigo, codigo]
  };
}

// Quando alguém sem cadastro vira usuário, seus vínculos com os movimentos vão junto.
async function transferirVinculosParaUsuario(database, pessoaExternaId, usuarioId) {
  for (const tabela of ['pessoa_movimentos', 'movimento_participacoes', 'movimento_presencas', 'movimento_evento_pessoas', 'historico_servicos', 'responsaveis']) {
    await database.run(
      `UPDATE ${tabela} SET usuario_id = ?, pessoa_externa_id = NULL WHERE pessoa_externa_id = ?`,
      [usuarioId, pessoaExternaId]
    );
  }
}

// O cadastro é compartilhado: excluir pelo ECRI apagaria a pessoa também dos demais.
async function mensagemSeParticipaDeOutroMovimento(database, tipo, ids) {
  if (!ids.length) return '';
  const linhas = await database.all(
    `SELECT DISTINCT movimento FROM movimento_participacoes
     WHERE ${COLUNA_POR_TIPO[tipo]} IN (${ids.map(() => '?').join(', ')}) ORDER BY movimento`,
    ids
  );
  return linhas.length
    ? `Este cadastro não pode ser excluído porque também é usado por: ${linhas.map(l => l.movimento).join(', ')}`
    : '';
}

// Cada pessoa dirige um movimento só; nos demais é coordenadora ou equipista.
async function mensagemSeDirigeOutroMovimento(database, usuarioId, movimento) {
  const outro = await database.get(
    `SELECT movimento FROM (
       SELECT 'ECRI' AS movimento FROM usuarios WHERE id = ? AND perfil = 'equipe_dirigente'
       UNION ALL
       SELECT movimento FROM movimento_participacoes WHERE usuario_id = ? AND perfil = 'equipe_dirigente'
     ) dirigidos WHERE movimento <> ?`,
    [usuarioId, usuarioId, movimento]
  );
  return outro
    ? `Esta pessoa já é dirigente do ${outro.movimento}. Nos outros movimentos ela só pode ser coordenadora ou equipista`
    : '';
}

module.exports = {
  MOVIMENTOS_OPERACIONAIS,
  MOVIMENTOS_COM_AREA_PROPRIA,
  ACESSOS_PADRAO,
  COLUNA_POR_TIPO,
  criarTabelasMovimentos,
  filtroPessoasVisiveis,
  transferirVinculosParaUsuario,
  mensagemSeParticipaDeOutroMovimento,
  mensagemSeDirigeOutroMovimento
};
