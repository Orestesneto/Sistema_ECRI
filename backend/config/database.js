const path = require('path');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
const { criarTabelasMovimentos } = require('../utils/acessoMovimentos');
const { criarTabelasFinanceiroExternos } = require('../utils/financeiroExternos');
const transacaoAtual = new AsyncLocalStorage();
let sqlitePath;

const usingPostgres = Boolean(process.env.DATABASE_URL);
let sqlite = null;
let pgPool = null;
let initPromise = null;
let initializing = false;

if (usingPostgres) {
  const { Pool } = require('pg');
  pgPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes('sslmode=disable')
      ? false
      : { rejectUnauthorized: false }
  });
} else {
  const sqlite3 = require('sqlite3').verbose();
  const dbPath = process.env.DATABASE || (
    process.env.VERCEL
      ? path.join('/tmp', 'sistema_ecri.db')
      : path.join(__dirname, '../sistema_ecri.db')
  );
  sqlitePath = dbPath;

  sqlite = new sqlite3.Database(dbPath, (err) => {
    if (err) console.error('Erro ao conectar ao banco de dados:', err);
    else console.log('Conectado ao banco de dados SQLite');
  });
}

function prepararSqlPostgres(sql, params = []) {
  let index = 0;
  let texto = sql
    .replace(/COLLATE NOCASE/gi, '')
    .replace(/INSERT\s+OR\s+IGNORE\s+INTO\s+tokens_confirmacao_utilizados/gi, 'INSERT INTO tokens_confirmacao_utilizados');

  texto = texto.replace(/\?/g, () => `$${++index}`);

  if (/^\s*INSERT\s+INTO\s+tokens_confirmacao_utilizados/i.test(texto) && !/ON\s+CONFLICT/i.test(texto)) {
    texto += ' ON CONFLICT (jti) DO NOTHING';
  }

  const tabelaSemId = /^\s*INSERT\s+INTO\s+(configuracoes|tokens_confirmacao_utilizados|links_encurtados|almoxarifado_aceites)\b/i.test(texto);
  if (/^\s*INSERT\s+INTO/i.test(texto) && !tabelaSemId && !/RETURNING\b/i.test(texto) && !/ON\s+CONFLICT\s*\([^)]+\)\s*DO\s+UPDATE/i.test(texto)) {
    texto += ' RETURNING id';
  }

  return { texto, params };
}

async function queryPostgres(sql, params = []) {
  const { texto, params: valores } = prepararSqlPostgres(sql, params);
  return (transacaoAtual.getStore() || pgPool).query(texto, valores);
}

function runSqlite(sql, params = []) {
  return new Promise((resolve, reject) => {
    (transacaoAtual.getStore() || sqlite).run(sql, params, function(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function getSqlite(sql, params = []) {
  return new Promise((resolve, reject) => {
    (transacaoAtual.getStore() || sqlite).get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function allSqlite(sql, params = []) {
  return new Promise((resolve, reject) => {
    (transacaoAtual.getStore() || sqlite).all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

async function executar(sql, params = []) {
  if (usingPostgres) {
    const result = await queryPostgres(sql, params);
    return {
      lastID: result.rows?.[0]?.id,
      changes: result.rowCount
    };
  }

  return runSqlite(sql, params);
}

async function obter(sql, params = []) {
  if (usingPostgres) {
    const result = await queryPostgres(sql, params);
    return result.rows[0];
  }

  return getSqlite(sql, params);
}

async function listar(sql, params = []) {
  if (usingPostgres) {
    const result = await queryPostgres(sql, params);
    return result.rows;
  }

  return allSqlite(sql, params);
}

async function addColumnIfMissing(table, definition) {
  if (usingPostgres) {
    await executar(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${definition}`);
    return;
  }

  await executar(`ALTER TABLE ${table} ADD COLUMN ${definition}`).catch(() => {});
}

async function removerTaxasDuplicadasAtivas() {
  if (usingPostgres) {
    await pgPool.query(`
      DELETE FROM pagamentos
      WHERE tipo = 'taxa'
        AND status IN ('pendente', 'confirmado')
        AND id NOT IN (
          SELECT id
          FROM (
            SELECT DISTINCT ON (usuario_id) id
            FROM pagamentos
            WHERE tipo = 'taxa'
              AND status IN ('pendente', 'confirmado')
            ORDER BY usuario_id, CASE WHEN status = 'confirmado' THEN 0 ELSE 1 END, id ASC
          ) manter
        )
    `);
    return;
  }

  await executar(`
    DELETE FROM pagamentos
    WHERE tipo = 'taxa'
      AND status IN ('pendente', 'confirmado')
      AND id NOT IN (
        SELECT id
        FROM (
          SELECT p.id
          FROM pagamentos p
          WHERE p.tipo = 'taxa'
            AND p.status IN ('pendente', 'confirmado')
            AND p.id = (
              SELECT p2.id
              FROM pagamentos p2
              WHERE p2.usuario_id = p.usuario_id
                AND p2.tipo = 'taxa'
                AND p2.status IN ('pendente', 'confirmado')
              ORDER BY CASE WHEN p2.status = 'confirmado' THEN 0 ELSE 1 END, p2.id ASC
              LIMIT 1
            )
        )
      )
  `);
}

async function initPostgres() {
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      senha TEXT NOT NULL,
      nome_completo TEXT NOT NULL,
      nome_cracha TEXT NOT NULL,
      telefone TEXT NOT NULL,
      paroquia TEXT,
      cpf TEXT UNIQUE,
      data_nascimento TEXT,
      ano_encontro TEXT,
      toca_instrumento TEXT,
      instrumentos TEXT,
      canta TEXT,
      equipes_servidas TEXT,
      movimento_origem TEXT NOT NULL,
      foto_perfil TEXT,
      restricao_medica TEXT,
      restricao_alimentar TEXT,
      restricao_medicacao TEXT,
      perfil TEXT NOT NULL DEFAULT 'equipista',
      status TEXT DEFAULT 'pendente',
      data_cadastro TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      equipe TEXT,
      lista_espera INTEGER DEFAULT 0,
      pessoa_impedida_servir INTEGER DEFAULT 0,
      pessoa_impedida_motivos TEXT
    )
  `);

  await addColumnIfMissing('usuarios', 'cpf TEXT UNIQUE');
  await addColumnIfMissing('usuarios', 'data_nascimento TEXT');
  await addColumnIfMissing('usuarios', 'ano_encontro TEXT');
  await addColumnIfMissing('usuarios', 'toca_instrumento TEXT');
  await addColumnIfMissing('usuarios', 'instrumentos TEXT');
  await addColumnIfMissing('usuarios', 'canta TEXT');
  await addColumnIfMissing('usuarios', 'equipes_servidas TEXT');
  await addColumnIfMissing('usuarios', 'paroquia TEXT');
  await addColumnIfMissing('usuarios', 'lista_espera INTEGER DEFAULT 0');
  await addColumnIfMissing('usuarios', 'pessoa_impedida_servir INTEGER DEFAULT 0');
  await addColumnIfMissing('usuarios', 'pessoa_impedida_motivos TEXT');
  await addColumnIfMissing('usuarios', 'evento_id INTEGER');
  await pgPool.query(`
    UPDATE usuarios u
    SET cpf = NULL
    WHERE cpf IS NOT NULL
      AND cpf <> ''
      AND id <> (
        SELECT MAX(u2.id)
        FROM usuarios u2
        WHERE u2.cpf = u.cpf
      )
  `);
  await pgPool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS usuarios_cpf_unico
    ON usuarios (cpf)
    WHERE cpf IS NOT NULL AND cpf <> ''
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS configuracoes (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL,
      data_atualizacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS tokens_confirmacao_utilizados (
      jti TEXT PRIMARY KEY,
      tipo_cadastro TEXT NOT NULL,
      participante_id INTEGER NOT NULL,
      data_utilizacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS links_encurtados (
      codigo TEXT PRIMARY KEY,
      destino TEXT NOT NULL,
      data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS pagamentos (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      tipo TEXT NOT NULL,
      valor DOUBLE PRECISION NOT NULL,
      status TEXT DEFAULT 'pendente',
      data_solicitacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      data_confirmacao TIMESTAMP,
      forma_pagamento TEXT,
      mercado_pago_preference_id TEXT,
      mercado_pago_payment_id TEXT,
      mercado_pago_init_point TEXT,
      mercado_pago_sandbox_init_point TEXT,
      pix_qr_code TEXT,
      pix_qr_code_base64 TEXT,
      referencia_externa TEXT,
      confirmado_por INTEGER
    )
  `);
  await addColumnIfMissing('pagamentos', 'forma_pagamento TEXT');
  await addColumnIfMissing('pagamentos', 'mercado_pago_preference_id TEXT');
  await addColumnIfMissing('pagamentos', 'mercado_pago_payment_id TEXT');
  await addColumnIfMissing('pagamentos', 'mercado_pago_init_point TEXT');
  await addColumnIfMissing('pagamentos', 'mercado_pago_sandbox_init_point TEXT');
  await addColumnIfMissing('pagamentos', 'pix_qr_code TEXT');
  await addColumnIfMissing('pagamentos', 'pix_qr_code_base64 TEXT');
  await addColumnIfMissing('pagamentos', 'referencia_externa TEXT');
  await removerTaxasDuplicadasAtivas();

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS solicitacoes_blusa (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      tamanho TEXT NOT NULL,
      valor DOUBLE PRECISION,
      status TEXT DEFAULT 'pendente',
      data_solicitacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      data_confirmacao TIMESTAMP,
      forma_pagamento TEXT,
      confirmado_por INTEGER
    )
  `);
  await addColumnIfMissing('solicitacoes_blusa', 'forma_pagamento TEXT');
  await addColumnIfMissing('solicitacoes_blusa', 'valor DOUBLE PRECISION');
  await addColumnIfMissing('solicitacoes_blusa', 'tamanho_atualizado_por INTEGER');
  await addColumnIfMissing('solicitacoes_blusa', 'tamanho_atualizado_em TIMESTAMP');

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS equipes (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      descricao TEXT,
      data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS historico (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL,
      acao TEXT NOT NULL,
      detalhes TEXT,
      data_acao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS usuarios_excluidos (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER,
      dados TEXT NOT NULL,
      excluido_por TEXT,
      origem TEXT,
      data_exclusao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS reunioes (
      id SERIAL PRIMARY KEY,
      criada_por INTEGER NOT NULL REFERENCES usuarios(id),
      titulo TEXT NOT NULL,
      descricao TEXT,
      data_reuniao DATE NOT NULL,
      horario_inicio TIME NOT NULL,
      horario_fim TIME,
      local TEXT NOT NULL,
      status TEXT DEFAULT 'agendada',
      data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      data_atualizacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS eventos (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      descricao TEXT,
      data_evento DATE NOT NULL,
      data_termino DATE,
      local TEXT,
      criado_por INTEGER NOT NULL REFERENCES usuarios(id),
      data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS evento_usuarios (
      id SERIAL PRIMARY KEY,
      evento_id INTEGER NOT NULL REFERENCES eventos(id),
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      papel_evento TEXT NOT NULL CHECK(papel_evento IN ('coordenador', 'equipista')),
      data_escala TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(evento_id, usuario_id)
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS pessoas_externas (
      id SERIAL PRIMARY KEY,
      nome_completo TEXT NOT NULL,
      nome_cracha TEXT NOT NULL,
      telefone TEXT NOT NULL,
      paroquia TEXT,
      cpf TEXT,
      data_nascimento TEXT,
      ano_encontro TEXT,
      movimento_origem TEXT NOT NULL,
      foto_perfil TEXT,
      restricao_medica TEXT,
      restricao_alimentar TEXT,
      restricao_medicacao TEXT,
      perfil TEXT DEFAULT 'sem_cadastro',
      status TEXT DEFAULT 'pendente',
      equipe TEXT NOT NULL,
      lista_espera INTEGER DEFAULT 0,
      pessoa_impedida_servir INTEGER DEFAULT 0,
      pessoa_impedida_motivos TEXT,
      criado_por INTEGER NOT NULL REFERENCES usuarios(id),
      data_cadastro TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await addColumnIfMissing('pessoas_externas', 'restricao_medica TEXT');
  await addColumnIfMissing('pessoas_externas', 'restricao_alimentar TEXT');
  await addColumnIfMissing('pessoas_externas', 'restricao_medicacao TEXT');
  await addColumnIfMissing('pessoas_externas', 'cpf TEXT');
  await addColumnIfMissing('pessoas_externas', 'data_nascimento TEXT');
  await addColumnIfMissing('pessoas_externas', 'ano_encontro TEXT');
  await addColumnIfMissing('pessoas_externas', 'paroquia TEXT');
  await addColumnIfMissing('pessoas_externas', 'evento_id INTEGER');
  await addColumnIfMissing('pessoas_externas', 'observacao TEXT');
  await addColumnIfMissing('pessoas_externas', "perfil TEXT DEFAULT 'sem_cadastro'");
  await addColumnIfMissing('pessoas_externas', 'lista_espera INTEGER DEFAULT 0');
  await addColumnIfMissing('pessoas_externas', 'pessoa_impedida_servir INTEGER DEFAULT 0');
  await addColumnIfMissing('pessoas_externas', 'pessoa_impedida_motivos TEXT');

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS presencas_reuniao (
      id SERIAL PRIMARY KEY,
      reuniao_id INTEGER NOT NULL REFERENCES reunioes(id),
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      status TEXT NOT NULL CHECK(status IN ('presente', 'falta_justificada', 'falta')),
      observacao TEXT,
      registrada_por INTEGER NOT NULL REFERENCES usuarios(id),
      data_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(reuniao_id, usuario_id)
    )
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS presencas_reuniao_externos (
      id SERIAL PRIMARY KEY,
      reuniao_id INTEGER NOT NULL REFERENCES reunioes(id),
      pessoa_externa_id INTEGER NOT NULL REFERENCES pessoas_externas(id),
      status TEXT NOT NULL CHECK(status IN ('presente', 'falta_justificada', 'falta')),
      observacao TEXT,
      registrada_por INTEGER NOT NULL REFERENCES usuarios(id),
      data_registro TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(reuniao_id, pessoa_externa_id)
    )
  `);
  await addColumnIfMissing('eventos', 'data_termino DATE');

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS mensagens_chamada_enviadas (
      id SERIAL PRIMARY KEY,
      reuniao_id INTEGER NOT NULL REFERENCES reunioes(id),
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      tipo_mensagem TEXT NOT NULL,
      enviada_por INTEGER NOT NULL REFERENCES usuarios(id),
      data_envio TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(reuniao_id, usuario_id, tipo_mensagem)
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS notificacoes (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      titulo TEXT NOT NULL,
      mensagem TEXT NOT NULL,
      tipo TEXT NOT NULL,
      referencia_tipo TEXT,
      referencia_id INTEGER,
      lida INTEGER DEFAULT 0,
      data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS dispositivos_push (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      token TEXT UNIQUE NOT NULL,
      plataforma TEXT,
      ativo INTEGER DEFAULT 1,
      data_cadastro TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      data_atualizacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS almoxarifado_itens (
      id SERIAL PRIMARY KEY,
      nome TEXT NOT NULL,
      categoria TEXT,
      unidade TEXT NOT NULL DEFAULT 'unidade',
      estoque_total INTEGER NOT NULL DEFAULT 0,
      estoque_disponivel INTEGER NOT NULL DEFAULT 0,
      estoque_minimo INTEGER NOT NULL DEFAULT 0,
      observacao TEXT,
      ativo INTEGER NOT NULL DEFAULT 1,
      criado_por INTEGER NOT NULL REFERENCES usuarios(id),
      data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      data_atualizacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS almoxarifado_protocolos (
      id SERIAL PRIMARY KEY,
      solicitante_usuario_id INTEGER REFERENCES usuarios(id),
      solicitante TEXT NOT NULL,
      equipe TEXT,
      finalidade TEXT NOT NULL,
      data_prevista_retirada DATE,
      data_prevista_devolucao DATE,
      status TEXT NOT NULL DEFAULT 'solicitado',
      observacao TEXT,
      criado_por INTEGER NOT NULL REFERENCES usuarios(id),
      entregue_por INTEGER REFERENCES usuarios(id),
      devolvido_por INTEGER REFERENCES usuarios(id),
      data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      data_entrega TIMESTAMP,
      data_devolucao TIMESTAMP
    )
  `);
  await addColumnIfMissing('almoxarifado_protocolos', 'solicitante_usuario_id INTEGER');
  await addColumnIfMissing('almoxarifado_protocolos', 'data_prevista_retirada DATE');

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS almoxarifado_protocolo_itens (
      id SERIAL PRIMARY KEY,
      protocolo_id INTEGER NOT NULL REFERENCES almoxarifado_protocolos(id),
      item_id INTEGER NOT NULL REFERENCES almoxarifado_itens(id),
      quantidade INTEGER NOT NULL,
      quantidade_devolvida INTEGER NOT NULL DEFAULT 0
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS almoxarifado_devolucoes (
      id SERIAL PRIMARY KEY,
      protocolo_id INTEGER NOT NULL REFERENCES almoxarifado_protocolos(id),
      item_id INTEGER NOT NULL REFERENCES almoxarifado_itens(id),
      quantidade INTEGER NOT NULL,
      devolvido_por INTEGER NOT NULL REFERENCES usuarios(id),
      data_devolucao TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS mensagens_chamada_externos_enviadas (
      id SERIAL PRIMARY KEY,
      reuniao_id INTEGER NOT NULL REFERENCES reunioes(id),
      pessoa_externa_id INTEGER NOT NULL REFERENCES pessoas_externas(id),
      tipo_mensagem TEXT NOT NULL,
      enviada_por INTEGER NOT NULL REFERENCES usuarios(id),
      data_envio TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(reuniao_id, pessoa_externa_id, tipo_mensagem)
    )
  `);

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS almoxarifado_aceites (
      protocolo_id INTEGER PRIMARY KEY REFERENCES almoxarifado_protocolos(id),
      codigo TEXT UNIQUE NOT NULL,
      usuario_id INTEGER REFERENCES usuarios(id),
      data_criacao TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      data_aceite TIMESTAMP,
      ip_aceite TEXT,
      navegador_aceite TEXT
    )
  `);

  await corrigirMovimentoOrigemCadastrosEc();
  await criarTabelasMovimentos({ executar, obter, usingPostgres });
  // O dirigente também pode coordenar uma equipe do próprio movimento, sem perder o perfil.
  await addColumnIfMissing('movimento_participacoes', 'coordena INTEGER DEFAULT 0');
  await addColumnIfMissing('eventos', 'encerrado_em TIMESTAMP');
  await addColumnIfMissing('movimento_eventos', 'encerrado_em TIMESTAMP');

  if (process.env.SKIP_DB_SEED !== '1') {
    await seedDirigenteInicial();
  }
  console.log('Tabelas do banco PostgreSQL criadas/verificadas');
}

async function corrigirMovimentoOrigemCadastrosEc() {
  const nomes = `(
    'ANACLARAFREIRE(EC)',
    'MAGNA(EC)',
    'MARIACRISTINAXAVIER(EC)',
    'ROSALIA(EC)'
  )`;

  await executar(`UPDATE usuarios SET movimento_origem = 'EC' WHERE UPPER(REPLACE(nome_completo, ' ', '')) IN ${nomes} AND movimento_origem <> 'EC'`);
  await executar(`UPDATE pessoas_externas SET movimento_origem = 'EC' WHERE UPPER(REPLACE(nome_completo, ' ', '')) IN ${nomes} AND movimento_origem <> 'EC'`);
}

async function initSqlite() {
  await executar(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      senha TEXT NOT NULL,
      nome_completo TEXT NOT NULL,
      nome_cracha TEXT NOT NULL,
      telefone TEXT NOT NULL,
      paroquia TEXT,
      cpf TEXT,
      data_nascimento TEXT,
      ano_encontro TEXT,
      toca_instrumento TEXT,
      instrumentos TEXT,
      canta TEXT,
      equipes_servidas TEXT,
      movimento_origem TEXT NOT NULL,
      foto_perfil LONGTEXT,
      restricao_medica TEXT,
      restricao_alimentar TEXT,
      restricao_medicacao TEXT,
      perfil TEXT NOT NULL DEFAULT 'equipista',
      status TEXT DEFAULT 'pendente',
      data_cadastro DATETIME DEFAULT CURRENT_TIMESTAMP,
      equipe TEXT,
      lista_espera INTEGER DEFAULT 0,
      pessoa_impedida_servir INTEGER DEFAULT 0,
      pessoa_impedida_motivos TEXT
    )
  `);

  await addColumnIfMissing('usuarios', 'cpf TEXT');
  await addColumnIfMissing('usuarios', 'data_nascimento TEXT');
  await addColumnIfMissing('usuarios', 'ano_encontro TEXT');
  await addColumnIfMissing('usuarios', 'toca_instrumento TEXT');
  await addColumnIfMissing('usuarios', 'instrumentos TEXT');
  await addColumnIfMissing('usuarios', 'canta TEXT');
  await addColumnIfMissing('usuarios', 'equipes_servidas TEXT');
  await addColumnIfMissing('usuarios', 'paroquia TEXT');
  await addColumnIfMissing('usuarios', 'lista_espera INTEGER DEFAULT 0');
  await addColumnIfMissing('usuarios', 'pessoa_impedida_servir INTEGER DEFAULT 0');
  await addColumnIfMissing('usuarios', 'pessoa_impedida_motivos TEXT');
  await addColumnIfMissing('usuarios', 'evento_id INTEGER');

  await executar(`CREATE TABLE IF NOT EXISTS configuracoes (chave TEXT PRIMARY KEY, valor TEXT NOT NULL, data_atualizacao DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await executar(`CREATE TABLE IF NOT EXISTS tokens_confirmacao_utilizados (jti TEXT PRIMARY KEY, tipo_cadastro TEXT NOT NULL, participante_id INTEGER NOT NULL, data_utilizacao DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await executar(`CREATE TABLE IF NOT EXISTS links_encurtados (codigo TEXT PRIMARY KEY, destino TEXT NOT NULL, data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await executar(`
    CREATE TABLE IF NOT EXISTS pagamentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER NOT NULL,
      tipo TEXT NOT NULL,
      valor REAL NOT NULL,
      status TEXT DEFAULT 'pendente',
      data_solicitacao DATETIME DEFAULT CURRENT_TIMESTAMP,
      data_confirmacao DATETIME,
      forma_pagamento TEXT,
      mercado_pago_preference_id TEXT,
      mercado_pago_payment_id TEXT,
      mercado_pago_init_point TEXT,
      mercado_pago_sandbox_init_point TEXT,
      pix_qr_code TEXT,
      pix_qr_code_base64 TEXT,
      referencia_externa TEXT,
      confirmado_por INTEGER,
      FOREIGN KEY(usuario_id) REFERENCES usuarios(id)
    )
  `);
  await addColumnIfMissing('pagamentos', 'forma_pagamento TEXT');
  await addColumnIfMissing('pagamentos', 'mercado_pago_preference_id TEXT');
  await addColumnIfMissing('pagamentos', 'mercado_pago_payment_id TEXT');
  await addColumnIfMissing('pagamentos', 'mercado_pago_init_point TEXT');
  await addColumnIfMissing('pagamentos', 'mercado_pago_sandbox_init_point TEXT');
  await addColumnIfMissing('pagamentos', 'pix_qr_code TEXT');
  await addColumnIfMissing('pagamentos', 'pix_qr_code_base64 TEXT');
  await addColumnIfMissing('pagamentos', 'referencia_externa TEXT');
  await removerTaxasDuplicadasAtivas();

  await executar(`
    CREATE TABLE IF NOT EXISTS solicitacoes_blusa (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER NOT NULL,
      tamanho TEXT NOT NULL,
      valor REAL,
      status TEXT DEFAULT 'pendente',
      data_solicitacao DATETIME DEFAULT CURRENT_TIMESTAMP,
      data_confirmacao DATETIME,
      forma_pagamento TEXT,
      confirmado_por INTEGER,
      FOREIGN KEY(usuario_id) REFERENCES usuarios(id)
    )
  `);
  await addColumnIfMissing('solicitacoes_blusa', 'forma_pagamento TEXT');
  await addColumnIfMissing('solicitacoes_blusa', 'valor REAL');
  await addColumnIfMissing('solicitacoes_blusa', 'tamanho_atualizado_por INTEGER');
  await addColumnIfMissing('solicitacoes_blusa', 'tamanho_atualizado_em DATETIME');

  await executar(`CREATE TABLE IF NOT EXISTS equipes (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, descricao TEXT, data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await executar(`CREATE TABLE IF NOT EXISTS historico (id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL, acao TEXT NOT NULL, detalhes TEXT, data_acao DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(usuario_id) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS usuarios_excluidos (id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER, dados TEXT NOT NULL, excluido_por TEXT, origem TEXT, data_exclusao DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  await executar(`
    CREATE TABLE IF NOT EXISTS reunioes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      criada_por INTEGER NOT NULL,
      titulo TEXT NOT NULL,
      descricao TEXT,
      data_reuniao DATE NOT NULL,
      horario_inicio TIME NOT NULL,
      horario_fim TIME,
      local TEXT NOT NULL,
      status TEXT DEFAULT 'agendada',
      data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP,
      data_atualizacao DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(criada_por) REFERENCES usuarios(id)
    )
  `);
  await executar(`CREATE TABLE IF NOT EXISTS eventos (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, descricao TEXT, data_evento DATE NOT NULL, data_termino DATE, local TEXT, criado_por INTEGER NOT NULL, data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(criado_por) REFERENCES usuarios(id))`);
  await addColumnIfMissing('eventos', 'data_termino DATE');
  await executar(`CREATE TABLE IF NOT EXISTS evento_usuarios (id INTEGER PRIMARY KEY AUTOINCREMENT, evento_id INTEGER NOT NULL, usuario_id INTEGER NOT NULL, papel_evento TEXT NOT NULL CHECK(papel_evento IN ('coordenador', 'equipista')), data_escala DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(evento_id, usuario_id), FOREIGN KEY(evento_id) REFERENCES eventos(id), FOREIGN KEY(usuario_id) REFERENCES usuarios(id))`);
  await executar(`
    CREATE TABLE IF NOT EXISTS pessoas_externas (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome_completo TEXT NOT NULL,
      nome_cracha TEXT NOT NULL,
      telefone TEXT NOT NULL,
      paroquia TEXT,
      cpf TEXT,
      data_nascimento TEXT,
      ano_encontro TEXT,
      movimento_origem TEXT NOT NULL,
      foto_perfil LONGTEXT,
      restricao_medica TEXT,
      restricao_alimentar TEXT,
      restricao_medicacao TEXT,
      perfil TEXT DEFAULT 'sem_cadastro',
      status TEXT DEFAULT 'pendente',
      equipe TEXT NOT NULL,
      lista_espera INTEGER DEFAULT 0,
      pessoa_impedida_servir INTEGER DEFAULT 0,
      pessoa_impedida_motivos TEXT,
      criado_por INTEGER NOT NULL,
      data_cadastro DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(criado_por) REFERENCES usuarios(id)
    )
  `);
  await addColumnIfMissing('pessoas_externas', 'restricao_medica TEXT');
  await addColumnIfMissing('pessoas_externas', 'restricao_alimentar TEXT');
  await addColumnIfMissing('pessoas_externas', 'restricao_medicacao TEXT');
  await addColumnIfMissing('pessoas_externas', 'cpf TEXT');
  await addColumnIfMissing('pessoas_externas', 'data_nascimento TEXT');
  await addColumnIfMissing('pessoas_externas', 'ano_encontro TEXT');
  await addColumnIfMissing('pessoas_externas', 'paroquia TEXT');
  await addColumnIfMissing('pessoas_externas', 'evento_id INTEGER');
  await addColumnIfMissing('pessoas_externas', 'observacao TEXT');
  await addColumnIfMissing('pessoas_externas', "perfil TEXT DEFAULT 'sem_cadastro'");
  await addColumnIfMissing('pessoas_externas', 'lista_espera INTEGER DEFAULT 0');
  await addColumnIfMissing('pessoas_externas', 'pessoa_impedida_servir INTEGER DEFAULT 0');
  await addColumnIfMissing('pessoas_externas', 'pessoa_impedida_motivos TEXT');
  await executar(`CREATE TABLE IF NOT EXISTS presencas_reuniao (id INTEGER PRIMARY KEY AUTOINCREMENT, reuniao_id INTEGER NOT NULL, usuario_id INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('presente', 'falta_justificada', 'falta')), observacao TEXT, registrada_por INTEGER NOT NULL, data_registro DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(reuniao_id, usuario_id), FOREIGN KEY(reuniao_id) REFERENCES reunioes(id), FOREIGN KEY(usuario_id) REFERENCES usuarios(id), FOREIGN KEY(registrada_por) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS presencas_reuniao_externos (id INTEGER PRIMARY KEY AUTOINCREMENT, reuniao_id INTEGER NOT NULL, pessoa_externa_id INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('presente', 'falta_justificada', 'falta')), observacao TEXT, registrada_por INTEGER NOT NULL, data_registro DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(reuniao_id, pessoa_externa_id), FOREIGN KEY(reuniao_id) REFERENCES reunioes(id), FOREIGN KEY(pessoa_externa_id) REFERENCES pessoas_externas(id), FOREIGN KEY(registrada_por) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS mensagens_chamada_enviadas (id INTEGER PRIMARY KEY AUTOINCREMENT, reuniao_id INTEGER NOT NULL, usuario_id INTEGER NOT NULL, tipo_mensagem TEXT NOT NULL, enviada_por INTEGER NOT NULL, data_envio DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(reuniao_id, usuario_id, tipo_mensagem), FOREIGN KEY(reuniao_id) REFERENCES reunioes(id), FOREIGN KEY(usuario_id) REFERENCES usuarios(id), FOREIGN KEY(enviada_por) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS mensagens_chamada_externos_enviadas (id INTEGER PRIMARY KEY AUTOINCREMENT, reuniao_id INTEGER NOT NULL, pessoa_externa_id INTEGER NOT NULL, tipo_mensagem TEXT NOT NULL, enviada_por INTEGER NOT NULL, data_envio DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(reuniao_id, pessoa_externa_id, tipo_mensagem), FOREIGN KEY(reuniao_id) REFERENCES reunioes(id), FOREIGN KEY(pessoa_externa_id) REFERENCES pessoas_externas(id), FOREIGN KEY(enviada_por) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS notificacoes (id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL, titulo TEXT NOT NULL, mensagem TEXT NOT NULL, tipo TEXT NOT NULL, referencia_tipo TEXT, referencia_id INTEGER, lida INTEGER DEFAULT 0, data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(usuario_id) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS dispositivos_push (id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL, token TEXT UNIQUE NOT NULL, plataforma TEXT, ativo INTEGER DEFAULT 1, data_cadastro DATETIME DEFAULT CURRENT_TIMESTAMP, data_atualizacao DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(usuario_id) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS almoxarifado_itens (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, categoria TEXT, unidade TEXT NOT NULL DEFAULT 'unidade', estoque_total INTEGER NOT NULL DEFAULT 0, estoque_disponivel INTEGER NOT NULL DEFAULT 0, estoque_minimo INTEGER NOT NULL DEFAULT 0, observacao TEXT, ativo INTEGER NOT NULL DEFAULT 1, criado_por INTEGER NOT NULL, data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP, data_atualizacao DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(criado_por) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS almoxarifado_protocolos (id INTEGER PRIMARY KEY AUTOINCREMENT, solicitante_usuario_id INTEGER, solicitante TEXT NOT NULL, equipe TEXT, finalidade TEXT NOT NULL, data_prevista_retirada DATE, data_prevista_devolucao DATE, status TEXT NOT NULL DEFAULT 'solicitado', observacao TEXT, criado_por INTEGER NOT NULL, entregue_por INTEGER, devolvido_por INTEGER, data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP, data_entrega DATETIME, data_devolucao DATETIME, FOREIGN KEY(solicitante_usuario_id) REFERENCES usuarios(id), FOREIGN KEY(criado_por) REFERENCES usuarios(id), FOREIGN KEY(entregue_por) REFERENCES usuarios(id), FOREIGN KEY(devolvido_por) REFERENCES usuarios(id))`);
  await addColumnIfMissing('almoxarifado_protocolos', 'solicitante_usuario_id INTEGER');
  await addColumnIfMissing('almoxarifado_protocolos', 'data_prevista_retirada DATE');
  await executar(`CREATE TABLE IF NOT EXISTS almoxarifado_protocolo_itens (id INTEGER PRIMARY KEY AUTOINCREMENT, protocolo_id INTEGER NOT NULL, item_id INTEGER NOT NULL, quantidade INTEGER NOT NULL, quantidade_devolvida INTEGER NOT NULL DEFAULT 0, FOREIGN KEY(protocolo_id) REFERENCES almoxarifado_protocolos(id), FOREIGN KEY(item_id) REFERENCES almoxarifado_itens(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS almoxarifado_devolucoes (id INTEGER PRIMARY KEY AUTOINCREMENT, protocolo_id INTEGER NOT NULL, item_id INTEGER NOT NULL, quantidade INTEGER NOT NULL, devolvido_por INTEGER NOT NULL, data_devolucao DATETIME DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(protocolo_id) REFERENCES almoxarifado_protocolos(id), FOREIGN KEY(item_id) REFERENCES almoxarifado_itens(id), FOREIGN KEY(devolvido_por) REFERENCES usuarios(id))`);
  await executar(`CREATE TABLE IF NOT EXISTS almoxarifado_aceites (protocolo_id INTEGER PRIMARY KEY, codigo TEXT UNIQUE NOT NULL, usuario_id INTEGER, data_criacao DATETIME DEFAULT CURRENT_TIMESTAMP, data_aceite DATETIME, ip_aceite TEXT, navegador_aceite TEXT, FOREIGN KEY(protocolo_id) REFERENCES almoxarifado_protocolos(id), FOREIGN KEY(usuario_id) REFERENCES usuarios(id))`);

  await corrigirMovimentoOrigemCadastrosEc();
  await criarTabelasMovimentos({ executar, obter, usingPostgres });
  // O dirigente também pode coordenar uma equipe do próprio movimento, sem perder o perfil.
  await addColumnIfMissing('movimento_participacoes', 'coordena INTEGER DEFAULT 0');
  await addColumnIfMissing('eventos', 'encerrado_em DATETIME');
  await addColumnIfMissing('movimento_eventos', 'encerrado_em DATETIME');

  if (process.env.SKIP_DB_SEED !== '1') {
    await seedDirigenteInicial();
  }
  console.log('Tabelas do banco SQLite criadas/verificadas');
}

async function seedDirigenteInicial() {
  const cpf = String(process.env.INITIAL_DIRIGENTE_CPF || '11111111111').replace(/\D/g, '');
  const senha = String(process.env.INITIAL_DIRIGENTE_SENHA || '01012000').trim();
  const email = String(process.env.INITIAL_DIRIGENTE_EMAIL || `${cpf}@cpf.ecri.local`).trim().toLowerCase();
  const nomeCompleto = String(process.env.INITIAL_DIRIGENTE_NOME || 'ADMINISTRADOR DO SISTEMA').trim().toUpperCase();
  const nomeCracha = String(process.env.INITIAL_DIRIGENTE_CRACHA || 'ADMIN').trim().toUpperCase();
  const telefone = String(process.env.INITIAL_DIRIGENTE_TELEFONE || '(11) 99999-9999').trim();
  const dataNascimento = String(process.env.INITIAL_DIRIGENTE_DATA_NASCIMENTO || senha).replace(/\D/g, '');

  if (!cpf || !senha) return;

  const senhaHash = await bcrypt.hash(senha, 10);
  const usuario = await obter('SELECT id FROM usuarios WHERE cpf = ?', [cpf]);
  if (usuario) return;

  await executar(
    `INSERT INTO usuarios (
      email, senha, nome_completo, nome_cracha, telefone, paroquia, cpf, data_nascimento,
      ano_encontro, toca_instrumento, instrumentos, canta, equipes_servidas,
      movimento_origem, perfil, status, equipe
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      email,
      senhaHash,
      nomeCompleto,
      nomeCracha,
      telefone,
      'SAO PEDRO E SAO PAULO',
      cpf,
      dataNascimento,
      '2026',
      'nao',
      '',
      'nao',
      JSON.stringify([]),
      'ECRI',
      'equipe_dirigente',
      'confirmado',
      'EQUIPE DIRIGENTE'
    ]
  );
}

// A versão muda sozinha quando o código que cria as tabelas muda.
function versaoEsquema() {
  const partes = [initPostgres, corrigirMovimentoOrigemCadastrosEc, criarTabelasMovimentos, criarTabelasFinanceiroExternos, seedDirigenteInicial];
  return crypto.createHash('sha256').update(partes.map(String).join('\n')).digest('hex');
}

// Na Vercel cada instância nova passa por aqui: conferir todas as tabelas a cada partida custava vários segundos.
async function prepararPostgres() {
  const versao = versaoEsquema();
  const salva = await obter("SELECT valor FROM configuracoes WHERE chave = 'versao_esquema'").catch(err => {
    if (err.code === '42P01') return null; // Banco novo, ainda sem tabelas.
    throw err;
  });
  if (salva?.valor === versao) return removerTaxasDuplicadasAtivas();

  await initPostgres();
  await criarTabelasFinanceiroExternos(executar, true);
  await executar(
    `INSERT INTO configuracoes (chave, valor) VALUES ('versao_esquema', ?)
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, data_atualizacao = CURRENT_TIMESTAMP`,
    [versao]
  );
}

const initDb = () => {
  if (!initPromise) {
    initializing = true;
    initPromise = (usingPostgres ? prepararPostgres() : initSqlite().then(() => criarTabelasFinanceiroExternos(executar, false)))
      .finally(() => {
        initializing = false;
      });
  }

  return initPromise;
};

async function ensureReady() {
  if (!initPromise) initDb();
  await initPromise;
}

module.exports = {
  transaction: async (acao) => {
    await ensureReady();
    // Dentro de outra transação, participa dela em vez de abrir uma segunda conexão.
    if (transacaoAtual.getStore()) return acao({ run: executar });
    const conexao = usingPostgres ? await pgPool.connect() : await new Promise((resolve, reject) => {
      const db = new (require('sqlite3').Database)(sqlitePath, err => err ? reject(err) : resolve(db));
    });
    if (!usingPostgres) conexao.configure('busyTimeout', 15000);
    try {
      return await transacaoAtual.run(conexao, async () => {
        await executar(usingPostgres ? 'BEGIN' : 'BEGIN IMMEDIATE');
        try {
          const resultado = await acao({ run: executar });
          await executar('COMMIT');
          return resultado;
        } catch (err) {
          await executar('ROLLBACK');
          throw err;
        }
      });
    } finally {
      if (usingPostgres) conexao.release();
      else await new Promise((resolve, reject) => conexao.close(err => err ? reject(err) : resolve()));
    }
  },
  db: sqlite || pgPool,
  usingPostgres,
  initDb,
  run: async (sql, params = []) => {
    await ensureReady();
    return executar(sql, params);
  },
  get: async (sql, params = []) => {
    await ensureReady();
    return obter(sql, params);
  },
  all: async (sql, params = []) => {
    await ensureReady();
    return listar(sql, params);
  }
};
