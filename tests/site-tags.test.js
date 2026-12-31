// The Google Tag Manager loader (public/site-tags.js) and the events (public/track.js), offline: nothing here contacts Google.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {environment,responseFor} from './helpers.js';
import {openPage} from './page-fixture.js';
import {handle,PAGE_POLICY} from '../server/worker.js';

const read=name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
const loader=await read('site-tags.js'),html=await read('index.html'),LIVE='https://tic-tac-toe.jevplay.games/';
function load(href,referrer=''){
  const scripts=[],window={};
  vm.runInNewContext(loader,{window,location:{href},document:{referrer,createElement:()=>({}),head:{append:s=>scripts.push(s.src)}},URL,URLSearchParams,Date});
  // Array.from: the loader pushes the arguments object, as gtag.js requires.
  return {scripts,layer:window.dataLayer&&JSON.parse(JSON.stringify(window.dataLayer.map(e=>e.length===undefined?e:Array.from(e))))};
}
test('the loader is in the head before every module and is the only place with the container id',async()=>{
  assert.ok(html.indexOf('<script src="/site-tags.js"></script>')>0&&html.indexOf('/site-tags.js')<html.indexOf('type="module"'));
  assert.equal(html.match(/GTM-|googletagmanager/g),null,'no inline snippet and no noscript frame');
  assert.equal(loader.match(/GTM-[A-Z0-9]+/g).length,1);
  for(const file of ['app.js','reports.js','track.js'])assert.doesNotMatch(await read(file),/GTM-/);
});
test('the loader runs on the live host only, and never for a Discord Activity',()=>{
  for(const href of ['http://127.0.0.1:8787/','https://tic-tac-typed.jevplay.games/','https://jevplay.games/','https://tic-tac-toe.jevplay.games.evil.example/','https://123.discordsays.com/?frame_id=1',LIVE+'?frame_id=1&instance_id=2'])
    assert.deepEqual(load(href),{scripts:[],layer:undefined},href);
  assert.deepEqual(load(LIVE).scripts,['https://www.googletagmanager.com/gtm.js?id=GTM-PK3C7KPB']);
});
test('consent defaults come first, then the cleaned address, then the container',()=>{
  const {layer}=load(LIVE+'?utm_source=x&launch=SECRET&utm_campaign=y#SECRET','https://ref.example/private?q=SECRET');
  assert.deepEqual(layer.map(e=>Array.isArray(e)?e.slice(0,2).map(v=>typeof v==='string'?v:'values').join(' '):Object.keys(e).join(' ')),
    ['consent default','consent default','set values','page_location page_referrer','gtm.start event']);
  for(const [,,values] of layer.slice(0,2))for(const ad of ['ad_storage','ad_user_data','ad_personalization'])assert.equal(values[ad],'denied');
  assert.equal(layer[0][2].analytics_storage,'granted');assert.equal(layer[0][2].region,undefined);
  assert.equal(layer[1][2].analytics_storage,'denied');assert.equal(new Set(layer[1][2].region).size,32);
  for(const code of ['DE','FR','IS','LI','NO','GB','CH'])assert.ok(layer[1][2].region.includes(code),code);
  const page={page_location:LIVE+'?utm_source=x&utm_campaign=y',page_referrer:'https://ref.example'};
  assert.deepEqual(layer[2],['set',page]);assert.deepEqual(layer[3],page);assert.doesNotMatch(JSON.stringify(layer),/SECRET|private/);
});
test('the referrer keeps its path only for this site',()=>{
  assert.equal(load(LIVE,LIVE+'x?launch=1#y').layer[3].page_referrer,LIVE+'x');
  assert.equal(load(LIVE,'https://jevplay.games/a?b=1').layer[3].page_referrer,'https://jevplay.games');
  assert.equal(load(LIVE).layer[3].page_referrer,'');
});
test('only pages outside Discord may load Google, and nothing inline is allowed',async t=>{
  const env=environment();t.after(()=>env.DB.close());
  const csp=async path=>(await handle(new Request(env.PUBLIC_ORIGIN+path),env)).headers.get('content-security-policy');
  const page=await csp('/');assert.equal(page,PAGE_POLICY);
  assert.match(page,/script-src 'self' https:\/\/www\.googletagmanager\.com;/);
  assert.match(page,/img-src 'self' data: https:\/\/www\.googletagmanager\.com https:\/\/\*\.google-analytics\.com;/);
  assert.match(page,/connect-src 'self' https:\/\/www\.googletagmanager\.com https:\/\/\*\.google-analytics\.com;/);
  assert.match(page,/frame-ancestors 'none'/);assert.doesNotMatch(page,/unsafe/);
  assert.doesNotMatch(await csp('/?frame_id=1'),/google/);assert.doesNotMatch(await csp('/api/me'),/google/);
});

// ---- Events: the real page script against the real Worker handler, with the provider stubbed. ----
const KEYS=['event','game_name','opponent','difficulty','ranked','result','method','content_type','content_id','export_format','results_count'];
const used=e=>Object.fromEntries(Object.entries(e).filter(([,v])=>v!==undefined));
const JEV={game_name:'tic-tac-toe',opponent:'jev',difficulty:'jev',ranked:false},START={event:'game_start',...JEV};
const finish=(result,game=JEV)=>({event:'game_finish',...game,result});
const JEV_KEY={TYPESAFE_API_KEY:'fixture',FETCH:async(_url,options)=>Response.json(responseFor(JSON.parse(options.body)))};
const settled=page=>page.until(()=>!page.document.body.classList.contains('busy')&&(!page.$('resign').hidden||!page.$('postgame').hidden),'a settled board');
async function player(t,{tags=true,overrides=JEV_KEY}={}){
  const env=environment(overrides),v={env,events:[],intercept:null,jar:{cookie:''},storage:new Map()};
  t.after(()=>{delete globalThis.dataLayer;env.DB.close();});
  if(tags)globalThis.dataLayer=v.events;else delete globalThis.dataLayer;
  const serve=async request=>await v.intercept?.(request)??handle(request,env);
  v.open=async(more={})=>{const page=await openPage({serve,origin:env.PUBLIC_ORIGIN,script:'app.js',jar:v.jar,storage:v.storage,...more});await settled(page);return page;};
  v.take=()=>{const all=v.events.splice(0);for(const e of all)assert.deepEqual(Object.keys(e),KEYS,'every push sets every key');return all.map(used);};
  v.free=page=>page.$('board').children.findIndex(c=>c.getAttribute('aria-label').endsWith(', empty'));
  v.move=async(page,cell=v.free(page))=>{await page.$('board').children[cell].click();await settled(page);};
  v.playOut=async page=>{while(page.$('postgame').hidden)await v.move(page);};
  v.fresh=async page=>{await page.$('new-game').click();await settled(page);};
  v.doc=async()=>JSON.parse((await env.DB.prepare('SELECT doc FROM matches ORDER BY created_at DESC,rowid DESC LIMIT 1').first()).doc);
  return v;
}

test('a server match reports one start at the first confirmed move and one finish, and a reload repeats neither',async t=>{
  const v=await player(t);let page=await v.open();
  assert.deepEqual(v.take(),[],'opening the page starts a match but nobody has played');
  await v.move(page,4);assert.deepEqual(v.take(),[START]);
  page=await v.open();assert.deepEqual(v.take(),[],'a resumed match does not start again');
  await v.playOut(page);const doc=await v.doc();assert.equal(doc.termination,'board');assert.deepEqual(v.take(),[finish(doc.outcome)]);
  page.$('replay-step').value='2';await page.fire(page.$('replay-step'),'input',{});await page.$('return-live').click();assert.deepEqual(v.take(),[],'a replay is not a game');
  page=await v.open();assert.deepEqual(v.take(),[],'a finished match does not finish again');
  await v.move(page,0);assert.deepEqual(v.take(),[START],'the next match is a new one');
});
test('a refused move reports nothing, and one accepted unseen is reported after the retry',async t=>{
  const v=await player(t),page=await v.open(),action=/actions$/;
  v.intercept=request=>action.test(request.url)?Response.json({error:'unavailable'},{status:503}):null;
  await v.move(page,4);assert.deepEqual(v.take(),[]);
  v.intercept=async request=>{if(!action.test(request.url))return null;v.intercept=null;await handle(request,v.env);throw new TypeError('Failed to fetch');};
  await v.move(page,4);assert.deepEqual(v.take(),[]);
  await page.$('reconnect').click();await settled(page);assert.deepEqual(v.take(),[START]);
});
test('resignation, the deadline and a void match have their own results, and a match never played has no finish',async t=>{
  const v=await player(t),page=await v.open();
  await page.$('resign').click();await settled(page);assert.equal((await v.doc()).termination,'resign');assert.deepEqual(v.take(),[]);
  await v.fresh(page);await v.move(page);await page.$('resign').click();await settled(page);assert.deepEqual(v.take(),[START,finish('resigned')]);
  await v.fresh(page);await v.move(page);await v.fresh(page);assert.deepEqual(v.take(),[START,finish('resigned')],'New game resigns the match in progress');
  await v.move(page);v.take();
  const doc=await v.doc();doc.expiresAt=Date.now()-1;await v.env.DB.prepare('UPDATE matches SET doc=?,expires_at=? WHERE id=?').bind(JSON.stringify(doc),doc.expiresAt,doc.id).run();
  await page.$('reconnect').click();await settled(page);assert.equal((await v.doc()).termination,'expired');assert.deepEqual(v.take(),[finish('expired')]);
  const {trackMatch}=await import('../public/track.js?void'),match={id:'v',status:'human_turn',config:{difficulty:'jev'},actions:[],rankedStarted:true};
  trackMatch(match,true);trackMatch({...match,actions:[{actor:'human'}]},true);trackMatch({...match,actions:[{actor:'human'}],status:'void',outcome:'win'},true);
  assert.deepEqual(v.take(),[{...START,ranked:true},finish('no_contest',{...JEV,ranked:true})]);
});
test('a server without a Jev key and browser practice are reported as local',async t=>{
  const LOCAL={...JEV,opponent:'local'},both=[{event:'game_start',...LOCAL},finish('resigned',LOCAL)];
  const v=await player(t,{overrides:{}});let page=await v.open();
  await v.move(page);await page.$('resign').click();await settled(page);assert.deepEqual(v.take(),both);
  v.intercept=()=>Response.json({error:'unavailable'},{status:503});page=await v.open({jar:{cookie:''},storage:new Map()});
  assert.equal(page.text('mode-badge'),'LOCAL PRACTICE');assert.deepEqual(v.take(),[]);
  await v.move(page);await page.$('resign').click();await settled(page);assert.deepEqual(v.take(),both);
});
test('a match open in two tabs is counted once',async t=>{
  const v=await player(t),page=await v.open();await v.move(page,4);assert.equal(v.take().length,1);
  const {id}=await v.doc(),{trackMatch}=await import('../public/track.js?tab=2'),other={id,config:{difficulty:'jev'},actions:[],status:'human_turn'},moved={...other,actions:[{actor:'human'}]};
  trackMatch(other,true);trackMatch(moved,true);assert.deepEqual(v.take(),[],'the other tab already reported the start');
  trackMatch({...moved,status:'complete',outcome:'loss',termination:'resign'},true);assert.deepEqual(v.take(),[finish('resigned')]);
  await page.$('resign').click();await settled(page);assert.deepEqual(v.take(),[],'and here the finish');
});
test('reports and exports: chosen by the player, once, with no value left over and no private data',async t=>{
  const v=await player(t),page=await v.open();await v.move(page);await page.$('resign').click();await settled(page);v.take();
  const report=content_id=>({event:'select_content',game_name:'tic-tac-toe',content_type:'report',content_id});
  const [play,reports]=['play','reports'].map(view=>page.document.querySelector(`[data-view="${view}"]`));
  await reports.click();await reports.click();await page.$('tab-matches').click();await page.$('tab-matches').click();
  await play.click();await reports.click();await page.fire(page.$('tab-matches'),'keydown',{key:'End'});await play.click();await page.$('open-log').click();
  assert.deepEqual(v.take(),['record','matches','matches','log','log'].map(report));
  const url=Object.getOwnPropertyDescriptor(URL,'createObjectURL');URL.createObjectURL=()=>'blob:test';
  try{await page.$('download-match').click();await page.$('download-moves').click();}finally{Object.defineProperty(URL,'createObjectURL',url);}
  assert.deepEqual(v.take(),['json','csv'].map(export_format=>({event:'export_data',game_name:'tic-tac-toe',export_format})));
});
test('a completed sign-in is reported once, and an abandoned one never',async t=>{
  const v=await player(t);let page=await v.open(),pending=null;await page.$('login').click();assert.equal(sessionStorage.getItem('jev-login-started'),'1');
  // Each opened page gets a new sessionStorage, so the mark is put back while /api/me is on its way.
  v.intercept=request=>{if(pending&&request.url.endsWith('/api/me')){sessionStorage.setItem('jev-login-started','1');pending=false;}return null;};
  pending=true;await v.open();assert.equal(sessionStorage.getItem('jev-login-started'),null);assert.deepEqual(v.take(),[],'returned as a guest');
  await v.env.DB.prepare("INSERT INTO users(id,discord_id,display_name,created_at,last_seen_at) VALUES('u1','223344556677889900','Player',1,1)").run();await v.env.DB.prepare("UPDATE sessions SET user_id='u1'").run();
  await v.open();assert.deepEqual(v.take(),[],'already signed in');
  pending=true;await v.open();assert.deepEqual(v.take(),[{event:'login',game_name:'tic-tac-toe',method:'Discord'}]);assert.equal(sessionStorage.getItem('jev-login-started'),null);
});
test('without the loader the page plays and nothing is recorded',async t=>{
  const v=await player(t,{tags:false}),page=await v.open();await v.move(page,4);assert.match(page.text('game-status'),/Your turn/);
  await page.$('login').click();assert.equal(globalThis.dataLayer,undefined);assert.equal(sessionStorage.getItem('jev-login-started'),null);assert.equal(v.storage.has('jev-counted'),false);
});
