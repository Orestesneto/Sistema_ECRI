const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { Pool } = require('pg');

const outputArg = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
const outputPath = path.resolve(outputArg || path.join(__dirname, '..', 'backups', `postgres-export-${timestamp}.db`));
const summaryPath = outputPath.replace(/\.db$/i, '.summary.json');

if (!process.env.DATABASE_URL) {
  console.error('Defina DATABASE_URL com a connection string do Postgres antes de executar.');
  process.exit(1);
}

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);

function sqliteRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function sqliteType(pgType) {
  if (/int|serial|numeric|double|real|decimal/i.test(pgType)) return 'NUMERIC';
  return 'TEXT';
}

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes('sslmode=disable')
      ? false
      : { rejectUnauthorized: false }
  });
  const sqlite = new sqlite3.Database(outputPath);
  const summary = { output: outputPath, tables: {} };

  try {
    const tablesResult = await pool.query(`
      SELECT table_name
        FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_type = 'BASE TABLE'
       ORDER BY table_name
    `);

    for (const { table_name: table } of tablesResult.rows) {
      const columnsResult = await pool.query(`
        SELECT column_name, data_type
          FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = $1
         ORDER BY ordinal_position
      `, [table]);

      const columns = columnsResult.rows;
      if (columns.length === 0) continue;

      await sqliteRun(
        sqlite,
        `CREATE TABLE ${quoteIdent(table)} (${columns.map((column) => `${quoteIdent(column.column_name)} ${sqliteType(column.data_type)}`).join(', ')})`
      );

      const rowsResult = await pool.query(`SELECT * FROM ${quoteIdent(table)} ORDER BY 1`);
      const columnNames = columns.map((column) => column.column_name);
      const insertSql = `INSERT INTO ${quoteIdent(table)} (${columnNames.map(quoteIdent).join(', ')}) VALUES (${columnNames.map(() => '?').join(', ')})`;

      await sqliteRun(sqlite, 'BEGIN TRANSACTION');
      for (const row of rowsResult.rows) {
        const values = columnNames.map((column) => {
          const value = row[column];
          if (value instanceof Date) return value.toISOString();
          if (value && typeof value === 'object') return JSON.stringify(value);
          return value;
        });
        await sqliteRun(sqlite, insertSql, values);
      }
      await sqliteRun(sqlite, 'COMMIT');

      summary.tables[table] = rowsResult.rows.length;
      console.log(`${table}: ${rowsResult.rows.length}`);
    }

    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
    console.log(`Backup SQLite: ${outputPath}`);
    console.log(`Resumo: ${summaryPath}`);
  } catch (error) {
    try { await sqliteRun(sqlite, 'ROLLBACK'); } catch {}
    throw error;
  } finally {
    await new Promise((resolve) => sqlite.close(resolve));
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Falha ao exportar:', error.message);
  process.exit(1);
});
