const NOME_PERFIL_DEV = { equipe_dirigente: 'Dirigente', coordenador: 'Coordenador', equipista: 'Equipista' };

async function chamarMovimentosDev(caminho = '', opcoes = {}) {
    const response = await fetch(`${API_URL}/desenvolvimento/movimentos${caminho}`, {
        ...opcoes,
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionStorage.getItem(TOKEN_KEY)}`
        }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.erro || 'Erro ao processar a solicitação');
    return data;
}

let dirigentesMovimentoDev = [];

async function carregarDirigentesMovimentoDev() {
    const { movimentos, dirigentes } = await chamarMovimentosDev('/dirigentes');
    dirigentesMovimentoDev = dirigentes;
    const seletor = document.getElementById('movimentoDirigenteDev');
    if (!seletor.options.length) seletor.replaceChildren(...movimentos.map(item => new Option(item, item)));

    const lista = document.createElement('ul');
    lista.className = 'list-group';
    for (const dirigente of dirigentes) {
        const item = document.createElement('li');
        item.className = 'list-group-item d-flex justify-content-between align-items-center gap-2';
        const texto = document.createElement('span');
        texto.textContent = `${dirigente.movimento} · ${dirigente.nome_completo}`;
        if (dirigente.outros.length) {
            const outros = document.createElement('small');
            outros.className = 'd-block text-muted';
            outros.textContent = `Nos outros: ${dirigente.outros.map(o => `${o.movimento} ${NOME_PERFIL_DEV[o.perfil] || o.perfil}`).join(' · ')}`;
            texto.append(outros);
        }
        const remover = document.createElement('button');
        remover.type = 'button';
        remover.className = 'btn btn-sm btn-outline-danger';
        remover.textContent = 'Remover dirigente';
        remover.addEventListener('click', async () => {
            if (!confirm(`${dirigente.nome_completo} deixará de ser dirigente do ${dirigente.movimento} e passará a equipista. Continuar?`)) return;
            try {
                await chamarMovimentosDev(`/dirigentes/${dirigente.movimento}/${dirigente.usuario_id}`, { method: 'DELETE' });
                await carregarDirigentesMovimentoDev();
                await buscarPessoasMovimentoDev();
            } catch (err) {
                avisarMovimentoDev(err.message, 'danger');
            }
        });
        const log = document.createElement('button');
        log.type = 'button';
        log.className = 'btn btn-sm btn-outline-secondary';
        log.textContent = 'Log';
        log.setAttribute('aria-label', `Log de login de ${dirigente.nome_completo}`);
        log.addEventListener('click', () => abrirLoginsDev(dirigente));
        const acoes = document.createElement('div');
        acoes.className = 'd-flex flex-wrap justify-content-end gap-2';
        acoes.append(log, remover);
        item.append(texto, acoes);
        lista.append(item);
    }
    const vazio = document.createElement('p');
    vazio.className = 'text-muted';
    vazio.textContent = 'Nenhum dirigente liberado ainda.';
    document.getElementById('listaDirigentesMovimentoDev').replaceChildren(dirigentes.length ? lista : vazio);
}

let loginsAbertosDev = 0;

async function abrirLoginsDev(dirigente) {
    const abertura = ++loginsAbertosDev;
    const conteudo = document.getElementById('conteudoLoginsDev');
    document.getElementById('nomeLoginsDev').textContent = dirigente.nome_completo;
    conteudo.textContent = 'Carregando...';
    bootstrap.Modal.getOrCreateInstance(document.getElementById('modalLoginsDev')).show();
    try {
        const { total, logins } = await chamarMovimentosDev(`/dirigentes/${dirigente.usuario_id}/logins`);
        if (abertura !== loginsAbertosDev) return;
        if (!logins.length) {
            conteudo.textContent = 'Nenhum login registrado desde que este registro foi criado.';
            return;
        }
        const resumo = document.createElement('p');
        resumo.textContent = `Total de logins: ${total}${total > logins.length ? ` (mostrando os ${logins.length} mais recentes)` : ''}`;
        const tabela = document.createElement('table');
        tabela.className = 'table table-sm mb-0';
        const cabecalho = tabela.createTHead().insertRow();
        ['Data e hora', 'Entrou em'].forEach(titulo => {
            const celula = document.createElement('th');
            celula.textContent = titulo;
            cabecalho.append(celula);
        });
        const corpo = tabela.createTBody();
        logins.forEach(login => {
            const linha = corpo.insertRow();
            linha.insertCell().textContent = new Date(login.entrou_em).toLocaleString('pt-BR');
            linha.insertCell().textContent = login.movimento;
        });
        conteudo.replaceChildren(resumo, tabela);
    } catch (err) {
        if (abertura === loginsAbertosDev) conteudo.textContent = err.message;
    }
}

function avisarMovimentoDev(mensagem, tipo) {
    const aviso = document.getElementById('avisoMovimentoDev');
    aviso.className = `alert alert-${tipo}`;
    aviso.textContent = mensagem;
    aviso.hidden = !mensagem;
}

async function definirDirigenteDev(pessoa) {
    try {
        const data = await chamarMovimentosDev('/dirigentes', {
            method: 'POST',
            body: JSON.stringify({ usuario_id: pessoa.id, movimento: document.getElementById('movimentoDirigenteDev').value })
        });
        document.getElementById('buscaDirigenteMovimentoDev').value = '';
        await carregarDirigentesMovimentoDev();
        await buscarPessoasMovimentoDev();
        avisarMovimentoDev(`${data.nome_completo} agora é dirigente do ${data.movimento}.`, 'success');
    } catch (err) {
        avisarMovimentoDev(err.message, 'danger');
    }
}

function criarResultadoBuscaDev(pessoa) {
    const item = document.createElement('li');
    item.className = 'list-group-item d-flex justify-content-between align-items-center gap-2';
    const texto = document.createElement('span');
    texto.textContent = pessoa.nome_completo;
    const detalhe = document.createElement('small');
    detalhe.className = 'd-block text-muted';
    detalhe.textContent = `${pessoa.telefone || 'Sem telefone'} · ${pessoa.movimento_origem || 'Sem movimento'}`;
    texto.append(detalhe);

    const dirige = dirigentesMovimentoDev.find(d => Number(d.usuario_id) === Number(pessoa.id));
    const impedimento = dirige ? `Já é dirigente do ${dirige.movimento}` : (pessoa.tem_cpf ? '' : 'Sem CPF no cadastro');
    if (impedimento) {
        const situacao = document.createElement('small');
        situacao.className = 'text-muted text-end';
        situacao.textContent = impedimento;
        item.append(texto, situacao);
        return item;
    }
    const definir = document.createElement('button');
    definir.type = 'button';
    definir.className = 'btn btn-sm btn-primary';
    definir.textContent = 'Definir como dirigente';
    definir.addEventListener('click', () => definirDirigenteDev(pessoa));
    item.append(texto, definir);
    return item;
}

let ultimaBuscaDev = 0;

async function buscarPessoasMovimentoDev() {
    const numeroBusca = ++ultimaBuscaDev;
    const resultado = document.getElementById('resultadoBuscaDirigenteDev');
    const busca = document.getElementById('buscaDirigenteMovimentoDev').value.trim();
    avisarMovimentoDev('', 'success');
    if (busca.length < 3) return resultado.replaceChildren();
    try {
        const { total, pessoas } = await chamarMovimentosDev(`/pessoas?busca=${encodeURIComponent(busca)}`);
        if (numeroBusca !== ultimaBuscaDev) return;
        const lista = document.createElement('ul');
        lista.className = 'list-group';
        lista.append(...pessoas.map(criarResultadoBuscaDev));
        const nota = document.createElement('p');
        nota.className = 'text-muted small mt-2 mb-0';
        if (!total) nota.textContent = 'Ninguém encontrado. Só aparece quem já se cadastrou no sistema.';
        else if (total > pessoas.length) nota.textContent = `Mostrando ${pessoas.length} de ${total}. Escreva mais para refinar.`;
        resultado.replaceChildren(lista, nota);
    } catch (err) {
        if (numeroBusca === ultimaBuscaDev) avisarMovimentoDev(err.message, 'danger');
    }
}

let esperaBuscaDev;
document.getElementById('buscaDirigenteMovimentoDev')?.addEventListener('input', () => {
    clearTimeout(esperaBuscaDev);
    esperaBuscaDev = setTimeout(buscarPessoasMovimentoDev, 300);
});
document.getElementById('formDirigenteMovimentoDev')?.addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(esperaBuscaDev);
    buscarPessoasMovimentoDev();
});
