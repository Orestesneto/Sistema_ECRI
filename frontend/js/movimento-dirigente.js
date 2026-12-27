// Abas do dirigente iguais às do ECRI. Usa os utilitários de movimento.js e movimento-reunioes.js.
const LINHAS_POR_PAGINA = 50;
const ORIGENS_CASAL = ['ECC', 'JOVENS EJC CASADOS'];
let eventos = [];
let eventoAtual = null;
let escalaEvento = new Map();
let faltas = new Map();
const paginas = { usuario: 1, externo: 1 };

const formatarDia = data => data.split('-').reverse().join('/');
const chavePessoa = pessoa => `${pessoa.tipo}:${pessoa.id}`;

function criarTabela(cabecalho, linhas, rodape) {
    const caixa = criarElemento('div', 'table-responsive');
    const tabela = criarElemento('table', 'table table-sm table-hover align-middle');
    const montar = (secao, itens, celula) => {
        const parte = document.createElement(secao);
        parte.append(...itens.map(valores => {
            const linha = document.createElement('tr');
            linha.append(...valores.map(valor => {
                const caixinha = document.createElement(celula);
                caixinha.append(valor);
                return caixinha;
            }));
            return linha;
        }));
        return parte;
    };
    tabela.append(montar('thead', [cabecalho], 'th'), montar('tbody', linhas, 'td'));
    if (rodape) tabela.append(montar('tfoot', [rodape], 'th'));
    caixa.append(tabela);
    return caixa;
}

const criarInformacao = texto => criarElemento('div', 'alert alert-info', texto);

function mostrarRelatorio() {
    // Como no ECRI: a lista de espera entra no total de usuários, mas não nas somas por equipe.
    const todos = pessoas.filter(pessoa => pessoa.equipe);
    const escalados = todos.filter(pessoa => !pessoa.lista_espera);
    const peso = pessoa => (ORIGENS_CASAL.includes(pessoa.movimento_origem) ? 2 : 1);
    const somar = lista => lista.reduce((total, pessoa) => total + peso(pessoa), 0);
    const contar = (lista, ...origens) => lista.filter(pessoa => origens.includes(pessoa.movimento_origem)).length;
    $('totalUsuarios').textContent = todos.length;
    $('totalConfirmados').textContent = todos.filter(pessoa => pessoa.status === 'confirmado').length;
    $('totalPendentes').textContent = todos.filter(pessoa => pessoa.status === 'pendente').length;
    $('totalCoordenadores').textContent = todos.filter(ehCoordenador).length;
    $('totalEscalados').textContent = escalados.length;
    $('totalPonderado').textContent = somar(escalados);

    const resumir = lista => [
        contar(lista, 'ECRI'), contar(lista, 'EJC'), contar(lista, 'EAC'), contar(lista, 'EC'),
        contar(lista, ...ORIGENS_CASAL), somar(lista)
    ].map(String);
    const equipes = [...new Set(escalados.map(pessoa => pessoa.equipe))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    $('resumoEquipes').replaceChildren(equipes.length ? criarTabela(
        ['Equipe', 'ECRI', 'EJC', 'EAC', 'EC', 'Casais', 'Total ponderado', 'Ação'],
        equipes.map(equipe => [
            criarElemento('strong', '', equipe), ...resumir(escalados.filter(pessoa => pessoa.equipe === equipe)),
            criarBotao('Visualizar situação da equipe', 'outline-primary', `Visualizar situação da equipe ${equipe}`, () => verEquipe(equipe))
        ]),
        ['Total', ...resumir(escalados), '']
    ) : criarInformacao('Nenhuma pessoa escalada em equipes.'));
}

function verEquipe(equipe) {
    limparFiltros();
    $('filtroEquipe').value = equipe;
    listar();
    document.getElementById('abaPessoas').click();
}

function criarFotoPequena(pessoa) {
    const caixa = criarElemento('div', 'foto-pequena');
    caixa.append(criarFoto(pessoa));
    return caixa;
}

function criarAcoes(...botoes) {
    const caixa = criarElemento('div', 'd-flex flex-wrap gap-1');
    caixa.append(...botoes);
    return caixa;
}

const criarStatus = pessoa => criarElemento('span', `badge bg-${CORES_STATUS[pessoa.status]}`, STATUS[pessoa.status]);

function criarPerfil({ perfil, coordena }) {
    const cores = { equipista: 'info', coordenador: 'success', equipe_dirigente: 'danger' };
    if (!perfil) return '-';
    const criar = item => criarElemento('span', `badge bg-${cores[item]}`, item === 'equipe_dirigente' ? 'Dirigente' : PERFIS[item].nome);
    return criarAcoes(criar(perfil), ...(coordena ? [criar('coordenador')] : []));
}

function mostrarTabelaPessoas(tipo, destino, colunas, vazio) {
    const encontradas = filtrarPessoas($('buscaUsuarios').value).filter(pessoa => pessoa.tipo === tipo);
    const ultima = Math.max(1, Math.ceil(encontradas.length / LINHAS_POR_PAGINA));
    const pagina = paginas[tipo] = Math.min(paginas[tipo], ultima);
    if (!encontradas.length) return $(destino).replaceChildren(criarInformacao(vazio));
    const inicio = (pagina - 1) * LINHAS_POR_PAGINA;
    const tabela = criarTabela(
        [...colunas.map(([titulo]) => titulo), 'Ação'],
        encontradas.slice(inicio, inicio + LINHAS_POR_PAGINA).map(pessoa => [
            ...colunas.map(([, valor]) => valor(pessoa)),
            criarAcoes(
                criarBotao('Editar', 'secondary', `Editar ${pessoa.nome_completo}`, () => abrirEdicao(pessoa)),
                criarBotao('Escalar', 'primary', `Escalar ${pessoa.nome_completo}`, () => abrirEscalar(pessoa))
            )
        ])
    );
    const navegar = (texto, nova) => {
        const botao = criarBotao(texto, 'outline-primary', `${texto} página`, () => { paginas[tipo] = nova; mostrarUsuarios(); });
        botao.disabled = nova < 1 || nova > ultima;
        return botao;
    };
    const navegacao = criarElemento('nav', 'd-flex align-items-center justify-content-center gap-3 mt-3');
    navegacao.append(navegar('Anterior', pagina - 1), criarElemento('span', '', `${pagina} de ${ultima}`), navegar('Próxima', pagina + 1));
    $(destino).replaceChildren(tabela, ...(ultima > 1 ? [navegacao] : []));
}

function mostrarUsuarios() {
    const foto = ['Foto', criarFotoPequena];
    const nome = ['Nome', pessoa => pessoa.nome_completo];
    const telefone = ['Telefone', pessoa => pessoa.telefone || '-'];
    const equipe = ['Equipe', pessoa => pessoa.equipe || '-'];
    const status = ['Status', criarStatus];
    mostrarTabelaPessoas('usuario', 'tabelaUsuarios', [foto, nome, telefone, ['Perfil', criarPerfil], equipe, status], 'Nenhum usuário encontrado.');
    mostrarTabelaPessoas(
        'externo', 'tabelaExternos',
        [foto, nome, telefone, ['Movimento', pessoa => pessoa.movimento_origem || '-'], equipe, status], 'Nenhuma pessoa sem cadastro encontrada.'
    );
}

function buscarUsuarios() {
    Object.assign(paginas, { usuario: 1, externo: 1 });
    mostrarUsuarios();
}

function mostrarEventos() {
    $('listaEventos').replaceChildren(...(eventos.length ? eventos.map(evento => {
        const cartao = criarElemento('div', 'card mb-3');
        const corpo = criarElemento('div', 'card-body');
        const coordenadores = evento.escalados.filter(item => item.papel === 'coordenador').length;
        const acoes = criarElemento('div', 'd-flex flex-wrap gap-2 mt-2');
        if (!evento.encerrado_em) acoes.append(
            criarBotao('Escalar pessoas', 'primary', `Escalar pessoas em ${evento.nome}`, () => abrirEscala(evento)),
            criarBotao('Encerrar Evento', 'warning', `Encerrar ${evento.nome}`, () => encerrarEvento(evento))
        );
        acoes.append(
            criarBotao('Excluir Evento', 'outline-danger', `Excluir ${evento.nome}`, () => excluirEvento(evento))
        );
        const titulo = criarElemento('h5', 'card-title mb-1', evento.nome);
        if (evento.encerrado_em) titulo.append(' ', criarElemento('span', 'badge bg-secondary', 'Encerrado'));
        corpo.append(
            titulo,
            criarElemento('p', 'mb-1', `Data: ${formatarDia(evento.data_evento)} a ${formatarDia(evento.data_termino)}`),
            criarElemento('small', 'text-muted', `${coordenadores} coordenador(es), ${evento.escalados.length - coordenadores} equipista(s)`),
            acoes
        );
        cartao.append(corpo);
        return cartao;
    }) : [criarInformacao('Nenhum evento criado.')]));
}

async function encerrarEvento(evento) {
    const { total, no_historico: historico } = await chamar(`/eventos/${evento.id}/encerrar`, 'POST', { confirmar: false });
    if (!confirm(`Encerrar "${evento.nome}"?\n\n${total} pessoa(s) vão voltar para "Sem equipe", e os coordenadores voltam a ser equipistas.\n${historico} pessoa(s) confirmada(s) ficam com o evento no histórico.\n\nQuem está sem equipe sai das listas por equipe, inclusive de taxas, camisas e faltas. Confira os pagamentos pendentes antes.\n\nEsta ação não tem botão para desfazer.`)) return;
    await chamar(`/eventos/${evento.id}/encerrar`, 'POST', { confirmar: true });
    [pessoas] = await Promise.all([chamar('/pessoas'), carregarEventos()]);
    mostrarPessoas();
    avisar(`Evento encerrado. ${total} pessoa(s) voltaram para "Sem equipe"`);
}

async function excluirEvento(evento) {
    if (!confirm(`Excluir "${evento.nome}" e a escala dele?`)) return;
    await chamar(`/eventos/${evento.id}`, 'DELETE');
    eventos = eventos.filter(item => item !== evento);
    mostrarEventos();
    avisar('Evento excluído');
}

function abrirEscala(evento) {
    eventoAtual = evento;
    const visiveis = new Set(pessoas.map(chavePessoa));
    escalaEvento = new Map(evento.escalados.filter(item => visiveis.has(chavePessoa(item))).map(item => [chavePessoa(item), item.papel]));
    $('tituloEscala').textContent = `Escala: ${evento.nome}`;
    $('buscaEscala').value = '';
    $('escalaErro').textContent = '';
    mostrarEscala();
    $('editorEscala').showModal();
}

// As marcações ficam em escalaEvento: filtrar a lista não perde o que já foi marcado.
function mostrarEscala() {
    $('totalEscala').textContent = `${escalaEvento.size} escalada(s)`;
    $('listaEscala').replaceChildren(...filtrarPessoas($('buscaEscala').value).map(pessoa => {
        const chave = chavePessoa(pessoa);
        const item = criarElemento('li', 'list-group-item d-flex align-items-center gap-2');
        const marca = criarElemento('input', 'form-check-input flex-shrink-0');
        marca.type = 'checkbox';
        marca.id = `escala-${pessoa.tipo}-${pessoa.id}`;
        marca.checked = escalaEvento.has(chave);
        const nome = criarElemento('label', 'flex-grow-1', [pessoa.nome_completo, pessoa.equipe].filter(Boolean).join(' · '));
        nome.htmlFor = marca.id;
        const papel = criarElemento('select', 'form-select form-select-sm w-auto');
        papel.setAttribute('aria-label', `Perfil de ${pessoa.nome_completo} no evento`);
        papel.append(new Option('Equipista', 'equipista'), new Option('Coordenador', 'coordenador'));
        papel.value = escalaEvento.get(chave) || 'equipista';
        papel.disabled = !marca.checked;
        const guardar = () => {
            if (marca.checked) escalaEvento.set(chave, papel.value);
            else escalaEvento.delete(chave);
            papel.disabled = !marca.checked;
            $('totalEscala').textContent = `${escalaEvento.size} escalada(s)`;
        };
        marca.addEventListener('change', guardar);
        papel.addEventListener('change', guardar);
        item.append(marca, nome, papel);
        return item;
    }));
}

function mostrarFaltas() {
    const equipes = (configuracoes.equipes || []).map(equipe => [
        equipe, pessoas.filter(pessoa => pessoa.equipe === equipe && pessoa.status === 'confirmado' && !pessoa.lista_espera)
    ]);
    $('equipesFaltas').replaceChildren(criarTabela(['Equipe', 'Usuários', 'Ação'], equipes.map(([equipe, membros]) => [
        criarElemento('strong', '', equipe), String(membros.length),
        criarBotao('Acompanhar faltas', 'primary', `Acompanhar faltas da equipe ${equipe}`, () => abrirFaltas(equipe, membros))
    ])));
}

async function abrirFaltas(equipe, membros) {
    faltas = new Map((await chamar('/reunioes/faltas')).map(item => [chavePessoa(item), item]));
    const contador = (cor, valor) => criarElemento('span', `badge bg-${cor}`, String(valor || 0));
    $('tituloFaltas').textContent = `Acompanhamento de Faltas - ${equipe}`;
    $('conteudoFaltas').replaceChildren(membros.length ? criarTabela(
        ['Foto', 'Usuário', 'Presenças', 'Faltas justificadas', 'Faltas'],
        membros.map(pessoa => {
            const total = faltas.get(chavePessoa(pessoa)) || {};
            return [
                criarFotoPequena(pessoa), criarElemento('strong', '', pessoa.nome_completo), contador('success', total.presentes),
                contador('warning text-dark', total.justificadas), contador('danger', total.faltas)
            ];
        })
    ) : criarInformacao(`Ninguém confirmado na equipe ${equipe}.`));
    $('janelaFaltas').showModal();
}

function mostrarAbasDirigente() {
    if (perfilAtual !== 'equipe_dirigente') return;
    mostrarRelatorio();
    mostrarUsuarios();
    mostrarFaltas();
}

async function carregarEventos() {
    eventos = perfilAtual === 'equipe_dirigente' ? await chamar('/eventos') : [];
    mostrarEventos();
}

function limparAbasDirigente() {
    eventos = [];
    eventoAtual = null;
    escalaEvento = new Map();
    faltas = new Map();
    Object.assign(paginas, { usuario: 1, externo: 1 });
    $('buscaUsuarios').value = '';
    ['resumoEquipes', 'tabelaUsuarios', 'tabelaExternos', 'listaEventos', 'listaEscala', 'equipesFaltas', 'conteudoFaltas'].forEach(id => $(id).replaceChildren());
}

function configurarAbasDirigente() {
    aoEnviar('formEvento', async formulario => {
        eventos.push(await chamar('/eventos', 'POST', {
            nome: $('eventoNome').value, data_evento: $('eventoData').value, data_termino: $('eventoTermino').value
        }));
        eventos.sort((a, b) => b.data_evento.localeCompare(a.data_evento) || b.id - a.id);
        formulario.reset();
        mostrarEventos();
        avisar('Evento criado');
    });
    aoEnviar('formEscala', async () => {
        const escalacoes = [...escalaEvento].map(([chave, papel]) => {
            const [tipo, id] = chave.split(':');
            return { tipo, id: Number(id), papel };
        });
        Object.assign(eventoAtual, await chamar(`/eventos/${eventoAtual.id}/escalacoes`, 'PUT', { escalacoes }));
        $('editorEscala').close();
        mostrarEventos();
        avisar('Escala do evento salva');
    }, err => { $('escalaErro').textContent = err.message; });
    $('buscaEscala').addEventListener('input', mostrarEscala);
    $('buscaUsuarios').addEventListener('input', buscarUsuarios);
    document.getElementById('limparBuscaUsuarios').addEventListener('click', () => { $('buscaUsuarios').value = ''; buscarUsuarios(); });
    document.getElementById('fecharEscala').addEventListener('click', () => $('editorEscala').close());
    document.getElementById('fecharFaltas').addEventListener('click', () => $('janelaFaltas').close());
}
