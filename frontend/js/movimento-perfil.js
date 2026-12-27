// Meu Perfil igual ao do ECRI. Usa os mesmos campos dele e os utilitários de movimento.js.
const RESTRICOES = [
    ['temRestricaoMedica', 'campoRestricaoMedica', 'textoRestricaoMedica', 'restricao_medica', 'restrição médica'],
    ['temRestricaoAlimentar', 'campoRestricaoAlimentar', 'textoRestricaoAlimentar', 'restricao_alimentar', 'restrição alimentar'],
    ['temRestricaoMedicacao', 'campoRestricaoMedicacao', 'textoRestricaoMedicacao', 'restricao_medicacao', 'restrição à medicação']
];

async function carregarMeuPerfil() {
    const dados = await chamar('/meu-perfil');
    $('formPerfil').reset();
    $('resumoPerfil').textContent = [
        `Movimento de origem: ${dados.movimento_origem}`, `Status: ${STATUS[dados.status || '']}`, `Equipe: ${dados.equipes_reveladas ? dados.equipe || 'SEM EQUIPE' : 'aguardando a revelação'}`
    ].join(' · ');
    $('perfilEmail').value = dados.email || '';
    $('perfilNome').value = dados.nome_completo;
    $('perfilCracha').value = dados.nome_cracha || '';
    $('perfilTelefone').value = dados.telefone;
    $('perfilAno').value = dados.ano_encontro || '';
    $('perfilFoto').replaceChildren(criarFoto(dados));
    preencherParoquia('perfilParoquia', 'perfilOutraParoquia', 'campoOutraParoquia', dados.paroquia);
    RESTRICOES.forEach(([nome, campo, texto, chave]) => preencherRestricaoSimNao(nome, campo, texto, dados[chave]));
    carregarExperienciaPerfil('perfil', dados);
}

async function salvarMeuPerfil() {
    const restricoes = RESTRICOES.map(([nome, , texto, chave, rotulo]) => {
        const { erro, valor } = obterRestricaoSimNao(nome, texto, rotulo);
        if (erro) throw new Error(erro);
        return [chave, valor];
    });
    const [arquivo] = $('perfilArquivoFoto').files;
    await chamar('/meu-perfil', 'PUT', {
        nome_cracha: $('perfilCracha').value, telefone: $('perfilTelefone').value, ano_encontro: $('perfilAno').value,
        paroquia: obterParoquia('perfilParoquia', 'perfilOutraParoquia'),
        ...Object.fromEntries(restricoes), ...obterExperienciaPerfil('perfil'),
        foto_perfil: arquivo ? await otimizarFotoPerfil(arquivo) : null
    });
    await carregarMeuPerfil();
    // O próprio dirigente ou coordenador também aparece no carógrafo.
    if (perfilAtual !== 'equipista') pessoas = await chamar('/pessoas');
    mostrarPessoas();
    avisar('Perfil atualizado com sucesso!');
}

function configurarPerfil() {
    renderizarCamposExperiencia('camposExperiencia', 'perfil');
    configurarCampoParoquia('perfilParoquia', 'campoOutraParoquia');
    RESTRICOES.forEach(([nome, campo, texto]) => configurarRestricaoSimNao(nome, campo, texto));
    aoEnviar('formPerfil', salvarMeuPerfil);
}
