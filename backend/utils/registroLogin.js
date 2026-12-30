const database = require('../config/database');

const LIMITE = 100;

// Só de quem é dirigente do ECRI ou de algum movimento. Uma falha aqui não pode impedir a entrada.
async function registrarLogin(usuarioId, movimento) {
  try {
    const dirigente = await database.get(
      `SELECT id FROM usuarios
       WHERE id = ? AND (perfil = 'equipe_dirigente'
         OR id IN (SELECT usuario_id FROM movimento_participacoes WHERE perfil = 'equipe_dirigente'))`,
      [usuarioId]
    );
    if (!dirigente) return;
    await database.run(
      'INSERT INTO registros_login (usuario_id, movimento, entrou_em) VALUES (?, ?, ?)',
      [usuarioId, movimento, Date.now()]
    );
  } catch (err) {
    console.error('Erro ao registrar login:', err.message);
  }
}

async function listarLogins(usuarioId) {
  const [{ total }, logins] = await Promise.all([
    database.get('SELECT COUNT(*) AS total FROM registros_login WHERE usuario_id = ?', [usuarioId]),
    database.all(
      'SELECT movimento, entrou_em FROM registros_login WHERE usuario_id = ? ORDER BY entrou_em DESC, id DESC LIMIT ?',
      [usuarioId, LIMITE]
    )
  ]);
  return { total: Number(total), logins: logins.map(login => ({ ...login, entrou_em: Number(login.entrou_em) })) };
}

module.exports = { registrarLogin, listarLogins };
