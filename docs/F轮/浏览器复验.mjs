// node docs/F轮/浏览器复验.mjs [待测项目根目录]；使用本机 Chrome、临时库与独立浏览器配置。
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createServer } from 'node:net';
import vm from 'node:vm';
const root=resolve(process.argv[2]||'.'), tmp=await mkdtemp(join(tmpdir(),'twofus-qa-'));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,ms=6500){const t=Date.now();while(Date.now()-t<ms){try{const x=await fn();if(x)return x}catch{}await wait(60)}throw Error('等待条件超时');}
async function port(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p}
const p=await port(), base=`http://127.0.0.1:${p}`, results=[];
const server=spawn(process.execPath,['server.js'],{cwd:root,env:{...process.env,PORT:String(p),HOST:'127.0.0.1',DATA_DIR:join(tmp,'store')},stdio:'ignore'});
const chrome=spawn(process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--remote-debugging-port=0','--disable-background-networking','--disable-background-timer-throttling','--disable-renderer-backgrounding',`--user-data-dir=${tmp}/browser`,'about:blank'],{stdio:'ignore'});
const record=(name,ok,evidence)=>{results.push({name,ok:Boolean(ok),evidence});console.log(JSON.stringify(results.at(-1)))};
try{
 await until(async()=>(await fetch(base+'/api/health')).ok);
 const debug=await until(async()=>(await readFile(tmp+'/browser/DevToolsActivePort','utf8')).split('\n')[0]);
 const cdp='http://127.0.0.1:'+debug;
 async function page(role,code){
  const {webSocketDebuggerUrl}=await(await fetch(cdp+'/json/new?about:blank',{method:'PUT'})).json();
  const ws=new WebSocket(webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
  let id=0;const pending=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){pending.get(m.id)(m);pending.delete(m.id)}};
  const cmd=(method,params={})=>new Promise((res,rej)=>{const i=++id;pending.set(i,m=>m.error?rej(Error(m.error.message)):res(m.result));ws.send(JSON.stringify({id:i,method,params}))});
  const js=async expression=>{const v=await cmd('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(v.exceptionDetails)throw Error(v.exceptionDetails.exception?.description||v.exceptionDetails.text);return v.result.value};
  await cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await cmd('Page.enable');await cmd('Page.navigate',{url:base+'/?r='+code});
  await until(()=>js(`(()=>{const q=s=>document.querySelector(s);if(q('#identityView')?.hidden===false)q('#identityChoices [data-me="${role}"]')?.click();return q('#mainView')?.hidden===false})()`)).catch(async e=>{throw Error(e.message+': '+await js(`location.href+' '+document.body.innerText.slice(0,240)`))});
  await js(`document.querySelector('#identitySwitch [data-me="${role}"]')?.click();document.querySelector('#tourSkip')?.click()`);
  js.shot=async name=>{if(!process.env.TWOFUS_QA_IMAGES)return;await mkdir(process.env.TWOFUS_QA_IMAGES,{recursive:true});await writeFile(join(process.env.TWOFUS_QA_IMAGES,name+'.png'),Buffer.from((await cmd('Page.captureScreenshot',{format:'png'})).data,'base64'))};
  return js;
 }
 const request=async(path,body)=>{const r=await fetch(base+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});if(!r.ok)throw Error(String(r.status));return r.json()};
 const {room:{code}}=await request('/api/rooms',{nameA:'小南',nameB:'小北'}),path='/api/rooms/'+code;
 const tasks=async()=>(await request(path)).room.tasks;
 const a=await page('a',code),b=await page('b',code);
 const fill=text=>`document.querySelector('#newTitle').value=${JSON.stringify(text)};document.querySelector('#newTitle').dispatchEvent(new Event('input',{bubbles:true}));`;
 const enter=compose=>`document.querySelector('#newTitle').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:${compose}}));`;
 const add=async(js,title)=>{await js(fill(title)+`document.querySelector('#addBtn').click()`);await until(()=>js(`!document.querySelector('#addBtn').disabled`))};
 await add(b,'另一人的独立采购'); await add(a,'自己的独立采购');await a(`document.querySelector('#refreshBtn').click()`);await wait(360);
 const both=await a(`Array.from(document.querySelectorAll('.task-list')).map(x=>x.innerText).join('|')`);
 record('交错写入后A可见双方任务',both.includes('另一人的独立采购')&&both.includes('自己的独立采购'),both);
 await a(fill('输入法选字')+enter(true));await wait(250);
 record('组合态回车不落库',!(await tasks()).some(t=>t.title==='输入法选字'),(await tasks()).map(t=>t.title));
 // 请求仍送至真实 HTTP 服务器；只人为延后前端收到响应的时间。
 await a(`window.realFetch=window.fetch.bind(window);window.fetch=async(...args)=>{const r=await realFetch(...args);if(args[1]?.method==='POST')await new Promise(ok=>setTimeout(ok,320));return r}`);
 await a(fill('只需添加一次')+enter(false)+enter(false)+fill('下一条草稿'));await until(()=>a(`!document.querySelector('#addBtn').disabled`));await wait(120);
 const n=(await tasks()).filter(t=>t.title==='只需添加一次').length,draft=await a(`document.querySelector('#newTitle').value`);
 record('连续回车只写一次',n===1,n);record('等待回包时的新草稿仍在',draft==='下一条草稿',draft);
 await a(`window.fetch=window.realFetch`);
 for(const [title,expected,due] of [['2032-02-29 16:20 复诊','复诊','2032-02-29T16:20'],['2月30日取件','2月30日取件',null],['订单 1234-5678','订单 1234-5678',null],['明天 27:80 开会','明天 27:80 开会',null],['上周一账单','上周一账单',null],['大后天出发','大后天出发',null],['明天 18: 取件','明天 18: 取件',null],['明天买菜 @小北 #家务','买菜','relative']]){
  await add(a,title);const t=(await tasks()).at(-1);let valid=t.title===expected;
  if(due==='relative')valid&&=t.owner==='b'&&t.tag==='家务'&&Boolean(t.dueAt);
  else if(due)valid&&=t.dueAt&&await a(`(d=>d.getFullYear()===2032&&d.getMonth()===1&&d.getDate()===29&&d.getHours()===16&&d.getMinutes()===20)(new Date(${JSON.stringify(t.dueAt)}))`);
  else valid&&=t.dueAt===null;
  record('录入：'+title,valid,{title:t.title,dueAt:t.dueAt,owner:t.owner,tag:t.tag});
 }
 const overdue=(await request(path+'/tasks',{title:'昨日未取药',dueAt:new Date(Date.now()-86400000).toISOString()})).task;
 await a(`document.querySelector('#refreshBtn').click()`);await until(()=>a(`document.querySelector('.task-list')?.parentElement.parentElement.innerText.includes('昨日未取药')||document.body.innerText.includes('昨日未取药')`));
 const pill=await a(`Array.from(document.querySelectorAll('.due-overdue')).at(-1)?.textContent`);
 record('逾期标签含到期时刻',/\d{2}:\d{2}/.test(pill),pill);
 await a(`document.querySelector('#reminderBtn').click()`);
 const footer=await a(`document.querySelector('#reminderFooter').innerText`);
 record('批量延后文案给出时间',/明天/.test(footer)&&/09:00|9点|九点/.test(footer),footer);
 await a.shot('提醒面板');
 await a(`document.querySelector('#reminderReadAll').click()`);
 const snoozed=await a(`(()=>{const s=JSON.parse(localStorage.getItem('twotodo.snooze.${code}'));let d=new Date(s[${JSON.stringify(overdue.id)}]),expected=new Date();expected.setDate(expected.getDate()+1);expected.setHours(9,0,0,0);return {correct:+d===+expected,empty:!document.querySelector('#reminderEmpty').hidden,until:d.toISOString()}})()`);
 snoozed.sharedDueUnchanged=(await tasks()).find(t=>t.id===overdue.id)?.dueAt===overdue.dueAt;
 record('真实站内延后至本机次日九点',snoozed.correct&&snoozed.empty&&snoozed.sharedDueUnchanged,snoozed);
 const layout=await a(`({viewport:innerWidth,width:document.documentElement.scrollWidth})`);record('390px页面无横向溢出',layout.width===390&&layout.viewport===390,layout);
 const latest=(await request(path)).room,light=await request(path+'?v='+latest.version);record('同版本仍返回轻量回包',light.unchanged===true&&!light.room,Object.keys(light));
 // 只冻结前端的日期，服务器继续使用真实时钟。
 await a(`window.RealDate=Date;window.Date=class extends RealDate{constructor(...v){super(...(v.length?v:[new RealDate(2026,11,13,12).getTime()]))} static now(){return new this().getTime()}}`);
 await add(a,'下周一买药');const dated=(await tasks()).at(-1);
 record('周日约下周一为次日',await a(`new Date(${JSON.stringify(dated.dueAt)}).toDateString()===new Date(2026,11,14).toDateString()`),dated.dueAt);await a(`window.Date=window.RealDate`);
 // 用真实 GET 捕获旧快照，分别在较新写入及切空间后放行回包。
 const hold=async()=>{await a(`window.fetch=async(u,o)=>{if(String(u).startsWith('${path}?')&&!window.got){const r=await realFetch('${path}');window.got=true;await new Promise(ok=>window.releaseOld=ok);return r}return realFetch(u,o)};window.got=false;document.querySelector('#refreshBtn').click()`);await until(()=>a(`window.got`))};
 await hold();await add(a,'刚记下的药量');await a(`window.releaseOld();window.fetch=window.realFetch`);await wait(120);
 record('迟到快照不回退同空间新任务',await a(`document.querySelector('#listArea').innerText.includes('刚记下的药量')`),'写入后放行先前的全量 GET');
 const second=(await request('/api/rooms',{nameA:'室友甲',nameB:'室友乙'})).room;
 await page('a',second.code); // 写入最近空间，使 A 标签能用真实切换按钮进入。
 await hold();await a(`document.querySelector('#settingsBtn').click();document.querySelector('[data-switch-space="${second.code}"]').click()`);
 await until(()=>a(`document.querySelector('#spaceName').textContent.includes('室友甲')`));
 await a(`window.releaseOld();window.fetch=window.realFetch`);await wait(140);
 const roomName=await a(`document.querySelector('#spaceName').textContent`);
 record('切换后旧空间快照不串入',roomName.includes('室友甲'),roomName);
 // 在 B 页提交旧空间任务，随后切到另一空间并输入完全相同的草稿。
 await b(`window.ordinaryFetch=window.fetch.bind(window);window.fetch=async(u,o)=>{let r=await ordinaryFetch(u,o);if(o?.method==='POST')await new Promise(ok=>window.releasePost=ok);return r};`+fill('同名草稿')+enter(false));
 await until(()=>b(`typeof window.releasePost==='function'`));
 await b(`document.querySelector('#settingsBtn').click();document.querySelector('[data-switch-space="${second.code}"]').click()`);
 await until(()=>b(`document.querySelector('#spaceName').textContent.includes('室友甲')`));
 await b(fill('同名草稿')+`window.releasePost();window.fetch=window.ordinaryFetch`);await wait(140);
 const preserved=await b(`({title:document.querySelector('#newTitle').value,list:document.querySelector('#listArea').innerText})`);
 record('跨空间同名草稿不被旧 POST 回包清掉',preserved.title==='同名草稿'&&!preserved.list.includes('同名草稿'),preserved);
 // 只模拟一次离线失败，重试恢复真实 HTTP。
 await b(`window.fetch=async(u,o)=>{if(o?.method==='POST')throw new TypeError('offline');return ordinaryFetch(u,o)};`+fill('断线后要重试')+enter(false));await wait(120);
 const retry=await b(`({enabled:!document.querySelector('#addBtn').disabled,title:document.querySelector('#newTitle').value})`);
 await b(`window.fetch=window.ordinaryFetch;`+enter(false));await until(()=>b(`!document.querySelector('#addBtn').disabled`));
 record('失败保留输入且可重试落库',retry.enabled&&retry.title==='断线后要重试'&&(await request('/api/rooms/'+second.code)).room.tasks.filter(t=>t.title===retry.title).length===1,retry);
 const c=await page('a',code);
 await c(`window.normal=fetch.bind(window);window.fetch=async(u,o)=>{if(String(u).startsWith('${path}?')){await new Promise(ok=>window.delayedGone=ok);return new Response(JSON.stringify({error:'模拟旧空间已注销'}),{status:410})}return normal(u,o)};document.querySelector('#refreshBtn').click()`);
 await until(()=>c(`typeof window.delayedGone==='function'`));await c(`document.querySelector('#settingsBtn').click();document.querySelector('[data-switch-space="${second.code}"]').click()`);
 await until(()=>c(`document.querySelector('#spaceName').textContent.includes('室友甲')`));await c(`window.delayedGone()`);await wait(150);
 const retained=await c(`({visible:!document.querySelector('#mainView').hidden,name:document.querySelector('#spaceName').textContent})`);
 record('旧空间迟到的410不把用户踢出新空间',retained.visible&&retained.name.includes('室友甲'),retained);
 // 加载实际 SW 文件，只替换系统窗口列表及通知点击事件。
 const sw=await readFile(join(root,'public/sw.js'),'utf8'),handlers={},actions=[];
 let clients=[];
 const self={location:new URL(base),addEventListener:(k,v)=>handlers[k]=v,clients:{matchAll:async()=>clients,openWindow:async url=>actions.push('open '+url)}};
 vm.runInNewContext(sw,{self,URL});
 const client=id=>({url:`${base}/?r=${id}`,focus:async()=>actions.push('focus '+id)});
 async function notification(windows){actions.length=0;clients=windows;let result;handlers.notificationclick({notification:{close(){},data:{code:'TARGET'}},waitUntil(p){result=p}});await result;return actions.join(',')}
 let action=await notification([client('OTHER'),client('TARGET')]);record('通知优先现有目标标签',action==='focus TARGET',action);
 action=await notification([client('OTHER')]);record('目标未开时另开目标空间',action==='open /?r=TARGET',action);
 console.log('通过 '+results.filter(r=>r.ok).length+' / '+results.length);if(results.some(r=>!r.ok))process.exitCode=1;
}finally{chrome.kill();server.kill();await wait(350);await rm(tmp,{recursive:true,force:true,maxRetries:4,retryDelay:200})}
