const API_MOVIMENTOS = `${window.location.origin}/api/movimentos`;
const CHAVE_TOKEN = 'tokenMovimento';
const STATUS = { '': 'Sem convite', pendente: 'Pendente', confirmado: 'Confirmado', negou: 'Negou', desistiu: 'Desistiu' };
const CORES_STATUS = { '': 'secondary', pendente: 'warning', confirmado: 'success', negou: 'danger', desistiu: 'danger' };
const $ = id => document.getElementById(id);

let pessoas = [];
let configuracoes = {};
let atual = null;
let movimentoAtual = '';
let perfilAtual = '';

const PERFIS = {
    equipe_dirigente: { nome: 'Equipe Dirigente', titulo: 'Dashboard da Equipe Dirigente', aba: 'abaRelatorio' },
    coordenador: { nome: 'Coordenador', titulo: 'Dashboard do Coordenador', aba: 'abaPessoas' },
    equipista: { nome: 'Equipista', titulo: 'Dashboard do Equipista', aba: 'abaPerfil' }
};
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

// O aviso aparece na tela que estiver aberta: login ou área.
function avisar(texto, tipo = 'success') {
    const destino = $('area').hidden ? $('avisoAcesso') : $('aviso');
    [$('aviso'), $('avisoAcesso')].forEach(aviso => { aviso.hidden = true; });
    destino.className = `alert alert-${tipo}`;
    destino.textContent = texto;
    destino.hidden = !texto;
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
        botao.disabled = true;
        try {
            await acao(evento.target);
        } catch (err) {
            falhar(err);
        } finally {
            botao.disabled = false;
        }
    });
}

function mostrarConfiguracoes(dados) {
    configuracoes = dados;
    $('nomeEncontro').textContent = `${dados.nome_encontro} - ${PERFIS[perfilAtual].nome}`;
    if (perfilAtual !== 'equipe_dirigente') return;
    $('configNome').value = dados.nome_encontro;
    $('configTaxa').value = dados.valor_taxa.toFixed(2).replace('.', ',');
    $('configBlusa').value = dados.valor_blusa.toFixed(2).replace('.', ',');
    $('configEquipes').value = dados.equipes.join('\n');
    const filtro = $('filtroEquipe').value;
    $('filtroEquipe').replaceChildren(new Option('Todas', ''), ...dados.equipes.map(item => new Option(item, item)));
    $('filtroEquipe').value = dados.equipes.includes(filtro) ? filtro : '';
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
    $('logoTopo').src = caminhoLogo(movimentoAtual);
    $('camposEac').hidden = movimentoAtual !== 'EAC';
    $('movimento').value = movimentoAtual;
    mostrarLogoLogin();
    mostrarConfiguracoes(sessao.configuracoes);
    $('ajudaCadastro').textContent = `Para quem fez o ${sessao.movimento}. O cadastro também fica visível aos movimentos com acesso ao ${sessao.movimento}.`;
    $('rotuloNovoNome').textContent = sessao.movimento === 'ECC' ? 'Nome do casal (marido e esposa)' : 'Nome completo';
    [pessoas] = await Promise.all([perfilAtual === 'equipista' ? [] : chamar('/pessoas'), carregarReunioes(), carregarMeuPerfil(), carregarEventos()]);
    const origens = [...new Set(pessoas.map(pessoa => pessoa.movimento_origem))].sort();
    $('filtroOrigem').replaceChildren(new Option('Todos', ''), ...origens.map(item => new Option(item, item)));
    alternarArea(true);
    document.getElementById(perfil.aba).click();
    mostrarPessoas();
}

async function carregarMeuPerfil() {
    const dados = await chamar('/meu-perfil');
    $('resumoPerfil').textContent = [
        dados.nome_completo, `Origem: ${dados.movimento_origem}`,
        `Situação: ${STATUS[dados.status || '']}`, `Equipe: ${dados.equipe || 'SEM EQUIPE'}`
    ].join(' · ');
    $('perfilFoto').replaceChildren(criarFoto(dados));
    $('perfilTelefone').value = dados.telefone;
    $('perfilParoquia').value = dados.paroquia || '';
}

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

function listar() {
    const status = $('filtroStatus').value;
    const origem = $('filtroOrigem').value;
    const equipe = $('filtroEquipe').value;
    const encontradas = filtrarPessoas($('busca').value).filter(pessoa => (status === 'todos' || pessoa.status === status)
        && (!origem || pessoa.movimento_origem === origem) && (!equipe || pessoa.equipe === equipe));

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
    if (!foto) return inicial;
    const imagem = criarElemento('img', 'carografo-foto');
    imagem.loading = 'lazy';
    imagem.alt = `Foto de ${nome}`;
    imagem.addEventListener('error', () => imagem.replaceWith(inicial), { once: true });
    imagem.src = foto;
    return imagem;
}

// Mesmo cartão do carógrafo do ECRI.
function criarCartao(pessoa) {
    const cartao = criarElemento('div', 'carografo-item');
    if (['negou', 'desistiu'].includes(pessoa.status)) cartao.classList.add('carografo-item-removido');
    cartao.setAttribute('role', 'button');
    cartao.tabIndex = 0;
    cartao.addEventListener('click', () => editar(pessoa));
    cartao.addEventListener('keydown', evento => {
        if (evento.key !== 'Enter' && evento.key !== ' ') return;
        evento.preventDefault();
        editar(pessoa);
    });

    const info = criarElemento('div', 'carografo-info');
    if (pessoa.perfil === 'coordenador') cartao.classList.add('carografo-item-coordenador');
    const status = criarElemento('div', 'carografo-status');
    status.append(criarElemento('span', `badge bg-${CORES_STATUS[pessoa.status]}`, STATUS[pessoa.status]));
    info.append(
        criarElemento('strong', '', pessoa.nome_completo),
        criarElemento('div', 'carografo-linha', [pessoa.movimento_origem, pessoa.ano_encontro].filter(Boolean).join(' - ')),
        criarElemento('div', 'carografo-linha', pessoa.telefone),
        criarElemento('div', 'carografo-equipe', `Equipe: ${pessoa.equipe || 'SEM EQUIPE'}`),
        status
    );
    cartao.append(criarFoto(pessoa), info);
    return cartao;
}

function editar(pessoa) {
    atual = pessoa;
    $('editorNome').textContent = pessoa.nome_completo;
    $('editorFoto').replaceChildren(criarFoto(pessoa));
    $('editorStatus').value = pessoa.status || 'pendente';
    const dirigente = pessoa.perfil === 'equipe_dirigente';
    $('editorPerfil').replaceChildren(...(dirigente ? ['equipe_dirigente'] : ['equipista', 'coordenador'])
        .map(item => new Option(PERFIS[item].nome, item)));
    $('editorPerfil').value = pessoa.perfil || 'equipista';
    $('editorPerfil').disabled = dirigente;
    $('editorEquipe').replaceChildren(new Option('Sem equipe', ''), ...(configuracoes.equipes || []).map(item => new Option(item, item)));
    $('editorEquipe').value = pessoa.equipe;
    $('editorTelefone').value = pessoa.telefone;
    $('editorParoquia').value = pessoa.paroquia || '';
    $('verRestricoes').hidden = pessoa.status !== 'confirmado';
    $('restricoes').replaceChildren();
    $('editorErro').textContent = '';
    $('formResponsavel').hidden = true;
    if (perfilAtual === 'equipe_dirigente' && movimentoAtual === 'EAC' && pessoa.movimento_origem === 'EAC') mostrarResponsavel(pessoa);
    if (!$('editor').open) $('editor').showModal();
}

async function mostrarResponsavel(pessoa) {
    try {
        const dados = await chamar(`/pessoas/${pessoa.tipo}/${pessoa.id}/responsavel`);
        if (atual !== pessoa) return;
        $('editorResponsavel').value = dados.nome;
        $('editorTelefoneResponsavel').value = dados.telefone;
        $('editorAutorizacao').checked = Boolean(dados.autorizado_em);
        $('formResponsavel').hidden = false;
    } catch (err) {
        mostrarErroEditor(err);
    }
}

const mostrarErroEditor = err => { $('editorErro').textContent = err.message; };
const caminhoAtual = () => `/pessoas/${atual.tipo}/${atual.id}`;

async function salvarPessoa(caminho, dados, mensagem) {
    Object.assign(atual, await chamar(`${caminhoAtual()}/${caminho}`, 'PUT', dados));
    $('editor').close();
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
        valor_taxa: $('configTaxa').value,
        valor_blusa: $('configBlusa').value,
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
    formulario.reset();
    $('camposResponsavel').hidden = false;
    $('buscaUsuarios').value = pessoa.nome_completo;
    mostrarPessoas();
    avisar(`${pessoa.nome_completo} cadastrado(a)`);
});

aoEnviar('formParticipacao', () => salvarPessoa('participacao', {
    status: $('editorStatus').value,
    ...(perfilAtual === 'equipe_dirigente' && { equipe: $('editorEquipe').value, perfil: $('editorPerfil').value })
}, 'Participação salva'), mostrarErroEditor);

aoEnviar('formContato', () => salvarPessoa('contato', {
    telefone: $('editorTelefone').value, paroquia: $('editorParoquia').value
}, 'Contato salvo'), mostrarErroEditor);

aoEnviar('formPerfil', async () => {
    await chamar('/meu-perfil', 'PUT', { telefone: $('perfilTelefone').value, paroquia: $('perfilParoquia').value });
    await carregarMeuPerfil();
    avisar('Dados salvos');
});

aoEnviar('formResponsavel', async () => {
    await chamar(`${caminhoAtual()}/responsavel`, 'PUT', {
        nome: $('editorResponsavel').value,
        telefone: $('editorTelefoneResponsavel').value,
        autorizado: $('editorAutorizacao').checked
    });
    $('editor').close();
    avisar('Responsável salvo');
}, mostrarErroEditor);

$('novoMenor').addEventListener('change', () => { $('camposResponsavel').hidden = !$('novoMenor').checked; });
configurarReunioes();
configurarAbasDirigente();

document.getElementById('verRestricoes').addEventListener('click', async () => {
    try {
        const dados = await chamar(`${caminhoAtual()}/restricoes`);
        const linhas = [['Médica', dados.restricao_medica], ['Alimentar', dados.restricao_alimentar], ['Medicação', dados.restricao_medicacao]];
        $('restricoes').replaceChildren(...linhas.map(([rotulo, valor]) => {
            const linha = document.createElement('div');
            linha.textContent = `${rotulo}: ${valor || 'não informada'}`;
            return linha;
        }));
    } catch (err) {
        mostrarErroEditor(err);
    }
});

document.getElementById('fecharEditor').addEventListener('click', () => $('editor').close());
document.getElementById('sair').addEventListener('click', () => { encerrarSessao(); avisar(''); });
$('movimento').addEventListener('change', mostrarLogoLogin);
mostrarLogoLogin();
$('busca').addEventListener('input', listar);
$('filtroStatus').addEventListener('change', listar);
$('filtroOrigem').addEventListener('change', listar);
$('filtroEquipe').addEventListener('change', listar);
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
