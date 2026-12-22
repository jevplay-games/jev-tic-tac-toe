// Reports: who can read what, the per-turn Jev log, the Jagged file, and the page around them. Fixture Jev only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {environment,browser,start,playToEnd,responseFor,loginFixture} from './helpers.js';
import {openPage} from './page-fixture.js';
import {handle} from '../server/worker.js';
import {run} from '../server/store.js';
import {turnLog,canFlag,buildJagged,cleanReason,qualitySummary,REASON_LIMIT} from '../public/game/jevlog.js';

const GUILD='900000000000000001',CHANNEL='900000000000000002';
/** A fixture Jev that always takes the last legal move, so it makes real, scored mistakes. */
const weak=async(_url,options)=>{const request=JSON.parse(options.body);return Response.json(responseFor(request,{cell:request.state.candidates.at(-1).cell}));};
function setup(t,overrides={}){const env=environment({TYPESAFE_API_KEY:'fixture-key-never-shown',FETCH:weak,...overrides});t.after(()=>env.DB.close());return env;}
async function member(env,name,{guild=GUILD,channel=CHANNEL,ttl=600000}={}){
  const client=await browser(env),account=await loginFixture(client,name);
  if(guild)await run(env,'UPDATE sessions SET context_json=? WHERE token_hash=?',JSON.stringify({guildId:guild,channelId:channel,expiresAt:Date.now()+ttl}),account.sessionHash);
  return {...client,...account,name};
}
const ranked=async(client,options={})=>playToEnd(client,await start(client,{ranked:true,...options}));
const get=async(client,path,status=200)=>{const r=await client.request(path);assert.equal(r.status,status,`${path}: ${JSON.stringify(r.data).slice(0,200)}`);return r.data;};
const firstMistake=match=>turnLog(match).find(turn=>turn.source==='jev'&&turn.analysis.optimal===false);

test('own reports count what was played, filter in the database and never reach another player',async t=>{
  const env=setup(t),ann=await member(env,'Ann'),bob=await member(env,'Bob'),guest=await browser(env);
  const match=await ranked(ann);await playToEnd(ann,await start(ann,{difficulty:'hard',humanMark:'O'}));
  const all=await get(ann,'/api/analytics');assert.equal(all.coverage.matchesIncluded,2);assert.equal(all.coverage.buildsIncluded,2);assert.equal(all.builds.length,2);assert.ok(all.builds.every(b=>b.current));
  assert.equal(all.trend.points.reduce((a,p)=>a+p.games,0),2);assert.equal(all.quality.jev.n,all.summary.bySource.jev.moves);
  const hard=await get(ann,'/api/analytics?difficulty=hard&mark=O&ranked=no&days=7');assert.equal(hard.coverage.matchesIncluded,1);
  assert.equal((await get(ann,'/api/analytics?mark=X&outcome=loss')).coverage.matchesIncluded,match.outcome==='loss'?1:0);
  const list=await get(ann,'/api/reports/matches?limit=1');assert.equal(list.total,2);assert.equal(list.matches.length,1);assert.ok(list.next);
  assert.equal((await get(ann,`/api/reports/matches?limit=1&beforeTime=${list.next.beforeTime}&beforeId=${list.next.beforeId}`)).matches.length,1);
  const bad=await get(ann,'/api/reports/decisions?quality=nonoptimal&source=jev');assert.ok(bad.total>0&&bad.total<bad.of);assert.ok(bad.decisions.every(d=>d.optimal===false&&d.source==='jev'&&!d.optimalCells.includes(d.cell)));
  for(const other of [bob,guest]){
    assert.equal((await get(other,'/api/reports/matches')).total,0);assert.equal((await get(other,'/api/reports/decisions')).of,0);assert.equal((await get(other,'/api/analytics')).coverage.matchesIncluded,0);
    await get(other,`/api/matches/${match.id}`,404);
  }
  for(const path of ['matches?mark=Z','matches?days=8','decisions?quality=x','decisions?confidence=101','community?scope=galaxy','community?config=abc','community?player=1'])await get(ann,`/api/reports/${path}`,400);
});

test('community reports hold public result counts only; server and channel need the caller’s own fresh context',async t=>{
  const env=setup(t),ann=await member(env,'Ann'),bob=await member(env,'Bob',{channel:'900000000000000003'}),eve=await member(env,'Eve',{guild:'800000000000000001',channel:'800000000000000002'}),guest=await browser(env),late=await member(env,'Late',{ttl:-1});
  const a=await ranked(ann);await ranked(bob);await playToEnd(ann,await start(ann));
  const world=await get(guest,'/api/reports/community');assert.equal(world.totals.games,2,'casual matches stay out');assert.deepEqual(world.players.map(p=>p.displayName).sort(),['Ann','Bob']);
  assert.deepEqual(Object.keys(world.players[0]).sort(),['builds','displayName','draws','forfeits','games','losses','playerId','resultRate','wins']);
  assert.deepEqual(world.jev,{withheld:true,players:2,minimumPlayers:3},'two players could be told apart, so Jev’s pooled play is withheld');
  for(const secret of [a.id,ann.discordId,bob.discordId,ann.sessionHash,GUILD,CHANNEL])assert.ok(!JSON.stringify(world).includes(secret));
  for(const scope of ['server','channel']){for(const outsider of [guest,late])assert.equal((await get(outsider,`/api/reports/community?scope=${scope}`,403)).error,'fresh_discord_context_required');}
  assert.equal((await get(ann,'/api/reports/community?scope=server')).totals.players,2);assert.equal((await get(ann,'/api/reports/community?scope=channel')).totals.players,1);
  // A member of another server cannot name a server or a player to read: scope comes from their own verified context.
  const other=await get(eve,`/api/reports/community?scope=server&guildId=${GUILD}&guild=${GUILD}`);assert.equal(other.totals.games,0);assert.deepEqual(other.players,[]);assert.deepEqual(other.builds,[]);
  await get(eve,`/api/reports/community?scope=server&player=${ann.userId}`,404);
  const one=await get(guest,`/api/reports/community?player=${ann.userId}`);assert.equal(one.player.displayName,'Ann');assert.equal(one.totals.games,1);assert.equal(one.players,null);assert.equal(one.jev,null);
  for(const word of ['matchId','dwell','actions','decision','latency','confidence','"cell"'])assert.ok(!JSON.stringify(one).includes(word),word);
  await ranked(eve);const pooled=await get(guest,'/api/reports/community');assert.equal(pooled.jev.withheld,false);assert.ok(pooled.jev.quality.jev.n>=3);assert.ok(!JSON.stringify(pooled.jev).includes('matchId'));
  await run(env,"UPDATE users SET moderation_state='restricted' WHERE id=?",ann.userId);
  assert.ok(!JSON.stringify(await get(guest,'/api/reports/community')).includes('Ann'));await get(guest,`/api/reports/community?player=${ann.userId}`,404);
});

test('older builds stay reachable and are never mixed in silently',async t=>{
  const env=setup(t),ann=await member(env,'Ann'),old=await ranked(ann);
  env.PINNED_JEV_MODEL='jev-1.14.0';
  const now=await get(ann,'/api/reports/community');assert.equal(now.config,'current');assert.equal(now.totals.games,0);assert.equal(now.builds.length,1);assert.equal(now.builds[0].current,false);assert.equal(now.builds[0].modelId,'jev-1.13.0');
  await ranked(ann);const mixed=await get(ann,'/api/reports/community?config=all');assert.equal(mixed.totals.games,2);assert.equal(mixed.mixedBuilds,true);assert.equal(new Set(mixed.cells.map(c=>c.configHash)).size,2);
  assert.equal((await get(ann,`/api/reports/community?config=${old.configHash}`)).totals.games,1);assert.equal((await get(ann,`/api/leaderboard?config=${old.configHash}`)).entries.length,1);
  assert.equal(Object.keys((await get(ann,'/api/analytics')).quality.byBuild).length,2);
});

test('the log separates Jev’s decisions from forced and fallback moves and marks what is missing',async t=>{
  const env=setup(t),client=await browser(env),match=await playToEnd(client,await start(client,{difficulty:'jev'})),turns=turnLog(match),jev=turns.find(x=>x.source==='jev');
  assert.equal(turns.length,match.actions.length);assert.equal(jev.candidateOrder,'as_sent');assert.deepEqual(jev.candidates.map(c=>c.cell),jev.request.state.candidates.map(c=>c.cell));
  assert.ok(jev.candidates.every(c=>c.preference!==null&&c.outcome&&c.exactValue!==null));assert.equal(jev.questions.length,1+jev.candidates.length);assert.equal(jev.proposal,jev.cell);assert.equal(jev.modelReported,'jev-1.13.0');assert.equal(jev.attempts.length,1);
  assert.ok(jev.missing.some(x=>x.includes('reasoning')));
  env.FETCH=async()=>new Response('down',{status:503});
  const down=await playToEnd(client,await start(client,{humanMark:'O'})),fallback=turnLog(down).find(x=>x.source==='fallback-minimax');
  assert.match(fallback.attribution,/did not decide/);assert.equal(fallback.proposal,null);assert.equal(fallback.confidence,null);assert.equal(fallback.fallbackReason,'http_503');assert.ok(fallback.attempts.length>=1);assert.equal(canFlag(fallback),false);
  assert.throws(()=>buildJagged(down,fallback.ply,{expectedCell:fallback.candidates.find(c=>!c.played).cell,reason:'x'}),/Only a finished match/);
  const forced=turnLog(down).find(x=>x.source==='forced');if(forced){assert.equal(canFlag(forced),false);assert.equal(forced.attempts.length,0);}
  const quality=(await get(client,'/api/analytics')).quality;assert.equal(quality.jev.n,turns.filter(x=>x.source==='jev').length,'fallback never counts as Jev');assert.equal(quality.fallbackReasons.http_503,quality.fallback);
});

test('a match in progress shows no scores, questions or attempts, and cannot be reported',async t=>{
  const env=setup(t),client=await browser(env),live=await start(client,{humanMark:'O'}),[turn]=turnLog(live);
  assert.equal(turn.source,'jev');assert.equal(turn.analysis,null);assert.equal(turn.request,null);assert.equal(turn.attempts,null);assert.ok(turn.candidates.every(c=>c.exactValue===null));assert.ok(turn.missing.some(x=>x.includes('withheld')));assert.equal(canFlag(turn),false);
  const [row]=(await get(client,'/api/reports/matches')).matches;assert.equal(row.nonOptimal,null);assert.equal((await get(client,'/api/reports/decisions')).of,0);
});

test('records from before these reports still open, with gaps named instead of filled',()=>{
  const [old]=JSON.parse(readFileSync(new URL('./fixtures/pre-rename-export.json',import.meta.url),'utf8')).matches,turns=turnLog(old);
  assert.equal(turns.length,old.actions.length);
  const bare=structuredClone(old);for(const a of bare.actions){delete a.analysis;if(a.decision)a.decision={source:'jev',action:a.decision.action};}
  const turn=turnLog(bare).find(x=>x.actor==='jev');for(const field of ['confidence','latencyMs','attempts','usage','proposal','request','analysis'])assert.equal(turn[field],null,field);assert.ok(turn.missing.length>=6);
  assert.deepEqual(qualitySummary([]).jev,{n:0,optimal:0,optimalRate:null,meanRegret:null,p50LatencyMs:null});
});

const keysOf=(value,path='')=>Array.isArray(value)?value.flatMap(v=>keysOf(v,`${path}[]`)):value&&typeof value==='object'?Object.entries(value).flatMap(([k,v])=>[`${path}.${k}`,...keysOf(v,`${path}.${k}`)]):[];
test('the Jagged file is an allowlist: planted and personal data never get in',async t=>{
  const env=setup(t),ann=await member(env,'Ann Example'),match=await ranked(ann),turn=firstMistake(match),expectedCell=turn.analysis.optimalCells[0];
  const options={expectedCell,reason:'It leaves the corner open.',known:[ann.name,ann.userId,GUILD,CHANNEL,match.id]},clean=buildJagged(match,turn.ply,options);
  assert.equal(clean.report.label,'Jagged');assert.equal(clean.report.decision.played.cell,turn.cell);assert.equal(clean.report.player.expected.cell,expectedCell);assert.equal(clean.report.evaluation.errorType,'draw_to_loss');assert.equal(clean.report.request.state.board.join(''),turn.before);assert.deepEqual(clean.removed,[]);
  const dirty=structuredClone(match),marker='PLANTED-SECRET';
  const plant=(value,depth=0)=>{if(!value||typeof value!=='object'||depth>9)return;if(!Array.isArray(value))value.planted=marker;for(const v of Object.values(value))plant(v,depth+1);};
  const actions=dirty.actions;delete dirty.actions;plant(dirty);dirty.actions=actions;for(const a of dirty.actions){a.planted=marker;if(a.decision){a.decision.planted=marker;a.decision.response.planted=marker;a.decision.response.usage.planted=marker;a.decision.response.answers.preference.planted=marker;a.decision.attempts.forEach(x=>{x.planted=marker;x.result=`${marker} raw body`;});a.decision.modelId=marker;}}
  Object.assign(dirty,{ownerSession:ann.sessionHash,userId:ann.userId,termination:marker,configHash:marker});dirty.config.policyVersion=marker;
  const hostile=buildJagged(dirty,turn.ply,options),text=JSON.stringify(hostile.report);
  for(const secret of [marker,ann.sessionHash,ann.userId,ann.discordId,ann.name,GUILD,CHANNEL,match.id,'fixture-key-never-shown'])assert.ok(!text.includes(secret),secret);
  assert.deepEqual(new Set(keysOf(hostile.report)),new Set(keysOf(clean.report)),'planted keys add no field');
  const changed=structuredClone(match);changed.actions[turn.ply-1].decision.request.questions.preference.instructions=marker;const guarded=buildJagged(changed,turn.ply,options).report;assert.equal(guarded.request,null);assert.ok(!JSON.stringify(guarded).includes(marker));assert.ok(guarded.missing.some(x=>x.startsWith('questions')));
  for(const expected of [turn.cell,99,null])assert.throws(()=>buildJagged(match,turn.ply,{...options,expectedCell:expected}),/different legal move/);
  assert.throws(()=>buildJagged(match,turn.ply,{...options,reason:' '}),/Say why/);assert.throws(()=>buildJagged(match,turn.ply-1,options),/recorded Jev decision/);
});

test('private details are taken out of the free-text reason',()=>{
  const known=['Ann Example',GUILD,'O.o'];
  for(const [value,kind] of [['ann example','account detail'],[GUILD,'account detail'],['a.b+c@mail.example.com','email address'],['https://x.example/a?token=1','web address'],['discord.gg/abc123','web address'],['<@123456789012345678>','Discord mention'],['123456789012345678','long number'],['+1 (513) 555-0100 22','long number'],['@some.user','user handle'],['Someone#1234','user handle'],['10.0.0.12','network address'],['Bearer abc.def','token or key'],['sk-live_abcdefgh123','token or key'],['a'.repeat(20)+'1234567890abcdef','token or key'],['eyJhbGciOi.eyJzdWIi.sig','token or key']]){
    const {clean,removed}=cleanReason(`Bad because ${value} said so`,known);assert.ok(!clean.toLowerCase().includes(value.toLowerCase()),`${value} -> ${clean}`);assert.ok(removed.includes(kind),`${value}: ${removed}`);assert.match(clean,/^Bad because/);
  }
  const plain='B2 blocks the diagonal A1-C3. On turn 4, 0.92 confidence was too high; 3 of 5 replies lose.';assert.deepEqual(cleanReason(plain,known),{clean:plain,removed:[]});
  assert.ok(!cleanReason('Ann\u200b Example',['Ann Example']).clean.includes('Ann'));assert.ok(cleanReason('x'.repeat(5000)).clean.length<=REASON_LIMIT);
});

// ---- The page ----
async function page(t,env,client,options={}){
  const opened=await openPage({serve:request=>handle(request,env),origin:env.PUBLIC_ORIGIN,script:'app.js',jar:{cookie:client?.cookie??''},...options});
  opened.view=name=>opened.document.querySelectorAll(`[data-view=${name}]`)[0].click();opened.tab=name=>opened.$(`tab-${name}`).click();return opened;
}
test('Reports hides the board, blocks its keys and gives the same game back',async t=>{
  const env=setup(t),client=await browser(env),p=await page(t,env,client);await p.until(()=>/Your turn/.test(p.text('game-status')));
  await p.$('board').children[4].click();await p.until(()=>p.$('board').querySelectorAll('.o').length===1);const before=p.$('board').children.map(c=>c.className),creates=p.sent('POST',/matches/).length;
  assert.equal(p.sent('GET',/reports|analytics|leaderboard/).length,0,'nothing is loaded for Reports until it opens');
  await p.view('reports');assert.equal(p.$('view-play').hidden,true);assert.equal(p.$('view-reports').hidden,false);assert.equal(p.$('skip-link').getAttribute('href'),'#view-reports');
  p.document.activeElement=p.document.body;for(const key of ['1','2','3','6','7','8','9'])await p.key(key);
  await p.until(()=>/1 build|0 finished/.test(p.text('record-coverage')),'own record');
  await p.tab('log');assert.match(p.text('log-heading'),/current game.*in progress/);assert.equal(p.$('log-turns').children.length,2);assert.match(p.text('log-detail'),/once the match has ended/);
  await p.view('play');assert.equal(p.$('view-play').hidden,false);assert.deepEqual(p.$('board').children.map(c=>c.className),before);assert.equal(p.sent('POST',/matches/).length,creates,'no move and no new match');
});
test('a player finds a bad decision, reviews the exact file and downloads that file only',async t=>{
  const env=setup(t),ann=await member(env,'Ann Example');await ranked(ann);
  const p=await page(t,env,ann);await p.until(()=>/Your turn/.test(p.text('game-status')));
  const saved=[];Object.defineProperty(globalThis,'Blob',{configurable:true,writable:true,value:class{constructor(parts){this.text=parts.join('');}}});URL.createObjectURL=b=>{saved.push(b.text);return 'blob:x';};URL.revokeObjectURL=()=>{};
  await p.view('reports');await p.tab('decisions');await p.until(()=>p.$('decisions-table').children.length>0,'decisions');assert.match(p.text('decisions-note'),/\d+ of \d+ computer moves/);
  await p.$('decisions-table').children[0].querySelector('button').click();await p.until(()=>p.$('flag-reason'),'flag form');assert.equal(p.$('report-log').hidden,false);assert.match(p.text('log-detail'),/Jev decided this move/);
  const form=p.document.querySelector('form'),submit=()=>p.fire(form,'submit',{});
  await submit();assert.match(form.textContent,/Say why/);
  p.$('flag-reason').value='Ann Example would take the corner, ask ann@mail.example.com';const sent=p.requests.length;await submit();
  const shown=p.$('log-detail').querySelectorAll('pre').find(x=>x.textContent.includes('jevplay.jagged/1')).textContent;assert.ok(!shown.includes('Ann')&&!shown.includes('@'));assert.match(p.text('log-detail'),/Removed from your reason: account detail, email address/);assert.equal(saved.length,0,'review comes before any download');
  await p.$('log-detail').querySelectorAll('button').find(b=>b.textContent==='Download this file').click();assert.deepEqual(saved,[shown]);assert.equal(p.requests.length,sent,'nothing is sent anywhere');
  await p.fire(p.$('flag-reason'),'input',{});assert.ok(!p.$('log-detail').textContent.includes('Download this file'),'an edit needs a new review');
});
test('community and tab controls work from the keyboard, with honest empty states',async t=>{
  const env=setup(t),client=await browser(env),p=await page(t,env,client);await p.until(()=>/Your turn/.test(p.text('game-status')));await p.view('reports');
  p.$('tab-record').focus();await p.key('ArrowRight');assert.equal(p.document.activeElement.id,'tab-community');assert.equal(p.$('tab-community').getAttribute('aria-selected'),'true');assert.equal(p.$('report-record').hidden,true);
  await p.until(()=>/0 verified ranked matches/.test(p.text('community-coverage')),'community');assert.match(p.text('community-players'),/No ranked players/);assert.match(p.text('community-jev'),/once 3 players/);
  await p.document.querySelector('[data-scope=server]').click();await p.until(()=>/Launch \/play/.test(p.text('community-coverage')),'server scope');assert.equal(p.text('community-players'),'');
});
