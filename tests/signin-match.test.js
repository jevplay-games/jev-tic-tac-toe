// A guest signs in while a match is in progress. Real OAuth callback, real handlers, SQLite; Discord and Jev are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {environment,browser,start,playToEnd,responseFor} from './helpers.js';
import {getMatch} from '../server/store.js';
import {verifyMatch} from '../server/matches.js';

const DISCORD='555555555555555555';
const gate=()=>{let open;const wait=new Promise(r=>{open=r;});return {open,wait};};
function setup(t,{jev=async request=>responseFor(request)}={}){
  let provider=0;
  const env=environment({TYPESAFE_API_KEY:'fixture',DISCORD_APPLICATION_ID:'123456789',DISCORD_CLIENT_SECRET:'fixture',FETCH:async(url,options)=>{
    if(String(url).endsWith('/oauth2/token'))return Response.json({access_token:'fixture-token'});
    if(String(url).endsWith('/users/@me'))return Response.json({id:DISCORD,username:'Player'});
    provider++;return Response.json(await jev(JSON.parse(options.body)));
  }});
  t.after(()=>env.DB.close());return {env,calls:()=>provider};
}
// Returns the client the browser becomes: the new cookie and CSRF token from the callback.
async function signIn(client){
  const begin=await client.request('/api/auth/discord'),state=new URL(begin.headers.get('location')).searchParams.get('state');
  const done=await client.request(`/api/auth/discord/callback?state=${state}&code=fixture`);assert.equal(done.status,303);
  return asSession(client.env,done.headers.get('set-cookie').split(';')[0]);
}
async function asSession(env,cookie){
  const next=await browser(env),request=next.request;let csrf=null;
  const call=(path,options={})=>request(path,{...options,headers:{cookie,...(csrf?{'x-csrf-token':csrf}:{}),...options.headers}});
  const me=(await call('/api/me')).data;csrf=me.csrf;return {env,cookie,me,request:call};
}
const move=(client,match,cell)=>client.request(`/api/matches/${match.id}/actions`,{method:'POST',body:{requestId:crypto.randomUUID(),expectedRevision:match.revision,action:{type:'place',cell}}});
const active=async env=>(await env.DB.prepare("SELECT COUNT(*) n FROM matches WHERE status IN ('human_turn','jev_pending')").first()).n;

test('signing in keeps the guest match in progress: same board, playable to a verified, unranked end',async t=>{
  const {env}=setup(t),guest=await browser(env);let match=await start(guest);match=(await move(guest,match,4)).data;
  const player=await signIn(guest);assert.equal(player.me.user.displayName,'Player');assert.equal(player.me.activeMatchId,match.id);
  const kept=await player.request(`/api/matches/${match.id}`);assert.equal(kept.status,200);assert.deepEqual(kept.data.board,match.board);assert.equal(kept.data.revision,match.revision);
  const end=await playToEnd(player,kept.data),doc=await getMatch(env,match.id);
  assert.equal(end.status,'complete');assert.equal(end.eligible,false);assert.equal(doc.userId,null,'it stays a guest match');assert.equal((await verifyMatch(doc)).ok,true);
  assert.equal((await player.request('/api/leaderboard?scope=world')).data.entries.length,0);
});
test('the old session and a stranger cannot reach the match afterwards',async t=>{
  const {env}=setup(t),guest=await browser(env),match=await start(guest),player=await signIn(guest);
  assert.equal((await guest.request(`/api/matches/${match.id}`)).status,401);
  assert.equal((await (await browser(env)).request(`/api/matches/${match.id}`)).status,404);
  assert.equal((await player.request(`/api/matches/${match.id}`)).status,200);
});
test('a Jev reply in flight during sign-in still lands, once, and the player keeps the match',async t=>{
  const asked=gate(),reply=gate(),{env,calls}=setup(t,{jev:async request=>{asked.open();await reply.wait;return responseFor(request);}});
  const guest=await browser(env),match=await start(guest),sent=move(guest,match,4);await asked.wait;
  const player=await signIn(guest);assert.equal(player.me.activeMatchId,match.id);
  const waiting=await player.request(`/api/matches/${match.id}/resume`,{method:'POST'});assert.equal(waiting.status,202,'the live lease is respected');
  reply.open();assert.equal((await sent).status,200);
  const after=(await player.request(`/api/matches/${match.id}`)).data;
  assert.equal(after.status,'human_turn');assert.equal(after.actions.length,2);assert.equal(after.actions[1].decision.source,'jev');assert.equal(calls(),1);
  assert.equal((await playToEnd(player,after)).status,'complete');assert.equal((await verifyMatch(await getMatch(env,match.id))).ok,true);
});
test('a move saved at the moment of sign-in is neither lost nor able to hand the match back',async t=>{
  const {env}=setup(t),guest=await browser(env),match=await start(guest);
  // Hold the guest's first save until the sign-in has committed.
  const saving=gate(),go=gate(),prepare=env.DB.prepare.bind(env.DB);let held=false;
  env.DB.prepare=sql=>{const statement=prepare(sql);if(held||!sql.startsWith('UPDATE matches SET revision'))return statement;held=true;
    return {...statement,bind:(...values)=>{const bound=statement.bind(...values);return {...bound,run:async()=>{saving.open();await go.wait;return bound.run();}};}};};
  const sent=move(guest,match,4);await saving.wait;const player=await signIn(guest);go.open();
  const result=await sent;assert.ok(result.status<300,JSON.stringify(result.data));
  const after=(await player.request(`/api/matches/${match.id}`)).data;assert.equal(after.actions[0].cell,4);assert.equal(after.actions.length,2);
  assert.equal((await player.request('/api/me')).data.activeMatchId,match.id);assert.equal((await playToEnd(player,after)).status,'complete');
});
test('an account with a match in progress keeps that one, and the guest match does not become a second',async t=>{
  const {env}=setup(t),elsewhere=await signIn(await browser(env));
  const own=(await elsewhere.request('/api/matches',{method:'POST',body:{requestId:crypto.randomUUID(),humanMark:'X',difficulty:'normal',ranked:true}})).data;assert.equal(own.rankedStarted,true);
  const guest=await browser(env),guestMatch=await start(guest),player=await signIn(guest);
  assert.equal(player.me.activeMatchId,own.id);assert.equal((await player.request(`/api/matches/${guestMatch.id}`)).status,404);
  assert.equal((await player.request(`/api/matches/${own.id}`)).data.status,'human_turn','nothing was resigned');
  await playToEnd(player,own);assert.equal((await player.request('/api/me')).data.activeMatchId,null);
});
test('after the move the player is still held to one match at a time',async t=>{
  const {env}=setup(t),guest=await browser(env),match=await start(guest),player=await signIn(guest);
  const create=()=>player.request('/api/matches',{method:'POST',body:{requestId:crypto.randomUUID(),humanMark:'X',difficulty:'normal',ranked:false}}),again=await create();
  assert.equal(again.status,409);assert.equal(again.data.detail.matchId,match.id);assert.equal(await active(env),1);
  await player.request(`/api/matches/${match.id}/actions`,{method:'POST',body:{requestId:crypto.randomUUID(),expectedRevision:match.revision,action:{type:'resign'}}});
  assert.equal((await create()).status,201);assert.equal(await active(env),1);
});
test('a ranked match then started on another device comes first, and the kept guest match resumes after it',async t=>{
  const {env}=setup(t),other=await signIn(await browser(env)),guest=await browser(env),match=await start(guest);
  await new Promise(r=>setTimeout(r,5));const player=await signIn(guest);assert.equal(player.me.activeMatchId,match.id);
  const ranked=(await other.request('/api/matches',{method:'POST',body:{requestId:crypto.randomUUID(),humanMark:'X',difficulty:'normal',ranked:true}})).data;assert.equal(ranked.rankedStarted,true);
  assert.equal((await player.request('/api/me')).data.activeMatchId,ranked.id,'the match with a clock is the one shown');
  await playToEnd(player,ranked);assert.equal((await player.request('/api/me')).data.activeMatchId,match.id);
  assert.equal((await playToEnd(player,(await player.request(`/api/matches/${match.id}`)).data)).status,'complete');
});
