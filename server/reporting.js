import {assert,sha256,json} from './util.js';
import {one,all} from './store.js';
import {contextFor} from './auth.js';
import {configuration,publicMatch} from './matches.js';
import {summarizeMatches,ratio,csv} from '../public/game/analytics.js';
import {qualitySummary,outcomeTrend} from '../public/game/jevlog.js';

export async function history(env,session,url) {
  const limit=Math.max(1,Math.min(100,Number(url.searchParams.get('limit')??50)||50));
  const beforeTime=Number(url.searchParams.get('beforeTime')??Number.MAX_SAFE_INTEGER),beforeId=url.searchParams.get('beforeId')??'~';
  assert(Number.isSafeInteger(beforeTime)&&typeof beforeId==='string'&&beforeId.length<=80,400,'invalid_cursor');
  const rows=await all(env,`SELECT doc FROM matches WHERE (owner_session=? OR (? IS NOT NULL AND user_id=?)) AND (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT ?`,session.token_hash,session.user_id??null,session.user_id??null,beforeTime,beforeTime,beforeId,limit+1);
  const more=rows.length>limit,docs=rows.slice(0,limit).map(r=>JSON.parse(r.doc)),last=docs.at(-1);
  return {matches:docs.map(publicMatch),next:more?{beforeTime:last.startedAt,beforeId:last.id}:null,scope:'own_account_or_current_guest_session',limit};
}
// ---- Reports ---------------------------------------------------------------------------------------------------------
// Who may see what: "own" reads need the match owner (account or guest session). Community reads use only what the
// leaderboard already publishes: ranked, verified, complete matches of active accounts, as public player id, display name
// and outcome counts. A community answer never holds a match id, a move, a dwell time or another player's trace.
const OWN='(owner_session=? OR (? IS NOT NULL AND user_id=?))';
const ownArgs=session=>[session.token_hash,session.user_id??null,session.user_id??null];
export const REPORT_LIMIT=500;
export const MINIMUM_PLAYERS=3;
const DAY=86400000,WEEK=7*DAY;
const choice=(url,name,allowed)=>{const value=url.searchParams.get(name)||null;assert(value===null||allowed.includes(value),400,'invalid_report_filter');return value;};
const integer=(url,name,fallback,max)=>{const raw=url.searchParams.get(name);const value=raw===null||raw===''?fallback:Number(raw);assert(Number.isSafeInteger(value)&&value>=0&&value<=max,400,'invalid_report_filter');return value;};
/** Column filters shared by every report; applied in SQL, so before any row limit. */
function filters(url,clock='finished_at') {
  const difficulty=choice(url,'difficulty',['easy','normal','hard','jev']),mark=choice(url,'mark',['X','O']),config=url.searchParams.get('config')||null,days=integer(url,'days',0,365);
  assert([0,1,7,30,90,365].includes(days),400,'invalid_report_filter');
  assert(config===null||['current','all'].includes(config)||/^[a-f0-9]{64}$/.test(config),400,'invalid_report_filter');
  const sql=[],args=[];
  if(difficulty){sql.push('difficulty=?');args.push(difficulty);}
  if(mark){sql.push('human_mark=?');args.push(mark);}
  if(days){sql.push(`${clock}>=?`);args.push(Date.now()-days*DAY);}
  return {difficulty,mark,config,days,sql,args};
}
async function currentBuilds(env) {return Promise.all(['easy','normal','hard','jev'].map(d=>sha256(configuration(env,d))));}
async function buildFilter(env,filter) {
  if(!filter.config||filter.config==='all')return {sql:[],args:[]};
  const hashes=filter.config==='current'?await currentBuilds(env):[filter.config];
  return {sql:[`config_hash IN (${hashes.map(()=>'?').join(',')})`],args:hashes};
}
function ownFilters(url,clock) {
  const f=filters(url,clock),outcome=choice(url,'outcome',['win','draw','loss','void','active']),ranked=choice(url,'ranked',['yes','no']);
  if(outcome==='void')f.sql.push("status='void'");else if(outcome==='active')f.sql.push("status IN ('human_turn','jev_pending')");
  else if(outcome){f.sql.push("status='complete' AND outcome=?");f.args.push(outcome);}
  if(ranked)f.sql.push(`eligible=${ranked==='yes'?1:0}`);
  return {...f,outcome,ranked};
}
const and=list=>list.length?` AND ${list.join(' AND ')}`:'';
/** One small record per computer move of the newest matching finished matches, read inside the database. */
const ROW_PATHS=['$.cell','$.decision.source','$.decision.latencyMs','$.analysis.optimal','$.analysis.regret','$.analysis.errorType','$.analysis.missedImmediateWin','$.analysis.winOpportunity','$.analysis.missedNecessaryBlock','$.analysis.necessaryBlockOpportunity','$.decision.response.answers.preference.confidence','$.decision.distribution.topMargin','$.decision.fallbackReason','$.decision.attempts','$.analysis.optimalCells'];
async function decisionRows(env,where,args,{identify=false}={}) {
  const rows=await all(env,`WITH picked AS (SELECT id,difficulty,human_mark,config_hash,outcome,finished_at,created_at,doc FROM matches WHERE status IN ('complete','void') AND ${where} ORDER BY finished_at DESC,id DESC LIMIT ${REPORT_LIMIT})
    SELECT picked.id,picked.difficulty,picked.human_mark,picked.config_hash,picked.outcome,picked.finished_at,CAST(a.key AS INTEGER)+1 ply,json_extract(a.value,${ROW_PATHS.map(p=>`'${p}'`).join(',')}) fields
    FROM picked,json_each(picked.doc,'$.actions') a WHERE json_extract(a.value,'$.actor')='jev' ORDER BY picked.finished_at DESC,picked.id DESC,a.key`,...args);
  return rows.map(r=>{
    const [cell,source,latencyMs,optimal,regret,errorType,missedWin,winOpportunity,missedBlock,blockOpportunity,confidence,topMargin,fallbackReason,attempts,optimalCells]=JSON.parse(r.fields);
    const tries=Array.isArray(attempts)?attempts:[];
    return {...(identify?{matchId:r.id}:{}),ply:r.ply,difficulty:r.difficulty,humanMark:r.human_mark,configHash:r.config_hash,outcome:r.outcome,finishedAt:r.finished_at,cell,source:source??'unknown',latencyMs,optimal,regret,errorType,missedWin,winOpportunity,missedBlock,blockOpportunity,confidence,topMargin,fallbackReason,attempts:tries.length,attemptResults:tries.map(a=>a?.result??'unknown'),optimalCells:optimalCells??[]};
  });
}
export async function analytics(env,session,url) {
  const f=ownFilters(url),build=await buildFilter(env,f),where=`${OWN}${and([...f.sql,...build.sql])}`,args=[...ownArgs(session),...f.args,...build.args];
  const rows=await all(env,`SELECT doc FROM matches WHERE status IN ('complete','void') AND ${where} ORDER BY finished_at DESC,id DESC LIMIT ${REPORT_LIMIT+1}`,...args);
  const docs=rows.slice(0,REPORT_LIMIT).map(r=>JSON.parse(r.doc)),current=await currentBuilds(env);
  const builds=await all(env,`SELECT config_hash configHash,difficulty,model_id modelId,json_extract(doc,'$.config.sourceRevision') sourceRevision,COUNT(*) games,MIN(finished_at) firstAt,MAX(finished_at) lastAt FROM matches WHERE status IN ('complete','void') AND ${OWN} GROUP BY config_hash ORDER BY MAX(finished_at) DESC LIMIT 100`,...ownArgs(session));
  return {summary:summarizeMatches(docs),quality:qualitySummary(await decisionRows(env,where,args)),trend:outcomeTrend(docs,f.days&&f.days<=31?DAY:WEEK),
    builds:builds.map(b=>({...b,current:current.includes(b.configHash)})),
    coverage:{matchesIncluded:docs.length,newestLimit:REPORT_LIMIT,truncated:rows.length>REPORT_LIMIT,filterAppliedAfterLimit:false,buildsIncluded:new Set(docs.map(d=>d.configHash)).size},asOf:new Date().toISOString()};
}
/** Match explorer: one light row per own match. Scores of a match in progress stay withheld, as in publicMatch. */
export async function reportMatches(env,session,url) {
  const f=ownFilters(url,'created_at'),build=await buildFilter(env,f),limit=Math.max(1,integer(url,'limit',25,50)),beforeTime=integer(url,'beforeTime',Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER),beforeId=url.searchParams.get('beforeId')??'~';
  assert(beforeId.length<=80,400,'invalid_cursor');
  const where=`${OWN}${and([...f.sql,...build.sql])}`,args=[...ownArgs(session),...f.args,...build.args];
  const total=await one(env,`SELECT COUNT(*) n FROM matches WHERE ${where}`,...args);
  const rows=await all(env,`SELECT doc FROM matches WHERE ${where} AND (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT ?`,...args,beforeTime,beforeTime,beforeId,limit+1);
  const docs=rows.slice(0,limit).map(r=>JSON.parse(r.doc)),last=docs.at(-1);
  return {scope:'own_account_or_current_guest_session',total:total.n,next:rows.length>limit?{beforeTime:last.startedAt,beforeId:last.id}:null,matches:docs.map(m=>{
    const closed=['complete','void'].includes(m.status),jev=m.actions.filter(a=>a.actor==='jev'),model=jev.filter(a=>a.decision?.source==='jev');
    return {id:m.id,startedAt:m.startedAt,finishedAt:m.finishedAt??null,status:m.status,outcome:m.outcome??null,termination:m.termination??null,difficulty:m.config.difficulty,modelId:m.config.modelId,configHash:m.configHash,humanMark:m.humanMark,ranked:m.rankedStarted,eligible:m.eligible,moves:m.actions.length,
      jevDecisions:model.length,forced:jev.filter(a=>a.decision?.source==='forced').length,fallback:jev.filter(a=>a.decision?.source==='fallback-minimax').length,
      nonOptimal:closed?model.filter(a=>a.analysis?.optimal===false).length:null};
  })};
}
/** Decision explorer over the caller's own finished matches. */
export async function reportDecisions(env,session,url) {
  const f=ownFilters(url),build=await buildFilter(env,f),source=choice(url,'source',['jev','forced','fallback-minimax']),quality=choice(url,'quality',['nonoptimal','optimal','missed_win','missed_block','win_to_draw','win_to_loss','draw_to_loss']);
  const minimum=integer(url,'confidence',0,100)/100,offset=integer(url,'offset',0,100000),limit=Math.max(1,integer(url,'limit',50,2000));
  const pool=await decisionRows(env,`${OWN}${and([...f.sql,...build.sql])}`,[...ownArgs(session),...f.args,...build.args],{identify:true});
  const rows=pool.filter(r=>(!source||r.source===source)&&(!minimum||(typeof r.confidence==='number'&&r.confidence>=minimum))&&(!quality||(quality==='nonoptimal'?r.optimal===false:quality==='optimal'?r.optimal===true:quality==='missed_win'?r.missedWin===true:quality==='missed_block'?r.missedBlock===true:r.errorType===quality)));
  return {total:rows.length,of:pool.length,newestMatchLimit:REPORT_LIMIT,next:rows.length>offset+limit?{offset:offset+limit}:null,decisions:rows.slice(offset,offset+limit)};
}
async function communityScope(session,scope) {
  if(scope==='world')return {sql:[],args:[]};
  const context=contextFor(session??{});assert(session?.user_id&&context,403,'fresh_discord_context_required');
  return scope==='server'?{sql:['guild_id=?'],args:[context.guildId]}:{sql:['channel_id=?'],args:[context.channelId]};
}
export async function community(env,session,url) {
  const scope=choice(url,'scope',['world','server','channel'])??'world',f=filters(url),place=await communityScope(session,scope),player=url.searchParams.get('player')||null,offset=integer(url,'offset',0,100000),limit=50;
  assert(player===null||/^[a-f0-9-]{36}$/.test(player),400,'invalid_report_filter');
  f.config??='current';
  const build=await buildFilter(env,f),current=await currentBuilds(env);
  const visible=`eligible=1 AND status='complete' AND user_id IN (SELECT id FROM users WHERE moderation_state='active')${and(place.sql)}`,base=`${visible}${and(f.sql)}`,baseArgs=[...place.args,...f.args];
  const one_=player?' AND user_id=?':'',playerArgs=player?[player]:[],where=`${base}${and(build.sql)}`,args=[...baseArgs,...build.args];
  const tally="COUNT(*) games,SUM(outcome='win') wins,SUM(outcome='draw') draws,SUM(outcome='loss') losses,SUM(termination IN ('resign','expired')) forfeits";
  let identity=null;
  if(player){
    // A player outside this scope, restricted or with no ranked match reads the same as one who does not exist.
    identity=await one(env,`SELECT users.id playerId,users.display_name displayName FROM users WHERE id=? AND EXISTS (SELECT 1 FROM matches WHERE ${visible} AND user_id=users.id)`,player,...place.args);
    assert(identity,404,'player_not_in_scope');
  }
  const totals=await one(env,`SELECT ${tally},COUNT(DISTINCT user_id) players,COUNT(DISTINCT config_hash) builds FROM matches WHERE ${where}${one_}`,...args,...playerArgs);
  const size=f.days&&f.days<=31?DAY:WEEK,shift=size===WEEK?3*DAY:0; // Weeks start on Monday, UTC.
  const trend=await all(env,`SELECT ((finished_at+${shift})/${size})*${size}-${shift} start,${tally} FROM matches WHERE ${where}${one_} GROUP BY 1 ORDER BY 1 DESC LIMIT 60`,...args,...playerArgs);
  const cells=await all(env,`SELECT difficulty,human_mark humanMark,config_hash configHash,${tally} FROM matches WHERE ${where}${one_} GROUP BY difficulty,human_mark,config_hash ORDER BY games DESC LIMIT 200`,...args,...playerArgs);
  const builds=await all(env,`SELECT config_hash configHash,difficulty,model_id modelId,json_extract(doc,'$.config.sourceRevision') sourceRevision,COUNT(*) games,COUNT(DISTINCT user_id) players,MIN(finished_at) firstAt,MAX(finished_at) lastAt FROM matches WHERE ${base}${one_} GROUP BY config_hash ORDER BY MAX(finished_at) DESC LIMIT 100`,...baseArgs,...playerArgs);
  let players=null,next=null,jev=null;
  if(!player){
    const rows=await all(env,`SELECT t.*,users.display_name FROM (SELECT user_id,${tally},COUNT(DISTINCT config_hash) builds,MAX(finished_at) lastAt FROM matches WHERE ${where} GROUP BY user_id) t JOIN users ON users.id=t.user_id ORDER BY t.games DESC,t.user_id LIMIT ? OFFSET ?`,...args,limit+1,offset);
    players=rows.slice(0,limit).map(r=>({playerId:r.user_id,displayName:r.display_name,...outcomes(r),builds:r.builds}));if(rows.length>limit)next={offset:offset+limit};
    // Jev's own play is pooled over the group. Below three players a pool could describe one person's games, so it is withheld.
    jev=totals.players>=MINIMUM_PLAYERS?{withheld:false,players:totals.players,matchesIncluded:Math.min(totals.games,REPORT_LIMIT),newestLimit:REPORT_LIMIT,quality:qualitySummary(await decisionRows(env,where,args))}:{withheld:true,players:totals.players,minimumPlayers:MINIMUM_PLAYERS};
  }
  return {scope,config:f.config,mixedBuilds:totals.builds>1,player:identity,asOf:new Date().toISOString(),contextExpiresAt:scope==='world'?null:contextFor(session).expiresAt,
    totals:{...outcomes(totals),players:totals.players,builds:totals.builds},bucketMs:size,trend:trend.reverse().map(r=>({start:r.start,...outcomes(r)})),cells:cells.map(r=>({difficulty:r.difficulty,humanMark:r.humanMark,configHash:r.configHash,...outcomes(r)})),
    builds:builds.map(b=>({...b,current:current.includes(b.configHash)})),players,next,jev};
}
const outcomes=r=>{const games=r.games??0,wins=r.wins??0,draws=r.draws??0;return {games,wins,draws,losses:r.losses??0,forfeits:r.forfeits??0,resultRate:ratio(wins+.5*draws,games)};};
export async function leaderboard(env,session,url) {
  const scope=url.searchParams.get('scope')??'world',difficulty=url.searchParams.get('difficulty')??'normal',mark=url.searchParams.get('mark')??'X';
  assert(['world','server','channel'].includes(scope)&&['X','O'].includes(mark),400,'invalid_leaderboard_filter');
  const configHash=url.searchParams.get('config')??await sha256(configuration(env,difficulty));
  assert(/^[a-f0-9]{64}$/.test(configHash),400,'invalid_config');
  let scopeSql='',args=[];
  if(scope!=='world'){
    const context=contextFor(session??{});assert(session?.user_id && context,403,'fresh_discord_context_required');
    scopeSql=scope==='server'?' AND guild_id=?':' AND channel_id=?';args.push(scope==='server'?context.guildId:context.channelId);
  }
  const limit=Math.max(1,Math.min(100,Number(url.searchParams.get('limit')??50)||50));
  const asOf=Number(url.searchParams.get('asOf')??Date.now()),offset=Number(url.searchParams.get('offset')??0);
  assert(Number.isSafeInteger(asOf)&&asOf>0&&asOf<=Date.now()&&Number.isSafeInteger(offset)&&offset>=0&&offset<=100000,400,'invalid_cursor');
  const rows=await all(env,`WITH totals AS (
    SELECT user_id,COUNT(*) games,SUM(outcome='win') wins,SUM(outcome='draw') draws,SUM(outcome='loss') losses,SUM(termination IN ('resign','expired')) forfeits
    FROM matches WHERE eligible=1 AND status='complete' AND user_id IS NOT NULL AND config_hash=? AND human_mark=? AND finished_at<=?${scopeSql} GROUP BY user_id
  ), scored AS (SELECT *, (wins+0.5*draws)*1.0/games result_rate,CASE WHEN games>=20 THEN 1 ELSE 0 END qualified FROM totals),
  ranked AS (SELECT *,DENSE_RANK() OVER(PARTITION BY qualified ORDER BY result_rate DESC) position FROM scored)
  SELECT ranked.*,users.display_name FROM ranked JOIN users ON users.id=ranked.user_id WHERE users.moderation_state='active' ORDER BY qualified DESC,result_rate DESC,user_id ASC LIMIT ? OFFSET ?`,configHash,mark,asOf,...args,limit+1,offset);
  return {scope,configHash,humanMark:mark,asOf,minimumGames:20,entries:rows.slice(0,limit).map(r=>({playerId:r.user_id,displayName:r.display_name,rank:r.qualified?r.position:null,provisional:!r.qualified,games:r.games,wins:r.wins,draws:r.draws,losses:r.losses,forfeits:r.forfeits,resultRate:r.result_rate})),next:rows.length>limit?{offset:offset+limit,asOf}:null};
}
export function moveCsv(matches) {
  return csv(matches.flatMap(m=>m.actions.map(a=>({matchId:m.id,configHash:m.configHash,difficulty:m.config.difficulty,humanMark:m.humanMark,eligible:m.eligible,ply:a.analysis.ply,actor:a.actor,mark:a.mark,cell:a.cell,source:a.decision?.source??'human',board:a.analysis.board,canonicalBoard:a.analysis.canonicalBoard,valueBefore:a.analysis.valueBefore,valueAfter:a.analysis.valueAfter,optimal:a.analysis.optimal,regret:a.analysis.regret,errorType:a.analysis.errorType,missedWin:a.analysis.missedImmediateWin,missedBlock:a.analysis.missedNecessaryBlock,latencyMs:a.decision?.latencyMs??null,humanDwellMs:a.serverDwellMs,inputTokens:a.decision?.response?.usage?.input_tokens??null,outputTokens:a.decision?.response?.usage?.output_tokens??null,confidence:a.decision?.response?.answers?.preference?.confidence??null,entropyBits:a.decision?.distribution?.entropyBits??null,fallbackReason:a.decision?.fallbackReason??null,estimatedCostUsd:a.decision?.estimatedCostUsd??null}))));
}
