const MOTIVOS_IMPEDIMENTO_SERVIR = [
  'Separação do casal',
  'Não faz parte dos movimentos',
  'Não tem casamento na Igreja',
  'Outros'
];

function normalizarMotivosImpedimentoServir(motivosRecebidos, outroMotivoRecebido) {
  const motivos = Array.isArray(motivosRecebidos)
    ? motivosRecebidos.map(item => String(item || '').trim()).filter(Boolean)
    : [];
  const motivosValidos = motivos.filter(item => MOTIVOS_IMPEDIMENTO_SERVIR.includes(item));
  const motivosUnicos = Array.from(new Set(motivosValidos));
  const outroMotivo = String(outroMotivoRecebido || '').trim();

  if (!motivosUnicos.length) {
    return { erro: 'Selecione ao menos um motivo' };
  }

  if (motivosUnicos.includes('Outros') && !outroMotivo) {
    return { erro: 'Informe o motivo em Outros' };
  }

  return {
    dados: {
      motivos: motivosUnicos,
      outro: motivosUnicos.includes('Outros') ? outroMotivo : ''
    }
  };
}

module.exports = { normalizarMotivosImpedimentoServir };
