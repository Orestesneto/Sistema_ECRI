const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { Pool } = require('pg');

const DEFAULT_BACKUP = path.join(__dirname, '..', 'backups', 'sistema_ecri-20260712-222450.db');
const sourceArg = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const sourcePath = path.resolve(sourceArg || DEFAULT_BACKUP);
const force = process.argv.includes('--force');
const resume = process.argv.includes('--resume');

if (!process.env.DATABASE_URL) {
  console.error('Defina DATABASE_URL com a connection string do Neon antes de executar.');
  process.exit(1);
}

if (!fs.existsSync(sourcePath)) {
  console.error(`Backup SQLite nao encontrado: ${sourcePath}`);
  process.exit(1);
}

const TABLE_ORDER = [
  'usuarios',
  'configuracoes',
  'tokens_confirmacao_utilizados',
  'links_encurtados',
  'equipes',
  'eventos',
  'evento_usuarios',
  'pessoas_externas',
  'historico',
  'usuarios_excluidos',
  'reunioes',
  'presencas_reuniao',
  'mensagens_chamada_enviadas',
  'notificacoes',
  'dispositivos_push',
  'pagamentos',
  'solicitacoes_blusa',
  'almoxarifado_itens',
  'almoxarifado_protocolos',
  'almoxarifado_protocolo_itens',
  'almoxarifado_devolucoes',
  'almoxarifado_aceites'
];

function abrirSqlite(filename) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(filename, sqlite3.OPEN_READONLY, (err) => {
      if (err) reject(err);
      else resolve(db);
    });
  });
}

function sqliteAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

function sqliteClose(db) {
  return new Promise((resolve, reject) => {
    db.close((err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

async function getPostgresColumns(pool, table) {
  const result = await pool.query(
    `SELECT column_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
      ORDER BY ordinal_position`,
    [table]
  );
  return result.rows.map((row) => row.column_name);
}

async function getSqliteColumns(db, table) {
  const columns = await sqliteAll(db, `PRAGMA table_info(${quoteIdent(table)})`);
  return columns.map((column) => column.name);
}

async function tableExistsInSqlite(db, table) {
  const rows = await sqliteAll(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [table]
  );
  return rows.length > 0;
}

async function ensureTargetIsSafe(pool) {
  const result = await pool.query(`
    SELECT table_name
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_type = 'BASE TABLE'
     ORDER BY table_name
  `);

  let total = 0;
  for (const row of result.rows) {
    const count = await pool.query(`SELECT COUNT(*)::int AS total FROM ${quoteIdent(row.table_name)}`);
    total += count.rows[0].total;
  }

  if (total > 0 && !force && !resume) {
    throw new Error(
      `O banco Postgres de destino ja tem ${total} registros. ` +
      'Para sobrescrever um banco Neon novo, rode novamente com --force.'
    );
  }

  if (force && result.rows.length > 0) {
    const tables = result.rows.map((row) => quoteIdent(row.table_name)).join(', ');
    await pool.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
  }
}

async function copyTable(sqliteDb, pool, table, context = {}) {
  if (!(await tableExistsInSqlite(sqliteDb, table))) return { table, copied: 0, skipped: true };

  const sqliteColumns = await getSqliteColumns(sqliteDb, table);
  const postgresColumns = await getPostgresColumns(pool, table);
  const columns = sqliteColumns.filter((column) => postgresColumns.includes(column));

  if (columns.length === 0) return { table, copied: 0, skipped: true };

  const rows = await sqliteAll(
    sqliteDb,
    `SELECT ${columns.map(quoteIdent).join(', ')} FROM ${quoteIdent(table)}`
  );

  if (rows.length === 0) return { table, copied: 0, skipped: false };

  if (resume) {
    const targetCount = await pool.query(`SELECT COUNT(*)::int AS total FROM ${quoteIdent(table)}`);
    if (targetCount.rows[0].total === rows.length) {
      return { table, copied: 0, skipped: false, complete: true };
    }
  }

  const columnSql = columns.map(quoteIdent).join(', ');
  const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
  const insertSql = `INSERT INTO ${quoteIdent(table)} (${columnSql}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;

  let copied = 0;
  for (const row of rows) {
    if (table === 'eventos' && columns.includes('criado_por') && !context.userIds?.has(row.criado_por)) {
      row.criado_por = context.fallbackUserId;
    }

    const values = columns.map((column) => row[column]);
    const result = await pool.query(insertSql, values);
    copied += result.rowCount;
  }

  if (postgresColumns.includes('id')) {
    await pool.query(
      `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM ${quoteIdent(table)}), 1), true)`,
      [table]
    ).catch(() => {});
  }

  return { table, copied, skipped: false };
}

async function main() {
  const sqliteDb = await abrirSqlite(sourcePath);
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes('sslmode=disable')
      ? false
      : { rejectUnauthorized: false }
  });

  try {
    process.env.SKIP_DB_SEED = '1';
    const database = require('../backend/config/database');
    await database.initDb();

    await ensureTargetIsSafe(pool);

    const users = await sqliteAll(sqliteDb, 'SELECT id, perfil FROM usuarios ORDER BY CASE WHEN perfil = ? THEN 0 ELSE 1 END, id', ['equipe_dirigente']);
    const context = {
      userIds: new Set(users.map((user) => user.id)),
      fallbackUserId: users[0]?.id
    };

    if (!context.fallbackUserId) {
      throw new Error('Backup nao contem usuarios para corrigir referencias orfas.');
    }

    for (const table of TABLE_ORDER) {
      const result = await copyTable(sqliteDb, pool, table, context);
      const suffix = result.skipped
        ? 'ignorada'
        : result.complete
          ? 'já completa'
          : `${result.copied} registros`;
      console.log(`${table}: ${suffix}`);
    }

    const counts = {};
    for (const table of ['usuarios', 'pessoas_externas', 'pagamentos', 'solicitacoes_blusa']) {
      const result = await pool.query(`SELECT COUNT(*)::int AS total FROM ${quoteIdent(table)}`);
      counts[table] = result.rows[0].total;
    }

    console.log('Migracao concluida:', counts);
  } finally {
    await sqliteClose(sqliteDb);
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Falha na migracao:', error.message);
  process.exit(1);
});
