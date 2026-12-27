const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const MAX_TENTATIVAS = 5;
const BLOQUEIO_MS = 15 * 60 * 1000;
// Mantém o mesmo tempo de resposta quando o CPF não tem acesso.
const HASH_FICTICIO = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);

// Chave derivada: as rotas do ECRI rejeitam este token e esta área rejeita os do ECRI.
function segredoMovimento() {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET não configurado');
  return `${process.env.JWT_SECRET}:movimento`;
}

function assinarSessao({ usuarioId, movimento }) {
  return jwt.sign({ id: usuarioId, movimento }, segredoMovimento(), { expiresIn: '12h' });
}

function lerSessao(token) {
  return jwt.verify(token, segredoMovimento());
}

// Mesma credencial do ECRI (CPF e data de nascimento), para quem tem perfil no movimento.
async function autenticar(database, { cpf, dataNascimento, movimento }) {
  const membro = await database.get(
    `SELECT u.id, u.senha, t.bloqueado_ate
     FROM usuarios u
     JOIN movimento_participacoes mp ON mp.usuario_id = u.id
     LEFT JOIN tentativas_login_movimento t ON t.usuario_id = u.id
     WHERE u.cpf = ? AND mp.movimento = ? AND mp.perfil IN ('equipe_dirigente', 'coordenador', 'equipista')`,
    [cpf, movimento]
  );
  const agora = Date.now();
  if (Number(membro?.bloqueado_ate || 0) > agora) return { bloqueado: true };

  if (membro) {
    // Conta antes de comparar, para tentativas simultâneas não escaparem do limite.
    await database.run(
      `INSERT INTO tentativas_login_movimento (usuario_id, tentativas) VALUES (?, 0)
       ON CONFLICT (usuario_id) DO NOTHING`,
      [membro.id]
    );
    await database.run(
      `UPDATE tentativas_login_movimento SET
         bloqueado_ate = CASE WHEN tentativas + 1 >= ? THEN ? ELSE bloqueado_ate END,
         tentativas = CASE WHEN tentativas + 1 >= ? THEN 0 ELSE tentativas + 1 END
       WHERE usuario_id = ?`,
      [MAX_TENTATIVAS, agora + BLOQUEIO_MS, MAX_TENTATIVAS, membro.id]
    );
  }

  const correta = await bcrypt.compare(dataNascimento, membro?.senha || HASH_FICTICIO);
  if (!membro || !correta) return {};
  await database.run(
    'UPDATE tentativas_login_movimento SET tentativas = 0, bloqueado_ate = 0 WHERE usuario_id = ?',
    [membro.id]
  );
  return { usuarioId: membro.id };
}

module.exports = { assinarSessao, lerSessao, autenticar };
