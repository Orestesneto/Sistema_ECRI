// Janelas da pessoa, iguais às do ECRI: resumo, escalar e editar. Usa os utilitários de movimento.js.
const mostrarErroEditor = err => { $('editorErro').textContent = err.message; };
const mostrarErroEdicao = err => { $('edicaoErro').textContent = err.message; };
const mostrarErroResumo = err => { $('resumoErro').textContent = err.message; };
const formatarSimNao = valor => ({ sim: 'Sim', nao: 'Não' })[valor] || '-';

function textoMotivos({ motivos = [], outro = '' }) {
    return motivos.map(motivo => (motivo === 'Outros' && outro ? `Outros: ${outro}` : motivo)).join(', ') || '-';
}

function criarListaEquipes(equipes, vazio = 'Nenhuma informada') {
    if (!equipes.length) return criarElemento('span', 'text-muted', vazio);
    const lista = criarElemento('ul', 'mb-0');
    lista.append(...equipes.map(equipe => criarElemento('li', '', equipe)));
    return lista;
}

// O SQLite grava em UTC sem indicar o fuso; o Postgres já devolve a data completa.
function criarResponsavelAuditoria(registro) {
    const caixa = criarElemento('span', '', registro?.nome || 'Sem registro');
    if (registro?.data) {
        const data = new Date(/[TZ]/.test(registro.data) ? registro.data : `${registro.data.replace(' ', 'T')}Z`);
        caixa.append(criarElemento('small', 'text-muted d-block', data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })));
    }
    return caixa;
}

function criarLinhaResumo([titulo, valor]) {
    const linha = document.createElement('tr');
    const celula = document.createElement('td');
    celula.append(valor);
    linha.append(criarElemento('th', '', titulo), celula);
    return linha;
}

// O dirigente que também coordena continua dirigente.
const dadosPerfil = coordenador => (atual.perfil === 'equipe_dirigente'
    ? { coordena: coordenador }
    : { perfil: coordenador ? 'coordenador' : 'equipista' });

function preencherResumo() {
    $('resumoImpedida').checked = atual.impedida;
    $('resumoEspera').checked = atual.lista_espera;
    $('resumoCoordenador').checked = ehCoordenador(atual);
    $('verRestricoes').hidden = atual.status !== 'confirmado';
    $('resumoMotivos').replaceChildren();
    if (atual.impedida && atual.impedimento) {
        const motivos = criarElemento('div', 'border-top pt-2 mb-3 small');
        motivos.append(
            criarElemento('div', '', `Motivo: ${textoMotivos(atual.impedimento)}`),
            criarElemento('div', '', `Cadastrado por: ${atual.impedimento.cadastrado_por_nome || '-'}`)
        );
        $('resumoMotivos').append(motivos);
    }
}

async function mostrarAuditoria() {
    const pessoa = atual;
    try {
        const { inclusao, edicao, servicos } = await chamar(`${caminhoAtual()}/auditoria`);
        if (atual !== pessoa) return;
        const [historico, incluido, editado] = [...$('resumoDados').querySelectorAll('td')].slice(-3);
        historico.replaceChildren(criarListaEquipes(servicos, 'Nenhum evento encerrado'));
        incluido.replaceChildren(criarResponsavelAuditoria(inclusao));
        editado.replaceChildren(criarResponsavelAuditoria(edicao));
    } catch (err) {
        mostrarErroResumo(err);
    }
}

function abrirResumo(pessoa) {
    atual = pessoa;
    const foto = criarFoto(pessoa);
    if (pessoa.foto) {
        foto.title = 'Clique para ampliar';
        foto.addEventListener('click', () => {
            $('imagemGrande').src = pessoa.foto;
            $('imagemGrande').alt = `Foto de ${pessoa.nome_completo}`;
            $('fotoGrande').showModal();
        });
    }
    $('resumoFoto').replaceChildren(foto);
    $('resumoNome').textContent = pessoa.nome_completo;
    $('resumoCracha').textContent = pessoa.nome_cracha || '';
    $('resumoDados').replaceChildren(...[
        ['Telefone', pessoa.telefone || '-'],
        ['Paróquia', pessoa.paroquia || '-'],
        ['Movimento', pessoa.movimento_origem || '-'],
        ['Ano do encontro', pessoa.ano_encontro || '-'],
        ['Equipe atual', pessoa.equipe || '-'],
        ['Toca instrumento?', formatarSimNao(pessoa.toca_instrumento)],
        ['Instrumentos', pessoa.instrumentos || '-'],
        ['Canta?', formatarSimNao(pessoa.canta)],
        ['Equipes que já serviu', criarListaEquipes(pessoa.equipes_servidas)],
        ['Histórico', '...'],
        ['Incluído por', '...'],
        ['Última edição por', '...']
    ].map(criarLinhaResumo));
    $('restricoes').replaceChildren();
    $('resumoErro').textContent = '';
    preencherResumo();
    $('resumo').showModal();
    mostrarAuditoria();
}

function abrirEscalar(pessoa) {
    atual = pessoa;
    const dirigente = pessoa.perfil === 'equipe_dirigente';
    $('editorNome').textContent = pessoa.nome_completo;
    $('editorStatus').value = pessoa.status || 'pendente';
    $('editorPerfil').replaceChildren(
        new Option(dirigente ? 'Equipe Dirigente' : 'Equipista', 'equipista'),
        new Option(dirigente ? 'Equipe Dirigente e Coordenador' : 'Coordenador', 'coordenador')
    );
    $('editorPerfil').value = ehCoordenador(pessoa) ? 'coordenador' : 'equipista';
    $('editorEquipe').replaceChildren(new Option('Sem equipe', ''), ...(configuracoes.equipes || []).map(item => new Option(item, item)));
    $('editorEquipe').value = pessoa.equipe;
    $('editorErro').textContent = '';
    $('editor').showModal();
}

function abrirEdicao(pessoa) {
    atual = pessoa;
    $('edicaoNome').textContent = pessoa.nome_completo;
    $('editorTelefone').value = pessoa.telefone;
    $('editorParoquia').value = pessoa.paroquia || '';
    $('edicaoErro').textContent = '';
    $('formResponsavel').hidden = true;
    if (movimentoAtual === 'EAC' && pessoa.movimento_origem === 'EAC') mostrarResponsavel(pessoa);
    $('edicao').showModal();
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
        mostrarErroEdicao(err);
    }
}

// Se o servidor recusar, a caixa volta ao que está gravado.
async function salvarMarcacao(caminho, dados) {
    $('resumoErro').textContent = '';
    try {
        Object.assign(atual, await chamar(`${caminhoAtual()}/${caminho}`, 'PUT', dados));
        mostrarPessoas();
        mostrarAuditoria();
    } catch (err) {
        mostrarErroResumo(err);
    }
    preencherResumo();
}

function configurarResumo() {
    $('resumoEspera').addEventListener('change', () => salvarMarcacao('lista-espera', { lista_espera: $('resumoEspera').checked }));
    $('resumoCoordenador').addEventListener('change', () => salvarMarcacao('participacao', {
        status: atual.status || 'pendente', equipe: atual.equipe, ...dadosPerfil($('resumoCoordenador').checked)
    }));
    $('resumoImpedida').addEventListener('change', () => {
        if (!$('resumoImpedida').checked) return salvarMarcacao('impedimento', { impedida: false });
        $('formImpedimento').reset();
        $('campoOutroMotivo').hidden = true;
        $('impedimentoErro').textContent = '';
        $('impedimento').showModal();
    });
    $('motivoOutros').addEventListener('change', () => { $('campoOutroMotivo').hidden = !$('motivoOutros').checked; });
    $('impedimento').addEventListener('close', preencherResumo);
    aoEnviar('formImpedimento', async () => {
        const motivos = [...document.querySelectorAll('[name="motivoImpedimento"]:checked')].map(campo => campo.value);
        Object.assign(atual, await chamar(`${caminhoAtual()}/impedimento`, 'PUT', { impedida: true, motivos, outro: $('outroMotivo').value }));
        $('impedimento').close();
        mostrarPessoas();
        mostrarAuditoria();
    }, err => { $('impedimentoErro').textContent = err.message; });

    document.getElementById('verRestricoes').addEventListener('click', async () => {
        try {
            const dados = await chamar(`${caminhoAtual()}/restricoes`);
            const linhas = [['Médica', dados.restricao_medica], ['Alimentar', dados.restricao_alimentar], ['Medicação', dados.restricao_medicacao]];
            $('restricoes').replaceChildren(...linhas.map(([rotulo, valor]) => criarElemento('div', '', `${rotulo}: ${valor || 'não informada'}`)));
        } catch (err) {
            mostrarErroResumo(err);
        }
    });
    document.getElementById('escalarResumo').addEventListener('click', () => { $('resumo').close(); abrirEscalar(atual); });
    document.getElementById('fecharResumo').addEventListener('click', () => $('resumo').close());
    document.getElementById('fecharEditor').addEventListener('click', () => $('editor').close());
    document.getElementById('fecharEdicao').addEventListener('click', () => $('edicao').close());
    document.getElementById('fecharImpedimento').addEventListener('click', () => $('impedimento').close());
    document.getElementById('fecharFoto').addEventListener('click', () => $('fotoGrande').close());
}
