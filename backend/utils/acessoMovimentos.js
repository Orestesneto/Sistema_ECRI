const { MOVIMENTO_JOVENS_EJC_CASADOS, normalizarMovimentoOrigem } = require('./movimentoOrigem');

// Movimentos que possuem equipe dirigente própria. Jovens casados é apenas uma origem.
const MOVIMENTOS_OPERACIONAIS = ['ECRI', 'ECC', 'EC', 'EJC', 'EAC'];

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

  // Encontros que a pessoa fez (pode haver mais de um).
  await executar(`
    CREATE TABLE IF NOT EXISTS pessoa_movimentos (
      id ${id},${pessoa}
      movimento TEXT NOT NULL,
      fonte TEXT NOT NULL DEFAULT 'manual',
      data_criacao ${data} DEFAULT CURRENT_TIMESTAMP,
      ${umaPessoa},
      UNIQUE(movimento, usuario_id),
      UNIQUE(movimento, pessoa_externa_id)
    )
  `);

  // Situação da pessoa dentro de cada movimento em que serve.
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
function filtroPessoasVisiveis(movimento, tipo, alias) {
  const coluna = COLUNA_POR_TIPO[tipo];
  if (!coluna) throw new Error(`Tipo de cadastro inválido: ${tipo}`);
  if (!/^[a-z_]+$/i.test(alias || '')) throw new Error('Alias de tabela inválido');

  return {
    sql: `EXISTS (
      SELECT 1 FROM pessoa_movimentos pm
      JOIN movimento_acessos ma ON ma.origem_visivel = pm.movimento
      WHERE pm.${coluna} = ${alias}.id AND ma.movimento = ?
    )`,
    params: [normalizarMovimentoOrigem(movimento)]
  };
}

// Copia os cadastros atuais para o ECRI. Pode ser repetida enquanto as telas
// ainda gravarem em usuarios/pessoas_externas, que seguem como fonte oficial.
async function migrarCadastrosParaEcri(database) {
  await database.transaction(async () => {
    for (const [tabela, coluna] of [['usuarios', 'usuario_id'], ['pessoas_externas', 'pessoa_externa_id']]) {
      // Remove origem antiga se o movimento foi corrigido no cadastro.
      await database.run(`
        DELETE FROM pessoa_movimentos
        WHERE fonte = 'legado' AND ${coluna} IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM ${tabela} p
          WHERE p.id = pessoa_movimentos.${coluna}
            AND UPPER(TRIM(p.movimento_origem)) = pessoa_movimentos.movimento
        )
      `);
      await database.run(`
        INSERT INTO pessoa_movimentos (${coluna}, movimento, fonte)
        SELECT p.id, UPPER(TRIM(p.movimento_origem)), 'legado' FROM ${tabela} p
        WHERE TRIM(COALESCE(p.movimento_origem, '')) <> ''
        ON CONFLICT (movimento, ${coluna}) DO NOTHING
      `);
      await database.run(`
        INSERT INTO movimento_participacoes (
          ${coluna}, movimento, perfil, status, equipe, evento_id,
          lista_espera, pessoa_impedida_servir, pessoa_impedida_motivos
        )
        SELECT p.id, 'ECRI', p.perfil, p.status, p.equipe, p.evento_id,
               p.lista_espera, p.pessoa_impedida_servir, p.pessoa_impedida_motivos
        FROM ${tabela} p WHERE 1 = 1
        ON CONFLICT (movimento, ${coluna}) DO UPDATE SET
          perfil = excluded.perfil, status = excluded.status, equipe = excluded.equipe,
          evento_id = excluded.evento_id, lista_espera = excluded.lista_espera,
          pessoa_impedida_servir = excluded.pessoa_impedida_servir,
          pessoa_impedida_motivos = excluded.pessoa_impedida_motivos
      `);
    }
  });

  const contar = async sql => Number((await database.get(sql)).total);
  return {
    cadastros: await contar('SELECT (SELECT COUNT(*) FROM usuarios) + (SELECT COUNT(*) FROM pessoas_externas) AS total'),
    origens: await contar('SELECT COUNT(*) AS total FROM pessoa_movimentos'),
    participacoes: await contar("SELECT COUNT(*) AS total FROM movimento_participacoes WHERE movimento = 'ECRI'")
  };
}

module.exports = {
  MOVIMENTOS_OPERACIONAIS,
  ACESSOS_PADRAO,
  criarTabelasMovimentos,
  filtroPessoasVisiveis,
  migrarCadastrosParaEcri
};
