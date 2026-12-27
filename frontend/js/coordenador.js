const API_URL = window.location.protocol === 'file:' ? 'http://localhost:5000/api' : window.location.origin + '/api';
const TAMANHO_MAXIMO_FOTO_MB = 3;
const TAMANHO_MAXIMO_FOTO_BYTES = TAMANHO_MAXIMO_FOTO_MB * 1024 * 1024;
const ABA_ATUAL_COORDENADOR_KEY = 'coordenadorAbaAtual';
const PERCENTUAL_TAXA_CARTAO = 0.08;
const PERCENTUAL_TAXA_PIX = 0.01;
let participantesEquipeCache = [];
let alteracaoStatusPendente = null;
let pagamentosEquipeCache = [];
let pagamentoConfirmacaoPendente = null;
let blusasEquipeCache = [];
let blusaAdicionarPendente = null;
let blusaConfirmacaoPendente = null;
let pedidosBlusaBloqueadosCoordenador = false;
let pagamentosMercadoPagoBloqueados = false;
let carografoEscritaCache = [];
let restricoesAlimentaresCache = [];
let restricoesMedicasCache = [];
let restricoesMedicasGeraisCache = [];
const participantesChamadaCache = new Map();
let reuniaoRevelacaoEquipesAconteceu = false;
let linkCheckoutCartaoProprioAtual = '';
let pagamentoProprioMonitoradoId = null;
let intervaloMonitoramentoPagamentoProprio = null;
let tentativasMonitoramentoPagamentoProprio = 0;
let reunioesCoordenadorCache = [];

if (!getToken()) {
    window.location.href = 'index.html';
}

document.addEventListener('DOMContentLoaded', async () => {
    renderizarCamposExperiencia('camposExperienciaCoordenador', 'coordenador');
    configurarCampoParoquia('paroquiaCoordenador', 'campoOutraParoquiaCoordenador');
    configurarRestricaoSimNao('temRestricaoMedicaCoord', 'campoRestricaoMedicaCoord', 'restricaoMedicaCoord');
    configurarRestricaoSimNao('temRestricaoAlimentarCoord', 'campoRestricaoAlimentarCoord', 'restricaoAlimentarCoord');
    configurarRestricaoSimNao('temRestricaoMedicacaoCoord', 'campoRestricaoMedicacaoCoord', 'restricaoMedicacaoCoord');
    document.getElementById('anoEncontroCoordenador')?.addEventListener('input', limitarCampoNumerico);
    configurarPersistenciaAbas(ABA_ATUAL_COORDENADOR_KEY);
    configurarFiltrosCarografoEscrita();
    const usuarioPerfil = await carregarPerfilCoordenador();
    const usuarioListaEspera = Number(usuarioPerfil?.lista_espera || 0) === 1;
    const coordenadorEcri = ehCoordenadorDoMovimentoEcri(usuarioPerfil);
    const dashboardLiberado = await aplicarRestricaoEntregaPastasCoordenador();
    configurarAbaCarografoEscrita(usuarioPerfil?.equipe, reuniaoRevelacaoEquipesAconteceu);
    alternarAbasCoordenadorPorListaEspera(usuarioListaEspera);
    configurarAcessoCoordenadorEcri(usuarioPerfil);

    if ((dashboardLiberado || coordenadorEcri) && !usuarioListaEspera) {
        if (!coordenadorEcri) {
            carregarPagamentos();
            carregarBlusas();
        }
        carregarPagamentoProprio();
        carregarConfirmacoes();
        carregarReunioes();
        abrirAbaPersistida(ABA_ATUAL_COORDENADOR_KEY, 'meuPerfil');
    } else {
        abrirAbaCoordenadorMeuPerfil();
    }
});

function ehCoordenadorDoMovimentoEcri(usuario) {
    return usuario?.perfil === 'coordenador'
        && String(usuario.movimento_origem || '').trim().toUpperCase() === 'ECRI';
}

function configurarAcessoCoordenadorEcri(usuario) {
    if (!ehCoordenadorDoMovimentoEcri(usuario)) return;

    document.getElementById('abaSolicitarMinhaBlusa')?.classList.remove('d-none');
    document.getElementById('solicitarMinhaBlusa')?.classList.remove('d-none');
    const abasPermitidas = new Set([
        '#meuPerfil', '#pagamentoProprio', '#solicitarMinhaBlusa', '#confirmacoes', '#restricoesMedicas', '#reunioes'
    ]);
    document.querySelectorAll('.nav-tabs a[data-bs-toggle="tab"]').forEach((link) => {
        const item = link.closest('.nav-item');
        if (!item) return;
        if (abasPermitidas.has(link.getAttribute('href'))) {
            delete item.dataset.ocultoEntregaPastas;
            if (item.dataset.ocultoListaEspera !== '1') item.style.display = '';
            return;
        }
        item.dataset.ocultoCoordenadorEcri = '1';
        item.style.display = 'none';
    });

    document.querySelectorAll('.tab-content > .tab-pane').forEach((pane) => {
        if (!abasPermitidas.has(`#${pane.id}`)) pane.classList.remove('show', 'active');
    });

    const abaSalva = `#${localStorage.getItem(ABA_ATUAL_COORDENADOR_KEY) || ''}`;
    if (!abasPermitidas.has(abaSalva)) abrirAbaCoordenadorMeuPerfil();
}

document.addEventListener('click', (e) => {
    const botaoCancelarReuniao = e.target.closest('.btn-cancelar-reuniao');
    if (botaoCancelarReuniao) {
        abrirConfirmacaoCancelarReuniao(Number(botaoCancelarReuniao.dataset.reuniaoId));
        return;
    }

    const botaoChamada = e.target.closest('.btn-abrir-chamada');
    if (botaoChamada) {
        abrirChamada(Number(botaoChamada.dataset.reuniaoId));
        return;
    }

    const botaoPerfil = e.target.closest('.btn-perfil-participante');
    if (botaoPerfil) {
        abrirModalPerfilParticipante(Number(botaoPerfil.dataset.usuarioId), botaoPerfil.dataset.tipoCadastro);
    }
});

async function aplicarRestricaoEntregaPastasCoordenador() {
    const usuario = obterUsuarioLogadoCoordenador();
    if (usuario?.perfil && usuario.perfil !== 'coordenador') {
        return true;
    }

    try {
        const response = await fetch(`${API_URL}/coordenador/configuracoes-dashboard`, {
            headers: getHeaders()
        });
        const configuracoes = await response.json();

        if (!response.ok) {
            console.error(configuracoes.erro || 'Erro ao carregar configurações do dashboard');
            return true;
        }

        const liberado = Boolean(configuracoes.reuniao_entrega_pastas);
        reuniaoRevelacaoEquipesAconteceu = Boolean(configuracoes.reuniao_revelacao_equipes);
        alternarAbasCoordenadorPorEntregaPastas(liberado);
        return liberado;
    } catch (err) {
        console.error(err);
        return true;
    }
}

function alternarAbasCoordenadorPorEntregaPastas(liberado) {
    document.querySelectorAll('.nav-tabs a[data-bs-toggle="tab"]').forEach((link) => {
        const item = link.closest('.nav-item');
        if (!item) return;
        const abaSempreLiberada = ['#meuPerfil', '#solicitacaoAlmoxarifado'].includes(link.getAttribute('href'));
        if (!liberado && !abaSempreLiberada) {
            item.dataset.ocultoEntregaPastas = '1';
            item.style.display = 'none';
        } else if (item.dataset.ocultoEntregaPastas === '1') {
            delete item.dataset.ocultoEntregaPastas;
            item.style.display = '';
        }
    });

    document.querySelectorAll('.tab-content > .tab-pane').forEach((pane) => {
        const abaSempreLiberada = ['meuPerfil', 'solicitacaoAlmoxarifado'].includes(pane.id);
        if (!liberado && !abaSempreLiberada) {
            pane.classList.remove('show', 'active');
        }
    });
}

function alternarAbasCoordenadorPorListaEspera(listaEspera) {
    document.querySelectorAll('.nav-tabs a[data-bs-toggle="tab"]').forEach((link) => {
        const item = link.closest('.nav-item');
        if (!item) return;
        const abaPermitida = ['#meuPerfil', '#solicitacaoAlmoxarifado'].includes(link.getAttribute('href'));
        if (listaEspera && !abaPermitida) {
            item.dataset.ocultoListaEspera = '1';
            item.style.display = 'none';
        } else if (item.dataset.ocultoListaEspera === '1') {
            delete item.dataset.ocultoListaEspera;
            if (item.dataset.ocultoEntregaPastas !== '1') item.style.display = '';
        }
    });

    if (listaEspera) {
        document.querySelectorAll('.tab-content > .tab-pane').forEach((pane) => {
            if (!['meuPerfil', 'solicitacaoAlmoxarifado'].includes(pane.id)) {
                pane.classList.remove('show', 'active');
            }
        });
        abrirAbaCoordenadorMeuPerfil();
    }
}

function abrirAbaCoordenadorMeuPerfil() {
    localStorage.setItem(ABA_ATUAL_COORDENADOR_KEY, 'meuPerfil');
    const abaPerfil = document.querySelector('a[href="#meuPerfil"]');
    if (abaPerfil && window.bootstrap?.Tab) {
        bootstrap.Tab.getOrCreateInstance(abaPerfil).show();
    }
}

function obterUsuarioLogadoCoordenador() {
    try {
        return JSON.parse(localStorage.getItem('usuario') || 'null');
    } catch (err) {
        return null;
    }
}

document.getElementById('formSolicitarMinhaBlusa')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tamanho = document.getElementById('tamanhoMinhaBlusaCoordenador').value;

    try {
        const response = await fetch(`${API_URL}/equipista/solicitar-blusa`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ tamanho })
        });
        const data = await response.json();

        if (!response.ok) {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao solicitar blusa', 'danger');
            return;
        }

        mostrarAlerta('alertaCoordenador', 'Blusa solicitada com sucesso!', 'success');
        e.currentTarget.reset();
        carregarPagamentoProprio();
    } catch (err) {
        console.error(err);
        mostrarAlerta('alertaCoordenador', 'Erro ao solicitar blusa', 'danger');
    }
});

// Carregar perfil do coordenador
async function carregarPerfilCoordenador() {
    try {
        const response = await fetch(`${API_URL}/coordenador/meu-perfil`, {
            headers: getHeaders()
        });
        
        const usuario = await response.json();
        
        document.getElementById('emailCoordenador').value = usuario.email;
        document.getElementById('nomeCompletoCoordenador').value = usuario.nome_completo;
        document.getElementById('nomeCrachaCoordenador').value = usuario.nome_cracha || '';
        document.getElementById('telefoneCoordenador').value = usuario.telefone;
        preencherParoquia('paroquiaCoordenador', 'outraParoquiaCoordenador', 'campoOutraParoquiaCoordenador', usuario.paroquia);
        document.getElementById('equipeCoordenador').value = usuario.equipe || 'Não escalado';
        marcarMovimentoOrigem('movimentoCoordenador', usuario.movimento_origem);
        document.getElementById('anoEncontroCoordenador').value = usuario.ano_encontro || '';
        preencherRestricaoSimNao('temRestricaoMedicaCoord', 'campoRestricaoMedicaCoord', 'restricaoMedicaCoord', usuario.restricao_medica || '');
        preencherRestricaoSimNao('temRestricaoAlimentarCoord', 'campoRestricaoAlimentarCoord', 'restricaoAlimentarCoord', usuario.restricao_alimentar || '');
        preencherRestricaoSimNao('temRestricaoMedicacaoCoord', 'campoRestricaoMedicacaoCoord', 'restricaoMedicacaoCoord', usuario.restricao_medicacao || '');
        carregarExperienciaPerfil('coordenador', usuario);
        configurarAbaCarografoEscrita(usuario.equipe);
        configurarAbaRestricaoAlimentar(usuario.equipe);
        configurarAbaRestricoesMedicas(usuario.equipe);
        configurarAbaRestricoesMedicasGerais(usuario.equipe);
        
        if (usuario.foto_perfil) {
            document.getElementById('fotoPreviewCoordenador').src = usuario.foto_perfil;
            document.getElementById('fotoPreviewCoordenador').style.display = 'block';
        }
        return usuario;
    } catch (err) {
        console.error(err);
        return null;
    }
}

// Atualizar perfil do coordenador
document.getElementById('formPerfilCoordenador')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const nomeCracha = document.getElementById('nomeCrachaCoordenador').value;
    const paroquia = obterParoquia('paroquiaCoordenador', 'outraParoquiaCoordenador');
    const movimento = obterMovimentoOrigem('movimentoCoordenador');
    const anoEncontro = somenteNumeros(document.getElementById('anoEncontroCoordenador').value);
    const restricaoMedica = obterRestricaoSimNao('temRestricaoMedicaCoord', 'restricaoMedicaCoord', 'restrição médica');
    const restricaoAlimentar = obterRestricaoSimNao('temRestricaoAlimentarCoord', 'restricaoAlimentarCoord', 'restrição alimentar');
    const restricaoMedicacao = obterRestricaoSimNao('temRestricaoMedicacaoCoord', 'restricaoMedicacaoCoord', 'restrição à medicação');

    if (restricaoMedica.erro || restricaoAlimentar.erro || restricaoMedicacao.erro) {
        mostrarAlerta('alertaCoordenador', restricaoMedica.erro || restricaoAlimentar.erro || restricaoMedicacao.erro, 'warning');
        return;
    }
    const fotoPerfil = document.getElementById('fotoPerfilCoordenador').files[0];
    
    let fotoBase64 = null;

    if (!anoEncontroValido(anoEncontro)) {
        mostrarAlerta('alertaCoordenador', 'Informe um ano do encontro válido', 'warning');
        return;
    }

    if (!paroquiaValida(paroquia)) {
        mostrarAlerta('alertaCoordenador', 'Informe a paróquia à qual você pertence', 'warning');
        return;
    }
    
    if (fotoPerfil) {
        if (!fotoDentroDoLimite(fotoPerfil)) {
            mostrarAlerta('alertaCoordenador', `A foto deve ser JPG, JPEG, PNG, HEIF ou WEBP e ter no máximo ${TAMANHO_MAXIMO_FOTO_MB}MB`, 'warning');
            return;
        }

        try {
            fotoBase64 = await converterParaBase64(fotoPerfil);
        } catch (err) {
            mostrarAlerta('alertaCoordenador', err.message || 'Erro ao otimizar a foto', 'warning');
            return;
        }
        document.getElementById('fotoPreviewCoordenador').src = fotoBase64;
        document.getElementById('fotoPreviewCoordenador').style.display = 'block';
    }
    
    try {
        const response = await fetch(`${API_URL}/coordenador/meu-perfil`, {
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
                ...obterExperienciaPerfil('coordenador')
            })
        });
        
        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Perfil atualizado com sucesso!', 'success');
        } else {
            const mensagem = await lerErroResposta(response, 'Erro ao atualizar perfil');
            mostrarAlerta('alertaCoordenador', mensagem, 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao atualizar perfil', 'danger');
        console.error(err);
    }
});

function configurarAbaCarografoEscrita(equipe, revelacaoAconteceu = reuniaoRevelacaoEquipesAconteceu) {
    const carografoLiberado = normalizarTextoFiltroCoordenador(equipe) === 'ESCRITA' && revelacaoAconteceu;
    document.getElementById('abaCarografoEscrita')?.classList.toggle('d-none', !carografoLiberado);
    document.getElementById('carografoEscrita')?.classList.toggle('d-none', !carografoLiberado);

    if (carografoLiberado) {
        carregarCarografoEscrita();
    } else if (localStorage.getItem(ABA_ATUAL_COORDENADOR_KEY) === 'carografoEscrita') {
        localStorage.setItem(ABA_ATUAL_COORDENADOR_KEY, 'meuPerfil');
        const abaPerfil = document.querySelector('a[href="#meuPerfil"]');
        if (abaPerfil && window.bootstrap?.Tab) {
            bootstrap.Tab.getOrCreateInstance(abaPerfil).show();
        }
    }
}

function configurarAbaRestricaoAlimentar(equipe) {
    const ranguinho = normalizarTextoFiltroCoordenador(equipe) === 'RANGUINHO';
    document.getElementById('abaRestricaoAlimentar')?.classList.toggle('d-none', !ranguinho);
    document.getElementById('restricaoAlimentar')?.classList.toggle('d-none', !ranguinho);

    if (ranguinho) {
        carregarRestricoesAlimentares();
    } else if (localStorage.getItem(ABA_ATUAL_COORDENADOR_KEY) === 'restricaoAlimentar') {
        localStorage.setItem(ABA_ATUAL_COORDENADOR_KEY, 'meuPerfil');
        const abaPerfil = document.querySelector('a[href="#meuPerfil"]');
        if (abaPerfil && window.bootstrap?.Tab) {
            bootstrap.Tab.getOrCreateInstance(abaPerfil).show();
        }
    }
}

async function carregarRestricoesAlimentares() {
    const container = document.getElementById('tabelaRestricaoAlimentar');
    if (!container) return;

    try {
        const response = await fetch(`${API_URL}/coordenador/restricoes-alimentares`, {
            headers: getHeaders()
        });
        const usuarios = await response.json();

        if (!response.ok) {
            container.innerHTML = `<div class="alert alert-danger">${escapeHtml(usuarios.erro || 'Erro ao carregar restrições alimentares.')}</div>`;
            return;
        }

        restricoesAlimentaresCache = Array.isArray(usuarios)
            ? usuarios.filter(usuario => possuiRestricaoAlimentar(usuario.restricao_alimentar))
            : [];
        renderizarRestricoesAlimentares();
    } catch (err) {
        container.innerHTML = '<div class="alert alert-danger">Erro ao carregar restrições alimentares.</div>';
        console.error(err);
    }
}

function configurarAbaRestricoesMedicas(equipe) {
    const equipeNormalizada = normalizarTextoFiltroCoordenador(equipe);
    const possuiEquipe = Boolean(equipeNormalizada) && equipeNormalizada !== 'SEM EQUIPE';
    document.getElementById('abaRestricoesMedicas')?.classList.toggle('d-none', !possuiEquipe);
    document.getElementById('restricoesMedicas')?.classList.toggle('d-none', !possuiEquipe);

    if (possuiEquipe) {
        carregarRestricoesMedicas();
    } else if (localStorage.getItem(ABA_ATUAL_COORDENADOR_KEY) === 'restricoesMedicas') {
        localStorage.setItem(ABA_ATUAL_COORDENADOR_KEY, 'meuPerfil');
        const abaPerfil = document.querySelector('a[href="#meuPerfil"]');
        if (abaPerfil && window.bootstrap?.Tab) bootstrap.Tab.getOrCreateInstance(abaPerfil).show();
    }
}

function configurarAbaRestricoesMedicasGerais(equipe) {
    const boaAcao = normalizarTextoFiltroCoordenador(equipe) === 'BOA ACAO';
    document.getElementById('abaRestricoesMedicasGerais')?.classList.toggle('d-none', !boaAcao);
    document.getElementById('restricoesMedicasGerais')?.classList.toggle('d-none', !boaAcao);
    if (boaAcao) carregarRestricoesMedicasGerais();
}

async function carregarRestricoesMedicasGerais() {
    const container = document.getElementById('tabelaRestricoesMedicasGerais');
    if (!container) return;
    try {
        const response = await fetch(`${API_URL}/coordenador/restricoes-medicas-gerais`, { headers: getHeaders() });
        const usuarios = await response.json();
        if (!response.ok) {
            container.innerHTML = `<div class="alert alert-danger">${escapeHtml(usuarios.erro || 'Erro ao carregar restrições gerais.')}</div>`;
            return;
        }
        restricoesMedicasGeraisCache = Array.isArray(usuarios)
            ? usuarios.filter(usuario => possuiRestricaoAlimentar(usuario.restricao_medica) || possuiRestricaoAlimentar(usuario.restricao_medicacao))
            : [];
        renderizarRestricoesMedicasGerais();
    } catch (err) {
        container.innerHTML = '<div class="alert alert-danger">Erro ao carregar restrições gerais.</div>';
        console.error(err);
    }
}

function renderizarRestricoesMedicasGerais() {
    const container = document.getElementById('tabelaRestricoesMedicasGerais');
    if (!container) return;
    if (!restricoesMedicasGeraisCache.length) {
        container.innerHTML = '<div class="alert alert-info">Nenhum usuário confirmado possui restrição médica ou a medicamento.</div>';
        return;
    }
    const linhas = restricoesMedicasGeraisCache.map(usuario => {
        const foto = usuario.foto_perfil
            ? `<button type="button" class="btn p-0 border-0 rounded-circle" style="cursor:zoom-in" onclick="abrirFotoRestricaoMedicaGeral(${Number(usuario.id)})" aria-label="Ampliar foto de ${escapeAttr(usuario.nome_cracha || usuario.nome_completo || '')}">${renderizarFotoLazyCoordenador(usuario, 46)}</button>`
            : renderizarFotoLazyCoordenador(usuario, 46);
        const medica = possuiRestricaoAlimentar(usuario.restricao_medica) ? usuario.restricao_medica : '-';
        const medicacao = possuiRestricaoAlimentar(usuario.restricao_medicacao) ? usuario.restricao_medicacao : '-';
        return `<tr><td>${foto}</td><td>${escapeHtml(usuario.nome_cracha || usuario.nome_completo || '-')}</td><td>${escapeHtml(medica)}</td><td>${escapeHtml(medicacao)}</td></tr>`;
    }).join('');
    container.innerHTML = `<table class="table table-hover align-middle"><thead><tr><th>Foto</th><th>Nome</th><th>Restrição médica</th><th>Restrição a medicamento</th></tr></thead><tbody>${linhas}</tbody></table>`;
    observarFotosLazyCoordenador(container);
}

function abrirFotoRestricaoMedicaGeral(usuarioId) {
    abrirModalFotoRestricaoUsuario(restricoesMedicasGeraisCache.find(item => Number(item.id) === Number(usuarioId)));
}

async function carregarRestricoesMedicas() {
    const container = document.getElementById('tabelaRestricoesMedicas');
    if (!container) return;

    try {
        const response = await fetch(`${API_URL}/coordenador/restricoes-medicas`, { headers: getHeaders() });
        const usuarios = await response.json();
        if (!response.ok) {
            container.innerHTML = `<div class="alert alert-danger">${escapeHtml(usuarios.erro || 'Erro ao carregar restrições.')}</div>`;
            return;
        }

        restricoesMedicasCache = Array.isArray(usuarios)
            ? usuarios.filter(usuario => possuiRestricaoAlimentar(usuario.restricao_medica)
                || possuiRestricaoAlimentar(usuario.restricao_medicacao)
                || possuiRestricaoAlimentar(usuario.restricao_alimentar))
            : [];
        renderizarRestricoesMedicas();
    } catch (err) {
        container.innerHTML = '<div class="alert alert-danger">Erro ao carregar restrições.</div>';
        console.error(err);
    }
}

function renderizarRestricoesMedicas() {
    const container = document.getElementById('tabelaRestricoesMedicas');
    if (!container) return;
    if (!restricoesMedicasCache.length) {
        container.innerHTML = '<div class="alert alert-info">Nenhum usuário confirmado da equipe possui restrições.</div>';
        return;
    }

    const linhas = restricoesMedicasCache.map(usuario => {
        const foto = usuario.foto_perfil
            ? `<button type="button" class="btn p-0 border-0 rounded-circle" style="cursor:zoom-in" onclick="abrirFotoRestricaoMedica(${Number(usuario.id)})" aria-label="Ampliar foto de ${escapeAttr(usuario.nome_cracha || usuario.nome_completo || '')}">${renderizarFotoLazyCoordenador(usuario, 46)}</button>`
            : renderizarFotoLazyCoordenador(usuario, 46);
        const medica = possuiRestricaoAlimentar(usuario.restricao_medica) ? usuario.restricao_medica : '-';
        const medicacao = possuiRestricaoAlimentar(usuario.restricao_medicacao) ? usuario.restricao_medicacao : '-';
        const alimentar = possuiRestricaoAlimentar(usuario.restricao_alimentar) ? usuario.restricao_alimentar : '-';
        return `<tr><td>${foto}</td><td>${escapeHtml(usuario.nome_cracha || usuario.nome_completo || '-')}</td><td>${escapeHtml(medica)}</td><td>${escapeHtml(medicacao)}</td><td>${escapeHtml(alimentar)}</td></tr>`;
    }).join('');

    container.innerHTML = `<table class="table table-hover align-middle"><thead><tr><th>Foto</th><th>Nome</th><th>Restrição médica</th><th>Restrição a medicamento</th><th>Restrição alimentar</th></tr></thead><tbody>${linhas}</tbody></table>`;
    observarFotosLazyCoordenador(container);
}

function abrirFotoRestricaoMedica(usuarioId) {
    const usuario = restricoesMedicasCache.find(item => Number(item.id) === Number(usuarioId));
    abrirModalFotoRestricaoUsuario(usuario);
}

function possuiRestricaoAlimentar(restricao) {
    const valor = String(restricao || '')
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

    return valor !== '' && !['nao', 'n', 'nenhum', 'nenhuma', 'sem restricao'].includes(valor);
}

function renderizarRestricoesAlimentares() {
    const container = document.getElementById('tabelaRestricaoAlimentar');
    if (!container) return;

    if (!restricoesAlimentaresCache.length) {
        container.innerHTML = '<div class="alert alert-info">Nenhum usuário confirmado com restrição alimentar.</div>';
        return;
    }

    const linhas = restricoesAlimentaresCache.map((usuario) => {
        const fotoHtml = usuario.foto_perfil
            ? `<button type="button" class="btn p-0 border-0 rounded-circle" style="cursor:zoom-in" onclick="abrirFotoRestricao(${Number(usuario.id)})" aria-label="Ampliar foto de ${escapeAttr(usuario.nome_cracha || usuario.nome_completo || '')}">${renderizarFotoLazyCoordenador(usuario, 46)}</button>`
            : renderizarFotoLazyCoordenador(usuario, 46);

        return `
            <tr>
                <td>${fotoHtml}</td>
                <td>${escapeHtml(usuario.nome_cracha || usuario.nome_completo || '-')}</td>
                <td>${escapeHtml(usuario.restricao_alimentar || '-')}</td>
            </tr>
        `;
    }).join('');

    container.innerHTML = `
        <table class="table table-hover align-middle">
            <thead>
                <tr>
                    <th>Foto</th>
                    <th>Nome do crachá</th>
                    <th>Restrição alimentar</th>
                </tr>
            </thead>
            <tbody>${linhas}</tbody>
        </table>
    `;
    observarFotosLazyCoordenador(container);
}

function abrirFotoRestricao(usuarioId) {
    const usuario = restricoesAlimentaresCache.find(item => Number(item.id) === Number(usuarioId));
    abrirModalFotoRestricaoUsuario(usuario);
}

function abrirModalFotoRestricaoUsuario(usuario) {
    const modalEl = document.getElementById('modalFotoRestricao');
    const imagemEl = document.getElementById('imagemFotoRestricao');
    const nomeEl = document.getElementById('nomeFotoRestricao');
    if (!usuario?.foto_perfil || !modalEl || !imagemEl || !nomeEl || !window.bootstrap?.Modal) return;

    const nome = usuario.nome_cracha || usuario.nome_completo || 'Usuário';
    imagemEl.src = usuario.foto_perfil;
    imagemEl.alt = `Foto ampliada de ${nome}`;
    nomeEl.textContent = nome;
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}
// Atualizar restrições (dispara o formulário de perfil)
document.getElementById('formRestricoesCoord')?.addEventListener('submit', (e) => {
    e.preventDefault();
    document.getElementById('formPerfilCoordenador').dispatchEvent(new Event('submit'));
});

// Carregar pagamentos da equipe
function alinharRegistrosComParticipantes(participantes, registros, statusPadrao) {
    const porUsuario = new Map();
    registros.forEach(registro => {
        const chave = `${registro.tipo_cadastro || 'usuario'}:${Number(registro.usuario_id)}`;
        if (!porUsuario.has(chave)) porUsuario.set(chave, []);
        porUsuario.get(chave).push(registro);
    });
    return participantes.flatMap(participante => {
        const tipo = participante.tipo_cadastro || 'usuario';
        const itens = porUsuario.get(`${tipo}:${Number(participante.id)}`) || [{ id: null, status: statusPadrao }];
        return itens.map(item => ({
            ...item,
            usuario_id: tipo === 'externo' ? -Number(participante.id) : Number(participante.id),
            tipo_cadastro: tipo,
            status_participacao: participante.status,
            nome_completo: participante.nome_completo,
            foto_perfil: participante.foto_perfil,
            nome_cracha: participante.nome_cracha
        }));
    });
}

async function carregarPagamentos() {
    try {
        const [response, responseParticipantes] = await Promise.all([
            fetch(`${API_URL}/coordenador/pagamentos-pendentes`, { headers: getHeaders() }),
            fetch(`${API_URL}/coordenador/participantes-equipe`, { headers: getHeaders() })
        ]);
        if (!response.ok || !responseParticipantes.ok) throw new Error('Erro ao carregar pagamentos da equipe');
        
        const data = await response.json();
        const participantes = await responseParticipantes.json();
        const pagamentos = alinharRegistrosComParticipantes(participantes, Array.isArray(data) ? data : (data.pagamentos || []), 'sem_pagamento');
        const resumo = {
            valorRecebido: pagamentos.filter(p => p.id && p.status === 'confirmado').reduce((total, p) => total + Number(p.valor || 0), 0),
            valorFaltaReceber: pagamentos.filter(p => p.id && p.status !== 'confirmado').reduce((total, p) => total + Number(p.valor || 0), 0)
        };
        pagamentosEquipeCache = pagamentos;

        document.getElementById('valorRecebidoPagamentos').textContent = formatarMoeda(resumo.valorRecebido || 0);
        document.getElementById('valorFaltaReceberPagamentos').textContent = formatarMoeda(resumo.valorFaltaReceber || 0);
        
        let html = '<table class="table table-hover"><thead><tr><th>Foto</th><th>Usuário</th><th>Tipo</th><th>Valor</th><th>Status</th><th>Baixa</th><th>Ação</th></tr></thead><tbody>';
        
        pagamentos.forEach(p => {
            const fotoHtml = renderizarFotoLazyCoordenador(p, 40);
            const confirmado = p.status === 'confirmado';
            const pendente = p.status === 'pendente';
            const statusHtml = obterStatusBadge(p.status);
            const baixaHtml = confirmado
                ? formatarBaixaPagamentoCoordenador(p)
                : '-';
            const acaoHtml = pendente && p.id
                ? `<button class="btn btn-sm btn-success" onclick="abrirModalConfirmarPagamento(${Number(p.id)})">Confirmar</button>`
                : '-';
            
            html += `<tr>
                <td>${fotoHtml}</td>
                <td>${escapeHtml(p.nome_completo || '')}${p.tipo_cadastro === 'externo' ? '<br><span class="badge bg-secondary">Sem cadastro</span>' : ''}</td>
                <td>${escapeHtml(p.tipo || 'taxa')}</td>
                <td>${p.id ? formatarMoeda(p.valor || 0) : '-'}</td>
                <td>${statusHtml}</td>
                <td>${baixaHtml}</td>
                <td>${acaoHtml}</td>
            </tr>`;
        });
        
        html += '</tbody></table>';
        const containerPagamentos = document.getElementById('tabelaPagamentos');
        containerPagamentos.innerHTML = html;
        observarFotosLazyCoordenador(containerPagamentos);
    } catch (err) {
        console.error(err);
    }
}

async function carregarBlusas() {
    try {
        const [response, responseConfig, responseParticipantes] = await Promise.all([
            fetch(`${API_URL}/coordenador/solicitacoes-blusa`, { headers: getHeaders() }),
            fetch(`${API_URL}/coordenador/configuracoes-blusa`, { headers: getHeaders() }),
            fetch(`${API_URL}/coordenador/participantes-equipe`, { headers: getHeaders() })
        ]);
        if (!response.ok || !responseConfig.ok || !responseParticipantes.ok) throw new Error('Erro ao carregar blusas da equipe');
        
        const blusas = await response.json();
        const config = await responseConfig.json();
        const participantes = await responseParticipantes.json();
        blusasEquipeCache = alinharRegistrosComParticipantes(participantes, Array.isArray(blusas) ? blusas : [], 'sem_solicitacao');
        pedidosBlusaBloqueadosCoordenador = Boolean(config.pedidos_bloqueados);
        renderizarResumoBlusas(blusasEquipeCache);
        
        const valorPendentePorUsuario = blusasEquipeCache.reduce((acc, item) => {
            if (!item.id || item.status === 'confirmado') return acc;
            const usuarioId = Number(item.usuario_id);
            acc[usuarioId] = (acc[usuarioId] || 0) + Number(item.valor || 0);
            return acc;
        }, {});

        let html = '<table class="table table-hover"><thead><tr><th>Foto</th><th>Usuário</th><th>Tamanho</th><th>Valor</th><th>Status</th><th>Baixa</th><th>Ação</th></tr></thead><tbody>';
        
        blusasEquipeCache.forEach(b => {
            const fotoHtml = renderizarFotoLazyCoordenador(b, 40);
            const temSolicitacao = Boolean(b.id);
            const pago = b.status === 'confirmado';
            const badge = !temSolicitacao
                ? '<span class="badge bg-secondary">Sem camisa</span>'
                : obterStatusBadge(b.status);
            const baixaHtml = pago ? formatarBaixaBlusaCoordenador(b) : '-';
            const acaoHtml = renderizarAcoesBlusa(b, temSolicitacao, pago);
            const valorPendenteUsuario = valorPendentePorUsuario[Number(b.usuario_id)] || 0;
            const usuarioHtml = `
                ${escapeHtml(b.nome_completo || '')}
                ${b.tipo_cadastro === 'externo' ? '<br><span class="badge bg-secondary">Sem cadastro</span>' : ''}
                ${valorPendenteUsuario > 0 ? `<br><small class="text-muted">A receber: ${formatarMoeda(valorPendenteUsuario)}</small>` : ''}
            `;

            html += `<tr>
                <td>${fotoHtml}</td>
                <td>${usuarioHtml}</td>
                <td>${renderizarTamanhoBlusaCoordenador(b, temSolicitacao, pago)}</td>
                <td>${temSolicitacao ? formatarMoeda(b.valor || 0) : '-'}</td>
                <td>${badge}</td>
                <td>${baixaHtml}</td>
                <td>${acaoHtml}</td>
            </tr>`;
        });
        
        html += '</tbody></table>';
        const containerBlusas = document.getElementById('tabelaBlusas');
        containerBlusas.innerHTML = html;
        observarFotosLazyCoordenador(containerBlusas);
    } catch (err) {
        console.error(err);
    }
}

function renderizarAcoesBlusa(blusa, temSolicitacao, pago) {
    if (blusa.tipo_cadastro !== 'externo' && blusa.status_participacao && blusa.status_participacao !== 'confirmado' && !temSolicitacao) {
        return '<span class="text-muted">Aguardando confirmação de participação</span>';
    }
    if (pedidosBlusaBloqueadosCoordenador) {
        return temSolicitacao && !pago
            ? `<button class="btn btn-sm btn-success" onclick="abrirModalConfirmarPagamentoBlusa(${Number(blusa.id)})">Confirmar</button>`
            : '-';
    }

    if (!temSolicitacao) {
        return `<button class="btn btn-sm btn-primary" onclick="abrirModalAdicionarBlusa(${Number(blusa.usuario_id)})">Adicionar</button>`;
    }

    if (pago) {
        return `<button class="btn btn-sm btn-primary" onclick="abrirModalAdicionarBlusa(${Number(blusa.usuario_id)})">Adicionar</button>`;
    }

    return `
        <button class="btn btn-sm btn-primary me-1" onclick="abrirModalAdicionarBlusa(${Number(blusa.usuario_id)})">Adicionar</button>
        <button class="btn btn-sm btn-success me-1" onclick="abrirModalConfirmarPagamentoBlusa(${Number(blusa.id)})">Confirmar</button>
        <button class="btn btn-sm btn-outline-danger" onclick="excluirSolicitacaoBlusa(${Number(blusa.id)})">Excluir</button>
    `;
}

function renderizarResumoBlusas(blusas) {
    const container = document.getElementById('resumoBlusas');
    if (!container) return;

    const pedidos = blusas.filter(item => item.id);
    const totalPedidos = pedidos.length;
    const valorPago = pedidos
        .filter(item => item.status === 'confirmado')
        .reduce((total, item) => total + Number(item.valor || 0), 0);
    const valorFaltaReceber = pedidos
        .filter(item => item.status !== 'confirmado')
        .reduce((total, item) => total + Number(item.valor || 0), 0);
    const porTamanho = pedidos.reduce((acc, item) => {
        const tamanho = item.tamanho || 'Sem tamanho';
        acc[tamanho] = (acc[tamanho] || 0) + 1;
        return acc;
    }, {});

    const linhas = Object.entries(porTamanho)
        .sort(([a], [b]) => a.localeCompare(b, 'pt-BR', { numeric: true }))
        .map(([tamanho, quantidade]) => `
            <tr>
                <td>${escapeHtml(tamanho)}</td>
                <td><strong>${quantidade}</strong></td>
            </tr>
        `).join('');

    container.innerHTML = `
        <div class="col-md-4 col-lg-2">
            <div class="resumo-blusas-total">
                <span>Total de pedidos</span>
                <strong>${totalPedidos}</strong>
            </div>
        </div>
        <div class="col-md-4 col-lg-2">
            <div class="resumo-blusas-total">
                <span>Total já pago</span>
                <strong>${formatarMoeda(valorPago)}</strong>
            </div>
        </div>
        <div class="col-md-4 col-lg-2">
            <div class="resumo-blusas-total">
                <span>Falta receber</span>
                <strong>${formatarMoeda(valorFaltaReceber)}</strong>
            </div>
        </div>
        <div class="col-md-8 col-lg-6">
            <div class="table-responsive resumo-blusas-tabela">
                <table class="table table-sm mb-0 align-middle">
                    <thead>
                        <tr><th>Tamanho</th><th>Quantidade</th></tr>
                    </thead>
                    <tbody>${linhas || '<tr><td colspan="2">Nenhuma camisa solicitada.</td></tr>'}</tbody>
                </table>
            </div>
        </div>
    `;
}

function obterTamanhosBlusaCoordenador() {
    return Array.from(document.querySelectorAll('#tamanhoBlusaCoordenador option'))
        .map(option => option.value)
        .filter(Boolean);
}

function renderizarTamanhoBlusaCoordenador(blusa, temSolicitacao, pago) {
    if (!temSolicitacao) return '-';

    const atualizadoPor = escapeHtml(blusa.tamanho_atualizado_por_nome || 'Sem registro');
    const atualizadoEm = blusa.tamanho_atualizado_em ? ` em ${escapeHtml(formatarDataHora(blusa.tamanho_atualizado_em))}` : '';
    const textoAtualizacao = `<small class="text-muted d-block mt-1">Tamanho salvo por ${atualizadoPor}${atualizadoEm}</small>`;

    if (pedidosBlusaBloqueadosCoordenador) {
        return `${escapeHtml(blusa.tamanho || '-')}${textoAtualizacao}`;
    }

    const opcoes = obterTamanhosBlusaCoordenador().map(tamanho => `
        <option value="${escapeAttr(tamanho)}" ${tamanho === blusa.tamanho ? 'selected' : ''}>${escapeHtml(tamanho)}</option>
    `).join('');

    return `
        <select class="form-select form-select-sm" onchange="alterarTamanhoBlusaCoordenador(${Number(blusa.id)}, this.value, '${escapeAttr(blusa.tamanho || '')}')">
            ${opcoes}
        </select>
        ${textoAtualizacao}
    `;
}

async function alterarTamanhoBlusaCoordenador(solicitacaoId, tamanho, tamanhoAnterior) {
    if (!solicitacaoId || !tamanho || tamanho === tamanhoAnterior) return;

    try {
        const response = await fetch(`${API_URL}/coordenador/solicitacoes-blusa/${solicitacaoId}/tamanho`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({ tamanho })
        });
        const data = await response.json().catch(() => ({}));

        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Tamanho da camisa atualizado.', 'success');
            carregarBlusas();
        } else {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao atualizar tamanho da camisa', 'danger');
            carregarBlusas();
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao atualizar tamanho da camisa', 'danger');
        console.error(err);
        carregarBlusas();
    }
}

function abrirModalAdicionarBlusa(usuarioId) {
    const usuario = blusasEquipeCache.find(item => Number(item.usuario_id) === Number(usuarioId));
    if (!usuario) return;

    blusaAdicionarPendente = usuario;
    document.getElementById('textoAdicionarBlusa').textContent = `Adicionar camisa para ${usuario.nome_completo || ''}`;
    document.getElementById('tamanhoBlusaCoordenador').value = '';
    new bootstrap.Modal(document.getElementById('modalAdicionarBlusa')).show();
}

document.getElementById('btnSalvarBlusaCoordenador')?.addEventListener('click', async () => {
    if (!blusaAdicionarPendente) return;

    const tamanho = document.getElementById('tamanhoBlusaCoordenador').value;
    if (!tamanho) {
        mostrarAlerta('alertaCoordenador', 'Informe o tamanho da camisa', 'warning');
        return;
    }

    try {
        const response = await fetch(`${API_URL}/coordenador/solicitacoes-blusa/${blusaAdicionarPendente.usuario_id}`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ tamanho })
        });
        const data = await response.json().catch(() => ({}));

        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Camisa adicionada com sucesso!', 'success');
            bootstrap.Modal.getInstance(document.getElementById('modalAdicionarBlusa'))?.hide();
            blusaAdicionarPendente = null;
            carregarBlusas();
        } else {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao adicionar camisa', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao adicionar camisa', 'danger');
        console.error(err);
    }
});

function abrirModalConfirmarPagamentoBlusa(solicitacaoId) {
    const blusa = blusasEquipeCache.find(item => Number(item.id) === Number(solicitacaoId));
    if (!blusa) return;

    blusaConfirmacaoPendente = blusa;
    document.querySelectorAll('input[name="formaPagamentoBlusa"]').forEach(input => {
        input.checked = false;
    });
    document.getElementById('textoConfirmarPagamentoBlusa').textContent =
        `Confirma o pagamento da camisa de ${blusa.nome_completo || ''}?`;
    new bootstrap.Modal(document.getElementById('modalConfirmarPagamentoBlusa')).show();
}

document.getElementById('btnSalvarConfirmacaoPagamentoBlusa')?.addEventListener('click', async () => {
    if (!blusaConfirmacaoPendente) return;

    const formaPagamento = document.querySelector('input[name="formaPagamentoBlusa"]:checked')?.value;
    if (!formaPagamento) {
        mostrarAlerta('alertaCoordenador', 'Informe se recebeu via PIX ou em dinheiro', 'warning');
        return;
    }

    try {
        const response = await fetch(`${API_URL}/coordenador/confirmar-blusa/${blusaConfirmacaoPendente.id}`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({ forma_pagamento: formaPagamento })
        });
        const data = await response.json().catch(() => ({}));

        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Pagamento da camisa confirmado!', 'success');
            bootstrap.Modal.getInstance(document.getElementById('modalConfirmarPagamentoBlusa'))?.hide();
            blusaConfirmacaoPendente = null;
            carregarBlusas();
        } else {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao confirmar pagamento da camisa', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao confirmar pagamento da camisa', 'danger');
        console.error(err);
    }
});

async function excluirSolicitacaoBlusa(solicitacaoId) {
    if (!confirm('Tem certeza que deseja excluir esta solicitação de camisa?')) return;

    try {
        const response = await fetch(`${API_URL}/coordenador/solicitacoes-blusa/${solicitacaoId}`, {
            method: 'DELETE',
            headers: getHeaders()
        });
        const data = await response.json().catch(() => ({}));

        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Solicitação de camisa excluída!', 'success');
            carregarBlusas();
        } else {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao excluir solicitação de camisa', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao excluir solicitação de camisa', 'danger');
        console.error(err);
    }
}

async function carregarCarografoEscrita() {
    const painel = document.getElementById('painelCarografoEscrita');
    if (!painel) return;

    try {
        const response = await fetch(`${API_URL}/coordenador/carografo-escrita`, {
            headers: getHeaders()
        });
        const usuarios = await response.json();

        if (!response.ok) {
            painel.innerHTML = `<div class="alert alert-danger">${escapeHtml(usuarios.erro || 'Erro ao carregar carógrafo')}</div>`;
            return;
        }

        carografoEscritaCache = Array.isArray(usuarios) ? usuarios : [];
        preencherFiltroEquipesCarografoEscrita();
        aplicarFiltrosCarografoEscrita();
    } catch (err) {
        painel.innerHTML = '<div class="alert alert-danger">Erro ao carregar carógrafo.</div>';
        console.error(err);
    }
}

function configurarFiltrosCarografoEscrita() {
    ['filtroCarografoEscritaParoquia', 'filtroCarografoEscritaEquipe', 'filtroCarografoEscritaMovimento', 'filtroCarografoEscritaMusical'].forEach((id) => {
        document.getElementById(id)?.addEventListener('change', aplicarFiltrosCarografoEscrita);
    });
    document.getElementById('filtroCarografoEscritaNome')?.addEventListener('input', aplicarFiltrosCarografoEscrita);
    document.getElementById('limparFiltrosCarografoEscrita')?.addEventListener('click', () => {
        document.getElementById('filtroCarografoEscritaNome').value = '';
        document.getElementById('filtroCarografoEscritaParoquia').value = '';
        document.getElementById('filtroCarografoEscritaEquipe').value = '';
        document.getElementById('filtroCarografoEscritaMovimento').value = '';
        document.getElementById('filtroCarografoEscritaMusical').value = '';
        aplicarFiltrosCarografoEscrita();
    });
    document.getElementById('baixarRelatorioCarografoEscrita')?.addEventListener('click', baixarRelatorioCarografoEscritaExcel);
    document.getElementById('baixarCarografoEscritaPdf')?.addEventListener('click', baixarCarografoEscritaPdf);
}

function preencherFiltroEquipesCarografoEscrita() {
    const select = document.getElementById('filtroCarografoEscritaEquipe');
    if (!select) return;

    const valorAtual = select.value;
    const equipes = Array.from(new Set(carografoEscritaCache.map(usuario => usuario.equipe).filter(Boolean)))
        .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    select.innerHTML = '<option value="">Todas</option>' + equipes
        .map(equipe => `<option value="${escapeHtml(equipe)}">${escapeHtml(equipe)}</option>`)
        .join('');

    if (equipes.includes(valorAtual)) {
        select.value = valorAtual;
    }
}

function aplicarFiltrosCarografoEscrita() {
    const termoBusca = normalizarTextoFiltroCoordenador(document.getElementById('filtroCarografoEscritaNome')?.value || '');
    const telefoneBusca = normalizarTelefoneFiltroCoordenador(document.getElementById('filtroCarografoEscritaNome')?.value || '');
    const paroquia = document.getElementById('filtroCarografoEscritaParoquia')?.value || '';
    const equipe = document.getElementById('filtroCarografoEscritaEquipe')?.value || '';
    const movimento = document.getElementById('filtroCarografoEscritaMovimento')?.value || '';
    const musical = document.getElementById('filtroCarografoEscritaMusical')?.value || '';

    const usuarios = carografoEscritaCache.filter((usuario) => {
        const toca = usuario.toca_instrumento === 'sim';
        const canta = usuario.canta === 'sim';
        const nomeUsuario = normalizarTextoFiltroCoordenador(`${usuario.nome_completo || ''} ${usuario.nome_cracha || ''}`);
        const telefoneUsuario = normalizarTelefoneFiltroCoordenador(usuario.telefone || '');

        if (termoBusca && !nomeUsuario.includes(termoBusca) && !(telefoneBusca && telefoneUsuario.includes(telefoneBusca))) return false;
        if (paroquia && !usuarioPertenceParoquiaFiltroCoordenador(usuario, paroquia)) return false;
        if (equipe && usuario.equipe !== equipe) return false;
        if (movimento && usuario.movimento_origem !== movimento) return false;
        if (musical === 'canta' && !canta) return false;
        if (musical === 'toca' && !toca) return false;
        if (musical === 'canta_toca' && (!canta || !toca)) return false;
        if (musical === 'canta_ou_toca' && (!canta && !toca)) return false;

        return true;
    });

    renderizarCarografoEscrita(usuarios);
}

function renderizarCarografoEscrita(usuarios) {
    const painel = document.getElementById('painelCarografoEscrita');
    if (!painel) return;

    if (!usuarios.length) {
        painel.innerHTML = '<div class="alert alert-info">Nenhum usuário encontrado.</div>';
        return;
    }

    painel.innerHTML = [...usuarios].sort(ordenarUsuarioCarografoCoordenador).map((usuario) => {
        const nome = escapeHtml(usuario.nome_completo || '');
        const movimentoOrigem = escapeHtml(usuario.movimento_origem || '-');
        const anoEncontro = escapeHtml(usuario.ano_encontro || '-');
        const telefone = escapeHtml(usuario.telefone || '-');
        const equipeAtual = escapeHtml(usuario.equipe || '-');
        const icones = [
            usuario.toca_instrumento === 'sim'
                ? '<span class="carografo-icone" title="Toca instrumento"><i class="fa-solid fa-guitar"></i></span>'
                : '',
            usuario.canta === 'sim'
                ? '<span class="carografo-icone" title="Canta"><i class="fa-solid fa-microphone"></i></span>'
                : ''
        ].join('');
        const destaqueMusical = usuario.toca_instrumento === 'sim' || usuario.canta === 'sim';
        const fotoHtml = renderizarFotoLazyCoordenador(usuario, 72, 'carografo-foto');
        const logoParoquia = obterLogoParoquiaCoordenador(usuario.paroquia);
        const logoParoquiaHtml = logoParoquia
            ? `<img src="${logoParoquia.src}" alt="${logoParoquia.alt}" class="carografo-paroquia-logo">`
            : '';

        return `
            <div class="carografo-item ${destaqueMusical ? 'carografo-item-musical' : ''}">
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
                    <div class="carografo-equipe">Equipe: ${equipeAtual}</div>
                    <div class="carografo-status">${obterStatusBadge(usuario.status)}</div>
                </div>
            </div>
        `;
    }).join('');
    observarFotosLazyCoordenador(painel);
}

function renderizarFotoLazyCoordenador(usuario, tamanho = 40, classe = '') {
    const foto = String(usuario?.foto_perfil || '');
    if (!foto) return `<div class="${classe}" style="width:${tamanho}px;height:${tamanho}px;border-radius:50%;background:#ccc;display:flex;align-items:center;justify-content:center;">-</div>`;
    return `<img data-src="${escapeAttr(foto)}" alt="Foto de ${escapeAttr(usuario?.nome_completo || '')}" class="${classe}" width="${tamanho}" height="${tamanho}" style="width:${tamanho}px;height:${tamanho}px;border-radius:50%;object-fit:cover;background:#ccc;" loading="lazy" decoding="async" fetchpriority="low">`;
}

function observarFotosLazyCoordenador(container = document) {
    const fotos = container.querySelectorAll('img[data-src]');
    if (!('IntersectionObserver' in window)) {
        fotos.forEach(foto => { foto.src = foto.dataset.src; foto.removeAttribute('data-src'); });
        return;
    }
    const observer = new IntersectionObserver(entradas => entradas.forEach(entrada => {
        if (!entrada.isIntersecting) return;
        const foto = entrada.target;
        foto.src = foto.dataset.src;
        foto.removeAttribute('data-src');
        observer.unobserve(foto);
    }), { rootMargin: '100px 0px' });
    fotos.forEach(foto => observer.observe(foto));
}

function obterNomeCrachaRelatorioEscrita(pessoa) {
    const nomeCompleto = String(pessoa.nome_completo || '').trim().replace(/\s+/g, ' ');
    const nomeCracha = String(pessoa.nome_cracha || '').trim().replace(/\s+/g, ' ');
    const movimento = String(pessoa.movimento_origem || '').trim().toUpperCase();
    if (!['ECRI', 'EC', 'EJC', 'EAC'].includes(movimento)) return nomeCracha || nomeCompleto;
    const partes = nomeCompleto.split(' ').filter(Boolean);
    const preposicoes = ['DE', 'DA', 'DO', 'DAS', 'DOS'];
    if (nomeCracha && normalizarTextoFiltroCoordenador(nomeCracha) !== normalizarTextoFiltroCoordenador(nomeCompleto)) {
        const partesCracha = nomeCracha.split(' ');
        const prefixoCompleto = partes.slice(0, partesCracha.length).join(' ');
        if (preposicoes.includes(partesCracha[partesCracha.length - 1].toUpperCase())
            && normalizarTextoFiltroCoordenador(nomeCracha) === normalizarTextoFiltroCoordenador(prefixoCompleto)) {
            let limite = partesCracha.length;
            while (limite < partes.length && preposicoes.includes(partes[limite - 1].toUpperCase())) limite++;
            return partes.slice(0, limite).join(' ');
        }
        return nomeCracha;
    }
    let limite = Math.min(2, partes.length);
    while (limite < partes.length && preposicoes.includes(partes[limite - 1].toUpperCase())) limite++;
    return partes.slice(0, limite).join(' ');
}

function formatarPlanilhaCarografoEscrita(worksheet, linhas) {
    const larguras = [42, 28, 22, 30, 20, 38, 38, 32];
    worksheet['!cols'] = larguras.map(wch => ({ wch }));
    worksheet['!autofilter'] = { ref: `A1:H${linhas.length + 1}` };
    worksheet['!rows'] = [{ hpt: 32 }];

    for (let linha = 0; linha <= linhas.length; linha++) {
        let altura = 30;
        for (let coluna = 0; coluna < larguras.length; coluna++) {
            const endereco = XLSX.utils.encode_cell({ r: linha, c: coluna });
            const celula = worksheet[endereco] || (worksheet[endereco] = { t: 's', v: '' });
            const cabecalho = linha === 0;
            const coordenador = !cabecalho && linhas[linha - 1]['Perfil de acesso'] === 'Coordenador';
            celula.s = {
                font: { name: 'Calibri', sz: 11, bold: cabecalho || coordenador, color: { rgb: cabecalho ? 'FFFFFF' : '243247' } },
                fill: { patternType: 'solid', fgColor: { rgb: cabecalho ? '35358B' : coordenador ? 'E8E8F7' : linha % 2 === 0 ? 'F2F5F9' : 'FFFFFF' } },
                alignment: { vertical: 'center', horizontal: cabecalho || coluna === 2 || coluna === 4 ? 'center' : 'left', wrapText: true },
                border: { bottom: { style: 'thin', color: { rgb: cabecalho ? '35358B' : 'DCE2EA' } } },
                numFmt: '@'
            };
            if (!cabecalho) {
                if (coluna === 3) celula.v = String(celula.v || '').replace(/\s*\|\s*/g, '\n');
                const quantidadeLinhas = String(celula.v || '').split('\n')
                    .reduce((total, texto) => total + Math.max(1, Math.ceil(texto.length / (larguras[coluna] - 3))), 0);
                altura = Math.max(altura, quantidadeLinhas * 16 + 12);
            }
        }
        if (linha > 0) worksheet['!rows'][linha] = { hpt: altura };
    }
}

function incluirPessoaRelatorioEscrita(usuario) {
    if (usuarioSemEquipeCoordenador(usuario) || Number(usuario.lista_espera || 0) !== 0) return false;
    if (['negou', 'desistiu'].includes(usuario.status)) return false;
    return usuario.status === 'confirmado' || usuario.tipo_cadastro === 'externo';
}

function baixarRelatorioCarografoEscritaExcel() {
    if (typeof XLSX === 'undefined') {
        mostrarAlerta('alertaCoordenador', 'Biblioteca de Excel não carregada. Verifique a internet e tente novamente.', 'warning');
        return;
    }

    const pessoas = carografoEscritaCache.filter(incluirPessoaRelatorioEscrita);
    if (!pessoas.length) {
        mostrarAlerta('alertaCoordenador', 'Nenhum participante escalado para exportar.', 'warning');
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
            .sort(ordenarPorPerfilRelatorioCoordenador)
            .map(pessoa => ({
                'Nome completo': pessoa.nome_completo || '',
                'Nome no crachá': obterNomeCrachaRelatorioEscrita(pessoa),
                'Movimento de origem': pessoa.movimento_origem || '',
                'Telefone para contato': pessoa.telefone || '',
                'Perfil de acesso': formatarPerfilAcessoCoordenador(pessoa.perfil),
                'Restrição médica': pessoa.restricao_medica || '',
                'Restrição alimentar': pessoa.restricao_alimentar || '',
                'Paróquia': pessoa.paroquia || ''
            }));

        const worksheet = XLSX.utils.json_to_sheet(linhas, {
            header: [
                'Nome completo',
                'Nome no crachá',
                'Movimento de origem',
                'Telefone para contato',
                'Perfil de acesso',
                'Restrição médica',
                'Restrição alimentar',
                'Paróquia'
            ]
        });
        formatarPlanilhaCarografoEscrita(worksheet, linhas);

        XLSX.utils.book_append_sheet(workbook, worksheet, nomeAbaExcelCoordenador(equipe, workbook.SheetNames));
    });

    const data = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(workbook, `relatorio-carografo-${data}.xlsx`);
}

function baixarCarografoEscritaPdf() {
    const pessoas = carografoEscritaCache.filter(usuario => usuario.status === 'confirmado' && !usuarioSemEquipeCoordenador(usuario));
    if (!pessoas.length) {
        mostrarAlerta('alertaCoordenador', 'Nenhum usuario confirmado para exportar.', 'warning');
        return;
    }

    const janela = window.open('', '_blank');
    if (!janela) {
        mostrarAlerta('alertaCoordenador', 'Permita pop-ups para gerar o PDF do carografo.', 'warning');
        return;
    }

    const equipes = Array.from(new Set(pessoas.map(pessoa => pessoa.equipe || 'SEM EQUIPE')))
        .sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }));
    const paginas = equipes.flatMap((equipe) => {
        const pessoasEquipe = pessoas
            .filter(pessoa => (pessoa.equipe || 'SEM EQUIPE') === equipe)
            .sort(ordenarPessoaCarografoEscritaPdf);

        return dividirEmBlocosCarografoPdf(pessoasEquipe, 16).map((grupo) => `
                <section class="pagina-equipe">
                    <header>
                        <h1>${escapeHtml(equipe)}</h1>
                    </header>
                    <main class="grade-carografo">${grupo.map(renderizarCardCarografoEscritaPdf).join('')}</main>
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

function renderizarCardCarografoEscritaPdf(pessoa) {
    const nomeCracha = pessoa.nome_cracha || pessoa.nome_completo || '-';
    const telefone = formatarTelefoneCarografoEscritaPdf(pessoa.telefone || '-');
    const movimento = pessoa.movimento_origem || '-';
    const foto = pessoa.foto_perfil
        ? `<img class="foto" src="${escapeAttr(pessoa.foto_perfil)}" alt="Foto de ${escapeAttr(nomeCracha)}">`
        : '<div class="foto-placeholder">-</div>';

    return `
        <article class="card-carografo">
            ${foto}
            <div class="nome">${escapeHtml(nomeCracha)}</div>
            ${telefone}
            <div class="linha movimento-origem">${escapeHtml(movimento)}</div>
        </article>
    `;
}

function formatarTelefoneCarografoEscritaPdf(telefone) {
    const texto = String(telefone || '').trim();
    const esposa = texto.match(/Esposa:\s*([^|]+)/i)?.[1]?.trim() || '';
    const marido = texto.match(/Marido:\s*(.+)$/i)?.[1]?.trim() || '';

    if (esposa || marido) {
        const linhas = [
            marido ? `Marido: ${escapeHtml(formatarNumeroCarografoEscritaPdf(marido))}` : '',
            esposa ? `Esposa: ${escapeHtml(formatarNumeroCarografoEscritaPdf(esposa))}` : ''
        ].filter(Boolean);
        return `<div class="linha contatos-casal">${linhas.join('<br>')}</div>`;
    }

    return `<div class="linha">${escapeHtml(formatarNumeroCarografoEscritaPdf(texto) || '-')}</div>`;
}

function formatarNumeroCarografoEscritaPdf(telefone) {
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

function ordenarPessoaCarografoEscritaPdf(a, b) {
    const prioridadeA = obterPrioridadeCarografoEscritaPdf(a);
    const prioridadeB = obterPrioridadeCarografoEscritaPdf(b);

    if (prioridadeA !== prioridadeB) return prioridadeA - prioridadeB;
    return String(a.nome_cracha || a.nome_completo || '').localeCompare(String(b.nome_cracha || b.nome_completo || ''), 'pt-BR', { sensitivity: 'base' });
}

function obterPrioridadeCarografoEscritaPdf(pessoa) {
    if (pessoa.perfil !== 'coordenador') return 10;

    const movimento = String(pessoa.movimento_origem || '').toUpperCase();
    if (movimento === 'EJC') return 0;
    if (movimento === 'ECC' || movimento === 'JOVENS EJC CASADOS') return 1;
    if (movimento === 'ECRI') return 2;
    return 3;
}

function ordenarPorPerfilRelatorioCoordenador(a, b) {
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

function formatarPerfilAcessoCoordenador(perfil) {
    const mapa = {
        coordenador: 'Coordenador',
        equipista: 'Equipista',
        equipe_dirigente: 'Dirigente',
        sem_cadastro: 'Sem cadastro'
    };

    return mapa[perfil] || perfil || '';
}

function nomeAbaExcelCoordenador(nome, existentes) {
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

async function carregarConfirmacoes() {
    const container = document.getElementById('tabelaConfirmacoes');
    if (!container) return;

    try {
        const response = await fetch(`${API_URL}/coordenador/participantes-equipe`, {
            headers: getHeaders()
        });

        const participantes = await response.json();
        participantesEquipeCache = Array.isArray(participantes) ? participantes : [];

        if (!response.ok) {
            container.innerHTML = `<div class="alert alert-danger">${escapeHtml(participantes.erro || 'Erro ao carregar participantes')}</div>`;
            return;
        }

        if (!participantes || participantes.length === 0) {
            container.innerHTML = '<div class="alert alert-info">Nenhum participante escalado para sua equipe.</div>';
            return;
        }

        const linhas = participantes.map(usuario => {
            const tipoCadastro = usuario.tipo_cadastro === 'externo'
                ? '<span class="badge bg-secondary">Sem cadastro</span>'
                : '<span class="badge bg-primary">Cadastrado</span>';
            const opcoesStatus = renderizarOpcoesStatusConfirmacao(usuario.status);
            const linkConfirmacao = renderizarAcaoLinkConfirmacao(usuario);
            const botaoCopiarLink = renderizarBotaoCopiarLinkConfirmacao(usuario);
            const fotoHtml = usuario.foto_perfil
                ? `<button type="button" class="btn p-0 border-0 rounded-circle" style="cursor:zoom-in" onclick="abrirFotoConfirmacao(${Number(usuario.id)}, '${usuario.tipo_cadastro || 'usuario'}')" aria-label="Ampliar foto de ${escapeAttr(usuario.nome_cracha || usuario.nome_completo || '')}">${renderizarFotoLazyCoordenador(usuario, 40)}</button>`
                : renderizarFotoLazyCoordenador(usuario, 40);

            return `
                <tr>
                    <td>${fotoHtml}</td>
                    <td class="confirmacoes-usuario">
                        <div class="confirmacoes-usuario-conteudo">
                            <strong class="confirmacoes-usuario-nome">${escapeHtml(usuario.nome_completo || '')}</strong>
                            ${botaoCopiarLink}
                        </div>
                        <small class="text-muted confirmacoes-usuario-cracha">${escapeHtml(usuario.nome_cracha || '')}</small><br>
                        ${tipoCadastro}
                    </td>
                    <td>${escapeHtml(usuario.telefone || '-')}</td>
                    <td>${escapeHtml(usuario.movimento_origem || '-')}</td>
                    <td>${escapeHtml(usuario.equipe || '-')}</td>
                    <td><span class="badge bg-success">${Number(usuario.total_presencas || 0)}</span></td>
                    <td><span class="badge bg-warning text-dark">${Number(usuario.total_faltas_justificadas || 0)}</span></td>
                    <td><span class="badge bg-danger">${Number(usuario.total_faltas || 0)}</span></td>
                    <td>
                        <select class="form-select form-select-sm status-confirmacao" data-usuario-id="${usuario.id}" data-tipo-cadastro="${usuario.tipo_cadastro || 'usuario'}">
                            ${opcoesStatus}
                        </select>
                    </td>
                    <td>
                        ${linkConfirmacao}
                    </td>
                </tr>
            `;
        }).join('');

        container.innerHTML = `
            <table class="table table-hover align-middle">
                <thead>
                    <tr>
                        <th>Foto</th>
                        <th>Usuário</th>
                        <th>Contato</th>
                        <th>Movimento</th>
                        <th>Equipe</th>
                        <th>Presenças</th>
                        <th>Faltas justificadas</th>
                        <th>Faltas</th>
                        <th>Status</th>
                        <th>Link</th>
                    </tr>
                </thead>
                <tbody>${linhas}</tbody>
            </table>
        `;
        observarFotosLazyCoordenador(container);
    } catch (err) {
        container.innerHTML = '<div class="alert alert-danger">Erro ao carregar participantes.</div>';
        console.error(err);
    }
}

function abrirFotoConfirmacao(usuarioId, tipoCadastro = 'usuario') {
    const usuario = participantesEquipeCache.find(item =>
        Number(item.id) === Number(usuarioId)
        && (item.tipo_cadastro || 'usuario') === tipoCadastro
    );
    abrirModalFotoRestricaoUsuario(usuario);
}

function renderizarOpcoesStatusConfirmacao(statusAtual) {
    const opcoes = statusAtual === 'confirmado'
        ? [
            ['confirmado', 'Confirmado'],
            ['contato_errado', 'Contato errado'],
            ['desistiu', 'Desistiu']
        ]
        : [
            ['pendente', 'Pendente'],
            ['confirmado', 'Confirmado'],
            ['contato_errado', 'Contato errado'],
            ['negou', 'Negou'],
            ['desistiu', 'Desistiu']
        ];

    return opcoes
        .map(([valor, label]) => `<option value="${valor}" ${statusAtual === valor ? 'selected' : ''}>${label}</option>`)
        .join('');
}

function renderizarAcaoLinkConfirmacao(usuario) {
    if (usuario.foto_perfil) return '-';
    return `<button type="button" class="btn btn-sm btn-success" onclick="enviarConfirmacaoWhatsApp(${Number(usuario.id)}, '${usuario.tipo_cadastro || 'usuario'}')">Confirmar participação</button>`;
}

function renderizarBotaoCopiarLinkConfirmacao(usuario) {
    return `<button type="button" class="btn btn-sm btn-outline-primary" onclick="copiarLinkConfirmacao(${Number(usuario.id)}, '${usuario.tipo_cadastro || 'usuario'}')">Copiar link</button>`;
}

document.addEventListener('change', async (e) => {
    if (!e.target.classList.contains('status-confirmacao')) return;

    const usuarioId = e.target.dataset.usuarioId;
    const tipoCadastro = e.target.dataset.tipoCadastro || 'usuario';
    const status = e.target.value;
    const statusAnterior = obterStatusParticipante(usuarioId, tipoCadastro);

    if (['negou', 'desistiu'].includes(status)) {
        e.target.value = statusAnterior || 'pendente';
        abrirModalConfirmarRemocaoEncontro({
            select: e.target,
            usuarioId,
            tipoCadastro,
            status,
            statusAnterior
        });
        return;
    }

    await atualizarStatusParticipante({ usuarioId, tipoCadastro, status });
});

async function atualizarStatusParticipante({ usuarioId, tipoCadastro = 'usuario', status }) {
    try {
        const response = await fetch(`${API_URL}/coordenador/participantes/${usuarioId}/status`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({ status, tipo_cadastro: tipoCadastro })
        });

        const data = await response.json();

        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Status atualizado com sucesso!', 'success');
            return true;
        } else {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao atualizar status', 'danger');
            carregarConfirmacoes();
            return false;
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao atualizar status', 'danger');
        carregarConfirmacoes();
        console.error(err);
        return false;
    }
}

function obterParticipanteConfirmacao(usuarioId, tipoCadastro = 'usuario') {
    return participantesEquipeCache.find(item =>
        Number(item.id) === Number(usuarioId)
        && (item.tipo_cadastro || 'usuario') === tipoCadastro
    );
}

function obterStatusParticipante(usuarioId, tipoCadastro = 'usuario') {
    return obterParticipanteConfirmacao(usuarioId, tipoCadastro)?.status || 'pendente';
}

function abrirModalConfirmarRemocaoEncontro(dados) {
    const participante = obterParticipanteConfirmacao(dados.usuarioId, dados.tipoCadastro);
    const nome = participante?.nome_completo || 'usuário';
    const texto = document.getElementById('textoConfirmarRemocaoEncontro');
    const modalEl = document.getElementById('modalConfirmarRemocaoEncontro');

    alteracaoStatusPendente = dados;
    if (texto) {
        texto.textContent = `Você confirma que ${nome} não quer servir no encontro? Após confirmar, não será possível voltar atrás.`;
    }

    new bootstrap.Modal(modalEl).show();
}

document.getElementById('btnConfirmarRemocaoEncontro')?.addEventListener('click', async () => {
    if (!alteracaoStatusPendente) return;

    const { select, usuarioId, tipoCadastro, status } = alteracaoStatusPendente;
    alteracaoStatusPendente = null;
    const modalEl = document.getElementById('modalConfirmarRemocaoEncontro');
    const modal = bootstrap.Modal.getInstance(modalEl);
    if (modal) modal.hide();

    if (select) {
        select.value = status;
    }

    const janelaWhatsApp = abrirJanelaWhatsAppPendente();
    const urlWhatsApp = await gerarUrlAtualizacaoDesistenciaWhatsApp(usuarioId, tipoCadastro, status, janelaWhatsApp);
    if (!urlWhatsApp) return;

    const atualizado = await atualizarStatusParticipante({ usuarioId, tipoCadastro, status });
    if (!atualizado) {
        fecharJanelaWhatsAppPendente(janelaWhatsApp);
        return;
    }

    abrirWhatsAppComJanela(janelaWhatsApp, urlWhatsApp);
});

document.getElementById('modalConfirmarRemocaoEncontro')?.addEventListener('hidden.bs.modal', () => {
    if (!alteracaoStatusPendente) return;

    const { select, statusAnterior } = alteracaoStatusPendente;
    if (select) {
        select.value = statusAnterior || 'pendente';
    }
    alteracaoStatusPendente = null;
});

function abrirModalPerfilParticipante(usuarioId, tipoCadastro = 'usuario') {
    const usuario = participantesEquipeCache.find(item => Number(item.id) === Number(usuarioId) && (item.tipo_cadastro || 'usuario') === tipoCadastro);
    const modalEl = document.getElementById('modalPerfilParticipante');
    const conteudoEl = document.getElementById('conteudoPerfilParticipante');

    if (!usuario || !modalEl || !conteudoEl) return;

    const fotoHtml = usuario.foto_perfil
        ? `<img src="${usuario.foto_perfil}" alt="Foto de perfil" class="mb-3" style="width:140px; height:140px; border-radius:50%; object-fit:cover;">`
        : '<div class="mb-3 mx-auto" style="width:140px; height:140px; border-radius:50%; background:#ddd; display:flex; align-items:center; justify-content:center; font-size:32px;">-</div>';

    conteudoEl.innerHTML = `
        <div class="text-center">
            ${fotoHtml}
            <h5 class="mb-1">${escapeHtml(usuario.nome_completo || '')}</h5>
            <p class="text-muted mb-3">${escapeHtml(usuario.nome_cracha || '')}</p>
        </div>
        <table class="table table-sm">
            <tbody>
                <tr><th>Telefone</th><td>${escapeHtml(usuario.telefone || '-')}</td></tr>
                <tr><th>Movimento</th><td>${escapeHtml(usuario.movimento_origem || '-')}</td></tr>
                <tr><th>Perfil</th><td>${escapeHtml(usuario.perfil || '-')}</td></tr>
                <tr><th>Equipe</th><td>${escapeHtml(usuario.equipe || '-')}</td></tr>
                <tr><th>Status</th><td>${formatarStatusConfirmacao(usuario.status)}</td></tr>
            </tbody>
        </table>
    `;

    new bootstrap.Modal(modalEl).show();
}

function enviarConfirmacaoWhatsApp(usuarioId, tipoCadastro = 'usuario') {
    const usuario = participantesEquipeCache.find(item => Number(item.id) === Number(usuarioId) && (item.tipo_cadastro || 'usuario') === tipoCadastro);
    if (!usuario) return;

    const telefone = limparTelefoneWhatsApp(usuario.telefone || '');
    if (!telefone) {
        mostrarAlerta('alertaCoordenador', 'Telefone WhatsApp inválido para este participante.', 'warning');
        return;
    }

    const origem = window.location.origin === 'file://' ? 'http://localhost:5000' : window.location.origin;
    const tokenConfirmacao = usuario.token_confirmacao || '';
    if (!tokenConfirmacao) {
        mostrarAlerta('alertaCoordenador', 'O link ainda não está disponível. Atualize a página e tente novamente.', 'warning');
        return;
    }
    const linkConfirmacao = `${origem}/frontend/confirmacao.html?token=${encodeURIComponent(tokenConfirmacao)}`;
    const mensagem = `Olá ${usuario.nome_completo},
Ficamos muito felizes pelo seu sim!
Precisamos que você atualize seus dados em nosso sistema.
Por favor, confirme seus dados no seguinte link:

${linkConfirmacao}`;
    abrirWhatsAppComJanela(null, `https://wa.me/55${telefone}?text=${encodeURIComponent(mensagem)}`);
}

async function gerarUrlAtualizacaoDesistenciaWhatsApp(usuarioId, tipoCadastro = 'usuario', status = 'desistiu', janelaWhatsApp = null) {
    const usuario = participantesEquipeCache.find(item => Number(item.id) === Number(usuarioId) && (item.tipo_cadastro || 'usuario') === tipoCadastro);
    if (!usuario) {
        fecharJanelaWhatsAppPendente(janelaWhatsApp);
        mostrarAlerta('alertaCoordenador', 'Participante nao encontrado para enviar mensagem.', 'warning');
        return '';
    }

    const telefone = limparTelefoneWhatsApp(usuario.telefone || '');
    if (!telefone) {
        fecharJanelaWhatsAppPendente(janelaWhatsApp);
        mostrarAlerta('alertaCoordenador', 'Telefone WhatsApp inválido para este participante.', 'warning');
        return '';
    }

    const origem = window.location.origin === 'file://' ? 'http://localhost:5000' : window.location.origin;
    let tokenConfirmacao = '';
    let linkConfirmacao = '';

    try {
        const response = await fetch(`${API_URL}/coordenador/participantes-equipe/${tipoCadastro}/${Number(usuarioId)}/token-confirmacao`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ finalidade: 'desistencia', status })
        });
        const data = await response.json();

        if (!response.ok || !data.token_confirmacao) {
            fecharJanelaWhatsAppPendente(janelaWhatsApp);
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao gerar link de atualização.', 'danger');
            return '';
        }

        tokenConfirmacao = data.token_confirmacao;
        linkConfirmacao = data.link_confirmacao || '';
        usuario.token_confirmacao = tokenConfirmacao;
    } catch (err) {
        fecharJanelaWhatsAppPendente(janelaWhatsApp);
        mostrarAlerta('alertaCoordenador', 'Erro ao gerar link de atualização.', 'danger');
        console.error(err);
        return '';
    }

    if (!linkConfirmacao) {
        linkConfirmacao = `${origem}/frontend/confirmacao-desistencia.html?token=${encodeURIComponent(tokenConfirmacao)}&status=${encodeURIComponent(status)}`;
    }

    const mensagem = `Aaah, que pena ${usuario.nome_completo || ''},
Sentimos muito porque você nao poderá servir no nosso encontro.

Mas você poderia, pelo menos atualizar seus dados cadastrais, para que futuramente em outros encontros possarmos contar com você?

Link: ${linkConfirmacao}`;

    return `https://api.whatsapp.com/send?phone=55${telefone}&text=${encodeURIComponent(mensagem)}`;
}

async function gerarLinkConfirmacaoParticipante(usuarioId, tipoCadastro = 'usuario') {
    const usuario = participantesEquipeCache.find(item => Number(item.id) === Number(usuarioId) && (item.tipo_cadastro || 'usuario') === tipoCadastro);
    const origem = window.location.origin === 'file://' ? 'http://localhost:5000' : window.location.origin;
    const response = await fetch(`${API_URL}/coordenador/participantes-equipe/${tipoCadastro}/${Number(usuarioId)}/token-confirmacao`, {
        method: 'POST',
        headers: getHeaders()
    });
    const data = await response.json();

    if (!response.ok || !data.token_confirmacao) {
        throw new Error(data.erro || 'Erro ao gerar link de confirmação.');
    }

    if (usuario) {
        usuario.token_confirmacao = data.token_confirmacao;
    }

    return data.link_confirmacao || `${origem}/frontend/confirmacao.html?token=${encodeURIComponent(data.token_confirmacao)}`;
}

async function copiarLinkConfirmacao(usuarioId, tipoCadastro = 'usuario') {
    let linkConfirmacao = '';
    try {
        linkConfirmacao = await gerarLinkConfirmacaoParticipante(usuarioId, tipoCadastro);
        await copiarTextoParaAreaTransferencia(linkConfirmacao);
        mostrarAlerta('alertaCoordenador', 'Link de confirmação copiado!', 'success');
    } catch (err) {
        if (linkConfirmacao) {
            mostrarLinkParaCopiaManual(linkConfirmacao);
            mostrarAlerta('alertaCoordenador', 'O navegador bloqueou a cópia automática. O link foi selecionado para copiar manualmente.', 'warning');
        } else {
            mostrarAlerta('alertaCoordenador', err.message || 'Erro ao copiar link de confirmação.', 'danger');
        }
        console.error(err);
    }
}

async function copiarTextoParaAreaTransferencia(texto) {
    if (navigator.clipboard && window.isSecureContext) {
        try {
            await navigator.clipboard.writeText(texto);
            return;
        } catch (err) {
            // Safari/iOS pode bloquear quando o texto vem de uma chamada assíncrona.
        }
    }

    const textarea = document.createElement('textarea');
    textarea.value = texto;
    textarea.readOnly = false;
    textarea.contentEditable = true;
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.width = '1px';
    textarea.style.height = '1px';
    textarea.style.opacity = '0.01';
    textarea.style.fontSize = '16px';
    textarea.style.zIndex = '-1';
    document.body.appendChild(textarea);

    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(textarea);
    selection.removeAllRanges();
    selection.addRange(range);
    textarea.focus();
    textarea.setSelectionRange(0, textarea.value.length);

    const copiado = document.execCommand('copy');
    selection.removeAllRanges();
    textarea.remove();

    if (!copiado) {
        throw new Error('Cópia automática bloqueada pelo navegador.');
    }
}

function mostrarLinkParaCopiaManual(linkConfirmacao) {
    const modalExistente = document.getElementById('modalCopiarLinkConfirmacao');
    if (modalExistente) {
        modalExistente.remove();
    }

    const modalHtml = `
        <div class="modal fade" id="modalCopiarLinkConfirmacao" tabindex="-1" aria-hidden="true">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Copiar link de confirmação</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
                    </div>
                    <div class="modal-body">
                        <label class="form-label" for="campoLinkConfirmacaoManual">Link de confirmação</label>
                        <input type="text" class="form-control" id="campoLinkConfirmacaoManual" value="${escapeAttr(linkConfirmacao)}" readonly>
                        <small class="text-muted d-block mt-2">No iPhone, toque no campo e escolha Copiar se o botão não copiar automaticamente.</small>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Fechar</button>
                        <button type="button" class="btn btn-primary" id="btnCopiarLinkConfirmacaoManual">Copiar</button>
                    </div>
                </div>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHtml);
    const modalEl = document.getElementById('modalCopiarLinkConfirmacao');
    const campo = document.getElementById('campoLinkConfirmacaoManual');
    const botaoCopiar = document.getElementById('btnCopiarLinkConfirmacaoManual');
    const modal = new bootstrap.Modal(modalEl);

    modalEl.addEventListener('shown.bs.modal', () => {
        campo.focus();
        campo.select();
        campo.setSelectionRange(0, campo.value.length);
    }, { once: true });

    modalEl.addEventListener('hidden.bs.modal', () => {
        modalEl.remove();
    }, { once: true });

    botaoCopiar.addEventListener('click', async () => {
        campo.focus();
        campo.select();
        campo.setSelectionRange(0, campo.value.length);
        try {
            await copiarTextoParaAreaTransferencia(campo.value);
            mostrarAlerta('alertaCoordenador', 'Link de confirmação copiado!', 'success');
            bootstrap.Modal.getInstance(modalEl)?.hide();
        } catch (err) {
            mostrarAlerta('alertaCoordenador', 'Toque no campo selecionado e escolha Copiar.', 'warning');
        }
    });

    modal.show();
}

function abrirJanelaWhatsAppPendente() {
    const janela = window.open('', '_blank');
    if (janela) {
        janela.document.write('<p style="font-family:Arial,sans-serif;padding:16px;">Preparando mensagem do WhatsApp...</p>');
    }
    return janela;
}

function abrirWhatsAppComJanela(janela, url) {
    const urlAbertura = montarUrlAberturaWhatsApp(url);
    if (janela && !janela.closed) {
        janela.document.open();
        janela.document.write(`
            <div style="font-family:Arial,sans-serif;padding:16px;line-height:1.4;">
                <p>Abrindo WhatsApp...</p>
                <p>Se não abrir automaticamente, toque no botão abaixo.</p>
                <p><a href="${escapeAttr(urlAbertura)}" style="display:inline-block;padding:10px 14px;background:#198754;color:#fff;text-decoration:none;border-radius:6px;font-weight:700;">Abrir WhatsApp</a></p>
            </div>
        `);
        janela.document.close();
        janela.location.href = urlAbertura;
        return;
    }

    window.location.href = urlAbertura;
}

function montarUrlAberturaWhatsApp(url) {
    if (!/Android/i.test(navigator.userAgent || '')) return url;

    try {
        const endereco = new URL(url, window.location.href);
        const telefone = endereco.hostname === 'wa.me'
            ? endereco.pathname.replace(/\D/g, '')
            : (endereco.searchParams.get('phone') || '').replace(/\D/g, '');
        const mensagem = endereco.searchParams.get('text') || '';

        if (!['wa.me', 'api.whatsapp.com'].includes(endereco.hostname) || (!telefone && !mensagem)) return url;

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

function fecharJanelaWhatsAppPendente(janela) {
    if (janela && !janela.closed) {
        janela.close();
    }
}

function limparTelefoneWhatsApp(telefone) {
    const grupos = String(telefone || '').match(/\d{10,13}/g) || [];
    const numero = grupos[0] || String(telefone || '').replace(/\D/g, '');
    const numeroSemPais = numero.replace(/^55/, '');

    if (/^\d{8}$/.test(numeroSemPais)) {
        return `839${numeroSemPais}`;
    }

    if (/^\d{9}$/.test(numeroSemPais)) {
        return `83${numeroSemPais}`;
    }

    if (/^\d{10,11}$/.test(numeroSemPais)) {
        return numeroSemPais;
    }

    return '';
}
function formatarStatusConfirmacao(status) {
    const mapa = {
        pendente: '<span class="badge bg-warning text-dark">Pendente</span>',
        confirmado: '<span class="badge bg-success">Confirmado</span>',
        contato_errado: '<span class="badge bg-dark">Contato errado</span>',
        negou: '<span class="badge bg-danger">Negou</span>',
        desistiu: '<span class="badge bg-secondary">Desistiu</span>'
    };

    return mapa[status] || escapeHtml(status || '-');
}

function abrirModalConfirmarPagamento(pagamentoId) {
    const pagamento = pagamentosEquipeCache.find(item => Number(item.id) === Number(pagamentoId));
    if (!pagamento) return;

    pagamentoConfirmacaoPendente = pagamento;
    document.querySelectorAll('input[name="formaPagamento"]').forEach(input => {
        input.checked = false;
    });
    const valorConfirmacao = pagamento.valor_confirmacao_manual ?? pagamento.valor;
    document.getElementById('textoConfirmarPagamento').textContent =
        `Confirma o pagamento da taxa de ${pagamento.nome_completo || ''} no valor de ${formatarMoeda(valorConfirmacao || 0)}?`;

    new bootstrap.Modal(document.getElementById('modalConfirmarPagamento')).show();
}

document.getElementById('btnSalvarConfirmacaoPagamento')?.addEventListener('click', async () => {
    if (!pagamentoConfirmacaoPendente) return;

    const formaPagamento = document.querySelector('input[name="formaPagamento"]:checked')?.value;
    if (!formaPagamento) {
        mostrarAlerta('alertaCoordenador', 'Informe se recebeu via PIX ou em dinheiro', 'warning');
        return;
    }

    try {
        const response = await fetch(`${API_URL}/coordenador/confirmar-pagamento/${pagamentoConfirmacaoPendente.id}`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({ forma_pagamento: formaPagamento })
        });
        const data = await response.json().catch(() => ({}));
        
        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Pagamento confirmado!', 'success');
            bootstrap.Modal.getInstance(document.getElementById('modalConfirmarPagamento'))?.hide();
            pagamentoConfirmacaoPendente = null;
            carregarPagamentos();
        } else {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao confirmar pagamento', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao confirmar pagamento', 'danger');
        console.error(err);
    }
});

async function carregarPagamentoProprio() {
    const listaPagamentos = document.getElementById('listaPagamentosProprios');
    const listaBlusas = document.getElementById('listaBlusasProprias');
    if (!listaPagamentos || !listaBlusas) return;

    try {
        const response = await fetch(`${API_URL}/equipista/status`, {
            headers: getHeaders()
        });
        const data = await response.json();
        pagamentosMercadoPagoBloqueados = Boolean(data.parar_pagamentos_mercado_pago);

        if (!response.ok) {
            const erro = escapeHtml(data.erro || 'Erro ao carregar seus pagamentos.');
            listaPagamentos.innerHTML = `<div class="alert alert-danger">${erro}</div>`;
            listaBlusas.innerHTML = '';
            return;
        }

        const resumoBlusas = data.resumo_blusas || {};
        const pagamentosProprios = (data.pagamentos || []).filter(pagamento => {
            return !(pagamento.tipo === 'blusa' && pagamento.status === 'pendente' && Number(resumoBlusas.pendente || 0) <= 0);
        });
        const temCobrancaBlusaPendente = pagamentosProprios.some(pagamento => pagamento.tipo === 'blusa' && pagamento.status === 'pendente');
        if (Number(resumoBlusas.pendente || 0) > 0 && !temCobrancaBlusaPendente) {
            pagamentosProprios.unshift({
                tipo: 'blusa',
                valor: Number(resumoBlusas.pendente || 0),
                forma_pagamento: null,
                status: 'pendente'
            });
        }

        let htmlPagamentos = '<table class="table table-sm"><thead><tr><th>Tipo</th><th>Valor</th><th>Forma</th><th>Status</th><th>Ação</th></tr></thead><tbody>';
        if (!pagamentosProprios.length) {
            htmlPagamentos += '<tr><td colspan="5" class="text-muted">Nenhum pagamento pendente.</td></tr>';
        }
        pagamentosProprios.forEach(pagamento => {
            const badge = obterBadgeStatusPagamentoProprio(pagamento.status);
            const linkPagamento = pagamento.mercado_pago_init_point || pagamento.mercado_pago_sandbox_init_point || '';
            let acao = '-';

            if (pagamento.status === 'pendente' && !pagamentosMercadoPagoBloqueados) {
                const botaoPix = pagamento.forma_pagamento === 'pix' && pagamento.pix_qr_code
                    ? `<button type="button" class="btn btn-sm btn-success" onclick="abrirModalPixProprioCodificado('${encodeURIComponent(pagamento.pix_qr_code || '')}', '${encodeURIComponent(pagamento.pix_qr_code_base64 || '')}', '${encodeURIComponent(pagamento.valor || '')}', '${encodeURIComponent(pagamento.valor_base || '')}', '${encodeURIComponent(pagamento.acrescimo_pix || '')}')">PIX</button>`
                    : `<button type="button" class="btn btn-sm btn-outline-success" onclick="pagarItemProprioPendente('${escapeAttr(pagamento.tipo)}', 'pix', ${Number(pagamento.valor || 0)})">PIX</button>`;
                const botaoCartao = pagamento.forma_pagamento === 'cartao_credito' && linkPagamento
                    ? `<button type="button" class="btn btn-sm btn-success" onclick="abrirModalCartaoProprioCodificado('${encodeURIComponent(linkPagamento)}', '${encodeURIComponent(pagamento.valor || '')}')">Cartão</button>`
                    : `<button type="button" class="btn btn-sm btn-outline-success" onclick="pagarItemProprioPendente('${escapeAttr(pagamento.tipo)}', 'cartao_credito', ${Number(pagamento.valor || 0)})">Cartão</button>`;
                acao = `<div class="d-flex flex-wrap gap-1">${botaoPix}${botaoCartao}</div>`;
            }

            htmlPagamentos += `<tr><td>${escapeHtml(pagamento.tipo)}</td><td>${formatarMoeda(pagamento.valor)}</td><td>${formatarFormaPagamento(pagamento.forma_pagamento)}</td><td>${badge}</td><td>${acao}</td></tr>`;
        });
        htmlPagamentos += '</tbody></table>';
        listaPagamentos.innerHTML = htmlPagamentos;

        let htmlBlusas = `
            <div class="row g-2 mb-2">
                <div class="col-md-4">
                    <div class="alert alert-light border mb-0 py-2"><strong>Total:</strong> ${formatarMoeda(resumoBlusas.total || 0)}</div>
                </div>
                <div class="col-md-4">
                    <div class="alert alert-success mb-0 py-2"><strong>Pago:</strong> ${formatarMoeda(resumoBlusas.pago || 0)}</div>
                </div>
                <div class="col-md-4">
                    <div class="alert alert-warning mb-0 py-2"><strong>A pagar:</strong> ${formatarMoeda(resumoBlusas.pendente || 0)}</div>
                </div>
            </div>
            <table class="table table-sm"><thead><tr><th>Tamanho</th><th>Valor</th><th>Status</th><th>Confirmação</th></tr></thead><tbody>
        `;
        if (!(data.blusas || []).length) {
            htmlBlusas += '<tr><td colspan="4" class="text-muted">Nenhuma blusa solicitada.</td></tr>';
        }
        (data.blusas || []).forEach(blusa => {
            htmlBlusas += `<tr><td>${escapeHtml(blusa.tamanho)}</td><td>${formatarMoeda(blusa.valor)}</td><td>${obterBadgeStatusPagamentoProprio(blusa.status)}</td><td>${obterTextoConfirmacaoBlusaPropria(blusa)}</td></tr>`;
        });
        htmlBlusas += '</tbody></table>';
        listaBlusas.innerHTML = htmlBlusas;
    } catch (err) {
        listaPagamentos.innerHTML = '<div class="alert alert-danger">Erro ao carregar seus pagamentos.</div>';
        listaBlusas.innerHTML = '';
        console.error(err);
    }
}

async function pagarItemProprioPendente(tipo, formaPagamento, valorAtual) {
    if (pagamentosMercadoPagoBloqueados) {
        mostrarAlerta('alertaCoordenador', 'Os pagamentos pelo Mercado Pago estao temporariamente desabilitados', 'warning');
        return;
    }
    try {
        const response = await fetch(`${API_URL}/equipista/solicitar-pagamento`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ tipo, valor: Number(valorAtual || 0), forma_pagamento: formaPagamento })
        });
        const data = await response.json();

        if (!response.ok) {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao solicitar pagamento', 'danger');
            return;
        }

        mostrarAlerta('alertaCoordenador', data.ja_existia ? data.mensagem : 'Pagamento solicitado com sucesso!', data.ja_existia ? 'warning' : 'success');
        const linkPagamento = data.init_point || data.sandbox_init_point || '';

        if (data.id && !data.ja_existia) {
            iniciarMonitoramentoPagamentoProprio(data.id);
        }

        if (data.pix_qr_code) {
            renderizarPixPagamentoProprioMercadoPago(data);
            abrirModalPixProprio({
                codigoPix: data.pix_qr_code,
                qrCodeBase64: data.pix_qr_code_base64,
                valorBase: data.valor_base,
                acrescimoPix: data.acrescimo_pix,
                valorFinal: data.valor_final || data.valor
            });
        } else {
            renderizarLinkPagamentoProprioMercadoPago(linkPagamento);
        }

        if (linkPagamento && data.forma_pagamento === 'cartao_credito') {
            abrirModalCartaoProprio({
                linkPagamento,
                valorBase: data.valor_base,
                acrescimoCartao: data.acrescimo_cartao,
                valorFinal: data.valor_final || data.valor
            });
        }

        carregarPagamentoProprio();
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao solicitar pagamento', 'danger');
        console.error(err);
    }
}

function iniciarMonitoramentoPagamentoProprio(pagamentoId) {
    pagamentoProprioMonitoradoId = Number(pagamentoId);
    tentativasMonitoramentoPagamentoProprio = 0;
    if (intervaloMonitoramentoPagamentoProprio) {
        clearInterval(intervaloMonitoramentoPagamentoProprio);
    }

    intervaloMonitoramentoPagamentoProprio = setInterval(verificarPagamentoProprioMonitorado, 5000);
    setTimeout(verificarPagamentoProprioMonitorado, 2000);
}

function pararMonitoramentoPagamentoProprio() {
    if (intervaloMonitoramentoPagamentoProprio) {
        clearInterval(intervaloMonitoramentoPagamentoProprio);
        intervaloMonitoramentoPagamentoProprio = null;
    }
    pagamentoProprioMonitoradoId = null;
    tentativasMonitoramentoPagamentoProprio = 0;
}

async function verificarPagamentoProprioMonitorado() {
    if (!pagamentoProprioMonitoradoId) return;
    tentativasMonitoramentoPagamentoProprio += 1;

    try {
        const response = await fetch(`${API_URL}/equipista/status`, {
            headers: getHeaders()
        });
        const data = await response.json();
        if (!response.ok) return;

        const pagamento = (data.pagamentos || []).find(item => Number(item.id) === Number(pagamentoProprioMonitoradoId));
        if (pagamento?.status === 'confirmado') {
            pararMonitoramentoPagamentoProprio();
            carregarPagamentoProprio();
            abrirModalPagamentoProprioAprovado();
            return;
        }
    } catch (err) {
        console.error(err);
    }

    if (tentativasMonitoramentoPagamentoProprio >= 120) {
        pararMonitoramentoPagamentoProprio();
    }
}

function abrirModalPagamentoProprioAprovado() {
    ['modalPagamentoPixProprio', 'modalPagamentoCartaoProprio', 'modalCheckoutCartaoProprio'].forEach((id) => {
        const modal = bootstrap.Modal.getInstance(document.getElementById(id));
        if (modal) modal.hide();
    });

    new bootstrap.Modal(document.getElementById('modalPagamentoProprioAprovado')).show();
}

function renderizarLinkPagamentoProprioMercadoPago(linkPagamento) {
    const container = document.getElementById('resultadoPagamentoProprioMercadoPago');
    if (!container) return;

    if (!linkPagamento) {
        container.innerHTML = '<div class="alert alert-warning mb-0">Pagamento criado, mas o link do Mercado Pago não foi retornado.</div>';
        return;
    }

    container.innerHTML = `
        <div class="alert alert-info mb-0">
            Pagamento criado no Mercado Pago.
            <button type="button" class="btn btn-sm btn-outline-primary ms-2" onclick="abrirModalCartaoProprioCodificado('${encodeURIComponent(linkPagamento)}')">Pagar com o cartão</button>
        </div>
    `;
}

function renderizarPixPagamentoProprioMercadoPago(pagamento) {
    const container = document.getElementById('resultadoPagamentoProprioMercadoPago');
    if (!container) return;

    container.innerHTML = `
        <div class="alert alert-info mb-0">
            PIX gerado no Mercado Pago.
            <button type="button" class="btn btn-sm btn-outline-primary ms-2" onclick="abrirModalPixProprioCodificado('${encodeURIComponent(pagamento.pix_qr_code || '')}', '${encodeURIComponent(pagamento.pix_qr_code_base64 || '')}', '${encodeURIComponent(pagamento.valor_final || pagamento.valor || '')}', '${encodeURIComponent(pagamento.valor_base || '')}', '${encodeURIComponent(pagamento.acrescimo_pix || '')}')">Ver código PIX</button>
        </div>
    `;
}

function abrirModalPixProprioCodificado(codigoPix, qrCodeBase64 = '', valorFinal = '', valorBase = '', acrescimoPix = '') {
    abrirModalPixProprio({
        codigoPix: decodeURIComponent(codigoPix || ''),
        qrCodeBase64: decodeURIComponent(qrCodeBase64 || ''),
        valorFinal: valorFinal ? Number(decodeURIComponent(valorFinal)) : undefined,
        valorBase: valorBase ? Number(decodeURIComponent(valorBase)) : undefined,
        acrescimoPix: acrescimoPix ? Number(decodeURIComponent(acrescimoPix)) : undefined
    });
}

function abrirModalPixProprio({ codigoPix, qrCodeBase64 = '', valorBase, acrescimoPix, valorFinal }) {
    const campoCodigo = document.getElementById('pixProprioCopiaCola');
    const imagem = document.getElementById('pixProprioQrCodeImagem');
    const alerta = document.getElementById('alertaCopiaPixProprio');
    if (!campoCodigo || !imagem) return;

    const valores = normalizarValoresPixProprio(valorBase, acrescimoPix, valorFinal);
    document.getElementById('pixProprioValorBase').textContent = formatarMoeda(valores.valorBase);
    document.getElementById('pixProprioTaxa').textContent = formatarMoeda(valores.acrescimoPix);
    document.getElementById('pixProprioValorFinal').textContent = formatarMoeda(valores.valorFinal);
    campoCodigo.value = codigoPix || '';
    if (alerta) alerta.style.display = 'none';

    if (qrCodeBase64) {
        imagem.src = `data:image/png;base64,${qrCodeBase64}`;
        imagem.style.display = 'inline-block';
    } else {
        imagem.removeAttribute('src');
        imagem.style.display = 'none';
    }

    new bootstrap.Modal(document.getElementById('modalPagamentoPixProprio')).show();
}

function normalizarValoresPixProprio(valorBase, acrescimoPix, valorFinal) {
    const finalInformado = Number(valorFinal || 0);
    const baseInformada = Number(valorBase || 0);
    const taxaInformada = Number(acrescimoPix || 0);

    if (baseInformada > 0 || taxaInformada > 0) {
        return {
            valorBase: baseInformada,
            acrescimoPix: taxaInformada,
            valorFinal: finalInformado || baseInformada + taxaInformada
        };
    }

    if (finalInformado > 0) {
        const valorBaseCalculado = finalInformado / (1 + PERCENTUAL_TAXA_PIX);
        return {
            valorBase: valorBaseCalculado,
            acrescimoPix: finalInformado - valorBaseCalculado,
            valorFinal: finalInformado
        };
    }

    return { valorBase: 0, acrescimoPix: 0, valorFinal: 0 };
}

document.getElementById('botaoCopiarPixProprio')?.addEventListener('click', async () => {
    const campoCodigo = document.getElementById('pixProprioCopiaCola');
    const alerta = document.getElementById('alertaCopiaPixProprio');
    const codigo = campoCodigo?.value || '';
    if (!codigo) return;

    try {
        await navigator.clipboard.writeText(codigo);
    } catch (err) {
        campoCodigo.select();
        document.execCommand('copy');
    }

    if (alerta) {
        alerta.style.display = 'block';
        setTimeout(() => { alerta.style.display = 'none'; }, 2500);
    }
});

function abrirModalCartaoProprioCodificado(linkPagamento, valorFinal = '', valorBase = '', acrescimoCartao = '') {
    abrirModalCartaoProprio({
        linkPagamento: decodeURIComponent(linkPagamento || ''),
        valorFinal: valorFinal ? Number(decodeURIComponent(valorFinal)) : undefined,
        valorBase: valorBase ? Number(decodeURIComponent(valorBase)) : undefined,
        acrescimoCartao: acrescimoCartao ? Number(decodeURIComponent(acrescimoCartao)) : undefined
    });
}

function abrirModalCartaoProprio({ linkPagamento, valorBase, acrescimoCartao, valorFinal }) {
    const modalEl = document.getElementById('modalPagamentoCartaoProprio');
    const botao = document.getElementById('botaoPagarCartaoProprio');
    if (!modalEl || !botao || !linkPagamento) return;

    const valores = normalizarValoresCartaoProprio(valorBase, acrescimoCartao, valorFinal);
    document.getElementById('cartaoProprioValorBase').textContent = formatarMoeda(valores.valorBase);
    document.getElementById('cartaoProprioTaxa').textContent = formatarMoeda(valores.acrescimoCartao);
    document.getElementById('cartaoProprioValorFinal').textContent = formatarMoeda(valores.valorFinal);
    linkCheckoutCartaoProprioAtual = linkPagamento;

    new bootstrap.Modal(modalEl).show();
}

document.getElementById('botaoPagarCartaoProprio')?.addEventListener('click', () => {
    abrirModalCheckoutCartaoProprio(linkCheckoutCartaoProprioAtual);
});

document.getElementById('modalCheckoutCartaoProprio')?.addEventListener('hidden.bs.modal', () => {
    const iframe = document.getElementById('iframeCheckoutCartaoProprio');
    if (iframe) iframe.removeAttribute('src');
});

function abrirModalCheckoutCartaoProprio(linkPagamento) {
    const modalResumoEl = document.getElementById('modalPagamentoCartaoProprio');
    const modalCheckoutEl = document.getElementById('modalCheckoutCartaoProprio');
    const iframe = document.getElementById('iframeCheckoutCartaoProprio');
    const linkExterno = document.getElementById('linkCheckoutCartaoProprioExterno');
    if (!modalCheckoutEl || !iframe || !linkPagamento) return;

    const modalResumo = bootstrap.Modal.getInstance(modalResumoEl);
    if (modalResumo) modalResumo.hide();

    iframe.src = linkPagamento;
    if (linkExterno) linkExterno.href = linkPagamento;

    new bootstrap.Modal(modalCheckoutEl).show();
}

function normalizarValoresCartaoProprio(valorBase, acrescimoCartao, valorFinal) {
    const finalInformado = Number(valorFinal || 0);
    const baseInformada = Number(valorBase || 0);
    const taxaInformada = Number(acrescimoCartao || 0);

    if (baseInformada > 0 || taxaInformada > 0) {
        return {
            valorBase: baseInformada,
            acrescimoCartao: taxaInformada,
            valorFinal: finalInformado || baseInformada + taxaInformada
        };
    }

    if (finalInformado > 0) {
        const valorBaseCalculado = finalInformado / (1 + PERCENTUAL_TAXA_CARTAO);
        return {
            valorBase: valorBaseCalculado,
            acrescimoCartao: finalInformado - valorBaseCalculado,
            valorFinal: finalInformado
        };
    }

    return { valorBase: 0, acrescimoCartao: 0, valorFinal: 0 };
}

function obterBadgeStatusPagamentoProprio(status) {
    const mapa = {
        confirmado: '<span class="badge bg-success">Confirmado</span>',
        pendente: '<span class="badge bg-warning text-dark">Pendente</span>',
        ressarcido: '<span class="badge bg-secondary">Ressarcido</span>',
        estornado: '<span class="badge bg-secondary">Estornado</span>',
        cancelado: '<span class="badge bg-secondary">Cancelado</span>'
    };
    return mapa[status] || `<span class="badge bg-secondary">${escapeHtml(status || '-')}</span>`;
}

function obterTextoConfirmacaoBlusaPropria(blusa) {
    if (!blusa || blusa.status !== 'confirmado') return '-';

    const detalhes = [];
    const confirmadoPor = blusa.confirmado_por_nome || blusa.confirmado_por_cracha;
    const origem = blusa.origem_confirmacao || (blusa.confirmado_por ? 'coordenador' : 'mercado_pago');

    if (origem === 'coordenador') {
        detalhes.push('<strong>Confirmado via coordenador</strong>');
        if (confirmadoPor) detalhes.push(`<small>Por ${escapeHtml(confirmadoPor)}</small>`);
    } else {
        detalhes.push('<strong>Confirmado via Mercado Pago</strong>');
        const forma = formatarFormaPagamento(blusa.forma_pagamento);
        if (forma !== '-') detalhes.push(`<small>${escapeHtml(forma)}</small>`);
    }

    if (blusa.data_confirmacao) {
        detalhes.push(`<small>Em ${formatarDataHora(blusa.data_confirmacao)}</small>`);
    }

    return `<div>${detalhes.join('<br>')}</div>`;
}

function formatarMoeda(valor) {
    return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarFormaPagamento(forma) {
    const mapa = {
        pix: 'PIX',
        dinheiro: 'Dinheiro',
        cartao_credito: 'Cartão de crédito'
    };
    return mapa[forma] || '-';
}

function formatarFormaPagamentoBaixaBlusa(forma, origemMercadoPago = false) {
    const mapa = origemMercadoPago
        ? {
            pix: 'PIX via Mercado Pago',
            cartao_credito: 'Cartão de crédito via Mercado Pago'
        }
        : {
            pix: 'PIX direto na conta do coordenador',
            dinheiro: 'Dinheiro à vista'
        };
    return mapa[forma] || formatarFormaPagamento(forma);
}

function formatarBaixaPagamentoCoordenador(pagamento) {
    const nomeConfirmador = pagamento.confirmado_por_nome || pagamento.confirmado_por_cracha || '';
    const origem = pagamento.origem_confirmacao || (pagamento.confirmado_por ? 'manual' : 'mercado_pago');
    const manual = origem === 'manual';
    const badge = manual
        ? '<span class="badge bg-primary">Baixa manual</span>'
        : '<span class="badge bg-info text-dark">Mercado Pago</span>';
    const detalhes = [badge];

    if (manual) {
        detalhes.push(`<strong>${escapeHtml(nomeConfirmador || 'Usuário não identificado')}</strong>`);
        detalhes.push(`<small>${escapeHtml(formatarFormaPagamento(pagamento.forma_pagamento))}</small>`);
    } else {
        detalhes.push('<strong>Baixa automática</strong>');
        const forma = formatarFormaPagamento(pagamento.forma_pagamento);
        if (forma !== '-') detalhes.push(`<small>${escapeHtml(forma)}</small>`);
    }

    if (pagamento.data_confirmacao) {
        detalhes.push(`<small>${formatarDataHora(pagamento.data_confirmacao)}</small>`);
    }

    return `<div class="d-flex flex-column align-items-start gap-1">${detalhes.join('')}</div>`;
}

function formatarBaixaBlusaCoordenador(blusa) {
    const nomeConfirmador = blusa.confirmado_por_nome || blusa.confirmado_por_cracha || '';
    const origemMercadoPago = !nomeConfirmador && ['pix', 'cartao_credito'].includes(blusa.forma_pagamento);
    const linhas = [
        `<strong>${escapeHtml(formatarFormaPagamentoBaixaBlusa(blusa.forma_pagamento, origemMercadoPago))}</strong>`
    ];

    if (nomeConfirmador) {
        linhas.push(`<small>Baixa por ${escapeHtml(nomeConfirmador)}</small>`);
    } else if (origemMercadoPago) {
        linhas.push('<small>Baixa automática pelo Mercado Pago</small>');
    }

    if (blusa.data_confirmacao) {
        linhas.push(`<small>Em ${formatarDataHora(blusa.data_confirmacao)}</small>`);
    }

    return linhas.join('<br>');
}

function formatarDataHora(valor) {
    if (!valor) return '-';
    return new Date(valor).toLocaleString('pt-BR');
}

function obterStatusBadge(status) {
    const mapa = {
        sem_pagamento: '<span class="badge bg-secondary">Sem cobrança</span>',
        confirmado: '<span class="badge bg-success">Confirmado</span>',
        pendente: '<span class="badge bg-warning text-dark">Pendente</span>',
        ressarcido: '<span class="badge bg-secondary">Ressarcido</span>',
        estornado: '<span class="badge bg-secondary">Estornado</span>',
        cancelado: '<span class="badge bg-secondary">Cancelado</span>',
        contato_errado: '<span class="badge bg-dark">Contato errado</span>',
        negou: '<span class="badge bg-danger">Negou</span>',
        desistiu: '<span class="badge bg-secondary">Desistiu</span>'
    };
    return mapa[status] || `<span class="badge bg-light text-dark">${escapeHtml(status || '-')}</span>`;
}

function formatarSimNao(valor) {
    if (valor === 'sim') return 'Sim';
    if (valor === 'nao') return 'Não';
    return '-';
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

function escapeHtml(valor) {
    return String(valor || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function escapeAttr(valor) {
    return escapeHtml(valor).replace(/`/g, '&#096;');
}

function getToken() {
    return localStorage.getItem('token');
}

// ===== FUNCOES DE REUNIAO =====

function simbolosWhatsApp(...codigos) {
    return String.fromCodePoint(...codigos);
}

function obterCabecalhosReuniaoWhatsApp() {
    return [
        { equipe: 'Arco Iris', titulo: simbolosWhatsApp(0x1F308, 0x1F308) + ' Arco-\u00cdris ' + simbolosWhatsApp(0x1F308, 0x1F308) },
        { equipe: 'Animadores', titulo: simbolosWhatsApp(0x1F3A4, 0x1F3A4) + ' Animadores ' + simbolosWhatsApp(0x1F3A4, 0x1F3A4) },
        { equipe: 'Anjos da Alegria', titulo: simbolosWhatsApp(0x1F921, 0x1F389, 0x1F47C, 0x1F3FC) + ' Anjos da Alegria ' + simbolosWhatsApp(0x1F921, 0x1F389, 0x1F47C, 0x1F3FC) },
        { equipe: 'Anjos da Guarda', titulo: simbolosWhatsApp(0x1F607, 0x1F47C, 0x1F3FC) + ' Anjo da Guarda ' + simbolosWhatsApp(0x1F607, 0x1F47C, 0x1F3FC) },
        { equipe: 'Bandinha', titulo: simbolosWhatsApp(0x1FA97, 0x1F941, 0x1F50A, 0x1F3BB) + ' Bandinha ' + simbolosWhatsApp(0x1FA97, 0x1F941, 0x1F50A, 0x1F3BB) },
        { equipe: 'Boa Acao', titulo: simbolosWhatsApp(0x1F95B, 0x1F6BD, 0x1F48A) + ' Boa A\u00e7\u00e3o ' + simbolosWhatsApp(0x1F95B, 0x1F6BD, 0x1F48A) },
        { equipe: 'ECRI SHOP', titulo: simbolosWhatsApp(0x1F6CD, 0xFE0F, 0x1F4B8, 0x1F911) + ' ECRI SHOP ' + simbolosWhatsApp(0x1F6CD, 0xFE0F, 0x1F4B8, 0x1F911) },
        { equipe: 'Escrita', titulo: simbolosWhatsApp(0x1F5A8, 0xFE0F, 0x1F4BB, 0x270D, 0x1F3FC) + ' Escrita ' + simbolosWhatsApp(0x1F5A8, 0xFE0F, 0x1F4BB, 0x270D, 0x1F3FC) },
        { equipe: 'Missa e Oracao', titulo: simbolosWhatsApp(0x1F4FF, 0x1F64F, 0x1F3FC, 0x26EA) + ' Missa e Ora\u00e7\u00e3o ' + simbolosWhatsApp(0x1F4FF, 0x1F64F, 0x1F3FC, 0x26EA) },
        { equipe: 'Papa Lanche', titulo: simbolosWhatsApp(0x1F36A, 0x1F960, 0x1F35F) + ' Papa Lanche ' + simbolosWhatsApp(0x1F36A, 0x1F960, 0x1F35F) },
        { equipe: 'Pombo Correio', titulo: simbolosWhatsApp(0x1F4EC, 0x1F4EE, 0x1F54A, 0xFE0F) + ' Pombo Correio ' + simbolosWhatsApp(0x1F4EC, 0x1F4EE, 0x1F54A, 0xFE0F) },
        { equipe: 'Ranguinho', titulo: simbolosWhatsApp(0x1F374, 0x1F37D, 0xFE0F, 0x1F963) + ' Ranguinho ' + simbolosWhatsApp(0x1F374, 0x1F37D, 0xFE0F, 0x1F963) },
        { equipe: 'Som e Iluminacao', titulo: simbolosWhatsApp(0x1F4A1, 0x1F526, 0x1F50A, 0x1F3A4) + ' Som e Ilumina\u00e7\u00e3o ' + simbolosWhatsApp(0x1F4A1, 0x1F526, 0x1F50A, 0x1F3A4) },
        { equipe: 'Teatrinho', titulo: simbolosWhatsApp(0x1F3AD, 0x1F3AD, 0x1F3AD) + ' Teatrinho ' + simbolosWhatsApp(0x1F3AD, 0x1F3AD, 0x1F3AD) },
        { equipe: 'Vassourinha', titulo: simbolosWhatsApp(0x1F6BD, 0x1F9F9, 0x1FAA0, 0x1F6BE) + ' Vassourinha ' + simbolosWhatsApp(0x1F6BD, 0x1F9F9, 0x1FAA0, 0x1F6BE) }
    ];
}

function dataIsoMensagemWhatsApp(valor) {
    const texto = String(valor || '');
    const iso = texto.match(/\d{4}-\d{2}-\d{2}/)?.[0];
    if (iso) return iso;
    const data = new Date(texto);
    return Number.isNaN(data.getTime()) ? '' : data.toISOString().slice(0, 10);
}

function montarMensagemReunioesWhatsApp(reunioes) {
    const agora = new Date();
    const hoje = [agora.getFullYear(), String(agora.getMonth() + 1).padStart(2, '0'), String(agora.getDate()).padStart(2, '0')].join('-');
    const horarioAtual = [String(agora.getHours()).padStart(2, '0'), String(agora.getMinutes()).padStart(2, '0')].join(':');
    const futuras = (Array.isArray(reunioes) ? reunioes : []).filter(reuniao => {
        const data = dataIsoMensagemWhatsApp(reuniao.data_reuniao);
        const horario = String(reuniao.horario_inicio || '').slice(0, 5);
        return data > hoje || (data === hoje && horario >= horarioAtual);
    });

    return obterCabecalhosReuniaoWhatsApp().map(({ equipe, titulo }) => {
        const daEquipe = futuras.filter(reuniao => String(reuniao.equipe || '').trim() === equipe);
        if (!daEquipe.length) return '';
        const detalhes = daEquipe.map(reuniao => {
            const [ano, mes, dia] = dataIsoMensagemWhatsApp(reuniao.data_reuniao).split('-');
            return ['Dia: ' + (dia && mes && ano ? dia + '/' + mes + '/' + ano : ''), 'Hora: ' + String(reuniao.horario_inicio || '').slice(0, 5), 'Local: ' + String(reuniao.local || '')].join('\n');
        }).join('\n\n');
        return titulo + '\n' + detalhes;
    }).filter(Boolean).join('\n\n');
}

function abrirCompartilhamentoWhatsApp(mensagem) {
    document.getElementById('modalCompartilharReuniaoWhatsApp')?.remove();
    const modalEl = document.createElement('div');
    modalEl.id = 'modalCompartilharReuniaoWhatsApp';
    modalEl.className = 'modal fade';
    modalEl.tabIndex = -1;
    modalEl.innerHTML = `<div class="modal-dialog modal-dialog-centered"><div class="modal-content"><div class="modal-header"><h5 class="modal-title">Reunião agendada</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div><div class="modal-body"><p>Escolha a pessoa ou o grupo que receberá a mensagem:</p><textarea class="form-control" rows="8" readonly>${escapeHtml(mensagem || '')}</textarea></div><div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Agora não</button><button type="button" class="btn btn-success btn-escolher-whatsapp">Escolher contato no WhatsApp</button></div></div></div>`;
    document.body.appendChild(modalEl);
    modalEl.querySelector('.btn-escolher-whatsapp').addEventListener('click', async () => {
        bootstrap.Modal.getInstance(modalEl)?.hide();
        if (navigator.share) {
            try {
                await navigator.share({ text: mensagem || '' });
                return;
            } catch (err) {
                if (err?.name === 'AbortError') return;
            }
        }
        abrirWhatsAppComJanela(null, `https://wa.me/?text=${encodeURIComponent(mensagem || '')}`);
    });
    modalEl.addEventListener('hidden.bs.modal', () => modalEl.remove(), { once: true });
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

document.getElementById('formNovaReuniao')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data_reuniao = document.getElementById('dataReuniao').value;
    const horario_inicio = document.getElementById('horarioInicio').value;
    const local = document.getElementById('localReuniao').value;
    const descricao = document.getElementById('descricaoReuniao').value.trim();
    
    try {
        const response = await fetch(`${API_URL}/coordenador/reunioes`, {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({
                data_reuniao, horario_inicio, local, descricao
            })
        });
        
        const data = await response.json().catch(() => ({}));
        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Reunião agendada com sucesso!', 'success');
            document.getElementById('formNovaReuniao').reset();
            carregarReunioes();
            const mensagemWhatsApp = montarMensagemReunioesWhatsApp(data.reunioes_whatsapp)
                || data.mensagem_whatsapp
                || montarMensagemReuniaoIndividualWhatsApp(data_reuniao, horario_inicio, local);
            abrirCompartilhamentoWhatsApp(mensagemWhatsApp);
        } else {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao agendar reuniao', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao agendar reunião', 'danger');
        console.error(err);
    }
});

function montarMensagemReuniaoIndividualWhatsApp(data, horario, local) {
    const usuario = obterUsuarioLogadoCoordenador();
    const equipe = String(usuario?.equipe || 'Equipe').trim();
    const chaveEquipe = equipe.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const cabecalho = obterCabecalhosReuniaoWhatsApp().find(item =>
        item.equipe.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === chaveEquipe
    )?.titulo || `📅 ${equipe}`;
    const [ano, mes, dia] = String(data || '').split('-');
    return `${cabecalho}\nDia: ${dia && mes && ano ? `${dia}/${mes}/${ano}` : data}\nHora: ${horario || ''}\nLocal: ${local || ''}`;
}

async function carregarReunioes() {
    try {
        const response = await fetch(`${API_URL}/coordenador/reunioes`, {
            headers: getHeaders()
        });
        
        const reunioes = await response.json();
        reunioesCoordenadorCache = Array.isArray(reunioes) ? reunioes : [];
        
        if (reunioes.length === 0) {
            document.getElementById('listaReunioes').innerHTML = '<p class="text-muted">Nenhuma reunião agendada</p>';
            return;
        }
        
        let html = '';
        reunioes.forEach(r => {
            const data = formatarDataReuniao(r.data_reuniao);
            const prazoEncerrado = reuniaoComPrazoEncerrado(r);
            const statusBadge = r.status === 'agendada' 
                ? '<span class="badge bg-info">Agendada</span>' 
                : `<span class="badge bg-success">${r.status}</span>`;
            const acoesHtml = prazoEncerrado
                ? '<div class="alert alert-warning py-2 mb-0">Prazo encerrado: chamada, edição e cancelamento ficam bloqueados 24 horas após a reunião.</div>'
                : `
                        <div class="btn-group" role="group">
                            <button class="btn btn-sm btn-primary" onclick="abrirModalEditar(${r.id}, '${r.titulo}', '${r.descricao}', '${String(r.data_reuniao || '').slice(0, 10)}', '${r.horario_inicio}', '${r.local}')">Editar</button>
                            <button type="button" class="btn btn-sm btn-success btn-abrir-chamada" data-reuniao-id="${r.id}">Chamada</button>
                            <button type="button" class="btn btn-sm btn-danger btn-cancelar-reuniao" data-reuniao-id="${r.id}">Cancelar</button>
                        </div>
                    `;
            
            html += `
                <div class="card mb-3">
                    <div class="card-body">
                        <h5 class="card-title">${r.titulo} ${statusBadge}</h5>
                        <p class="card-text">${r.descricao || '<em>Sem descrição</em>'}</p>
                        <table class="table table-sm">
                            <tr>
                                <td><strong>Data:</strong> ${data}</td>
                                <td><strong>Horário:</strong> ${formatarHoraReuniao(r.horario_inicio)}</td>
                            </tr>
                            <tr>
                                <td colspan="2"><strong>Local:</strong> ${r.local}</td>
                            </tr>
                        </table>
                        ${acoesHtml}
                        <div id="chamadaReuniao${r.id}" class="mt-3" style="display:none;"></div>
                    </div>
                </div>
            `;
        });
        
        document.getElementById('listaReunioes').innerHTML = html;
    } catch (err) {
        console.error(err);
    }
}

async function abrirChamada(reuniaoId) {
    if (reuniaoComPrazoEncerradoPorId(reuniaoId)) {
        mostrarAlerta('alertaCoordenador', 'Prazo encerrado: a chamada só pode ser realizada até 24 horas após a reunião.', 'warning');
        return;
    }

    const container = document.getElementById(`chamadaReuniao${reuniaoId}`);
    if (!container) return;

    if (container.style.display === 'block') {
        container.style.display = 'none';
        return;
    }

    container.innerHTML = '<div class="alert alert-info">Carregando chamada...</div>';
    container.style.display = 'block';

    try {
        const response = await fetch(`${API_URL}/coordenador/reunioes/${reuniaoId}/presencas`, {
            headers: getHeaders()
        });

        const presencas = await response.json();

        if (!response.ok) {
            container.innerHTML = `<div class="alert alert-danger">${escapeHtml(presencas.erro || 'Erro ao carregar chamada')}</div>`;
            mostrarAlerta('alertaCoordenador', presencas.erro || 'Erro ao carregar chamada', 'danger');
            return;
        }

        if (!presencas || presencas.length === 0) {
            container.innerHTML = '<div class="alert alert-info">Nenhum usuário escalado para a equipe desta chamada.</div>';
            container.style.display = 'block';
            return;
        }

        participantesChamadaCache.set(Number(reuniaoId), presencas);

        const linhas = presencas.map(p => {
            const nomeChamada = p.nome_cracha || p.nome_completo || '';
            const fotoHtml = p.foto_perfil
                ? `<button type="button" class="btn p-0 border-0 rounded-circle" style="cursor:zoom-in" onclick="abrirFotoChamada(${Number(reuniaoId)}, ${Number(p.id)})" aria-label="Ampliar foto de ${escapeAttr(nomeChamada)}">${renderizarFotoLazyCoordenador(p, 40)}</button>`
                : renderizarFotoLazyCoordenador(p, 40);
            return `
            <tr>
                <td class="chamada-col-foto">${fotoHtml}</td>
                <td class="chamada-col-nome">${escapeHtml(nomeChamada)}</td>
                <td>${escapeHtml(p.perfil || '-')}</td>
                <td>${escapeHtml(p.equipe || '-')}</td>
                <td class="chamada-col-presenca">
                    <select class="form-select form-select-sm presenca-status" data-reuniao-id="${reuniaoId}" data-usuario-id="${p.id}" data-usuario-nome="${escapeAttr(p.nome_completo || '')}" data-usuario-cracha="${escapeAttr(p.nome_cracha || p.nome_completo || '')}" data-usuario-telefone="${escapeAttr(p.telefone || '')}">
                        <option value="presente" ${p.status === 'presente' ? 'selected' : ''}>Presente</option>
                        <option value="falta_justificada" ${p.status === 'falta_justificada' ? 'selected' : ''}>Falta justificada</option>
                        <option value="falta" ${p.status === 'falta' ? 'selected' : ''}>Falta</option>
                    </select>
                </td>
                <td class="chamada-col-observacao">
                    <input type="text" class="form-control form-control-sm presenca-observacao" data-reuniao-id="${reuniaoId}" data-usuario-id="${p.id}" value="${escapeHtml(p.observacao || '')}" placeholder="Observação">
                </td>
            </tr>
        `;
        }).join('');

        container.innerHTML = `
            <h6>Chamada de presença</h6>
            <div class="table-responsive chamada-responsive">
                <table class="table table-sm align-middle chamada-tabela">
                    <thead><tr><th>Foto</th><th>Usuário</th><th>Perfil</th><th>Equipe</th><th>Presença</th><th>Observação</th></tr></thead>
                    <tbody>${linhas}</tbody>
                </table>
            </div>
            <button class="btn btn-sm btn-primary" onclick="salvarChamada(${reuniaoId})">Salvar chamada</button>
        `;
        container.style.display = 'block';
        observarFotosLazyCoordenador(container);
    } catch (err) {
        container.innerHTML = '<div class="alert alert-danger">Erro ao carregar chamada. Verifique se o backend esta ligado e atualizado.</div>';
        mostrarAlerta('alertaCoordenador', 'Erro ao carregar chamada', 'danger');
        console.error(err);
    }
}

function abrirFotoChamada(reuniaoId, usuarioId) {
    const participantes = participantesChamadaCache.get(Number(reuniaoId)) || [];
    const usuario = participantes.find(item => Number(item.id) === Number(usuarioId));
    abrirModalFotoRestricaoUsuario(usuario);
}

async function salvarChamada(reuniaoId) {
    if (reuniaoComPrazoEncerradoPorId(reuniaoId)) {
        mostrarAlerta('alertaCoordenador', 'Prazo encerrado: a chamada só pode ser salva até 24 horas após a reunião.', 'warning');
        return;
    }

    const statusCampos = Array.from(document.querySelectorAll(`.presenca-status[data-reuniao-id="${reuniaoId}"]`));
    const usuariosComFalta = [];
    const usuariosComFaltaJustificada = [];
    const presencas = statusCampos.map(campo => {
        const usuarioId = campo.dataset.usuarioId;
        const observacao = document.querySelector(`.presenca-observacao[data-reuniao-id="${reuniaoId}"][data-usuario-id="${usuarioId}"]`)?.value || '';
        const presenca = {
            usuario_id: Number(usuarioId),
            status: campo.value,
            observacao
        };

        if (campo.value === 'falta') {
            usuariosComFalta.push({
                id: Number(usuarioId),
                nome: campo.dataset.usuarioNome || '',
                telefone: campo.dataset.usuarioTelefone || ''
            });
        }

        if (campo.value === 'falta_justificada') {
            usuariosComFaltaJustificada.push({
                id: Number(usuarioId),
                nome: campo.dataset.usuarioNome || '',
                nomeCracha: campo.dataset.usuarioCracha || campo.dataset.usuarioNome || '',
                telefone: campo.dataset.usuarioTelefone || ''
            });
        }

        return presenca;
    });

    try {
        const response = await fetch(`${API_URL}/coordenador/reunioes/${reuniaoId}/presencas`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({ presencas })
        });

        const data = await response.json();

        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Chamada salva com sucesso!', 'success');
            prepararEnvioWhatsAppChamada(
                reuniaoId,
                usuariosComFalta,
                usuariosComFaltaJustificada,
                data.mensagens_pendentes || {},
                data.faltas_por_usuario || {}
            );
        } else {
            mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao salvar chamada', 'danger');
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao salvar chamada', 'danger');
        console.error(err);
    }
}

function abrirJanelasWhatsAppFaltasPendentes(usuariosComFalta) {
    return usuariosComFalta.map(() => abrirJanelaWhatsAppPendente());
}

function fecharJanelasWhatsAppFaltasPendentes(janelas) {
    janelas.forEach(janela => fecharJanelaWhatsAppPendente(janela));
}

function prepararEnvioWhatsAppChamada(reuniaoId, usuariosComFalta, usuariosComFaltaJustificada, pendentes, faltasPorUsuario = {}) {
    const reuniao = reunioesCoordenadorCache.find(item => Number(item.id) === Number(reuniaoId)) || {};
    const data = formatarDataReuniaoWhatsApp(reuniao.data_reuniao);
    const local = reuniao.local || 'local informado';
    const descricao = reuniao.descricao || 'os assuntos da reuniao';
    const idsFaltaPendentes = new Set((pendentes.falta || []).map(Number));
    const idsFaltaJustificadaPendentes = new Set((pendentes.falta_justificada || []).map(Number));

    const mensagensFalta = usuariosComFalta
        .filter(usuario => idsFaltaPendentes.has(Number(usuario.id)))
        .map(usuario => {
            const telefone = limparTelefoneWhatsApp(usuario.telefone || '');
            const nome = usuario.nome || 'participante';
            const numeroFaltas = Number(faltasPorUsuario[usuario.id] || 0);
            const mensagem = `Olá, ${nome}.
Sentimos sua falta na reunião que aconteceu em ${data}, no local ${local}. Hoje tratamos: ${descricao}. Que pena que você não compareceu.
Esperamos te encontrar na próxima reunião.
Att
Seus coordenadores.

Mas atenção!
Você possui:

${numeroFaltas} faltas`;

            return {
                id: Number(usuario.id),
                nome,
                telefone,
                tipoMensagem: 'falta',
                url: telefone ? `https://wa.me/55${telefone}?text=${encodeURIComponent(mensagem)}` : ''
            };
        });

    const mensagensFaltaJustificada = usuariosComFaltaJustificada
        .filter(usuario => idsFaltaJustificadaPendentes.has(Number(usuario.id)))
        .map(usuario => {
            const telefone = limparTelefoneWhatsApp(usuario.telefone || '');
            const nomeCracha = usuario.nomeCracha || usuario.nome || 'participante';
            const mensagem = `Olá ${nomeCracha}, sua falta foi justificada =)`;

            return {
                id: Number(usuario.id),
                nome: nomeCracha,
                telefone,
                tipoMensagem: 'falta_justificada',
                url: telefone ? `https://wa.me/55${telefone}?text=${encodeURIComponent(mensagem)}` : ''
            };
        });

    const mensagens = [...mensagensFalta, ...mensagensFaltaJustificada];
    if (!mensagens.length) return;
    abrirModalEnvioWhatsAppChamada(reuniaoId, mensagens);
}

function abrirModalEnvioWhatsAppChamada(reuniaoId, mensagens) {
    let modalEl = document.getElementById('modalEnvioWhatsAppChamada');

    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.className = 'modal fade';
        modalEl.id = 'modalEnvioWhatsAppChamada';
        modalEl.tabIndex = -1;
        modalEl.innerHTML = `
            <div class="modal-dialog modal-lg">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Enviar WhatsApp da chamada</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body" id="conteudoEnvioWhatsAppChamada"></div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Fechar</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modalEl);
    }

    const conteudo = document.getElementById('conteudoEnvioWhatsAppChamada');
    if (!conteudo) return;

    conteudo.innerHTML = `
        <p class="mb-3">A chamada foi salva. Envie as mensagens pendentes pelo WhatsApp:</p>
        <div class="list-group" id="listaEnvioWhatsAppChamada">
            ${mensagens.map(item => `
                <div class="list-group-item d-flex justify-content-between align-items-center gap-3 flex-wrap" data-whatsapp-pendente="${item.tipoMensagem}-${item.id}">
                    <div>
                        <strong>${escapeHtml(item.nome)}</strong>
                        <div class="text-muted small">${item.tipoMensagem === 'falta' ? 'Falta' : 'Falta justificada'}</div>
                        ${item.telefone ? `<div class="text-muted small">${escapeHtml(item.telefone)}</div>` : '<div class="text-danger small">Telefone WhatsApp invalido</div>'}
                    </div>
                    ${item.url
                        ? `<button type="button" class="btn btn-success btn-sm" onclick="enviarWhatsAppChamada(${Number(reuniaoId)}, ${Number(item.id)}, '${escapeAttr(item.tipoMensagem)}', '${escapeAttr(item.url)}')">Enviar WhatsApp</button>`
                        : '<button type="button" class="btn btn-secondary btn-sm" disabled>Sem telefone</button>'}
                </div>
            `).join('')}
        </div>
    `;

    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

function enviarWhatsAppChamada(reuniaoId, usuarioId, tipoMensagem, url) {
    document.querySelector(`[data-whatsapp-pendente="${tipoMensagem}-${usuarioId}"]`)?.remove();
    if (!document.querySelector('#listaEnvioWhatsAppChamada .list-group-item')) {
        bootstrap.Modal.getInstance(document.getElementById('modalEnvioWhatsAppChamada'))?.hide();
        mostrarAlerta('alertaCoordenador', 'Todas as mensagens pendentes foram enviadas.', 'success');
    }

    fetch(`${API_URL}/coordenador/reunioes/${reuniaoId}/mensagens-chamada/${usuarioId}`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ tipo_mensagem: tipoMensagem }),
        keepalive: true
    }).catch(err => console.error('Erro ao registrar envio da mensagem', err));

    abrirWhatsAppComJanela(null, url);
}

function prepararEnvioWhatsAppFaltas(reuniaoId, usuariosComFalta, janelas = []) {
    if (!usuariosComFalta.length) return;

    const reuniao = reunioesCoordenadorCache.find(item => Number(item.id) === Number(reuniaoId)) || {};
    const data = formatarDataReuniaoWhatsApp(reuniao.data_reuniao);
    const local = reuniao.local || 'local informado';
    const descricao = reuniao.descricao || 'os assuntos da reuniao';

    const mensagens = usuariosComFalta.map((usuario, indice) => {
        const telefone = limparTelefoneWhatsApp(usuario.telefone || '');
        const nome = usuario.nome || 'participante';
        const mensagem = `Olá, ${nome}.
Sentimos sua falta na reunião que aconteceu em ${data}, no local ${local}. Hoje tratamos: ${descricao}. Que pena que você não compareceu.

Esperamos te encontrar na próxima reunião.

Att
Seus coordenadores.`;

        return {
            nome,
            telefone,
            url: telefone ? `https://wa.me/55${telefone}?text=${encodeURIComponent(mensagem)}` : '',
            janela: janelas[indice] || null
        };
    });

    const pendentes = mensagens.filter(item => {
        if (!item.url) {
            fecharJanelaWhatsAppPendente(item.janela);
            return true;
        }

        if (!item.janela) return true;

        abrirWhatsAppComJanela(item.janela, item.url);
        return false;
    });

    if (pendentes.length) {
        abrirModalEnvioWhatsAppFaltas(pendentes);
        return;
    }

    mostrarAlerta('alertaCoordenador', 'Chamada salva e mensagens de falta abertas no WhatsApp.', 'success');
}

function formatarDataReuniaoWhatsApp(valor) {
    if (!valor) return 'data informada';
    const partes = String(valor).slice(0, 10).split('-');
    if (partes.length === 3) {
        return `${partes[2]}/${partes[1]}/${partes[0]}`;
    }
    return String(valor);
}

function abrirModalEnvioWhatsAppFaltas(mensagens) {
    let modalEl = document.getElementById('modalEnvioWhatsAppFaltas');

    if (!modalEl) {
        modalEl = document.createElement('div');
        modalEl.className = 'modal fade';
        modalEl.id = 'modalEnvioWhatsAppFaltas';
        modalEl.tabIndex = -1;
        modalEl.innerHTML = `
            <div class="modal-dialog modal-lg">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title">Enviar mensagem de falta</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body" id="conteudoEnvioWhatsAppFaltas"></div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Fechar</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modalEl);
    }

    const conteudo = document.getElementById('conteudoEnvioWhatsAppFaltas');
    if (!conteudo) return;

    conteudo.innerHTML = `
        <p class="mb-3">A chamada foi salva. Envie a mensagem pelo WhatsApp para quem recebeu falta:</p>
        <div class="list-group">
            ${mensagens.map(item => `
                <div class="list-group-item d-flex justify-content-between align-items-center gap-3">
                    <div>
                        <strong>${escapeHtml(item.nome)}</strong>
                        ${item.telefone ? `<div class="text-muted small">${escapeHtml(item.telefone)}</div>` : '<div class="text-danger small">Telefone WhatsApp invalido</div>'}
                    </div>
                    ${item.url
                        ? `<button type="button" class="btn btn-success btn-sm" onclick="abrirWhatsAppComJanela(null, '${escapeAttr(item.url)}')">Enviar WhatsApp</button>`
                        : '<button type="button" class="btn btn-secondary btn-sm" disabled>Sem telefone</button>'}
                </div>
            `).join('')}
        </div>
    `;

    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

function formatarDataReuniao(valor) {
    if (!valor) return '-';
    const partes = String(valor).slice(0, 10).split('-');
    if (partes.length === 3) {
        return `${partes[2]}/${partes[1]}/${partes[0]}`;
    }
    return String(valor);
}

function obterDataHoraReuniao(reuniao) {
    const data = String(reuniao?.data_reuniao || '').slice(0, 10);
    const hora = String(reuniao?.horario_inicio || '00:00').slice(0, 5);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora)) {
        return null;
    }

    const [ano, mes, dia] = data.split('-').map(Number);
    const [horas, minutos] = hora.split(':').map(Number);
    const dataHora = new Date(ano, mes - 1, dia, horas, minutos, 0, 0);
    return Number.isNaN(dataHora.getTime()) ? null : dataHora;
}

function reuniaoComPrazoEncerrado(reuniao) {
    if (reuniao?.prazo_acoes_encerrado) return true;

    const dataHora = obterDataHoraReuniao(reuniao);
    if (!dataHora) return false;

    return Date.now() >= dataHora.getTime() + (24 * 60 * 60 * 1000);
}

function reuniaoComPrazoEncerradoPorId(reuniaoId) {
    const reuniao = reunioesCoordenadorCache.find(item => Number(item.id) === Number(reuniaoId));
    return reuniaoComPrazoEncerrado(reuniao);
}

function formatarHoraReuniao(valor) {
    return String(valor || '').slice(0, 5) || '-';
}

function abrirModalEditar(id, titulo, descricao, data, horarioInicio, local) {
    if (reuniaoComPrazoEncerradoPorId(id)) {
        mostrarAlerta('alertaCoordenador', 'Prazo encerrado: a reunião só pode ser editada até 24 horas após acontecer.', 'warning');
        return;
    }

    document.getElementById('reuniaoIdEditar').value = id;
    document.getElementById('tituloReuniao2').value = titulo;
    document.getElementById('descricaoReuniao2').value = descricao;
    document.getElementById('dataReuniao2').value = String(data || '').slice(0, 10);
    document.getElementById('horarioInicio2').value = horarioInicio;
    document.getElementById('localReuniao2').value = local;
    
    const modal = new bootstrap.Modal(document.getElementById('modalEditarReuniao'));
    modal.show();
}

document.getElementById('formEditarReuniao')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    const id = document.getElementById('reuniaoIdEditar').value;
    const titulo = document.getElementById('tituloReuniao2').value;
    const descricao = document.getElementById('descricaoReuniao2').value;
    const data_reuniao = document.getElementById('dataReuniao2').value;
    const horario_inicio = document.getElementById('horarioInicio2').value;
    const local = document.getElementById('localReuniao2').value;
    
    try {
        const response = await fetch(`${API_URL}/coordenador/reunioes/${id}`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({
                titulo, descricao, data_reuniao, horario_inicio, local
            })
        });
        
        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Reunião atualizada com sucesso!', 'success');
            bootstrap.Modal.getInstance(document.getElementById('modalEditarReuniao')).hide();
            carregarReunioes();
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao atualizar reunião', 'danger');
        console.error(err);
    }
});

function abrirConfirmacaoCancelarReuniao(id) {
    if (reuniaoComPrazoEncerradoPorId(id)) {
        mostrarAlerta('alertaCoordenador', 'Prazo encerrado: esta reuniao nao pode mais ser cancelada.', 'warning');
        return;
    }

    document.getElementById('modalCancelarReuniao')?.remove();
    const modalEl = document.createElement('div');
    modalEl.id = 'modalCancelarReuniao';
    modalEl.className = 'modal fade';
    modalEl.tabIndex = -1;
    modalEl.innerHTML = `<div class="modal-dialog modal-dialog-centered"><div class="modal-content"><div class="modal-header"><h5 class="modal-title">Cancelar reuniao</h5><button type="button" class="btn-close" data-bs-dismiss="modal"></button></div><div class="modal-body">Tem certeza que deseja cancelar esta reuniao?</div><div class="modal-footer"><button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Voltar</button><button type="button" class="btn btn-danger btn-confirmar-cancelamento-reuniao">Cancelar reuniao</button></div></div></div>`;
    document.body.appendChild(modalEl);
    modalEl.querySelector('.btn-confirmar-cancelamento-reuniao').addEventListener('click', () => deletarReuniao(id, modalEl));
    modalEl.addEventListener('hidden.bs.modal', () => modalEl.remove(), { once: true });
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
}

async function deletarReuniao(id, modalEl = null) {
    if (reuniaoComPrazoEncerradoPorId(id)) {
        mostrarAlerta('alertaCoordenador', 'Prazo encerrado: a reunião só pode ser cancelada até 24 horas após acontecer.', 'warning');
        return;
    }

    if (!modalEl && !confirm('Tem certeza que deseja cancelar essa reunião?')) return;

    const botaoConfirmar = modalEl?.querySelector('.btn-confirmar-cancelamento-reuniao');
    if (botaoConfirmar) {
        botaoConfirmar.disabled = true;
        botaoConfirmar.textContent = 'Cancelando...';
    }

    try {
        const response = await fetch(`${API_URL}/coordenador/reunioes/${id}`, {
            method: 'DELETE',
            headers: getHeaders()
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok) {
            mostrarAlerta('alertaCoordenador', 'Reunião cancelada com sucesso!', 'success');
            bootstrap.Modal.getInstance(modalEl)?.hide();
            await carregarReunioes();
            return;
        }

        mostrarAlerta('alertaCoordenador', data.erro || 'Erro ao cancelar reunião', 'danger');
        if (botaoConfirmar) {
            botaoConfirmar.disabled = false;
            botaoConfirmar.textContent = 'Cancelar reuniao';
        }
    } catch (err) {
        mostrarAlerta('alertaCoordenador', 'Erro ao cancelar reunião', 'danger');
        console.error(err);
        if (botaoConfirmar) {
            botaoConfirmar.disabled = false;
            botaoConfirmar.textContent = 'Cancelar reuniao';
        }
    }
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

function ordenarUsuarioCarografoCoordenador(a, b) {
    const nomeA = a.nome_completo || a.nome_cracha || '';
    const nomeB = b.nome_completo || b.nome_cracha || '';
    return nomeA.localeCompare(nomeB, 'pt-BR', { sensitivity: 'base' });
}

function usuarioSemEquipeCoordenador(usuario) {
    return normalizarTextoFiltroCoordenador(usuario?.equipe || '') === 'SEM EQUIPE';
}

function usuarioPertenceParoquiaFiltroCoordenador(usuario, filtro) {
    const paroquia = normalizarTextoFiltroCoordenador(usuario?.paroquia || '');
    const filtroNormalizado = normalizarTextoFiltroCoordenador(filtro);
    const paroquiasPadrao = Array.isArray(window.PAROQUIAS_PADRAO) ? window.PAROQUIAS_PADRAO : ['NOSSA SENHORA DA GUIA', 'SAO PEDRO E SAO PAULO'];
    const paroquiasPadraoNormalizadas = paroquiasPadrao.map(normalizarTextoFiltroCoordenador);

    if (filtroNormalizado === 'OUTRAS') {
        return paroquia && !paroquiasPadraoNormalizadas.includes(paroquia);
    }

    return paroquia === filtroNormalizado;
}

function obterLogoParoquiaCoordenador(paroquia) {
    const paroquiaNormalizada = normalizarTextoFiltroCoordenador(paroquia);

    if (paroquiaNormalizada === normalizarTextoFiltroCoordenador('NOSSA SENHORA DA GUIA')) {
        return {
            src: 'assets/logo-nossa-senhora-guia.png',
            alt: 'Paróquia de Nossa Senhora da Guia'
        };
    }

    if (paroquiaNormalizada === normalizarTextoFiltroCoordenador('SAO PEDRO E SAO PAULO')) {
        return {
            src: 'assets/logo-sao-pedro-sao-paulo.png',
            alt: 'Paróquia São Pedro e São Paulo'
        };
    }

    return null;
}

function normalizarTextoFiltroCoordenador(valor) {
    return String(valor || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .trim();
}

function normalizarTelefoneFiltroCoordenador(valor) {
    return String(valor || '').replace(/\D/g, '');
}
