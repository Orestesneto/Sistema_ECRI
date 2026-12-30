const express = require('express');
const database = require('../config/database');
const { filtrarExternosJaCadastrados } = require('../utils/cadastroParticipantes');
const { obterConfiguracao, salvarConfiguracao } = require('../utils/configuracoes');
const { apenasNumeros } = require('../utils/cpf');
const { EQUIPES } = require('../utils/equipes');
const { normalizarExperienciaPerfil } = require('../utils/experienciaPerfil');
const { processarFotoPerfil } = require('../utils/foto');
const { registrarHistorico } = require('../utils/historico');
const { normalizarMotivosImpedimentoServir } = require('../utils/impedimentoServir');
const { normalizarAnoEncontro, anoEncontroValido } = require('../utils/anoEncontro');
const { normalizarMovimentoOrigem, movimentoOrigemCasal } = require('../utils/movimentoOrigem');
const { normalizarParoquia, paroquiaValida } = require('../utils/paroquia');
const { validarTelefoneUnico, normalizarCampoTelefoneContato } = require('../utils/telefone');
const { COLUNA_POR_TIPO, filtroPessoasVisiveis } = require('../utils/acessoMovimentos');
const { validarResponsavel, salvarResponsavel } = require('../utils/responsavel');
const criarRotasReunioes = require('./movimentosReunioes');
const criarRotasEventos = require('./movimentosEventos');
const { registrarLogin } = require('../utils/registroLogin');
const { listarServicos } = require('../utils/encerramentoEvento');
const { enviarFoto } = require('../utils/enviarFoto');
const { assinarSessao, lerSessao, criarLinkFoto, lerLinkFoto, autenticar } = require('../utils/credenciaisMovimento');

const router = express.Router();
const TABELA_POR_TIPO = { usuario: 'usuarios', externo: 'pessoas_externas' };
const DIRIGENTE = 'equipe_dirigente';
const COORDENADOR = 'coordenador';
const EQUIPISTA = 'equipista';
const STATUS_VALIDOS = ['pendente', 'confirmado', 'contato_errado', 'negou', 'desistiu'];
// Quem ainda não se cadastrou não informou essas respostas.
const CAMPOS_EXPERIENCIA = {
  usuario: 'p.toca_instrumento, p.instrumentos, p.canta, p.equipes_servidas',
  externo: "'' AS toca_instrumento, '' AS instrumentos, '' AS canta, '' AS equipes_servidas"
};
// As mesmas opções do ECRI, por movimento. Enquanto ninguém salva, o acesso fica liberado.
const OPCOES_ENCONTRO = {
  reuniao_entrega_pastas: 'true', reuniao_revelacao_equipes: 'true',
  parar_pedidos_blusa: 'false', parar_novos_cadastros: 'false', parar_pagamentos_mercado_pago: 'false'
};
const EQUIPES_INICIAIS = EQUIPES.filter(equipe => equipe !== 'SEM EQUIPE');

const rota = acao => async (req, res, next) => {
  try {
    await acao(req, res, next);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ erro: 'Erro ao processar a solicitação' });
  }
};

function obterMembro(usuarioId, movimento) {
  return database.get(
    `SELECT u.id, u.nome_completo, u.telefone, u.paroquia, u.movimento_origem,
            mp.perfil, mp.status, COALESCE(mp.equipe, '') AS equipe
     FROM movimento_participacoes mp
     JOIN usuarios u ON u.id = mp.usuario_id
     WHERE mp.usuario_id = ? AND mp.movimento = ? AND mp.perfil IN (?, ?, ?)`,
    [usuarioId, movimento, DIRIGENTE, COORDENADOR, EQUIPISTA]
  );
}

const exigirPerfil = (...perfis) => (req, res, next) => (
  perfis.includes(req.membro.perfil) ? next() : res.status(403).json({ erro: 'Acesso negado' })
);

// Confere no banco a cada chamada: mudar o perfil ou a equipe vale na hora.
async function verificarMembroMovimento(req, res, next) {
  let sessao;
  try {
    sessao = lerSessao(req.headers.authorization?.split(' ')[1]);
  } catch (err) {
    return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
  }

  try {
    const membro = await obterMembro(sessao.id, sessao.movimento);
    if (!membro) {
      return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
    }
    req.movimento = sessao.movimento;
    req.membro = membro;
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao validar sessão' });
  }
}

// A mensagem original cita o nome do outro cadastro, que pode não ser visível aqui.
async function erroTelefone(telefone, movimentoOrigem, opcoes) {
  const { valido, erro } = await validarTelefoneUnico(database, telefone, movimentoOrigem, opcoes);
  if (valido) return '';
  return erro.startsWith('Telefone já cadastrado') ? 'Telefone já usado em outro cadastro' : erro;
}

// Além do alcance do movimento, o coordenador só chega à própria equipe.
function filtroPessoasDoMembro(req, tipo) {
  const filtro = filtroPessoasVisiveis(req.movimento, tipo, 'p');
  if (req.membro.perfil === DIRIGENTE) return filtro;
  return { sql: `${filtro.sql} AND mp.equipe <> '' AND mp.equipe = ?`, params: [...filtro.params, req.membro.equipe] };
}

// Mesma resposta para pessoa inexistente e fora do alcance.
async function carregarPessoa(req, res, next) {
  try {
    const { tipo } = req.params;
    const id = Number(req.params.id);
    if (Object.hasOwn(TABELA_POR_TIPO, tipo) && Number.isInteger(id) && id > 0) {
      const filtro = filtroPessoasDoMembro(req, tipo);
      req.pessoa = await database.get(
        `SELECT p.id, p.telefone, p.paroquia, p.movimento_origem,
                p.restricao_medica, p.restricao_alimentar, p.restricao_medicacao,
                mp.status, mp.perfil, mp.coordena, COALESCE(mp.equipe, '') AS equipe
         FROM ${TABELA_POR_TIPO[tipo]} p
         LEFT JOIN movimento_participacoes mp ON mp.${COLUNA_POR_TIPO[tipo]} = p.id AND mp.movimento = ?
         WHERE p.id = ? AND ${filtro.sql}`,
        [req.movimento, id, ...filtro.params]
      );
    }
    if (!req.pessoa) return res.status(404).json({ erro: 'Pessoa não encontrada' });
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao buscar pessoa' });
  }
}

function lerJson(texto, padrao) {
  try {
    return JSON.parse(texto) || padrao;
  } catch (err) {
    return padrao;
  }
}

async function obterConfiguracoesMovimento(movimento) {
  const ler = (chave, padrao) => obterConfiguracao(database, `${movimento}:${chave}`, padrao);
  // Antes havia uma taxa só: ela vale como ponto de partida das duas.
  const taxa = await ler('valor_taxa', '0');
  const [nome, blusa, jovem, casal, equipes, ...opcoes] = await Promise.all([
    ler('nome_encontro', movimento), ler('valor_blusa', '0'), ler('valor_taxa_jovem', taxa), ler('valor_taxa_casal', taxa),
    ler('equipes', JSON.stringify(EQUIPES_INICIAIS)),
    ...Object.entries(OPCOES_ENCONTRO).map(([chave, padrao]) => ler(chave, padrao))
  ]);
  return {
    nome_encontro: nome, valor_blusa: Number(blusa), valor_taxa_jovem: Number(jovem), valor_taxa_casal: Number(casal),
    equipes: JSON.parse(equipes),
    ...Object.fromEntries(Object.keys(OPCOES_ENCONTRO).map((chave, i) => [chave, opcoes[i] === 'true']))
  };
}

function lerValor(valor) {
  const numero = Number(String(valor ?? '').trim().replace(',', '.') || NaN);
  return Number.isFinite(numero) && numero >= 0 && numero <= 100000 ? Math.round(numero * 100) / 100 : null;
}

router.post('/login', rota(async (req, res) => {
  const movimento = normalizarMovimentoOrigem(req.body.movimento);
  const acesso = await autenticar(database, {
    cpf: apenasNumeros(req.body.cpf),
    dataNascimento: apenasNumeros(req.body.data_nascimento),
    movimento
  });
  if (acesso.bloqueado) {
    return res.status(429).json({ erro: 'Muitas tentativas. Aguarde 15 minutos' });
  }
  if (!acesso.usuarioId) {
    return res.status(401).json({ erro: 'CPF, data de nascimento ou movimento incorretos' });
  }
  await registrarLogin(acesso.usuarioId, movimento);
  res.json({ token: assinarSessao({ usuarioId: acesso.usuarioId, movimento }) });
}));

// A assinatura identifica quem pediu; a permissão é conferida no banco a cada abertura.
router.get('/fotos/:tipo/:id', rota(async (req, res) => {
  const { tipo } = req.params;
  const id = Number(req.params.id);
  const link = lerLinkFoto(req.params, req.query);
  const membro = link && Object.hasOwn(TABELA_POR_TIPO, tipo) && await obterMembro(link.usuarioId, link.movimento);
  if (!membro) return res.status(401).send('Link invalido ou vencido');

  const propria = tipo === 'usuario' && id === membro.id;
  if (!propria && membro.perfil === EQUIPISTA) return res.status(404).send('Imagem nao encontrada');
  if (!propria && membro.perfil === COORDENADOR && !await lerOpcao(link.movimento, 'reuniao_entrega_pastas')) {
    return res.status(404).send('Imagem nao encontrada');
  }
  const filtro = propria
    ? { sql: '1 = 1', params: [] }
    : filtroPessoasDoMembro({ movimento: link.movimento, membro }, tipo);
  const pessoa = await database.get(
    `SELECT p.foto_perfil FROM ${TABELA_POR_TIPO[tipo]} p
     LEFT JOIN movimento_participacoes mp ON mp.${COLUNA_POR_TIPO[tipo]} = p.id AND mp.movimento = ?
     WHERE p.id = ? AND ${filtro.sql}`,
    [link.movimento, id, ...filtro.params]
  );
  enviarFoto(res, pessoa?.foto_perfil);
}));

const lerOpcao = async (movimento, chave) => (
  await obterConfiguracao(database, `${movimento}:${chave}`, OPCOES_ENCONTRO[chave])
) === 'true';

// Antes da entrega das pastas, o coordenador só usa o Meu Perfil. Antes da revelação, o equipista não vê a própria equipe.
const aplicarEtapasDoEncontro = rota(async (req, res, next) => {
  req.pastasEntregues = req.membro.perfil !== COORDENADOR || await lerOpcao(req.movimento, 'reuniao_entrega_pastas');
  req.equipesReveladas = req.membro.perfil !== EQUIPISTA || await lerOpcao(req.movimento, 'reuniao_revelacao_equipes');
  if (!req.equipesReveladas) req.membro.equipe = '';
  next();
});

const exigirPastasEntregues = (req, res, next) => (
  req.pastasEntregues ? next() : res.status(403).json({ erro: 'Disponível depois da reunião de entrega de pastas' })
);

router.use(verificarMembroMovimento, aplicarEtapasDoEncontro);
router.use(['/pessoas', '/reunioes'], exigirPastasEntregues);
router.use('/reunioes', criarRotasReunioes({ rota, obterConfiguracoesMovimento }));
router.use('/eventos', exigirPerfil(DIRIGENTE), criarRotasEventos({ rota, filtroPessoasDoMembro }));

router.get('/sessao', rota(async (req, res) => {
  const configuracoes = await obterConfiguracoesMovimento(req.movimento);
  res.json({
    nome: req.membro.nome_completo,
    movimento: req.movimento,
    perfil: req.membro.perfil,
    pastas_entregues: req.pastasEntregues,
    configuracoes: req.membro.perfil === DIRIGENTE ? configuracoes : { nome_encontro: configuracoes.nome_encontro }
  });
}));

router.get('/pessoas', exigirPerfil(DIRIGENTE, COORDENADOR), rota(async (req, res) => {
  const buscar = tipo => {
    const filtro = filtroPessoasDoMembro(req, tipo);
    return database.all(
      `SELECT p.id, p.cpf, p.nome_completo, p.nome_cracha, p.telefone, p.paroquia, p.movimento_origem, p.ano_encontro,
              ${CAMPOS_EXPERIENCIA[tipo]},
              mp.status, mp.equipe, mp.perfil, mp.coordena, mp.lista_espera, mp.pessoa_impedida_servir, mp.pessoa_impedida_motivos,
              CASE WHEN COALESCE(p.foto_perfil, '') = '' THEN 0 ELSE 1 END AS tem_foto
       FROM ${TABELA_POR_TIPO[tipo]} p
       LEFT JOIN movimento_participacoes mp ON mp.${COLUNA_POR_TIPO[tipo]} = p.id AND mp.movimento = ?
       WHERE ${filtro.sql}`,
      [req.movimento, ...filtro.params]
    );
  };
  const [usuarios, externos] = await Promise.all([buscar('usuario'), buscar('externo')]);
  const linkFoto = (tipo, id) => criarLinkFoto({ tipo, id, usuarioId: req.membro.id, movimento: req.movimento });
  // O motivo do impedimento é só do dirigente.
  const ehDirigente = req.membro.perfil === DIRIGENTE;
  const formatar = tipo => ({ cpf, tem_foto, coordena, lista_espera, pessoa_impedida_servir, pessoa_impedida_motivos, ...pessoa }) => ({
    ...pessoa, tipo, foto: Number(tem_foto) ? linkFoto(tipo, pessoa.id) : '',
    equipes_servidas: lerJson(pessoa.equipes_servidas, []),
    coordena: Boolean(Number(coordena)),
    lista_espera: Boolean(Number(lista_espera)),
    impedida: Boolean(Number(pessoa_impedida_servir)),
    impedimento: ehDirigente ? lerJson(pessoa_impedida_motivos, null) : null,
    status: pessoa.status || '', equipe: pessoa.equipe || '', perfil: pessoa.perfil || ''
  });
  const pessoas = [
    ...usuarios.map(formatar('usuario')),
    ...filtrarExternosJaCadastrados(usuarios, externos).map(formatar('externo'))
  ].sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, 'pt-BR'));
  res.json(pessoas);
}));

// Cadastra quem fez o encontro deste movimento. A pessoa entra no cadastro compartilhado.
router.post('/pessoas', exigirPerfil(DIRIGENTE), rota(async (req, res) => {
  const nome = String(req.body.nome_completo || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const telefone = normalizarCampoTelefoneContato(req.body.telefone);
  const paroquia = normalizarParoquia(req.body.paroquia);
  if (!nome.includes(' ') || nome.length > 150) return res.status(400).json({ erro: 'Informe o nome completo' });
  if (movimentoOrigemCasal(req.movimento) && !nome.includes(' E ')) {
    return res.status(400).json({ erro: 'Informe o casal no formato MARIDO E ESPOSA' });
  }
  if (!paroquiaValida(paroquia)) return res.status(400).json({ erro: 'Informe a paróquia' });
  if (!anoEncontroValido(req.body.ano_encontro)) return res.status(400).json({ erro: 'Ano do encontro inválido' });
  const erro = await erroTelefone(telefone, req.movimento);
  if (erro) return res.status(400).json({ erro });

  let responsavel = null;
  if (req.movimento === 'EAC') {
    const repetida = await database.get(
      `SELECT id FROM pessoas_externas WHERE movimento_origem = 'EAC' AND nome_completo = ? AND telefone = ?
       UNION ALL
       SELECT id FROM usuarios WHERE movimento_origem = 'EAC' AND nome_completo = ? AND telefone = ?`,
      [nome, telefone, nome, telefone]
    );
    if (repetida) return res.status(400).json({ erro: 'Esta pessoa já está cadastrada' });
    if (typeof req.body.menor !== 'boolean') return res.status(400).json({ erro: 'Informe se a pessoa é menor de idade' });
    if (req.body.menor) {
      const validacao = validarResponsavel(req.body.responsavel);
      if (validacao.erro) return res.status(400).json({ erro: validacao.erro });
      responsavel = validacao.responsavel;
    }
  }

  const pessoa = {
    nome_completo: nome, telefone, paroquia, movimento_origem: req.movimento,
    ano_encontro: normalizarAnoEncontro(req.body.ano_encontro)
  };
  const id = await database.transaction(async () => {
    const { lastID } = await database.run(
      `INSERT INTO pessoas_externas (
         nome_completo, nome_cracha, telefone, paroquia, movimento_origem, ano_encontro, equipe, criado_por
       ) VALUES (?, ?, ?, ?, ?, ?, 'SEM EQUIPE', ?)`,
      [nome, nome, telefone, paroquia, req.movimento, pessoa.ano_encontro, req.membro.id]
    );
    if (responsavel) await salvarResponsavel(database, 'externo', lastID, responsavel, req.membro.id);
    await registrarHistorico(req.membro.id, 'pessoa_cadastrada_por_movimento', {
      movimento: req.movimento, criado_por: req.membro.id, pessoa_id: lastID, nome_completo: nome
    }, { obrigatorio: true });
    return lastID;
  });
  res.status(201).json({
    ...pessoa, nome_cracha: nome, id, tipo: 'externo', equipes_servidas: [], coordena: false, lista_espera: false, impedida: false, impedimento: null,
    status: '', equipe: '', perfil: '', foto: ''
  });
}));

async function salvarContato(req, res, tipo, pessoa, outros = {}) {
  const telefone = normalizarCampoTelefoneContato(req.body.telefone);
  const paroquia = normalizarParoquia(req.body.paroquia);
  if (!paroquiaValida(paroquia)) return res.status(400).json({ erro: 'Informe a paróquia' });

  if (telefone !== normalizarCampoTelefoneContato(pessoa.telefone)) {
    const erro = await erroTelefone(telefone, pessoa.movimento_origem, {
      ignorarUsuarioId: tipo === 'usuario' ? pessoa.id : null,
      ignorarPessoaExternaId: tipo === 'externo' ? pessoa.id : null
    });
    if (erro) return res.status(400).json({ erro });
  }

  await database.transaction(async () => {
    await database.run(
      `UPDATE ${TABELA_POR_TIPO[tipo]} SET ${['telefone', 'paroquia', ...Object.keys(outros)].map(campo => `${campo} = ?`).join(', ')} WHERE id = ?`,
      [telefone, paroquia, ...Object.values(outros), pessoa.id]
    );
    await registrarHistorico(req.membro.id, 'contato_editado_por_movimento', {
      movimento: req.movimento, alterado_por: req.membro.id, tipo_cadastro: tipo, pessoa_id: pessoa.id,
      antes: { telefone: pessoa.telefone, paroquia: pessoa.paroquia }, depois: { telefone, paroquia }
    }, { obrigatorio: true });
  });
  res.json({ telefone, paroquia });
}

router.put('/pessoas/:tipo/:id/contato', exigirPerfil(DIRIGENTE), carregarPessoa, rota(
  (req, res) => salvarContato(req, res, req.params.tipo, req.pessoa)
));

router.get('/meu-perfil', rota(async (req, res) => {
  const { nome_completo, telefone, paroquia, movimento_origem, status, equipe } = req.membro;
  const outros = await database.get(
    `SELECT email, nome_cracha, ano_encontro, restricao_medica, restricao_alimentar, restricao_medicacao,
            toca_instrumento, instrumentos, canta, equipes_servidas
     FROM usuarios WHERE id = ?`,
    [req.membro.id]
  );
  const foto = criarLinkFoto({ tipo: 'usuario', id: req.membro.id, usuarioId: req.membro.id, movimento: req.movimento });
  res.json({ ...outros, nome_completo, telefone, paroquia, movimento_origem, status, equipe, equipes_reveladas: req.equipesReveladas, foto });
}));

// Os mesmos campos do Meu Perfil do ECRI. Sem o ano do encontro, altera só o contato.
async function lerPerfilCompleto(dados) {
  if (dados.ano_encontro === undefined) return {};
  const texto = valor => String(valor || '').trim().slice(0, 500);
  if (!anoEncontroValido(dados.ano_encontro)) return { erro: 'Ano do encontro inválido' };
  if (!texto(dados.nome_cracha)) return { erro: 'Informe o nome para o crachá' };
  const restricoes = ['restricao_medica', 'restricao_alimentar', 'restricao_medicacao'];
  if (restricoes.some(campo => !texto(dados[campo]))) return { erro: 'Informe as restrições' };
  const { erro, fotoPerfil } = await processarFotoPerfil(dados.foto_perfil);
  if (erro) return { erro };
  const experiencia = normalizarExperienciaPerfil(dados);
  return {
    campos: {
      nome_cracha: texto(dados.nome_cracha),
      ano_encontro: normalizarAnoEncontro(dados.ano_encontro),
      ...Object.fromEntries(restricoes.map(campo => [campo, texto(dados[campo])])),
      toca_instrumento: experiencia.tocaInstrumento,
      instrumentos: experiencia.instrumentos,
      canta: experiencia.canta,
      equipes_servidas: experiencia.equipesServidasJson,
      ...(fotoPerfil && { foto_perfil: fotoPerfil })
    }
  };
}

router.put('/meu-perfil', rota(async (req, res) => {
  const { erro, campos } = await lerPerfilCompleto(req.body);
  if (erro) return res.status(400).json({ erro });
  await salvarContato(req, res, 'usuario', req.membro, campos);
}));

// O responsável só interessa ao EAC e só às pessoas que vieram dele.
function exigirPessoaDoEac(req, res, next) {
  if (req.movimento === 'EAC' && normalizarMovimentoOrigem(req.pessoa.movimento_origem) === 'EAC') return next();
  res.status(404).json({ erro: 'Pessoa não encontrada' });
}

router.get('/pessoas/:tipo/:id/responsavel', exigirPerfil(DIRIGENTE), carregarPessoa, exigirPessoaDoEac, rota(async (req, res) => {
  const responsavel = await database.get(
    `SELECT nome, telefone, autorizado_em FROM responsaveis WHERE ${COLUNA_POR_TIPO[req.params.tipo]} = ?`,
    [req.pessoa.id]
  );
  res.json(responsavel || { nome: '', telefone: '', autorizado_em: null });
}));

router.put('/pessoas/:tipo/:id/responsavel', exigirPerfil(DIRIGENTE), carregarPessoa, exigirPessoaDoEac, rota(async (req, res) => {
  const { erro, responsavel } = validarResponsavel(req.body);
  if (erro) return res.status(400).json({ erro });
  await database.transaction(async () => {
    await salvarResponsavel(database, req.params.tipo, req.pessoa.id, responsavel, req.membro.id);
    await registrarHistorico(req.membro.id, 'responsavel_registrado', {
      movimento: req.movimento, alterado_por: req.membro.id,
      tipo_cadastro: req.params.tipo, pessoa_id: req.pessoa.id, ...responsavel
    }, { obrigatorio: true });
  });
  res.json(responsavel);
}));

// O coordenador muda só a situação; equipe e perfil são do dirigente.
// O perfil de dirigente é liberado apenas pela Área Exclusiva.
router.put('/pessoas/:tipo/:id/participacao', exigirPerfil(DIRIGENTE, COORDENADOR), carregarPessoa, rota(async (req, res) => {
  const { status } = req.body;
  if (!STATUS_VALIDOS.includes(status)) return res.status(400).json({ erro: 'Status inválido' });

  const ehDirigente = req.membro.perfil === DIRIGENTE;
  if (!ehDirigente && req.pessoa.perfil === DIRIGENTE) {
    return res.status(403).json({ erro: 'Só o dirigente pode alterar outro dirigente' });
  }

  let equipe = ehDirigente ? String(req.body.equipe || '').trim() : req.pessoa.equipe;
  let perfil = req.pessoa.perfil || EQUIPISTA;
  if (ehDirigente && perfil !== DIRIGENTE && req.body.perfil !== undefined) {
    if (![COORDENADOR, EQUIPISTA].includes(req.body.perfil)) return res.status(400).json({ erro: 'Perfil inválido' });
    perfil = req.body.perfil;
  }
  let coordena = perfil === DIRIGENTE && Boolean(Number(req.pessoa.coordena));
  if (perfil === DIRIGENTE && typeof req.body.coordena === 'boolean') coordena = req.body.coordena;
  if (['negou', 'desistiu'].includes(status)) {
    equipe = '';
    coordena = false;
    if (perfil === COORDENADOR) perfil = EQUIPISTA;
  }
  if ((perfil === COORDENADOR || coordena) && !equipe) return res.status(400).json({ erro: 'Escolha a equipe do coordenador' });
  if (ehDirigente && equipe) {
    const { equipes } = await obterConfiguracoesMovimento(req.movimento);
    if (!equipes.includes(equipe)) return res.status(400).json({ erro: 'Equipe inválida' });
  }

  const coluna = COLUNA_POR_TIPO[req.params.tipo];
  await database.run(
    `INSERT INTO movimento_participacoes (${coluna}, movimento, perfil, status, equipe, coordena)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (movimento, ${coluna}) DO UPDATE SET
       perfil = excluded.perfil, status = excluded.status, equipe = excluded.equipe, coordena = excluded.coordena`,
    [req.pessoa.id, req.movimento, perfil, status, equipe, coordena ? 1 : 0]
  );
  await registrarHistorico(req.membro.id, 'participacao_alterada_por_movimento', {
    movimento: req.movimento, alterado_por: req.membro.id,
    tipo_cadastro: req.params.tipo, pessoa_id: req.pessoa.id, perfil, status, equipe, coordena
  });
  res.json({ perfil, status, equipe, coordena });
}));

async function salvarMarcacao(req, res, campos, acao, resposta) {
  const coluna = COLUNA_POR_TIPO[req.params.tipo];
  const nomes = Object.keys(campos);
  await database.transaction(async () => {
    await database.run(
      `INSERT INTO movimento_participacoes (${coluna}, movimento, ${nomes.join(', ')})
       VALUES (?, ?, ${nomes.map(() => '?').join(', ')})
       ON CONFLICT (movimento, ${coluna}) DO UPDATE SET ${nomes.map(nome => `${nome} = excluded.${nome}`).join(', ')}`,
      [req.pessoa.id, req.movimento, ...Object.values(campos)]
    );
    await registrarHistorico(req.membro.id, acao, {
      movimento: req.movimento, alterado_por: req.membro.id, tipo_cadastro: req.params.tipo, pessoa_id: req.pessoa.id, ...resposta
    }, { obrigatorio: true });
  });
  res.json(resposta);
}

router.put('/pessoas/:tipo/:id/lista-espera', exigirPerfil(DIRIGENTE), carregarPessoa, rota(async (req, res) => {
  const marcada = req.body.lista_espera === true;
  await salvarMarcacao(req, res, { lista_espera: marcada ? 1 : 0 }, 'lista_espera_alterada_por_movimento', { lista_espera: marcada });
}));

// Vale só neste movimento: não altera o impedimento registrado no ECRI nem nos demais.
router.put('/pessoas/:tipo/:id/impedimento', exigirPerfil(DIRIGENTE), carregarPessoa, rota(async (req, res) => {
  const impedida = req.body.impedida === true;
  let impedimento = null;
  if (impedida) {
    const { erro, dados } = normalizarMotivosImpedimentoServir(req.body.motivos, req.body.outro);
    if (erro) return res.status(400).json({ erro });
    impedimento = { ...dados, cadastrado_por_id: req.membro.id, cadastrado_por_nome: req.membro.nome_completo };
  }
  await salvarMarcacao(
    req, res, { pessoa_impedida_servir: impedida ? 1 : 0, pessoa_impedida_motivos: impedimento && JSON.stringify(impedimento) },
    'impedimento_alterado_por_movimento', { impedida, impedimento }
  );
}));

// Quem incluiu e quem editou por último, só com as ações deste movimento.
const ACAO_INCLUSAO = 'pessoa_cadastrada_por_movimento';
const ACOES_EDICAO = [
  'contato_editado_por_movimento', 'participacao_alterada_por_movimento', 'responsavel_registrado',
  'lista_espera_alterada_por_movimento', 'impedimento_alterado_por_movimento'
];
router.get('/pessoas/:tipo/:id/auditoria', exigirPerfil(DIRIGENTE, COORDENADOR), carregarPessoa, rota(async (req, res) => {
  const acoes = [ACAO_INCLUSAO, ...ACOES_EDICAO];
  const linhas = await database.all(
    `SELECT h.acao, h.detalhes, h.data_acao, u.nome_completo AS nome
     FROM historico h LEFT JOIN usuarios u ON u.id = h.usuario_id
     WHERE h.acao IN (${acoes.map(() => '?').join(', ')}) AND h.detalhes LIKE ? AND h.detalhes LIKE ?
     ORDER BY h.id DESC`,
    [...acoes, `%"movimento":"${req.movimento}"%`, `%"pessoa_id":${req.pessoa.id}%`]
  );
  const daPessoa = linhas.filter(linha => {
    const detalhes = lerJson(linha.detalhes, {});
    return detalhes.movimento === req.movimento && detalhes.pessoa_id === req.pessoa.id
      && (detalhes.tipo_cadastro || 'externo') === req.params.tipo;
  });
  const resumir = linha => (linha ? { nome: linha.nome || '', data: linha.data_acao } : null);
  res.json({
    inclusao: resumir(daPessoa.find(linha => linha.acao === ACAO_INCLUSAO)),
    edicao: resumir(daPessoa.find(linha => linha.acao !== ACAO_INCLUSAO)),
    servicos: await listarServicos(req.params.tipo, req.pessoa.id)
  });
}));

// Dado de saúde: só de quem está confirmado neste movimento, com registro de quem consultou.
router.get('/pessoas/:tipo/:id/restricoes', exigirPerfil(DIRIGENTE, COORDENADOR), carregarPessoa, rota(async (req, res) => {
  if (req.pessoa.status !== 'confirmado') {
    return res.status(403).json({ erro: 'Restrições disponíveis apenas para confirmados neste movimento' });
  }
  await registrarHistorico(req.membro.id, 'restricoes_consultadas_por_movimento', {
    movimento: req.movimento, tipo_cadastro: req.params.tipo, pessoa_id: req.pessoa.id
  }, { obrigatorio: true });
  const { restricao_medica, restricao_alimentar, restricao_medicacao } = req.pessoa;
  res.json({ restricao_medica, restricao_alimentar, restricao_medicacao });
}));

router.put('/configuracoes', exigirPerfil(DIRIGENTE), rota(async (req, res) => {
  const nome = String(req.body.nome_encontro || '').trim();
  const precos = Object.fromEntries(['valor_blusa', 'valor_taxa_jovem', 'valor_taxa_casal'].map(chave => [chave, lerValor(req.body[chave])]));
  const equipes = Array.isArray(req.body.equipes)
    ? [...new Set(req.body.equipes.map(item => String(item).trim()).filter(Boolean))]
    : [];
  if (!nome || nome.length > 100) return res.status(400).json({ erro: 'Informe o nome do encontro' });
  if (Object.values(precos).includes(null)) return res.status(400).json({ erro: 'Informe valores válidos' });
  if (!equipes.length || equipes.length > 60 || equipes.some(item => item.length > 60)) {
    return res.status(400).json({ erro: 'Informe de 1 a 60 equipes, com até 60 caracteres cada' });
  }

  const { equipes: atuais } = await obterConfiguracoesMovimento(req.movimento);
  const removidas = atuais.filter(item => !equipes.includes(item));
  if (removidas.length) {
    const emUso = await database.get(
      `SELECT equipe FROM movimento_participacoes
       WHERE movimento = ? AND equipe IN (${removidas.map(() => '?').join(', ')}) LIMIT 1`,
      [req.movimento, ...removidas]
    );
    if (emUso) return res.status(400).json({ erro: `A equipe ${emUso.equipe} ainda tem pessoas` });
  }

  const opcoes = Object.fromEntries(Object.keys(OPCOES_ENCONTRO).map(chave => [chave, req.body[chave] === true]));
  const valores = { nome_encontro: nome, ...precos, ...opcoes, equipes: JSON.stringify(equipes) };
  await database.transaction(async () => {
    for (const [chave, valor] of Object.entries(valores)) {
      await salvarConfiguracao(database, `${req.movimento}:${chave}`, valor);
    }
  });
  await registrarHistorico(req.membro.id, 'configuracoes_movimento_atualizadas', { movimento: req.movimento, ...valores });
  res.json(await obterConfiguracoesMovimento(req.movimento));
}));

module.exports = router;
