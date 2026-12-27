const CDP = require('chrome-remote-interface');
const {spawn} = require('child_process');
const fs = require('fs');
const path = require('path');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root=path.resolve(__dirname,'..'), out=path.join(root,'docs','telas-coordenador');
const base=process.env.DEMO_BASE_URL || 'http://localhost:5000';
const viewportWidth=Number(process.env.DEMO_VIEWPORT_WIDTH || 1440);
const viewportHeight=Number(process.env.DEMO_VIEWPORT_HEIGHT || 1000);
fs.mkdirSync(out,{recursive:true});
const browser=spawn(edge,['--headless','--disable-gpu','--no-first-run','--remote-debugging-port=9223',`--window-size=${viewportWidth},${viewportHeight}`,`--user-data-dir=${path.join(out,'edge-profile')}`],{stdio:'ignore'});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function shot(Page,name){const x=await Page.captureScreenshot({format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(x.data,'base64'));}
async function evalJs(Runtime,expression){return Runtime.evaluate({expression,awaitPromise:true,returnByValue:true});}
(async()=>{try{
  await delay(2500); const client=await CDP({port:9223}); const {Page,Runtime,Emulation}=client; await Promise.all([Page.enable(),Runtime.enable()]); await Emulation.setDeviceMetricsOverride({width:viewportWidth,height:viewportHeight,deviceScaleFactor:1,mobile:viewportWidth <= 480});
  await Page.navigate({url:base+'/frontend/index.html'}); await Page.loadEventFired();
  const login=await evalJs(Runtime,`fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cpf:'52998224725',data_nascimento:'01011990'})}).then(r=>r.json())`);
  const data=login.result.value; if(!data?.token) throw new Error('Login local falhou: '+JSON.stringify(data));
  await evalJs(Runtime,`localStorage.setItem('token',${JSON.stringify(data.token)});localStorage.setItem('usuario',${JSON.stringify(JSON.stringify(data.usuario))});`);
  await Page.navigate({url:base+'/frontend/coordenador.html'}); await Page.loadEventFired(); await delay(3500);
  await shot(Page,'perfil');
  const tabs=[['pagamentos','#pagamentos'],['blusas','#blusas'],['proprio','#pagamentoProprio'],['confirmacoes','#confirmacoes'],['reunioes','#reunioes'],['almox','#solicitacaoAlmoxarifado']];
  for(const [name,sel] of tabs){await evalJs(Runtime,`bootstrap.Tab.getOrCreateInstance(document.querySelector('a[href="${sel}"]')).show()`);await delay(900);await shot(Page,name);}
  await evalJs(Runtime,`bootstrap.Tab.getOrCreateInstance(document.querySelector('a[href="#reunioes"]')).show()`);await delay(400);await evalJs(Runtime,`document.querySelector('.btn-abrir-chamada')?.click()`);await delay(900);await evalJs(Runtime,`document.querySelector('[id^="chamadaReuniao"]')?.scrollIntoView({block:'start'})`);await delay(300);await shot(Page,'chamada');
  // As duas telas especiais são capturadas da interface real com dados retornados localmente.
  await evalJs(Runtime,`document.getElementById('abaCarografoEscrita').classList.remove('d-none');document.getElementById('carografoEscrita').classList.remove('d-none');carografoEscritaCache=participantesEquipeCache;renderizarCarografoEscrita(carografoEscritaCache);bootstrap.Tab.getOrCreateInstance(document.querySelector('a[href="#carografoEscrita"]')).show()`);await delay(600);await shot(Page,'carografo');
  await evalJs(Runtime,`document.getElementById('abaRestricaoAlimentar').classList.remove('d-none');document.getElementById('restricaoAlimentar').classList.remove('d-none');restricoesAlimentaresCache=participantesEquipeCache.filter(x=>x.restricao_alimentar);renderizarRestricoesAlimentares();bootstrap.Tab.getOrCreateInstance(document.querySelector('a[href="#restricaoAlimentar"]')).show()`);await delay(600);await shot(Page,'restricoes');
  await client.close(); console.log('Capturas reais concluídas em '+out);
}finally{browser.kill();}})().catch(e=>{console.error(e);browser.kill();process.exit(1)});
