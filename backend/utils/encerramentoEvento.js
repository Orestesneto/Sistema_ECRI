const database = require('../config/database');
const { COLUNA_POR_TIPO } = require('./acessoMovimentos');
const { filtrarExternosJaCadastrados } = require('./cadastroParticipantes');
const { registrarHistorico } = require('./historico');

const TIPOS = ['usuario', 'externo'];
const TABELA_POR_TIPO = { usuario: 'usuarios', externo: 'pessoas_externas' };
const TAMANHO_LOTE = 200;

const comEquipe = coluna => `COALESCE(UPPER(TRIM(${coluna})), '') NOT IN ('', 'SEM EQUIPE', 'EQUIPE DIRIGENTE')`;

async function emLotes(itens, acao) {
  for (let i = 0; i < itens.length; i += TAMANHO_LOTE) {
    const lote = itens.slice(i, i + TAMANHO_LOTE);
    await acao(lote, lote.map(() => '?').join(', '));
  }
}

// No ECRI a equipe fica no próprio cadastro; nos demais, em movimento_participacoes.
const ECRI = {
  tabelaEventos: 'eventos',
  // Quem já foi escalado para outro evento ainda aberto fica como está.
  listar: (tipo, eventoId) => database.all(
    `SELECT id, nome_completo, telefone, cpf, equipe, perfil, status, lista_espera
     FROM ${TABELA_POR_TIPO[tipo]}
     WHERE (${comEquipe('equipe')} OR perfil = 'coordenador')
       AND (evento_id IS NULL OR evento_id NOT IN (SELECT id FROM eventos WHERE encerrado_em IS NULL AND id <> ?))`,
    [eventoId]
  ),
  liberar: (tipo, ids, marcadores) => database.run(
    `UPDATE ${TABELA_POR_TIPO[tipo]} SET equipe = 'SEM EQUIPE', evento_id = NULL,
       perfil = CASE WHEN perfil = 'coordenador' THEN '${tipo === 'usuario' ? 'equipista' : 'sem_cadastro'}' ELSE perfil END
     WHERE id IN (${marcadores})`,
    ids
  )
};

const criarMovimento = movimento => ({
  tabelaEventos: 'movimento_eventos',
  listar: tipo => database.all(
    `SELECT p.id, p.nome_completo, p.telefone, p.cpf, mp.equipe, mp.perfil, mp.coordena, mp.status, mp.lista_espera
     FROM movimento_participacoes mp
     JOIN ${TABELA_POR_TIPO[tipo]} p ON p.id = mp.${COLUNA_POR_TIPO[tipo]}
     WHERE mp.movimento = ? AND (${comEquipe('mp.equipe')} OR mp.perfil = 'coordenador')`,
    [movimento]
  ),
  liberar: (tipo, ids, marcadores) => database.run(
    `UPDATE movimento_participacoes SET equipe = '', coordena = 0,
       perfil = CASE WHEN perfil = 'coordenador' THEN 'equipista' ELSE perfil END
     WHERE movimento = ? AND ${COLUNA_POR_TIPO[tipo]} IN (${marcadores})`,
    [movimento, ...ids]
  )
});

async function listarAfetados(area, eventoId) {
  const [usuarios, externos, cadastrados] = await Promise.all([
    area.listar('usuario', eventoId), area.listar('externo', eventoId),
    database.all('SELECT id, nome_completo, telefone, cpf FROM usuarios')
  ]);
  const contados = new Set(filtrarExternosJaCadastrados(cadastrados, externos).map(pessoa => pessoa.id));
  const formatar = tipo => pessoa => ({
    ...pessoa, tipo,
    // Quem se cadastrou depois tem dois registros: conta uma vez só.
    repetida: tipo === 'externo' && !contados.has(pessoa.id),
    papel: pessoa.perfil === 'coordenador' || Number(pessoa.coordena) ? 'coordenador' : 'equipista'
  });
  return [...usuarios.map(formatar('usuario')), ...externos.map(formatar('externo'))];
}

const semEquipe = equipe => ['', 'SEM EQUIPE', 'EQUIPE DIRIGENTE'].includes(String(equipe || '').trim().toUpperCase());
// Só vai para o histórico quem confirmou e estava de fato em uma equipe.
const serviu = pessoa => !pessoa.repetida && pessoa.status === 'confirmado' && !Number(pessoa.lista_espera) && !semEquipe(pessoa.equipe);

function resumir(pessoas) {
  return { total: pessoas.filter(pessoa => !pessoa.repetida).length, no_historico: pessoas.filter(serviu).length };
}

// Sem "confirmar", devolve só os números para a pessoa conferir antes.
async function encerrarEvento({ movimento, evento, autorId, confirmar }) {
  const area = movimento === 'ECRI' ? ECRI : criarMovimento(movimento);
  if (!confirmar) return resumir(await listarAfetados(area, evento.id));

  return database.transaction(async () => {
    const { changes } = await database.run(
      `UPDATE ${area.tabelaEventos} SET encerrado_em = CURRENT_TIMESTAMP WHERE id = ? AND encerrado_em IS NULL`, [evento.id]
    );
    if (!changes) return null;

    const pessoas = await listarAfetados(area, evento.id);
    for (const tipo of TIPOS) {
      const doTipo = pessoas.filter(pessoa => pessoa.tipo === tipo);
      await emLotes(doTipo.filter(serviu), lote => database.run(
        `INSERT INTO historico_servicos (${COLUNA_POR_TIPO[tipo]}, movimento, evento_id, evento_nome, equipe, papel)
         VALUES ${lote.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
        lote.flatMap(pessoa => [pessoa.id, movimento, evento.id, evento.nome, pessoa.equipe, pessoa.papel])
      ));
      await emLotes(doTipo.map(pessoa => pessoa.id), (ids, marcadores) => area.liberar(tipo, ids, marcadores));
    }
    const resumo = resumir(pessoas);
    // Guarda como cada um estava, para ser possível conferir ou desfazer.
    await registrarHistorico(autorId, 'evento_encerrado', {
      movimento, evento_id: evento.id, nome: evento.nome, ...resumo,
      antes: pessoas.map(({ tipo, id, equipe, perfil, coordena }) => ({ tipo, id, equipe, perfil, coordena: Number(coordena || 0) }))
    }, { obrigatorio: true });
    return resumo;
  });
}

// "ECRI 2026 - Boa Ação". As equipes são gravadas sem acento.
async function listarServicos(tipo, pessoaId) {
  const linhas = await database.all(
    `SELECT evento_nome, equipe, papel FROM historico_servicos WHERE ${COLUNA_POR_TIPO[tipo]} = ? ORDER BY id DESC`, [pessoaId]
  );
  return linhas.map(({ evento_nome: evento, equipe, papel }) => (
    `${evento} - ${equipe.replace(/cao\b/g, 'ção')}${papel === 'coordenador' ? ' (Coordenador)' : ''}`
  ));
}

module.exports = { encerrarEvento, listarServicos };
