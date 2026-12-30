const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const database = require('../config/database');
const { transferirFinanceiroExterno } = require('../utils/financeiroExternos');
const { normalizarMovimentoOrigem, movimentoOrigemValido, movimentoOrigemCasal } = require('../utils/movimentoOrigem');
const { apenasNumeros, cpfValido } = require('../utils/cpf');
const { normalizarAnoEncontro, anoEncontroValido } = require('../utils/anoEncontro');
const { registrarHistorico } = require('../utils/historico');
const { validarTelefoneUnico, normalizarCampoTelefoneContato } = require('../utils/telefone');
const { normalizarParoquia, paroquiaValida } = require('../utils/paroquia');
const { processarFotoPerfil } = require('../utils/foto');
const { obterConfiguracao, listarMovimentosEncerrados } = require('../utils/configuracoes');
const { transferirVinculosParaUsuario } = require('../utils/acessoMovimentos');
const { menorDeIdade, validarResponsavel, salvarResponsavel } = require('../utils/responsavel');
const { verificarToken } = require('../middleware/auth');
const { registrarLogin } = require('../utils/registroLogin');

const router = express.Router();

router.get('/configuracoes-publicas', async (req, res) => {
  try {
    res.json({
      parar_novos_cadastros: (await obterConfiguracao(database, 'parar_novos_cadastros', 'false')) === 'true',
      movimentos_encerrados: await listarMovimentosEncerrados(database)
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao carregar configurações públicas' });
  }
});

// Registro de novo usuario (Equipista)
router.post('/registro', async (req, res) => {
  try {
    const novosCadastrosBloqueados = (await obterConfiguracao(database, 'parar_novos_cadastros', 'false')) === 'true';
    if (novosCadastrosBloqueados) {
      return res.status(403).json({ erro: 'Novos cadastros estão temporariamente encerrados' });
    }
    const origem = normalizarMovimentoOrigem(req.body.movimento_origem);
    if ((await listarMovimentosEncerrados(database)).includes(origem)) {
      return res.status(403).json({ erro: `Novos cadastros do ${origem} estão encerrados no momento` });
    }

    const {
      cpf,
      data_nascimento,
      nome_completo,
      nome_cracha,
      telefone,
      paroquia,
      movimento_origem,
      ano_encontro,
      foto_perfil,
      restricao_medica,
      restricao_alimentar,
      restricao_medicacao,
      toca_instrumento,
      instrumentos,
      canta,
      equipes_servidas,
      responsavel
    } = req.body;
    const cpfNumeros = apenasNumeros(cpf);
    const dataNascimento = apenasNumeros(data_nascimento);

    if (!cpfNumeros || !dataNascimento || !nome_completo || !nome_cracha || !telefone || !paroquia || !movimento_origem || !ano_encontro || !foto_perfil || !restricao_medica || !restricao_alimentar || !restricao_medicacao || !toca_instrumento || !canta) {
      return res.status(400).json({ erro: 'Todos os campos são obrigatórios' });
    }

    if (!['sim', 'nao'].includes(toca_instrumento) || !['sim', 'nao'].includes(canta)) {
      return res.status(400).json({ erro: 'Informe sim ou não para instrumento e canto' });
    }

    if (!cpfValido(cpfNumeros)) {
      return res.status(400).json({ erro: 'CPF inválido' });
    }

    if (dataNascimento.length !== 8) {
      return res.status(400).json({ erro: 'Data de nascimento deve conter 8 números' });
    }

    if (!movimentoOrigemValido(movimento_origem)) {
      return res.status(400).json({ erro: 'Movimento de origem inválido' });
    }

    if (!anoEncontroValido(ano_encontro)) {
      return res.status(400).json({ erro: 'Ano do encontro inválido' });
    }

    const movimentoOrigem = normalizarMovimentoOrigem(movimento_origem);
    const anoEncontro = normalizarAnoEncontro(ano_encontro);
    const telefoneNormalizado = normalizarCampoTelefoneContato(telefone);
    const paroquiaNormalizada = normalizarParoquia(paroquia);
    const nomeCompleto = String(nome_completo).trim().toUpperCase();
    const nomeCracha = String(nome_cracha).trim().toUpperCase();
    const instrumentosNormalizados = toca_instrumento === 'sim'
      ? String(instrumentos || '').trim().toUpperCase()
      : '';
    const equipesServidas = Array.isArray(equipes_servidas)
      ? equipes_servidas.map(item => String(item || '').trim().toUpperCase()).filter(Boolean)
      : [];

    if (toca_instrumento === 'sim' && !instrumentosNormalizados) {
      return res.status(400).json({ erro: 'Informe quais instrumentos você toca' });
    }

    if (!paroquiaValida(paroquiaNormalizada)) {
      return res.status(400).json({ erro: 'Paróquia inválida' });
    }

    if (movimentoOrigemCasal(movimentoOrigem) && (!nomeCompleto.includes(' E ') || nomeCracha !== nomeCompleto)) {
      return res.status(400).json({ erro: 'Para ECC ou Jovens EJC casados, informe marido e esposa. O cracha deve ficar MARIDO E ESPOSA' });
    }

    let dadosResponsavel = null;
    if (movimentoOrigem === 'EAC' && menorDeIdade(dataNascimento)) {
      const validacao = validarResponsavel(responsavel);
      if (validacao.erro) return res.status(400).json({ erro: validacao.erro });
      dadosResponsavel = validacao.responsavel;
    }

    const externosMesmoMovimento = await database.all(`
      SELECT id, nome_completo, perfil, status, equipe, evento_id, lista_espera,
             pessoa_impedida_servir, pessoa_impedida_motivos, telefone
      FROM pessoas_externas
      WHERE movimento_origem = ?
      ORDER BY id ASC
    `, [movimentoOrigem]);
    const candidatosExternos = externosMesmoMovimento.filter(item => (
      normalizarCampoTelefoneContato(item.telefone) === telefoneNormalizado
    ));
    const pessoaExterna = candidatosExternos.find(item => String(item.nome_completo || '').trim().toUpperCase() === nomeCompleto)
      || (candidatosExternos.length === 1 && movimentoOrigem !== 'EAC' ? candidatosExternos[0] : null);

    const telefoneUnico = await validarTelefoneUnico(database, telefoneNormalizado, movimentoOrigem, {
      ignorarPessoaExternaId: pessoaExterna?.id || null
    });
    if (!telefoneUnico.valido) {
      return res.status(400).json({ erro: telefoneUnico.erro });
    }

    const fotoValidada = await processarFotoPerfil(foto_perfil, { obrigatoria: true, prefixo: 'usuarios' });
    if (fotoValidada.erro) {
      return res.status(400).json({ erro: fotoValidada.erro });
    }
    const fotoPerfil = fotoValidada.fotoPerfil;

    const usuarioExistente = await database.get('SELECT id FROM usuarios WHERE cpf = ?', [cpfNumeros]);
    if (usuarioExistente) {
      return res.status(400).json({ erro: 'CPF já cadastrado' });
    }

    const emailInterno = `${cpfNumeros}@cpf.ecri.local`;
    const senhaHash = await bcrypt.hash(dataNascimento, 10);

    const resultado = await database.run(
      `INSERT INTO usuarios (
        email, senha, nome_completo, nome_cracha, telefone, paroquia, movimento_origem, ano_encontro,
        foto_perfil, restricao_medica, restricao_alimentar, restricao_medicacao, perfil, cpf, data_nascimento, toca_instrumento,
        instrumentos, canta, equipes_servidas, equipe, status, evento_id, lista_espera,
        pessoa_impedida_servir, pessoa_impedida_motivos
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        emailInterno,
        senhaHash,
        nomeCompleto,
        nomeCracha,
        telefoneNormalizado,
        paroquiaNormalizada,
        movimentoOrigem,
        anoEncontro,
        fotoPerfil,
        restricao_medica || '',
        restricao_alimentar || '',
        restricao_medicacao || '',
        pessoaExterna?.perfil === 'coordenador' ? 'coordenador' : 'equipista',
        cpfNumeros,
        dataNascimento,
        toca_instrumento,
        instrumentosNormalizados,
        canta,
        JSON.stringify(equipesServidas),
        pessoaExterna?.equipe || 'SEM EQUIPE',
        pessoaExterna?.status || 'pendente',
        pessoaExterna?.evento_id || null,
        Number(pessoaExterna?.lista_espera || 0),
        Number(pessoaExterna?.pessoa_impedida_servir || 0),
        pessoaExterna?.pessoa_impedida_motivos || null
      ]
    );
    if (pessoaExterna) {
      await transferirVinculosParaUsuario(database, pessoaExterna.id, resultado.lastID);
      await transferirFinanceiroExterno(database, pessoaExterna.id, resultado.lastID);
      await database.run('DELETE FROM pessoas_externas WHERE id = ?', [pessoaExterna.id]);
    }
    if (dadosResponsavel) {
      await salvarResponsavel(database, 'usuario', resultado.lastID, dadosResponsavel, resultado.lastID);
    }
    await registrarHistorico(resultado.lastID, 'usuario_registrado', {
      nome_completo: nomeCompleto,
      movimento_origem: movimentoOrigem,
      pessoa_externa_vinculada_id: pessoaExterna?.id || null,
      perfil_preservado: pessoaExterna?.perfil || null,
      equipe_preservada: pessoaExterna?.equipe || null,
      status_preservado: pessoaExterna?.status || null
    });

    res.status(201).json({
      mensagem: 'Usuário cadastrado com sucesso',
      usuario_id: resultado.lastID
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao registrar usuário' });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { cpf, data_nascimento } = req.body;
    const cpfNumeros = apenasNumeros(cpf);
    const senhaInformada = apenasNumeros(data_nascimento);

    if (!cpfNumeros || !senhaInformada) {
      return res.status(400).json({ erro: 'CPF e data de nascimento sao obrigatorios' });
    }

    if (cpfNumeros !== '11111111111' && !cpfValido(cpfNumeros)) {
      return res.status(400).json({ erro: 'CPF inválido' });
    }

    const usuario = await database.get(
      `SELECT id, email, nome_completo, perfil, equipe, senha
       FROM usuarios
       WHERE cpf = ?`,
      [cpfNumeros]
    );

    if (!usuario) {
      return res.status(401).json({ erro: 'CPF ou data de nascimento incorretos' });
    }

    const senhaValida = await bcrypt.compare(senhaInformada, usuario.senha);
    if (!senhaValida) {
      return res.status(401).json({ erro: 'CPF ou data de nascimento incorretos' });
    }

    const token = jwt.sign(
      { id: usuario.id, email: usuario.email, perfil: usuario.perfil },
      process.env.JWT_SECRET,
      { expiresIn: '3650d' }
    );

    await registrarLogin(usuario.id, 'ECRI');
    res.json({
      mensagem: 'Login realizado com sucesso',
      token,
      usuario: {
        id: usuario.id,
        email: usuario.email,
        nome_completo: usuario.nome_completo,
        perfil: usuario.perfil,
        equipe: usuario.equipe || ''
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao fazer login' });
  }
});

router.post('/renovar', verificarToken, async (req, res) => {
  try {
    const usuario = await database.get(
      'SELECT id, email, nome_completo, perfil, equipe FROM usuarios WHERE id = ?',
      [req.usuario.id]
    );

    if (!usuario) {
      return res.status(404).json({ erro: 'Usuario nao encontrado' });
    }

    const token = jwt.sign(
      { id: usuario.id, email: usuario.email, perfil: usuario.perfil },
      process.env.JWT_SECRET,
      { expiresIn: '3650d' }
    );

    res.json({
      token,
      usuario: {
        id: usuario.id,
        email: usuario.email,
        nome_completo: usuario.nome_completo,
        perfil: usuario.perfil,
        equipe: usuario.equipe || ''
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ erro: 'Erro ao renovar login' });
  }
});

module.exports = router;
