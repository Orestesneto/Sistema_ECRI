const express = require('express');
const database = require('../config/database');
const { filtrarExternosJaCadastrados } = require('../utils/cadastroParticipantes');
const { obterConfiguracao, salvarConfiguracao } = require('../utils/configuracoes');
const { apenasNumeros } = require('../utils/cpf');
const { EQUIPES } = require('../utils/equipes');
const { registrarHistorico } = require('../utils/historico');
const { normalizarAnoEncontro, anoEncontroValido } = require('../utils/anoEncontro');
const { normalizarMovimentoOrigem, movimentoOrigemCasal } = require('../utils/movimentoOrigem');
const { normalizarParoquia, paroquiaValida } = require('../utils/paroquia');
const { validarTelefoneUnico, normalizarCampoTelefoneContato } = require('../utils/telefone');
const { COLUNA_POR_TIPO, filtroPessoasVisiveis } = require('../utils/acessoMovimentos');
const { validarResponsavel, salvarResponsavel } = require('../utils/responsavel');
const criarRotasReunioes = require('./movimentosReunioes');
const { assinarSessao, lerSessao, autenticar } = require('../utils/credenciaisMovimento');

const router = express.Router();
const TABELA_POR_TIPO = { usuario: 'usuarios', externo: 'pessoas_externas' };
const STATUS_VALIDOS = ['pendente', 'confirmado', 'negou', 'desistiu'];
const EQUIPES_INICIAIS = EQUIPES.filter(equipe => equipe !== 'SEM EQUIPE');

const rota = acao => async (req, res, next) => {
  try {
    await acao(req, res, next);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ erro: 'Erro ao processar a solicitação' });
  }
};

function obterDirigente(usuarioId, movimento) {
  return database.get(
    `SELECT u.id, u.nome_completo
     FROM movimento_participacoes mp
     JOIN usuarios u ON u.id = mp.usuario_id
     WHERE mp.usuario_id = ? AND mp.movimento = ? AND mp.perfil = 'equipe_dirigente'`,
    [usuarioId, movimento]
  );
}

// Confere no banco a cada chamada: remover o acesso vale na hora.
async function verificarDirigenteMovimento(req, res, next) {
  let sessao;
  try {
    sessao = lerSessao(req.headers.authorization?.split(' ')[1]);
  } catch (err) {
    return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
  }

  try {
    const dirigente = await obterDirigente(sessao.id, sessao.movimento);
    if (!dirigente) {
      return res.status(401).json({ erro: 'Sessão inválida ou expirada' });
    }
    req.movimento = sessao.movimento;
    req.dirigente = dirigente;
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

// Mesma resposta para pessoa inexistente e fora do alcance do movimento.
async function carregarPessoa(req, res, next) {
  try {
    const { tipo } = req.params;
    const id = Number(req.params.id);
    if (Object.hasOwn(TABELA_POR_TIPO, tipo) && Number.isInteger(id) && id > 0) {
      const filtro = filtroPessoasVisiveis(req.movimento, tipo, 'p');
      req.pessoa = await database.get(
        `SELECT p.id, p.telefone, p.paroquia, p.movimento_origem,
                p.restricao_medica, p.restricao_alimentar, p.restricao_medicacao, mp.status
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

async function obterConfiguracoesMovimento(movimento) {
  const ler = (chave, padrao) => obterConfiguracao(database, `${movimento}:${chave}`, padrao);
  return {
    nome_encontro: await ler('nome_encontro', movimento),
    valor_taxa: Number(await ler('valor_taxa', '0')),
    valor_blusa: Number(await ler('valor_blusa', '0')),
    equipes: JSON.parse(await ler('equipes', JSON.stringify(EQUIPES_INICIAIS)))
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
  res.json({ token: assinarSessao({ usuarioId: acesso.usuarioId, movimento }) });
}));

router.use(verificarDirigenteMovimento);
router.use('/reunioes', criarRotasReunioes({ rota, obterConfiguracoesMovimento }));

router.get('/sessao', rota(async (req, res) => {
  res.json({
    nome: req.dirigente.nome_completo,
    movimento: req.movimento,
    configuracoes: await obterConfiguracoesMovimento(req.movimento)
  });
}));

router.get('/pessoas', rota(async (req, res) => {
  const buscar = tipo => {
    const filtro = filtroPessoasVisiveis(req.movimento, tipo, 'p');
    return database.all(
      `SELECT p.id, p.cpf, p.nome_completo, p.telefone, p.paroquia, p.movimento_origem, p.ano_encontro,
              mp.status, mp.equipe
       FROM ${TABELA_POR_TIPO[tipo]} p
       LEFT JOIN movimento_participacoes mp ON mp.${COLUNA_POR_TIPO[tipo]} = p.id AND mp.movimento = ?
       WHERE ${filtro.sql}`,
      [req.movimento, ...filtro.params]
    );
  };
  const [usuarios, externos] = await Promise.all([buscar('usuario'), buscar('externo')]);
  const formatar = tipo => ({ cpf, ...pessoa }) => ({
    ...pessoa, tipo, status: pessoa.status || '', equipe: pessoa.equipe || ''
  });
  const pessoas = [
    ...usuarios.map(formatar('usuario')),
    ...filtrarExternosJaCadastrados(usuarios, externos).map(formatar('externo'))
  ].sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, 'pt-BR'));
  res.json(pessoas);
}));

// Cadastra quem fez o encontro deste movimento. A pessoa entra no cadastro compartilhado.
router.post('/pessoas', rota(async (req, res) => {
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
      [nome, nome, telefone, paroquia, req.movimento, pessoa.ano_encontro, req.dirigente.id]
    );
    if (responsavel) await salvarResponsavel(database, 'externo', lastID, responsavel, req.dirigente.id);
    await registrarHistorico(req.dirigente.id, 'pessoa_cadastrada_por_movimento', {
      movimento: req.movimento, criado_por: req.dirigente.id, pessoa_id: lastID, nome_completo: nome
    }, { obrigatorio: true });
    return lastID;
  });
  res.status(201).json({ ...pessoa, id, tipo: 'externo', status: '', equipe: '' });
}));

router.put('/pessoas/:tipo/:id/contato', carregarPessoa, rota(async (req, res) => {
  const { tipo } = req.params;
  const telefone = normalizarCampoTelefoneContato(req.body.telefone);
  const paroquia = normalizarParoquia(req.body.paroquia);
  if (!paroquiaValida(paroquia)) return res.status(400).json({ erro: 'Informe a paróquia' });

  if (telefone !== normalizarCampoTelefoneContato(req.pessoa.telefone)) {
    const erro = await erroTelefone(telefone, req.pessoa.movimento_origem, {
      ignorarUsuarioId: tipo === 'usuario' ? req.pessoa.id : null,
      ignorarPessoaExternaId: tipo === 'externo' ? req.pessoa.id : null
    });
    if (erro) return res.status(400).json({ erro });
  }

  await database.transaction(async () => {
    await database.run(
      `UPDATE ${TABELA_POR_TIPO[tipo]} SET telefone = ?, paroquia = ? WHERE id = ?`,
      [telefone, paroquia, req.pessoa.id]
    );
    await registrarHistorico(req.dirigente.id, 'contato_editado_por_movimento', {
      movimento: req.movimento, alterado_por: req.dirigente.id, tipo_cadastro: tipo, pessoa_id: req.pessoa.id,
      antes: { telefone: req.pessoa.telefone, paroquia: req.pessoa.paroquia }, depois: { telefone, paroquia }
    }, { obrigatorio: true });
  });
  res.json({ telefone, paroquia });
}));

// O responsável só interessa ao EAC e só às pessoas que vieram dele.
function exigirPessoaDoEac(req, res, next) {
  if (req.movimento === 'EAC' && normalizarMovimentoOrigem(req.pessoa.movimento_origem) === 'EAC') return next();
  res.status(404).json({ erro: 'Pessoa não encontrada' });
}

router.get('/pessoas/:tipo/:id/responsavel', carregarPessoa, exigirPessoaDoEac, rota(async (req, res) => {
  const responsavel = await database.get(
    `SELECT nome, telefone, autorizado_em FROM responsaveis WHERE ${COLUNA_POR_TIPO[req.params.tipo]} = ?`,
    [req.pessoa.id]
  );
  res.json(responsavel || { nome: '', telefone: '', autorizado_em: null });
}));

router.put('/pessoas/:tipo/:id/responsavel', carregarPessoa, exigirPessoaDoEac, rota(async (req, res) => {
  const { erro, responsavel } = validarResponsavel(req.body);
  if (erro) return res.status(400).json({ erro });
  await database.transaction(async () => {
    await salvarResponsavel(database, req.params.tipo, req.pessoa.id, responsavel, req.dirigente.id);
    await registrarHistorico(req.dirigente.id, 'responsavel_registrado', {
      movimento: req.movimento, alterado_por: req.dirigente.id,
      tipo_cadastro: req.params.tipo, pessoa_id: req.pessoa.id, ...responsavel
    }, { obrigatorio: true });
  });
  res.json(responsavel);
}));

router.put('/pessoas/:tipo/:id/participacao', carregarPessoa, rota(async (req, res) => {
  const { status } = req.body;
  if (!STATUS_VALIDOS.includes(status)) return res.status(400).json({ erro: 'Status inválido' });

  let equipe = String(req.body.equipe || '').trim();
  if (['negou', 'desistiu'].includes(status)) equipe = '';
  const { equipes } = await obterConfiguracoesMovimento(req.movimento);
  if (equipe && !equipes.includes(equipe)) return res.status(400).json({ erro: 'Equipe inválida' });

  const coluna = COLUNA_POR_TIPO[req.params.tipo];
  await database.run(
    `INSERT INTO movimento_participacoes (${coluna}, movimento, perfil, status, equipe)
     VALUES (?, ?, 'equipista', ?, ?)
     ON CONFLICT (movimento, ${coluna}) DO UPDATE SET status = excluded.status, equipe = excluded.equipe`,
    [req.pessoa.id, req.movimento, status, equipe]
  );
  await registrarHistorico(req.dirigente.id, 'participacao_alterada_por_movimento', {
    movimento: req.movimento, alterado_por: req.dirigente.id,
    tipo_cadastro: req.params.tipo, pessoa_id: req.pessoa.id, status, equipe
  });
  res.json({ status, equipe });
}));

// Dado de saúde: só de quem está confirmado neste movimento, com registro de quem consultou.
router.get('/pessoas/:tipo/:id/restricoes', carregarPessoa, rota(async (req, res) => {
  if (req.pessoa.status !== 'confirmado') {
    return res.status(403).json({ erro: 'Restrições disponíveis apenas para confirmados neste movimento' });
  }
  await registrarHistorico(req.dirigente.id, 'restricoes_consultadas_por_movimento', {
    movimento: req.movimento, tipo_cadastro: req.params.tipo, pessoa_id: req.pessoa.id
  }, { obrigatorio: true });
  const { restricao_medica, restricao_alimentar, restricao_medicacao } = req.pessoa;
  res.json({ restricao_medica, restricao_alimentar, restricao_medicacao });
}));

router.put('/configuracoes', rota(async (req, res) => {
  const nome = String(req.body.nome_encontro || '').trim();
  const valorTaxa = lerValor(req.body.valor_taxa);
  const valorBlusa = lerValor(req.body.valor_blusa);
  const equipes = Array.isArray(req.body.equipes)
    ? [...new Set(req.body.equipes.map(item => String(item).trim()).filter(Boolean))]
    : [];
  if (!nome || nome.length > 100) return res.status(400).json({ erro: 'Informe o nome do encontro' });
  if (valorTaxa === null || valorBlusa === null) return res.status(400).json({ erro: 'Informe valores válidos' });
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

  const valores = { nome_encontro: nome, valor_taxa: valorTaxa, valor_blusa: valorBlusa, equipes: JSON.stringify(equipes) };
  await database.transaction(async () => {
    for (const [chave, valor] of Object.entries(valores)) {
      await salvarConfiguracao(database, `${req.movimento}:${chave}`, valor);
    }
  });
  await registrarHistorico(req.dirigente.id, 'configuracoes_movimento_atualizadas', { movimento: req.movimento, ...valores });
  res.json(await obterConfiguracoesMovimento(req.movimento));
}));

module.exports = router;
