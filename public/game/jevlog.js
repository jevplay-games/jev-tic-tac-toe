/** The Jev log: one inspectable record per turn, the figures built from those records, and the Jagged evidence file.
 *  Pure functions, no page and no network. Null always means "not recorded"; nothing here is estimated or filled in. */
import {replay,getLegalActions,getPlayerToMove,getOutcome,coordinate,other} from './rules.js';
import {buildJevRequest,selectJevAction,POLICY_VERSION} from './policy.js';
import {quantiles,ratio} from './analytics.js';

const number=x=>typeof x==='number'&&Number.isFinite(x)?x:null;
const same=(a,b)=>stable(a)===stable(b);
function stable(v){return Array.isArray(v)?`[${v.map(stable)}]`:v&&typeof v==='object'?`{${Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+stable(v[k]))}}`:JSON.stringify(v)??'null';}

/** Who is answerable for a computer move. Only 'jev' is a model decision. */
export const ATTRIBUTION={
  jev:'Jev decided this move.',
  forced:'Only one move was legal. The game played it and Jev was not asked.',
  'fallback-minimax':'Jev did not decide this move. The local perfect-play fallback did.',
  'local-minimax':'Browser practice. The local perfect-play opponent moved and Jev was not involved.',
  human:'The player moved.'
};
export const canFlag=turn=>turn.source==='jev'&&turn.closed;

export function turnLog(match) {
  const closed=['complete','void'].includes(match.status),difficulty=match.config?.difficulty??null;
  return match.actions.map((action,index)=>{
    const state=replay(match.actions.slice(0,index)),d=action.decision??null,source=action.actor==='human'?'human':d?.source??'unknown',request=d?.request??null,answer=d?.response?.answers?.preference??null,analysis=closed?action.analysis??null:null;
    const legal=getLegalActions(state).map(a=>a.cell),sent=request?.state?.candidates,order=Array.isArray(sent)?sent.map(c=>c.cell):legal,probabilities=answer?.probabilities??d?.probabilities??null;
    const turn={
      ply:index+1,actor:action.actor,mark:action.mark,cell:action.cell,source,closed,local:Boolean(match.local),difficulty,attribution:ATTRIBUTION[source]??'The source of this move was not recorded.',
      before:state.board.join(''),after:replay(match.actions.slice(0,index+1)).board.join(''),toMove:getPlayerToMove(state),
      candidateOrder:Array.isArray(sent)?'as_sent':'rules',
      candidates:order.map((cell,i)=>{
        const c=sent?.[i],o=d?.response?.answers?.[`outcome_${cell}`],exact=analysis?.candidates?.find(a=>a.cell===cell);
        return {order:i+1,cell,coordinate:coordinate(cell),features:c?.features??null,replies:c?.replySummary??null,preference:number(probabilities?.[`cell_${cell}`]),outcome:o?{choice:o.choice,probabilities:o.probabilities,confidence:number(o.confidence)}:null,exactValue:number(exact?.value),played:cell===action.cell};
      }),
      request,inputHash:d?.inputHash??null,inputBytes:number(d?.inputBytes),modelRequested:request?.model??null,modelReported:d?.response?.model??d?.modelId??null,
      questions:request?.questions?Object.entries(request.questions).map(([id,q])=>({id,type:q.type,instructions:q.instructions,criteria:q.criteria,answer:d.response?.answers?.[id]??null})):null,
      confidence:number(answer?.confidence??d?.reportedConfidence),distribution:d?.distribution??null,usage:d?.response?.usage??null,estimatedCostUsd:number(d?.estimatedCostUsd),
      topPreference:answer?Number(answer.choice.slice(5)):null,proposal:null,selectionRule:null,
      attempts:Array.isArray(d?.attempts)?d.attempts:null,latencyMs:number(d?.latencyMs),dwellMs:number(action.serverDwellMs),acceptedAt:action.acceptedAt??null,fallbackReason:d?.fallbackReason??null,
      analysis,factors:action.analysis?.factors??d?.factors??[]
    };
    if(source==='jev'&&d?.response&&request){
      turn.proposal=selectJevAction(d.response,request,difficulty).cell;
      turn.selectionRule=difficulty==='jev'?'Highest P(win) − P(loss) from Jev’s outcome answers; Jev’s move preference breaks ties.':'Jev’s own top choice, unchanged.';
    }
    turn.missing=missingFrom(turn,action,d);
    return turn;
  });
}
function missingFrom(turn,action,d) {
  if(turn.source==='human')return turn.closed&&!action.analysis?['Exact scores for this move']:[];
  const out=[];
  if(!turn.closed)out.push('Exact scores, questions and attempts are withheld until the match ends');
  if(turn.source==='jev'&&turn.closed){
    if(!turn.request)out.push('The request sent to Jev');
    if(!d?.response)out.push('Jev’s answer');
    if(turn.confidence===null)out.push('Jev’s confidence');
    if(!turn.usage)out.push('Token usage');
    if(!turn.attempts)out.push('The attempt log');
    out.push('Jev’s reasoning: the model returns choices and probabilities only');
  }
  if(turn.source==='fallback-minimax')out.push('A usable Jev answer: none arrived, and rejected responses are not stored');
  if(turn.latencyMs===null)out.push('Decision time');
  if(turn.closed&&!action.analysis)out.push('Exact scores for this move');
  if(turn.source==='unknown')out.push('Who chose this move');
  return out;
}

// ---- Figures. Every rate carries the count it was computed from. ----
export function qualitySummary(rows) {
  const model=rows.filter(r=>r.source==='jev'),of=source=>rows.filter(r=>r.source===source).length,count=(list,test)=>list.filter(test).length;
  const measure=list=>({n:list.length,optimal:count(list,r=>r.optimal===true),optimalRate:ratio(count(list,r=>r.optimal===true),count(list,r=>typeof r.optimal==='boolean')),meanRegret:ratio(list.reduce((a,r)=>a+(r.regret??0),0),count(list,r=>typeof r.regret==='number')),p50LatencyMs:quantiles(list.map(r=>r.latencyMs)).p50});
  const group=(list,key)=>Object.fromEntries([...new Set(list.map(key))].sort().map(k=>[k,measure(list.filter(r=>key(r)===k))]));
  const tally=values=>values.reduce((o,v)=>({...o,[v]:(o[v]??0)+1}),{});
  return {computerMoves:rows.length,jev:measure(model),forced:of('forced'),fallback:of('fallback-minimax'),unknown:of('unknown'),
    errors:{win_to_draw:count(model,r=>r.errorType==='win_to_draw'),win_to_loss:count(model,r=>r.errorType==='win_to_loss'),draw_to_loss:count(model,r=>r.errorType==='draw_to_loss')},
    missedWins:{n:count(model,r=>r.missedWin===true),of:count(model,r=>r.winOpportunity===true)},missedBlocks:{n:count(model,r=>r.missedBlock===true),of:count(model,r=>r.blockOpportunity===true)},
    confidence:quantiles(model.map(r=>r.confidence)),latencyMs:quantiles(model.map(r=>r.latencyMs)),topMargin:quantiles(model.map(r=>r.topMargin)),
    // Reported confidence against exact optimality: the "confidently wrong" view.
    confidenceBands:[[0,.5],[.5,.7],[.7,.9],[.9,1.0001]].map(([lower,upper])=>({lower,upper:Math.min(1,upper),...measure(model.filter(r=>typeof r.confidence==='number'&&r.confidence>=lower&&r.confidence<upper))})),
    withoutConfidence:count(model,r=>typeof r.confidence!=='number'),
    attempts:rows.reduce((a,r)=>a+r.attempts,0),retries:rows.reduce((a,r)=>a+Math.max(0,r.attempts-1),0),attemptResults:tally(rows.flatMap(r=>r.attemptResults)),fallbackReasons:tally(rows.filter(r=>r.fallbackReason).map(r=>r.fallbackReason)),
    byProfile:group(model,r=>r.difficulty),byPly:group(model,r=>r.ply),byBuild:group(model,r=>r.configHash),byHumanMark:group(model,r=>r.humanMark)};
}
/** Finished matches per UTC day or Monday-based week. Buckets without a match are absent, not zero-filled results. */
export function outcomeTrend(matches,bucketMs) {
  const shift=bucketMs===604800000?259200000:0,buckets=new Map();
  for(const m of matches){
    if(m.status!=='complete'||!m.finishedAt)continue;
    const start=Math.floor((m.finishedAt+shift)/bucketMs)*bucketMs-shift,b=buckets.get(start)??{start,games:0,wins:0,draws:0,losses:0,jevDecisions:0,jevOptimal:0};
    b.games++;b[{win:'wins',draw:'draws',loss:'losses'}[m.outcome]]++;
    for(const a of m.actions)if(a.decision?.source==='jev'){b.jevDecisions++;if(a.analysis?.optimal)b.jevOptimal++;}
    buckets.set(start,b);
  }
  return {bucketMs,points:[...buckets.values()].sort((a,b)=>a.start-b.start).slice(-60).map(b=>({...b,resultRate:ratio(b.wins+.5*b.draws,b.games),jevOptimalRate:ratio(b.jevOptimal,b.jevDecisions)}))};
}

// ---- Jagged evidence ----
export const REASON_LIMIT=600;
const PRIVATE=[
  ['web address',/\b(?:https?:\/\/|www\.)\S+|\b(?:discord\.gg|discord(?:app)?\.com)\/\S*/gi],
  ['email address',/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['Discord mention',/<(?:@[!&]?|#|a?:\w+:)\d+>/g],
  ['token or key',/\bBearer\s+\S+|\b(?:sk|pk|key|token|ts|ghp|gho|xox[a-z])[-_][\w-]{8,}|\beyJ[\w-]+(?:\.[\w-]+)*|\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{24,}\b/gi],
  ['long number',/\+?\d(?:[\s().-]?\d){8,}/g],
  ['network address',/\b\d{1,3}(?:\.\d{1,3}){3}\b/g],
  ['user handle',/(?<![\w])@[\w.]{2,}|\b[\w.]{2,32}#\d{4}\b/g]
];
/** Removes details that can identify somebody. It cannot recognise a name it was not told about, so the page still asks. */
export function cleanReason(text,known=[]) {
  let clean=String(text??'').normalize('NFKC').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g,'').slice(0,REASON_LIMIT);const removed=[];
  const take=(kind,pattern)=>{clean=clean.replace(pattern,()=>{removed.push(kind);return '[removed]';});};
  for(const value of [...new Set(known.filter(v=>typeof v==='string').map(v=>v.normalize('NFKC').trim()).filter(v=>v.length>1))].sort((a,b)=>b.length-a.length))take('account detail',new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'));
  for(const [kind,pattern] of PRIVATE)take(kind,pattern);
  return {clean:clean.trim(),removed:[...new Set(removed)]};
}
const text=(value,pattern)=>typeof value==='string'&&pattern.test(value)?value:null;
const HASH=/^[a-f0-9]{64}$/,MODEL=/^jev-[\w.-]{1,40}$/,CODE=/^[a-z0-9_]{1,60}$/,VERSION=/^[a-z]+\/\d+$/;
const answerOf=(a,options)=>a?{choice:options.includes(a.choice)?a.choice:null,probabilities:Object.fromEntries(options.map(o=>[o,number(a.probabilities?.[o])])),confidence:number(a.confidence)}:null;
/** Builds the file field by field. The question text and candidates come from the game's own policy, rebuilt from the board
 *  and compared with the stored request, so no stored string is ever copied through. Throws when a turn is not Jev's. */
export function buildJagged(match,ply,{expectedCell,reason,known=[],now=new Date()}={}) {
  const turn=turnLog(match)[ply-1];
  if(!turn||!canFlag(turn)||!turn.request)throw new Error('Only a finished match’s recorded Jev decision can be reported.');
  const state=replay(match.actions.slice(0,ply-1)),legal=getLegalActions(state).map(a=>a.cell);
  if(!legal.includes(expectedCell)||expectedCell===turn.cell)throw new Error('Choose a different legal move as the better one.');
  const {clean,removed}=cleanReason(reason,known);if(!clean||clean.replaceAll('[removed]','').trim()==='')throw new Error('Say why the other move is better.');
  const model=text(turn.request.model,MODEL),difficulty=turn.difficulty,rebuilt=buildJevRequest(state,difficulty,turn.request.model),recorded=same(rebuilt,turn.request),stored=match.actions[ply-1].decision;
  const a=turn.analysis,label=v=>v===1?'win':v===0?'draw':v===-1?'loss':null,place=cell=>({cell,coordinate:coordinate(cell)});
  const missing=[];
  if(!recorded)missing.push('questions: the stored request differs from this policy version, so its text is left out');
  if(!turn.usage)missing.push('usage');if(!turn.attempts)missing.push('attempts');if(turn.latencyMs===null)missing.push('latencyMs');if(turn.confidence===null)missing.push('confidence');if(!a)missing.push('evaluation');
  missing.push('reasoning: Jev returns choices and probabilities only');
  const winner=getOutcome(replay(match.actions)).winner;
  return {report:{
    schema:'jevplay.jagged/1',label:'Jagged',subject:'Jev decision reported by a player as a poor move',createdOn:now.toISOString().slice(0,10),sample:false,
    game:{id:'tic-tac-typed',title:'Tic-Tac-Typed',rules:'Three in a row on a 3x3 board. X moves first. Cells 0 to 8 run left to right, top to bottom.',rulesVersion:'ttt/1'},
    build:{modelRequested:model,modelReported:text(turn.modelReported,MODEL),profile:difficulty,policyVersion:text(match.config.policyVersion,VERSION)??POLICY_VERSION,sourceRevision:text(match.config.sourceRevision,HASH),configHash:text(match.configHash,HASH)},
    position:{turn:ply,jevMark:turn.mark,opponentMark:other(turn.mark),board:turn.before,rows:[0,3,6].map(i=>turn.before.slice(i,i+3)),movesSoFar:match.actions.slice(0,ply-1).map((m,i)=>({turn:i+1,mark:i%2?'O':'X',...place(m.cell)}))},
    legalCandidates:(recorded?rebuilt.state.candidates.map(c=>c.cell):legal).map((cell,i)=>({order:i+1,...place(cell),exactResultForJev:label(a?.candidates?.find(c=>c.cell===cell)?.value)})),
    request:recorded?{inputHash:text(stored.inputHash,HASH),state:rebuilt.state,questions:rebuilt.questions}:null,
    answers:Object.fromEntries(Object.entries(rebuilt.questions).map(([id,q])=>[id,answerOf(stored.response?.answers?.[id],Object.keys(q.criteria))])),
    decision:{source:'jev',topPreference:turn.topPreference===null?null:place(turn.topPreference),proposed:turn.proposal===null?null:place(turn.proposal),played:place(turn.cell),overridden:turn.proposal===null?null:turn.proposal!==turn.cell,selectionRule:turn.selectionRule,confidence:turn.confidence},
    timing:{latencyMs:turn.latencyMs,attempts:turn.attempts?turn.attempts.slice(0,5).map(t=>({attempt:number(t.index),httpStatus:number(t.httpStatus),latencyMs:number(t.latencyMs),result:text(t.result,CODE)})):null},
    usage:turn.usage?{inputTokens:number(turn.usage.input_tokens),outputTokens:number(turn.usage.output_tokens)}:null,
    evaluation:a?{method:'exact minimax, computed after the move and never shown to Jev',before:label(a.valueBefore),after:label(a.valueAfter),optimal:a.optimal===true,optimalMoves:a.optimalCells.filter(Number.isInteger).map(place),regret:number(a.regret),errorType:text(a.errorType,CODE),missedImmediateWin:a.missedImmediateWin===true,missedNecessaryBlock:a.missedNecessaryBlock===true}:null,
    outcome:{matchStatus:match.status==='complete'?'complete':'void',jevResult:match.status!=='complete'?null:match.termination==='board'?(winner===null?'draw':winner===turn.mark?'win':'loss'):'win',ending:text(match.termination,CODE),totalTurns:match.actions.length,continuation:match.actions.slice(ply-1).map((m,i)=>({turn:ply+i,mark:(ply-1+i)%2?'O':'X',...place(m.cell),by:['jev','forced','fallback-minimax'].includes(m.decision?.source)?m.decision.source:m.actor==='human'?'human':'unknown'})),recordVerified:match.audit?.ok===true},
    player:{expected:{...place(expectedCell),exactResultForJev:label(a?.candidates?.find(c=>c.cell===expectedCell)?.value)},reason:clean},
    missing
  },removed};
}
