async function obterConfiguracao(database, chave, valorPadrao = '') {
  const registro = await database.get('SELECT valor FROM configuracoes WHERE chave = ?', [chave]);
  return registro ? registro.valor : valorPadrao;
}

async function salvarConfiguracao(database, chave, valor) {
  await database.run(
    `INSERT INTO configuracoes (chave, valor, data_atualizacao)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, data_atualizacao = CURRENT_TIMESTAMP`,
    [chave, String(valor)]
  );
}

async function pedidosBlusaBloqueados(database) {
  return (await obterConfiguracao(database, 'parar_pedidos_blusa', 'false')) === 'true';
}

async function pagamentosMercadoPagoBloqueados(database) {
  return (await obterConfiguracao(database, 'parar_pagamentos_mercado_pago', 'false')) === 'true';
}

// Movimentos cujo dirigente parou de receber novos cadastros.
async function listarMovimentosEncerrados(database) {
  const linhas = await database.all(
    "SELECT chave FROM configuracoes WHERE valor = 'true' AND chave IN ('ECC:parar_novos_cadastros', 'EC:parar_novos_cadastros', 'EJC:parar_novos_cadastros', 'EAC:parar_novos_cadastros')"
  );
  return linhas.map(({ chave }) => chave.split(':')[0]);
}

module.exports = {
  listarMovimentosEncerrados,
  obterConfiguracao,
  salvarConfiguracao,
  pedidosBlusaBloqueados,
  pagamentosMercadoPagoBloqueados
};
