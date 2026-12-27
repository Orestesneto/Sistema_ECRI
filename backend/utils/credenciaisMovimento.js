const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const MAX_TENTATIVAS = 5;
const BLOQUEIO_MS = 15 * 60 * 1000;
const VALIDADE_CODIGO_MS = 7 * 24 * 60 * 60 * 1000;
const TAMANHO_MINIMO_SENHA = 8;
// Mantém o mesmo tempo de resposta quando o CPF não existe.
const HASH_FICTICIO = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

const hashCodigo = codigo => crypto.createHash('sha256')
  .update(String(codigo || '').replace(/[^a-z0-9]/gi, '').toUpperCase()).digest('hex');

// Chave derivada: as rotas do ECRI rejeitam este token e esta área rejeita os do ECRI.
function segredoMovimento() {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET não configurado');
  return `${process.env.JWT_SECRET}:movimento`;
}

function assinarSessao({ usuarioId, movimento, versao }) {
  return jwt.sign({ id: usuarioId, movimento, versao }, segredoMovimento(), { expiresIn: '12h' });
}

function lerSessao(token) {
  return jwt.verify(token, segredoMovimento());
}

async function gerarCodigoAtivacao(database, usuarioId) {
  const codigo = crypto.randomBytes(6).toString('hex').toUpperCase();
  await database.run(
    `INSERT INTO credenciais_movimento (usuario_id, codigo_hash, codigo_expira)
     VALUES (?, ?, ?)
     ON CONFLICT (usuario_id) DO UPDATE SET
       codigo_hash = excluded.codigo_hash, codigo_expira = excluded.codigo_expira`,
    [usuarioId, hashCodigo(codigo), Date.now() + VALIDADE_CODIGO_MS]
  );
  return codigo.match(/.{4}/g).join('-');
}

// O código só funciona uma vez. Trocar a versão encerra as sessões abertas.
async function ativarSenha(database, cpf, codigo, senha) {
  const senhaHash = await bcrypt.hash(senha, 10);
  const resultado = await database.run(
    `UPDATE credenciais_movimento
     SET senha_hash = ?, codigo_hash = NULL, codigo_expira = NULL,
         tentativas = 0, bloqueado_ate = 0, versao = versao + 1
     WHERE usuario_id = (SELECT id FROM usuarios WHERE cpf = ?)
       AND codigo_hash = ? AND codigo_expira > ?`,
    [senhaHash, cpf, hashCodigo(codigo), Date.now()]
  );
  return resultado.changes > 0;
}

async function autenticar(database, cpf, senha) {
  const credencial = await database.get(
    `SELECT c.* FROM credenciais_movimento c JOIN usuarios u ON u.id = c.usuario_id WHERE u.cpf = ?`,
    [cpf]
  );
  const agora = Date.now();
  if (credencial && Number(credencial.bloqueado_ate) > agora) return { bloqueado: true };

  if (credencial) {
    // Conta antes de comparar, para tentativas simultâneas não escaparem do limite.
    await database.run(
      `UPDATE credenciais_movimento SET
         bloqueado_ate = CASE WHEN tentativas + 1 >= ? THEN ? ELSE bloqueado_ate END,
         tentativas = CASE WHEN tentativas + 1 >= ? THEN 0 ELSE tentativas + 1 END
       WHERE usuario_id = ?`,
      [MAX_TENTATIVAS, agora + BLOQUEIO_MS, MAX_TENTATIVAS, credencial.usuario_id]
    );
  }

  const correta = await bcrypt.compare(String(senha || ''), credencial?.senha_hash || HASH_FICTICIO);
  if (!correta || !credencial?.senha_hash) return {};
  await database.run(
    'UPDATE credenciais_movimento SET tentativas = 0, bloqueado_ate = 0 WHERE usuario_id = ?',
    [credencial.usuario_id]
  );
  return { usuarioId: credencial.usuario_id, versao: credencial.versao };
}

module.exports = {
  TAMANHO_MINIMO_SENHA,
  assinarSessao,
  lerSessao,
  gerarCodigoAtivacao,
  ativarSenha,
  autenticar
};
