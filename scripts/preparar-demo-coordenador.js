const path = require('path');
const bcrypt = require('bcryptjs');
process.env.DATABASE = process.env.DATABASE || path.join(__dirname, '..', 'docs', 'demo-coordenador.db');
process.env.INITIAL_DIRIGENTE_CPF = '11111111111';
process.env.INITIAL_DIRIGENTE_SENHA = '01012000';
const db = require('../backend/config/database');

async function upsertUser(u) {
  const hash = await bcrypt.hash(u.nascimento, 10);
  const found = await db.get('SELECT id FROM usuarios WHERE cpf = ?', [u.cpf]);
  const values=[u.email,hash,u.nome,u.cracha,u.telefone,u.paroquia,u.cpf,u.nascimento,u.ano,u.toca,u.instrumentos,u.canta,JSON.stringify(u.equipes||[]),u.movimento,u.perfil,u.status,u.equipe,u.restricao_medica||'',u.restricao_alimentar||'',u.restricao_medicacao||''];
  if(found){
    await db.run(`UPDATE usuarios SET email=?,senha=?,nome_completo=?,nome_cracha=?,telefone=?,paroquia=?,cpf=?,data_nascimento=?,ano_encontro=?,toca_instrumento=?,instrumentos=?,canta=?,equipes_servidas=?,movimento_origem=?,perfil=?,status=?,equipe=?,restricao_medica=?,restricao_alimentar=?,restricao_medicacao=?,lista_espera=0 WHERE id=?`,[...values,found.id]); return found.id;
  }
  const r=await db.run(`INSERT INTO usuarios (email,senha,nome_completo,nome_cracha,telefone,paroquia,cpf,data_nascimento,ano_encontro,toca_instrumento,instrumentos,canta,equipes_servidas,movimento_origem,perfil,status,equipe,restricao_medica,restricao_alimentar,restricao_medicacao,lista_espera) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`,values); return r.lastID||r.id;
}

(async()=>{
  await db.initDb();
  const base={paroquia:'NOSSA SENHORA DA GUIA',ano:'2024',toca:'nao',instrumentos:'',canta:'nao',movimento:'ECRI',status:'confirmado',equipe:'Acolhida'};
  const coord=await upsertUser({...base,cpf:'52998224725',nascimento:'01011990',email:'mariana.coordenadora@exemplo.com',nome:'Mariana Souza',cracha:'MARIANA',telefone:'(83) 99999-0000',perfil:'coordenador',restricao_alimentar:'Intolerância à lactose',equipes:['Acolhida','Ranguinho']});
  const ana=await upsertUser({...base,cpf:'52998224741',nascimento:'02021991',email:'ana.lima@exemplo.com',nome:'Ana Lima',cracha:'ANA',telefone:'(83) 99999-1111',perfil:'equipista'});
  const bruno=await upsertUser({...base,cpf:'52998224768',nascimento:'03031992',email:'bruno.alves@exemplo.com',nome:'Bruno Alves',cracha:'BRUNO',telefone:'(83) 98888-2222',perfil:'equipista',paroquia:'SAO PEDRO E SAO PAULO',toca:'sim',instrumentos:'Violão'});
  const carla=await upsertUser({...base,cpf:'52998224784',nascimento:'04041993',email:'carla.melo@exemplo.com',nome:'Carla Melo',cracha:'CARLA',telefone:'(83) 97777-3333',perfil:'equipista',restricao_alimentar:'Vegetariana'});
  await db.run("INSERT OR REPLACE INTO configuracoes (chave,valor) VALUES ('reuniao_entrega_pastas','true')");
  await db.run("INSERT OR REPLACE INTO configuracoes (chave,valor) VALUES ('pedidos_blusa_encerrados','false')");
  await db.run("DELETE FROM pagamentos WHERE usuario_id IN (?,?,?,?)",[coord,ana,bruno,carla]);
  await db.run("INSERT INTO pagamentos (usuario_id,tipo,valor,status,forma_pagamento) VALUES (?,'taxa',60,'confirmado','pix'),(?,'taxa',60,'pendente',NULL),(?,'taxa',60,'confirmado','dinheiro'),(?,'taxa',60,'pendente',NULL)",[ana,bruno,carla,coord]);
  await db.run("DELETE FROM solicitacoes_blusa WHERE usuario_id IN (?,?,?,?)",[coord,ana,bruno,carla]);
  await db.run("INSERT INTO solicitacoes_blusa (usuario_id,tamanho,valor,status,forma_pagamento) VALUES (?,'M Babylook',35,'confirmado','pix'),(?,'G Unisex',35,'pendente',NULL),(?,'G Babylook',35,'pendente',NULL)",[ana,bruno,coord]);
  await db.run("DELETE FROM reunioes WHERE criada_por=?",[coord]);
  const rr=await db.run("INSERT INTO reunioes (criada_por,titulo,descricao,data_reuniao,horario_inicio,local,status) VALUES (?,'Reunião da Equipe Acolhida','Organização do encontro','2026-09-12','19:30','Salão paroquial','agendada')",[coord]);
  await db.run("DELETE FROM almoxarifado_itens");
  await db.run("INSERT INTO almoxarifado_itens (nome,categoria,unidade,estoque_total,estoque_disponivel,estoque_minimo,ativo,criado_por) VALUES ('Caixa térmica','Apoio','unidade',4,4,0,1,?),('Extensão elétrica','Elétrica','unidade',8,8,1,1,?)",[coord,coord]);
  console.log(JSON.stringify({database:process.env.DATABASE,coordenador:coord,reuniao:rr.lastID||rr.id}));
})().catch(e=>{console.error(e);process.exit(1)});
