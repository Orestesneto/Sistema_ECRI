// Copia os cadastros atuais para a estrutura por movimento, vinculando todos ao ECRI.
// Uso: node scripts/migrar-movimentos.js --aplicar
// Usa DATABASE_URL (Postgres) ou DATABASE (SQLite). Faça backup antes.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../backend/.env') });

const destino = process.env.DATABASE_URL
  ? `Postgres em ${new URL(process.env.DATABASE_URL).host}`
  : `SQLite em ${path.resolve(process.env.DATABASE || path.join(__dirname, '../backend/sistema_ecri.db'))}`;
console.log(`Destino: ${destino}`);

if (!process.argv.includes('--aplicar')) {
  console.log('Nada foi alterado. Faça um backup e repita com --aplicar para gravar.');
  process.exit(0);
}

process.env.SKIP_DB_SEED = '1';
const database = require('../backend/config/database');
const { migrarCadastrosParaEcri } = require('../backend/utils/acessoMovimentos');

migrarCadastrosParaEcri(database)
  .then(resumo => console.log('Migração concluída:', resumo))
  .catch(err => {
    console.error('Falha na migração:', err.message);
    process.exitCode = 1;
  })
  .finally(() => (database.usingPostgres ? database.db.end() : database.db.close()));
