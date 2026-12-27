const API_URL = window.location.protocol === 'file:' ? 'http://localhost:5000/api' : window.location.origin + '/api';
const TAMANHO_MAXIMO_FOTO_MB = 3;
const TAMANHO_MAXIMO_FOTO_BYTES = TAMANHO_MAXIMO_FOTO_MB * 1024 * 1024;
const ABA_INICIAL_DIRIGENTE_KEY = 'dirigentesAbaInicial';
const ABA_ATUAL_DIRIGENTE_KEY = 'dirigentesAbaAtual';
const ABAS_DIRIGENTE = ['relatorio', 'meuPerfil', 'usuarios', 'eventos', 'carografo', 'situacao', 'reunioes', 'acompanhamentoFaltas', 'almoxarifado', 'enviarNotificacao', 'configuracoes'];
const INTERVALO_ATUALIZACAO_CAROGRAFO_MS = 60000;
const INTERVALO_ATUALIZACAO_ABAS_DIRIGENTE_MS = 60000;
const ABAS_DIRIGENTE_TEMPO_REAL = ['relatorio', 'situacao', 'acompanhamentoFaltas'];
let usuariosCache = [];
let pessoasExternasCache = [];
let paginaUsuarios = 1;
let paginaPessoasExternas = 1;
let totalPaginasUsuarios = 1;
let totalPaginasPessoasExternas = 1;
let buscaUsuariosTimer = null;
const abasDirigenteCarregadas = new Set();
const consultasCompletasDirigente = new Map();
let eventosCache = [];
let situacaoEquipesCache = [];
let almoxarifadoItensCache = [];
let almoxarifadoProtocolosCache = [];
let almoxarifadoItensProtocolo = [];
let almoxarifadoItensEdicaoProtocolo = [];
let perfilDirigenteId = null;
let intervaloAtualizacaoCarografo = null;
let atualizacaoCarografoEmAndamento = false;
let intervaloAtualizacaoAbaDirigente = null;
let atualizacaoAbaDirigenteEmAndamento = false;
const EQUIPES_FIXAS = [
    'SEM EQUIPE',
    'Animadores',
    'Anjos da Alegria',
    'Anjos da Guarda',
    'Arco Iris',
    'Bandinha',
    'Boa Acao',
    'Coordenacao Geral',
    'ECRI SHOP',
    'Escrita',
    'Missa e Oracao',
    'Papa Lanche',
    'Pombo Correio',
    'Ranguinho',
    'Som e Iluminacao',
    'Teatrinho',
    'Vassourinha'
];

if (!getToken()) {
    window.location.href = 'index.html';
}

document.addEventListener('DOMContentLoaded', () => {
    perfilDirigenteId = obterUsuárioLogadoId();
    renderizarCamposExperiencia('camposExperienciaDirigente', 'dirigente');
    renderizarCamposExperiencia('camposExperienciaEditarUsuário', 'editarUsuário');
    configurarCampoParoquia('paroquiaDirigente', 'campoOutraParoquiaDirigente');
    configurarCampoParoquia('editarParoquia', 'campoOutraParoquiaEditar');
    configurarRestricaoSimNao('temRestricaoMedicaDirigente', 'campoRestricaoMedicaDirigente', 'restricaoMedicaDirigente');
    configurarRestricaoSimNao('temRestricaoAlimentarDirigente', 'campoRestricaoAlimentarDirigente', 'restricaoAlimentarDirigente');
    configurarRestricaoSimNao('temRestricaoMedicacaoDirigente', 'campoRestricaoMedicacaoDirigente', 'restricaoMedicacaoDirigente');
    configurarConfiguraçõesDirigente();
    configurarFormularioConfiguracoesEncontroDirigente();
    configurarFormularioEnviarNotificacaoDirigente();
    configurarExclusaoUsuarioNoModalEditar();
    document.getElementById('anoEncontroDirigente')?.addEventListener('input', limitarCampoNumerico);
    document.getElementById('editarAnoEncontro')?.addEventListener('input', limitarCampoNumerico);
    configurarFiltrosUsuarios();
    configurarFiltrosCarografo();
    configurarAlmoxarifado();
    configurarPersistenciaAbas(ABA_ATUAL_DIRIGENTE_KEY);
    configurarCarregamentoAbasDirigente();
    aplicarAbaInicialDirigente();
    const abaAtiva = document.querySelector('.tab-pane.active')?.id || obterAbaInicialDirigente();
    carregarDadosAbaDirigente(abaAtiva);
    carregarDadosAbaDirigente('meuPerfil');
    // Os dados são atualizados somente ao carregar a página ou após ações explícitas.
    // O carografo carrega muitas pessoas e fotos; atualizacao manual evita consumo alto no banco.
});

function configurarCarregamentoAbasDirigente() {
    document.querySelectorAll('[data-bs-toggle="tab"]').forEach(link => {
        link.addEventListener('shown.bs.tab', event => {
            const idAba = String(event.target.getAttribute('href') || '').replace('#', '');
            carregarDadosAbaDirigente(idAba);
        });
    });
}

async function carregarDadosAbaDirigente(idAba, forcar = false) {
    if (!ABAS_DIRIGENTE.includes(idAba) || (!forcar && abasDirigenteCarregadas.has(idAba))) return;
    abasDirigenteCarregadas.add(idAba);
    try {
        if (idAba === 'relatorio') await carregarRelatorio();
        if (idAba === 'meuPerfil') await Promise.all([carregarPerfilDirigente(), carregarConfiguracoesEncontroDirigente()]);
        if (idAba === 'usuarios') await Promise.all([carregarOpcoesEquipe(), carregarUsuários(1), carregarPessoasExternas(1)]);
        if (idAba === 'eventos') {
            usuariosCache = await carregarOpcoesUsuariosDirigente();
            await carregarEventos();
        }
        if (idAba === 'carografo') await carregarCadastrosCompletosCarografo();
        if (idAba === 'situacao') await carregarSituacao();
        if (idAba === 'reunioes') await carregarReunioes();
        if (idAba === 'acompanhamentoFaltas') await carregarAcompanhamentoFaltas();
        if (idAba === 'almoxarifado') {
            usuariosCache = await carregarOpcoesUsuariosDirigente();
            renderizarOpcoesSolicitantesAlmoxarifado();
            await carregarAlmoxarifado();
        }
        if (idAba === 'enviarNotificacao') await carregarOpcoesEquipe();
        if (idAba === 'configuracoes') await carregarConfiguracoesEncontroDirigente();
    } catch (err) {
        abasDirigenteCarregadas.delete(idAba);
        console.error(err);
    }
}

async function carregarOpcoesUsuariosDirigente() {
    const response = await fetch(`${API_URL}/dirigentes/usuarios-opcoes`, { headers: getHeaders() });
    if (!response.ok) throw new Error('Erro ao carregar opcoes de usuarios');
    const usuarios = await response.json();
    return (Array.isArray(usuarios) ? usuarios : []).sort(ordenarUsuarioPorNome);
}

function configurarConfiguraçõesDirigente() {
    const selectAbaInicial = document.getElementById('abaInicialDirigente');
    const formConfigurações = document.getElementById('formConfiguraçõesDirigente');

    if (selectAbaInicial) {
        selectAbaInicial.value = obterAbaInicialDirigente();
    }

    formConfigurações?.addEventListener('submit', (e) => {
        e.preventDefault();
        const abaInicial = selectAbaInicial?.value || 'relatorio';
        if (!ABAS_DIRIGENTE.includes(abaInicial)) return;

        localStorage.setItem(ABA_INICIAL_DIRIGENTE_KEY, abaInicial);
        abrirAbaDirigente(abaInicial);
        mostrarAlerta('alertaDirigentes', 'Configurações salvas com sucesso!', 'success');
    });
}

function configurarExclusaoUsuarioNoModalEditar() {
    document.getElementById('btnExcluirUsuarioEditar')?.addEventListener('click', excluirUsuarioAbertoNoModalEditar);
}

async function excluirUsuarioAbertoNoModalEditar() {
    const usuarioId = document.getElementById('editarUsu\u00e1rioId')?.value;
    const nomeUsuario = document.getElementById('editarNomeCompleto')?.value || 'este usu\u00e1rio';
    if (!usuarioId) return;

    const confirmado = confirm(`Tem certeza que deseja excluir ${nomeUsuario}? Essa a\u00e7\u00e3o n\u00e3o pode ser desfeita.`);
    if (!confirmado) return;

    const botao = document.getElementById('btnExcluirUsuarioEditar');
    if (botao) {
        botao.disabled = true;
        botao.textContent = 'Excluindo...';
    }

    try {
        const response = await fetch(`${API_URL}/dirigentes/usuarios/${usuarioId}`, {
            method: 'DELETE',
            headers: getHeaders()
        });

        if (!response.ok) {
            const erro = await response.json().catch(() => ({}));
            mostrarAlerta('alertaDirigentes', erro.erro || 'Erro ao excluir usu\u00e1rio', 'danger');
            return;
        }

        bootstrap.Modal.getInstance(document.getElementById('modalEditarUsu\u00e1rio'))?.hide();
        usuariosCache = usuariosCache.filter(usuario => Number(usuario.id) !== Number(usuarioId));
        renderizarTabelaUsuarios();
        aplicarFiltrosCarografo();
        mostrarAlerta('alertaDirigentes', 'Usu\u00e1rio exclu\u00eddo com sucesso!', 'success');
        carregarEventos();
        carregarRelatorio();
        carregarSituacao();
        carregarReunioes();
        carregarAcompanhamentoFaltas();
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao excluir usu\u00e1rio', 'danger');
        console.error(err);
    } finally {
        if (botao) {
            botao.disabled = false;
            botao.textContent = 'Excluir usu\u00e1rio';
        }
    }
}

function configurarFormularioEnviarNotificacaoDirigente() {
    document.getElementById('formEnviarNotificacaoDirigente')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await enviarNotificacaoDirigente();
    });
}

async function enviarNotificacaoDirigente() {
    const tituloInput = document.getElementById('tituloNotificacaoDirigente');
    const mensagemInput = document.getElementById('mensagemNotificacaoDirigente');
    const botao = document.getElementById('btnEnviarNotificacaoDirigente');
    const titulo = tituloInput?.value.trim() || '';
    const mensagem = mensagemInput?.value.trim() || '';

    if (titulo.length < 3) {
        mostrarAlerta('alertaDirigentes', 'Informe um t\u00edtulo para a notifica\u00e7\u00e3o', 'warning');
        tituloInput?.focus();
        return;
    }

    if (mensagem.length < 3) {
        mostrarAlerta('alertaDirigentes', 'Informe a mensagem da notifica\u00e7\u00e3o', 'warning');
        mensagemInput?.focus();
        return;
    }

    if (botao) {
        botao.disabled = true;
        botao.textContent = 'Enviando...';
    }

    try {
        const response = await fetch(`${API_URL}/dirigentes/notificacoes/equipes`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ titulo, mensagem })
        });
        const data = await response.json();

        if (!response.ok) {
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao enviar notifica\u00e7\u00e3o', 'danger');
            return;
        }

        document.getElementById('formEnviarNotificacaoDirigente')?.reset();
        mostrarAlerta('alertaDirigentes', `Notifica\u00e7\u00e3o enviada para ${data.total_destinatarios || 0} usu\u00e1rio(s) com equipe.`, 'success');
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao enviar notifica\u00e7\u00e3o', 'danger');
        console.error(err);
    } finally {
        if (botao) {
            botao.disabled = false;
            botao.textContent = 'Enviar notifica\u00e7\u00e3o';
        }
    }
}

function obterAbaInicialDirigente() {
    const abaInicial = localStorage.getItem(ABA_INICIAL_DIRIGENTE_KEY);
    return ABAS_DIRIGENTE.includes(abaInicial) ? abaInicial : 'relatorio';
}

function aplicarAbaInicialDirigente() {
    abrirAbaPersistida(ABA_ATUAL_DIRIGENTE_KEY, obterAbaInicialDirigente());
}

function abrirAbaDirigente(idAba) {
    const linkAba = document.querySelector(`[data-bs-toggle="tab"][href="#${idAba}"]`);
    if (!linkAba) return;

    if (window.bootstrap?.Tab) {
        bootstrap.Tab.getOrCreateInstance(linkAba).show();
        return;
    }

    linkAba.click();
}

// Carregar perfil do dirigente
async function carregarPerfilDirigente() {
    try {
        const response = await fetch(`${API_URL}/dirigentes/meu-perfil`, {
            headers: getHeaders()
        });
        
        const usuario = await response.json();
        perfilDirigenteId = usuario.id || perfilDirigenteId;
        const paroquiaPerfil = usuario.paroquia || obterParoquiaPerfilDirigenteLocal(usuario.id);
        configurarIconeAreaExclusiva(usuario);
        
        document.getElementById('emailDirigente').value = usuario.email;
        document.getElementById('nomeCompletoDirigente').value = usuario.nome_completo;
        document.getElementById('nomeCrachaDirigente').value = usuario.nome_cracha || '';
        document.getElementById('telefoneDirigente').value = usuario.telefone;
        preencherParoquia('paroquiaDirigente', 'outraParoquiaDirigente', 'campoOutraParoquiaDirigente', paroquiaPerfil);
        if (usuario.paroquia) {
            salvarParoquiaPerfilDirigenteLocal(usuario.paroquia, usuario.id);
        }
        marcarMovimentoOrigem('movimentoDirigente', usuario.movimento_origem);
        document.getElementById('anoEncontroDirigente').value = usuario.ano_encontro || '';
        preencherRestricaoSimNao('temRestricaoMedicaDirigente', 'campoRestricaoMedicaDirigente', 'restricaoMedicaDirigente', usuario.restricao_medica || '');
        preencherRestricaoSimNao('temRestricaoAlimentarDirigente', 'campoRestricaoAlimentarDirigente', 'restricaoAlimentarDirigente', usuario.restricao_alimentar || '');
        preencherRestricaoSimNao('temRestricaoMedicacaoDirigente', 'campoRestricaoMedicacaoDirigente', 'restricaoMedicacaoDirigente', usuario.restricao_medicacao || '');
        carregarExperienciaPerfil('dirigente', usuario);
        
        if (usuario.foto_perfil) {
            document.getElementById('fotoPreviewDirigente').src = usuario.foto_perfil;
            document.getElementById('fotoPreviewDirigente').style.display = 'block';
        }
    } catch (err) {
        console.error(err);
    }
}

function configurarIconeAreaExclusiva(usuario) {
    const botao = document.getElementById('btnAreaExclusivaDirigente');
    if (!botao) return;

    const nome = normalizarTextoAcessoExclusivo(usuario?.nome_completo || usuario?.nome_cracha || '');
    const email = String(usuario?.email || '').trim().toLowerCase();
    const podeAcessar = nome.includes('ORESTES PEREIRA') || email === 'admin@teste.com';

    botao.style.display = podeAcessar ? 'inline-flex' : 'none';
}

function normalizarTextoAcessoExclusivo(valor) {
    return String(valor || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toUpperCase();
}

function configurarFormularioConfiguracoesEncontroDirigente() {
    document.getElementById('formConfiguracoesEncontroDirigente')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await salvarConfiguracoesEncontroDirigente();
    });
}

async function carregarConfiguracoesEncontroDirigente() {
    try {
        const response = await fetch(`${API_URL}/dirigentes/configuracoes-encontro`, {
            headers: getHeaders()
        });
        const configuracoes = await response.json();

        if (!response.ok) {
            mostrarAlerta('alertaDirigentes', configuracoes.erro || 'Erro ao carregar configurações do encontro', 'danger');
            return;
        }

        const entregaPastas = document.getElementById('reuniaoEntregaPastasDirigente');
        const revelacaoEquipes = document.getElementById('reuniaoRevelacaoEquipesDirigente');
        const pararPedidosBlusa = document.getElementById('pararPedidosBlusaDirigente');
        const pararNovosCadastros = document.getElementById('pararNovosCadastrosDirigente');
        const pararPagamentosMercadoPago = document.getElementById('pararPagamentosMercadoPagoDirigente');
        const valorCamisa = document.getElementById('valorCamisaDirigente');
        const valorTaxaCrianca = document.getElementById('valorTaxaCriancaDirigente');
        const valorTaxaJovem = document.getElementById('valorTaxaJovemDirigente');
        const valorTaxaCasal = document.getElementById('valorTaxaCasalDirigente');

        if (entregaPastas) entregaPastas.checked = Boolean(configuracoes.reuniao_entrega_pastas);
        if (revelacaoEquipes) revelacaoEquipes.checked = Boolean(configuracoes.reuniao_revelacao_equipes);
        if (pararPedidosBlusa) pararPedidosBlusa.checked = Boolean(configuracoes.parar_pedidos_blusa);
        if (pararNovosCadastros) pararNovosCadastros.checked = Boolean(configuracoes.parar_novos_cadastros);
        if (pararPagamentosMercadoPago) pararPagamentosMercadoPago.checked = Boolean(configuracoes.parar_pagamentos_mercado_pago);
        if (valorCamisa) valorCamisa.value = configuracoes.valor_camisa;
        if (valorTaxaCrianca) valorTaxaCrianca.value = configuracoes.valor_taxa_crianca;
        if (valorTaxaJovem) valorTaxaJovem.value = configuracoes.valor_taxa_jovem;
        if (valorTaxaCasal) valorTaxaCasal.value = configuracoes.valor_taxa_casal;
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao carregar configurações do encontro', 'danger');
        console.error(err);
    }
}

async function salvarConfiguracoesEncontroDirigente() {
    const body = {
        reuniao_entrega_pastas: document.getElementById('reuniaoEntregaPastasDirigente')?.checked || false,
        reuniao_revelacao_equipes: document.getElementById('reuniaoRevelacaoEquipesDirigente')?.checked || false,
        parar_pedidos_blusa: document.getElementById('pararPedidosBlusaDirigente')?.checked || false,
        parar_novos_cadastros: document.getElementById('pararNovosCadastrosDirigente')?.checked || false,
        parar_pagamentos_mercado_pago: document.getElementById('pararPagamentosMercadoPagoDirigente')?.checked || false,
        valor_camisa: document.getElementById('valorCamisaDirigente')?.value,
        valor_taxa_crianca: document.getElementById('valorTaxaCriancaDirigente')?.value,
        valor_taxa_jovem: document.getElementById('valorTaxaJovemDirigente')?.value,
        valor_taxa_casal: document.getElementById('valorTaxaCasalDirigente')?.value
    };

    try {
        const response = await fetch(`${API_URL}/dirigentes/configuracoes-encontro`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify(body)
        });
        const data = await response.json();

        if (response.ok) {
            mostrarAlerta('alertaDirigentes', 'Configurações do encontro salvas com sucesso!', 'success');
            await carregarConfiguracoesEncontroDirigente();
        } else {
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao salvar configurações do encontro', 'danger');
            await carregarConfiguracoesEncontroDirigente();
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao salvar configurações do encontro', 'danger');
        await carregarConfiguracoesEncontroDirigente();
        console.error(err);
    }
}

// Atualizar perfil do dirigente
document.getElementById('formPerfilDirigente')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const nomeCracha = document.getElementById('nomeCrachaDirigente').value;
    const paroquia = obterParoquia('paroquiaDirigente', 'outraParoquiaDirigente');
    const movimento = obterMovimentoOrigem('movimentoDirigente');
    const anoEncontro = somenteNumeros(document.getElementById('anoEncontroDirigente').value);
    const restricaoMedica = obterRestricaoSimNao('temRestricaoMedicaDirigente', 'restricaoMedicaDirigente', 'restrição médica');
    const restricaoAlimentar = obterRestricaoSimNao('temRestricaoAlimentarDirigente', 'restricaoAlimentarDirigente', 'restrição alimentar');
    const restricaoMedicacao = obterRestricaoSimNao('temRestricaoMedicacaoDirigente', 'restricaoMedicacaoDirigente', 'restrição à medicação');
    const fotoPerfil = document.getElementById('fotoPerfilDirigente').files[0];
    
    let fotoBase64 = null;

    if (!anoEncontroValido(anoEncontro)) {
        mostrarAlerta('alertaDirigentes', 'Informe um ano do encontro válido', 'warning');
        return;
    }

    if (!paroquiaValida(paroquia)) {
        mostrarAlerta('alertaDirigentes', 'Informe a paróquia à qual você pertence', 'warning');
        return;
    }
    
    if (restricaoMedica.erro || restricaoAlimentar.erro || restricaoMedicacao.erro) {
        mostrarAlerta('alertaDirigentes', restricaoMedica.erro || restricaoAlimentar.erro || restricaoMedicacao.erro, 'warning');
        return;
    }

    if (fotoPerfil) {
        if (!fotoDentroDoLimite(fotoPerfil)) {
            mostrarAlerta('alertaDirigentes', `A foto deve ser JPG, JPEG, PNG, HEIF ou WEBP e ter no máximo ${TAMANHO_MAXIMO_FOTO_MB}MB`, 'warning');
            return;
        }

        try {
            fotoBase64 = await converterParaBase64(fotoPerfil);
        } catch (err) {
            mostrarAlerta('alertaDirigentes', err.message || 'Erro ao otimizar a foto', 'warning');
            return;
        }
        document.getElementById('fotoPreviewDirigente').src = fotoBase64;
        document.getElementById('fotoPreviewDirigente').style.display = 'block';
    }
    
    try {
        const response = await fetch(`${API_URL}/dirigentes/meu-perfil`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({
                nome_cracha: nomeCracha,
                paroquia,
                movimento_origem: movimento,
                ano_encontro: anoEncontro,
                restricao_medica: restricaoMedica.valor,
                restricao_alimentar: restricaoAlimentar.valor,
                restricao_medicacao: restricaoMedicacao.valor,
                foto_perfil: fotoBase64,
                ...obterExperienciaPerfil('dirigente')
            })
        });
        
        if (response.ok) {
            const data = await response.json();
            const paroquiaSalva = data.paroquia || paroquia;
            salvarParoquiaPerfilDirigenteLocal(paroquiaSalva);
            preencherParoquia('paroquiaDirigente', 'outraParoquiaDirigente', 'campoOutraParoquiaDirigente', paroquiaSalva);
            mostrarAlerta('alertaDirigentes', 'Perfil atualizado com sucesso!', 'success');
            await carregarPerfilDirigente();
            await carregarUsuários();
            carregarRelatorio();
        } else {
            const mensagem = await lerErroResposta(response, 'Erro ao atualizar perfil');
            mostrarAlerta('alertaDirigentes', mensagem, 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao atualizar perfil', 'danger');
        console.error(err);
    }
});

function chaveParóquiaPerfilDirigente(usuarioId = perfilDirigenteId) {
    return `dirigentesParóquiaPerfil:${usuarioId || 'atual'}`;
}

function salvarParoquiaPerfilDirigenteLocal(paroquia, usuarioId = perfilDirigenteId) {
    const valor = paraCaixaAlta(paroquia || '');
    if (valor) {
        localStorage.setItem(chaveParóquiaPerfilDirigente(usuarioId), valor);
    }
}

function obterParoquiaPerfilDirigenteLocal(usuarioId = perfilDirigenteId) {
    return localStorage.getItem(chaveParóquiaPerfilDirigente(usuarioId)) || '';
}

function chaveParóquiaUsuário(usuarioId) {
    return `dirigentesParóquiaUsuário:${usuarioId}`;
}

function salvarParoquiaUsuarioLocal(usuarioId, paroquia) {
    const valor = paraCaixaAlta(paroquia || '');
    if (usuarioId && valor) {
        localStorage.setItem(chaveParóquiaUsuário(usuarioId), valor);
    }
}

function obterParoquiaUsuarioLocal(usuarioId) {
    return usuarioId ? localStorage.getItem(chaveParóquiaUsuário(usuarioId)) || '' : '';
}

function obterUsuárioLogadoId() {
    try {
        const usuario = JSON.parse(localStorage.getItem('usuario') || '{}');
        return usuario.id || usuario.usuario_id || null;
    } catch (err) {
        return null;
    }
}

function aplicarFallbackParóquiaPessoa(pessoa) {
    if (!pessoa || pessoa.paroquia) {
        return pessoa;
    }

    const paroquiaLocal = obterParoquiaUsuarioLocal(pessoa.id)
        || (Number(pessoa.id) === Number(perfilDirigenteId) ? obterParoquiaPerfilDirigenteLocal(pessoa.id) : '');
    return paroquiaLocal ? { ...pessoa, paroquia: paroquiaLocal } : pessoa;
}

function obterParoquiaPessoa(pessoa) {
    if (!pessoa) return '';
    if (pessoa.paroquia) return pessoa.paroquia;
    const paroquiaUsuario = obterParoquiaUsuarioLocal(pessoa.id);
    if (paroquiaUsuario) return paroquiaUsuario;
    if (Number(pessoa.id) === Number(perfilDirigenteId)) {
        return obterParoquiaPerfilDirigenteLocal(pessoa.id);
    }
    return '';
}

// Atualizar restrições (dispara o formulário de perfil)
// Carregar relatório geral
async function carregarRelatorio() {
    try {
        const response = await fetch(`${API_URL}/dirigentes/relatorio/geral`, {
            headers: getHeaders()
        });
        
        const data = await response.json();
        
        document.getElementById('totalUsuários').textContent = data.stats.totalUsuarios || 0;
        document.getElementById('confirmados').textContent = data.stats.confirmados;
        document.getElementById('pendentes').textContent = data.stats.pendentes;
        document.getElementById('coordenadores').textContent = data.stats.coordenadores;
        document.getElementById('totalEscaladosEquipes').textContent = data.stats.totalEscaladosEquipes || 0;
        document.getElementById('totalPonderadoEquipes').textContent = data.stats.totalPonderadoEquipes || 0;
        renderizarResumoEquipes(data.equipesResumo || []);
    } catch (err) {
        console.error(err);
    }
}

// Carregar usuários para gerenciamento
function renderizarResumoEquipes(equipesResumo) {
    const container = document.getElementById('tabelaResumoEquipes');
    if (!container) return;

    if (!equipesResumo.length) {
        container.innerHTML = '<div class="alert alert-info">Nenhuma pessoa escalada em equipes.</div>';
        return;
    }

    const totais = equipesResumo.reduce((acc, item) => {
        const casais = Number(item.ecc || 0) + Number(item.jovensEjcCasados || 0);
        acc.ejc += Number(item.ejc || 0);
        acc.eac += Number(item.eac || 0);
        acc.ec += Number(item.ec || 0);
        acc.casais += casais;
        acc.ecri += Number(item.ecri || 0);
        acc.totalPonderado += Number(item.totalPonderado || 0);
        return acc;
    }, {
        ejc: 0,
        eac: 0,
        ec: 0,
        casais: 0,
        ecri: 0,
        totalPonderado: 0
    });

    const linhas = equipesResumo.map(item => {
        const casais = Number(item.ecc || 0) + Number(item.jovensEjcCasados || 0);
        return `
            <tr>
                <td><strong>${escapeHtml(item.equipe)}</strong></td>
                <td>${Number(item.ecri || 0)}</td>
                <td>${Number(item.ejc || 0)}</td>
                <td>${Number(item.eac || 0)}</td>
                <td>${Number(item.ec || 0)}</td>
                <td>${casais}</td>
                <td><strong>${Number(item.totalPonderado || 0)}</strong></td>
                <td>
                    <button type="button" class="btn btn-sm btn-outline-primary" onclick="abrirModalConfirmacoesEquipeRelatorio('${escapeAttr(item.equipe || '')}')">
                        Visualizar situação da equipe
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    container.innerHTML = `
        <table class="table table-sm table-hover align-middle">
            <thead>
                <tr>
                    <th>Equipe</th>
                    <th>ECRI</th>
                    <th>EJC</th>
                    <th>EAC</th>
                    <th>EC</th>
                    <th>Casais</th>
                    <th>Total ponderado</th>
                    <th>Ação</th>
                </tr>
            </thead>
            <tbody>${linhas}</tbody>
            <tfoot>
                <tr class="table-secondary">
                    <th>Total</th>
                    <th>${totais.ecri}</th>
                    <th>${totais.ejc}</th>
                    <th>${totais.eac}</th>
                    <th>${totais.ec}</th>
                    <th>${totais.casais}</th>
                    <th>${totais.totalPonderado}</th>
                    <th></th>
                </tr>
            </tfoot>
        </table>
    `;
}

async function abrirModalConfirmacoesEquipeRelatorio(equipeNome) {
    if (!equipeNome) return;

    try {
        const response = await fetch(`${API_URL}/coordenador/participantes-equipe`, {
            headers: getHeaders()
        });
        const data = await response.json();

        if (!response.ok) {
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao carregar confirmações da equipe.', 'danger');
            return;
        }

        const participantes = (Array.isArray(data) ? data : [])
            .filter(participante => String(participante.equipe || '') === String(equipeNome))
            .sort(ordenarUsuarioPorNome);

        document.getElementById('tituloModalAcompanhamentoSituacao').textContent = `Confirmações - ${equipeNome}`;
        document.getElementById('resumoModalAcompanhamentoSituacao').innerHTML = renderizarResumoConfirmacoesEquipeDirigente(participantes);
        const conteudo = document.getElementById('conteudoModalAcompanhamentoSituacao');
        conteudo.innerHTML = renderizarTabelaConfirmacoesEquipeDirigente(participantes);
        observarFotosLazy(conteudo);

        new bootstrap.Modal(document.getElementById('modalAcompanhamentoSituacao')).show();
    } catch (err) {
        console.error(err);
        mostrarAlerta('alertaDirigentes', 'Erro ao carregar confirmações da equipe.', 'danger');
    }
}

function renderizarResumoConfirmacoesEquipeDirigente(participantes) {
    const total = participantes.length;
    const confirmados = participantes.filter(item => item.status === 'confirmado').length;
    const pendentes = participantes.filter(item => item.status === 'pendente').length;
    const outros = participantes.filter(item => ['negou', 'desistiu', 'contato_errado'].includes(item.status)).length;

    return [
        ['Total', total, 'secondary'],
        ['Confirmados', confirmados, 'success'],
        ['Pendentes', pendentes, 'warning'],
        ['Outros status', outros, 'danger']
    ].map(([label, valor, cor]) => `
        <div class="col-md-3">
            <div class="border rounded p-3 h-100">
                <span class="text-muted">${escapeHtml(label)}</span>
                <div class="h4 mb-0 text-${cor}">${valor}</div>
            </div>
        </div>
    `).join('');
}

function renderizarTabelaConfirmacoesEquipeDirigente(participantes) {
    if (!participantes.length) {
        return '<div class="alert alert-info">Nenhum participante encontrado para esta equipe.</div>';
    }

    const linhas = participantes.map((participante) => {
        const tipoCadastro = participante.tipo_cadastro === 'externo'
            ? '<span class="badge bg-secondary">Sem cadastro</span>'
            : '<span class="badge bg-primary">Cadastrado</span>';

        return `
            <tr>
                <td>${renderizarFotoLazyDirigente(participante, 40)}</td>
                <td class="confirmacoes-usuario">
                    <div class="confirmacoes-usuario-conteudo">
                        <strong class="confirmacoes-usuario-nome">${escapeHtml(participante.nome_completo || '')}</strong>
                        <small class="text-muted confirmacoes-usuario-cracha">${escapeHtml(participante.nome_cracha || '')}</small>
                        ${tipoCadastro}
                    </div>
                </td>
                <td>${escapeHtml(participante.telefone || '-')}</td>
                <td>${escapeHtml(participante.movimento_origem || '-')}</td>
                <td><span class="badge bg-success">${Number(participante.total_presencas || 0)}</span></td>
                <td><span class="badge bg-warning text-dark">${Number(participante.total_faltas_justificadas || 0)}</span></td>
                <td><span class="badge bg-danger">${Number(participante.total_faltas || 0)}</span></td>
                <td>${obterStatusBadge(participante.status)}</td>
            </tr>
        `;
    }).join('');

    return `
        <table class="table table-hover align-middle">
            <thead>
                <tr>
                    <th>Foto</th>
                    <th>Usuário</th>
                    <th>Contato</th>
                    <th>Movimento</th>
                    <th>Presenças</th>
                    <th>Faltas justificadas</th>
                    <th>Faltas</th>
                    <th>Status</th>
                </tr>
            </thead>
            <tbody>${linhas}</tbody>
        </table>
    `;
}

async function carregarUsuários(pagina = paginaUsuarios) {
    try {
        const busca = document.getElementById('filtroUsuariosBusca')?.value?.trim() || '';
        const response = await fetch(`${API_URL}/dirigentes/usuarios?page=${pagina}&limit=50&search=${encodeURIComponent(busca)}`, {
            headers: getHeaders()
        });
        
        const resposta = await response.json();
        usuariosCache = (resposta.dados || [])
            .map(aplicarFallbackParóquiaPessoa)
            .sort(ordenarUsuarioPorNome);
        paginaUsuarios = resposta.pagina || 1;
        totalPaginasUsuarios = resposta.total_paginas || 1;

        renderizarTabelaUsuarios();
        renderizarOpcoesSolicitantesAlmoxarifado();
    } catch (err) {
        console.error(err);
    }
}

function configurarFiltrosUsuarios() {
    document.getElementById('filtroUsuariosBusca')?.addEventListener('input', () => {
        clearTimeout(buscaUsuariosTimer);
        buscaUsuariosTimer = setTimeout(() => Promise.all([carregarUsuários(1), carregarPessoasExternas(1)]), 350);
    });
    document.getElementById('limparFiltrosUsuarios')?.addEventListener('click', () => {
        const filtroBusca = document.getElementById('filtroUsuariosBusca');
        if (filtroBusca) filtroBusca.value = '';
        Promise.all([carregarUsuários(1), carregarPessoasExternas(1)]);
    });
}

function aplicarFiltroGerenciarUsuarios() {
    renderizarTabelaUsuarios();
    renderizarPessoasExternas();
}

function renderizarTabelaUsuarios() {
    const container = document.getElementById('tabelaUsuários');
    if (!container) return;

    const usuariosFiltrados = usuariosCache;

    let html = '<table class="table table-hover tabela-usuarios-dirigentes"><thead><tr><th class="col-foto">Foto</th><th class="col-nome">Nome</th><th class="col-email">Email</th><th class="col-perfil">Perfil</th><th class="col-equipe">Equipe</th><th class="col-status">Status</th><th class="col-acao">Ação</th></tr></thead><tbody>';

    if (!usuariosFiltrados.length) {
        html += '<tr><td colspan="7" class="text-muted">Nenhum usuário encontrado.</td></tr>';
    }

    usuariosFiltrados.forEach(u => {
        const fotoHtml = renderizarFotoLazyDirigente(u, 40);

        const perfilBadge = {
            'equipista': '<span class="badge bg-info">Equipista</span>',
            'coordenador': '<span class="badge bg-success">Coordenador</span>',
            'equipe_dirigente': '<span class="badge bg-danger">Dirigente</span>'
        }[u.perfil] || escapeHtml(u.perfil || '-');

        const statusBadge = obterStatusBadge(u.status || 'pendente');

        html += `<tr>
            <td class="col-foto">${fotoHtml}</td>
            <td class="col-nome">${escapeHtml(u.nome_completo || '')}</td>
            <td class="col-email">${escapeHtml(u.email || '')}</td>
            <td class="col-perfil">${perfilBadge}</td>
            <td class="col-equipe">${escapeHtml(u.equipe || '-')}</td>
            <td class="col-status">${statusBadge}</td>
            <td class="col-acao">
                <button class="btn btn-sm btn-secondary" onclick="abrirModalEditarUsuário(${Number(u.id)})">Editar</button>
                <button class="btn btn-sm btn-primary" onclick="abrirModalEscalar(${Number(u.id)})">Escalar</button>
            </td>
        </tr>`;
    });

    html += `</tbody></table>${renderizarPaginacao('Usuários', paginaUsuarios, totalPaginasUsuarios, 'carregarUsuários')}`;
    container.innerHTML = html;
    observarFotosLazy(container);
}

function renderizarPaginacao(rotulo, pagina, totalPaginas, funcao) {
    if (totalPaginas <= 1) return '';
    const anteriorDesabilitado = pagina <= 1 ? 'disabled' : '';
    const proximaDesabilitada = pagina >= totalPaginas ? 'disabled' : '';
    return `<nav class="d-flex align-items-center justify-content-center gap-3 mt-3" aria-label="Paginação de ${escapeAttr(rotulo)}">
        <button class="btn btn-sm btn-outline-primary" ${anteriorDesabilitado} onclick="${funcao}(${pagina - 1})">Anterior</button>
        <span>${pagina} de ${totalPaginas}</span>
        <button class="btn btn-sm btn-outline-primary" ${proximaDesabilitada} onclick="${funcao}(${pagina + 1})">Próxima</button>
    </nav>`;
}

function observarFotosLazy(container = document) {
    const fotos = container.querySelectorAll('img[data-src]');
    if (!('IntersectionObserver' in window)) {
        fotos.forEach(foto => { foto.src = foto.dataset.src; foto.removeAttribute('data-src'); });
        return;
    }
    const observer = new IntersectionObserver((entradas, observador) => {
        entradas.forEach(entrada => {
            if (!entrada.isIntersecting) return;
            const foto = entrada.target;
            foto.src = foto.dataset.src;
            foto.removeAttribute('data-src');
            observador.unobserve(foto);
        });
    }, { rootMargin: '120px' });
    fotos.forEach(foto => observer.observe(foto));
}

function renderizarFotoLazyDirigente(usuario, tamanho = 40, classe = '') {
    const foto = sanitizarImagemPerfil(usuario?.foto_perfil);
    if (!foto) return `<div class="${classe}" style="width:${tamanho}px;height:${tamanho}px;border-radius:50%;background:#ccc;display:flex;align-items:center;justify-content:center;">-</div>`;
    return `<img data-src="${escapeAttr(foto)}" alt="" aria-label="Foto de ${escapeAttr(usuario?.nome_completo || '')}" class="${classe}" width="${tamanho}" height="${tamanho}" style="width:${tamanho}px;height:${tamanho}px;border-radius:50%;object-fit:cover;background:#ccc;" loading="lazy" decoding="async" fetchpriority="low" onerror="tratarErroFotoDirigente(this)">`;
}

function tratarErroFotoDirigente(imagem) {
    const urlOriginal = imagem.dataset.srcOriginal || imagem.dataset.src || imagem.src;
    if (imagem.dataset.tentativaFoto !== '1' && urlOriginal) {
        imagem.dataset.tentativaFoto = '1';
        imagem.dataset.srcOriginal = urlOriginal;
        const separador = urlOriginal.includes('?') ? '&' : '?';
        window.setTimeout(() => { imagem.src = `${urlOriginal}${separador}retry=1`; }, 350);
        return;
    }

    const placeholder = document.createElement('div');
    placeholder.className = imagem.className;
    placeholder.style.cssText = imagem.style.cssText;
    placeholder.style.display = 'flex';
    placeholder.style.alignItems = 'center';
    placeholder.style.justifyContent = 'center';
    placeholder.style.background = '#ccc';
    placeholder.textContent = '-';
    imagem.replaceWith(placeholder);
}

async function buscarTodasPaginas(endpoint) {
    if (!consultasCompletasDirigente.has(endpoint)) {
        consultasCompletasDirigente.set(endpoint, (async () => {
            const primeira = await fetch(`${API_URL}${endpoint}?page=1&limit=200`, { headers: getHeaders() }).then(res => res.json());
            const dados = [...(primeira.dados || [])];
            for (let pagina = 2; pagina <= Number(primeira.total_paginas || 1); pagina += 1) {
                const resposta = await fetch(`${API_URL}${endpoint}?page=${pagina}&limit=200`, { headers: getHeaders() }).then(res => res.json());
                dados.push(...(resposta.dados || []));
            }
            return dados;
        })());
    }
    return consultasCompletasDirigente.get(endpoint);
}

async function carregarCadastrosCompletosCarografo() {
    carregarOpcoesEquipe();
    const [usuarios, externas] = await Promise.all([
        buscarTodasPaginas('/dirigentes/usuarios'),
        buscarTodasPaginas('/dirigentes/pessoas-externas')
    ]);
    usuariosCache = usuarios.map(aplicarFallbackParóquiaPessoa).sort(ordenarUsuarioPorNome);
    pessoasExternasCache = externas.sort(ordenarUsuarioPorNome);
    aplicarFiltrosCarografo();
    observarFotosLazy(document.getElementById('painelCarografo'));
}

function ordenarUsuarioPorNome(a, b) {
    const nomeA = a.nome_completo || a.nome_cracha || '';
    const nomeB = b.nome_completo || b.nome_cracha || '';
    return nomeA.localeCompare(nomeB, 'pt-BR', { sensitivity: 'base' });
}

async function excluirUsuário(usuarioId, nomeUsuário) {
    const confirmado = confirm(`Tem certeza que deseja excluir o usuario ${nomeUsuário}? Essa acao não pode ser desfeita.`);
    if (!confirmado) return;

    try {
        const response = await fetch(`${API_URL}/dirigentes/usuarios/${usuarioId}`, {
            method: 'DELETE',
            headers: getHeaders()
        });

        if (response.ok) {
            mostrarAlerta('alertaDirigentes', 'Usuário excluido com sucesso!', 'success');
            carregarUsuários();
            carregarEventos();
            carregarRelatorio();
            carregarSituacao();
            carregarReunioes();
        } else {
            const erro = await response.json();
            mostrarAlerta('alertaDirigentes', erro.erro || 'Erro ao excluir usuario', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao excluir usuario', 'danger');
        console.error(err);
    }
}

async function abrirModalEditarUsuário(usuarioId) {
    let usuario = usuariosCache.find(u => Number(u.id) === Number(usuarioId));

    try {
        const response = await fetch(`${API_URL}/dirigentes/usuarios/${usuarioId}`, {
            headers: getHeaders()
        });
        const data = await response.json();

        if (!response.ok) {
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao carregar dados do usuário', 'danger');
            return;
        }

        usuario = aplicarFallbackParóquiaPessoa(data);
        usuariosCache = usuariosCache.map(item => Number(item.id) === Number(usuario.id) ? usuario : item);
    } catch (err) {
        if (!usuario) {
            mostrarAlerta('alertaDirigentes', 'Erro ao carregar dados do usuário', 'danger');
            console.error(err);
            return;
        }
        console.error(err);
    }

    if (!usuario) return;

    document.getElementById('editarUsuárioId').value = usuario.id;
    document.getElementById('editarNomeCompleto').value = usuario.nome_completo || '';
    document.getElementById('editarNomeCracha').value = usuario.nome_cracha || '';
    preencherTelefonesEdicaoUsuario(usuario.telefone || '', usuario.movimento_origem || '');
    preencherParoquia('editarParoquia', 'outraParoquiaEditar', 'campoOutraParoquiaEditar', usuario.paroquia);
    document.getElementById('editarMovimento').value = usuario.movimento_origem || '';
    atualizarCamposTelefoneEdicaoUsuario();
    document.getElementById('editarAnoEncontro').value = usuario.ano_encontro || '';
    document.getElementById('editarEquipe').value = usuario.equipe || 'SEM EQUIPE';
    document.getElementById('editarStatus').value = usuario.status || 'pendente';
    document.getElementById('editarRestricaoMedica').value = usuario.restricao_medica || '';
    document.getElementById('editarRestricaoAlimentar').value = usuario.restricao_alimentar || '';
    document.getElementById('editarRestricaoMedicacao').value = usuario.restricao_medicacao || '';
    carregarExperienciaPerfil('editarUsuário', usuario);

    new bootstrap.Modal(document.getElementById('modalEditarUsuário')).show();
}

document.getElementById('formEditarUsuário')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const usuarioId = document.getElementById('editarUsuárioId').value;
    const anoEncontro = somenteNumeros(document.getElementById('editarAnoEncontro').value);
    const paroquia = obterParoquia('editarParoquia', 'outraParoquiaEditar');

    if (!anoEncontroValido(anoEncontro)) {
        mostrarAlerta('alertaDirigentes', 'Informe um ano do encontro válido', 'warning');
        return;
    }

    if (!paroquiaValida(paroquia)) {
        mostrarAlerta('alertaDirigentes', 'Informe a paróquia à qual o usuário pertence', 'warning');
        return;
    }

    const telefoneEdicao = obterTelefoneEdicaoUsuario();
    if (!telefoneEdicao.valido) return;

    const body = {
        nome_completo: document.getElementById('editarNomeCompleto').value,
        nome_cracha: document.getElementById('editarNomeCracha').value,
        telefone: telefoneEdicao.telefone,
        paroquia,
        movimento_origem: document.getElementById('editarMovimento').value,
        ano_encontro: anoEncontro,
        equipe: document.getElementById('editarEquipe').value,
        status: document.getElementById('editarStatus').value,
        restricao_medica: document.getElementById('editarRestricaoMedica').value,
        restricao_alimentar: document.getElementById('editarRestricaoAlimentar').value,
        restricao_medicacao: document.getElementById('editarRestricaoMedicacao').value,
        ...obterExperienciaPerfil('editarUsuário')
    };

    try {
        const response = await fetch(`${API_URL}/dirigentes/usuarios/${usuarioId}/perfil`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify(body)
        });

        if (response.ok) {
            const data = await response.json();
            const usuarioAtualizado = data.usuario ? aplicarFallbackParóquiaPessoa(data.usuario) : null;
            const paroquiaSalva = usuarioAtualizado?.paroquia || data.paroquia || paroquia;
            salvarParoquiaUsuarioLocal(usuarioId, paroquiaSalva);
            usuariosCache = usuariosCache.map(usuario => Number(usuario.id) === Number(usuarioId)
                ? { ...usuario, ...body, ...(usuarioAtualizado || {}), paroquia: paroquiaSalva }
                : usuario);
            aplicarFiltrosCarografo();
            mostrarAlerta('alertaDirigentes', 'Perfil atualizado com sucesso!', 'success');
            bootstrap.Modal.getInstance(document.getElementById('modalEditarUsuário')).hide();
            await carregarUsuários();
            carregarRelatorio();
        } else {
            const erro = await response.json();
            mostrarAlerta('alertaDirigentes', erro.erro || 'Erro ao atualizar perfil', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao atualizar perfil', 'danger');
        console.error(err);
    }
});

async function carregarPessoasExternas(pagina = paginaPessoasExternas) {
    const container = document.getElementById('tabelaPessoasExternas');
    if (!container) return;

    try {
        const busca = document.getElementById('filtroUsuariosBusca')?.value?.trim() || '';
        const response = await fetch(`${API_URL}/dirigentes/pessoas-externas?page=${pagina}&limit=50&search=${encodeURIComponent(busca)}`, {
            headers: getHeaders()
        });

        const resposta = await response.json();
        pessoasExternasCache = (resposta.dados || []).sort(ordenarUsuarioPorNome);
        paginaPessoasExternas = resposta.pagina || 1;
        totalPaginasPessoasExternas = resposta.total_paginas || 1;

        renderizarPessoasExternas();
    } catch (err) {
        container.innerHTML = '<div class="alert alert-danger">Erro ao carregar pessoas sem cadastro.</div>';
        console.error(err);
    }
}

function renderizarPessoasExternas() {
    const container = document.getElementById('tabelaPessoasExternas');
    if (!container) return;

    if (!pessoasExternasCache || pessoasExternasCache.length === 0) {
        container.innerHTML = '<div class="alert alert-info">Nenhuma pessoa sem cadastro adicionada.</div>';
        return;
    }

    const pessoasFiltradas = pessoasExternasCache;

    if (!pessoasFiltradas.length) {
        container.innerHTML = '<div class="alert alert-info">Nenhuma pessoa sem cadastro encontrada.</div>';
        return;
    }

    const linhas = pessoasFiltradas.map(pessoa => {
        const fotoHtml = `<div style="width:40px; height:40px; border-radius:50%; background:#ccc; display:flex; align-items:center; justify-content:center;">-</div>`;
        const statusHtml = obterStatusBadge(pessoa.status || 'pendente');

        return `
            <tr>
                <td>${fotoHtml}</td>
                <td>
                    <div class="d-flex align-items-center gap-2 flex-wrap">
                        <span>${escapeHtml(pessoa.nome_completo || '')}</span>
                        <button type="button" class="btn btn-sm btn-outline-secondary" onclick="abrirModalEditarPessoaExterna(${Number(pessoa.id)})">Editar</button>
                    </div>
                    ${pessoa.observacao ? `<small class="text-muted d-block mt-1">${escapeHtml(pessoa.observacao)}</small>` : ''}
                </td>
                <td>${escapeHtml(pessoa.telefone || '')}</td>
                <td>${escapeHtml(pessoa.movimento_origem || '-')}</td>
                <td>${escapeHtml(pessoa.equipe || '-')}</td>
                <td>${statusHtml}</td>
                <td>
                    <button class="btn btn-sm btn-primary" onclick="abrirModalEscalar(${Number(pessoa.id)}, false, 'externo')">Escalar</button>
                    <button class="btn btn-sm btn-danger" onclick="excluirPessoaExterna(${pessoa.id}, '${escapeHtml(pessoa.nome_completo || '')}')">Excluir</button>
                </td>
            </tr>
        `;
    }).join('');

    container.innerHTML = `
        <table class="table table-hover">
            <thead>
                <tr><th>Foto</th><th>Nome</th><th>Telefone</th><th>Movimento</th><th>Equipe</th><th>Status</th><th>Ação</th></tr>
            </thead>
            <tbody>${linhas}</tbody>
        </table>${renderizarPaginacao('Pessoas sem cadastro', paginaPessoasExternas, totalPaginasPessoasExternas, 'carregarPessoasExternas')}
    `;
    observarFotosLazy(container);
}

document.getElementById('formPessoaExterna')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const telefoneCampo = document.getElementById('pessoaExternaTelefone');
    const telefoneNormalizado = normalizarTelefonePessoaExterna(telefoneCampo.value);
    telefoneCampo.value = telefoneNormalizado;

    if (telefoneComecaComNoveSemDdd(telefoneNormalizado)) {
        mostrarModalMensagemDirigente('Faltou o DDD', 'Faltou o DDD', 'warning');
        telefoneCampo.focus();
        return;
    }

    if (telefoneNormalizado.length !== 11) {
        mostrarModalMensagemDirigente('Telefone invalido', 'Informe o telefone com DDD e 9 digitos. Exemplo: 83999999999.', 'warning');
        telefoneCampo.focus();
        return;
    }

    const body = {
        nome_completo: document.getElementById('pessoaExternaNome').value,
        telefone: telefoneNormalizado,
        movimento_origem: document.getElementById('pessoaExternaMovimento').value,
        equipe: document.getElementById('pessoaExternaEquipe').value,
        lista_espera: Boolean(document.getElementById('pessoaExternaListaEspera')?.checked)
    };

    try {
        const response = await fetch(`${API_URL}/dirigentes/pessoas-externas`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify(body)
        });

        if (response.ok) {
            mostrarModalMensagemDirigente('Contato salvo', 'Contato salvo com sucesso.', 'success');
            document.getElementById('formPessoaExterna').reset();
            carregarPessoasExternas();
        } else {
            const erro = await response.json();
            mostrarModalMensagemDirigente('Contato não salvo', formatarMensagemErroPessoaExterna(erro.erro), 'danger');
        }
    } catch (err) {
        mostrarModalMensagemDirigente('Contato não salvo', 'Erro ao adicionar pessoa.', 'danger');
        console.error(err);
    }
});

document.getElementById('editarMovimento')?.addEventListener('change', atualizarCamposTelefoneEdicaoUsuario);

function preencherTelefonesEdicaoUsuario(telefoneValor, movimento) {
    const telefoneTexto = String(telefoneValor || '');
    const telefoneIndividual = document.getElementById('editarTelefone');
    const telefoneEsposa = document.getElementById('editarTelefoneEsposa');
    const telefoneMarido = document.getElementById('editarTelefoneMarido');

    if (!telefoneIndividual || !telefoneEsposa || !telefoneMarido) return;

    telefoneIndividual.value = '';
    telefoneEsposa.value = '';
    telefoneMarido.value = '';

    if (movimentoOrigemCasalDirigente(movimento)) {
        telefoneEsposa.value = telefoneTexto.match(/Esposa:\s*([^|]+)/i)?.[1]?.trim() || '';
        telefoneMarido.value = telefoneTexto.match(/Marido:\s*(.+)$/i)?.[1]?.trim() || '';

        if (!telefoneEsposa.value && !telefoneMarido.value) {
            telefoneEsposa.value = telefoneTexto;
        }
        return;
    }

    telefoneIndividual.value = telefoneTexto;
}

function atualizarCamposTelefoneEdicaoUsuario() {
    const movimento = document.getElementById('editarMovimento')?.value || '';
    const isCasal = movimentoOrigemCasalDirigente(movimento);
    const campoIndividual = document.getElementById('campoEditarTelefoneIndividual');
    const campoEsposa = document.getElementById('campoEditarTelefoneEsposa');
    const campoMarido = document.getElementById('campoEditarTelefoneMarido');
    const telefone = document.getElementById('editarTelefone');
    const telefoneEsposa = document.getElementById('editarTelefoneEsposa');
    const telefoneMarido = document.getElementById('editarTelefoneMarido');

    if (!campoIndividual || !campoEsposa || !campoMarido || !telefone || !telefoneEsposa || !telefoneMarido) return;

    campoIndividual.style.display = isCasal ? 'none' : 'block';
    campoEsposa.style.display = isCasal ? 'block' : 'none';
    campoMarido.style.display = isCasal ? 'block' : 'none';
    telefone.required = !isCasal;
    telefoneEsposa.required = isCasal;
    telefoneMarido.required = isCasal;
}

function obterTelefoneEdicaoUsuario() {
    const movimento = document.getElementById('editarMovimento')?.value || '';
    const isCasal = movimentoOrigemCasalDirigente(movimento);

    if (!isCasal) {
        const telefoneValidacao = validarCampoTelefoneContato('editarTelefone', { obrigatorio: true });
        if (!telefoneValidacao.valido) {
            return { valido: false, telefone: '' };
        }
        return { valido: true, telefone: telefoneValidacao.telefone };
    }

    const esposaValidacao = validarCampoTelefoneContato('editarTelefoneEsposa', { obrigatorio: true });
    if (!esposaValidacao.valido) {
        return { valido: false, telefone: '' };
    }

    const maridoValidacao = validarCampoTelefoneContato('editarTelefoneMarido', { obrigatorio: true });
    if (!maridoValidacao.valido) {
        return { valido: false, telefone: '' };
    }

    return {
        valido: true,
        telefone: `Esposa: ${esposaValidacao.telefone} | Marido: ${maridoValidacao.telefone}`
    };
}

function movimentoOrigemCasalDirigente(movimento) {
    return movimento === 'ECC' || movimento === 'JOVENS EJC CASADOS';
}

function formatarMensagemErroPessoaExterna(mensagem) {
    const texto = mensagem || 'Erro ao adicionar pessoa.';
    const telefoneDuplicado = texto.match(/^Telefone já cadastrado para (.+)$/i);
    if (telefoneDuplicado) {
        return `O número informado já foi cadastrado e pertence a ${telefoneDuplicado[1]}.`;
    }
    return texto;
}

function normalizarTelefonePessoaExterna(valor) {
    const telefone = String(valor || '').replace(/\D/g, '');
    if (telefone.length === 10) {
        return `${telefone.slice(0, 2)}9${telefone.slice(2)}`;
    }
    return telefone.slice(0, 11);
}

function telefoneComecaComNoveSemDdd(telefone) {
    return String(telefone || '').startsWith('9') && String(telefone || '').length < 11;
}

configurarCampoTelefoneContato('pessoaExternaTelefone');
configurarCampoTelefoneContato('editarPessoaExternaTelefone');
configurarCampoTelefoneContato('editarTelefone');
configurarCampoTelefoneContato('editarTelefoneEsposa');
configurarCampoTelefoneContato('editarTelefoneMarido');

function mostrarModalMensagemDirigente(titulo, mensagem, tipo = 'info') {
    const modalExistente = document.getElementById('modalMensagemDirigente');
    if (modalExistente) {
        modalExistente.remove();
    }

    const classeTitulo = {
        success: 'text-success',
        danger: 'text-danger',
        warning: 'text-warning'
    }[tipo] || 'text-primary';

    const modalHtml = `
        <div class="modal fade" id="modalMensagemDirigente" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title ${classeTitulo}">${escapeHtml(titulo)}</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <p class="mb-0">${escapeHtml(mensagem)}</p>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-primary" data-bs-dismiss="modal">OK</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHtml);
    const modalEl = document.getElementById('modalMensagemDirigente');
    modalEl.addEventListener('hidden.bs.modal', () => modalEl.remove(), { once: true });
    new bootstrap.Modal(modalEl).show();
}

function abrirModalEditarPessoaExterna(pessoaId) {
    const pessoa = pessoasExternasCache.find(item => Number(item.id) === Number(pessoaId));
    if (!pessoa) return;

    document.getElementById('editarPessoaExternaId').value = pessoa.id;
    document.getElementById('editarPessoaExternaNome').value = pessoa.nome_completo || '';
    document.getElementById('editarPessoaExternaTelefone').value = pessoa.telefone || '';
    document.getElementById('editarPessoaExternaMovimento').value = pessoa.movimento_origem || '';

    new bootstrap.Modal(document.getElementById('modalEditarPessoaExterna')).show();
}

document.getElementById('formEditarPessoaExterna')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const pessoaId = document.getElementById('editarPessoaExternaId').value;
    const telefoneCampo = document.getElementById('editarPessoaExternaTelefone');
    const telefoneNormalizado = normalizarTelefonePessoaExterna(telefoneCampo.value);
    telefoneCampo.value = telefoneNormalizado;

    if (telefoneComecaComNoveSemDdd(telefoneNormalizado)) {
        mostrarModalMensagemDirigente('Faltou o DDD', 'Faltou o DDD', 'warning');
        telefoneCampo.focus();
        return;
    }

    if (telefoneNormalizado.length !== 11) {
        mostrarModalMensagemDirigente('Telefone invalido', 'Informe o telefone com DDD e 9 digitos. Exemplo: 83999999999.', 'warning');
        telefoneCampo.focus();
        return;
    }

    const body = {
        nome_completo: document.getElementById('editarPessoaExternaNome').value,
        telefone: telefoneNormalizado,
        movimento_origem: document.getElementById('editarPessoaExternaMovimento').value
    };

    try {
        const response = await fetch(`${API_URL}/dirigentes/pessoas-externas/${pessoaId}`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify(body)
        });
        const data = await response.json();

        if (!response.ok) {
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao atualizar pessoa sem cadastro', 'danger');
            return;
        }

        mostrarAlerta('alertaDirigentes', 'Pessoa sem cadastro atualizada com sucesso!', 'success');
        bootstrap.Modal.getInstance(document.getElementById('modalEditarPessoaExterna'))?.hide();
        await carregarPessoasExternas();
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao atualizar pessoa sem cadastro', 'danger');
        console.error(err);
    }
});

async function excluirPessoaExterna(pessoaId, nomePessoa) {
    if (!confirm(`Tem certeza que deseja excluir ${nomePessoa}?`)) return;

    try {
        const response = await fetch(`${API_URL}/dirigentes/pessoas-externas/${pessoaId}`, {
            method: 'DELETE',
            headers: getHeaders()
        });

        if (response.ok) {
            mostrarAlerta('alertaDirigentes', 'Pessoa removida da equipe com sucesso!', 'success');
            carregarPessoasExternas();
        } else {
            const erro = await response.json();
            mostrarAlerta('alertaDirigentes', erro.erro || 'Erro ao remover pessoa', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao remover pessoa', 'danger');
        console.error(err);
    }
}

async function carregarEventos() {
    try {
        const response = await fetch(`${API_URL}/dirigentes/eventos`, {
            headers: getHeaders()
        });

        eventosCache = await response.json();
        renderizarEventos();
        carregarOpcoesEventoEscala();
    } catch (err) {
        console.error(err);
    }
}

function carregarOpcoesEventoEscala() {
    const select = document.getElementById('eventoEscala');
    if (!select) return;

    const eventos = (Array.isArray(eventosCache) ? eventosCache : []).filter(evento => !evento.encerrado_em);
    const eventoPadrao = obterUltimoEventoEscala(eventos);
    select.innerHTML = '<option value="">Selecione...</option>' + eventos
        .map(evento => {
            const periodo = `${formatarData(evento.data_evento)} a ${formatarData(evento.data_termino || evento.data_evento)}`;
            return `<option value="${Number(evento.id)}">${escapeHtml(evento.nome || 'Evento')} - ${escapeHtml(periodo)}</option>`;
        })
        .join('');

    if (eventoPadrao) {
        select.value = String(eventoPadrao.id);
    }
}

function obterUltimoEventoEscala(eventos) {
    return [...(eventos || [])]
        .filter(evento => Number(evento.id))
        .sort((a, b) => {
            const dataA = String(a.data_evento || '');
            const dataB = String(b.data_evento || '');
            if (dataA !== dataB) return dataB.localeCompare(dataA);

            const criadoA = String(a.data_criacao || '');
            const criadoB = String(b.data_criacao || '');
            if (criadoA !== criadoB) return criadoB.localeCompare(criadoA);

            return Number(b.id || 0) - Number(a.id || 0);
        })[0] || null;
}

document.getElementById('formEvento')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const nome = document.getElementById('eventoNome').value;
    const data_evento = document.getElementById('eventoData').value;
    const data_termino = document.getElementById('eventoDataTermino').value;

    try {
        const response = await fetch(`${API_URL}/dirigentes/eventos`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ nome, data_evento, data_termino })
        });

        if (response.ok) {
            mostrarAlerta('alertaDirigentes', 'Evento criado com sucesso!', 'success');
            document.getElementById('formEvento').reset();
            carregarEventos();
        } else {
            const erro = await response.json();
            mostrarAlerta('alertaDirigentes', erro.erro || 'Erro ao criar evento', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao criar evento', 'danger');
        console.error(err);
    }
});

function carregarOpcoesEquipe() {
    const selectEquipe = document.getElementById('nomeEquipe');
    const selectPessoaExternaEquipe = document.getElementById('pessoaExternaEquipe');
    const filtroCarografoEquipe = document.getElementById('filtroCarografoEquipe');
    const editarEquipe = document.getElementById('editarEquipe');

    const opcoes = '<option value="">Selecione...</option>' + EQUIPES_FIXAS
        .map(equipe => `<option value="${escapeHtml(equipe)}">${escapeHtml(equipe)}</option>`)
        .join('');
    const opcoesFiltro = '<option value="">Todas</option>' + EQUIPES_FIXAS
        .map(equipe => `<option value="${escapeHtml(equipe)}">${escapeHtml(equipe)}</option>`)
        .join('');

    if (selectEquipe) {
        selectEquipe.innerHTML = opcoes;
    }

    if (selectPessoaExternaEquipe) {
        selectPessoaExternaEquipe.innerHTML = opcoes;
    }

    if (filtroCarografoEquipe) {
        filtroCarografoEquipe.innerHTML = opcoesFiltro;
    }

    if (editarEquipe) {
        editarEquipe.innerHTML = EQUIPES_FIXAS
            .map(equipe => `<option value="${escapeHtml(equipe)}">${escapeHtml(equipe)}</option>`)
            .join('');
    }
}

function renderizarEventos() {
    const container = document.getElementById('listaEventos');
    if (!container) return;

    if (!eventosCache || eventosCache.length === 0) {
        container.innerHTML = '<div class="alert alert-info">Nenhum evento criado.</div>';
        return;
    }

    container.innerHTML = eventosCache.map(evento => {
        const escalados = evento.escalados || [];
        const totalCoordenadores = escalados.filter(e => e.papel_evento === 'coordenador').length;
        const totalEquipistas = escalados.filter(e => e.papel_evento === 'equipista').length;
        const usuariosHtml = usuariosCache.map(usuario => {
            const escala = escalados.find(e => Number(e.usuario_id) === Number(usuario.id));
            const checked = escala ? 'checked' : '';
            const papel = escala?.papel_evento || 'equipista';

            return `
                <tr>
                    <td><input class="form-check-input evento-usuario-check" type="checkbox" data-evento-id="${evento.id}" data-usuario-id="${usuario.id}" ${checked}></td>
                    <td>${escapeHtml(usuario.nome_completo || '')}</td>
                    <td>${escapeHtml(usuario.perfil || '')}</td>
                    <td>
                        <select class="form-select form-select-sm evento-usuario-papel" data-evento-id="${evento.id}" data-usuario-id="${usuario.id}">
                            <option value="equipista" ${papel === 'equipista' ? 'selected' : ''}>Equipista</option>
                            <option value="coordenador" ${papel === 'coordenador' ? 'selected' : ''}>Coordenador</option>
                        </select>
                    </td>
                </tr>
            `;
        }).join('');

        return `
            <div class="card mb-3">
                <div class="card-body">
                    <div class="d-flex justify-content-between align-items-start gap-3">
                        <div>
                            <h5 class="card-title mb-1">${escapeHtml(evento.nome)}${evento.encerrado_em ? ' <span class="badge bg-secondary">Encerrado</span>' : ''}</h5>
                            <p class="mb-1"><strong>Data:</strong> ${formatarData(evento.data_evento)}</p>
                            <p class="mb-1"><strong>Data de término:</strong> ${formatarData(evento.data_termino || evento.data_evento)}</p>
                            <small class="text-muted">${totalCoordenadores} coordenador(es), ${totalEquipistas} equipista(s)</small>
                        </div>
                        <div class="d-flex flex-wrap justify-content-end gap-2">
                            ${evento.encerrado_em ? '' : `<button class="btn btn-sm btn-warning" onclick="encerrarEvento(${evento.id}, this)">Encerrar Evento</button>`}
                            <button class="btn btn-sm btn-outline-danger" onclick="excluirEvento(${evento.id})">Excluir Evento</button>
                        </div>
                    </div>
                    ${evento.encerrado_em ? '' : `<div class="table-responsive mt-3">
                        <table class="table table-sm align-middle">
                            <thead><tr><th>Escalar</th><th>Usuário</th><th>Perfil atual</th><th>Perfil no evento</th></tr></thead>
                            <tbody>${usuariosHtml}</tbody>
                        </table>
                    </div>
                    <button class="btn btn-primary btn-sm" onclick="salvarEscalacaoEvento(${evento.id})">Salvar escala do evento</button>`}
                </div>
            </div>
        `;
    }).join('');
}

async function salvarEscalacaoEvento(eventoId) {
    const checks = Array.from(document.querySelectorAll(`.evento-usuario-check[data-evento-id="${eventoId}"]:checked`));
    const escalacoes = checks.map(check => {
        const usuarioId = check.dataset.usuarioId;
        const select = document.querySelector(`.evento-usuario-papel[data-evento-id="${eventoId}"][data-usuario-id="${usuarioId}"]`);
        return {
            usuario_id: Number(usuarioId),
            papel_evento: select.value
        };
    });

    try {
        const response = await fetch(`${API_URL}/dirigentes/eventos/${eventoId}/escalacoes`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({ escalacoes })
        });

        if (response.ok) {
            mostrarAlerta('alertaDirigentes', 'Escala do evento salva com sucesso!', 'success');
            carregarEventos();
        } else {
            const erro = await response.json();
            mostrarAlerta('alertaDirigentes', erro.erro || 'Erro ao salvar escala do evento', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao salvar escala do evento', 'danger');
        console.error(err);
    }
}

async function encerrarEvento(eventoId, botao) {
    const evento = eventosCache.find(item => Number(item.id) === Number(eventoId));
    const enviar = async confirmar => {
        const response = await fetch(`${API_URL}/dirigentes/eventos/${eventoId}/encerrar`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ confirmar })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.erro || 'Erro ao encerrar evento');
        return data;
    };

    botao.disabled = true;
    try {
        const { total, no_historico: historico } = await enviar(false);
        if (!confirm(`Encerrar "${evento.nome}"?\n\n${total} pessoa(s) vão voltar para "Sem equipe", e os coordenadores voltam a ser equipistas.\n${historico} pessoa(s) confirmada(s) ficam com o evento no histórico.\n\nQuem está sem equipe sai das listas por equipe, inclusive de taxas, camisas e faltas. Confira os pagamentos pendentes antes.\n\nEsta ação não tem botão para desfazer.`)) return;
        await enviar(true);
        await Promise.all([carregarUsuários(), carregarPessoasExternas()]);
        await carregarEventos();
        carregarRelatorio();
        aplicarFiltrosCarografo();
        mostrarAlerta('alertaDirigentes', `Evento encerrado. ${total} pessoa(s) voltaram para "Sem equipe".`, 'success');
    } catch (err) {
        mostrarAlerta('alertaDirigentes', err.message || 'Erro ao encerrar evento', 'danger');
        console.error(err);
    } finally {
        botao.disabled = false;
    }
}

async function carregarHistoricoServicosResumo(usuarioId, tipoCadastro) {
    const celula = document.getElementById('historicoServicosResumo');
    try {
        const response = await fetch(`${API_URL}/dirigentes/historico-servicos/${tipoCadastro}/${usuarioId}`, { headers: getHeaders() });
        if (!response.ok) throw new Error('Erro ao carregar histórico');
        const servicos = await response.json();
        celula.innerHTML = servicos.length
            ? `<ul class="mb-0">${servicos.map(servico => `<li>${escapeHtml(servico)}</li>`).join('')}</ul>`
            : '<span class="text-muted">Nenhum evento encerrado</span>';
    } catch (err) {
        celula.textContent = 'Não foi possível carregar';
        console.error(err);
    }
}

async function excluirEvento(eventoId) {
    if (!confirm('Tem certeza que deseja excluir este evento?')) return;

    try {
        const response = await fetch(`${API_URL}/dirigentes/eventos/${eventoId}`, {
            method: 'DELETE',
            headers: getHeaders()
        });

        if (response.ok) {
            mostrarAlerta('alertaDirigentes', 'Evento excluido com sucesso!', 'success');
            carregarEventos();
        } else {
            const erro = await response.json();
            mostrarAlerta('alertaDirigentes', erro.erro || 'Erro ao excluir evento', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao excluir evento', 'danger');
        console.error(err);
    }
}

function renderizarCarografo(usuarios) {
    const painel = document.getElementById('painelCarografo');
    if (!painel) return;

    if (!usuarios || usuarios.length === 0) {
        painel.innerHTML = '<div class="alert alert-info">Nenhum usuário cadastrado.</div>';
        return;
    }

    const usuariosOrdenados = [...usuarios].sort(ordenarPessoaCarografo);

    painel.innerHTML = usuariosOrdenados.map(u => {
        const nome = escapeHtml(u.nome_completo || '');
        const movimentoOrigem = escapeHtml(u.movimento_origem || '-');
        const anoEncontro = escapeHtml(u.ano_encontro || '-');
        const telefone = escapeHtml(u.telefone || '-');
        const observacao = String(u.observacao || '').trim();
        const observacaoHtml = observacao
            ? `<div class="carografo-observacao">${escapeHtml(observacao)}</div>`
            : '';
        const paroquiaValor = obterParoquiaPessoa(u);
        const equipeAtual = escapeHtml(u.equipe || 'SEM EQUIPE');
        const statusBadge = obterStatusBadge(u.status);
        const icones = [
            u.toca_instrumento === 'sim'
                ? '<span class="carografo-icone" title="Toca instrumento"><i class="fa-solid fa-guitar"></i></span>'
                : '',
            u.canta === 'sim'
                ? '<span class="carografo-icone" title="Canta"><i class="fa-solid fa-microphone"></i></span>'
                : ''
        ].join('');
        const destaqueMusical = u.toca_instrumento === 'sim' || u.canta === 'sim';
        const tipoCadastroResumo = u.origem_cadastro === 'externo' ? 'externo' : 'usuario';
        const idResumo = Number(u.id);
        const fotoHtml = renderizarFotoLazyDirigente(u, 72, 'carografo-foto');
        const logoParoquia = tipoCadastroResumo === 'externo' ? null : obterLogoParoquia(paroquiaValor);
        const logoParoquiaHtml = logoParoquia
            ? `<img src="${logoParoquia.src}" alt="${logoParoquia.alt}" class="carografo-paroquia-logo">`
            : '';
        const removidoDoEncontro = pessoaRemovidaDoEncontro(u);
        const pessoaImpedidaServir = Number(u.pessoa_impedida_servir || 0) === 1;
        const motivoImpedimentoCard = pessoaImpedidaServir
            ? `<div class="carografo-motivo-impedimento"><strong>Motivo:</strong> ${escapeHtml(formatarMotivoImpedimentoServirCard(u.pessoa_impedida_motivos))}</div>`
            : '';
        const coordenador = u.perfil === 'coordenador';
        const listaEspera = Number(u.lista_espera || 0) === 1;
        const classesCard = [
            'carografo-item',
            destaqueMusical ? 'carografo-item-musical' : '',
            coordenador ? 'carografo-item-coordenador' : '',
            listaEspera ? 'carografo-item-lista-espera' : '',
            removidoDoEncontro ? 'carografo-item-removido' : '',
            pessoaImpedidaServir ? 'carografo-item-impedido' : ''
        ].filter(Boolean).join(' ');

        return `
            <div class="${classesCard}" role="button" tabindex="0" title="Clique para abrir o resumo" onclick="abrirModalResumoUsuário(${idResumo}, '${tipoCadastroResumo}')" onkeydown="if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); abrirModalResumoUsuário(${idResumo}, '${tipoCadastroResumo}'); }">
                <div class="carografo-foto-coluna">
                    ${fotoHtml}
                    ${logoParoquiaHtml}
                </div>
                <div class="carografo-info">
                    <div class="carografo-topo">
                        <strong>${nome}</strong>
                        <div class="carografo-icones">${icones}</div>
                    </div>
                    <div class="carografo-linha">${movimentoOrigem} - ${anoEncontro}</div>
                    <div class="carografo-linha">${telefone}</div>
                    ${observacaoHtml}
                    <div class="carografo-equipe">Equipe: ${equipeAtual}</div>
                    ${motivoImpedimentoCard}
                    <div class="carografo-status">${statusBadge}</div>
                </div>
            </div>
        `;
    }).join('');
    observarFotosLazy(painel);
}

function ordenarPessoaCarografo(a, b) {
    const nomeA = a.nome_completo || a.nome_cracha || '';
    const nomeB = b.nome_completo || b.nome_cracha || '';
    return nomeA.localeCompare(nomeB, 'pt-BR', { sensitivity: 'base' });
}

function obterPessoasCarografo() {
    const normalizarNome = valor => String(valor || '').normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toUpperCase();
    const extrairTelefones = valor => String(valor || '').split('|')
        .map(parte => parte.replace(/\D/g, ''))
        .map(numero => numero.length === 10 ? numero.slice(0, 2) + '9' + numero.slice(2) : numero)
        .filter(numero => /^\d{11}$/.test(numero));
    const mesmoCadastro = (usuario, pessoa) => {
        const cpfUsuario = String(usuario.cpf || '').replace(/\D/g, '');
        const cpfPessoa = String(pessoa.cpf || '').replace(/\D/g, '');
        if (cpfUsuario && cpfPessoa) return cpfUsuario === cpfPessoa;
        const nome = normalizarNome(usuario.nome_completo);
        if (!nome || nome !== normalizarNome(pessoa.nome_completo)) return false;
        const telefones = extrairTelefones(usuario.telefone);
        return extrairTelefones(pessoa.telefone).some(numero => telefones.includes(numero));
    };
    // O externo convertido permanece no banco para preservar pagamentos e presen?as.
    return [
        ...usuariosCache,
        ...pessoasExternasCache
            .filter(pessoa => !usuariosCache.some(usuario => mesmoCadastro(usuario, pessoa)))
            .map(pessoa => ({
                ...pessoa,
                perfil: pessoa.perfil || 'sem_cadastro',
                origem_cadastro: 'externo'
            }))
    ];
}

function pessoaSemEquipe(pessoa) {
    return normalizarTextoFiltro(pessoa?.equipe || '') === 'SEM EQUIPE';
}

function pessoaRemovidaDoEncontro(pessoa) {
    return pessoaSemEquipe(pessoa) && ['negou', 'desistiu'].includes(pessoa?.status);
}

function configurarFiltrosCarografo() {
    ['filtroCarografoEquipe', 'filtroCarografoMovimento', 'filtroCarografoMusical', 'filtroCarografoParoquia', 'filtroCarografoStatus'].forEach((id) => {
        document.getElementById(id)?.addEventListener('change', aplicarFiltrosCarografo);
    });
    document.getElementById('filtroCarografoNome')?.addEventListener('input', aplicarFiltrosCarografo);

    document.getElementById('limparFiltrosCarografo')?.addEventListener('click', () => {
        document.getElementById('filtroCarografoNome').value = '';
        document.getElementById('filtroCarografoParoquia').value = '';
        document.getElementById('filtroCarografoEquipe').value = '';
        document.getElementById('filtroCarografoMovimento').value = '';
        document.getElementById('filtroCarografoMusical').value = '';
        document.getElementById('filtroCarografoStatus').value = '';
        aplicarFiltrosCarografo();
    });

    document.getElementById('baixarRelatorioCarografo')?.addEventListener('click', () => abrirModalStatusDownloadCarografo('excel'));
    document.getElementById('baixarCarografoPdf')?.addEventListener('click', () => abrirModalStatusDownloadCarografo('pdf'));
    document.getElementById('btnConfirmarDownloadCarografo')?.addEventListener('click', confirmarDownloadCarografo);
}

function configurarAtualizacaoCarografoTempoReal() {
    document.querySelectorAll('[data-bs-toggle="tab"][href="#carografo"]').forEach((aba) => {
        aba.addEventListener('shown.bs.tab', () => {
            atualizarCarografoTempoReal();
            iniciarAtualizacaoCarografoTempoReal();
        });
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            pararAtualizacaoCarografoTempoReal();
            return;
        }

        if (carografoEstaAberto()) {
            atualizarCarografoTempoReal();
            iniciarAtualizacaoCarografoTempoReal();
        }
    });

    if (carografoEstaAberto()) {
        iniciarAtualizacaoCarografoTempoReal();
    }
}

function configurarAtualizacaoAbasDirigenteTempoReal() {
    ABAS_DIRIGENTE_TEMPO_REAL.forEach((idAba) => {
        document.querySelectorAll(`[data-bs-toggle="tab"][href="#${idAba}"]`).forEach((aba) => {
            aba.addEventListener('shown.bs.tab', () => {
                atualizarAbaDirigenteTempoReal(idAba);
                iniciarAtualizacaoAbaDirigenteTempoReal();
            });
        });
    });

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            pararAtualizacaoAbaDirigenteTempoReal();
            return;
        }

        const idAba = obterAbaDirigenteTempoRealAberta();
        if (idAba) {
            atualizarAbaDirigenteTempoReal(idAba);
            iniciarAtualizacaoAbaDirigenteTempoReal();
        }
    });

    if (obterAbaDirigenteTempoRealAberta()) {
        iniciarAtualizacaoAbaDirigenteTempoReal();
    }
}

function obterAbaDirigenteTempoRealAberta() {
    return ABAS_DIRIGENTE_TEMPO_REAL.find((idAba) => {
        const aba = document.getElementById(idAba);
        return aba && aba.classList.contains('active') && aba.classList.contains('show');
    }) || '';
}

function iniciarAtualizacaoAbaDirigenteTempoReal() {
    if (intervaloAtualizacaoAbaDirigente || !obterAbaDirigenteTempoRealAberta() || document.hidden) return;

    intervaloAtualizacaoAbaDirigente = setInterval(() => {
        const idAba = obterAbaDirigenteTempoRealAberta();
        if (!idAba || document.hidden) {
            pararAtualizacaoAbaDirigenteTempoReal();
            return;
        }

        atualizarAbaDirigenteTempoReal(idAba);
    }, INTERVALO_ATUALIZACAO_ABAS_DIRIGENTE_MS);
}

function pararAtualizacaoAbaDirigenteTempoReal() {
    if (!intervaloAtualizacaoAbaDirigente) return;
    clearInterval(intervaloAtualizacaoAbaDirigente);
    intervaloAtualizacaoAbaDirigente = null;
}

async function atualizarAbaDirigenteTempoReal(idAba) {
    if (atualizacaoAbaDirigenteEmAndamento || document.hidden) return;

    atualizacaoAbaDirigenteEmAndamento = true;
    try {
        if (idAba === 'relatorio') {
            await carregarRelatorio();
        } else if (idAba === 'situacao') {
            await carregarSituacao();
        } else if (idAba === 'acompanhamentoFaltas') {
            await carregarAcompanhamentoFaltas();
        }
    } finally {
        atualizacaoAbaDirigenteEmAndamento = false;
    }
}

function carografoEstaAberto() {
    const aba = document.getElementById('carografo');
    return Boolean(aba && aba.classList.contains('active') && aba.classList.contains('show'));
}

function iniciarAtualizacaoCarografoTempoReal() {
    if (intervaloAtualizacaoCarografo || !carografoEstaAberto() || document.hidden) return;

    intervaloAtualizacaoCarografo = setInterval(() => {
        if (!carografoEstaAberto() || document.hidden) {
            pararAtualizacaoCarografoTempoReal();
            return;
        }

        atualizarCarografoTempoReal();
    }, INTERVALO_ATUALIZACAO_CAROGRAFO_MS);
}

function pararAtualizacaoCarografoTempoReal() {
    if (!intervaloAtualizacaoCarografo) return;
    clearInterval(intervaloAtualizacaoCarografo);
    intervaloAtualizacaoCarografo = null;
}

async function atualizarCarografoTempoReal() {
    if (atualizacaoCarografoEmAndamento || !carografoEstaAberto() || document.hidden) return;

    atualizacaoCarografoEmAndamento = true;
    try {
        const [responseUsuarios, responseExternos] = await Promise.all([
            fetch(`${API_URL}/dirigentes/usuarios`, { headers: getHeaders() }),
            fetch(`${API_URL}/dirigentes/pessoas-externas`, { headers: getHeaders() })
        ]);

        if (!responseUsuarios.ok || !responseExternos.ok) return;

        const [usuarios, pessoas] = await Promise.all([
            responseUsuarios.json(),
            responseExternos.json()
        ]);

        usuariosCache = (Array.isArray(usuarios) ? usuarios : [])
            .map(aplicarFallbackParóquiaPessoa)
            .sort(ordenarUsuarioPorNome);
        pessoasExternasCache = (Array.isArray(pessoas) ? pessoas : []).sort(ordenarUsuarioPorNome);

        aplicarFiltrosCarografo();
    } catch (err) {
        console.error('Erro ao atualizar carógrafo em tempo real', err);
    } finally {
        atualizacaoCarografoEmAndamento = false;
    }
}

let tipoDownloadCarografoPendente = null;

function abrirModalStatusDownloadCarografo(tipo) {
    tipoDownloadCarografoPendente = tipo;
    const statusConfirmado = document.getElementById('statusDownloadCarografoConfirmado');
    if (statusConfirmado) statusConfirmado.checked = true;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalStatusDownloadCarografo')).show();
}

function confirmarDownloadCarografo() {
    const status = document.querySelector('input[name="statusDownloadCarografo"]:checked')?.value || 'confirmado';
    const tipo = tipoDownloadCarografoPendente;
    tipoDownloadCarografoPendente = null;
    bootstrap.Modal.getInstance(document.getElementById('modalStatusDownloadCarografo'))?.hide();

    if (tipo === 'excel') {
        baixarRelatorioCarografoExcel(status);
        return;
    }

    if (tipo === 'pdf') {
        baixarCarografoPdf(status);
    }
}

function aplicarFiltrosCarografo() {
    const termoBusca = normalizarTextoFiltro(document.getElementById('filtroCarografoNome')?.value || '');
    const telefoneBusca = normalizarTelefoneFiltro(document.getElementById('filtroCarografoNome')?.value || '');
    const paroquia = document.getElementById('filtroCarografoParoquia')?.value || '';
    const equipe = document.getElementById('filtroCarografoEquipe')?.value || '';
    const movimento = document.getElementById('filtroCarografoMovimento')?.value || '';
    const musical = document.getElementById('filtroCarografoMusical')?.value || '';
    const status = document.getElementById('filtroCarografoStatus')?.value || '';
    const todasPessoas = obterPessoasCarografo();
    const pessoas = todasPessoas.filter((pessoa) => {
        const toca = pessoa.toca_instrumento === 'sim';
        const canta = pessoa.canta === 'sim';
        const nomePessoa = normalizarTextoFiltro(`${pessoa.nome_completo || ''} ${pessoa.nome_cracha || ''}`);
        const telefonePessoa = normalizarTelefoneFiltro(pessoa.telefone || '');
        const statusPessoa = pessoa.status || 'pendente';

        if (termoBusca && !nomePessoa.includes(termoBusca) && !(telefoneBusca && telefonePessoa.includes(telefoneBusca))) return false;
        if (paroquia && !pessoaPertenceParoquiaFiltro(pessoa, paroquia)) return false;
        if (equipe && (pessoa.equipe || 'SEM EQUIPE') !== equipe) return false;
        if (movimento && pessoa.movimento_origem !== movimento) return false;
        if (status && statusPessoa !== status) return false;
        if (musical === 'canta' && !canta) return false;
        if (musical === 'toca' && !toca) return false;
        if (musical === 'canta_toca' && (!canta || !toca)) return false;
        if (musical === 'canta_ou_toca' && (!canta && !toca)) return false;

        return true;
    });

    atualizarTotalCarografo(pessoas.length, todasPessoas.length);
    renderizarCarografo(pessoas);
}

function atualizarTotalCarografo(totalFiltrado, totalGeral) {
    const painelTotal = document.getElementById('totalCarografo');
    if (!painelTotal) return;

    const existeFiltroAtivo = [
        document.getElementById('filtroCarografoNome')?.value || '',
        document.getElementById('filtroCarografoParoquia')?.value || '',
        document.getElementById('filtroCarografoEquipe')?.value || '',
        document.getElementById('filtroCarografoMovimento')?.value || '',
        document.getElementById('filtroCarografoMusical')?.value || '',
        document.getElementById('filtroCarografoStatus')?.value || ''
    ].some(valor => String(valor).trim());

    painelTotal.innerHTML = existeFiltroAtivo
        ? `Total exibido: <span>${totalFiltrado}</span> de <span>${totalGeral}</span> usuarios`
        : `Total de usuarios inseridos: <span>${totalGeral}</span>`;
}

function pessoaPertenceParoquiaFiltro(pessoa, filtro) {
    const paroquia = normalizarTextoFiltro(obterParoquiaPessoa(pessoa));
    const filtroNormalizado = normalizarTextoFiltro(filtro);
    const paroquiasPadraoNormalizadas = PAROQUIAS_PADRAO.map(normalizarTextoFiltro);

    if (filtroNormalizado === 'OUTRAS') {
        return paroquia && !paroquiasPadraoNormalizadas.includes(paroquia);
    }

    return paroquia === filtroNormalizado;
}

function pertenceNossaSenhoraDaGuia(paroquia) {
    return normalizarTextoFiltro(paroquia) === normalizarTextoFiltro('NOSSA SENHORA DA GUIA');
}

function pertenceSaoPedroESaoPaulo(paroquia) {
    return normalizarTextoFiltro(paroquia) === normalizarTextoFiltro('SAO PEDRO E SAO PAULO');
}

function obterLogoParoquia(paroquia) {
    if (pertenceNossaSenhoraDaGuia(paroquia)) {
        return {
            src: 'assets/logo-nossa-senhora-guia.png',
            alt: 'Paróquia de Nossa Senhora da Guia'
        };
    }

    if (pertenceSaoPedroESaoPaulo(paroquia)) {
        return {
            src: 'assets/logo-sao-pedro-sao-paulo.png',
            alt: 'Paróquia São Pedro e São Paulo'
        };
    }

    return null;
}

function normalizarTextoFiltro(valor) {
    return String(valor || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .trim();
}

function normalizarTelefoneFiltro(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function obterPessoasDownloadCarografo(statusDownload) {
    const statusPermitidos = statusDownload === 'pendente'
        ? ['confirmado', 'pendente']
        : ['confirmado'];

    return obterPessoasCarografo().filter((pessoa) => {
        const statusPessoa = pessoa.status || 'pendente';
        return statusPermitidos.includes(statusPessoa) && !pessoaSemEquipe(pessoa);
    });
}

function obterTextoStatusDownloadCarografo(statusDownload) {
    return statusDownload === 'pendente' ? 'confirmados ou pendentes' : 'confirmados';
}

function formatarAdicionadoPorCarografo(pessoa) {
    const nome = String(pessoa.adicionado_por_nome || '').trim();
    const data = formatarDataHoraCarografo(pessoa.adicionado_por_data);
    if (nome && data) return `${nome} - ${data}`;
    return nome || data || '';
}

function formatarDataHoraCarografo(valor) {
    if (!valor) return '';

    const texto = String(valor).trim();
    const match = texto.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    if (match) {
        const data = `${match[3]}/${match[2]}/${match[1]}`;
        return match[4] ? `${data} ${match[4]}:${match[5]}` : data;
    }

    const data = new Date(texto);
    if (Number.isNaN(data.getTime())) return texto;

    return data.toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function baixarRelatorioCarografoExcel(statusDownload = 'confirmado') {
    if (typeof XLSX === 'undefined') {
        mostrarAlerta('alertaDirigentes', 'Biblioteca de Excel não carregada. Verifique a internet e tente novamente.', 'warning');
        return;
    }

    const pessoas = obterPessoasDownloadCarografo(statusDownload);
    if (!pessoas.length) {
        mostrarAlerta('alertaDirigentes', `Nenhum usuário ${obterTextoStatusDownloadCarografo(statusDownload)} para exportar.`, 'warning');
        return;
    }

    const workbook = XLSX.utils.book_new();
    const equipes = Array.from(new Set(pessoas.map(pessoa => pessoa.equipe || 'SEM EQUIPE')))
        .sort((a, b) => {
            if (a === 'SEM EQUIPE') return -1;
            if (b === 'SEM EQUIPE') return 1;
            return a.localeCompare(b, 'pt-BR');
        });

    equipes.forEach((equipe) => {
        const linhas = pessoas
            .filter(pessoa => (pessoa.equipe || 'SEM EQUIPE') === equipe)
            .sort(ordenarPorPerfilRelatorio)
            .map(pessoa => ({
                'Nome completo': pessoa.nome_completo || '',
                'Nome do crachá': pessoa.nome_cracha || '',
                'Movimento de origem': pessoa.movimento_origem || '',
                'Telefone para contato': pessoa.telefone || '',
                'Perfil de acesso': formatarPerfilAcesso(pessoa.perfil),
                'adicionado por:': formatarAdicionadoPorCarografo(pessoa)
            }));

        const worksheet = XLSX.utils.json_to_sheet(linhas, {
            header: [
                'Nome completo',
                'Nome do crachá',
                'Movimento de origem',
                'Telefone para contato',
                'Perfil de acesso',
                'adicionado por:'
            ]
        });
        worksheet['!cols'] = [
            { wch: 34 },
            { wch: 24 },
            { wch: 20 },
            { wch: 22 },
            { wch: 18 },
            { wch: 34 }
        ];

        XLSX.utils.book_append_sheet(workbook, worksheet, nomeAbaExcel(equipe, workbook.SheetNames));
    });

    const data = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `relatorio-carografo-${data}.xlsx`);
}

function baixarCarografoPdf(statusDownload = 'confirmado') {
    const pessoas = obterPessoasDownloadCarografo(statusDownload);
    if (!pessoas.length) {
        mostrarAlerta('alertaDirigentes', `Nenhum usuario ${obterTextoStatusDownloadCarografo(statusDownload)} para exportar.`, 'warning');
        return;
    }

    const janela = window.open('', '_blank');
    if (!janela) {
        mostrarAlerta('alertaDirigentes', 'Permita pop-ups para gerar o PDF do carografo.', 'warning');
        return;
    }

    const equipes = Array.from(new Set(pessoas.map(pessoa => pessoa.equipe || 'SEM EQUIPE')))
        .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
    const paginas = equipes.flatMap((equipe) => {
        const pessoasEquipe = pessoas
            .filter(pessoa => (pessoa.equipe || 'SEM EQUIPE') === equipe)
            .sort(ordenarPessoaCarografoPdf);

        return dividirEmBlocosCarografoPdf(pessoasEquipe, 16).map((grupo) => `
            <section class="pagina-equipe">
                <header>
                    <h1>${escapeHtml(equipe)}</h1>
                </header>
                <main class="grade-carografo">${grupo.map(renderizarCardCarografoPdf).join('')}</main>
            </section>
        `);
    }).join('');

    janela.document.open();
    janela.document.write(`<!doctype html>
<html lang="pt-BR">
<head>
    <meta charset="UTF-8">
    <title>Carografo</title>
    <style>
        * { box-sizing: border-box; }
        body {
            margin: 0;
            background: #eef1f5;
            color: #111827;
            font-family: Arial, Helvetica, sans-serif;
        }
        .barra-acoes {
            display: flex;
            justify-content: center;
            gap: 8px;
            padding: 12px;
            background: #ffffff;
            border-bottom: 1px solid #d6dde8;
            position: sticky;
            top: 0;
            z-index: 2;
        }
        .barra-acoes button {
            border: 0;
            border-radius: 6px;
            padding: 9px 14px;
            background: #1d4ed8;
            color: #ffffff;
            font-weight: 700;
            cursor: pointer;
        }
        .pagina-equipe {
            width: 210mm;
            min-height: 297mm;
            margin: 12px auto;
            padding: 10mm;
            background: #ffffff;
            page-break-after: always;
        }
        .pagina-equipe:last-child { page-break-after: auto; }
        header {
            text-align: center;
            margin-bottom: 7mm;
        }
        h1 {
            margin: 0;
            font-size: 22px;
            line-height: 1.2;
            text-transform: uppercase;
        }
        .grade-carografo {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            grid-auto-rows: 61mm;
            gap: 4mm;
            align-items: stretch;
        }
        .card-carografo {
            border: 1px solid #cfd6e3;
            border-radius: 6px;
            padding: 2.4mm;
            overflow: hidden;
            background-color: #dbeafe;
            break-inside: avoid;
            page-break-inside: avoid;
            text-align: center;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
        }
        .card-carografo-coordenador {
            background-color: #60a5fa;
            border-color: #2563eb;
        }
        .card-carografo-lista-espera {
            background-color: #fdba74;
            border-color: #ea580c;
        }
        .foto {
            width: 34mm;
            height: 34mm;
            object-fit: cover;
            border-radius: 6px;
            display: block;
            margin: 0 auto 2.4mm;
            background: #d1d5db;
        }
        .foto-placeholder {
            width: 34mm;
            height: 34mm;
            border-radius: 6px;
            margin: 0 auto 2.4mm;
            background: #d1d5db;
            color: #4b5563;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 18px;
            font-weight: 700;
        }
        .nome {
            min-height: 8mm;
            font-size: 13px;
            line-height: 1.15;
            font-weight: 700;
            text-transform: uppercase;
            overflow-wrap: anywhere;
        }
        .linha {
            margin-top: 1.8mm;
            font-size: 11.5px;
            line-height: 1.25;
            overflow-wrap: anywhere;
        }
        .contatos-casal {
            margin-top: 1.2mm;
            font-size: 10.8px;
            line-height: 1.15;
        }
        .movimento-origem {
            margin-top: 1.2mm;
            font-weight: 700;
        }
        @media print {
            body { background: #ffffff; }
            .barra-acoes { display: none; }
            .pagina-equipe {
                margin: 0;
                box-shadow: none;
                width: auto;
                min-height: auto;
            }
            @page { size: A4 portrait; margin: 0; }
        }
    </style>
</head>
<body>
    <div class="barra-acoes">
        <button type="button" onclick="window.print()">Baixar PDF</button>
    </div>
    ${paginas}
</body>
</html>`);
    janela.document.close();
    janela.focus();
    setTimeout(() => janela.print(), 700);
}

function renderizarCardCarografoPdf(pessoa) {
    const nomeCracha = pessoa.nome_cracha || pessoa.nome_completo || '-';
    const telefone = formatarTelefoneCarografoPdf(pessoa.telefone || '-');
    const movimento = pessoa.movimento_origem || '-';
    const classeCoordenador = pessoa.perfil === 'coordenador' ? ' card-carografo-coordenador' : '';
    const classeListaEspera = Number(pessoa.lista_espera || 0) === 1 ? ' card-carografo-lista-espera' : '';
    const foto = pessoa.foto_perfil
        ? `<img class="foto" src="${escapeAttr(sanitizarImagemPerfil(pessoa.foto_perfil))}" alt="Foto de ${escapeAttr(nomeCracha)}">`
        : '<div class="foto-placeholder">-</div>';

    return `
        <article class="card-carografo${classeCoordenador}${classeListaEspera}">
            ${foto}
            <div class="nome">${escapeHtml(nomeCracha)}</div>
            ${telefone}
            <div class="linha movimento-origem">${escapeHtml(movimento)}</div>
        </article>
    `;
}

function formatarTelefoneCarografoPdf(telefone) {
    const texto = String(telefone || '').trim();
    const esposa = texto.match(/Esposa:\s*([^|]+)/i)?.[1]?.trim() || '';
    const marido = texto.match(/Marido:\s*(.+)$/i)?.[1]?.trim() || '';

    if (esposa || marido) {
        const linhas = [
            marido ? `Marido: ${escapeHtml(formatarNumeroCarografoPdf(marido))}` : '',
            esposa ? `Esposa: ${escapeHtml(formatarNumeroCarografoPdf(esposa))}` : ''
        ].filter(Boolean);
        return `<div class="linha contatos-casal">${linhas.join('<br>')}</div>`;
    }

    return `<div class="linha">${escapeHtml(formatarNumeroCarografoPdf(texto) || '-')}</div>`;
}

function formatarNumeroCarografoPdf(telefone) {
    const numeros = String(telefone || '').replace(/\D/g, '').replace(/^55/, '');
    if (numeros.length === 11 && numeros.startsWith('83')) {
        const semDdd = numeros.slice(2);
        return `${semDdd.slice(0, 1)} ${semDdd.slice(1, 5)}-${semDdd.slice(5)}`;
    }

    return String(telefone || '').trim();
}

function dividirEmBlocosCarografoPdf(lista, tamanho) {
    const blocos = [];
    for (let indice = 0; indice < lista.length; indice += tamanho) {
        blocos.push(lista.slice(indice, indice + tamanho));
    }
    return blocos;
}

function ordenarPessoaCarografoPdf(a, b) {
    const prioridadeA = obterPrioridadeCarografoPdf(a);
    const prioridadeB = obterPrioridadeCarografoPdf(b);

    if (prioridadeA !== prioridadeB) return prioridadeA - prioridadeB;
    return String(a.nome_cracha || a.nome_completo || '').localeCompare(String(b.nome_cracha || b.nome_completo || ''), 'pt-BR', { sensitivity: 'base' });
}

function obterPrioridadeCarografoPdf(pessoa) {
    if (pessoa.perfil !== 'coordenador') return 10;

    const movimento = String(pessoa.movimento_origem || '').toUpperCase();
    if (movimento === 'EJC') return 0;
    if (movimento === 'ECC' || movimento === 'JOVENS EJC CASADOS') return 1;
    if (movimento === 'ECRI') return 2;
    return 3;
}

function ordenarPorPerfilRelatorio(a, b) {
    const prioridade = {
        coordenador: 0,
        equipista: 1,
        equipe_dirigente: 2,
        sem_cadastro: 3
    };
    const prioridadeA = prioridade[a.perfil] ?? 4;
    const prioridadeB = prioridade[b.perfil] ?? 4;

    if (prioridadeA !== prioridadeB) return prioridadeA - prioridadeB;
    return String(a.nome_completo || '').localeCompare(String(b.nome_completo || ''), 'pt-BR');
}

function formatarPerfilAcesso(perfil) {
    const mapa = {
        coordenador: 'Coordenador',
        equipista: 'Equipista',
        equipe_dirigente: 'Dirigente',
        sem_cadastro: 'Sem cadastro'
    };

    return mapa[perfil] || perfil || '';
}

function nomeAbaExcel(nome, existentes) {
    const base = String(nome || 'SEM EQUIPE')
        .replace(/[\\/?*[\]:]/g, ' ')
        .trim()
        .slice(0, 31) || 'SEM EQUIPE';
    let nomeFinal = base;
    let contador = 2;

    while (existentes.includes(nomeFinal)) {
        const sufixo = ` ${contador}`;
        nomeFinal = `${base.slice(0, 31 - sufixo.length)}${sufixo}`;
        contador += 1;
    }

    return nomeFinal;
}

function escapeHtml(valor) {
    return String(valor)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function escapeAttr(valor) {
    return escapeHtml(valor).replace(/`/g, '&#096;');
}

function sanitizarImagemPerfil(src) {
    const valor = String(src || '');
    if (valor.startsWith('data:image/')) return valor;
    if (valor.startsWith('/api/fotos/')) return valor;
    try {
        const url = new URL(valor, window.location.origin);
        if (url.origin === window.location.origin && url.pathname.startsWith('/api/fotos/')) {
            return url.pathname + url.search;
        }
    } catch (err) {
        return '';
    }
    return '';
}

function formatarResponsavelAuditoria(nome, data) {
    const responsavel = String(nome || '').trim() || 'Sem registro';
    const dataFormatada = data ? formatarDataHoraCarografo(data) : '';
    return dataFormatada
        ? `${escapeHtml(responsavel)}<br><small class="text-muted">${escapeHtml(dataFormatada)}</small>`
        : escapeHtml(responsavel);
}

function abrirModalResumoUsuário(usuarioId, tipoCadastro = 'usuario') {
    const usuario = tipoCadastro === 'externo'
        ? pessoasExternasCache.find(u => Number(u.id) === Number(usuarioId))
        : usuariosCache.find(u => Number(u.id) === Number(usuarioId));
    if (!usuario) return;

    const modalEl = document.getElementById('modalFoto');
    const titulo = modalEl.querySelector('.modal-title');
    const corpo = modalEl.querySelector('.modal-body');
    const equipesServidas = normalizarEquipesServidas(usuario.equipes_servidas);
    const equipesHtml = equipesServidas.length
        ? `<ul class="mb-0">${equipesServidas.map(equipe => `<li>${escapeHtml(equipe)}</li>`).join('')}</ul>`
        : '<span class="text-muted">Nenhuma informada</span>';
    const fotoHtml = usuario.foto_perfil
        ? `<img src="${usuario.foto_perfil}" alt="Foto de ${escapeHtml(usuario.nome_completo || '')}" class="mb-3" style="width:160px; height:160px; border-radius:50%; object-fit:cover; cursor:pointer;" title="Clique para ampliar" onclick="abrirModalFotoGrande('${usuario.foto_perfil}')">`
        : '<div class="mx-auto mb-3" style="width:160px; height:160px; border-radius:50%; background:#ddd; display:flex; align-items:center; justify-content:center;">-</div>';
    const pessoaImpedidaServir = Number(usuario.pessoa_impedida_servir || 0) === 1;
    const usuarioListaEspera = Number(usuario.lista_espera || 0) === 1;
    const usuarioCoordenador = usuario.perfil === 'coordenador';
    const checkboxCoordenadorHtml = `
        <div class="form-check mb-3">
            <input class="form-check-input" type="checkbox" id="perfilCoordenadorResumo" ${usuarioCoordenador ? 'checked' : ''} onchange="atualizarPerfilCoordenadorResumo(${Number(usuario.id)}, this, '${tipoCadastro}')">
            <label class="form-check-label" for="perfilCoordenadorResumo">Coordenador</label>
        </div>
    `;
    const motivosImpedimentoHtml = renderizarMotivosImpedimentoServir(usuario.pessoa_impedida_motivos);

    titulo.textContent = 'Resumo do Usuário';
    corpo.className = 'modal-body';
    corpo.innerHTML = `
        <div class="text-center">
            ${fotoHtml}
            <h5 class="mb-1">${escapeHtml(usuario.nome_completo || '-')}</h5>
            <p class="text-muted mb-3">${escapeHtml(usuario.nome_cracha || '')}</p>
        </div>
        <table class="table table-sm">
            <tbody>
                <tr><th>Telefone</th><td>${escapeHtml(usuario.telefone || '-')}</td></tr>
                <tr><th>Paróquia</th><td>${escapeHtml(obterParoquiaPessoa(usuario) || '-')}</td></tr>
                <tr><th>Movimento</th><td>${escapeHtml(usuario.movimento_origem || '-')}</td></tr>
                <tr><th>Ano do encontro</th><td>${escapeHtml(usuario.ano_encontro || '-')}</td></tr>
                <tr><th>Equipe atual</th><td>${escapeHtml(usuario.equipe || '-')}</td></tr>
                <tr><th>Toca instrumento?</th><td>${formatarSimNao(usuario.toca_instrumento)}</td></tr>
                <tr><th>Instrumentos</th><td>${escapeHtml(usuario.instrumentos || '-')}</td></tr>
                <tr><th>Canta?</th><td>${formatarSimNao(usuario.canta)}</td></tr>
                <tr><th>Equipes que já serviu</th><td>${equipesHtml}</td></tr>
                <tr><th>Histórico</th><td id="historicoServicosResumo">...</td></tr>
                <tr><th>Incluído por</th><td>${formatarResponsavelAuditoria(usuario.incluido_por_nome || usuario.adicionado_por_nome, usuario.incluido_por_data || usuario.adicionado_por_data)}</td></tr>
                <tr><th>Última edição por</th><td>${formatarResponsavelAuditoria(usuario.ultima_edicao_por_nome, usuario.ultima_edicao_data)}</td></tr>
            </tbody>
        </table>
        <div class="form-check mb-3">
            <input class="form-check-input" type="checkbox" id="pessoaImpedidaServirResumo" ${pessoaImpedidaServir ? 'checked disabled' : ''} onchange="atualizarPessoaImpedidaServir(${Number(usuario.id)}, this, '${tipoCadastro}')">
            <label class="form-check-label" for="pessoaImpedidaServirResumo">Pessoa impedida de servir no encontro</label>
        </div>
        <div class="form-check mb-3">
            <input class="form-check-input" type="checkbox" id="listaEsperaResumo" ${usuarioListaEspera ? 'checked' : ''} onchange="atualizarListaEsperaResumo(${Number(usuario.id)}, this, '${tipoCadastro}')">
            <label class="form-check-label" for="listaEsperaResumo">Adicionar na Lista de Espera</label>
        </div>
        ${checkboxCoordenadorHtml}
        <div id="motivosImpedimentoServirResumoInfo">${motivosImpedimentoHtml}</div>
        <div class="text-end">
            <button type="button" class="btn btn-primary" onclick="abrirModalEscalar(${Number(usuario.id)}, true, '${tipoCadastro}')">Escalar</button>
        </div>
    `;

    new bootstrap.Modal(modalEl).show();
    carregarHistoricoServicosResumo(Number(usuario.id), tipoCadastro);
}

async function atualizarListaEsperaResumo(usuarioId, checkbox, tipoCadastro = 'usuario') {
    const marcado = Boolean(checkbox.checked);
    checkbox.disabled = true;

    try {
        const recurso = tipoCadastro === 'externo' ? 'pessoas-externas' : 'usuarios';
        const response = await fetch(`${API_URL}/dirigentes/${recurso}/${usuarioId}/lista-espera`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({ lista_espera: marcado })
        });
        const data = await response.json();
        if (!response.ok) {
            checkbox.checked = !marcado;
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao atualizar lista de espera.', 'danger');
            return;
        }

        const lista = tipoCadastro === 'externo' ? pessoasExternasCache : usuariosCache;
        const listaAtualizada = lista.map(usuario => Number(usuario.id) === Number(usuarioId)
            ? { ...usuario, lista_espera: data.lista_espera }
            : usuario);
        if (tipoCadastro === 'externo') pessoasExternasCache = listaAtualizada;
        else usuariosCache = listaAtualizada;
        mostrarAlerta('alertaDirigentes', marcado ? 'Pessoa adicionada à lista de espera.' : 'Pessoa removida da lista de espera.', 'success');
    } catch (err) {
        checkbox.checked = !marcado;
        mostrarAlerta('alertaDirigentes', 'Erro ao atualizar lista de espera.', 'danger');
        console.error(err);
    } finally {
        checkbox.disabled = false;
    }
}

async function atualizarPerfilCoordenadorResumo(usuarioId, checkbox, tipoCadastro = 'usuario') {
    const marcado = Boolean(checkbox.checked);
    const lista = tipoCadastro === 'externo' ? pessoasExternasCache : usuariosCache;
    const perfilAnterior = lista.find(usuario => Number(usuario.id) === Number(usuarioId))?.perfil || (tipoCadastro === 'externo' ? 'sem_cadastro' : 'equipista');
    const novoPerfil = marcado ? 'coordenador' : (tipoCadastro === 'externo' ? 'sem_cadastro' : 'equipista');
    checkbox.disabled = true;

    try {
        const url = tipoCadastro === 'externo'
            ? `${API_URL}/dirigentes/pessoas-externas/${usuarioId}/perfil-coordenador`
            : `${API_URL}/dirigentes/${marcado ? 'escalar-coordenador' : 'escalar-equipista'}/${usuarioId}`;
        const response = await fetch(url, {
            method: 'PUT',
            headers: getHeaders(),
            body: tipoCadastro === 'externo' ? JSON.stringify({ coordenador: marcado }) : undefined
        });
        const data = await response.json();

        if (!response.ok) {
            checkbox.checked = perfilAnterior === 'coordenador';
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao atualizar perfil de acesso.', 'danger');
            return;
        }

        if (tipoCadastro === 'externo') {
            pessoasExternasCache = pessoasExternasCache.map(usuario => Number(usuario.id) === Number(usuarioId)
                ? { ...usuario, perfil: novoPerfil }
                : usuario);
        } else {
            usuariosCache = usuariosCache.map(usuario => Number(usuario.id) === Number(usuarioId)
                ? { ...usuario, perfil: novoPerfil }
                : usuario);
        }
        aplicarFiltrosCarografo();
        renderizarTabelaUsuarios();
        mostrarAlerta('alertaDirigentes', marcado ? 'Perfil alterado para coordenador.' : 'Perfil alterado para equipista.', 'success');
    } catch (err) {
        checkbox.checked = perfilAnterior === 'coordenador';
        mostrarAlerta('alertaDirigentes', 'Erro ao atualizar perfil de acesso.', 'danger');
        console.error(err);
    } finally {
        checkbox.disabled = false;
    }
}

async function atualizarPessoaImpedidaServir(usuarioId, checkbox, tipoCadastro = 'usuario') {
    const marcado = Boolean(checkbox.checked);
    if (!marcado) {
        checkbox.checked = true;
        mostrarAlerta('alertaDirigentes', 'Somente a área exclusiva pode desmarcar este impedimento.', 'warning');
        return;
    }

    if (marcado) {
        abrirModalMotivoImpedimentoServir(usuarioId, checkbox, tipoCadastro);
        return;
    }
}

function abrirModalMotivoImpedimentoServir(usuarioId, checkbox, tipoCadastro = 'usuario') {
    const lista = tipoCadastro === 'externo' ? pessoasExternasCache : usuariosCache;
    const usuario = lista.find(item => Number(item.id) === Number(usuarioId)) || {};
    const motivosSalvos = obterMotivosImpedimentoServir(usuario.pessoa_impedida_motivos);
    const modalEl = obterModalMotivoImpedimentoServir();
    const motivos = motivosSalvos.motivos || [];
    const outroMarcado = motivos.includes('Outros');

    modalEl.dataset.confirmado = 'false';
    modalEl.dataset.usuarioId = String(usuarioId);
    modalEl.querySelectorAll('input[name="motivoImpedimentoServir"]').forEach((input) => {
        input.checked = motivos.includes(input.value);
    });
    const outroInput = modalEl.querySelector('#outroMotivoImpedimentoServir');
    const outroCampo = modalEl.querySelector('#campoOutroMotivoImpedimentoServir');
    outroInput.value = motivosSalvos.outro || '';
    outroCampo.style.display = outroMarcado ? 'block' : 'none';

    modalEl.querySelector('#btnSalvarMotivoImpedimentoServir').onclick = () => confirmarMotivoImpedimentoServir(usuarioId, checkbox, modalEl, tipoCadastro);
    modalEl.addEventListener('hidden.bs.modal', () => {
        if (modalEl.dataset.confirmado !== 'true') {
            checkbox.checked = false;
        }
    }, { once: true });

    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

function obterModalMotivoImpedimentoServir() {
    let modalEl = document.getElementById('modalMotivoImpedimentoServir');
    if (modalEl) return modalEl;

    document.body.insertAdjacentHTML('beforeend', `
        <div class="modal fade" id="modalMotivoImpedimentoServir" tabindex="-1">
            <div class="modal-dialog">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Motivo do impedimento</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body">
                        <p class="mb-3">Qual motivo dessa pessoa não poder mais servir nos encontros?</p>
                        <div class="form-check mb-2">
                            <input class="form-check-input" type="checkbox" name="motivoImpedimentoServir" id="motivoSeparacaoCasal" value="Separação do casal">
                            <label class="form-check-label" for="motivoSeparacaoCasal">Separação do casal</label>
                        </div>
                        <div class="form-check mb-2">
                            <input class="form-check-input" type="checkbox" name="motivoImpedimentoServir" id="motivoNaoMovimentos" value="Não faz parte dos movimentos">
                            <label class="form-check-label" for="motivoNaoMovimentos">Não faz parte dos movimentos</label>
                        </div>
                        <div class="form-check mb-2">
                            <input class="form-check-input" type="checkbox" name="motivoImpedimentoServir" id="motivoSemCasamentoIgreja" value="Não tem casamento na Igreja">
                            <label class="form-check-label" for="motivoSemCasamentoIgreja">Não tem casamento na Igreja</label>
                        </div>
                        <div class="form-check mb-3">
                            <input class="form-check-input" type="checkbox" name="motivoImpedimentoServir" id="motivoOutros" value="Outros">
                            <label class="form-check-label" for="motivoOutros">Outros.</label>
                        </div>
                        <div id="campoOutroMotivoImpedimentoServir" style="display:none;">
                            <label class="form-label" for="outroMotivoImpedimentoServir">Informe o motivo</label>
                            <textarea class="form-control" id="outroMotivoImpedimentoServir" rows="3"></textarea>
                        </div>
                        <div class="alert alert-warning mt-3 mb-0" id="alertaMotivoImpedimentoServir" style="display:none;"></div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Cancelar</button>
                        <button type="button" class="btn btn-primary" id="btnSalvarMotivoImpedimentoServir">Salvar</button>
                    </div>
                </div>
            </div>
        </div>
    `);

    modalEl = document.getElementById('modalMotivoImpedimentoServir');
    modalEl.querySelector('#motivoOutros').addEventListener('change', (e) => {
        modalEl.querySelector('#campoOutroMotivoImpedimentoServir').style.display = e.target.checked ? 'block' : 'none';
    });
    return modalEl;
}

async function confirmarMotivoImpedimentoServir(usuarioId, checkbox, modalEl, tipoCadastro = 'usuario') {
    const motivos = Array.from(modalEl.querySelectorAll('input[name="motivoImpedimentoServir"]:checked'))
        .map(input => input.value);
    const outro = modalEl.querySelector('#outroMotivoImpedimentoServir').value.trim();
    const alerta = modalEl.querySelector('#alertaMotivoImpedimentoServir');

    if (!motivos.length) {
        alerta.textContent = 'Selecione ao menos um motivo.';
        alerta.style.display = 'block';
        return;
    }

    if (motivos.includes('Outros') && !outro) {
        alerta.textContent = 'Informe o motivo em Outros.';
        alerta.style.display = 'block';
        return;
    }

    alerta.style.display = 'none';
    const sucesso = await salvarPessoaImpedidaServir(usuarioId, checkbox, {
        pessoa_impedida_servir: true,
        motivos_impedimento_servir: motivos,
        outro_motivo_impedimento_servir: outro
    }, tipoCadastro);

    if (sucesso) {
        modalEl.dataset.confirmado = 'true';
        bootstrap.Modal.getInstance(modalEl)?.hide();
    }
}

async function salvarPessoaImpedidaServir(usuarioId, checkbox, payload, tipoCadastro = 'usuario') {
    const marcado = Boolean(payload.pessoa_impedida_servir);
    checkbox.disabled = true;

    try {
        const url = tipoCadastro === 'externo'
            ? `${API_URL}/dirigentes/pessoas-externas/${usuarioId}/impedimento-servir`
            : `${API_URL}/dirigentes/usuarios/${usuarioId}/impedimento-servir`;
        const response = await fetch(url, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify(payload)
        });
        const data = await response.json();

        if (!response.ok) {
            checkbox.checked = !marcado;
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao atualizar informação.', 'danger');
            return false;
        }

        if (tipoCadastro === 'externo') {
            pessoasExternasCache = pessoasExternasCache.map(usuario => Number(usuario.id) === Number(usuarioId)
                ? { ...usuario, pessoa_impedida_servir: data.pessoa_impedida_servir, pessoa_impedida_motivos: data.pessoa_impedida_motivos }
                : usuario);
        } else {
            usuariosCache = usuariosCache.map(usuario => Number(usuario.id) === Number(usuarioId)
                ? { ...usuario, pessoa_impedida_servir: data.pessoa_impedida_servir, pessoa_impedida_motivos: data.pessoa_impedida_motivos }
                : usuario);
        }
        checkbox.checked = marcado;
        const info = document.getElementById('motivosImpedimentoServirResumoInfo');
        if (info) {
            info.innerHTML = renderizarMotivosImpedimentoServir(data.pessoa_impedida_motivos);
        }
        mostrarAlerta('alertaDirigentes', 'Informação atualizada com sucesso!', 'success');
        return true;
    } catch (err) {
        checkbox.checked = !marcado;
        mostrarAlerta('alertaDirigentes', 'Erro ao atualizar informação.', 'danger');
        console.error(err);
        return false;
    } finally {
        checkbox.disabled = marcado;
    }
}

function obterMotivosImpedimentoServir(valor) {
    if (!valor) return { motivos: [], outro: '' };
    if (typeof valor === 'object') {
        return {
            motivos: Array.isArray(valor.motivos) ? valor.motivos : [],
            outro: valor.outro || '',
            cadastrado_por_nome: valor.cadastrado_por_nome || ''
        };
    }

    try {
        const dados = JSON.parse(valor);
        return {
            motivos: Array.isArray(dados.motivos) ? dados.motivos : [],
            outro: dados.outro || '',
            cadastrado_por_nome: dados.cadastrado_por_nome || ''
        };
    } catch (err) {
        return { motivos: [], outro: '' };
    }
}

function renderizarMotivosImpedimentoServir(valor) {
    const dados = obterMotivosImpedimentoServir(valor);
    if (!dados.motivos.length && !dados.outro && !dados.cadastrado_por_nome) return '';

    const motivos = [...dados.motivos];
    if (dados.outro && motivos.includes('Outros')) {
        motivos[motivos.indexOf('Outros')] = `Outros: ${dados.outro}`;
    }

    return `
        <div class="border-top pt-2 mb-3 small">
            <div><strong>Motivo:</strong> ${escapeHtml(motivos.join(', ') || '-')}</div>
            <div><strong>Cadastrado por:</strong> ${escapeHtml(dados.cadastrado_por_nome || '-')}</div>
        </div>
    `;
}

function formatarMotivoImpedimentoServirCard(valor) {
    const dados = obterMotivosImpedimentoServir(valor);
    const motivos = [...dados.motivos];
    if (dados.outro && motivos.includes('Outros')) {
        motivos[motivos.indexOf('Outros')] = `Outros: ${dados.outro}`;
    }
    return motivos.join(', ') || '-';
}

function abrirModalFotoGrande(fotoSrc) {
    const modalEl = document.getElementById('modalFotoGrande');
    document.getElementById('fotoGrandeImagem').src = fotoSrc;
    new bootstrap.Modal(modalEl).show();
}

function normalizarEquipesServidas(valor) {
    if (Array.isArray(valor)) return valor;

    if (typeof valor === 'string' && valor.trim()) {
        try {
            const lista = JSON.parse(valor);
            return Array.isArray(lista) ? lista : [];
        } catch (err) {
            return [];
        }
    }

    return [];
}

function formatarSimNao(valor) {
    if (valor === 'sim') return 'Sim';
    if (valor === 'nao') return 'Não';
    return '-';
}

function obterStatusBadge(status) {
    const mapa = {
        confirmado: '<span class="badge bg-success">Confirmado</span>',
        pendente: '<span class="badge bg-warning">Pendente</span>',
        ressarcido: '<span class="badge bg-secondary">Ressarcido</span>',
        estornado: '<span class="badge bg-secondary">Estornado</span>',
        cancelado: '<span class="badge bg-secondary">Cancelado</span>',
        contato_errado: '<span class="badge bg-dark">Contato errado</span>',
        negou: '<span class="badge bg-danger">Negou</span>',
        desistiu: '<span class="badge bg-secondary">Desistiu</span>'
    };

    return mapa[status] || `<span class="badge bg-secondary">${escapeHtml(status || '-')}</span>`;
}

// Carregar situação de pagamentos e blusas
async function carregarSituacao() {
    try {
        const response = await fetch(`${API_URL}/dirigentes/situacao`, {
            headers: getHeaders()
        });
        
        const data = await response.json();
        
        // Cards de situação
        let htmlCards = `
            <div class="row">
                <div class="col-md-3">
                    <div class="card text-white bg-warning">
                        <div class="card-body">
                            <h5>Pagamentos Pendentes</h5>
                            <h2>${data.stats.pagamentosPendentes}</h2>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card text-white bg-success">
                        <div class="card-body">
                            <h5>Pagamentos Confirmados</h5>
                            <h2>${data.stats.pagamentosConfirmados}</h2>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card text-white bg-info">
                        <div class="card-body">
                            <h5>Blusas Pendentes</h5>
                            <h2>${data.stats.blusasPendentes}</h2>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card text-white bg-primary">
                        <div class="card-body">
                            <h5>Blusas Confirmadas</h5>
                            <h2>${data.stats.blusasConfirmadas}</h2>
                        </div>
                    </div>
                </div>
            </div>
        `;
        document.getElementById('cardSituacao').innerHTML = htmlCards;
        
        // Tabela de pagamentos
        let htmlPagamentos = '<table class="table table-sm"><thead><tr><th>Foto</th><th>Usuário</th><th>Tipo</th><th>Valor</th><th>Status</th></tr></thead><tbody>';
        data.pagamentos.forEach(p => {
            const fotoHtml = p.foto_perfil 
                ? `<img src="${escapeAttr(sanitizarImagemPerfil(p.foto_perfil))}" alt="Foto" class="foto-clickable" title="Clique para ampliar" style="width:30px; height:30px; border-radius:50%; object-fit:cover; cursor:pointer;" onclick="abrirModalFotoGrande(this.src)">`
                : `<div style="width:30px; height:30px; border-radius:50%; background:#ccc; display:flex; align-items:center; justify-content:center; font-size:10px;">-</div>`;
            
            const badge = obterStatusBadge(p.status);
            htmlPagamentos += `<tr><td>${fotoHtml}</td><td>${p.nome_completo}</td><td>${p.tipo}</td><td>R$ ${p.valor.toFixed(2)}</td><td>${badge}</td></tr>`;
        });
        htmlPagamentos += '</tbody></table>';
        document.getElementById('tabelaPagamentosSituacao').innerHTML = htmlPagamentos;
        
        // Tabela de blusas
        let htmlBlusas = '<table class="table table-sm"><thead><tr><th>Foto</th><th>Usuário</th><th>Tamanho</th><th>Status</th></tr></thead><tbody>';
        data.blusas.forEach(b => {
            const fotoHtml = b.foto_perfil 
                ? `<img src="${escapeAttr(sanitizarImagemPerfil(b.foto_perfil))}" alt="Foto" class="foto-clickable" title="Clique para ampliar" style="width:30px; height:30px; border-radius:50%; object-fit:cover; cursor:pointer;" onclick="abrirModalFotoGrande(this.src)">`
                : `<div style="width:30px; height:30px; border-radius:50%; background:#ccc; display:flex; align-items:center; justify-content:center; font-size:10px;">-</div>`;
            
            const badge = obterStatusBadge(b.status);
            htmlBlusas += `<tr><td>${fotoHtml}</td><td>${b.nome_completo}</td><td>${b.tamanho}</td><td>${badge}</td></tr>`;
        });
        htmlBlusas += '</tbody></table>';
        document.getElementById('tabelaBlusasSituacao').innerHTML = htmlBlusas;
    } catch (err) {
        console.error(err);
    }
}

// Abrir modal para escalar usuário ou pessoa sem cadastro
// Nova visao de situacao por equipe, usada no lugar da tabela antiga.
async function carregarSituacao() {
    try {
        const response = await fetch(`${API_URL}/dirigentes/situacao`, {
            headers: getHeaders()
        });

        const data = await response.json();
        if (!response.ok) {
            mostrarAlerta('alertaDirigentes', data.erro || 'Erro ao carregar situacao', 'danger');
            return;
        }

        situacaoEquipesCache = Array.isArray(data.equipes) ? data.equipes : [];
        const stats = data.stats || {};

        document.getElementById('cardSituacao').innerHTML = `
            <div class="row g-3">
                <div class="col-md-3">
                    <div class="card text-white bg-warning">
                        <div class="card-body">
                            <h5>Pagamentos Pendentes</h5>
                            <h2>${Number(stats.pagamentosPendentes || 0)}</h2>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card text-white bg-success">
                        <div class="card-body">
                            <h5>Pagamentos Confirmados</h5>
                            <h2>${Number(stats.pagamentosConfirmados || 0)}</h2>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card text-white bg-info">
                        <div class="card-body">
                            <h5>Camisas Pendentes</h5>
                            <h2>${Number(stats.blusasPendentes || 0)}</h2>
                        </div>
                    </div>
                </div>
                <div class="col-md-3">
                    <div class="card text-white bg-primary">
                        <div class="card-body">
                            <h5>Camisas Confirmadas</h5>
                            <h2>${Number(stats.blusasConfirmadas || 0)}</h2>
                        </div>
                    </div>
                </div>
            </div>
        `;

        renderizarListaEquipesSituacao('taxas');
        renderizarListaEquipesSituacao('camisas');
    } catch (err) {
        console.error(err);
    }
}

function renderizarListaEquipesSituacao(tipo) {
    const container = document.getElementById(tipo === 'taxas' ? 'listaEquipesTaxasSituacao' : 'listaEquipesCamisasSituacao');
    if (!container) return;

    if (!situacaoEquipesCache.length) {
        container.innerHTML = '<div class="alert alert-info">Nenhuma equipe com usuarios confirmados.</div>';
        return;
    }

    const linhas = situacaoEquipesCache.map((equipe) => {
        const resumo = tipo === 'taxas' ? equipe.resumoTaxas : equipe.resumoCamisas;
        const semSolicitacao = Number(resumo?.semSolicitacao || 0);
        const extraCamisas = tipo === 'camisas' ? `<br><small class="text-muted">Sem solicitacao: ${semSolicitacao}</small>` : '';
        const textoBotao = tipo === 'taxas' ? 'Acompanhar pagamento de taxas' : 'Acompanhar pagamento de camisas';

        return `
            <tr>
                <td><strong>${escapeHtml(equipe.equipe || '-')}</strong>${extraCamisas}</td>
                <td>${Number(resumo?.total || 0)}</td>
                <td><span class="badge bg-warning text-dark">${Number(resumo?.pendentes || 0)}</span></td>
                <td><span class="badge bg-success">${Number(resumo?.confirmadas || 0)}</span></td>
                <td class="text-end">
                    <button type="button" class="btn btn-sm btn-primary" onclick="abrirModalAcompanhamentoSituacao('${escapeAttr(tipo)}', '${escapeAttr(equipe.equipe || '')}')">
                        ${textoBotao}
                    </button>
                </td>
            </tr>
        `;
    }).join('');

    container.innerHTML = `
        <table class="table table-hover align-middle">
            <thead>
                <tr>
                    <th>Equipe</th>
                    <th>Total</th>
                    <th>Pendentes</th>
                    <th>Confirmados</th>
                    <th class="text-end">Acao</th>
                </tr>
            </thead>
            <tbody>${linhas}</tbody>
        </table>
    `;
}

function abrirModalAcompanhamentoSituacao(tipo, equipeNome) {
    const equipe = situacaoEquipesCache.find(item => item.equipe === equipeNome);
    if (!equipe) return;

    const ehTaxas = tipo === 'taxas';
    const itens = ehTaxas ? (equipe.taxas || []) : (equipe.camisas || []);
    const resumo = ehTaxas ? equipe.resumoTaxas : equipe.resumoCamisas;

    document.getElementById('tituloModalAcompanhamentoSituacao').textContent = ehTaxas
        ? `Acompanhar pagamento de taxas - ${equipe.equipe}`
        : `Acompanhar pagamento de camisas - ${equipe.equipe}`;
    document.getElementById('resumoModalAcompanhamentoSituacao').innerHTML = renderizarResumoModalSituacao(resumo, ehTaxas);
    document.getElementById('conteudoModalAcompanhamentoSituacao').innerHTML = ehTaxas
        ? renderizarTabelaTaxasSituacao(itens)
        : renderizarTabelaCamisasSituacao(itens);

    new bootstrap.Modal(document.getElementById('modalAcompanhamentoSituacao')).show();
}

function renderizarResumoModalSituacao(resumo, ehTaxas) {
    const cards = [
        ['Total', Number(resumo?.total || 0), 'secondary'],
        ['Pendentes', Number(resumo?.pendentes || 0), 'warning'],
        ['Confirmados', Number(resumo?.confirmadas || 0), 'success']
    ];
    if (!ehTaxas) {
        cards.push(['Sem solicitacao', Number(resumo?.semSolicitacao || 0), 'secondary']);
    }

    return cards.map(([label, valor, cor]) => `
        <div class="col-md-3">
            <div class="border rounded p-3 h-100">
                <span class="text-muted">${escapeHtml(label)}</span>
                <div class="h4 mb-0 text-${cor}">${valor}</div>
            </div>
        </div>
    `).join('');
}

function renderizarTabelaTaxasSituacao(pagamentos) {
    if (!pagamentos.length) {
        return '<div class="alert alert-info">Nenhum usuario nesta equipe.</div>';
    }

    const linhas = pagamentos.map((p) => `
        <tr>
            <td>${renderizarFotoPequenaSituacao(p)}</td>
            <td>${escapeHtml(p.nome_completo || '')}</td>
            <td>${escapeHtml(p.tipo || 'taxa')}</td>
            <td>${formatarMoedaDirigente(p.valor)}</td>
            <td>${obterStatusBadge(p.status)}</td>
            <td>${renderizarBaixaSituacao(p, 'pagamentos')}</td>
        </tr>
    `).join('');

    return `
        <table class="table table-hover align-middle">
            <thead><tr><th>Foto</th><th>Usuario</th><th>Tipo</th><th>Valor</th><th>Status</th><th>Baixa</th></tr></thead>
            <tbody>${linhas}</tbody>
        </table>
    `;
}

function renderizarTabelaCamisasSituacao(camisas) {
    if (!camisas.length) {
        return '<div class="alert alert-info">Nenhum usuario nesta equipe.</div>';
    }

    const linhas = camisas.map((b) => `
        <tr>
            <td>${renderizarFotoPequenaSituacao(b)}</td>
            <td>${escapeHtml(b.nome_completo || '')}</td>
            <td>${escapeHtml(b.tamanho || '-')}</td>
            <td>${b.id ? formatarMoedaDirigente(b.valor) : '-'}</td>
            <td>${b.id ? obterStatusBadge(b.status) : '<span class="badge bg-secondary">Sem camisa</span>'}</td>
            <td>${b.id ? renderizarBaixaSituacao(b, 'camisas') : '-'}</td>
        </tr>
    `).join('');

    return `
        <table class="table table-hover align-middle">
            <thead><tr><th>Foto</th><th>Usuario</th><th>Tamanho</th><th>Valor</th><th>Status</th><th>Baixa</th></tr></thead>
            <tbody>${linhas}</tbody>
        </table>
    `;
}

function renderizarFotoPequenaSituacao(item) {
    const foto = sanitizarImagemPerfil(item?.foto_perfil);
    if (!foto) {
        return '<div style="width:40px; height:40px; border-radius:50%; background:#ccc; display:flex; align-items:center; justify-content:center;">-</div>';
    }

    return `<img src="${escapeAttr(foto)}" alt="Foto de ${escapeAttr(item?.nome_completo || '')}" class="foto-clickable" title="Clique para ampliar" style="width:40px; height:40px; border-radius:50%; object-fit:cover; cursor:pointer;" onclick="abrirModalFotoGrande(this.src)" onerror="tratarErroFotoDirigente(this)">`;
}

function renderizarBaixaSituacao(item, recurso) {
    if (item.status !== 'confirmado') return '-';
    const confirmador = item.confirmado_por_nome || item.confirmado_por_cracha || '';
    const origem = item.origem_confirmacao || (item.confirmado_por ? 'manual' : 'mercado_pago');
    const manual = origem === 'manual';
    const detalhes = [manual
        ? '<span class="badge bg-primary">Baixa manual</span>'
        : '<span class="badge bg-info text-dark">Mercado Pago</span>'];

    if (manual) {
        detalhes.push(`<strong>${escapeHtml(confirmador || 'Usuario nao identificado')}</strong>`);
        detalhes.push(`<small>${escapeHtml(formatarFormaPagamentoDirigente(item.forma_pagamento))}</small>`);
    } else {
        detalhes.push('<strong>Baixa automatica</strong>');
        const forma = formatarFormaPagamentoDirigente(item.forma_pagamento);
        if (forma !== '-') detalhes.push(`<small>${escapeHtml(forma)}</small>`);
    }

    if (item.data_confirmacao) detalhes.push(`<small>${formatarDataHoraDirigente(item.data_confirmacao)}</small>`);
    if (manual) {
        detalhes.push(`<button type="button" class="btn btn-sm btn-outline-danger mt-1" onclick="desfazerBaixaManualSituacao('${escapeAttr(recurso)}', ${Number(item.id)})">Desfazer baixa manual</button>`);
    }
    return `<div class="d-flex flex-column align-items-start gap-1">${detalhes.join('')}</div>`;
}

async function desfazerBaixaManualSituacao(recurso, id) {
    if (!['pagamentos', 'camisas'].includes(recurso) || !Number(id)) return;
    if (!confirm('Deseja desfazer esta baixa manual? O pagamento voltara para pendente.')) return;

    try {
        const response = await fetch(`${API_URL}/dirigentes/${recurso}/${Number(id)}/desfazer-baixa`, {
            method: 'PUT',
            headers: getHeaders()
        });
        const data = await response.json();
        if (!response.ok) {
            alert(data.erro || 'Nao foi possivel desfazer a baixa manual.');
            return;
        }

        bootstrap.Modal.getInstance(document.getElementById('modalAcompanhamentoSituacao'))?.hide();
        await carregarSituacao();
        alert(data.mensagem || 'Baixa manual desfeita com sucesso.');
    } catch (err) {
        console.error(err);
        alert('Erro ao desfazer a baixa manual.');
    }
}

function formatarMoedaDirigente(valor) {
    return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarFormaPagamentoDirigente(forma) {
    const mapa = {
        pix: 'PIX',
        dinheiro: 'Dinheiro',
        cartao_credito: 'Cartao de credito'
    };
    return mapa[forma] || '-';
}

function formatarDataHoraDirigente(valor) {
    if (!valor) return '-';
    return new Date(valor).toLocaleString('pt-BR');
}

async function abrirModalEscalar(usuarioId, fecharResumo = false, tipoCadastro = 'usuario') {
    if (fecharResumo) {
        const modalResumo = bootstrap.Modal.getInstance(document.getElementById('modalFoto'));
        if (modalResumo) {
            modalResumo.hide();
        }
    }

    // Resetar o formulário
    document.getElementById('formEscalar').reset();
    document.getElementById('usuarioIdEscalar').value = usuarioId;
    document.getElementById('tipoCadastroEscalar').value = tipoCadastro;
    document.getElementById('nomeEquipe').value = '';
    document.getElementById('nomeEquipe').required = false;
    document.getElementById('eventoEscala').required = false;
    const selectEvento = document.getElementById('eventoEscala');
    selectEvento.innerHTML = '<option value="">Carregando eventos...</option>';
    selectEvento.disabled = true;
    if (!eventosCache.length) await carregarEventos();
    carregarOpcoesEventoEscala();
    selectEvento.disabled = false;
    document.getElementById('acaoEscalarDiv').style.display = 'block';
    document.getElementById('acaoEscalar').value = '';
    document.getElementById('equipeDiv').style.display = 'none';

    if (tipoCadastro === 'externo') {
        document.getElementById('acaoEscalarDiv').style.display = 'none';
        document.getElementById('acaoEscalar').value = 'equipe';
        document.getElementById('equipeDiv').style.display = 'block';
        document.getElementById('nomeEquipe').required = true;
        document.getElementById('eventoEscala').required = true;
    }

    const participante = obterParticipanteEscalar(Number(usuarioId), tipoCadastro);
    await prepararLinkConfirmacaoParticipanteDirigente(Number(usuarioId), tipoCadastro, participante);
    
    setTimeout(() => {
        const modal = new bootstrap.Modal(document.getElementById('modalEscalar'));
        modal.show();
    }, fecharResumo ? 250 : 0);
}

// Salvar escalação
document.getElementById('formEscalar')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const usuarioId = document.getElementById('usuarioIdEscalar').value;
    const tipoCadastro = document.getElementById('tipoCadastroEscalar')?.value || 'usuario';
    const acao = tipoCadastro === 'externo' ? 'equipe' : document.getElementById('acaoEscalar').value;
    
    if (!acao) {
        mostrarAlerta('alertaDirigentes', 'Selecione uma ação', 'warning');
        return;
    }

    try {
        let url, body;
        
        if (acao === 'equipista') {
            url = `${API_URL}/dirigentes/escalar-equipista/${usuarioId}`;
            body = {};
        } else if (acao === 'coordenador') {
            url = `${API_URL}/dirigentes/escalar-coordenador/${usuarioId}`;
            body = {};
        } else if (acao === 'equipe') {
            const nomeEquipe = document.getElementById('nomeEquipe').value;
            const eventoId = document.getElementById('eventoEscala').value;
            if (!eventoId) {
                mostrarAlerta('alertaDirigentes', 'Informe o evento antes de escalar para equipe', 'warning');
                return;
            }
            if (!nomeEquipe) {
                mostrarAlerta('alertaDirigentes', 'Informe o nome da equipe', 'warning');
                return;
            }
            url = tipoCadastro === 'externo'
                ? `${API_URL}/dirigentes/pessoas-externas/${usuarioId}/equipe`
                : `${API_URL}/dirigentes/escalar-equipe/${usuarioId}`;
            body = { equipe: nomeEquipe, evento_id: Number(eventoId) };
        }
        
        const response = await fetch(url, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify(body)
        });
        
        if (response.ok) {
            mostrarAlerta('alertaDirigentes', tipoCadastro === 'externo' ? 'Pessoa sem cadastro escalada com sucesso!' : 'Usuário escalado com sucesso!', 'success');
            bootstrap.Modal.getInstance(document.getElementById('modalEscalar')).hide();
            await carregarUsuários();
            await carregarPessoasExternas();
            carregarRelatorio();
            carregarSituacao();
            carregarReunioes();
        } else {
            const erro = await response.json();
            mostrarAlerta('alertaDirigentes', erro.erro || 'Erro ao escalar usuário', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaDirigentes', 'Erro ao escalar usuário', 'danger');
        console.error(err);
    }
});

document.getElementById('btnEnviarLinkConfirmacaoEscalar')?.addEventListener('click', enviarLinkConfirmacaoModalEscalar);
document.getElementById('btnConfirmarDestinatarioConfirmacao')?.addEventListener('click', enviarLinkConfirmacaoDestinatarioCasal);

let envioConfirmacaoCasalPendente = null;

let linksNaoCadastradosCache = [];

function obterContatosLinkNaoCadastrado(valor) {
    const texto = String(valor || '');
    const normalizar = trecho => {
        let numero = String(trecho || '').replace(/\D/g, '');
        if (numero.length === 12 || numero.length === 13) numero = numero.replace(/^55/, '');
        if (numero.length === 10) numero = `${numero.slice(0, 2)}9${numero.slice(2)}`;
        return /^\d{11}$/.test(numero) ? numero : '';
    };
    const esposa = texto.match(/Esposa:\s*([^|]+)/i);
    const marido = texto.match(/Marido:\s*([^|]+)/i);
    const contatos = esposa || marido
        ? [{ rotulo: 'WhatsApp da esposa', telefone: normalizar(esposa?.[1]) }, { rotulo: 'WhatsApp do marido', telefone: normalizar(marido?.[1]) }]
        : [{ rotulo: 'Enviar pelo WhatsApp', telefone: normalizar(texto) }];
    return contatos.filter(contato => contato.telefone);
}

async function carregarMensagemNaoCadastrados() {
    const campo = document.getElementById('mensagemLinksNaoCadastrados');
    const botao = document.getElementById('btnSalvarMensagemNaoCadastrados');
    const status = document.getElementById('statusMensagemNaoCadastrados');
    campo.disabled = true;
    botao.disabled = true;
    status.textContent = 'Carregando mensagem salva...';
    try {
        const response = await fetch(`${API_URL}/dirigentes/mensagem-nao-cadastrados`, { headers: getHeaders() });
        const dados = await response.json();
        if (!response.ok) throw new Error(dados.erro || 'Erro ao carregar mensagem salva.');
        campo.value = dados.mensagem || campo.defaultValue;
        status.textContent = '';
    } catch (err) {
        status.textContent = err.message;
    } finally {
        campo.disabled = false;
        botao.disabled = false;
    }
}

async function salvarMensagemNaoCadastrados() {
    const campo = document.getElementById('mensagemLinksNaoCadastrados');
    const botao = document.getElementById('btnSalvarMensagemNaoCadastrados');
    const status = document.getElementById('statusMensagemNaoCadastrados');
    if (!campo.value.trim() || campo.value.length > 10000) {
        status.textContent = 'Informe uma mensagem de até 10.000 caracteres.';
        campo.focus();
        return;
    }
    botao.disabled = true;
    campo.disabled = true;
    status.textContent = 'Salvando...';
    try {
        const response = await fetch(`${API_URL}/dirigentes/mensagem-nao-cadastrados`, {
            method: 'PUT', headers: getHeaders(), body: JSON.stringify({ mensagem: campo.value })
        });
        const dados = await response.json();
        if (!response.ok) throw new Error(dados.erro || 'Erro ao salvar mensagem.');
        status.textContent = 'Mensagem salva! Disponível também nos outros dispositivos.';
    } catch (err) {
        status.textContent = err.message;
    } finally {
        campo.disabled = false;
        botao.disabled = false;
    }
}

async function abrirModalLinksNaoCadastrados() {
    const lista = document.getElementById('listaLinksNaoCadastrados');
    linksNaoCadastradosCache = [];
    lista.innerHTML = '<p role="status">Carregando pessoas e links...</p>';
    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalLinksNaoCadastrados')).show();
    await carregarMensagemNaoCadastrados();
    try {
        const response = await fetch(`${API_URL}/coordenador/nao-cadastrados-escalados`, { headers: getHeaders() });
        const dados = await response.json();
        if (!response.ok) throw new Error(dados.erro || 'Erro ao carregar pessoas sem cadastro.');
        linksNaoCadastradosCache = dados;
        if (!dados.length) {
            lista.innerHTML = '<div class="alert alert-info">Nenhuma pessoa sem cadastro escalada em equipe.</div>';
            return;
        }
        lista.innerHTML = `<p>${dados.length} pessoa(s) sem cadastro escalada(s).</p>` + dados.map((pessoa, indice) => {
            const contatos = obterContatosLinkNaoCadastrado(pessoa.telefone);
            return `<div class="border rounded p-3 mb-2">
                <strong>${escapeHtml(pessoa.nome_completo || '')}</strong>
                <div class="text-muted">Equipe: ${escapeHtml(pessoa.equipe || '')}</div>
                <div class="mb-2">${escapeHtml(pessoa.telefone || 'Sem telefone')}</div>
                <div class="d-flex flex-wrap gap-2">${contatos.length
                    ? contatos.map((contato, contatoIndice) => `<button type="button" class="btn btn-success btn-sm" onclick="enviarLinkNaoCadastrado(${indice}, ${contatoIndice})">${escapeHtml(contato.rotulo)}</button>`).join('')
                    : '<span class="text-danger">Sem telefone válido para WhatsApp</span>'}</div>
            </div>`;
        }).join('');
    } catch (err) {
        lista.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message || 'Erro ao carregar a lista.')}</div><button type="button" class="btn btn-outline-primary" onclick="abrirModalLinksNaoCadastrados()">Tentar novamente</button>`;
    }
}

function enviarLinkNaoCadastrado(indice, contatoIndice) {
    const pessoa = linksNaoCadastradosCache[indice];
    if (!pessoa) return;
    const contato = obterContatosLinkNaoCadastrado(pessoa.telefone)[contatoIndice];
    if (!contato) return;
    const modelo = document.getElementById('mensagemLinksNaoCadastrados').value;
    if (!modelo.trim()) {
        document.getElementById('mensagemLinksNaoCadastrados').focus();
        return;
    }
    enviarLinkConfirmacaoParticipanteDirigente(pessoa.id, 'externo', pessoa, contato.telefone, modelo);
}

async function enviarLinkConfirmacaoModalEscalar() {
    const participanteId = Number(document.getElementById('usuarioIdEscalar').value);
    const tipoCadastro = document.getElementById('tipoCadastroEscalar')?.value || 'usuario';
    const participante = obterParticipanteEscalar(participanteId, tipoCadastro);

    if (!participante) {
        mostrarAlerta('alertaDirigentes', 'Participante não encontrado para envio do link.', 'warning');
        return;
    }

    if (movimentoOrigemCasalDirigente(participante.movimento_origem || participante.movimento || '')) {
        abrirModalDestinatarioConfirmacaoCasal(participanteId, tipoCadastro, participante);
        return;
    }

    const telefone = limparTelefoneWhatsAppDirigente(participante.telefone || '');
    if (!telefone) {
        mostrarAlerta('alertaDirigentes', 'Telefone WhatsApp inválido para este participante.', 'warning');
        return;
    }

    await enviarLinkConfirmacaoParticipanteDirigente(participanteId, tipoCadastro, participante, telefone);
}

async function enviarLinkConfirmacaoDestinatarioCasal() {
    if (!envioConfirmacaoCasalPendente) return;

    const destinatario = document.querySelector('input[name="destinatarioConfirmacaoCasal"]:checked')?.value || '';
    const telefone = envioConfirmacaoCasalPendente.telefones?.[destinatario] || '';

    if (!telefone) {
        mostrarAlerta('alertaDirigentes', 'Escolha um telefone valido para enviar o link.', 'warning');
        return;
    }

    bootstrap.Modal.getInstance(document.getElementById('modalEscolherDestinatarioConfirmacao'))?.hide();

    const { participanteId, tipoCadastro, participante } = envioConfirmacaoCasalPendente;
    envioConfirmacaoCasalPendente = null;
    await enviarLinkConfirmacaoParticipanteDirigente(participanteId, tipoCadastro, participante, telefone);
}

async function prepararLinkConfirmacaoParticipanteDirigente(participanteId, tipoCadastro, participante) {
    const botao = document.getElementById('btnEnviarLinkConfirmacaoEscalar');
    if (botao) {
        botao.disabled = true;
        botao.textContent = 'Preparando WhatsApp...';
    }
    try {
        const response = await fetch(`${API_URL}/coordenador/participantes-equipe/${tipoCadastro}/${participanteId}/token-confirmacao`, {
            method: 'POST',
            headers: getHeaders()
        });
        const data = await response.json();

        if (!response.ok || !data.token_confirmacao) {
            throw new Error(data.erro || 'Erro ao gerar link de confirmação.');
        }

        const origem = window.location.origin === 'file://' ? 'http://localhost:5000' : window.location.origin;
        participante.link_confirmacao_whatsapp = data.link_confirmacao || `${origem}/frontend/confirmacao.html?token=${encodeURIComponent(data.token_confirmacao)}`;
        if (botao) {
            botao.disabled = false;
            botao.textContent = 'Enviar link pelo WhatsApp';
        }
    } catch (err) {
        if (botao) botao.textContent = 'Não foi possível preparar o WhatsApp';
        mostrarAlerta('alertaDirigentes', err.message || 'Erro ao gerar link de confirmação.', 'danger');
        console.error(err);
    }
}

function personalizarMensagemParticipacao(modelo, participante) {
    const campos = {
        NOME: participante.nome_completo || participante.nome_cracha || '',
        LINK: participante.link_confirmacao_whatsapp || '',
        EQUIPE: participante.equipe || ''
    };
    return String(modelo).replace(/\[(NOME|LINK|EQUIPE)\]/g, (_, campo) => campos[campo]);
}

function enviarLinkConfirmacaoParticipanteDirigente(participanteId, tipoCadastro, participante, telefone, modeloMensagem) {
    const linkConfirmacao = participante?.link_confirmacao_whatsapp;
    if (!linkConfirmacao) {
        mostrarAlerta('alertaDirigentes', 'O link ainda não está pronto. Feche e abra esta tela novamente.', 'warning');
        return;
    }
    const mensagem = modeloMensagem !== undefined ? personalizarMensagemParticipacao(modeloMensagem, participante) : `Olá ${participante.nome_completo || participante.nome_cracha || ''},
Ficamos muito felizes pelo seu sim!
Precisamos que você atualize seus dados em nosso sistema.
Por favor, confirme seus dados no seguinte link:

${linkConfirmacao}`;
    abrirWhatsAppComJanelaDirigente(null, `https://wa.me/55${telefone}?text=${encodeURIComponent(mensagem)}`);
}

function abrirModalDestinatarioConfirmacaoCasal(participanteId, tipoCadastro, participante) {
    const telefones = obterTelefonesCasalDirigente(participante.telefone || '');

    if (!telefones.esposa && !telefones.marido) {
        mostrarAlerta('alertaDirigentes', 'Telefone WhatsApp invalido para este participante.', 'warning');
        return;
    }

    envioConfirmacaoCasalPendente = { participanteId, tipoCadastro, participante, telefones };

    const radioEsposa = document.getElementById('destinatarioConfirmacaoEsposa');
    const radioMarido = document.getElementById('destinatarioConfirmacaoMarido');
    const textoEsposa = document.getElementById('telefoneConfirmacaoEsposaTexto');
    const textoMarido = document.getElementById('telefoneConfirmacaoMaridoTexto');

    if (radioEsposa) {
        radioEsposa.checked = Boolean(telefones.esposa);
        radioEsposa.disabled = !telefones.esposa;
    }

    if (radioMarido) {
        radioMarido.checked = !telefones.esposa && Boolean(telefones.marido);
        radioMarido.disabled = !telefones.marido;
    }

    if (textoEsposa) textoEsposa.textContent = telefones.esposa ? `(${telefones.esposa})` : '(sem telefone)';
    if (textoMarido) textoMarido.textContent = telefones.marido ? `(${telefones.marido})` : '(sem telefone)';

    bootstrap.Modal.getInstance(document.getElementById('modalEscalar'))?.hide();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalEscolherDestinatarioConfirmacao')).show();
}

function abrirJanelaWhatsAppPendenteDirigente() {
    const janela = window.open('', '_blank');
    if (janela) {
        janela.document.write('<p style="font-family:Arial,sans-serif;padding:16px;">Abrindo WhatsApp...</p>');
    }
    return janela;
}

function abrirWhatsAppComJanelaDirigente(janela, url) {
    const urlAbertura = montarUrlAberturaWhatsAppDirigente(url);
    if (janela && !janela.closed) {
        janela.location.href = urlAbertura;
        return;
    }

    window.location.href = urlAbertura;
}

function montarUrlAberturaWhatsAppDirigente(url) {
    if (!/Android/i.test(navigator.userAgent || '')) return url;
    try {
        const endereco = new URL(url, window.location.href);
        const telefone = endereco.hostname === 'wa.me' ? endereco.pathname.replace(/\D/g, '') : (endereco.searchParams.get('phone') || '').replace(/\D/g, '');
        const mensagem = endereco.searchParams.get('text') || '';
        if (!['wa.me', 'api.whatsapp.com'].includes(endereco.hostname)) return url;
        if (telefone) {
            return `whatsapp://send?phone=${encodeURIComponent(telefone)}${mensagem ? `&text=${encodeURIComponent(mensagem)}` : ''}`;
        }
        const parametros = new URLSearchParams();
        if (telefone) parametros.set('phone', telefone);
        if (mensagem) parametros.set('text', mensagem);
        const fallback = `https://wa.me/${telefone}${mensagem ? `?text=${encodeURIComponent(mensagem)}` : ''}`;
        return `intent://send?${parametros.toString()}#Intent;scheme=whatsapp;package=com.whatsapp;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;
    } catch (err) {
        return url;
    }
}

function fecharJanelaWhatsAppPendenteDirigente(janela) {
    if (janela && !janela.closed) {
        janela.close();
    }
}

function obterParticipanteEscalar(participanteId, tipoCadastro) {
    const lista = tipoCadastro === 'externo' ? pessoasExternasCache : usuariosCache;
    return lista.find(item => Number(item.id) === Number(participanteId));
}

function limparTelefoneWhatsAppDirigente(telefone) {
    const grupos = String(telefone || '').match(/\d{10,13}/g) || [];
    const numero = grupos[0] || String(telefone || '').replace(/\D/g, '');
    const numeroSemPais = numero.replace(/^55/, '');
    return /^\d{10,11}$/.test(numeroSemPais) ? numeroSemPais : '';
}

function obterTelefonesCasalDirigente(telefone) {
    const texto = String(telefone || '');
    const esposa = limparTelefoneWhatsAppDirigente(texto.match(/Esposa:\s*([^|]+)/i)?.[1] || '');
    const marido = limparTelefoneWhatsAppDirigente(texto.match(/Marido:\s*(.+)$/i)?.[1] || '');

    if (esposa || marido) {
        return { esposa, marido };
    }

    const grupos = texto.match(/\d{10,13}/g) || [];
    return {
        esposa: limparTelefoneWhatsAppDirigente(grupos[0] || ''),
        marido: limparTelefoneWhatsAppDirigente(grupos[1] || '')
    };
}

// Mostrar campo de equipe quando necessário
document.getElementById('acaoEscalar')?.addEventListener('change', (e) => {
    const equipeDiv = document.getElementById('equipeDiv');
    const nomeEquipe = document.getElementById('nomeEquipe');
    const eventoEscala = document.getElementById('eventoEscala');
    const mostrarEquipe = e.target.value === 'equipe';
    equipeDiv.style.display = mostrarEquipe ? 'block' : 'none';
    nomeEquipe.required = mostrarEquipe;
    if (eventoEscala) eventoEscala.required = mostrarEquipe;
    if (!mostrarEquipe) {
        nomeEquipe.value = '';
        if (eventoEscala) eventoEscala.value = '';
    }
});

// Carregar reuniões dos próximos 15 dias
async function carregarReunioes() {
    try {
        const response = await fetch(`${API_URL}/dirigentes/reunioes-proximos-dias`, {
            headers: getHeaders()
        });
        
        const reunioes = await response.json();
        const container = document.getElementById('containerReunioes');
        
        if (!reunioes || reunioes.length === 0) {
            container.innerHTML = '<div class="alert alert-info">Nenhuma reunião agendada para os próximos 15 dias.</div>';
            return;
        }
        
        let html = '<div class="row">';
        reunioes.forEach(r => {
            const fotoHtml = `<div style="width:50px; height:50px; border-radius:50%; background:#ccc; display:flex; align-items:center; justify-content:center; margin-right:10px;">-</div>`;
            
            const statusBadge = {
                'agendada': '<span class="badge bg-info">Agendada</span>',
                'realizada': '<span class="badge bg-success">Realizada</span>',
                'cancelada': '<span class="badge bg-danger">Cancelada</span>'
            }[r.status] || r.status;
            
            const dataFormatada = formatarDataReuniaoDirigente(r.data_reuniao);
            
            html += `
                <div class="col-md-6 mb-3">
                    <div class="card">
                        <div class="card-body">
                            <div style="display: flex; align-items: flex-start;">
                                ${fotoHtml}
                                <div style="flex: 1;">
                                    <h5 class="card-title">${r.titulo} ${statusBadge}</h5>
                                    <p class="card-text"><small class="text-muted"><strong>Organizador:</strong> ${r.nome_completo}</small></p>
                                </div>
                            </div>
                            <hr>
                            <p class="card-text"><small><strong>Descrição:</strong> ${r.descricao || 'Sem descrição'}</small></p>
                            <p class="card-text"><small><strong>Data:</strong> ${dataFormatada}</small></p>
                            <p class="card-text"><small><strong>Horário:</strong> ${formatarHoraReuniaoDirigente(r.horario_inicio)}</small></p>
                            <p class="card-text"><small><strong>Local:</strong> ${r.local}</small></p>
                        </div>
                    </div>
                </div>
            `;
        });
        html += '</div>';
        container.innerHTML = html;
    } catch (err) {
        console.error(err);
        document.getElementById('containerReunioes').innerHTML = '<div class="alert alert-danger">Erro ao carregar reuniões.</div>';
    }
}

function formatarDataReuniaoDirigente(valor) {
    if (!valor) return '-';
    const partes = String(valor).slice(0, 10).split('-');
    if (partes.length === 3) {
        return `${partes[2]}/${partes[1]}/${partes[0]}`;
    }
    return String(valor);
}

function formatarHoraReuniaoDirigente(valor) {
    return String(valor || '').slice(0, 5) || '-';
}

async function carregarAcompanhamentoFaltas() {
    const container = document.getElementById('listaEquipesFaltas');
    if (!container) return;

    try {
        const response = await fetch(`${API_URL}/dirigentes/acompanhamento-faltas/equipes`, {
            headers: getHeaders()
        });
        const equipes = await response.json();

        if (!response.ok) {
            container.innerHTML = `<div class="alert alert-danger">${escapeHtml(equipes.erro || 'Erro ao carregar equipes.')}</div>`;
            return;
        }

        if (!equipes.length) {
            container.innerHTML = '<div class="alert alert-info">Nenhuma equipe cadastrada.</div>';
            return;
        }

        const linhas = equipes.map(item => `
            <tr>
                <td><strong>${escapeHtml(item.equipe)}</strong></td>
                <td>${Number(item.total_usuarios || 0)}</td>
                <td>
                    <button type="button" class="btn btn-sm btn-primary" onclick="abrirAcompanhamentoFaltasEquipe('${escapeAttr(item.equipe)}')">
                        Acompanhar faltas
                    </button>
                </td>
            </tr>
        `).join('');

        container.innerHTML = `
            <table class="table table-hover align-middle">
                <thead>
                    <tr>
                        <th>Equipe</th>
                        <th>Usuários</th>
                        <th>Ação</th>
                    </tr>
                </thead>
                <tbody>${linhas}</tbody>
            </table>
        `;
    } catch (err) {
        console.error(err);
        container.innerHTML = '<div class="alert alert-danger">Erro ao carregar acompanhamento de faltas.</div>';
    }
}

async function abrirAcompanhamentoFaltasEquipe(equipe) {
    const modalEl = document.getElementById('modalAcompanhamentoFaltas');
    const titulo = document.getElementById('tituloModalAcompanhamentoFaltas');
    const conteudo = document.getElementById('conteudoModalAcompanhamentoFaltas');
    if (!modalEl || !titulo || !conteudo) return;

    const equipeNome = String(equipe || '');
    titulo.textContent = `Acompanhamento de Faltas - ${equipeNome}`;
    conteudo.innerHTML = '<div class="alert alert-info mb-0">Carregando usuários...</div>';
    new bootstrap.Modal(modalEl).show();

    try {
        const response = await fetch(`${API_URL}/dirigentes/acompanhamento-faltas/equipes/${encodeURIComponent(equipeNome)}`, {
            headers: getHeaders()
        });
        const data = await response.json();

        if (!response.ok) {
            conteudo.innerHTML = `<div class="alert alert-danger">${escapeHtml(data.erro || 'Erro ao carregar usuários da equipe.')}</div>`;
            return;
        }

        renderizarModalAcompanhamentoFaltas(data.equipe || equipeNome, data.usuarios || []);
    } catch (err) {
        console.error(err);
        conteudo.innerHTML = '<div class="alert alert-danger">Erro ao carregar usuários da equipe.</div>';
    }
}

function renderizarModalAcompanhamentoFaltas(equipe, usuarios) {
    const conteudo = document.getElementById('conteudoModalAcompanhamentoFaltas');
    if (!conteudo) return;

    if (!usuarios.length) {
        conteudo.innerHTML = `<div class="alert alert-info mb-0">Nenhum usuário encontrado na equipe ${escapeHtml(equipe)}.</div>`;
        return;
    }

    const linhas = usuarios.map(usuario => {
        const fotoHtml = usuario.foto_perfil
            ? `<img src="${escapeAttr(sanitizarImagemPerfil(usuario.foto_perfil))}" alt="Foto de ${escapeAttr(usuario.nome_completo || '')}" title="Clique para ampliar" style="width:44px; height:44px; border-radius:50%; object-fit:cover; cursor:pointer;" onclick="abrirModalFotoGrande(this.src)">`
            : '<div style="width:44px; height:44px; border-radius:50%; background:#e9ecef; display:flex; align-items:center; justify-content:center;">-</div>';
        const nomeCompleto = usuario.nome_completo || usuario.nome_cracha || '-';

        return `
            <tr>
                <td>${fotoHtml}</td>
                <td>
                    <strong>${escapeHtml(nomeCompleto)}</strong>
                </td>
                <td><span class="badge bg-success">${Number(usuario.total_presencas || 0)}</span></td>
                <td><span class="badge bg-warning text-dark">${Number(usuario.total_faltas_justificadas || 0)}</span></td>
                <td><span class="badge bg-danger">${Number(usuario.total_faltas || 0)}</span></td>
            </tr>
        `;
    }).join('');
    const cards = usuarios.map(usuario => {
        const fotoHtml = usuario.foto_perfil
            ? `<img src="${escapeAttr(sanitizarImagemPerfil(usuario.foto_perfil))}" alt="Foto de ${escapeAttr(usuario.nome_completo || '')}" title="Clique para ampliar" class="faltas-card-foto" onclick="abrirModalFotoGrande(this.src)">`
            : '<div class="faltas-card-foto faltas-card-foto-placeholder">-</div>';
        const nomeCompleto = usuario.nome_completo || usuario.nome_cracha || '-';

        return `
            <article class="faltas-card">
                ${fotoHtml}
                <div class="faltas-card-corpo">
                    <div class="faltas-card-nome">${escapeHtml(nomeCompleto)}</div>
                    <div class="faltas-card-contadores">
                        <div class="faltas-card-contador">
                            <span>Presenças</span>
                            <strong class="badge bg-success">${Number(usuario.total_presencas || 0)}</strong>
                        </div>
                        <div class="faltas-card-contador">
                            <span>Justificadas</span>
                            <strong class="badge bg-warning text-dark">${Number(usuario.total_faltas_justificadas || 0)}</strong>
                        </div>
                        <div class="faltas-card-contador">
                            <span>Faltas</span>
                            <strong class="badge bg-danger">${Number(usuario.total_faltas || 0)}</strong>
                        </div>
                    </div>
                </div>
            </article>
        `;
    }).join('');

    conteudo.innerHTML = `
        <div class="faltas-cards-mobile">${cards}</div>
        <div class="table-responsive faltas-tabela-desktop">
            <table class="table table-hover align-middle mb-0">
                <thead>
                    <tr>
                        <th>Foto</th>
                        <th>Usuário</th>
                        <th>Presenças</th>
                        <th>Faltas justificadas</th>
                        <th>Faltas</th>
                    </tr>
                </thead>
                <tbody>${linhas}</tbody>
            </table>
        </div>
    `;
}

function mostrarAlerta(elementId, mensagem, tipo) {
    const alerta = document.getElementById(elementId);
    alerta.className = `alert alert-${tipo}`;
    alerta.textContent = mensagem;
    alerta.style.display = 'block';
    
    setTimeout(() => {
        alerta.style.display = 'none';
    }, 5000);
}

function abrirModalFoto(fotoSrc) {
    const modalEl = document.getElementById('modalFoto');
    modalEl.querySelector('.modal-title').textContent = 'Foto do Usuário';
    const corpo = modalEl.querySelector('.modal-body');
    corpo.className = 'modal-body text-center';
    corpo.innerHTML = `<img id="fotoModalImagem" src="${fotoSrc}" alt="Foto" style="max-width: 100%; max-height: 500px; border-radius: 10px;">`;
    const modal = new bootstrap.Modal(modalEl);
    modal.show();
}

function formatarData(data) {
    if (!data) return '-';

    const valor = String(data).trim();
    const iso = valor.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
        return `${iso[3]}/${iso[2]}/${iso[1]}`;
    }

    const br = valor.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (br) {
        return valor;
    }

    const dataObj = new Date(valor);
    if (!Number.isNaN(dataObj.getTime())) {
        return dataObj.toLocaleDateString('pt-BR');
    }

    return '-';
}

function getToken() {
    return localStorage.getItem('token');
}

function getHeaders() {
    return {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getToken()}`
    };
}

function logout() {
    localStorage.removeItem('token');
    localStorage.removeItem('usuario');
    window.location.href = 'index.html';
}

function converterParaBase64(arquivo) {
    return otimizarFotoPerfil(arquivo);
}

function marcarMovimentoOrigem(name, valor) {
    const opcao = document.querySelector(`input[name="${name}"][value="${valor || ''}"]`);
    if (opcao) {
        opcao.checked = true;
    }
}

function obterMovimentoOrigem(name) {
    const opcao = document.querySelector(`input[name="${name}"]:checked`);
    return opcao ? opcao.value : '';
}

function obterFotoPerfilPreview(id) {
    const src = document.getElementById(id).src || '';
    return src.startsWith('data:image/') ? src : '';
}

function fotoDentroDoLimite(arquivo) {
    return fotoPerfilTipoAceito(arquivo) && arquivo.size <= TAMANHO_MAXIMO_FOTO_BYTES;
}

async function lerErroResposta(response, mensagemPadrao) {
    try {
        const data = await response.json();
        return data.erro || mensagemPadrao;
    } catch (err) {
        return mensagemPadrao;
    }
}

function somenteNumeros(valor) {
    return String(valor || '').replace(/\D/g, '');
}

function limitarCampoNumerico(e) {
    e.target.value = somenteNumeros(e.target.value);
}

function anoEncontroValido(valor) {
    const ano = somenteNumeros(valor);
    const anoAtual = new Date().getFullYear();
    return /^\d{4}$/.test(ano) && Number(ano) >= 1900 && Number(ano) <= anoAtual;
}

function configurarAlmoxarifado() {
    document.getElementById('formItemAlmoxarifado')?.addEventListener('submit', cadastrarItemAlmoxarifado);
    document.getElementById('formProtocoloAlmoxarifado')?.addEventListener('submit', criarProtocoloAlmoxarifado);
    document.getElementById('btnAdicionarItemProtocolo')?.addEventListener('click', adicionarItemProtocoloAlmoxarifado);
    document.getElementById('btnAtualizarAlmoxarifado')?.addEventListener('click', carregarAlmoxarifado);
    document.getElementById('filtroStatusProtocolo')?.addEventListener('change', renderizarProtocolosAlmoxarifado);
    document.getElementById('formDevolucaoAlmoxarifado')?.addEventListener('submit', confirmarDevolucaoAlmoxarifado);
    document.getElementById('formEditarItensProtocoloAlmoxarifado')?.addEventListener('submit', salvarItensEdicaoProtocoloAlmoxarifado);
    document.getElementById('btnAdicionarItemEdicaoProtocolo')?.addEventListener('click', adicionarItemEdicaoProtocoloAlmoxarifado);
}

async function carregarAlmoxarifado() {
    try {
        const [respostaItens, respostaProtocolos] = await Promise.all([
            fetch(`${API_URL}/dirigentes/almoxarifado/itens`, { headers: getHeaders() }),
            fetch(`${API_URL}/dirigentes/almoxarifado/protocolos`, { headers: getHeaders() })
        ]);
        if (!respostaItens.ok || !respostaProtocolos.ok) throw new Error('Falha ao carregar almoxarifado');
        almoxarifadoItensCache = await respostaItens.json();
        almoxarifadoProtocolosCache = await respostaProtocolos.json();
        renderizarResumoAlmoxarifado();
        renderizarItensAlmoxarifado();
        renderizarOpcoesItensProtocolo();
        renderizarProtocolosAlmoxarifado();
    } catch (err) {
        console.error(err);
        mostrarAlerta('alertaDirigentes', 'Erro ao carregar o controle de almoxarifado', 'danger');
    }
}

function renderizarResumoAlmoxarifado() {
    const container = document.getElementById('resumoAlmoxarifado');
    if (!container) return;
    const totalItens = almoxarifadoItensCache.length;
    const unidadesDisponiveis = almoxarifadoItensCache.reduce((total, item) => total + Number(item.estoque_disponivel || 0), 0);
    const aguardandoDevolucao = almoxarifadoProtocolosCache.filter(item => ['entregue', 'parcialmente_devolvido'].includes(item.status)).length;
    const cards = [
        ['Itens cadastrados', totalItens, 'primary'],
        ['Unidades disponíveis', unidadesDisponiveis, 'success'],
        ['Aguardando devolução', aguardandoDevolucao, 'danger']
    ];
    container.innerHTML = cards.map(([titulo, valor, cor]) => `
        <div class="col-6 col-lg-3"><div class="card h-100 border-${cor}"><div class="card-body py-3">
            <small class="text-muted">${titulo}</small><div class="h3 mb-0 text-${cor}">${valor}</div>
        </div></div></div>
    `).join('');
}

function renderizarItensAlmoxarifado() {
    const container = document.getElementById('tabelaItensAlmoxarifado');
    if (!container) return;
    if (!almoxarifadoItensCache.length) {
        container.innerHTML = '<div class="alert alert-info mb-0">Nenhum item cadastrado.</div>';
        return;
    }
    const linhas = almoxarifadoItensCache.map(item => {
        return `<tr>
            <td><strong>${escapeHtml(item.nome)}</strong></td>
            <td><span class="badge bg-success">${Number(item.estoque_disponivel)}</span></td>
            <td><div class="d-flex flex-wrap gap-2"><button type="button" class="btn btn-sm btn-outline-primary" onclick="ajustarEstoqueAlmoxarifado(${Number(item.id)})">Ajustar estoque</button><button type="button" class="btn btn-sm btn-outline-secondary" onclick="consultarHistoricoItemAlmoxarifado(${Number(item.id)})">Histórico</button></div></td>
        </tr>`;
    }).join('');
    container.innerHTML = `<table class="table table-hover align-middle"><thead><tr><th>Item</th><th>Quantidade disponível</th><th>Ação</th></tr></thead><tbody>${linhas}</tbody></table>`;
}

async function cadastrarItemAlmoxarifado(evento) {
    evento.preventDefault();
    const dados = {
        nome: document.getElementById('almoxItemNome').value.trim(),
        quantidade: Number(document.getElementById('almoxItemQuantidade').value),
        categoria: '',
        unidade: 'unidade',
        estoque_minimo: 0,
        observacao: ''
    };
    await executarAcaoAlmoxarifado('/dirigentes/almoxarifado/itens', 'POST', dados, () => {
        evento.target.reset();
        document.getElementById('almoxItemQuantidade').value = '0';
    });
}

async function ajustarEstoqueAlmoxarifado(itemId) {
    const item = almoxarifadoItensCache.find(registro => Number(registro.id) === Number(itemId));
    if (!item) return;
    const total = prompt(`Novo estoque total de ${item.nome}:`, String(item.estoque_total));
    if (total === null) return;
    await executarAcaoAlmoxarifado(`/dirigentes/almoxarifado/itens/${itemId}/estoque`, 'PUT', {
        estoque_total: Number(total), estoque_minimo: 0
    });
}

async function consultarHistoricoItemAlmoxarifado(itemId) {
    const titulo = document.getElementById('tituloHistoricoItemAlmoxarifado');
    const conteudo = document.getElementById('conteudoHistoricoItemAlmoxarifado');
    titulo.textContent = 'Histórico do item';
    conteudo.innerHTML = '<div class="text-center py-4"><div class="spinner-border text-primary" role="status"></div></div>';
    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalHistoricoItemAlmoxarifado')).show();
    try {
        const response = await fetch(`${API_URL}/dirigentes/almoxarifado/itens/${itemId}/historico`, { headers: getHeaders() });
        const dados = await response.json();
        if (!response.ok) throw new Error(dados.erro || 'Erro ao consultar histórico');
        titulo.textContent = `Histórico — ${dados.item.nome}`;
        renderizarHistoricoItemAlmoxarifado(dados.historico || [], dados.devolucoes || []);
    } catch (err) {
        conteudo.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.message)}</div>`;
    }
}

function renderizarHistoricoItemAlmoxarifado(historico, devolucoes) {
    const conteudo = document.getElementById('conteudoHistoricoItemAlmoxarifado');
    if (!historico.length) {
        conteudo.innerHTML = '<div class="alert alert-info mb-0">Este item ainda não possui empréstimos ou solicitações.</div>';
        return;
    }
    const status = {
        solicitado: '<span class="badge bg-warning text-dark">Aguardando entrega</span>',
        aguardando_aceite: '<span class="badge bg-warning text-dark">Aguardando assinatura</span>',
        entregue: '<span class="badge bg-primary">Emprestado</span>',
        parcialmente_devolvido: '<span class="badge bg-info text-dark">Devolução parcial</span>',
        devolvido: '<span class="badge bg-success">Devolvido</span>',
        cancelado: '<span class="badge bg-secondary">Cancelado</span>'
    };
    const linhas = historico.map(registro => `<tr>
        <td>#${Number(registro.protocolo_id)}</td>
        <td><strong>${escapeHtml(registro.solicitante)}</strong><br><small class="text-muted">${escapeHtml(registro.equipe || '-')}</small></td>
        <td>${Number(registro.quantidade)}</td>
        <td>${formatarDataHoraAlmoxarifado(registro.data_criacao)}${registro.data_prevista_retirada ? `<br><small class="text-muted">Retirada prevista: ${formatarData(registro.data_prevista_retirada)}</small>` : ''}${registro.data_prevista_devolucao ? `<br><small class="text-muted">Devolução prevista: ${formatarData(registro.data_prevista_devolucao)}</small>` : ''}</td>
        <td>${registro.data_entrega ? `${formatarDataHoraAlmoxarifado(registro.data_entrega)}${registro.entregue_por_nome ? `<br><small class="text-muted">por ${escapeHtml(registro.entregue_por_nome)}</small>` : ''}` : '-'}</td>
        <td>${registro.data_devolucao ? `${formatarDataHoraAlmoxarifado(registro.data_devolucao)}${registro.devolvido_por_nome ? `<br><small class="text-muted">por ${escapeHtml(registro.devolvido_por_nome)}</small>` : ''}` : '-'}</td>
        <td>${status[registro.status] || escapeHtml(registro.status)}</td>
    </tr>`).join('');
    const movimentacoes = devolucoes.length ? `<h6 class="mt-4">Registros de devolução</h6><div class="table-responsive"><table class="table table-sm"><thead><tr><th>Protocolo</th><th>Quantidade</th><th>Data</th><th>Recebido por</th></tr></thead><tbody>${devolucoes.map(item => `<tr><td>#${Number(item.protocolo_id)}</td><td>${Number(item.quantidade)}</td><td>${formatarDataHoraAlmoxarifado(item.data_devolucao)}</td><td>${escapeHtml(item.devolvido_por_nome || '-')}</td></tr>`).join('')}</tbody></table></div>` : '';
    conteudo.innerHTML = `<div class="table-responsive"><table class="table table-hover align-middle"><thead><tr><th>Protocolo</th><th>Solicitante</th><th>Quantidade</th><th>Solicitado em</th><th>Entregue em</th><th>Devolvido em</th><th>Status</th></tr></thead><tbody>${linhas}</tbody></table></div>${movimentacoes}`;
}

function renderizarOpcoesItensProtocolo() {
    const select = document.getElementById('almoxProtocoloItem');
    if (!select) return;
    select.innerHTML = '<option value="">Selecione um item...</option>' + almoxarifadoItensCache.map(item =>
        `<option value="${Number(item.id)}">${escapeHtml(item.nome)} (${Number(item.estoque_disponivel)} ${escapeHtml(item.unidade)} disponíveis)</option>`
    ).join('');
}

function renderizarOpcoesSolicitantesAlmoxarifado() {
    const select = document.getElementById('almoxProtocoloSolicitante');
    if (!select) return;
    const valorAtual = select.value;
    select.innerHTML = '<option value="">Selecione um usuário...</option>' + usuariosCache
        .map(usuario => `<option value="${Number(usuario.id)}">${escapeHtml(usuario.nome_completo || usuario.nome_cracha || '')}</option>`)
        .join('');
    if (usuariosCache.some(usuario => String(usuario.id) === valorAtual)) select.value = valorAtual;
}

function adicionarItemProtocoloAlmoxarifado() {
    const itemId = Number(document.getElementById('almoxProtocoloItem').value);
    const quantidade = Number(document.getElementById('almoxProtocoloQuantidade').value);
    const item = almoxarifadoItensCache.find(registro => Number(registro.id) === itemId);
    if (!item || !Number.isInteger(quantidade) || quantidade <= 0) {
        mostrarAlerta('alertaDirigentes', 'Selecione um item e informe uma quantidade válida', 'warning');
        return;
    }
    if (almoxarifadoItensProtocolo.some(registro => registro.item_id === itemId)) {
        mostrarAlerta('alertaDirigentes', 'Este item já foi adicionado ao protocolo', 'warning');
        return;
    }
    almoxarifadoItensProtocolo.push({ item_id: itemId, quantidade, nome: item.nome, unidade: item.unidade });
    renderizarItensSelecionadosProtocolo();
}

function renderizarItensSelecionadosProtocolo() {
    const container = document.getElementById('itensSelecionadosProtocolo');
    if (!container) return;
    container.innerHTML = almoxarifadoItensProtocolo.length
        ? almoxarifadoItensProtocolo.map((item, indice) => `<div class="d-flex justify-content-between align-items-center border rounded p-2 mb-2"><span><strong>${escapeHtml(item.nome)}</strong> — ${item.quantidade} ${escapeHtml(item.unidade)}</span><button type="button" class="btn btn-sm btn-outline-danger" onclick="removerItemProtocoloAlmoxarifado(${indice})">Remover</button></div>`).join('')
        : '<div class="text-muted small">Nenhum item adicionado ao protocolo.</div>';
}

function removerItemProtocoloAlmoxarifado(indice) {
    almoxarifadoItensProtocolo.splice(indice, 1);
    renderizarItensSelecionadosProtocolo();
}

async function criarProtocoloAlmoxarifado(evento) {
    evento.preventDefault();
    if (!almoxarifadoItensProtocolo.length) {
        mostrarAlerta('alertaDirigentes', 'Adicione ao menos um item ao protocolo', 'warning');
        return;
    }
    const dados = {
        solicitante_usuario_id: Number(document.getElementById('almoxProtocoloSolicitante').value),
        equipe: document.getElementById('almoxProtocoloEquipe').value.trim(),
        finalidade: document.getElementById('almoxProtocoloFinalidade').value.trim(),
        data_prevista_devolucao: document.getElementById('almoxProtocoloData').value,
        observacao: document.getElementById('almoxProtocoloObservacao').value.trim(),
        itens: almoxarifadoItensProtocolo.map(({ item_id, quantidade }) => ({ item_id, quantidade }))
    };
    await executarAcaoAlmoxarifado('/dirigentes/almoxarifado/protocolos', 'POST', dados, () => {
        evento.target.reset();
        almoxarifadoItensProtocolo = [];
        renderizarItensSelecionadosProtocolo();
    });
}

function renderizarProtocolosAlmoxarifado() {
    const container = document.getElementById('listaProtocolosAlmoxarifado');
    if (!container) return;
    const filtro = document.getElementById('filtroStatusProtocolo')?.value || '';
    const protocolos = almoxarifadoProtocolosCache.filter(item => !filtro || item.status === filtro);
    if (!protocolos.length) {
        container.innerHTML = '<div class="alert alert-info">Nenhum protocolo encontrado.</div>';
        return;
    }
    container.innerHTML = protocolos.map(protocolo => {
        const mapaStatus = { solicitado: ['warning text-dark', 'Solicitado'], aguardando_aceite: ['warning text-dark', 'Aguardando assinatura'], entregue: ['primary', 'Emprestado — aguardando devolução'], parcialmente_devolvido: ['info text-dark', 'Devolução parcial'], devolvido: ['success', 'Devolvido'], cancelado: ['secondary', 'Cancelado'] };
        const [cor, texto] = mapaStatus[protocolo.status] || ['secondary', protocolo.status];
        const itens = (protocolo.itens || []).map(item => {
            const devolvida = Number(item.quantidade_devolvida || 0);
            return `<li>${escapeHtml(item.nome)}: <strong>${Number(item.quantidade)} ${escapeHtml(item.unidade)}</strong>${devolvida ? ` <small class="text-success">(${devolvida} devolvida${devolvida !== 1 ? 's' : ''})</small>` : ''}</li>`;
        }).join('');
        const acoes = protocolo.status === 'solicitado'
            ? `<button type="button" class="btn btn-sm btn-outline-primary" onclick="abrirEdicaoItensProtocoloAlmoxarifado(${protocolo.id})">Editar itens</button><button type="button" class="btn btn-sm btn-success" onclick="registrarEntregaAlmoxarifado(${protocolo.id}, this)">Solicitar assinatura</button><button type="button" class="btn btn-sm btn-outline-danger" onclick="alterarStatusProtocoloAlmoxarifado(${protocolo.id}, 'cancelar')">Cancelar</button>`
            : ['entregue', 'parcialmente_devolvido'].includes(protocolo.status)
                ? `<button class="btn btn-sm btn-primary" onclick="alterarStatusProtocoloAlmoxarifado(${protocolo.id}, 'devolver')">Registrar devolução</button>` : '';
        const aceite = protocolo.aceite_data
            ? `<span class="badge bg-success align-self-center">Recebimento assinado em ${formatarDataHoraAlmoxarifado(protocolo.aceite_data)}</span>`
            : ['aguardando_aceite', 'entregue', 'parcialmente_devolvido', 'devolvido'].includes(protocolo.status)
                ? `<button type="button" class="btn btn-sm btn-success" onclick="enviarLinkRecebimentoWhatsappAlmoxarifado(${protocolo.id}, this)">Enviar recebimento pelo WhatsApp</button>`
                : '';
        return `<article class="card mb-3 almox-protocolo-card"><div class="card-body">
            <div class="d-flex flex-wrap justify-content-between gap-2"><div><h5 class="mb-1">Protocolo #${Number(protocolo.id)}</h5><span class="badge bg-${cor}">${texto}</span></div><small class="text-muted">Criado em ${formatarDataHoraAlmoxarifado(protocolo.data_criacao)}</small></div>
            <div class="row mt-3"><div class="col-md-4"><strong>Solicitante:</strong> ${escapeHtml(protocolo.solicitante)}</div><div class="col-md-4"><strong>Equipe/setor:</strong> ${escapeHtml(protocolo.equipe || '-')}</div><div class="col-md-4"><strong>Devolução prevista:</strong> ${formatarData(protocolo.data_prevista_devolucao)}</div></div>
            <p class="mb-1 mt-2"><strong>Finalidade:</strong> ${escapeHtml(protocolo.finalidade)}</p>${protocolo.observacao ? `<p class="mb-1"><strong>Observação:</strong> ${escapeHtml(protocolo.observacao)}</p>` : ''}
            <ul class="mb-3">${itens}</ul><div class="d-flex flex-wrap gap-2">${acoes}${aceite}</div>
        </div></article>`;
    }).join('');
}

function abrirEdicaoItensProtocoloAlmoxarifado(protocoloId) {
    const protocolo = almoxarifadoProtocolosCache.find(item => Number(item.id) === Number(protocoloId));
    if (!protocolo || protocolo.status !== 'solicitado') return;
    almoxarifadoItensEdicaoProtocolo = (protocolo.itens || []).map(item => ({
        item_id: Number(item.item_id), nome: item.nome, quantidade: Number(item.quantidade)
    }));
    document.getElementById('protocoloEditarItensAlmoxarifado').value = String(protocoloId);
    document.getElementById('tituloEditarItensProtocoloAlmoxarifado').textContent = `Editar itens — Protocolo #${protocoloId}`;
    renderizarItensEdicaoProtocoloAlmoxarifado();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalEditarItensProtocoloAlmoxarifado')).show();
}

function renderizarItensEdicaoProtocoloAlmoxarifado() {
    const select = document.getElementById('itemEditarProtocoloAlmoxarifado');
    select.innerHTML = '<option value="">Selecione um item...</option>' + almoxarifadoItensCache
        .filter(item => !almoxarifadoItensEdicaoProtocolo.some(selecionado => selecionado.item_id === Number(item.id)))
        .map(item => `<option value="${Number(item.id)}">${escapeHtml(item.nome)} (${Number(item.estoque_disponivel)} disponível(is))</option>`).join('');
    const lista = document.getElementById('listaItensEdicaoProtocoloAlmoxarifado');
    lista.innerHTML = almoxarifadoItensEdicaoProtocolo.length
        ? almoxarifadoItensEdicaoProtocolo.map((item, indice) => `<div class="row g-2 align-items-center border-top py-2"><div class="col-md-7"><strong>${escapeHtml(item.nome)}</strong></div><div class="col-md-2"><input type="number" class="form-control quantidade-item-edicao-protocolo" data-item-id="${item.item_id}" min="1" step="1" value="${item.quantidade}" aria-label="Quantidade de ${escapeAttr(item.nome)}"></div><div class="col-md-3"><button type="button" class="btn btn-sm btn-outline-danger w-100" onclick="removerItemEdicaoProtocoloAlmoxarifado(${indice})">Remover</button></div></div>`).join('')
        : '<div class="alert alert-warning mb-0">O protocolo precisa ter ao menos um item.</div>';
}

function sincronizarQuantidadesEdicaoProtocoloAlmoxarifado() {
    document.querySelectorAll('.quantidade-item-edicao-protocolo').forEach(input => {
        const item = almoxarifadoItensEdicaoProtocolo.find(registro => registro.item_id === Number(input.dataset.itemId));
        if (item) item.quantidade = Number(input.value);
    });
}

function adicionarItemEdicaoProtocoloAlmoxarifado() {
    sincronizarQuantidadesEdicaoProtocoloAlmoxarifado();
    const itemId = Number(document.getElementById('itemEditarProtocoloAlmoxarifado').value);
    const quantidade = Number(document.getElementById('quantidadeEditarProtocoloAlmoxarifado').value);
    const item = almoxarifadoItensCache.find(registro => Number(registro.id) === itemId);
    if (!item || !Number.isInteger(quantidade) || quantidade <= 0) {
        mostrarAlerta('alertaDirigentes', 'Selecione um item e informe uma quantidade válida', 'warning');
        return;
    }
    almoxarifadoItensEdicaoProtocolo.push({ item_id: itemId, nome: item.nome, quantidade });
    document.getElementById('quantidadeEditarProtocoloAlmoxarifado').value = '1';
    renderizarItensEdicaoProtocoloAlmoxarifado();
}

function removerItemEdicaoProtocoloAlmoxarifado(indice) {
    sincronizarQuantidadesEdicaoProtocoloAlmoxarifado();
    almoxarifadoItensEdicaoProtocolo.splice(indice, 1);
    renderizarItensEdicaoProtocoloAlmoxarifado();
}

async function salvarItensEdicaoProtocoloAlmoxarifado(evento) {
    evento.preventDefault();
    sincronizarQuantidadesEdicaoProtocoloAlmoxarifado();
    if (!almoxarifadoItensEdicaoProtocolo.length || almoxarifadoItensEdicaoProtocolo.some(item => !Number.isInteger(item.quantidade) || item.quantidade <= 0)) {
        mostrarAlerta('alertaDirigentes', 'Mantenha ao menos um item com quantidade válida', 'warning');
        return;
    }
    const protocoloId = Number(document.getElementById('protocoloEditarItensAlmoxarifado').value);
    const itens = almoxarifadoItensEdicaoProtocolo.map(({ item_id, quantidade }) => ({ item_id, quantidade }));
    const sucesso = await executarAcaoAlmoxarifado(`/dirigentes/almoxarifado/protocolos/${protocoloId}/itens`, 'PUT', { itens });
    if (sucesso) bootstrap.Modal.getInstance(document.getElementById('modalEditarItensProtocoloAlmoxarifado'))?.hide();
}

async function alterarStatusProtocoloAlmoxarifado(protocoloId, acao) {
    if (acao === 'devolver') {
        abrirDevolucaoAlmoxarifado(protocoloId);
        return;
    }
    const textos = { entregar: 'registrar a entrega', devolver: 'registrar a devolução', cancelar: 'cancelar o protocolo' };
    if (!confirm(`Deseja ${textos[acao]} #${protocoloId}?`)) return;
    await executarAcaoAlmoxarifado(`/dirigentes/almoxarifado/protocolos/${protocoloId}/${acao}`, 'PUT', {});
}

function abrirDevolucaoAlmoxarifado(protocoloId) {
    const protocolo = almoxarifadoProtocolosCache.find(item => Number(item.id) === Number(protocoloId));
    if (!protocolo) return;
    document.getElementById('protocoloDevolucaoAlmoxarifado').value = String(protocoloId);
    document.getElementById('tituloDevolucaoAlmoxarifado').textContent = `Registrar devolução — Protocolo #${protocoloId}`;
    const pendentes = (protocolo.itens || []).map(item => ({
        ...item,
        pendente: Number(item.quantidade) - Number(item.quantidade_devolvida || 0)
    })).filter(item => item.pendente > 0);
    document.getElementById('itensDevolucaoAlmoxarifado').innerHTML = pendentes.map(item => `
        <div class="row g-2 align-items-center border-bottom py-2">
            <div class="col-md-8"><strong>${escapeHtml(item.nome)}</strong><br><small class="text-muted">Pendente: ${item.pendente} ${escapeHtml(item.unidade)}</small></div>
            <div class="col-md-4"><label class="form-label mb-1" for="devolucaoItem${Number(item.item_id)}">Quantidade devolvida agora</label><input type="number" class="form-control devolucao-item-quantidade" id="devolucaoItem${Number(item.item_id)}" data-item-id="${Number(item.item_id)}" min="0" max="${item.pendente}" step="1" value="0"></div>
        </div>
    `).join('');
    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalDevolucaoAlmoxarifado')).show();
}

async function confirmarDevolucaoAlmoxarifado(evento) {
    evento.preventDefault();
    const protocoloId = Number(document.getElementById('protocoloDevolucaoAlmoxarifado').value);
    const itens = Array.from(document.querySelectorAll('.devolucao-item-quantidade')).map(input => ({
        item_id: Number(input.dataset.itemId),
        quantidade: Number(input.value)
    })).filter(item => item.quantidade > 0);
    if (!itens.length) {
        mostrarAlerta('alertaDirigentes', 'Informe a quantidade recebida de ao menos um item', 'warning');
        return;
    }
    const sucesso = await executarAcaoAlmoxarifado(`/dirigentes/almoxarifado/protocolos/${protocoloId}/devolver`, 'PUT', { itens });
    if (sucesso) bootstrap.Modal.getInstance(document.getElementById('modalDevolucaoAlmoxarifado'))?.hide();
}

async function executarAcaoAlmoxarifado(caminho, metodo, dados, aoConcluir) {
    try {
        const response = await fetch(`${API_URL}${caminho}`, { method: metodo, headers: getHeaders(), body: JSON.stringify(dados) });
        const resultado = await response.json().catch(() => ({}));
        if (!response.ok) {
            const mensagemErro = resultado.erro || 'Não foi possível concluir a operação';
            mostrarAlerta('alertaDirigentes', mensagemErro, 'danger');
            mostrarRetornoFlutuanteAlmoxarifado(mensagemErro, 'danger');
            return false;
        }
        aoConcluir?.();
        const mensagemSucesso = resultado.mensagem || 'Operação concluída com sucesso';
        mostrarAlerta('alertaDirigentes', mensagemSucesso, 'success');
        mostrarRetornoFlutuanteAlmoxarifado(mensagemSucesso, 'success');
        await carregarAlmoxarifado();
        return true;
    } catch (err) {
        console.error(err);
        const mensagemErro = 'Erro de comunicação com o almoxarifado';
        mostrarAlerta('alertaDirigentes', mensagemErro, 'danger');
        mostrarRetornoFlutuanteAlmoxarifado(mensagemErro, 'danger');
        return false;
    }
}

function mostrarRetornoFlutuanteAlmoxarifado(mensagem, tipo = 'success') {
    document.getElementById('retornoFlutuanteAlmoxarifado')?.remove();
    const retorno = document.createElement('div');
    retorno.id = 'retornoFlutuanteAlmoxarifado';
    retorno.className = `alert alert-${tipo} shadow-lg`;
    retorno.setAttribute('role', 'alert');
    retorno.setAttribute('aria-live', 'assertive');
    retorno.style.cssText = 'position:fixed;left:16px;right:16px;bottom:max(20px, env(safe-area-inset-bottom));z-index:99999;margin:0;max-width:720px;margin-inline:auto;font-size:16px;';
    retorno.innerHTML = `<div class="d-flex align-items-start justify-content-between gap-3"><span>${escapeHtml(mensagem)}</span><button type="button" class="btn-close flex-shrink-0" aria-label="Fechar"></button></div>`;
    retorno.querySelector('.btn-close').addEventListener('click', () => retorno.remove());
    document.body.appendChild(retorno);
    window.setTimeout(() => retorno.remove(), tipo === 'danger' ? 9000 : 5000);
}

function formatarDataHoraAlmoxarifado(valor) {
    if (!valor) return '-';
    const data = new Date(valor);
    return Number.isNaN(data.getTime()) ? escapeHtml(valor) : data.toLocaleString('pt-BR');
}

async function enviarLinkRecebimentoWhatsappAlmoxarifado(protocoloId, botao) {
    const protocolo = almoxarifadoProtocolosCache.find(item => Number(item.id) === Number(protocoloId));
    const contatos = extrairContatosWhatsappAlmoxarifado(protocolo?.solicitante_telefone);
    if (!contatos.length) {
        const mensagem = 'O solicitante não possui um telefone válido para envio pelo WhatsApp.';
        mostrarAlerta('alertaDirigentes', mensagem, 'warning');
        mostrarRetornoFlutuanteAlmoxarifado(mensagem, 'warning');
        return;
    }
    if (botao?.disabled) return;
    const textoOriginal = botao?.textContent || 'Enviar recebimento pelo WhatsApp';
    if (botao) {
        botao.disabled = true;
        botao.textContent = 'Abrindo WhatsApp...';
    }
    try {
        const response = await fetch(`${API_URL}/dirigentes/almoxarifado/protocolos/${protocoloId}/link-recebimento`, {
            method: 'POST', headers: getHeaders(), body: '{}'
        });
        const resultado = await response.json();
        if (!response.ok) throw new Error(resultado.erro || 'Não foi possível gerar o link');
        const mensagem = `Olá, ${protocolo.solicitante}. Confirme o recebimento dos materiais do protocolo #${protocoloId} acessando o link: ${resultado.link}`;
        mostrarOpcoesEnvioWhatsappAlmoxarifado(contatos, mensagem, resultado.link);
        if (botao?.isConnected) {
            botao.disabled = false;
            botao.textContent = textoOriginal;
        }
    } catch (err) {
        console.error(err);
        mostrarAlerta('alertaDirigentes', err.message || 'Erro ao abrir o envio pelo WhatsApp', 'danger');
        if (botao?.isConnected) {
            botao.disabled = false;
            botao.textContent = textoOriginal;
        }
    }
}

function extrairContatosWhatsappAlmoxarifado(valor) {
    const texto = String(valor || '');
    const contatos = [];
    const adicionar = (rotulo, telefone) => {
        const numero = normalizarTelefoneWhatsappAlmoxarifado(telefone);
        if (numero && !contatos.some(contato => contato.numero === numero)) contatos.push({ rotulo, numero });
    };
    const esposa = texto.match(/Esposa:\s*([^|]+)/i)?.[1];
    const marido = texto.match(/Marido:\s*([^|]+)/i)?.[1];
    if (esposa || marido) {
        adicionar('Enviar para a esposa', esposa);
        adicionar('Enviar para o marido', marido);
        return contatos;
    }
    const numeros = texto.match(/(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?\d{4,5}[-\s]?\d{4}/g) || [texto];
    numeros.forEach((telefone, indice) => adicionar(numeros.length > 1 ? `Enviar para o contato ${indice + 1}` : 'Abrir WhatsApp', telefone));
    return contatos;
}

function mostrarOpcoesEnvioWhatsappAlmoxarifado(contatos, mensagem, linkCurto) {
    document.getElementById('opcoesWhatsappAlmoxarifado')?.remove();
    const painel = document.createElement('div');
    painel.id = 'opcoesWhatsappAlmoxarifado';
    painel.className = 'alert alert-success shadow-lg';
    painel.setAttribute('role', 'dialog');
    painel.setAttribute('aria-label', 'Enviar comprovante pelo WhatsApp');
    painel.style.cssText = 'position:fixed;left:16px;right:16px;bottom:max(20px, env(safe-area-inset-bottom));z-index:100000;margin:0;max-width:720px;margin-inline:auto;font-size:16px;';
    const botoes = contatos.map(contato => {
        const url = `https://wa.me/${contato.numero}?text=${encodeURIComponent(mensagem)}`;
        return `<button type="button" class="btn btn-success" onclick="abrirWhatsAppComJanelaDirigente(null, '${escapeAttr(url)}')">${escapeHtml(contato.rotulo)}</button>`;
    }).join('');
    painel.innerHTML = `<div class="d-flex justify-content-between align-items-start gap-3 mb-2"><strong>Link curto gerado. Escolha o destinatário:</strong><button type="button" class="btn-close flex-shrink-0" aria-label="Fechar"></button></div><div class="d-flex flex-wrap gap-2">${botoes}<button type="button" class="btn btn-outline-secondary copiar-link-almoxarifado">Copiar link</button></div>`;
    painel.querySelector('.btn-close').addEventListener('click', () => painel.remove());
    painel.querySelector('.copiar-link-almoxarifado').addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(linkCurto);
            mostrarRetornoFlutuanteAlmoxarifado('Link curto copiado.', 'success');
        } catch (_) {
            window.prompt('Copie o link curto:', linkCurto);
        }
    });
    document.body.appendChild(painel);
}

async function registrarEntregaAlmoxarifado(protocoloId, botao) {
    if (botao?.disabled) return;
    const textoOriginal = botao?.textContent || 'Solicitar assinatura';
    if (botao) {
        botao.disabled = true;
        botao.textContent = 'Gerando assinatura...';
    }
    const sucesso = await executarAcaoAlmoxarifado(
        `/dirigentes/almoxarifado/protocolos/${protocoloId}/entregar`, 'PUT', {}
    );
    if (sucesso) {
        mostrarRetornoFlutuanteAlmoxarifado('Entrega registrada. Gerando o link de assinatura...', 'success');
        await enviarLinkRecebimentoWhatsappAlmoxarifado(protocoloId, null);
        return;
    }
    if (botao?.isConnected) {
        botao.disabled = false;
        botao.textContent = textoOriginal;
    }
}

function normalizarTelefoneWhatsappAlmoxarifado(valor) {
    let numeros = String(valor || '').replace(/\D/g, '');
    if (numeros.startsWith('55') && (numeros.length === 12 || numeros.length === 13)) return numeros;
    if (numeros.length === 10 || numeros.length === 11) numeros = `55${numeros}`;
    return numeros.length === 12 || numeros.length === 13 ? numeros : '';
}

function formatarCpfProtocoloAlmoxarifado(valor) {
    const numeros = String(valor || '').replace(/\D/g, '');
    return numeros.length === 11
        ? numeros.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
        : (valor || '-');
}

function formatarTelefoneProtocoloAlmoxarifado(valor) {
    const numeros = String(valor || '').replace(/\D/g, '');
    if (numeros.length === 11) return numeros.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3');
    if (numeros.length === 10) return numeros.replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3');
    return valor || '-';
}
