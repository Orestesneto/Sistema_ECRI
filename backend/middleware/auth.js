const jwt = require('jsonwebtoken');
const database = require('../config/database');

const verificarToken = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];

  if (!token) {
    return res.status(401).json({ erro: 'Token não fornecido' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.usuario = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ erro: 'Token inválido' });
  }
};

// O login dura anos, então o perfil é lido do banco: quem deixa de ser dirigente perde o acesso na hora.
const verificarPerfil = (perfisPermitidos) => {
  return async (req, res, next) => {
    try {
      const usuario = req.usuario.id && await database.get('SELECT perfil FROM usuarios WHERE id = ?', [req.usuario.id]);
      if (!usuario || !perfisPermitidos.includes(usuario.perfil)) {
        return res.status(403).json({ erro: 'Acesso negado' });
      }
      req.usuario.perfil = usuario.perfil;
      next();
    } catch (err) {
      console.error(err);
      res.status(500).json({ erro: 'Erro ao verificar acesso' });
    }
  };
};

module.exports = {
  verificarToken,
  verificarPerfil
};
