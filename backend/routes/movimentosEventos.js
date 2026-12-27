const express = require('express');
const database = require('../config/database');
const { COLUNA_POR_TIPO } = require('../utils/acessoMovimentos');
const { registrarHistorico } = require('../utils/historico');
const { dataValida } = require('../utils/dataValida');
const { encerrarEvento } = require('../utils/encerramentoEvento');

const TABELA_POR_TIPO = { usuario: 'usuarios', externo: 'pessoas_externas' };
const PAPEIS = ['coordenador', 'equipista'];

// Montado dentro de /api/movimentos, só para o dirigente do movimento.
module.exports = function criarRotasEventos({ rota, filtroPessoasDoMembro }) {
  const router = express.Router();

  const carregarEvento = rota(async (req, res, next) => {
    const id = Number(req.params.id);
    req.evento = Number.isInteger(id) && id > 0 && await database.get(
      'SELECT id, nome, data_evento, data_termino, encerrado_em FROM movimento_eventos WHERE id = ? AND movimento = ?',
      [id, req.movimento]
    );
    if (!req.evento) return res.status(404).json({ erro: 'Evento não encontrado' });
    next();
  });

  router.get('/', rota(async (req, res) => {
    const eventos = await database.all(
      `SELECT id, nome, data_evento, data_termino, encerrado_em FROM movimento_eventos
       WHERE movimento = ? ORDER BY data_evento DESC, id DESC`,
      [req.movimento]
    );
    const escalados = await database.all(
      `SELECT ep.evento_id, ep.usuario_id, ep.pessoa_externa_id, ep.papel
       FROM movimento_evento_pessoas ep
       JOIN movimento_eventos e ON e.id = ep.evento_id
       WHERE e.movimento = ?`,
      [req.movimento]
    );
    res.json(eventos.map(evento => ({
      ...evento,
      escalados: escalados.filter(item => item.evento_id === evento.id).map(item => ({
        tipo: item.usuario_id ? 'usuario' : 'externo', id: item.usuario_id || item.pessoa_externa_id, papel: item.papel
      }))
    })));
  }));

  router.post('/', rota(async (req, res) => {
    const nome = String(req.body.nome || '').trim();
    const inicio = String(req.body.data_evento || '');
    const termino = String(req.body.data_termino || '');
    if (!nome || nome.length > 120) return res.status(400).json({ erro: 'Informe o nome do evento' });
    if (!dataValida(inicio) || !dataValida(termino)) return res.status(400).json({ erro: 'Data inválida' });
    if (termino < inicio) return res.status(400).json({ erro: 'A data de término não pode ser anterior à data do evento' });
    const { lastID } = await database.run(
      'INSERT INTO movimento_eventos (movimento, nome, data_evento, data_termino, criado_por) VALUES (?, ?, ?, ?, ?)',
      [req.movimento, nome, inicio, termino, req.membro.id]
    );
    await registrarHistorico(req.membro.id, 'evento_movimento_criado', { movimento: req.movimento, evento_id: lastID, nome });
    res.status(201).json({ id: lastID, nome, data_evento: inicio, data_termino: termino, encerrado_em: null, escalados: [] });
  }));

  // Todos do movimento voltam a ficar sem equipe e como equipistas. Sem confirmar, só mostra os números.
  router.post('/:id/encerrar', carregarEvento, rota(async (req, res) => {
    const resumo = !req.evento.encerrado_em && await encerrarEvento({
      movimento: req.movimento, evento: req.evento, autorId: req.membro.id, confirmar: req.body.confirmar === true
    });
    if (!resumo) return res.status(409).json({ erro: 'Este evento já foi encerrado' });
    res.json(resumo);
  }));

  router.put('/:id/escalacoes', carregarEvento, rota(async (req, res) => {
    if (req.evento.encerrado_em) return res.status(400).json({ erro: 'Este evento já foi encerrado' });
    const enviadas = Array.isArray(req.body.escalacoes) ? req.body.escalacoes : null;
    const listarIds = async tipo => {
      const filtro = filtroPessoasDoMembro(req, tipo);
      const linhas = await database.all(`SELECT p.id FROM ${TABELA_POR_TIPO[tipo]} p WHERE ${filtro.sql}`, filtro.params);
      return linhas.map(linha => `${tipo}:${linha.id}`);
    };
    const permitidas = new Set((await Promise.all(Object.keys(TABELA_POR_TIPO).map(listarIds))).flat());
    const chaves = (enviadas || []).map(item => `${item?.tipo}:${item?.id}`);
    const validas = enviadas && new Set(chaves).size === chaves.length
      && enviadas.every((item, i) => permitidas.has(chaves[i]) && PAPEIS.includes(item.papel));
    if (!validas) return res.status(400).json({ erro: 'A lista mudou ou tem dados inválidos. Abra a escala de novo' });

    await database.transaction(async () => {
      await database.run('DELETE FROM movimento_evento_pessoas WHERE evento_id = ?', [req.evento.id]);
      for (const tipo of Object.keys(TABELA_POR_TIPO)) {
        const itens = enviadas.filter(item => item.tipo === tipo);
        for (let i = 0; i < itens.length; i += 200) {
          const lote = itens.slice(i, i + 200);
          await database.run(
            `INSERT INTO movimento_evento_pessoas (evento_id, ${COLUNA_POR_TIPO[tipo]}, papel)
             VALUES ${lote.map(() => '(?, ?, ?)').join(', ')}`,
            lote.flatMap(item => [req.evento.id, item.id, item.papel])
          );
        }
      }
    });
    await registrarHistorico(req.membro.id, 'escala_evento_movimento_salva', {
      movimento: req.movimento, evento_id: req.evento.id, total: enviadas.length
    });
    res.json({ escalados: enviadas.map(({ tipo, id, papel }) => ({ tipo, id, papel })) });
  }));

  router.delete('/:id', carregarEvento, rota(async (req, res) => {
    await database.transaction(async () => {
      await database.run('DELETE FROM movimento_evento_pessoas WHERE evento_id = ?', [req.evento.id]);
      await database.run('DELETE FROM movimento_eventos WHERE id = ?', [req.evento.id]);
    });
    await registrarHistorico(req.membro.id, 'evento_movimento_excluido', { movimento: req.movimento, ...req.evento });
    res.json({ mensagem: 'Evento excluído' });
  }));

  return router;
};
