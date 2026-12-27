const { ehUrlImagem } = require('./supabaseStorage');

function extrairImagemDataUrl(valor) {
  const texto = String(valor || '');
  const match = texto.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;

  return {
    tipo: match[1],
    buffer: Buffer.from(match[2], 'base64')
  };
}

// A foto pode estar no Supabase (URL) ou no próprio banco (Base64).
function enviarFoto(res, fotoPerfil) {
  if (ehUrlImagem(fotoPerfil)) {
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.redirect(fotoPerfil);
  }

  const imagem = extrairImagemDataUrl(fotoPerfil);
  if (!imagem) return res.status(404).send('Imagem nao encontrada');

  res.setHeader('Content-Type', imagem.tipo);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  return res.send(imagem.buffer);
}

module.exports = { enviarFoto };
