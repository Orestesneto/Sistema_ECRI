const express = require('express');
const jwt = require('jsonwebtoken');
const database = require('../config/database');
const { enviarFoto } = require('../utils/enviarFoto');

const router = express.Router();

function obterToken(req) {
  const bearer = req.headers.authorization?.split(' ')[1];
  return bearer || req.query.token || '';
}

function verificarAcessoFoto(req, res, next) {
  const token = obterToken(req);
  if (!token) return res.status(401).send('Token nao fornecido');

  try {
    req.usuario = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).send('Token invalido');
  }
}

router.get('/:tipo/:id', verificarAcessoFoto, async (req, res) => {
  try {
    const tipo = req.params.tipo;
    const id = Number(req.params.id);
    if (!['usuario', 'externo'].includes(tipo) || !id) {
      return res.status(400).send('Imagem invalida');
    }

    const tabela = tipo === 'externo' ? 'pessoas_externas' : 'usuarios';
    const row = await database.get(`SELECT foto_perfil FROM ${tabela} WHERE id = ?`, [id]);
    enviarFoto(res, row?.foto_perfil);
  } catch (err) {
    console.error(err);
    res.status(500).send('Erro ao carregar imagem');
  }
});

module.exports = router;
