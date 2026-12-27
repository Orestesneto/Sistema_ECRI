const API_MOVIMENTOS = `${window.location.origin}/api/movimentos`;
const CHAVE_TOKEN = 'tokenMovimento';
const STATUS = { '': 'Sem convite', pendente: 'Pendente', confirmado: 'Confirmado', negou: 'Negou', desistiu: 'Desistiu' };
const $ = id => document.getElementById(id);

let pessoas = [];
let configuracoes = {};
let atual = null;
let movimentoAtual = '';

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

function avisar(texto, tipo = 'success') {
    $('aviso').className = `alert alert-${tipo}`;
    $('aviso').textContent = texto;
    $('aviso').hidden = !texto;
}

function encerrarSessao() {
    sessionStorage.removeItem(CHAVE_TOKEN);
    pessoas = [];
    $('pessoas').replaceChildren();
    document.querySelectorAll('dialog[open]').forEach(janela => janela.close());
    limparReunioes();
    $('area').hidden = true;
    $('acesso').hidden = false;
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
    $('nomeEncontro').textContent = dados.nome_encontro;
    $('configNome').value = dados.nome_encontro;
    $('configTaxa').value = dados.valor_taxa.toFixed(2).replace('.', ',');
    $('configBlusa').value = dados.valor_blusa.toFixed(2).replace('.', ',');
    $('configEquipes').value = dados.equipes.join('\n');
}

async function abrirArea() {
    const sessao = await chamar('/sessao');
    $('nomeDirigente').textContent = `${sessao.movimento} · ${sessao.nome}`;
    movimentoAtual = sessao.movimento;
    $('camposEac').hidden = movimentoAtual !== 'EAC';
    mostrarConfiguracoes(sessao.configuracoes);
    $('ajudaCadastro').textContent = `Para quem fez o ${sessao.movimento}. O cadastro também fica visível aos movimentos com acesso ao ${sessao.movimento}.`;
    $('rotuloNovoNome').textContent = sessao.movimento === 'ECC' ? 'Nome do casal (marido e esposa)' : 'Nome completo';
    [pessoas] = await Promise.all([chamar('/pessoas'), carregarReunioes()]);
    $('acesso').hidden = true;
    $('area').hidden = false;
    listar();
}

const simplificar = texto => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function listar() {
    const busca = simplificar($('busca').value.trim());
    const numeros = busca.replace(/\D/g, '');
    const status = $('filtroStatus').value;
    const encontradas = pessoas.filter(pessoa => (status === 'todos' || pessoa.status === status)
        && (!busca || simplificar(pessoa.nome_completo).includes(busca)
            || (numeros && String(pessoa.telefone).replace(/\D/g, '').includes(numeros))));

    $('total').textContent = encontradas.length === 1 ? '1 pessoa' : `${encontradas.length} pessoas`;
    $('pessoas').replaceChildren(...encontradas.map(pessoa => {
        const item = document.createElement('li');
        item.className = 'list-group-item d-flex justify-content-between align-items-center gap-3';
        const texto = document.createElement('div');
        const nome = document.createElement('strong');
        nome.textContent = pessoa.nome_completo;
        const detalhe = document.createElement('div');
        detalhe.className = 'text-muted small';
        detalhe.textContent = [pessoa.movimento_origem, pessoa.telefone, STATUS[pessoa.status], pessoa.equipe]
            .filter(Boolean).join(' · ');
        texto.append(nome, detalhe);
        const abrir = document.createElement('button');
        abrir.type = 'button';
        abrir.className = 'btn btn-sm btn-outline-primary';
        abrir.textContent = 'Abrir';
        abrir.setAttribute('aria-label', `Abrir ${pessoa.nome_completo}`);
        abrir.addEventListener('click', () => editar(pessoa));
        item.append(texto, abrir);
        return item;
    }));
}

function editar(pessoa) {
    atual = pessoa;
    $('editorNome').textContent = pessoa.nome_completo;
    $('editorStatus').value = pessoa.status || 'pendente';
    $('editorEquipe').replaceChildren(new Option('Sem equipe', ''), ...configuracoes.equipes.map(item => new Option(item, item)));
    $('editorEquipe').value = pessoa.equipe;
    $('editorTelefone').value = pessoa.telefone;
    $('editorParoquia').value = pessoa.paroquia || '';
    $('verRestricoes').hidden = pessoa.status !== 'confirmado';
    $('restricoes').replaceChildren();
    $('editorErro').textContent = '';
    $('formResponsavel').hidden = true;
    if (movimentoAtual === 'EAC' && pessoa.movimento_origem === 'EAC') mostrarResponsavel(pessoa);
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
    listar();
    avisar(mensagem);
}

aoEnviar('formEntrar', async formulario => {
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
    $('painelCadastro').open = false;
    listar();
    avisar(`${pessoa.nome_completo} cadastrado(a)`);
});

aoEnviar('formParticipacao', () => salvarPessoa('participacao', {
    status: $('editorStatus').value, equipe: $('editorEquipe').value
}, 'Participação salva'), mostrarErroEditor);

aoEnviar('formContato', () => salvarPessoa('contato', {
    telefone: $('editorTelefone').value, paroquia: $('editorParoquia').value
}, 'Contato salvo'), mostrarErroEditor);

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
$('busca').addEventListener('input', listar);
$('filtroStatus').addEventListener('change', listar);
$('filtroStatus').replaceChildren(new Option('Todas', 'todos'), ...Object.entries(STATUS).map(([valor, nome]) => new Option(nome, valor)));
$('editorStatus').replaceChildren(...Object.entries(STATUS).filter(([valor]) => valor).map(([valor, nome]) => new Option(nome, valor)));

if (sessionStorage.getItem(CHAVE_TOKEN)) {
    abrirArea().catch(err => { encerrarSessao(); avisar(err.message, 'danger'); });
} else {
    $('acesso').hidden = false;
}
