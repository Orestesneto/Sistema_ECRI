const express = require('express');
const { filtrarExternosJaCadastrados, reconciliarCadastrosRelatorio } = require('../utils/cadastroParticipantes');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const database = require('../config/database');
const { verificarToken, verificarPerfil } = require('../middleware/auth');
const { normalizarMovimentoOrigem, movimentoOrigemValido } = require('../utils/movimentoOrigem');
const { normalizarExperienciaPerfil } = require('../utils/experienciaPerfil');
const { normalizarAnoEncontro, anoEncontroValido } = require('../utils/anoEncontro');
const { registrarHistorico } = require('../utils/historico');
const { normalizarParoquia, paroquiaValida } = require('../utils/paroquia');
const { aplicarRegraSemEquipe, equipeSemEquipe, normalizarEquipe } = require('../utils/equipes');
const { obterConfiguracao, pedidosBlusaBloqueados } = require('../utils/configuracoes');
const { VALOR_BLUSA_UNICA, recalcularValoresBlusasUsuario } = require('../utils/precoBlusa');
const { obterTaxasPorMovimento } = require('../utils/precoTaxa');
const { criarRouterFinanceiroExternos, listarFinanceiroExternos } = require('./coordenadorExternos');
const { processarFotoPerfil } = require('../utils/foto');
const { criarNotificacao, criarNotificacoesParaEquipe } = require('../utils/notificacoes');

const router = express.Router();

const EQUIPES_MENSAGEM_WHATSAPP = [
  { equipe: 'Arco Iris', titulo: '🌈🌈 Arco-Íris 🌈🌈' },
  { equipe: 'Animadores', titulo: '🎤🎤 Animadores 🎤🎤' },
  { equipe: 'Anjos da Alegria', titulo: '🤡🎉👼🏼 Anjos da Alegria 🤡🎉👼🏼' },
  { equipe: 'Anjos da Guarda', titulo: '😇👼🏼 Anjo da Guarda 😇👼🏼' },
  { equipe: 'Bandinha', titulo: '🪗🥁🔊🎻 Bandinha 🪗🥁🔊🎻' },
  { equipe: 'Boa Acao', titulo: '🥛🚽 💊 Boa Ação 🥛🚽 💊' },
  { equipe: 'ECRI SHOP', titulo: '🛍️💸🤑 ECRI SHOP 🛍️💸🤑' },
  { equipe: 'Escrita', titulo: '🖨️💻✍🏼 Escrita 🖨️💻✍🏼' },
  { equipe: 'Missa e Oracao', titulo: '📿🙏🏼⛪ Missa e Oração 📿🙏🏼⛪' },
  { equipe: 'Papa Lanche', titulo: '🍪🥠🍟 Papa Lanche 🍪🥠🍟' },
  { equipe: 'Pombo Correio', titulo: '📬📮🕊️ Pombo Correio 📬📮🕊️' },
  { equipe: 'Ranguinho', titulo: '🍴🍽️🥣 Ranguinho 🍴🍽️🥣' },
  { equipe: 'Som e Iluminacao', titulo: '💡🔦🔊🎤 Som e Iluminação 💡🔦🔊🎤' },
  { equipe: 'Teatrinho', titulo: '🎭🎭🎭 Teatrinho 🎭🎭🎭' },
  { equipe: 'Vassourinha', titulo: '🚽🧹🪠🚾 Vassourinha 🚽🧹🪠🚾' }
];

const EQUIPES_MENSAGEM_WHATSAPP_UTF8 = [
  { equipe: 'Arco Iris', titulo: '🌈🌈 Arco-Íris 🌈🌈' },
  { equipe: 'Animadores', titulo: '🎤🎤 Animadores 🎤🎤' },
  { equipe: 'Anjos da Alegria', titulo: '🤡🎉👼🏼 Anjos da Alegria 🤡🎉👼🏼' },
  { equipe: 'Anjos da Guarda', titulo: '😇👼🏼 Anjo da Guarda 😇👼🏼' },
  { equipe: 'Bandinha', titulo: '🪗🥁🔊🎻 Bandinha 🪗🥁🔊🎻' },
  { equipe: 'Boa Acao', titulo: '🥛🚽💊 Boa Ação 🥛🚽💊' },
  { equipe: 'ECRI SHOP', titulo: '🛍️💸🤑 ECRI SHOP 🛍️💸🤑' },
  { equipe: 'Escrita', titulo: '🖨️💻✍🏼 Escrita 🖨️💻✍🏼' },
  { equipe: 'Missa e Oracao', titulo: '📿🙏🏼⛪ Missa e Oração 📿🙏🏼⛪' },
  { equipe: 'Papa Lanche', titulo: '🍪🥠🍟 Papa Lanche 🍪🥠🍟' },
  { equipe: 'Pombo Correio', titulo: '📬📮🕊️ Pombo Correio 📬📮🕊️' },
  { equipe: 'Ranguinho', titulo: '🍴🍽️🥣 Ranguinho 🍴🍽️🥣' },
  { equipe: 'Som e Iluminacao', titulo: '💡🔦🔊🎤 Som e Iluminação 💡🔦🔊🎤' },
  { equipe: 'Teatrinho', titulo: '🎭🎭🎭 Teatrinho 🎭🎭🎭' },
  { equipe: 'Vassourinha', titulo: '🚽🧹🪠🚾 Vassourinha 🚽🧹🪠🚾' }
];

const EQUIPES_MENSAGEM_WHATSAPP_SEGURAS = [
  { equipe: 'Arco Iris', titulo: '\u{1F308}\u{1F308} Arco-\u00cdris \u{1F308}\u{1F308}' },
  { equipe: 'Animadores', titulo: '\u{1F3A4}\u{1F3A4} Animadores \u{1F3A4}\u{1F3A4}' },
  { equipe: 'Anjos da Alegria', titulo: '\u{1F921}\u{1F389}\u{1F47C}\u{1F3FC} Anjos da Alegria \u{1F921}\u{1F389}\u{1F47C}\u{1F3FC}' },
  { equipe: 'Anjos da Guarda', titulo: '\u{1F607}\u{1F47C}\u{1F3FC} Anjo da Guarda \u{1F607}\u{1F47C}\u{1F3FC}' },
  { equipe: 'Bandinha', titulo: '\u{1FA97}\u{1F941}\u{1F50A}\u{1F3BB} Bandinha \u{1FA97}\u{1F941}\u{1F50A}\u{1F3BB}' },
  { equipe: 'Boa Acao', titulo: '\u{1F95B}\u{1F6BD}\u{1F48A} Boa A\u00e7\u00e3o \u{1F95B}\u{1F6BD}\u{1F48A}' },
  { equipe: 'ECRI SHOP', titulo: '\u{1F6CD}\uFE0F\u{1F4B8}\u{1F911} ECRI SHOP \u{1F6CD}\uFE0F\u{1F4B8}\u{1F911}' },
  { equipe: 'Escrita', titulo: '\u{1F5A8}\uFE0F\u{1F4BB}\u270D\u{1F3FC} Escrita \u{1F5A8}\uFE0F\u{1F4BB}\u270D\u{1F3FC}' },
  { equipe: 'Missa e Oracao', titulo: '\u{1F4FF}\u{1F64F}\u{1F3FC}\u26EA Missa e Ora\u00e7\u00e3o \u{1F4FF}\u{1F64F}\u{1F3FC}\u26EA' },
  { equipe: 'Papa Lanche', titulo: '\u{1F36A}\u{1F960}\u{1F35F} Papa Lanche \u{1F36A}\u{1F960}\u{1F35F}' },
  { equipe: 'Pombo Correio', titulo: '\u{1F4EC}\u{1F4EE}\u{1F54A}\uFE0F Pombo Correio \u{1F4EC}\u{1F4EE}\u{1F54A}\uFE0F' },
  { equipe: 'Ranguinho', titulo: '\u{1F374}\u{1F37D}\uFE0F\u{1F963} Ranguinho \u{1F374}\u{1F37D}\uFE0F\u{1F963}' },
  { equipe: 'Som e Iluminacao', titulo: '\u{1F4A1}\u{1F526}\u{1F50A}\u{1F3A4} Som e Ilumina\u00e7\u00e3o \u{1F4A1}\u{1F526}\u{1F50A}\u{1F3A4}' },
  { equipe: 'Teatrinho', titulo: '\u{1F3AD}\u{1F3AD}\u{1F3AD} Teatrinho \u{1F3AD}\u{1F3AD}\u{1F3AD}' },
  { equipe: 'Vassourinha', titulo: '\u{1F6BD}\u{1F9F9}\u{1FAA0}\u{1F6BE} Vassourinha \u{1F6BD}\u{1F9F9}\u{1FAA0}\u{1F6BE}' }
];

function obterDataHoraBrasilia() {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date()).reduce((resultado, parte) => {
    resultado[parte.type] = parte.value;
    return resultado;
  }, {});
  return { data: `${partes.year}-${partes.month}-${partes.day}`, horario: `${partes.hour}:${partes.minute}` };
}

function obterDataIsoMensagemWhatsApp(data) {
  if (data instanceof Date && !Number.isNaN(data.getTime())) {
    return data.toISOString().slice(0, 10);
  }

  const texto = String(data || '');
  const iso = texto.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  if (iso) return iso;

  const dataConvertida = new Date(texto);
  return Number.isNaN(dataConvertida.getTime())
    ? ''
    : dataConvertida.toISOString().slice(0, 10);
}

function formatarDataMensagemWhatsApp(data) {
  const [ano, mes, dia] = obterDataIsoMensagemWhatsApp(data).split('-');
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : '';
}

function montarMensagemWhatsAppReunioes(reunioes) {
  const agora = obterDataHoraBrasilia();
  const futuras = reunioes.filter(reuniao => {
    const data = obterDataIsoMensagemWhatsApp(reuniao.data_reuniao);
    const horario = String(reuniao.horario_inicio || '').slice(0, 5);
    return data > agora.data || (data === agora.data && horario >= agora.horario);
  }).sort((a, b) => `${a.data_reuniao} ${a.horario_inicio}`.localeCompare(`${b.data_reuniao} ${b.horario_inicio}`));

  return EQUIPES_MENSAGEM_WHATSAPP_SEGURAS.map(({ equipe, titulo }) => {
    const reunioesEquipe = futuras.filter(reuniao => normalizarEquipe(reuniao.equipe) === equipe);
    if (!reunioesEquipe.length) return '';
    const detalhes = reunioesEquipe.map(reuniao => [
      `Dia: ${formatarDataMensagemWhatsApp(reuniao.data_reuniao)}`,
      `Hora: ${String(reuniao.horario_inicio || '').slice(0, 5)}`,
      `Local: ${reuniao.local || ''}`
    ].join('\n')).join('\n\n');
    return `${titulo}\n${detalhes}`;
  }).filter(Boolean).join('\n\n');
}
const PERCENTUAL_TAXA_CARTAO = 0.08;
const PERCENTUAL_TAXA_PIX = 0.01;

function arredondarMoeda(valor) {
  return Math.round(Number(valor || 0) * 100) / 100;
}

function calcularValorSemTaxaManual(valor, formaPagamentoOriginal) {
  const valorNumerico = Number(valor || 0);
  if (formaPagamentoOriginal === 'pix') {
    return arredondarMoeda(valorNumerico / (1 + PERCENTUAL_TAXA_PIX));
  }
  if (formaPagamentoOriginal === 'cartao_credito') {
    return arredondarMoeda(valorNumerico / (1 + PERCENTUAL_TAXA_CARTAO));
  }
  return arredondarMoeda(valorNumerico);
}

function obterTokenRequisicao(req) {
  return req.headers.authorization?.split(' ')[1] || '';
}

function montarUrlFotoPerfil(req, tipo, id, temFoto) {
  if (!temFoto) return '';
  const token = encodeURIComponent(obterTokenRequisicao(req));
  return `/api/fotos/${tipo}/${Number(id)}?token=${token}`;
}

function trocarFotoPorUrl(req, tipo) {
  return (item) => {
    const temFoto = Number(item.tem_foto_perfil || 0) > 0;
    const { tem_foto_perfil, ...restante } = item;
    return {
      ...restante,
      foto_perfil: montarUrlFotoPerfil(req, tipo, item.usuario_id || item.id, temFoto)
    };
  };
}

function gerarTokenConfirmacao(participante) {
  return jwt.sign(
    {
      id: participante.id,
      tipo: participante.tipo_cadastro,
      jti: crypto.randomUUID()
    },
    process.env.JWT_SECRET,
    { expiresIn: '30d' }
  );
}

function obterBaseUrl(req) {
  return process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
}

function usuarioPodeGerenciarReuniao(req, reuniao) {
  if (req.usuario.perfil === 'equipe_dirigente') return true;
  return Number(reuniao.criada_por) === Number(req.usuario.id);
}

function obterDataHoraReuniao(reuniao) {
  const data = String(reuniao?.data_reuniao || '').slice(0, 10);
  const hora = String(reuniao?.horario_inicio || '00:00').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora)) {
    return null;
  }

  const dataHora = new Date(`${data}T${hora}:00-03:00`);
  return Number.isNaN(dataHora.getTime()) ? null : dataHora;
}

function prazoAcoesReuniaoEncerrado(reuniao, agora = new Date()) {
  const dataHora = obterDataHoraReuniao(reuniao);
  if (!dataHora) return false;

  return agora.getTime() >= dataHora.getTime() + (24 * 60 * 60 * 1000);
}

function respostaPrazoReuniaoEncerrado(res) {
  return res.status(403).json({
    erro: 'O prazo para chamada, edicao ou cancelamento desta reuniao encerrou 24 horas apos o horario da reuniao'
  });
}

function formatarDataReuniaoNotificacao(valor) {
  const partes = String(valor || '').slice(0, 10).split('-');
  if (partes.length === 3) return `${partes[2]}/${partes[1]}/${partes[0]}`;
  return String(valor || '');
}

function formatarHoraReuniaoNotificacao(valor) {
  return String(valor || '').slice(0, 5);
}

async function obterIdsMensagensChamadaPendentes(reuniaoId, candidatos, tipoMensagem) {
  const pendentes = [];

  for (const usuarioId of candidatos) {
    const externo = Number(usuarioId) < 0;
    const tabela = externo ? 'mensagens_chamada_externos_enviadas' : 'mensagens_chamada_enviadas';
    const coluna = externo ? 'pessoa_externa_id' : 'usuario_id';
    const enviada = await database.get(
      `SELECT id FROM ${tabela} WHERE reuniao_id = ? AND ${coluna} = ? AND tipo_mensagem = ?`,
      [reuniaoId, Math.abs(usuarioId), tipoMensagem]
    );

    if (!enviada) pendentes.push(usuarioId);
  }

  return pendentes;
}

async function registrarMensagemChamadaEnviada(reuniaoId, usuarioId, tipoMensagem, enviadaPor) {
  const externo = Number(usuarioId) < 0;
  const tabela = externo ? 'mensagens_chamada_externos_enviadas' : 'mensagens_chamada_enviadas';
  const coluna = externo ? 'pessoa_externa_id' : 'usuario_id';
  const existente = await database.get(
    `SELECT id FROM ${tabela} WHERE reuniao_id = ? AND ${coluna} = ? AND tipo_mensagem = ?`,
    [reuniaoId, Math.abs(usuarioId), tipoMensagem]
  );

  if (existente) return;

  await database.run(
    `INSERT INTO ${tabela} (reuniao_id, ${coluna}, tipo_mensagem, enviada_por)
     VALUES (?, ?, ?, ?)`,
    [reuniaoId, Math.abs(usuarioId), tipoMensagem, enviadaPor]
  );
}

async function gerarCodigoLinkCurto() {
  for (let tentativa = 0; tentativa < 6; tentativa += 1) {
    const codigo = crypto.randomBytes(4).toString('base64url');
    const existente = await database.get('SELECT codigo FROM links_encurtados WHERE codigo = ?', [codigo]);
    if (!existente) return codigo;
  }

  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}

async function encurtarLinkConfirmacao(req, destino) {
  const codigo = await gerarCodigoLinkCurto();
  await database.run(
    'INSERT INTO links_encurtados (codigo, destino) VALUES (?, ?)',
    [codigo, destino]
  );
  return `${obterBaseUrl(req)}/c/${codigo}`;
}

async function gerarDadosConfirmacao(req, participante, opcoes = {}) {
  const token = gerarTokenConfirmacao(participante);
  const pagina = opcoes.pagina || 'confirmacao.html';
  const parametros = new URLSearchParams({ token });
  if (opcoes.status) {
    parametros.set('status', opcoes.status);
  }
  const linkCompleto = `${obterBaseUrl(req)}/frontend/${pagina}?${parametros.toString()}`;
  const linkCurto = await encurtarLinkConfirmacao(req, linkCompleto);

  return {
    token_confirmacao: token,
    link_confirmacao: linkCurto,
    link_confirmacao_completo: linkCompleto
  };
}
const TAMANHOS_BLUSA = [
  '8 Anos',
  '10 Anos',
  '12 Anos',
  '14 Anos (PP Babylook)',
  'P Babylook',
  'M Babylook',
  'G Babylook',
  'GG Babylook',
  'EXGG Babylook',
  'PP Unisex',
  'P Unisex',
  'M Unisex',
  'G Unisex',
  'GG Unisex',
  'EXGG Unisex',
  'XL Unisex'
];

router.use(criarRouterFinanceiroExternos(database, TAMANHOS_BLUSA, registrarHistorico));

// Obter dados do próprio perfil
router.get('/meu-perfil', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const usuario = await database.get(
      `SELECT id, email, nome_completo, nome_cracha, telefone, movimento_origem, ano_encontro,
              paroquia, restricao_medica, restricao_alimentar, restricao_medicacao, foto_perfil,
              perfil, status, equipe, lista_espera, toca_instrumento, instrumentos, canta, equipes_servidas
       FROM usuarios WHERE id = ?`,
      [req.usuario.id]
    );
    
    res.json(usuario);
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao obter perfil' });
  }
});

// Atualizar próprio perfil
router.put('/meu-perfil', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const { nome_cracha, paroquia, restricao_medica, restricao_alimentar, restricao_medicacao, foto_perfil, ano_encontro } = req.body;
    const usuario_id = req.usuario.id;
    const experiencia = normalizarExperienciaPerfil(req.body);

    if (!anoEncontroValido(ano_encontro)) {
      return res.status(400).json({ erro: 'Ano do encontro inválido' });
    }

    if (!paroquiaValida(paroquia)) {
      return res.status(400).json({ erro: 'Paróquia inválida' });
    }

    const anoEncontro = normalizarAnoEncontro(ano_encontro);
    const paroquiaNormalizada = normalizarParoquia(paroquia);

    const fotoValidada = await processarFotoPerfil(foto_perfil, { prefixo: 'usuarios' });
    if (fotoValidada.erro) {
      return res.status(400).json({ erro: fotoValidada.erro });
    }
    const fotoPerfil = fotoValidada.fotoPerfil;

    await database.run(
      `UPDATE usuarios
       SET nome_cracha = ?, restricao_medica = ?, restricao_alimentar = ?, restricao_medicacao = ?,
           foto_perfil = COALESCE(?, foto_perfil), ano_encontro = ?, paroquia = ?, toca_instrumento = ?,
           instrumentos = ?, canta = ?, equipes_servidas = ?,
           status = CASE WHEN status = 'contato_errado' THEN 'pendente' ELSE status END
       WHERE id = ?`,
      [
        nome_cracha,
        restricao_medica,
        restricao_alimentar,
        restricao_medicacao,
        fotoPerfil,
        anoEncontro,
        paroquiaNormalizada,
        experiencia.tocaInstrumento,
        experiencia.instrumentos,
        experiencia.canta,
        experiencia.equipesServidasJson,
        usuario_id
      ]
    );
    await registrarHistorico(usuario_id, 'perfil_atualizado', { origem: 'coordenador' });

    res.json({ mensagem: 'Perfil atualizado com sucesso' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao atualizar perfil' });
  }
});

router.get('/restricoes-alimentares', verificarToken, verificarPerfil(['coordenador']), async (req, res) => {
  try {
    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);

    if (normalizarEquipe(coordenador?.equipe || '') !== 'Ranguinho') {
      return res.status(403).json({ erro: 'Acesso permitido apenas ao coordenador do Ranguinho' });
    }

    const usuarios = await database.all(`
      SELECT id, nome_completo, nome_cracha,
             CASE WHEN foto_perfil IS NOT NULL AND foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             restricao_alimentar
      FROM usuarios
      WHERE status = 'confirmado'
        AND equipe IS NOT NULL
        AND UPPER(TRIM(equipe)) <> 'SEM EQUIPE'
        AND restricao_alimentar IS NOT NULL
        AND TRIM(restricao_alimentar) <> ''
        AND LOWER(TRIM(restricao_alimentar)) NOT IN (
          'não', 'nao', 'n', 'nenhum', 'nenhuma', 'sem restrição', 'sem restricao'
        )
      ORDER BY nome_cracha COLLATE NOCASE ASC, nome_completo COLLATE NOCASE ASC
    `);

    res.json(usuarios.map(trocarFotoPorUrl(req, 'usuario')));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao carregar restrições alimentares' });
  }
});

router.get('/restricoes-medicas', verificarToken, verificarPerfil(['coordenador']), async (req, res) => {
  try {
    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);

    const equipeCoordenador = normalizarEquipe(coordenador?.equipe || '');
    if (!equipeCoordenador || equipeSemEquipe(equipeCoordenador)) {
      return res.status(403).json({ erro: 'Coordenador sem equipe válida' });
    }

    const semRestricao = "'não', 'nao', 'n', 'nenhum', 'nenhuma', 'sem restrição', 'sem restricao'";
    const usuarios = await database.all(`
      SELECT id, nome_completo, nome_cracha,
             CASE WHEN foto_perfil IS NOT NULL AND foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             restricao_medica, restricao_medicacao, restricao_alimentar
      FROM usuarios
      WHERE status = 'confirmado'
        AND UPPER(TRIM(equipe)) = UPPER(TRIM(?))
        AND (
          (restricao_medica IS NOT NULL AND TRIM(restricao_medica) <> ''
            AND LOWER(TRIM(restricao_medica)) NOT IN (${semRestricao}))
          OR
          (restricao_medicacao IS NOT NULL AND TRIM(restricao_medicacao) <> ''
            AND LOWER(TRIM(restricao_medicacao)) NOT IN (${semRestricao}))
          OR
          (restricao_alimentar IS NOT NULL AND TRIM(restricao_alimentar) <> ''
            AND LOWER(TRIM(restricao_alimentar)) NOT IN (${semRestricao}))
        )
      ORDER BY nome_cracha COLLATE NOCASE ASC, nome_completo COLLATE NOCASE ASC
    `, [equipeCoordenador]);

    res.json(usuarios.map(trocarFotoPorUrl(req, 'usuario')));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao carregar restrições médicas' });
  }
});

router.get('/restricoes-medicas-gerais', verificarToken, verificarPerfil(['coordenador']), async (req, res) => {
  try {
    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    if (normalizarEquipe(coordenador?.equipe || '') !== 'Boa Acao') {
      return res.status(403).json({ erro: 'Acesso permitido apenas ao coordenador da Boa Ação' });
    }

    const semRestricao = "'não', 'nao', 'n', 'nenhum', 'nenhuma', 'sem restrição', 'sem restricao'";
    const usuarios = await database.all(`
      SELECT id, nome_completo, nome_cracha,
             CASE WHEN foto_perfil IS NOT NULL AND foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             restricao_medica, restricao_medicacao
      FROM usuarios
      WHERE status = 'confirmado'
        AND equipe IS NOT NULL
        AND UPPER(TRIM(equipe)) <> 'SEM EQUIPE'
        AND (
          (restricao_medica IS NOT NULL AND TRIM(restricao_medica) <> ''
            AND LOWER(TRIM(restricao_medica)) NOT IN (${semRestricao}))
          OR
          (restricao_medicacao IS NOT NULL AND TRIM(restricao_medicacao) <> ''
            AND LOWER(TRIM(restricao_medicacao)) NOT IN (${semRestricao}))
        )
      ORDER BY nome_cracha COLLATE NOCASE ASC, nome_completo COLLATE NOCASE ASC
    `);
    res.json(usuarios.map(trocarFotoPorUrl(req, 'usuario')));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao carregar restrições médicas gerais' });
  }
});

// Confirmar pagamento de taxa
router.put('/confirmar-pagamento/:id', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const pagamento_id = req.params.id;
    const usuario_id = req.usuario.id;
    const { forma_pagamento } = req.body;

    if (!['pix', 'dinheiro'].includes(forma_pagamento)) {
      return res.status(400).json({ erro: 'Informe se recebeu via PIX ou em dinheiro' });
    }

    const pagamento = await database.get(`
      SELECT p.id, p.usuario_id, p.tipo, p.valor, p.forma_pagamento, u.equipe, u.perfil
      FROM pagamentos p
      JOIN usuarios u ON p.usuario_id = u.id
      WHERE p.id = ?
    `, [pagamento_id]);

    if (!pagamento || !pagamento.equipe || equipeSemEquipe(pagamento.equipe)) {
      return res.status(400).json({ erro: 'Usuário sem equipe não possui cobrança' });
    }

    if (pagamento.tipo === 'taxa' && pagamento.perfil === 'equipe_dirigente') {
      return res.status(400).json({ erro: 'Equipe dirigente não possui taxa de encontro' });
    }

    const coordenador = await database.get('SELECT perfil, equipe FROM usuarios WHERE id = ?', [usuario_id]);
    if (coordenador?.perfil !== 'coordenador' || !coordenador.equipe || coordenador.equipe !== pagamento.equipe) {
      return res.status(403).json({ erro: 'Apenas o coordenador da equipe pode confirmar este pagamento' });
    }

    const valorConfirmacaoManual = calcularValorSemTaxaManual(pagamento.valor, pagamento.forma_pagamento);

    await database.run(
      `UPDATE pagamentos
       SET valor = ?, status = 'confirmado', data_confirmacao = CURRENT_TIMESTAMP, confirmado_por = ?, forma_pagamento = ?
       WHERE id = ?`,
      [valorConfirmacaoManual, usuario_id, forma_pagamento, pagamento_id]
    );
    if (pagamento.tipo === 'taxa_blusa') {
      await database.run(
        `UPDATE solicitacoes_blusa
         SET status = 'confirmado', data_confirmacao = CURRENT_TIMESTAMP, forma_pagamento = ?, confirmado_por = ?
         WHERE usuario_id = ? AND status = 'pendente'`,
        [forma_pagamento, usuario_id, pagamento.usuario_id]
      );
    }
    await registrarHistorico(usuario_id, 'pagamento_confirmado', {
      pagamento_id,
      forma_pagamento,
      valor_confirmado: valorConfirmacaoManual,
      valor_original: Number(pagamento.valor || 0),
      forma_pagamento_original: pagamento.forma_pagamento || null
    });

    res.json({ mensagem: 'Pagamento confirmado com sucesso' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao confirmar pagamento' });
  }
});

// Confirmar que quer servir
router.put('/confirmar-servico/:usuario_id', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const usuario_id = req.params.usuario_id;
    const usuario = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [usuario_id]);

    if (!usuario?.equipe || equipeSemEquipe(usuario.equipe)) {
      await database.run(`UPDATE usuarios SET status = 'pendente', equipe = 'SEM EQUIPE' WHERE id = ?`, [usuario_id]);
      return res.status(400).json({ erro: 'Usuário sem equipe deve permanecer pendente' });
    }

    await database.run(
      `UPDATE usuarios SET status = 'confirmado' WHERE id = ?`,
      [usuario_id]
    );
    await registrarHistorico(usuario_id, 'participacao_confirmada', { confirmada_por: req.usuario.id });

    res.json({ mensagem: 'Confirmação registrada com sucesso' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao confirmar' });
  }
});

// Obter lista de solicitações de blusa
router.get('/nao-cadastrados-escalados', verificarToken, verificarPerfil(['equipe_dirigente']), async (req, res) => {
  try {
    const usuarios = await database.all('SELECT cpf, nome_completo, telefone FROM usuarios');
    const externos = await database.all(`
      SELECT id, cpf, nome_completo, nome_cracha, telefone, movimento_origem, equipe, status
      FROM pessoas_externas
      WHERE COALESCE(lista_espera, 0) = 0
      ORDER BY nome_completo ASC
    `);
    const escalados = externos.filter(pessoa => String(pessoa.equipe || '').trim() && !equipeSemEquipe(pessoa.equipe));
    res.json(filtrarExternosJaCadastrados(usuarios, escalados).map(pessoa => {
      const participante = { ...pessoa, tipo_cadastro: 'externo' };
      const token = gerarTokenConfirmacao(participante);
      const { cpf, ...dados } = participante;
      return { ...dados, link_confirmacao_whatsapp: `${obterBaseUrl(req)}/frontend/confirmacao.html?token=${encodeURIComponent(token)}` };
    }));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao carregar pessoas sem cadastro escaladas' });
  }
});

router.get('/participantes-equipe', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const filtrarPorEquipe = req.usuario.perfil !== 'equipe_dirigente';

    if (filtrarPorEquipe && (!coordenador?.equipe || equipeSemEquipe(coordenador.equipe))) {
      return res.json([]);
    }

    const filtroEquipeSql = filtrarPorEquipe
      ? 'WHERE equipe = ? AND COALESCE(lista_espera, 0) = 0'
      : 'WHERE COALESCE(lista_espera, 0) = 0';
    const filtroEquipeParams = filtrarPorEquipe ? [coordenador.equipe] : [];

    const usuarios = await database.all(`
      SELECT id, cpf, nome_completo, nome_cracha, email, telefone, movimento_origem,
             CASE WHEN foto_perfil IS NOT NULL AND foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             restricao_medica, restricao_alimentar, restricao_medicacao, perfil, status, equipe,
             COALESCE((SELECT COUNT(*) FROM presencas_reuniao pr WHERE pr.usuario_id = usuarios.id AND pr.status = 'presente'), 0) AS total_presencas,
             COALESCE((SELECT COUNT(*) FROM presencas_reuniao pr WHERE pr.usuario_id = usuarios.id AND pr.status = 'falta_justificada'), 0) AS total_faltas_justificadas,
             COALESCE((SELECT COUNT(*) FROM presencas_reuniao pr WHERE pr.usuario_id = usuarios.id AND pr.status = 'falta'), 0) AS total_faltas,
             'usuario' AS tipo_cadastro
      FROM usuarios
      ${filtroEquipeSql}
      ORDER BY nome_completo ASC
    `, filtroEquipeParams);

    const externos = await database.all(`
      SELECT id, cpf, nome_completo, nome_cracha, '' AS email, telefone, movimento_origem,
             CASE WHEN foto_perfil IS NOT NULL AND foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             restricao_medica, restricao_alimentar, restricao_medicacao, COALESCE(perfil, 'sem_cadastro') AS perfil, status, equipe,
             0 AS total_presencas,
             0 AS total_faltas_justificadas,
             0 AS total_faltas,
             'externo' AS tipo_cadastro
      FROM pessoas_externas
      ${filtroEquipeSql}
      ORDER BY nome_completo ASC
    `, filtroEquipeParams);

    const participantes = [
      ...usuarios.map(trocarFotoPorUrl(req, 'usuario')),
      ...filtrarExternosJaCadastrados(usuarios, externos).map(trocarFotoPorUrl(req, 'externo'))
    ]
      .sort((a, b) => String(a.nome_completo || '').localeCompare(String(b.nome_completo || '')))
      .map(participante => ({
        ...participante,
        token_confirmacao: gerarTokenConfirmacao(participante)
      }));

    res.json(participantes);
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao obter participantes da equipe' });
  }
});

router.post('/participantes-equipe/:tipo/:id/token-confirmacao', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const tipo = req.params.tipo;
    const id = Number(req.params.id);
    const finalidade = req.body?.finalidade || 'confirmacao';
    const statusDesistencia = ['negou', 'desistiu'].includes(req.body?.status) ? req.body.status : 'desistiu';

    if (!['confirmacao', 'desistencia'].includes(finalidade)) {
      return res.status(400).json({ erro: 'Finalidade invalida' });
    }

    if (!['usuario', 'externo'].includes(tipo) || !id) {
      return res.status(400).json({ erro: 'Participante inválido' });
    }

    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const filtrarPorEquipe = req.usuario.perfil !== 'equipe_dirigente';
    const tabela = tipo === 'externo' ? 'pessoas_externas' : 'usuarios';
    const participante = await database.get(
      `SELECT id, nome_completo, telefone, equipe, lista_espera, '${tipo}' AS tipo_cadastro FROM ${tabela} WHERE id = ?`,
      [id]
    );

    if (!participante) {
      return res.status(404).json({ erro: 'Participante não encontrado' });
    }

    if (Number(participante.lista_espera || 0) === 1) {
      return res.status(403).json({ erro: 'Participante está na lista de espera' });
    }

    if (filtrarPorEquipe && participante.equipe !== coordenador?.equipe) {
      return res.status(403).json({ erro: 'Participante não pertence à sua equipe' });
    }

    res.json(await gerarDadosConfirmacao(req, participante, finalidade === 'desistencia'
      ? { pagina: 'confirmacao-desistencia.html', status: statusDesistencia }
      : {}
    ));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao gerar link de confirmação' });
  }
});

router.get('/carografo-escrita', verificarToken, verificarPerfil(['coordenador']), async (req, res) => {
  try {
    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);

    if (!coordenador?.equipe || normalizarEquipe(coordenador.equipe) !== 'Escrita') {
      return res.status(403).json({ erro: 'Acesso permitido apenas ao coordenador da equipe Escrita' });
    }
    const revelacaoAconteceu = (await obterConfiguracao(database, 'reuniao_revelacao_equipes', 'false')) === 'true';
    if (!revelacaoAconteceu) {
      return res.status(403).json({ erro: 'O Carógrafo será liberado após a reunião de revelação das equipes' });
    }

    const usuarios = await database.all(`
      SELECT id, cpf, email, nome_completo, nome_cracha, telefone, paroquia, movimento_origem, ano_encontro,
             restricao_medica, restricao_alimentar, restricao_medicacao, perfil, status, equipe,
             CASE WHEN foto_perfil IS NOT NULL AND foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             toca_instrumento, instrumentos, canta, equipes_servidas
      FROM usuarios
      ORDER BY nome_completo ASC
    `);

    const externos = await database.all(`
      SELECT id, cpf, '' AS email, nome_completo, nome_cracha, telefone, paroquia, movimento_origem, ano_encontro,
             restricao_medica, restricao_alimentar, restricao_medicacao,
             COALESCE(perfil, 'sem_cadastro') AS perfil, status, equipe,
             CASE WHEN foto_perfil IS NOT NULL AND foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             'externo' AS tipo_cadastro
      FROM pessoas_externas
      WHERE COALESCE(status, 'pendente') NOT IN ('negou', 'desistiu')
        AND COALESCE(lista_espera, 0) = 0
        AND equipe IS NOT NULL
        AND TRIM(equipe) <> ''
        AND UPPER(equipe) <> 'SEM EQUIPE'
      ORDER BY nome_completo ASC
    `);

    res.json(reconciliarCadastrosRelatorio(usuarios, externos)
      .map(({ cpf, ...pessoa }) => trocarFotoPorUrl(req, pessoa.tipo_cadastro)(pessoa))
      .sort((a, b) => String(a.nome_completo || '').localeCompare(String(b.nome_completo || ''), 'pt-BR')));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao carregar carógrafo' });
  }
});

router.put('/participantes/:usuario_id/status', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const usuario_id = Number(req.params.usuario_id);
    const { status, tipo_cadastro } = req.body;
    const statusPermitidos = ['pendente', 'confirmado', 'contato_errado', 'negou', 'desistiu'];

    if (!usuario_id || !statusPermitidos.includes(status)) {
      return res.status(400).json({ erro: 'Status inválido' });
    }

    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const filtrarPorEquipe = req.usuario.perfil !== 'equipe_dirigente';

    if (filtrarPorEquipe && (!coordenador?.equipe || equipeSemEquipe(coordenador.equipe))) {
      return res.status(400).json({ erro: 'Coordenador sem equipe escalada' });
    }

    const tabela = tipo_cadastro === 'externo' ? 'pessoas_externas' : 'usuarios';

    const participante = await database.get(
      `SELECT id, equipe FROM ${tabela} WHERE id = ? ${filtrarPorEquipe ? 'AND equipe = ?' : ''}`,
      filtrarPorEquipe ? [usuario_id, coordenador.equipe] : [usuario_id]
    );

    if (!participante) {
      return res.status(403).json({ erro: 'Usuário não pertence à equipe do coordenador' });
    }

    const regraEquipeStatus = aplicarRegraSemEquipe(participante.equipe, status);

    await database.run(
      `UPDATE ${tabela} SET status = ?, equipe = ? WHERE id = ?`,
      [regraEquipeStatus.status, regraEquipeStatus.equipe, usuario_id]
    );

    res.json({ mensagem: 'Status atualizado com sucesso' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao atualizar status' });
  }
});

router.get('/solicitacoes-blusa', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const filtrarPorEquipe = req.usuario.perfil !== 'equipe_dirigente';

    if (filtrarPorEquipe && (!coordenador?.equipe || equipeSemEquipe(coordenador.equipe))) {
      return res.json([]);
    }

    const filtroEquipeSql = filtrarPorEquipe ? 'AND u.equipe = ?' : '';
    const filtroEquipeParams = filtrarPorEquipe ? [coordenador.equipe] : [];

    const solicitacoes = await database.all(`
      SELECT u.id as usuario_id, u.nome_completo, u.email, u.nome_cracha,
             CASE WHEN u.foto_perfil IS NOT NULL AND u.foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             u.equipe,
             sb.id, sb.tamanho, sb.valor, sb.status, sb.data_solicitacao, sb.data_confirmacao, sb.forma_pagamento,
             sb.confirmado_por, sb.tamanho_atualizado_em,
             confirmador.nome_completo AS confirmado_por_nome, confirmador.nome_cracha AS confirmado_por_cracha,
             COALESCE(editor.nome_completo, editor.nome_cracha, u.nome_completo, u.nome_cracha) AS tamanho_atualizado_por_nome
      FROM usuarios u
      LEFT JOIN solicitacoes_blusa sb ON sb.usuario_id = u.id
      LEFT JOIN usuarios confirmador ON confirmador.id = sb.confirmado_por
      LEFT JOIN usuarios editor ON editor.id = sb.tamanho_atualizado_por
      WHERE u.equipe IS NOT NULL
        AND UPPER(u.equipe) <> 'SEM EQUIPE'
        AND COALESCE(u.lista_espera, 0) = 0
        ${filtroEquipeSql}
      ORDER BY u.nome_completo ASC, sb.data_solicitacao DESC
    `, filtroEquipeParams);

    const externos = await listarFinanceiroExternos(database, filtrarPorEquipe ? coordenador.equipe : null, 'blusa');
    res.json([...solicitacoes.map(trocarFotoPorUrl(req, 'usuario')), ...externos.map(trocarFotoPorUrl(req, 'externo'))].map(item => ({
      ...item,
      status: item.id ? item.status : 'sem_solicitacao'
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao obter solicitações' });
  }
});

router.get('/configuracoes-blusa', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    res.json({
      pedidos_bloqueados: await pedidosBlusaBloqueados(database)
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao carregar configurações de blusa' });
  }
});

router.get('/configuracoes-dashboard', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    res.json({
      reuniao_entrega_pastas: (await obterConfiguracao(database, 'reuniao_entrega_pastas', 'false')) === 'true',
      reuniao_revelacao_equipes: (await obterConfiguracao(database, 'reuniao_revelacao_equipes', 'false')) === 'true'
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao carregar configurações do dashboard' });
  }
});

router.post('/solicitacoes-blusa/:usuario_id', verificarToken, verificarPerfil(['coordenador']), async (req, res) => {
  try {
    const usuario_id = Number(req.params.usuario_id);
    const { tamanho } = req.body;

    if (await pedidosBlusaBloqueados(database)) {
      return res.status(403).json({ erro: 'Pedidos de blusa estão encerrados' });
    }

    if (!usuario_id || !TAMANHOS_BLUSA.includes(tamanho)) {
      return res.status(400).json({ erro: 'Tamanho de blusa inválido' });
    }

    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const usuario = await database.get(
      `SELECT id, equipe, status FROM usuarios WHERE id = ?`,
      [usuario_id]
    );

    if (!coordenador?.equipe || equipeSemEquipe(coordenador.equipe) || !usuario || usuario.equipe !== coordenador.equipe || usuario.status !== 'confirmado') {
      return res.status(403).json({ erro: 'Apenas o coordenador da equipe pode adicionar camisa para usuários confirmados' });
    }

    const resultado = await database.run(
      `INSERT INTO solicitacoes_blusa (usuario_id, tamanho, valor, tamanho_atualizado_por, tamanho_atualizado_em)
       VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      [usuario_id, tamanho, VALOR_BLUSA_UNICA, req.usuario.id]
    );
    const preco = await recalcularValoresBlusasUsuario(database, usuario_id);
    await registrarHistorico(usuario_id, 'blusa_solicitada_pelo_coordenador', {
      tamanho,
      solicitacao_id: resultado.lastID,
      valor: preco.valor,
      quantidade_blusas: preco.quantidade,
      coordenador_id: req.usuario.id
    });

    res.status(201).json({ mensagem: 'Solicitação de camisa adicionada', id: resultado.lastID });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao adicionar solicitação de camisa' });
  }
});

router.delete('/solicitacoes-blusa/:id', verificarToken, verificarPerfil(['coordenador']), async (req, res) => {
  try {
    const solicitacao_id = Number(req.params.id);
    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const solicitacao = await database.get(`
      SELECT sb.id, sb.usuario_id, u.equipe
      FROM solicitacoes_blusa sb
      JOIN usuarios u ON u.id = sb.usuario_id
      WHERE sb.id = ?
    `, [solicitacao_id]);

    if (!solicitacao || !coordenador?.equipe || solicitacao.equipe !== coordenador.equipe) {
      return res.status(403).json({ erro: 'Apenas o coordenador da equipe pode excluir esta solicitação' });
    }

    await database.run('DELETE FROM solicitacoes_blusa WHERE id = ?', [solicitacao_id]);
    await recalcularValoresBlusasUsuario(database, solicitacao.usuario_id);
    await registrarHistorico(solicitacao.usuario_id, 'blusa_excluida_pelo_coordenador', {
      solicitacao_id,
      coordenador_id: req.usuario.id
    });

    res.json({ mensagem: 'Solicitação de camisa excluída' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao excluir solicitação de camisa' });
  }
});

router.put('/solicitacoes-blusa/:id/tamanho', verificarToken, verificarPerfil(['coordenador']), async (req, res) => {
  try {
    const solicitacao_id = Number(req.params.id);
    const { tamanho } = req.body;

    if (await pedidosBlusaBloqueados(database)) {
      return res.status(403).json({ erro: 'Pedidos de blusa estao encerrados' });
    }

    if (!solicitacao_id || !TAMANHOS_BLUSA.includes(tamanho)) {
      return res.status(400).json({ erro: 'Tamanho de blusa invalido' });
    }

    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const solicitacao = await database.get(`
      SELECT sb.id, sb.usuario_id, sb.tamanho, sb.status, u.equipe
      FROM solicitacoes_blusa sb
      JOIN usuarios u ON u.id = sb.usuario_id
      WHERE sb.id = ?
    `, [solicitacao_id]);

    if (!solicitacao || !coordenador?.equipe || solicitacao.equipe !== coordenador.equipe) {
      return res.status(403).json({ erro: 'Apenas o coordenador da equipe pode alterar esta camisa' });
    }

    if (solicitacao.tamanho === tamanho) {
      return res.json({ mensagem: 'Tamanho mantido', id: solicitacao_id, tamanho });
    }

    await database.run(
      'UPDATE solicitacoes_blusa SET tamanho = ?, tamanho_atualizado_por = ?, tamanho_atualizado_em = CURRENT_TIMESTAMP WHERE id = ?',
      [tamanho, req.usuario.id, solicitacao_id]
    );
    await registrarHistorico(solicitacao.usuario_id, 'tamanho_blusa_atualizado_pelo_coordenador', {
      solicitacao_id,
      tamanho_anterior: solicitacao.tamanho,
      tamanho_novo: tamanho,
      coordenador_id: req.usuario.id
    });

    res.json({ mensagem: 'Tamanho da camisa atualizado', id: solicitacao_id, tamanho });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao atualizar tamanho da camisa' });
  }
});

router.put('/confirmar-blusa/:id', verificarToken, verificarPerfil(['coordenador']), async (req, res) => {
  try {
    const solicitacao_id = Number(req.params.id);
    const { forma_pagamento } = req.body;

    if (!['pix', 'dinheiro'].includes(forma_pagamento)) {
      return res.status(400).json({ erro: 'Informe se recebeu via PIX ou em dinheiro' });
    }

    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const solicitacao = await database.get(`
      SELECT sb.id, sb.usuario_id, u.equipe
      FROM solicitacoes_blusa sb
      JOIN usuarios u ON u.id = sb.usuario_id
      WHERE sb.id = ?
    `, [solicitacao_id]);

    if (!solicitacao || !coordenador?.equipe || solicitacao.equipe !== coordenador.equipe) {
      return res.status(403).json({ erro: 'Apenas o coordenador da equipe pode confirmar este pagamento' });
    }

    await database.run(
      `UPDATE solicitacoes_blusa
       SET status = 'confirmado', data_confirmacao = CURRENT_TIMESTAMP, confirmado_por = ?, forma_pagamento = ?
       WHERE id = ?`,
      [req.usuario.id, forma_pagamento, solicitacao_id]
    );
    await registrarHistorico(solicitacao.usuario_id, 'pagamento_blusa_confirmado', {
      solicitacao_id,
      forma_pagamento,
      coordenador_id: req.usuario.id
    });

    res.json({ mensagem: 'Pagamento da camisa confirmado' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao confirmar pagamento da camisa' });
  }
});

// Obter lista de pagamentos pendentes
router.get('/pagamentos-pendentes', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [req.usuario.id]);
    const filtrarPorEquipe = req.usuario.perfil !== 'equipe_dirigente';

    if (filtrarPorEquipe && (!coordenador?.equipe || equipeSemEquipe(coordenador.equipe))) {
      return res.json({ resumo: { valorRecebido: 0, valorFaltaReceber: 0 }, pagamentos: [] });
    }

    const filtroEquipeSql = filtrarPorEquipe ? 'AND u.equipe = ?' : '';
    const filtroEquipeParams = filtrarPorEquipe ? [coordenador.equipe] : [];

    const usuarios = await database.all(`
      SELECT u.id AS usuario_id, u.nome_completo, u.email,
             CASE WHEN u.foto_perfil IS NOT NULL AND u.foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             u.movimento_origem, u.equipe, u.perfil, u.status AS status_participacao,
             p.id, p.tipo, p.valor, p.status, p.data_solicitacao, p.data_confirmacao, p.forma_pagamento, p.confirmado_por,
             confirmador.nome_completo AS confirmado_por_nome,
             confirmador.nome_cracha AS confirmado_por_cracha
      FROM usuarios u
      LEFT JOIN pagamentos p ON p.id = (
        SELECT p2.id
        FROM pagamentos p2
          WHERE p2.usuario_id = u.id
          AND p2.tipo IN ('taxa', 'taxa_blusa')
          AND p2.status IN ('pendente', 'confirmado')
        ORDER BY CASE
                   WHEN p2.status = 'pendente' THEN 0
                   WHEN p2.status = 'confirmado' THEN 1
                   ELSE 2
                 END,
                 CASE WHEN p2.tipo = 'taxa_blusa' THEN 0 ELSE 1 END,
                 p2.id DESC
        LIMIT 1
      )
      LEFT JOIN usuarios confirmador ON confirmador.id = p.confirmado_por
      WHERE u.equipe IS NOT NULL
        AND UPPER(u.equipe) <> 'SEM EQUIPE'
        AND COALESCE(u.lista_espera, 0) = 0
        ${filtroEquipeSql}
      ORDER BY u.nome_completo ASC
    `, filtroEquipeParams);

    const pagamentos = [];
    for (const usuarioBase of usuarios.map(trocarFotoPorUrl(req, 'usuario'))) {
      const usuario = usuarioBase;
      const movimento = normalizarMovimentoOrigem(usuario.movimento_origem);
      const taxasPorMovimento = await obterTaxasPorMovimento(database);
      const valorTaxa = taxasPorMovimento[movimento] || 0;
      let pagamento = usuario;

      if (!usuario.id && valorTaxa > 0 && usuario.status_participacao === 'confirmado' && usuario.perfil !== 'equipe_dirigente') {
        const resultado = await database.run(
          `INSERT INTO pagamentos (usuario_id, tipo, valor) VALUES (?, 'taxa', ?)`,
          [usuario.usuario_id, valorTaxa]
        );
        pagamento = {
          ...usuario,
          id: resultado.lastID,
          tipo: 'taxa',
          valor: valorTaxa,
          status: 'pendente',
          data_solicitacao: new Date().toISOString(),
          data_confirmacao: null,
          forma_pagamento: null
        };
      }

      const valorComTaxa = pagamento.id ? Number(pagamento.valor || valorTaxa || 0) : 0;
      const deveMostrarValorSemTaxa = pagamento.status !== 'confirmado' && ['pix', 'cartao_credito'].includes(pagamento.forma_pagamento);
      const valorConfirmacaoManual = deveMostrarValorSemTaxa
        ? calcularValorSemTaxaManual(valorComTaxa, pagamento.forma_pagamento)
        : arredondarMoeda(valorComTaxa);

      pagamentos.push({
        ...pagamento,
        tipo: pagamento.tipo || 'taxa',
        origem_confirmacao: pagamento.status === 'confirmado'
          ? (pagamento.confirmado_por ? 'manual' : 'mercado_pago')
          : null,
        valor_com_taxa: valorComTaxa,
        valor: valorConfirmacaoManual,
        valor_confirmacao_manual: valorConfirmacaoManual,
        status: pagamento.status || 'sem_pagamento'
      });
    }

    const externos = await listarFinanceiroExternos(database, filtrarPorEquipe ? coordenador.equipe : null, 'taxa');
    pagamentos.push(...externos.map(trocarFotoPorUrl(req, 'externo')));

    const valorRecebido = pagamentos
      .filter(p => p.status === 'confirmado')
      .reduce((total, p) => total + Number(p.valor || 0), 0);
    const valorFaltaReceber = pagamentos
      .filter(p => p.status !== 'confirmado')
      .reduce((total, p) => total + Number(p.valor || 0), 0);

    res.json({
      resumo: { valorRecebido, valorFaltaReceber },
      pagamentos
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao obter pagamentos' });
  }
});

// ===== ROTAS DE REUNIÕES =====

// Criar nova reunião
router.post('/reunioes', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const { data_reuniao, horario_inicio, local, descricao } = req.body;
    const titulo = 'Reunião';
    const assuntosReuniao = String(descricao || '').trim().slice(0, 1000);
    const criada_por = req.usuario.id;

    if (!data_reuniao || !horario_inicio || !local) {
      return res.status(400).json({ erro: 'Campos obrigatórios: título, data, horário e local' });
    }

    const resultado = await database.run(
      `INSERT INTO reunioes (criada_por, titulo, descricao, data_reuniao, horario_inicio, horario_fim, local) 
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [criada_por, titulo, assuntosReuniao, data_reuniao, horario_inicio, null, local]
    );

    const criador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [criada_por]);
    await criarNotificacoesParaEquipe(criador?.equipe, {
      titulo: 'Nova reunião agendada',
      mensagem: `${titulo} foi agendada para ${formatarDataReuniaoNotificacao(data_reuniao)} às ${formatarHoraReuniaoNotificacao(horario_inicio)} em ${local}.`,
      tipo: 'reuniao_agendada',
      referencia_tipo: 'reuniao',
      referencia_id: resultado.lastID
    }, { excluirIds: [criada_por] });

    const reunioes = await database.all(`
      SELECT r.data_reuniao, r.horario_inicio, r.local, u.equipe
      FROM reunioes r
      JOIN usuarios u ON u.id = r.criada_por
      WHERE COALESCE(r.status, 'agendada') = 'agendada'
    `);

    res.status(201).json({
      mensagem: 'Reunião agendada com sucesso',
      id: resultado.lastID,
      reunioes_whatsapp: reunioes,
      mensagem_whatsapp: montarMensagemWhatsAppReunioes(reunioes)
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao criar reunião' });
  }
});

// Listar reuniões do coordenador
router.get('/reunioes', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const usuario_id = req.usuario.id;

    const reunioes = await database.all(
      `SELECT * FROM reunioes WHERE criada_por = ? ORDER BY data_reuniao DESC, horario_inicio DESC`,
      [usuario_id]
    );

    res.json(reunioes.map(reuniao => ({
      ...reuniao,
      prazo_acoes_encerrado: prazoAcoesReuniaoEncerrado(reuniao)
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao obter reuniões' });
  }
});

router.get('/reunioes/:id/presencas', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const reuniao_id = req.params.id;
    const usuario_id = req.usuario.id;

    const reuniao = await database.get('SELECT criada_por, titulo, data_reuniao, horario_inicio, local FROM reunioes WHERE id = ?', [reuniao_id]);
    if (!reuniao) {
      return res.status(404).json({ erro: 'Reuniao nao encontrada' });
    }

    if (!usuarioPodeGerenciarReuniao(req, reuniao)) {
      return res.status(403).json({ erro: 'Você não tem permissão para acessar esta chamada' });
    }

    if (prazoAcoesReuniaoEncerrado(reuniao)) {
      return respostaPrazoReuniaoEncerrado(res);
    }

    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [reuniao.criada_por]);

    if (!coordenador?.equipe || equipeSemEquipe(coordenador.equipe)) {
      return res.json([]);
    }

    const escalados = await database.all(`
      SELECT u.id, u.nome_completo, u.nome_cracha, u.email, u.telefone, u.perfil, u.equipe,
             CASE WHEN u.foto_perfil IS NOT NULL AND u.foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             pr.status, pr.observacao
      FROM usuarios u
      LEFT JOIN presencas_reuniao pr ON pr.usuario_id = u.id AND pr.reuniao_id = ?
      WHERE u.equipe = ?
        AND u.status = 'confirmado'
      ORDER BY u.nome_completo ASC
    `, [reuniao_id, coordenador.equipe]);

    const externos = await database.all(`
      SELECT pe.id, pe.nome_completo, pe.nome_cracha, '' AS email, pe.telefone,
             COALESCE(pe.perfil, 'sem_cadastro') AS perfil, pe.equipe,
             CASE WHEN pe.foto_perfil IS NOT NULL AND pe.foto_perfil <> '' THEN 1 ELSE 0 END AS tem_foto_perfil,
             pr.status, pr.observacao
      FROM pessoas_externas pe
      LEFT JOIN presencas_reuniao_externos pr
        ON pr.pessoa_externa_id = pe.id AND pr.reuniao_id = ?
      WHERE pe.equipe = ?
        AND pe.status = 'confirmado'
        AND COALESCE(pe.lista_espera, 0) = 0
      ORDER BY pe.nome_completo ASC
    `, [reuniao_id, coordenador.equipe]);

    const participantes = [
      ...escalados.map(trocarFotoPorUrl(req, 'usuario')),
      ...externos.map(trocarFotoPorUrl(req, 'externo')).map(externo => ({ ...externo, id: -Number(externo.id) }))
    ].sort((a, b) => String(a.nome_completo || '').localeCompare(String(b.nome_completo || '')));

    res.json(participantes.map(escalado => ({
      ...escalado,
      status: escalado.status || 'presente',
      observacao: escalado.observacao || ''
    })));
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao obter chamada' });
  }
});

router.put('/reunioes/:id/presencas', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const reuniao_id = req.params.id;
    const usuario_id = req.usuario.id;
    const { presencas } = req.body;

    const reuniao = await database.get('SELECT criada_por, titulo, data_reuniao, horario_inicio FROM reunioes WHERE id = ?', [reuniao_id]);
    if (!reuniao) {
      return res.status(404).json({ erro: 'Reuniao nao encontrada' });
    }

    if (req.usuario.perfil !== 'equipe_dirigente' && Number(reuniao.criada_por) !== Number(usuario_id)) {
      return res.status(403).json({ erro: 'Você não tem permissão para salvar esta chamada' });
    }

    if (prazoAcoesReuniaoEncerrado(reuniao)) {
      return respostaPrazoReuniaoEncerrado(res);
    }

    if (!Array.isArray(presencas)) {
      return res.status(400).json({ erro: 'Presencas invalidas' });
    }

    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [reuniao.criada_por]);
    if (!coordenador?.equipe || equipeSemEquipe(coordenador.equipe)) {
      return res.status(400).json({ erro: 'Coordenador sem equipe escalada' });
    }

    const presencasAnteriores = await database.all(
      'SELECT usuario_id, status FROM presencas_reuniao WHERE reuniao_id = ?',
      [reuniao_id]
    );
    const presencasExternasAnteriores = await database.all(
      'SELECT pessoa_externa_id, status FROM presencas_reuniao_externos WHERE reuniao_id = ?',
      [reuniao_id]
    );
    const statusAnteriorPorUsuario = new Map(
      [
        ...presencasAnteriores.map(item => [Number(item.usuario_id), item.status || 'presente']),
        ...presencasExternasAnteriores.map(item => [-Number(item.pessoa_externa_id), item.status || 'presente'])
      ]
    );

    await database.run('DELETE FROM presencas_reuniao WHERE reuniao_id = ?', [reuniao_id]);
    await database.run('DELETE FROM presencas_reuniao_externos WHERE reuniao_id = ?', [reuniao_id]);

    const idsComFalta = [];
    const idsComFaltaJustificada = [];
    const idsComPresenca = [];

    for (const presenca of presencas) {
      const equipista_id = Number(presenca.usuario_id);
      const status = presenca.status;
      const observacao = presenca.observacao || '';
      const externo = equipista_id < 0;

      if (!equipista_id || !['presente', 'falta_justificada', 'falta'].includes(status)) {
        return res.status(400).json({ erro: 'Presenca invalida' });
      }

      const tabelaParticipante = externo ? 'pessoas_externas' : 'usuarios';
      const participanteEscalado = await database.get(
        `SELECT id FROM ${tabelaParticipante}
         WHERE id = ? AND equipe = ? AND status = 'confirmado' AND COALESCE(lista_espera, 0) = 0`,
        [Math.abs(equipista_id), coordenador.equipe]
      );

      if (!participanteEscalado) {
        return res.status(400).json({ erro: 'Usuário não pertence à equipe escalada desta chamada' });
      }

      const tabelaPresenca = externo ? 'presencas_reuniao_externos' : 'presencas_reuniao';
      const colunaParticipante = externo ? 'pessoa_externa_id' : 'usuario_id';
      await database.run(
        `INSERT INTO ${tabelaPresenca} (reuniao_id, ${colunaParticipante}, status, observacao, registrada_por)
         VALUES (?, ?, ?, ?, ?)`,
        [reuniao_id, Math.abs(equipista_id), status, observacao, usuario_id]
      );

      const statusAnterior = statusAnteriorPorUsuario.get(equipista_id) || 'presente';
      if (status === statusAnterior) continue;

      if (status === 'presente') idsComPresenca.push(equipista_id);
      if (status === 'falta') idsComFalta.push(equipista_id);
      if (status === 'falta_justificada') idsComFaltaJustificada.push(equipista_id);
    }

    const detalhesReuniao = `${reuniao.titulo || 'Reunião'} de ${formatarDataReuniaoNotificacao(reuniao.data_reuniao)} às ${formatarHoraReuniaoNotificacao(reuniao.horario_inicio)}`;
    for (const usuarioIdPresente of idsComPresenca) {
      if (usuarioIdPresente < 0) continue;
      await criarNotificacao(usuarioIdPresente, {
        titulo: 'Presença registrada',
        mensagem: `Sua presença foi registrada na chamada: ${detalhesReuniao}.`,
        tipo: 'chamada_presente',
        referencia_tipo: 'reuniao',
        referencia_id: reuniao_id
      });
    }
    for (const usuarioIdFaltaJustificada of idsComFaltaJustificada) {
      if (usuarioIdFaltaJustificada < 0) continue;
      await criarNotificacao(usuarioIdFaltaJustificada, {
        titulo: 'Falta justificada',
        mensagem: `Sua falta foi justificada na chamada: ${detalhesReuniao}.`,
        tipo: 'chamada_falta_justificada',
        referencia_tipo: 'reuniao',
        referencia_id: reuniao_id
      });
    }
    for (const usuarioIdFalta of idsComFalta) {
      await criarNotificacao(usuarioIdFalta, {
        titulo: 'Falta registrada',
        mensagem: `Foi registrada falta para você na chamada: ${detalhesReuniao}.`,
        tipo: 'chamada_falta',
        referencia_tipo: 'reuniao',
        referencia_id: reuniao_id
      });
    }

    const mensagensPendentes = {
      falta: await obterIdsMensagensChamadaPendentes(reuniao_id, idsComFalta, 'falta'),
      falta_justificada: await obterIdsMensagensChamadaPendentes(reuniao_id, idsComFaltaJustificada, 'falta_justificada')
    };

    const faltasPorUsuario = {};
    for (const usuarioIdFalta of idsComFalta) {
      if (usuarioIdFalta < 0) continue;
      const total = await database.get(
        `SELECT COUNT(*) AS total FROM presencas_reuniao
         WHERE usuario_id = ? AND status = 'falta'`,
        [usuarioIdFalta]
      );
      faltasPorUsuario[usuarioIdFalta] = Number(total?.total || 0);
    }

    await registrarHistorico(usuario_id, 'chamada_salva', { reuniao_id, total_registros: presencas.length });
    res.json({
      mensagem: 'Chamada salva com sucesso',
      mensagens_pendentes: mensagensPendentes,
      faltas_por_usuario: faltasPorUsuario
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao salvar chamada' });
  }
});

// Atualizar reunião
router.post('/reunioes/:id/mensagens-chamada/:usuarioId', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const reuniao_id = Number(req.params.id);
    const participante_id = Number(req.params.usuarioId);
    const enviada_por = req.usuario.id;
    const { tipo_mensagem } = req.body || {};

    if (!reuniao_id || !participante_id || !['falta', 'falta_justificada'].includes(tipo_mensagem)) {
      return res.status(400).json({ erro: 'Mensagem invalida' });
    }

    const reuniao = await database.get('SELECT criada_por, data_reuniao, horario_inicio FROM reunioes WHERE id = ?', [reuniao_id]);
    if (!reuniao) {
      return res.status(404).json({ erro: 'Reuniao nao encontrada' });
    }

    if (!usuarioPodeGerenciarReuniao(req, reuniao)) {
      return res.status(403).json({ erro: 'Sem permissao para registrar esta mensagem' });
    }

    if (prazoAcoesReuniaoEncerrado(reuniao)) {
      return respostaPrazoReuniaoEncerrado(res);
    }

    const coordenador = await database.get('SELECT equipe FROM usuarios WHERE id = ?', [reuniao.criada_por]);
    const externo = participante_id < 0;
    const participante = await database.get(
      `SELECT id FROM ${externo ? 'pessoas_externas' : 'usuarios'}
       WHERE id = ? AND equipe = ? AND status = 'confirmado'`,
      [Math.abs(participante_id), coordenador?.equipe || '']
    );

    if (!participante) {
      return res.status(400).json({ erro: 'Usuario nao pertence a equipe desta chamada' });
    }

    await registrarMensagemChamadaEnviada(reuniao_id, participante_id, tipo_mensagem, enviada_por);
    res.json({ mensagem: 'Mensagem registrada como enviada' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao registrar mensagem enviada' });
  }
});

router.put('/reunioes/:id', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const reunion_id = req.params.id;
    const usuario_id = req.usuario.id;
    const { titulo, descricao, data_reuniao, horario_inicio, local, status } = req.body;

    // Verificar se é o criador
    const reuniao = await database.get('SELECT criada_por, data_reuniao, horario_inicio FROM reunioes WHERE id = ?', [reunion_id]);
    if (!reuniao || Number(reuniao.criada_por) !== Number(usuario_id)) {
      return res.status(403).json({ erro: 'Você não tem permissão para editar esta reunião' });
    }

    if (prazoAcoesReuniaoEncerrado(reuniao)) {
      return respostaPrazoReuniaoEncerrado(res);
    }

    await database.run(
      `UPDATE reunioes SET titulo = ?, descricao = ?, data_reuniao = ?, horario_inicio = ?, horario_fim = ?, local = ?, status = ?, data_atualizacao = CURRENT_TIMESTAMP WHERE id = ?`,
      [titulo, descricao || '', data_reuniao, horario_inicio, null, local, status || 'agendada', reunion_id]
    );

    res.json({ mensagem: 'Reunião atualizada com sucesso' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao atualizar reunião' });
  }
});

// Deletar reunião
router.delete('/reunioes/:id', verificarToken, verificarPerfil(['coordenador', 'equipe_dirigente']), async (req, res) => {
  try {
    const reunion_id = req.params.id;
    const usuario_id = req.usuario.id;

    // Verificar se é o criador
    const reuniao = await database.get('SELECT criada_por, data_reuniao, horario_inicio FROM reunioes WHERE id = ?', [reunion_id]);
    if (!reuniao || Number(reuniao.criada_por) !== Number(usuario_id)) {
      return res.status(403).json({ erro: 'Você não tem permissão para deletar esta reunião' });
    }

    if (prazoAcoesReuniaoEncerrado(reuniao)) {
      return respostaPrazoReuniaoEncerrado(res);
    }

    await database.run('DELETE FROM mensagens_chamada_enviadas WHERE reuniao_id = ?', [reunion_id]);
    await database.run('DELETE FROM mensagens_chamada_externos_enviadas WHERE reuniao_id = ?', [reunion_id]);
    await database.run('DELETE FROM presencas_reuniao WHERE reuniao_id = ?', [reunion_id]);
    await database.run('DELETE FROM presencas_reuniao_externos WHERE reuniao_id = ?', [reunion_id]);
    await database.run(
      `DELETE FROM notificacoes WHERE referencia_tipo = 'reuniao' AND referencia_id = ?`,
      [reunion_id]
    );
    await database.run('DELETE FROM reunioes WHERE id = ?', [reunion_id]);
    await registrarHistorico(usuario_id, 'reuniao_cancelada', { reuniao_id: Number(reunion_id) });
    res.json({ mensagem: 'Reunião cancelada com sucesso' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao deletar reunião' });
  }
});

module.exports = router;
