const express = require('express');
const database = require('../config/database');
const { COLUNA_POR_TIPO } = require('../utils/acessoMovimentos');
const { registrarHistorico } = require('../utils/historico');
const { dataValida } = require('../utils/dataValida');

const PRESENCAS_VALIDAS = ['presente', 'falta', 'falta_justificada'];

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

// Montado dentro de /api/movimentos, já depois da verificação do membro.
module.exports = function criarRotasReunioes({ rota, obterConfiguracoesMovimento }) {
  const router = express.Router();

  const ehDirigente = req => req.membro.perfil === 'equipe_dirigente';

  // Coordenador cuida só das reuniões da própria equipe; as gerais são do dirigente.
  const podeGerenciar = (req, reuniao) => ehDirigente(req)
    || (req.membro.perfil === 'coordenador' && Boolean(req.membro.equipe) && reuniao.equipe === req.membro.equipe);

  const exigirGestor = (req, res, next) => (
    ehDirigente(req) || (req.membro.perfil === 'coordenador' && req.membro.equipe)
      ? next() : res.status(403).json({ erro: 'Acesso negado' })
  );

  const lerReuniaoDoMembro = async req => {
    if (!ehDirigente(req)) return lerReuniao({ ...req.body, equipe: req.membro.equipe }, [req.membro.equipe]);
    return lerReuniao(req.body, (await obterConfiguracoesMovimento(req.movimento)).equipes);
  };

  const carregarReuniao = rota(async (req, res, next) => {
    const id = Number(req.params.id);
    req.reuniao = Number.isInteger(id) && id > 0 && await database.get(
      'SELECT id, titulo, data, hora, local, equipe FROM movimento_reunioes WHERE id = ? AND movimento = ?',
      [id, req.movimento]
    );
    if (!req.reuniao || !podeGerenciar(req, req.reuniao)) return res.status(404).json({ erro: 'Reunião não encontrada' });
    next();
  });

  // Confirmados no movimento, da equipe da reunião ou de todas.
  async function listarChamada({ id, equipe }, movimento) {
    const buscar = (tabela, tipo) => database.all(
      `SELECT p.id, p.nome_completo, mp.equipe, pr.status AS presenca
       FROM movimento_participacoes mp
       JOIN ${tabela} p ON p.id = mp.${COLUNA_POR_TIPO[tipo]}
       LEFT JOIN movimento_presencas pr ON pr.${COLUNA_POR_TIPO[tipo]} = p.id AND pr.reuniao_id = ?
       WHERE mp.movimento = ? AND mp.status = 'confirmado' AND COALESCE(mp.lista_espera, 0) = 0 AND (? = '' OR mp.equipe = ?)`,
      [id, movimento, equipe, equipe]
    ).then(linhas => linhas.map(linha => ({
      ...linha, tipo, equipe: linha.equipe || '', presenca: linha.presenca || ''
    })));
    const listas = await Promise.all([buscar('usuarios', 'usuario'), buscar('pessoas_externas', 'externo')]);
    return listas.flat().sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, 'pt-BR'));
  }

  router.get('/', rota(async (req, res) => {
    const reunioes = await database.all(
      `SELECT r.id, r.titulo, r.data, r.hora, r.local, r.equipe, pr.status AS minha_presenca
       FROM movimento_reunioes r
       LEFT JOIN movimento_presencas pr ON pr.reuniao_id = r.id AND pr.usuario_id = ?
       WHERE r.movimento = ? AND (? = 1 OR r.equipe = '' OR r.equipe = ?)
       ORDER BY r.data DESC, r.hora DESC`,
      [req.membro.id, req.movimento, ehDirigente(req) ? 1 : 0, req.membro.equipe]
    );
    res.json(reunioes.map(reuniao => ({
      ...reuniao, minha_presenca: reuniao.minha_presenca || '', pode_gerenciar: podeGerenciar(req, reuniao)
    })));
  }));

  // Totais de cada pessoa nas chamadas deste movimento, para o acompanhamento do dirigente.
  router.get('/faltas', rota(async (req, res) => {
    if (!ehDirigente(req)) return res.status(403).json({ erro: 'Acesso negado' });
    const linhas = await database.all(
      `SELECT pr.usuario_id, pr.pessoa_externa_id, pr.status, COUNT(*) AS total
       FROM movimento_presencas pr
       JOIN movimento_reunioes r ON r.id = pr.reuniao_id
       WHERE r.movimento = ?
       GROUP BY pr.usuario_id, pr.pessoa_externa_id, pr.status`,
      [req.movimento]
    );
    const totais = new Map();
    const campos = { presente: 'presentes', falta: 'faltas', falta_justificada: 'justificadas' };
    for (const { usuario_id, pessoa_externa_id, status, total } of linhas) {
      const tipo = usuario_id ? 'usuario' : 'externo';
      const id = usuario_id || pessoa_externa_id;
      const pessoa = totais.get(`${tipo}:${id}`) || { tipo, id, presentes: 0, justificadas: 0, faltas: 0 };
      pessoa[campos[status]] = Number(total);
      totais.set(`${tipo}:${id}`, pessoa);
    }
    res.json([...totais.values()]);
  }));

  router.post('/', exigirGestor, rota(async (req, res) => {
    const { erro, reuniao } = await lerReuniaoDoMembro(req);
    if (erro) return res.status(400).json({ erro });
    const { lastID } = await database.run(
      `INSERT INTO movimento_reunioes (movimento, titulo, data, hora, local, equipe, criada_por)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.movimento, ...Object.values(reuniao), req.membro.id]
    );
    await registrarHistorico(req.membro.id, 'reuniao_movimento_criada', { movimento: req.movimento, reuniao_id: lastID, ...reuniao });
    res.status(201).json({ id: lastID, ...reuniao });
  }));

  router.put('/:id', carregarReuniao, rota(async (req, res) => {
    const { erro, reuniao } = await lerReuniaoDoMembro(req);
    if (erro) return res.status(400).json({ erro });
    await database.run(
      'UPDATE movimento_reunioes SET titulo = ?, data = ?, hora = ?, local = ?, equipe = ? WHERE id = ?',
      [...Object.values(reuniao), req.reuniao.id]
    );
    await registrarHistorico(req.membro.id, 'reuniao_movimento_editada', { movimento: req.movimento, antes: req.reuniao, depois: reuniao });
    res.json({ id: req.reuniao.id, ...reuniao });
  }));

  router.delete('/:id', carregarReuniao, rota(async (req, res) => {
    await database.transaction(async () => {
      await database.run('DELETE FROM movimento_presencas WHERE reuniao_id = ?', [req.reuniao.id]);
      await database.run('DELETE FROM movimento_reunioes WHERE id = ?', [req.reuniao.id]);
    });
    await registrarHistorico(req.membro.id, 'reuniao_movimento_excluida', { movimento: req.movimento, ...req.reuniao });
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
          [req.reuniao.id, id, presenca, req.membro.id]
        );
      }
    });
    res.json({ mensagem: 'Chamada salva' });
  }));

  return router;
};
