const { normalizarTelefoneCelular } = require('./telefone');
const { COLUNA_POR_TIPO } = require('./acessoMovimentos');

// Recebe DDMMAAAA. Data impossível conta como menor, para não dispensar a autorização.
function menorDeIdade(dataNascimento, hoje = new Date()) {
  const [, dia, mes, ano] = String(dataNascimento || '').match(/^(\d{2})(\d{2})(\d{4})$/)?.map(Number) || [];
  const data = new Date(ano, mes - 1, dia);
  if (data.getMonth() !== mes - 1 || data.getDate() !== dia) return true;
  return new Date(ano + 18, mes - 1, dia) > hoje;
}

function validarResponsavel(dados) {
  const nome = String(dados?.nome || '').trim().replace(/\s+/g, ' ').toUpperCase();
  const telefone = normalizarTelefoneCelular(dados?.telefone);
  if (!nome.includes(' ') || nome.length > 150) return { erro: 'Informe o nome completo do responsável' };
  if (!/^[1-9]{2}9\d{8}$/.test(telefone)) return { erro: 'Informe o telefone do responsável com DDD' };
  if (dados.autorizado !== true) return { erro: 'É necessária a autorização do responsável' };
  return { responsavel: { nome, telefone } };
}

async function salvarResponsavel(database, tipo, pessoaId, { nome, telefone }, registradoPor) {
  const coluna = COLUNA_POR_TIPO[tipo];
  await database.run(
    `INSERT INTO responsaveis (${coluna}, nome, telefone, registrado_por) VALUES (?, ?, ?, ?)
     ON CONFLICT (${coluna}) DO UPDATE SET nome = excluded.nome, telefone = excluded.telefone,
       registrado_por = excluded.registrado_por, autorizado_em = CURRENT_TIMESTAMP`,
    [pessoaId, nome, telefone, registradoPor]
  );
}

module.exports = { menorDeIdade, validarResponsavel, salvarResponsavel };
