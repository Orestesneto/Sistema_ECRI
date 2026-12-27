// Usa os utilitários de movimento.js ($, chamar, avisar, aoEnviar, configuracoes).
const PRESENCAS = { '': 'Não marcada', presente: 'Presente', falta: 'Falta', falta_justificada: 'Falta justificada' };
let reunioes = [];
let reuniaoAtual = null;

function limparReunioes() {
    reunioes = [];
    reuniaoAtual = null;
    $('reunioes').replaceChildren();
}

async function carregarReunioes() {
    reunioes = await chamar('/reunioes');
    listarReunioes();
}

function criarBotao(texto, estilo, rotulo, acao) {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = `btn btn-sm btn-${estilo}`;
    botao.textContent = texto;
    botao.setAttribute('aria-label', rotulo);
    botao.addEventListener('click', () => Promise.resolve(acao()).catch(err => avisar(err.message, 'danger')));
    return botao;
}

function listarReunioes() {
    if (!reunioes.length) {
        const vazio = document.createElement('div');
        vazio.className = 'alert alert-info';
        vazio.textContent = 'Nenhuma reunião marcada.';
        $('reunioes').replaceChildren(vazio);
        return;
    }
    $('reunioes').replaceChildren(...reunioes.map(reuniao => {
        const item = document.createElement('div');
        item.className = 'card mb-3';
        const corpo = document.createElement('div');
        corpo.className = 'card-body';
        const titulo = document.createElement('h5');
        titulo.className = 'card-title';
        titulo.textContent = reuniao.titulo;
        const detalhe = document.createElement('div');
        detalhe.className = 'text-muted small mb-2';
        detalhe.textContent = [
            reuniao.data.split('-').reverse().join('/'), reuniao.hora, reuniao.local, reuniao.equipe || 'Todas as equipes'
        ].join(' · ');
        const acoes = document.createElement('div');
        acoes.className = 'd-flex flex-wrap gap-2';
        const presenca = document.createElement('div');
        presenca.className = 'small';
        if (reuniao.minha_presenca) presenca.textContent = `Sua presença: ${PRESENCAS[reuniao.minha_presenca]}`;
        if (reuniao.pode_gerenciar) acoes.append(
            criarBotao('Chamada', 'outline-primary', `Chamada de ${reuniao.titulo}`, () => abrirChamada(reuniao)),
            criarBotao('Editar', 'outline-secondary', `Editar ${reuniao.titulo}`, () => editarReuniao(reuniao)),
            criarBotao('Excluir', 'outline-danger', `Excluir ${reuniao.titulo}`, () => excluirReuniao(reuniao))
        );
        corpo.append(titulo, detalhe, presenca, acoes);
        item.append(corpo);
        return item;
    }));
}

function editarReuniao(reuniao) {
    reuniaoAtual = reuniao;
    $('tituloReuniao').textContent = reuniao ? 'Editar reunião' : 'Nova reunião';
    $('reuniaoEquipe').replaceChildren(
        new Option('Todos os confirmados', ''), ...(configuracoes.equipes || []).map(item => new Option(`Equipe ${item}`, item))
    );
    $('reuniaoAssunto').value = reuniao?.titulo || '';
    $('reuniaoData').value = reuniao?.data || '';
    $('reuniaoHora').value = reuniao?.hora || '';
    $('reuniaoLocal').value = reuniao?.local || '';
    $('reuniaoEquipe').value = reuniao?.equipe || '';
    $('reuniaoErro').textContent = '';
    $('editorReuniao').showModal();
}

async function excluirReuniao(reuniao) {
    if (!confirm(`Excluir "${reuniao.titulo}" e a chamada dela?`)) return;
    await chamar(`/reunioes/${reuniao.id}`, 'DELETE');
    await carregarReunioes();
    avisar('Reunião excluída');
}

async function abrirChamada(reuniao) {
    const lista = await chamar(`/reunioes/${reuniao.id}/presencas`);
    reuniaoAtual = reuniao;
    $('tituloChamada').textContent = `Chamada: ${reuniao.titulo}`;
    $('chamadaErro').textContent = lista.length ? '' : 'Ninguém confirmado para esta reunião.';
    $('salvarChamada').disabled = !lista.length;
    $('listaChamada').replaceChildren(...lista.map(pessoa => {
        const item = document.createElement('li');
        item.className = 'list-group-item';
        const rotulo = document.createElement('label');
        rotulo.className = 'form-label';
        rotulo.htmlFor = `presenca-${pessoa.tipo}-${pessoa.id}`;
        rotulo.textContent = [pessoa.nome_completo, pessoa.equipe].filter(Boolean).join(' · ');
        const campo = document.createElement('select');
        campo.id = rotulo.htmlFor;
        campo.className = 'form-select form-select-sm';
        campo.dataset.tipo = pessoa.tipo;
        campo.dataset.id = pessoa.id;
        campo.append(...Object.entries(PRESENCAS).map(([valor, nome]) => new Option(nome, valor)));
        campo.value = pessoa.presenca;
        item.append(rotulo, campo);
        return item;
    }));
    $('chamada').showModal();
}

function configurarReunioes() {
    aoEnviar('formReuniao', async () => {
        await chamar(reuniaoAtual ? `/reunioes/${reuniaoAtual.id}` : '/reunioes', reuniaoAtual ? 'PUT' : 'POST', {
            titulo: $('reuniaoAssunto').value, data: $('reuniaoData').value, hora: $('reuniaoHora').value,
            local: $('reuniaoLocal').value, equipe: $('reuniaoEquipe').value
        });
        $('editorReuniao').close();
        await carregarReunioes();
        avisar('Reunião salva');
    }, err => { $('reuniaoErro').textContent = err.message; });

    aoEnviar('formChamada', async () => {
        const campos = [...$('listaChamada').querySelectorAll('select')];
        await chamar(`/reunioes/${reuniaoAtual.id}/presencas`, 'PUT', {
            presencas: campos.map(campo => ({ tipo: campo.dataset.tipo, id: Number(campo.dataset.id), presenca: campo.value }))
        });
        $('chamada').close();
        avisar('Chamada salva');
    }, err => { $('chamadaErro').textContent = err.message; });

    document.getElementById('novaReuniao').addEventListener('click', () => editarReuniao(null));
    document.getElementById('fecharReuniao').addEventListener('click', () => $('editorReuniao').close());
    document.getElementById('fecharChamada').addEventListener('click', () => $('chamada').close());
}
