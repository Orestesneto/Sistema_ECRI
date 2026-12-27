const express = require('express');
const database = require('../config/database');
const { COLUNA_POR_TIPO } = require('../utils/acessoMovimentos');
const { registrarHistorico } = require('../utils/historico');

const PRESENCAS_VALIDAS = ['presente', 'falta', 'falta_justificada'];

function dataValida(valor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
  const data = new Date(`${valor}T00:00:00Z`);
  return !Number.isNaN(data.getTime()) && data.toISOString().startsWith(valor);
}

function lerReuniao(corpo, equipes) {
  const texto = campo => String(corpo[campo] || '').trim();
  const reuniao = {
    titulo: texto('titulo'), data: texto('data'), hora: texto('hora'), local: texto('local'), equipe: texto('equipe')
  };
  if (!reuniao.titulo || reuniao.titulo.length > 120) return { erro: 'Informe o assunto da reunião' };
  if (!dataValida(reuniao.data)) return { erro: 'Data inválida' };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(reuniao.hora)) return { erro: 'Horário inválido' };
  if (!reuniao.local || reuniao.local.length > 150) return { erro: 'Informe o local' };
  if (reuniao.equipe && !equipes.includes(reuniao.equipe)) return { erro: 'Equipe inválida' };
  return { reuniao };
}

// Montado dentro de /api/movimentos, já depois da verificação do dirigente.
module.exports = function criarRotasReunioes({ rota, obterConfiguracoesMovimento }) {
  const router = express.Router();

  const carregarReuniao = rota(async (req, res, next) => {
    const id = Number(req.params.id);
    req.reuniao = Number.isInteger(id) && id > 0 && await database.get(
      'SELECT id, titulo, data, hora, local, equipe FROM movimento_reunioes WHERE id = ? AND movimento = ?',
      [id, req.movimento]
    );
    if (!req.reuniao) return res.status(404).json({ erro: 'Reunião não encontrada' });
    next();
  });

  // Confirmados no movimento, da equipe da reunião ou de todas.
  async function listarChamada({ id, equipe }, movimento) {
    const buscar = (tabela, tipo) => database.all(
      `SELECT p.id, p.nome_completo, mp.equipe, pr.status AS presenca
       FROM movimento_participacoes mp
       JOIN ${tabela} p ON p.id = mp.${COLUNA_POR_TIPO[tipo]}
       LEFT JOIN movimento_presencas pr ON pr.${COLUNA_POR_TIPO[tipo]} = p.id AND pr.reuniao_id = ?
       WHERE mp.movimento = ? AND mp.status = 'confirmado' AND (? = '' OR mp.equipe = ?)`,
      [id, movimento, equipe, equipe]
    ).then(linhas => linhas.map(linha => ({
      ...linha, tipo, equipe: linha.equipe || '', presenca: linha.presenca || ''
    })));
    const listas = await Promise.all([buscar('usuarios', 'usuario'), buscar('pessoas_externas', 'externo')]);
    return listas.flat().sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, 'pt-BR'));
  }

  router.get('/', rota(async (req, res) => {
    res.json(await database.all(
      `SELECT id, titulo, data, hora, local, equipe FROM movimento_reunioes
       WHERE movimento = ? ORDER BY data DESC, hora DESC`,
      [req.movimento]
    ));
  }));

  router.post('/', rota(async (req, res) => {
    const { equipes } = await obterConfiguracoesMovimento(req.movimento);
    const { erro, reuniao } = lerReuniao(req.body, equipes);
    if (erro) return res.status(400).json({ erro });
    const { lastID } = await database.run(
      `INSERT INTO movimento_reunioes (movimento, titulo, data, hora, local, equipe, criada_por)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.movimento, ...Object.values(reuniao), req.dirigente.id]
    );
    await registrarHistorico(req.dirigente.id, 'reuniao_movimento_criada', { movimento: req.movimento, reuniao_id: lastID, ...reuniao });
    res.status(201).json({ id: lastID, ...reuniao });
  }));

  router.put('/:id', carregarReuniao, rota(async (req, res) => {
    const { equipes } = await obterConfiguracoesMovimento(req.movimento);
    const { erro, reuniao } = lerReuniao(req.body, equipes);
    if (erro) return res.status(400).json({ erro });
    await database.run(
      'UPDATE movimento_reunioes SET titulo = ?, data = ?, hora = ?, local = ?, equipe = ? WHERE id = ?',
      [...Object.values(reuniao), req.reuniao.id]
    );
    await registrarHistorico(req.dirigente.id, 'reuniao_movimento_editada', { movimento: req.movimento, antes: req.reuniao, depois: reuniao });
    res.json({ id: req.reuniao.id, ...reuniao });
  }));

  router.delete('/:id', carregarReuniao, rota(async (req, res) => {
    await database.transaction(async () => {
      await database.run('DELETE FROM movimento_presencas WHERE reuniao_id = ?', [req.reuniao.id]);
      await database.run('DELETE FROM movimento_reunioes WHERE id = ?', [req.reuniao.id]);
    });
    await registrarHistorico(req.dirigente.id, 'reuniao_movimento_excluida', { movimento: req.movimento, ...req.reuniao });
    res.json({ mensagem: 'Reunião excluída' });
  }));

  router.get('/:id/presencas', carregarReuniao, rota(async (req, res) => {
    res.json(await listarChamada(req.reuniao, req.movimento));
  }));

  router.put('/:id/presencas', carregarReuniao, rota(async (req, res) => {
    const enviadas = Array.isArray(req.body.presencas) ? req.body.presencas : [];
    const permitidas = new Set((await listarChamada(req.reuniao, req.movimento)).map(p => `${p.tipo}:${p.id}`));
    const validas = enviadas.length > 0 && enviadas.every(item => item && permitidas.has(`${item.tipo}:${item.id}`)
      && (item.presenca === '' || PRESENCAS_VALIDAS.includes(item.presenca)));
    if (!validas) return res.status(400).json({ erro: 'A lista mudou ou tem dados inválidos. Abra a chamada de novo' });

    await database.transaction(async () => {
      for (const { tipo, id, presenca } of enviadas) {
        const coluna = COLUNA_POR_TIPO[tipo];
        if (!presenca) {
          await database.run(`DELETE FROM movimento_presencas WHERE reuniao_id = ? AND ${coluna} = ?`, [req.reuniao.id, id]);
          continue;
        }
        await database.run(
          `INSERT INTO movimento_presencas (reuniao_id, ${coluna}, status, registrada_por) VALUES (?, ?, ?, ?)
           ON CONFLICT (reuniao_id, ${coluna}) DO UPDATE SET status = excluded.status, registrada_por = excluded.registrada_por`,
          [req.reuniao.id, id, presenca, req.dirigente.id]
        );
      }
    });
    res.json({ mensagem: 'Chamada salva' });
  }));

  return router;
};
