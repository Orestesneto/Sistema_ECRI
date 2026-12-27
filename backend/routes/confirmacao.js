const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const database = require('../config/database');
const { transferirFinanceiroExterno } = require('../utils/financeiroExternos');
const { normalizarMovimentoOrigem, movimentoOrigemValido, movimentoOrigemCasal } = require('../utils/movimentoOrigem');
const { apenasNumeros, cpfValido } = require('../utils/cpf');
const { normalizarAnoEncontro, anoEncontroValido } = require('../utils/anoEncontro');
const { registrarHistorico } = require('../utils/historico');
const { validarTelefoneUnico, normalizarCampoTelefoneContato } = require('../utils/telefone');
const { normalizarParoquia, paroquiaValida } = require('../utils/paroquia');
const { transferirVinculosParaUsuario } = require('../utils/acessoMovimentos');
const { processarFotoPerfil } = require('../utils/foto');

const router = express.Router();

function lerToken(token) {
  return jwt.verify(token, process.env.JWT_SECRET);
}

function responderErroConfirmacao(res, err, operacao) {
  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({ codigo: 'LINK_EXPIRADO', erro: 'Este link de participação expirou. Solicite um novo link à equipe dirigente.' });
  }
  if (['JsonWebTokenError', 'NotBeforeError'].includes(err.name)) {
    return res.status(401).json({ codigo: 'LINK_INVALIDO', erro: 'Este link de participação é inválido. Abra o link completo recebido no WhatsApp ou solicite um novo à equipe dirigente.' });
  }
  if (err.code === '23505' || err.code === 'SQLITE_CONSTRAINT') {
    return res.status(409).json({ erro: 'CPF ou contato já cadastrado. Nenhuma alteração foi salva nesta tentativa.' });
  }
  console.error(`Erro ao ${operacao} confirmação:`, err);
  return res.status(500).json({ codigo: 'ERRO_CONFIRMACAO', erro: operacao === 'carregar'
    ? 'Não foi possível carregar os dados. Tente abrir este mesmo link novamente em instantes.'
    : 'Não foi possível salvar a confirmação. Seus campos foram mantidos na tela. Tente novamente em instantes.' });
}

function linkJaUtilizado(status) {
  return ['confirmado', 'negou', 'desistiu'].includes(status);
}

async function tokenConfirmacaoJaUtilizado(dadosToken) {
  if (!dadosToken.jti) return false;
  const token = await database.get(
    'SELECT jti FROM tokens_confirmacao_utilizados WHERE jti = ?',
    [dadosToken.jti]
  );
  return Boolean(token);
}

async function marcarTokenConfirmacaoUtilizado(dadosToken) {
  if (!dadosToken.jti) return;
  await database.run(
    `INSERT OR IGNORE INTO tokens_confirmacao_utilizados (jti, tipo_cadastro, participante_id)
     VALUES (?, ?, ?)`,
    [dadosToken.jti, dadosToken.tipo, dadosToken.id]
  );
}

router.get('/:token', async (req, res) => {
  try {
    const dadosToken = lerToken(req.params.token);
    const tabela = dadosToken.tipo === 'externo' ? 'pessoas_externas' : 'usuarios';

    if (!['externo', 'usuario'].includes(dadosToken.tipo)) {
      return res.status(400).json({ erro: 'Link inválido' });
    }

    if (await tokenConfirmacaoJaUtilizado(dadosToken)) {
      return res.json({
        confirmacao_concluida: true,
        mensagem: 'Seus dados e sua participação já foram atualizados com sucesso.'
      });
    }

    const camposExtras = dadosToken.tipo === 'externo'
      ? ', cpf, data_nascimento, NULL AS toca_instrumento, NULL AS instrumentos, NULL AS canta, NULL AS equipes_servidas'
      : ', cpf, data_nascimento, toca_instrumento, instrumentos, canta, equipes_servidas';
    const participante = await database.get(
      `SELECT id, nome_completo, nome_cracha, telefone, movimento_origem, ano_encontro, foto_perfil,
              paroquia, restricao_medica, restricao_alimentar, restricao_medicacao, status, equipe
              ${camposExtras}
       FROM ${tabela}
       WHERE id = ?`,
      [dadosToken.id]
    );

    if (!participante) {
      return res.status(404).json({ erro: 'Participante não encontrado' });
    }

    if (!dadosToken.jti && linkJaUtilizado(participante.status)) {
      return res.status(403).json({ erro: 'Este link de confirmação já foi utilizado' });
    }

    res.json({ ...participante, tipo_cadastro: dadosToken.tipo });
  } catch (err) {
    return responderErroConfirmacao(res, err, 'carregar');
  }
});

async function processarConfirmacao(req, res) {
    const dadosToken = lerToken(req.params.token);
    const tabela = dadosToken.tipo === 'externo' ? 'pessoas_externas' : 'usuarios';
    const {
      nome_completo,
      nome_cracha,
      telefone,
      paroquia,
      movimento_origem,
      ano_encontro,
      restricao_medica,
      restricao_alimentar,
      restricao_medicacao,
      toca_instrumento,
      instrumentos,
      canta,
      equipes_servidas,
      status,
      foto_perfil,
      cpf,
      data_nascimento
    } = req.body;
    const statusPermitidos = ['confirmado', 'negou', 'desistiu'];

    if (!['externo', 'usuario'].includes(dadosToken.tipo)) {
      return res.status(400).json({ erro: 'Link inválido' });
    }

    if (await tokenConfirmacaoJaUtilizado(dadosToken)) {
      return res.json({
        confirmacao_concluida: true,
        mensagem: 'Seus dados e sua participação já foram atualizados com sucesso.'
      });
    }

    const obrigatorios = [
      ['Nome completo', nome_completo], ['Nome para o crachá', nome_cracha],
      ['Telefone WhatsApp', telefone], ['Paróquia', paroquia],
      ['Você toca algum instrumento?', toca_instrumento], ['Você canta?', canta],
      ['Movimento de origem', movimento_origem], ['Ano do encontro', ano_encontro],
      ['Participação', status], ['Foto de perfil', foto_perfil]
    ];
    if (dadosToken.tipo === 'externo') {
      obrigatorios.push(['CPF', cpf], ['Data de nascimento', data_nascimento]);
    }
    if (toca_instrumento === 'sim') obrigatorios.push(['Quais instrumentos?', instrumentos]);
    const camposPendentes = obrigatorios
      .filter(([, valor]) => valor == null || !String(valor).trim())
      .map(([rotulo]) => rotulo);
    if (camposPendentes.length) {
      return res.status(400).json({
        erro: `Preencha os campos obrigatórios: ${camposPendentes.join('; ')}.`,
        campos_pendentes: camposPendentes
      });
    }

    if (!nome_completo || !nome_cracha || !telefone || !paroquia || !toca_instrumento || !canta || !movimentoOrigemValido(movimento_origem) || !anoEncontroValido(ano_encontro) || !statusPermitidos.includes(status)) {
      return res.status(400).json({ erro: 'Preencha nome, crachá, telefone, paróquia, instrumento, canto, movimento, ano do encontro e status válidos' });
    }

    if (!['sim', 'nao'].includes(toca_instrumento) || !['sim', 'nao'].includes(canta)) {
      return res.status(400).json({ erro: 'Informe sim ou não para instrumento e canto' });
    }

    const nomeCompleto = String(nome_completo).trim().toUpperCase();
    const nomeCracha = String(nome_cracha).trim().toUpperCase();
    const movimentoOrigem = normalizarMovimentoOrigem(movimento_origem);
    const telefoneNormalizado = normalizarCampoTelefoneContato(telefone);
    const anoEncontro = normalizarAnoEncontro(ano_encontro);
    const paroquiaNormalizada = normalizarParoquia(paroquia);
    const instrumentosNormalizados = toca_instrumento === 'sim'
      ? String(instrumentos || '').trim().toUpperCase()
      : '';
    const equipesServidas = Array.isArray(equipes_servidas)
      ? equipes_servidas.map(item => String(item || '').trim().toUpperCase()).filter(Boolean)
      : [];
    const cpfNumeros = apenasNumeros(cpf);
    const nascimentoNumeros = apenasNumeros(data_nascimento);

    if (dadosToken.tipo === 'externo' && (cpfNumeros.length !== 11 || nascimentoNumeros.length !== 8)) {
      return res.status(400).json({ erro: 'CPF deve ter 11 numeros e data de nascimento deve ter 8 numeros' });
    }

    if (dadosToken.tipo === 'externo' && !cpfValido(cpfNumeros)) {
      return res.status(400).json({ erro: 'CPF inválido' });
    }

    if (!paroquiaValida(paroquiaNormalizada)) {
      return res.status(400).json({ erro: 'Paróquia inválida' });
    }

    if (toca_instrumento === 'sim' && !instrumentosNormalizados) {
      return res.status(400).json({ erro: 'Informe quais instrumentos você toca' });
    }

    if (movimentoOrigemCasal(movimentoOrigem) && (!nomeCompleto.includes(' E ') || nomeCracha !== nomeCompleto)) {
      return res.status(400).json({ erro: 'Para ECC ou Jovens EJC casados, informe marido e esposa. O cracha deve ficar MARIDO E ESPOSA' });
    }

    const participanteAtual = await database.get(`
      SELECT status, equipe, perfil, evento_id, lista_espera,
             pessoa_impedida_servir, pessoa_impedida_motivos
      FROM ${tabela} WHERE id = ?${database.usingPostgres ? ' FOR UPDATE' : ''}
    `, [dadosToken.id]);

    if (await tokenConfirmacaoJaUtilizado(dadosToken)) {
      return res.json({ confirmacao_concluida: true, mensagem: 'Seus dados e sua participação já foram atualizados com sucesso.' });
    }

    if (!participanteAtual) {
      return res.status(404).json({ erro: 'Participante não encontrado' });
    }

    if (!dadosToken.jti && linkJaUtilizado(participanteAtual.status)) {
      return res.status(403).json({ erro: 'Este link de confirmação já foi utilizado' });
    }

    if (dadosToken.tipo === 'externo') {
      const cpfExistente = await database.get('SELECT id FROM usuarios WHERE cpf = ?', [cpfNumeros]);
      if (cpfExistente) {
        return res.status(400).json({ erro: 'CPF já cadastrado' });
      }
    }

    const telefoneUnico = await validarTelefoneUnico(database, telefoneNormalizado, movimentoOrigem, {
      ignorarUsuarioId: dadosToken.tipo === 'usuario' ? dadosToken.id : null,
      ignorarPessoaExternaId: dadosToken.tipo === 'externo' ? dadosToken.id : null
    });
    if (!telefoneUnico.valido) {
      return res.status(400).json({ erro: telefoneUnico.erro });
    }

    const fotoValidada = await processarFotoPerfil(foto_perfil, { obrigatoria: true, prefixo: 'usuarios' });
    if (fotoValidada.erro) {
      return res.status(400).json({ erro: fotoValidada.erro });
    }
    const fotoPerfil = fotoValidada.fotoPerfil;
    const statusFinal = participanteAtual.status === 'contato_errado' ? 'pendente' : status;

    if (dadosToken.tipo === 'externo') {
      const senhaHash = await bcrypt.hash(nascimentoNumeros, 10);
      const emailTemporario = `${cpfNumeros}@sem-cadastro.ecri.local`;

      const resultadoUsuario = await database.run(
        `INSERT INTO usuarios (
          email, senha, nome_completo, nome_cracha, telefone, paroquia, cpf, data_nascimento,
          movimento_origem, ano_encontro, foto_perfil, restricao_medica, restricao_alimentar,
          restricao_medicacao, toca_instrumento, instrumentos, canta, equipes_servidas, perfil, status, equipe,
          evento_id, lista_espera, pessoa_impedida_servir, pessoa_impedida_motivos
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          emailTemporario,
          senhaHash,
          nomeCompleto,
          nomeCracha,
          telefoneNormalizado,
          paroquiaNormalizada,
          cpfNumeros,
          nascimentoNumeros,
          movimentoOrigem,
          anoEncontro,
          fotoPerfil,
          restricao_medica || '',
          restricao_alimentar || '',
          restricao_medicacao || '',
          toca_instrumento,
          instrumentosNormalizados,
          canta,
          JSON.stringify(equipesServidas),
          participanteAtual.perfil === 'coordenador' ? 'coordenador' : 'equipista',
          statusFinal,
          participanteAtual.equipe,
          participanteAtual.evento_id || null,
          Number(participanteAtual.lista_espera || 0),
          Number(participanteAtual.pessoa_impedida_servir || 0),
          participanteAtual.pessoa_impedida_motivos || null
        ]
      );
      await registrarHistorico(resultadoUsuario.lastID, 'participacao_confirmada', {
        origem: 'link_externo',
        status: statusFinal,
        perfil_preservado: participanteAtual.perfil || null,
        equipe_preservada: participanteAtual.equipe || null
      }, { obrigatorio: true });

      await transferirVinculosParaUsuario(database, dadosToken.id, resultadoUsuario.lastID);
      await transferirFinanceiroExterno(database, dadosToken.id, resultadoUsuario.lastID);

      // Mantém o registro de origem para preservar as presenças vinculadas.
      // CPF, nome e contato atualizados permitem identificar o cadastro já convertido.
      await database.run(
        `UPDATE pessoas_externas
         SET nome_completo = ?, nome_cracha = ?, telefone = ?, cpf = ?,
             data_nascimento = ?, movimento_origem = ?, ano_encontro = ?,
             paroquia = ?, foto_perfil = ?, status = ?
         WHERE id = ?`,
        [nomeCompleto, nomeCracha, telefoneNormalizado, cpfNumeros, nascimentoNumeros,
          movimentoOrigem, anoEncontro, paroquiaNormalizada, fotoPerfil, statusFinal, dadosToken.id]
      );
    } else {
      await database.run(
        `UPDATE usuarios
         SET nome_completo = ?, nome_cracha = ?, telefone = ?, paroquia = ?, movimento_origem = ?,
             ano_encontro = ?, restricao_medica = ?, restricao_alimentar = ?, restricao_medicacao = ?,
             toca_instrumento = ?, instrumentos = ?, canta = ?, equipes_servidas = ?,
             status = ?, foto_perfil = ?
         WHERE id = ?`,
        [
          nomeCompleto,
          nomeCracha,
          telefoneNormalizado,
          paroquiaNormalizada,
          movimentoOrigem,
          anoEncontro,
          restricao_medica || '',
          restricao_alimentar || '',
          restricao_medicacao || '',
          toca_instrumento,
          instrumentosNormalizados,
          canta,
          JSON.stringify(equipesServidas),
          statusFinal,
          fotoPerfil,
          dadosToken.id
        ]
      );
      await registrarHistorico(dadosToken.id, 'participacao_confirmada', {
        origem: 'link_usuario',
        status: statusFinal
      }, { obrigatorio: true });
    }

    await marcarTokenConfirmacaoUtilizado(dadosToken);

    return res.json({ mensagem: 'Confirmação enviada com sucesso' });
}

router.put('/:token', async (req, res) => {
  try {
    const resultado = await database.transaction(async () => {
      const resposta = {
        statusCode: 200,
        status(codigo) { this.statusCode = codigo; return this; },
        json(payload) { return { codigo: this.statusCode, payload }; }
      };
      return processarConfirmacao(req, resposta);
    });
    return res.status(resultado.codigo).json(resultado.payload);
  } catch (err) {
    return responderErroConfirmacao(res, err, 'salvar');
  }
});

module.exports = router;
