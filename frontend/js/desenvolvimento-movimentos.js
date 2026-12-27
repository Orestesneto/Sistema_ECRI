async function chamarMovimentosDev(caminho = '', opcoes = {}) {
    const response = await fetch(`${API_URL}/desenvolvimento/movimentos/dirigentes${caminho}`, {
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

async function carregarDirigentesMovimentoDev() {
    const { movimentos, dirigentes } = await chamarMovimentosDev();
    document.getElementById('movimentoDirigenteDev').replaceChildren(...movimentos.map(item => new Option(item, item)));

    const lista = document.createElement('ul');
    lista.className = 'list-group';
    for (const dirigente of dirigentes) {
        const item = document.createElement('li');
        item.className = 'list-group-item d-flex justify-content-between align-items-center gap-2';
        const texto = document.createElement('span');
        texto.textContent = `${dirigente.movimento} · ${dirigente.nome_completo}${Number(dirigente.ativado) ? '' : ' (aguardando criar senha)'}`;
        const remover = document.createElement('button');
        remover.type = 'button';
        remover.className = 'btn btn-sm btn-outline-danger';
        remover.textContent = 'Remover acesso';
        remover.addEventListener('click', async () => {
            if (!confirm(`Remover o acesso de ${dirigente.nome_completo} ao ${dirigente.movimento}?`)) return;
            try {
                await chamarMovimentosDev(`/${dirigente.movimento}/${dirigente.usuario_id}`, { method: 'DELETE' });
                await carregarDirigentesMovimentoDev();
            } catch (err) {
                mostrarAlertaDev(err.message, 'danger');
            }
        });
        item.append(texto, remover);
        lista.append(item);
    }
    const vazio = document.createElement('p');
    vazio.className = 'text-muted';
    vazio.textContent = 'Nenhum dirigente liberado ainda.';
    document.getElementById('listaDirigentesMovimentoDev').replaceChildren(dirigentes.length ? lista : vazio);
}

document.getElementById('formDirigenteMovimentoDev')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const aviso = document.getElementById('codigoMovimentoDev');
    aviso.hidden = true;
    try {
        const data = await chamarMovimentosDev('', {
            method: 'POST',
            body: JSON.stringify({
                cpf: document.getElementById('cpfDirigenteMovimentoDev').value,
                movimento: document.getElementById('movimentoDirigenteDev').value
            })
        });
        aviso.textContent = `Código de ${data.nome_completo} (${data.movimento}): ${data.codigo}. Copie agora, ele não será mostrado de novo.`;
        aviso.hidden = false;
        e.target.reset();
        await carregarDirigentesMovimentoDev();
    } catch (err) {
        mostrarAlertaDev(err.message, 'danger');
    }
});
