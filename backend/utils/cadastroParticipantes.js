const { extrairTelefonesContato, normalizarTelefoneCelular } = require('./telefone');

function normalizarNome(valor) {
  return String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().replace(/\s+/g, ' ').toUpperCase();
}

function mesmaPessoa(usuario, externo) {
  const cpfUsuario = String(usuario.cpf || '').replace(/\D/g, '');
  const cpfExterno = String(externo.cpf || '').replace(/\D/g, '');
  if (cpfUsuario && cpfExterno) return cpfUsuario === cpfExterno;

  const nome = normalizarNome(usuario.nome_completo);
  if (!nome || nome !== normalizarNome(externo.nome_completo)) return false;
  const telefones = extrairTelefonesContato(usuario.telefone).map(normalizarTelefoneCelular)
    .filter(telefone => /^\d{11}$/.test(telefone));
  return extrairTelefonesContato(externo.telefone).map(normalizarTelefoneCelular)
    .some(telefone => telefones.includes(telefone));
}

// Mantém os IDs e os históricos originais; apenas evita repetir um cadastro na lista.
function filtrarExternosJaCadastrados(usuarios, externos) {
  return externos.filter(externo => !usuarios.some(usuario => mesmaPessoa(usuario, externo)));
}

function reconciliarCadastrosRelatorio(usuarios, externos) {
  const resultado = usuarios.filter(usuario => usuario.status === 'confirmado'
    && String(usuario.equipe || '').trim()
    && normalizarNome(usuario.equipe) !== 'SEM EQUIPE')
    .map(usuario => ({ ...usuario, tipo_cadastro: 'usuario' }));
  for (const externo of externos) {
    const cadastrado = usuarios.find(usuario => mesmaPessoa(usuario, externo));
    if (!cadastrado) {
      resultado.push({ ...externo, tipo_cadastro: 'externo' });
      continue;
    }
    if (resultado.some(item => item.tipo_cadastro === 'usuario' && item.id === cadastrado.id)) continue;
    const equipe = normalizarNome(cadastrado.equipe);
    resultado.push({ ...externo, ...cadastrado,
      equipe: equipe && equipe !== 'SEM EQUIPE' ? cadastrado.equipe : externo.equipe,
      tipo_cadastro: 'usuario' });
  }
  return resultado;
}

module.exports = { filtrarExternosJaCadastrados, reconciliarCadastrosRelatorio };
