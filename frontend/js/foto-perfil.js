const FOTO_PERFIL_TIPOS_ACEITOS = ['image/jpeg', 'image/png', 'image/webp', 'image/heif', 'image/heic'];
const FOTO_PERFIL_EXTENSOES_ACEITAS = ['jpg', 'jpeg', 'png', 'webp', 'heif', 'heic'];
const FOTO_PERFIL_UPLOAD_MAX_BYTES = 3 * 1024 * 1024;
const FOTO_PERFIL_SALVA_MAX_BYTES = 40 * 1024;
const FOTO_PERFIL_DIMENSAO_MAXIMA = 320;

function fotoPerfilDentroDoLimiteUpload(arquivo) {
    return arquivo && arquivo.size <= FOTO_PERFIL_UPLOAD_MAX_BYTES;
}

function fotoPerfilTipoAceito(arquivo) {
    if (!arquivo) return false;
    const tipoAceito = FOTO_PERFIL_TIPOS_ACEITOS.includes(String(arquivo.type || '').toLowerCase());
    const extensao = String(arquivo.name || '').split('.').pop().toLowerCase();
    return tipoAceito || FOTO_PERFIL_EXTENSOES_ACEITAS.includes(extensao);
}

function fotoPerfilTamanhoBase64Bytes(dataUrl) {
    const base64 = String(dataUrl || '').split(',')[1] || '';
    return Math.ceil((base64.length * 3) / 4);
}

async function otimizarFotoPerfil(arquivo) {
    if (!fotoPerfilTipoAceito(arquivo)) {
        throw new Error('A foto deve ser JPG, JPEG, PNG, HEIF ou WEBP.');
    }

    if (!fotoPerfilDentroDoLimiteUpload(arquivo)) {
        throw new Error('A foto deve ter no maximo 3MB.');
    }

    const arquivoImagem = await prepararArquivoImagemFotoPerfil(arquivo);
    const imagem = await carregarImagemFotoPerfil(arquivoImagem);
    let canvas;
    try {
        canvas = criarCanvasFotoPerfilProporcional(imagem);
    } finally {
        if (typeof imagem.close === 'function') imagem.close();
    }

    const fotoComprimida = comprimirCanvasFotoPerfil(canvas);
    if (fotoComprimida) {
        return fotoComprimida;
    }

    return reduzirDimensoesFotoPerfil(canvas);
}

function fotoPerfilEhHeif(arquivo) {
    const tipo = String(arquivo?.type || '').toLowerCase();
    const extensao = String(arquivo?.name || '').split('.').pop().toLowerCase();
    return tipo === 'image/heif' || tipo === 'image/heic' || extensao === 'heif' || extensao === 'heic';
}

async function prepararArquivoImagemFotoPerfil(arquivo) {
    if (!fotoPerfilEhHeif(arquivo)) {
        return arquivo;
    }

    if (typeof window === 'undefined' || typeof window.heic2any !== 'function') {
        throw new Error('Nao foi possivel converter a foto HEIF neste navegador. Tente enviar JPG, PNG ou WEBP.');
    }

    try {
        const convertido = await window.heic2any({
            blob: arquivo,
            toType: 'image/jpeg',
            quality: 0.92
        });
        return Array.isArray(convertido) ? convertido[0] : convertido;
    } catch (err) {
        throw new Error('Nao foi possivel converter a foto HEIF. Tente enviar outra imagem.');
    }
}

async function carregarImagemFotoPerfil(arquivo) {
    try {
        return await carregarElementoImagemFotoPerfil(URL.createObjectURL(arquivo), true);
    } catch (err) {
        // Alguns seletores de fotos de celulares falham com URLs de objetos.
    }
    try {
        const dataUrl = await new Promise((resolve, reject) => {
            const leitor = new FileReader();
            leitor.onload = () => resolve(leitor.result);
            leitor.onerror = leitor.onabort = () => reject(new Error('Falha ao acessar o arquivo.'));
            leitor.readAsDataURL(arquivo);
        });
        return await carregarElementoImagemFotoPerfil(dataUrl);
    } catch (err) {
        // Tenta também o decodificador de bitmaps quando disponível.
    }
    if (typeof createImageBitmap === 'function') {
        try {
            return await createImageBitmap(arquivo);
        } catch (err) {
            // A orientação abaixo também atende arquivos inválidos ou inacessíveis.
        }
    }
    throw new Error('Não foi possível abrir esta foto neste aparelho. Baixe a foto para o celular e selecione novamente pela opção Arquivos. Se continuar, envie outra foto em JPG, PNG ou WEBP.');
}

function carregarElementoImagemFotoPerfil(url, revogar = false) {
    return new Promise((resolve, reject) => {
        const imagem = new Image();
        imagem.onload = () => {
            if (revogar) URL.revokeObjectURL(url);
            resolve(imagem);
        };
        imagem.onerror = () => {
            if (revogar) URL.revokeObjectURL(url);
            reject(new Error('Nao foi possivel ler a imagem selecionada.'));
        };
        imagem.src = url;
    });
}

function criarCanvasFotoPerfilProporcional(imagem, limite = FOTO_PERFIL_DIMENSAO_MAXIMA) {
    const { largura, altura } = calcularDimensoesFotoPerfil(imagem.width, imagem.height, limite);
    const canvas = document.createElement('canvas');
    canvas.width = largura;
    canvas.height = altura;
    canvas.getContext('2d').drawImage(imagem, 0, 0, largura, altura);

    return canvas;
}

function calcularDimensoesFotoPerfil(larguraOriginal, alturaOriginal, limite) {
    const maiorLado = Math.max(larguraOriginal, alturaOriginal);
    if (maiorLado <= limite) {
        return { largura: larguraOriginal, altura: alturaOriginal };
    }

    const escala = limite / maiorLado;
    return {
        largura: Math.max(1, Math.round(larguraOriginal * escala)),
        altura: Math.max(1, Math.round(alturaOriginal * escala))
    };
}

function comprimirCanvasFotoPerfil(canvas) {
    const formatos = [
        { tipo: 'image/webp', qualidades: [0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.5, 0.42, 0.34] },
        { tipo: 'image/jpeg', qualidades: [0.86, 0.78, 0.7, 0.62, 0.54, 0.46, 0.38, 0.3, 0.22] }
    ];

    for (const formato of formatos) {
        const dataUrl = comprimirCanvasNoFormato(canvas, formato.tipo, formato.qualidades);
        if (dataUrl) {
            return dataUrl;
        }
    }

    return null;
}

function comprimirCanvasNoFormato(canvas, tipo, qualidades) {
    for (const qualidade of qualidades) {
        const dataUrl = canvas.toDataURL(tipo, qualidade);
        if (dataUrl.startsWith(`data:${tipo}`) && fotoPerfilTamanhoBase64Bytes(dataUrl) <= FOTO_PERFIL_SALVA_MAX_BYTES) {
            return dataUrl;
        }
    }

    return null;
}

function reduzirDimensoesFotoPerfil(canvasOriginal) {
    let largura = canvasOriginal.width;
    let altura = canvasOriginal.height;

    for (let tentativa = 0; tentativa < 8; tentativa += 1) {
        largura = Math.max(120, Math.round(largura * 0.82));
        altura = Math.max(120, Math.round(altura * 0.82));

        const canvas = document.createElement('canvas');
        canvas.width = largura;
        canvas.height = altura;
        canvas.getContext('2d').drawImage(canvasOriginal, 0, 0, largura, altura);

        const fotoComprimida = comprimirCanvasFotoPerfil(canvas);
        if (fotoComprimida) {
            return fotoComprimida;
        }
    }

    throw new Error('Nao foi possivel compactar a foto para ate 40960 bytes. Selecione outra imagem.');
}
