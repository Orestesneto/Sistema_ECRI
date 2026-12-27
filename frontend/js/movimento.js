const API_MOVIMENTOS = `${window.location.origin}/api/movimentos`;
const CHAVE_TOKEN = 'tokenMovimento';
const CHAVE_PAGINA_INICIAL = 'paginaInicialMovimento';
const STATUS = { '': 'Sem convite', pendente: 'Pendente', confirmado: 'Confirmado', contato_errado: 'Contato errado', negou: 'Negou', desistiu: 'Desistiu' };
const CORES_STATUS = { '': 'secondary', pendente: 'warning', confirmado: 'success', contato_errado: 'dark', negou: 'danger', desistiu: 'secondary' };
const $ = id => document.getElementById(id);

let pessoas = [];
let configuracoes = {};
let atual = null;
let movimentoAtual = '';
let perfilAtual = '';

const LOGOS_PAROQUIA = {
    'nossa senhora da guia': ['assets/logo-nossa-senhora-guia.png', 'Paróquia de Nossa Senhora da Guia'],
    'sao pedro e sao paulo': ['assets/logo-sao-pedro-sao-paulo.png', 'Paróquia São Pedro e São Paulo']
};

const PERFIS = {
    equipe_dirigente: { nome: 'Equipe Dirigente', titulo: 'Dashboard da Equipe Dirigente', aba: 'abaRelatorio' },
    coordenador: { nome: 'Coordenador', titulo: 'Dashboard do Coordenador', aba: 'abaPessoas' },
    equipista: { nome: 'Equipista', titulo: 'Dashboard do Equipista', aba: 'abaPerfil' }
};
const OPCOES_ENCONTRO = {
    configPastas: 'reuniao_entrega_pastas', configRevelacao: 'reuniao_revelacao_equipes', configPararBlusas: 'parar_pedidos_blusa',
    configPararCadastros: 'parar_novos_cadastros', configPararPagamentos: 'parar_pagamentos_mercado_pago'
};
const VALORES_ENCONTRO = { configBlusa: 'valor_blusa', configTaxaJovem: 'valor_taxa_jovem', configTaxaCasal: 'valor_taxa_casal' };
// De quais movimentos vêm as pessoas que cada um enxerga.
const JOVENS_POR_MOVIMENTO = { EC: 'EC', EJC: 'EJC', EAC: 'EC / EJC / EAC' };
const PAGINAS_ECRI = { equipe_dirigente: 'dirigentes.html', coordenador: 'coordenador.html', equipista: 'equipista.html' };

async function chamar(caminho, metodo = 'GET', dados) {
    const token = sessionStorage.getItem(CHAVE_TOKEN);
    const response = await fetch(`${API_MOVIMENTOS}${caminho}`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
        body: dados && JSON.stringify(dados)
    });
    const corpo = await response.json().catch(() => ({}));
    if (response.status === 401 && token) encerrarSessao();
    if (!response.ok) throw new Error(corpo.erro || 'Não foi possível concluir. Tente de novo');
    return corpo;
}

// O aviso aparece na tela que estiver aberta: login ou área. O de sucesso some sozinho; o de erro fica.
let sumirAviso;
function avisar(texto, tipo = 'success') {
    const destino = $('area').hidden ? $('avisoAcesso') : $('aviso');
    [$('aviso'), $('avisoAcesso')].forEach(aviso => { aviso.hidden = true; });
    destino.className = `alert alert-${tipo}`;
    destino.textContent = texto;
    destino.hidden = !texto;
    clearTimeout(sumirAviso);
    if (tipo === 'success') sumirAviso = setTimeout(() => { destino.hidden = true; }, 5000);
}

const caminhoLogo = movimento => (movimento === 'ECRI' ? 'assets/logo-ecri.png' : `assets/logo-${movimento.toLowerCase()}.webp`);

function mostrarLogoLogin() {
    $('logoLogin').src = caminhoLogo($('movimento').value);
    $('logoLogin').alt = $('movimento').value;
}

function alternarArea(aberta) {
    $('area').hidden = !aberta;
    $('barra').hidden = !aberta;
    $('acesso').hidden = aberta;
}

function encerrarSessao() {
    sessionStorage.removeItem(CHAVE_TOKEN);
    pessoas = [];
    $('pessoas').replaceChildren();
    document.querySelectorAll('dialog[open]').forEach(janela => janela.close());
    limparReunioes();
    limparAbasDirigente();
    alternarArea(false);
}

function aoEnviar(id, acao, falhar = err => avisar(err.message, 'danger')) {
    $(id).addEventListener('submit', async evento => {
        evento.preventDefault();
        const botao = evento.target.querySelector('[type="submit"]');
        const texto = botao.textContent;
        botao.disabled = true;
        botao.textContent = 'Aguarde...';
        try {
            await acao(evento.target);
        } catch (err) {
            falhar(err);
        } finally {
            botao.textContent = texto;
            botao.disabled = false;
        }
    });
}

function mostrarConfiguracoes(dados) {
    configuracoes = dados;
    $('nomeEncontro').textContent = `${dados.nome_encontro} - ${PERFIS[perfilAtual].nome}`;
    if (perfilAtual !== 'equipe_dirigente') return;
    $('configNome').value = dados.nome_encontro;
    Object.entries(OPCOES_ENCONTRO).forEach(([id, chave]) => { $(id).checked = dados[chave]; });
    Object.entries(VALORES_ENCONTRO).forEach(([id, chave]) => { $(id).value = dados[chave]; });
    $('campoTaxaJovem').hidden = !JOVENS_POR_MOVIMENTO[movimentoAtual];
    $('rotuloConfigTaxaJovem').textContent = `Taxa jovem (${JOVENS_POR_MOVIMENTO[movimentoAtual]})`;
    $('rotuloConfigTaxaCasal').textContent = `Taxa casal (${movimentoAtual === 'EAC' ? 'ECC / Jovens Casados' : 'ECC'})`;
    $('configEquipes').value = dados.equipes.join('\n');
    const filtro = $('filtroEquipe').value;
    $('filtroEquipe').replaceChildren(new Option('Todas', ''), ...dados.equipes.map(item => new Option(item, item)));
    $('filtroEquipe').value = dados.equipes.includes(filtro) ? filtro : '';
    $('novaEquipe').replaceChildren(new Option('Sem equipe', ''), ...dados.equipes.map(item => new Option(item, item)));
}

async function abrirArea() {
    const sessao = await chamar('/sessao');
    $('nomeDirigente').textContent = `${sessao.movimento} · ${sessao.nome}`;
    movimentoAtual = sessao.movimento;
    perfilAtual = sessao.perfil;
    const perfil = PERFIS[perfilAtual];
    $('tituloPainel').textContent = perfil.titulo;
    // Só organiza a tela: quem barra o acesso é o servidor.
    document.querySelectorAll('[data-perfis]').forEach(item => {
        item.hidden = !item.dataset.perfis.split(' ').includes(perfilAtual);
    });
    // Como no ECRI: antes da entrega das pastas o coordenador só tem o Meu Perfil.
    const liberado = sessao.pastas_entregues;
    $('abaReunioes').parentElement.hidden = !liberado;
    if (!liberado) $('abaPessoas').parentElement.hidden = true;
    $('logoTopo').src = caminhoLogo(movimentoAtual);
    $('camposEac').hidden = movimentoAtual !== 'EAC';
    $('movimento').value = movimentoAtual;
    mostrarLogoLogin();
    mostrarConfiguracoes(sessao.configuracoes);
    $('ajudaCadastro').textContent = `Para quem fez o ${sessao.movimento}. O cadastro também fica visível aos movimentos com acesso ao ${sessao.movimento}.`;
    $('rotuloNovoNome').textContent = sessao.movimento === 'ECC' ? 'Nome do casal (marido e esposa)' : 'Nome completo';
    [pessoas] = await Promise.all([perfilAtual === 'equipista' || !liberado ? [] : chamar('/pessoas'), liberado ? carregarReunioes() : limparReunioes(), carregarMeuPerfil(), carregarEventos()]);
    const origens = [...new Set(pessoas.map(pessoa => pessoa.movimento_origem))].sort();
    $('filtroOrigem').replaceChildren(new Option('Todos', ''), ...origens.map(item => new Option(item, item)));
    alternarArea(true);
    const abas = [...document.querySelectorAll('.nav-item:not([hidden]) > [id^="aba"]')];
    $('paginaInicial').replaceChildren(...abas.map(aba => new Option(aba.textContent, aba.id)));
    const escolhida = perfilAtual === 'equipe_dirigente' && localStorage.getItem(CHAVE_PAGINA_INICIAL);
    $('paginaInicial').value = abas.some(aba => aba.id === escolhida) ? escolhida : (liberado ? perfil.aba : 'abaPerfil');
    document.getElementById($('paginaInicial').value).click();
    mostrarPessoas();
}

const ehCoordenador = pessoa => pessoa.perfil === 'coordenador' || Boolean(pessoa.coordena);
const simplificar = texto => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function filtrarPessoas(texto) {
    const busca = simplificar(texto.trim());
    const numeros = busca.replace(/\D/g, '');
    return pessoas.filter(pessoa => !busca || simplificar(pessoa.nome_completo).includes(busca)
        || (numeros && String(pessoa.telefone).replace(/\D/g, '').includes(numeros)));
}

// Chamar sempre que uma pessoa mudar: atualiza o carógrafo e os totais das outras abas.
function mostrarPessoas() {
    listar();
    mostrarAbasDirigente();
}

function paroquiaCombina(paroquia) {
    const escolhida = $('filtroParoquia').value;
    if (escolhida === 'OUTRAS') return !LOGOS_PAROQUIA[simplificar(paroquia)];
    return !escolhida || simplificar(paroquia) === simplificar(escolhida);
}

function musicaCombina({ canta, toca_instrumento: toca }) {
    const [cantaSim, tocaSim] = [canta === 'sim', toca === 'sim'];
    return ({ canta: cantaSim, toca: tocaSim, canta_toca: cantaSim && tocaSim, canta_ou_toca: cantaSim || tocaSim })[$('filtroMusical').value] ?? true;
}

function limparFiltros() {
    ['busca', 'filtroParoquia', 'filtroEquipe', 'filtroOrigem', 'filtroMusical'].forEach(id => { $(id).value = ''; });
    $('filtroStatus').value = 'todos';
    listar();
}

function listar() {
    const status = $('filtroStatus').value;
    const origem = $('filtroOrigem').value;
    const equipe = $('filtroEquipe').value;
    const encontradas = filtrarPessoas($('busca').value).filter(pessoa => (status === 'todos' || pessoa.status === status)
        && (!origem || pessoa.movimento_origem === origem) && (!equipe || pessoa.equipe === equipe)
        && paroquiaCombina(pessoa.paroquia) && musicaCombina(pessoa));

    $('total').textContent = encontradas.length === 1 ? '1 pessoa' : `${encontradas.length} pessoas`;
    $('pessoas').replaceChildren(...encontradas.map(criarCartao));
}

function criarElemento(tag, classe, texto = '') {
    const elemento = document.createElement(tag);
    elemento.className = classe;
    elemento.textContent = texto;
    return elemento;
}

// Sem foto, ou se ela não carregar, mostra a inicial do nome.
function criarFoto({ foto, nome_completo: nome }) {
    const inicial = criarElemento('div', 'carografo-foto carografo-foto-placeholder', nome.charAt(0));
    inicial.title = foto ? 'A foto não carregou' : 'Sem foto no cadastro';
    if (!foto) return inicial;
    const imagem = criarElemento('img', 'carografo-foto');
    imagem.loading = 'lazy';
    imagem.alt = `Foto de ${nome}`;
    // Como no ECRI: uma falha passageira ganha outra tentativa antes de mostrar a inicial.
    imagem.addEventListener('error', () => {
        imagem.addEventListener('error', () => imagem.replaceWith(inicial), { once: true });
        setTimeout(() => { imagem.src = `${foto}&retry=1`; }, 350);
    }, { once: true });
    imagem.src = foto;
    return imagem;
}

function criarIcone(classe, titulo) {
    const icone = criarElemento('span', 'carografo-icone');
    icone.title = titulo;
    icone.append(criarElemento('i', `fa-solid ${classe}`));
    return icone;
}

// Mesmo cartão do carógrafo do ECRI.
function criarCartao(pessoa) {
    const cartao = criarElemento('div', 'carografo-item');
    const toca = pessoa.toca_instrumento === 'sim';
    const canta = pessoa.canta === 'sim';
    const classes = {
        musical: toca || canta, coordenador: ehCoordenador(pessoa), 'lista-espera': pessoa.lista_espera,
        removido: !pessoa.equipe && ['negou', 'desistiu'].includes(pessoa.status), impedido: pessoa.impedida
    };
    Object.entries(classes).forEach(([nome, vale]) => cartao.classList.toggle(`carografo-item-${nome}`, vale));
    cartao.setAttribute('role', 'button');
    cartao.tabIndex = 0;
    cartao.title = 'Clique para abrir o resumo';
    cartao.addEventListener('click', () => abrirResumo(pessoa));
    cartao.addEventListener('keydown', evento => {
        if (evento.key !== 'Enter' && evento.key !== ' ') return;
        evento.preventDefault();
        abrirResumo(pessoa);
    });

    const coluna = criarElemento('div', 'carografo-foto-coluna');
    coluna.append(criarFoto(pessoa));
    const logo = pessoa.tipo === 'usuario' && LOGOS_PAROQUIA[simplificar(pessoa.paroquia)];
    if (logo) {
        const imagem = criarElemento('img', 'carografo-paroquia-logo');
        [imagem.src, imagem.alt] = logo;
        coluna.append(imagem);
    }

    const topo = criarElemento('div', 'carografo-topo');
    const icones = criarElemento('div', 'carografo-icones');
    if (toca) icones.append(criarIcone('fa-guitar', 'Toca instrumento'));
    if (canta) icones.append(criarIcone('fa-microphone', 'Canta'));
    topo.append(criarElemento('strong', '', pessoa.nome_completo), icones);
    const status = criarElemento('div', 'carografo-status');
    status.append(criarElemento('span', `badge bg-${CORES_STATUS[pessoa.status]}`, STATUS[pessoa.status]));
    const info = criarElemento('div', 'carografo-info');
    info.append(
        topo,
        criarElemento('div', 'carografo-linha', `${pessoa.movimento_origem || '-'} - ${pessoa.ano_encontro || '-'}`),
        criarElemento('div', 'carografo-linha', pessoa.telefone || '-'),
        criarElemento('div', 'carografo-equipe', `Equipe: ${pessoa.equipe || 'SEM EQUIPE'}`)
    );
    if (pessoa.impedida && pessoa.impedimento) {
        info.append(criarElemento('div', 'carografo-motivo-impedimento', `Motivo: ${textoMotivos(pessoa.impedimento)}`));
    }
    info.append(status);
    cartao.append(coluna, info);
    return cartao;
}

const caminhoAtual = () => `/pessoas/${atual.tipo}/${atual.id}`;

async function salvarPessoa(caminho, dados, mensagem) {
    Object.assign(atual, await chamar(`${caminhoAtual()}/${caminho}`, 'PUT', dados));
    [$('editor'), $('edicao')].forEach(janela => janela.close());
    mostrarPessoas();
    avisar(mensagem);
}

// Quem já entrou no ECRI neste aparelho vai direto ao painel, sem digitar de novo.
function painelEcriAberto() {
    try {
        const usuario = JSON.parse(localStorage.getItem('usuario') || 'null');
        return localStorage.getItem('token') ? PAGINAS_ECRI[usuario?.perfil] : undefined;
    } catch {
        return undefined;
    }
}

async function mostrarConviteCadastro() {
    const response = await fetch(`${window.location.origin}/api/auth/configuracoes-publicas`);
    const { parar_novos_cadastros: encerrado } = response.ok ? await response.json() : {};
    $('conviteCadastro').hidden = Boolean(encerrado);
}

// O ECRI continua no painel original, com a mesma sessão do login dele.
async function entrarNoEcri() {
    const response = await fetch(`${window.location.origin}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpf: $('cpf').value.replace(/\D/g, ''), data_nascimento: $('dataNascimento').value.replace(/\D/g, '') })
    });
    const dados = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(dados.erro || 'Não foi possível entrar. Tente de novo');
    localStorage.setItem('token', dados.token);
    localStorage.setItem('usuario', JSON.stringify(dados.usuario));
    localStorage.setItem('loginEm', String(Date.now()));
    if (dados.usuario.perfil === 'equipe_dirigente') localStorage.setItem('dirigentesAbaAtual', 'eventos');
    window.location.href = PAGINAS_ECRI[dados.usuario.perfil] || 'index.html';
}

aoEnviar('formEntrar', async formulario => {
    if ($('movimento').value === 'ECRI') return entrarNoEcri();
    const { token } = await chamar('/login', 'POST', {
        movimento: $('movimento').value, cpf: $('cpf').value, data_nascimento: $('dataNascimento').value
    });
    sessionStorage.setItem(CHAVE_TOKEN, token);
    formulario.reset();
    avisar('');
    await abrirArea();
});

aoEnviar('formConfiguracoes', async () => {
    mostrarConfiguracoes(await chamar('/configuracoes', 'PUT', {
        nome_encontro: $('configNome').value,
        ...Object.fromEntries(Object.entries(OPCOES_ENCONTRO).map(([id, chave]) => [chave, $(id).checked])),
        ...Object.fromEntries(Object.entries(VALORES_ENCONTRO).map(([id, chave]) => [chave, $(id).value])),
        equipes: $('configEquipes').value.split('\n')
    }));
    mostrarPessoas();
    avisar('Configurações salvas');
});

aoEnviar('formCadastro', async formulario => {
    const pessoa = await chamar('/pessoas', 'POST', {
        nome_completo: $('novoNome').value, telefone: $('novoTelefone').value,
        paroquia: $('novaParoquia').value, ano_encontro: $('novoAno').value,
        ...(movimentoAtual === 'EAC' && {
            menor: $('novoMenor').checked,
            responsavel: {
                nome: $('novoResponsavel').value,
                telefone: $('novoTelefoneResponsavel').value,
                autorizado: $('novaAutorizacao').checked
            }
        })
    });
    pessoas.push(pessoa);
    pessoas.sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, 'pt-BR'));
    const equipe = $('novaEquipe').value;
    const espera = $('novaEspera').checked;
    formulario.reset();
    $('camposResponsavel').hidden = false;
    $('buscaUsuarios').value = pessoa.nome_completo;
    const caminho = `/pessoas/${pessoa.tipo}/${pessoa.id}`;
    try {
        if (equipe) Object.assign(pessoa, await chamar(`${caminho}/participacao`, 'PUT', { status: 'pendente', equipe, perfil: 'equipista' }));
        if (espera) Object.assign(pessoa, await chamar(`${caminho}/lista-espera`, 'PUT', { lista_espera: true }));
    } catch (err) {
        throw new Error(`${pessoa.nome_completo} foi cadastrado(a), mas faltou concluir a escala: ${err.message}`);
    } finally {
        mostrarPessoas();
    }
    avisar(`${pessoa.nome_completo} cadastrado(a)`);
});

aoEnviar('formParticipacao', () => salvarPessoa('participacao', {
    status: $('editorStatus').value,
    ...(perfilAtual === 'equipe_dirigente' && { equipe: $('editorEquipe').value, ...dadosPerfil($('editorPerfil').value === 'coordenador') })
}, 'Participação salva'), mostrarErroEditor);

aoEnviar('formContato', () => salvarPessoa('contato', {
    telefone: $('editorTelefone').value, paroquia: $('editorParoquia').value
}, 'Contato salvo'), mostrarErroEdicao);

aoEnviar('formPaginaInicial', async () => {
    localStorage.setItem(CHAVE_PAGINA_INICIAL, $('paginaInicial').value);
    avisar('Configurações salvas');
});

aoEnviar('formResponsavel', async () => {
    await chamar(`${caminhoAtual()}/responsavel`, 'PUT', {
        nome: $('editorResponsavel').value,
        telefone: $('editorTelefoneResponsavel').value,
        autorizado: $('editorAutorizacao').checked
    });
    $('edicao').close();
    avisar('Responsável salvo');
}, mostrarErroEdicao);

$('novoMenor').addEventListener('change', () => { $('camposResponsavel').hidden = !$('novoMenor').checked; });
configurarPerfil();
configurarReunioes();
configurarAbasDirigente();

configurarResumo();
// Como no ECRI, clicar fora da janela fecha.
document.querySelectorAll('dialog').forEach(janela => janela.addEventListener('mousedown', evento => {
    if (evento.target === janela) janela.close();
}));
document.getElementById('sair').addEventListener('click', () => { encerrarSessao(); avisar(''); });
$('movimento').addEventListener('change', mostrarLogoLogin);
mostrarLogoLogin();
$('busca').addEventListener('input', listar);
$('filtroStatus').addEventListener('change', listar);
$('filtroOrigem').addEventListener('change', listar);
$('filtroEquipe').addEventListener('change', listar);
$('filtroParoquia').addEventListener('change', listar);
$('filtroMusical').addEventListener('change', listar);
document.getElementById('limparFiltros').addEventListener('click', limparFiltros);
$('filtroStatus').replaceChildren(new Option('Todos', 'todos'), ...Object.entries(STATUS).map(([valor, nome]) => new Option(nome, valor)));
$('editorStatus').replaceChildren(...Object.entries(STATUS).filter(([valor]) => valor).map(([valor, nome]) => new Option(nome, valor)));

if (sessionStorage.getItem(CHAVE_TOKEN)) {
    abrirArea().catch(err => { encerrarSessao(); avisar(err.message, 'danger'); });
} else if (painelEcriAberto()) {
    window.location.replace(painelEcriAberto());
} else {
    $('acesso').hidden = false;
}
mostrarConviteCadastro().catch(() => { $('conviteCadastro').hidden = false; });
