import test from 'node:test';
import assert from 'node:assert/strict';
import {environment} from './helpers.js';
import {openPage} from './page-fixture.js';
import {handle} from '../server/worker.js';
import {responseFor} from './helpers.js';

const setup=(t,overrides={})=>{const env=environment(overrides);t.after(()=>env.DB.close());return env;};
const open=(env,options={})=>openPage({serve:request=>handle(request,env),origin:env.PUBLIC_ORIGIN,script:'app.js',...options});
const count=async(env,where='1=1')=>(await env.DB.prepare(`SELECT COUNT(*) AS n FROM matches WHERE ${where}`).first()).n;
const playable=page=>page.until(()=>/Your turn/.test(page.text('game-status'))&&!page.document.body.classList.contains('busy'),'a playable board');
const marks=page=>page.$('board').children.map(c=>c.getAttribute('aria-label').split(', ')[1]).filter(v=>v!=='empty').length;
async function firstMove(page,cell=4){const before=marks(page);await page.$('board').children[cell].click();await page.until(()=>marks(page)>before+1,'the opponent to answer');await playable(page);}
const signIn=async(env,jar)=>{
  await env.DB.prepare("INSERT INTO users(id,discord_id,display_name,created_at,last_seen_at) VALUES('u1','223344556677889900','Player',1,1)").run();
  await env.DB.prepare("UPDATE sessions SET user_id='u1'").run();return jar;
};
const outage=env=>{const state={down:true};return {state,serve:request=>state.down?Response.json({error:'unavailable'},{status:503}):handle(request,env)};};

test('a clean guest opens the page and the first tap is a move: one casual match, no Start click, no provider call before it',async t=>{
  let provider=0;const env=setup(t,{TYPESAFE_API_KEY:'fixture',FETCH:async(_url,options)=>{provider++;return Response.json(responseFor(JSON.parse(options.body)));}});
  const page=await open(env);await playable(page);
  assert.equal(await count(env),1);assert.equal(await count(env,'ranked_started=1'),0);assert.equal(provider,0);assert.equal(page.text('opponent-name'),'Jev');
  await firstMove(page);assert.equal(provider,1);assert.equal(await count(env),1);
});
test('a reload resumes the same match and never resigns or duplicates it',async t=>{
  const env=setup(t),first=await open(env);await playable(first);await firstMove(first);
  const page=await open(env,{jar:first.jar,storage:first.storage});await playable(page);
  assert.equal(marks(page),2);assert.equal(page.sent('POST',/matches/).length,0);assert.equal(await count(env),1);
});
test('opening the page while signed in never starts a ranked match; ticking Ranked and New game does',async t=>{
  const env=setup(t,{TYPESAFE_API_KEY:'fixture'}),guest=await open(env);await playable(guest);
  await env.DB.prepare('DELETE FROM matches').run();await signIn(env);
  const page=await open(env,{jar:guest.jar,storage:guest.storage});await playable(page);
  assert.equal(page.text('identity-name'),'Player');assert.equal(await count(env),1);assert.equal(await count(env,'ranked_started=1'),0,'an unattended page must not cost a ranked loss');
  assert.equal(page.text('mode-badge'),'CASUAL PLAY');assert.equal(page.$('ranked').checked,false);assert.equal(page.$('ranked').disabled,false,'Ranked can be chosen for the next game');
  page.$('ranked').checked=true;await page.$('new-game').click();await page.until(()=>page.text('mode-badge')==='RANKED MATCH','the ranked match');
  assert.equal(await count(env,"ranked_started=1 AND status='human_turn'"),1);assert.equal(page.$('ranked').disabled,true);
});
test('a first visit while the service is down gets a labelled practice board, and Retry reaches the service',async t=>{
  const env=setup(t,{TYPESAFE_API_KEY:'fixture'}),{state,serve}=outage(env),page=await open(env,{serve});await playable(page);
  assert.equal(page.text('mode-badge'),'LOCAL PRACTICE');assert.equal(page.text('opponent-name'),'Local oracle');assert.match(page.text('notice'),/not Jev/);
  await firstMove(page);assert.equal(page.sent('POST',/./).length,0,'practice sends nothing');assert.equal(await count(env),0);
  assert.equal(page.$('boot-actions').hidden,false);assert.equal(page.$('boot-local').hidden,true);
  await page.$('boot-retry').click();await playable(page);assert.equal(marks(page),2,'a failed Retry keeps the practice board');assert.equal(page.text('mode-badge'),'LOCAL PRACTICE');
  state.down=false;await page.$('boot-retry').click();await page.until(()=>page.text('opponent-name')==='Jev','the real match');await playable(page);
  assert.equal(marks(page),0);assert.equal(page.$('notice').textContent.includes('not Jev'),false);assert.equal(page.$('boot-actions').hidden,true);
  assert.equal(await count(env),1);assert.equal(await count(env,'ranked_started=1'),0);
});
test('a browser still counts as a first visit after an outage, until it has reached the service once',async t=>{
  const env=setup(t),{state,serve}=outage(env),first=await open(env,{serve});await playable(first);
  const again=await open(env,{serve,jar:first.jar,storage:first.storage});await playable(again);assert.equal(again.text('mode-badge'),'LOCAL PRACTICE');
  state.down=false;const reached=await open(env,{serve,jar:first.jar,storage:first.storage});await playable(reached);await firstMove(reached);
  state.down=true;const returning=await open(env,{serve,jar:first.jar,storage:first.storage});
  await returning.until(()=>!returning.$('boot-actions').hidden,'the error state');
  assert.notEqual(returning.text('mode-badge'),'LOCAL PRACTICE');assert.equal(returning.$('boot-local').hidden,false,'practice stays an explicit choice');assert.equal(marks(returning),0);
  state.down=false;await returning.$('boot-retry').click();await playable(returning);assert.equal(marks(returning),2,'the saved match is back');assert.equal(await count(env),1);
});
test('a browser from an older release, or one whose storage cannot be read, is never treated as a first visit',async t=>{
  const env=setup(t),{serve}=outage(env);
  const older=await open(env,{serve,storage:new Map([['jev-preferences','{"difficulty":"jev","humanMark":"X","analysis":true}']])});
  await older.until(()=>!older.$('boot-actions').hidden,'the error state');assert.notEqual(older.text('mode-badge'),'LOCAL PRACTICE');
  const broken={get(){throw new Error('denied');},set(){throw new Error('denied');}};
  const blocked=await open(env,{serve,storage:broken});await blocked.until(()=>!blocked.$('boot-actions').hidden,'the error state');assert.notEqual(blocked.text('mode-badge'),'LOCAL PRACTICE');
});
test('a failed create is ambiguous, so it shows Retry and never practice by itself',async t=>{
  const env=setup(t);let failing=true;
  const page=await open(env,{serve:request=>failing&&request.method==='POST'?Response.json({error:'unavailable'},{status:503}):handle(request,env)});
  await page.until(()=>!page.$('boot-actions').hidden,'the error state');assert.notEqual(page.text('mode-badge'),'LOCAL PRACTICE');
  failing=false;await page.$('boot-retry').click();await playable(page);assert.equal(await count(env),1);
  const ids=page.sent('POST',/matches$/).map(r=>r.body.requestId);assert.equal(new Set(ids).size,1);
});
test('a Discord handshake that never answers holds the game for ten seconds at most, and a late answer changes nothing',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});let answer,authorized=0,asked=false;
  globalThis.discordStub=()=>({ready:()=>{asked=true;return new Promise(r=>{answer=r;});},commands:{authorize:async()=>{authorized++;return {code:'late'};}}});
  const env=setup(t,{DISCORD_APPLICATION_ID:'123456789012345678',DISCORD_CLIENT_SECRET:'fixture'}),page=await open(env,{search:'?frame_id=1&instance_id=2&platform=desktop'});
  await page.until(()=>asked,'the handshake');assert.equal(await count(env),0);
  t.mock.timers.tick(10000);await playable(page);assert.match(page.text('notice'),/Discord did not respond/);
  await firstMove(page);answer();for(let i=0;i<3;i++)await new Promise(r=>setImmediate(r));
  assert.equal(authorized,0);assert.equal(await count(env),1);assert.equal(marks(page),2);
});
