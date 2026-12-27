const database = require('../config/database');

async function registrarHistorico(usuarioId, acao, detalhes = {}, opcoes = {}) {
  try {
    await database.run(
      'INSERT INTO historico (usuario_id, acao, detalhes) VALUES (?, ?, ?)',
      [usuarioId || 0, acao, JSON.stringify(detalhes)]
    );
  } catch (err) {
    if (opcoes.obrigatorio) throw err;
    console.error('Erro ao registrar historico:', err.message);
  }
}

module.exports = {
  registrarHistorico
};
