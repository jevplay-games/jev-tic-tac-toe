/** The Reports view: own record, community, match and decision explorers, the per-turn Jev log and Jagged evidence.
 *  Reads only. Nothing here starts a match, asks Jev anything, or sends a report anywhere. */
import {reportGame as game} from './report-game.js';
import {trackReport} from './track.js';

const $=id=>document.getElementById(id);
const el=(tag,text=null,className=null)=>{const node=document.createElement(tag);if(text!==null)node.textContent=String(text);if(className)node.className=className;return node;};
const NONE='Not recorded';
const num=(n,digits=0)=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString(undefined,{maximumFractionDigits:digits}):NONE;
const pct=n=>typeof n==='number'?`${(n*100).toFixed(1)}%`:'No data';
const ms=n=>typeof n==='number'?n>=1000?`${(n/1000).toFixed(2)} s`:`${Math.round(n)} ms`:NONE;
const share=(n,of)=>of?`${pct(n/of)} (${num(n)} of ${num(of)})`:'No data (0)';
const day=at=>typeof at==='number'?new Date(at).toLocaleDateString(undefined,{timeZone:'UTC',year:'numeric',month:'short',day:'numeric'}):NONE;
const when=at=>typeof at==='number'?new Date(at).toLocaleString():NONE;
const short=hash=>typeof hash==='string'?hash.slice(0,8):NONE;
const words=code=>String(code??NONE).replaceAll('_',' ');
const profile=value=>game.profiles.find(([v])=>v===value)?.[1]??value;
const side=value=>game.sides.find(([v])=>v===String(value))?.[1]??value;
const SOURCE={jev:'Jev',forced:'Forced',human:'Player','fallback-minimax':'Fallback',fallback:'Fallback','local-minimax':'Local opponent',local:'Local opponent',unknown:'Not recorded'};
const SMALL=20;
const sample=n=>n<SMALL?` · small sample`:'';
const result=m=>m.status==='void'?'Void':({win:'You won',draw:'Draw',loss:'You lost'}[m.outcome]??'In progress');

function row(values){const tr=el('tr');values.forEach((value,i)=>{const cell=el(i?'td':'th');if(!i)cell.setAttribute('scope','row');if(value instanceof Node)cell.append(value);else cell.textContent=String(value??NONE);tr.append(cell);});return tr;}
/** Every table scrolls inside its own labelled, focusable region, so the page never scrolls sideways. */
function table(label,heads,rows,empty='Nothing recorded for these filters.'){
  if(!rows.length)return el('p',empty,'empty');
  const wrap=el('div',null,'table-scroll');wrap.setAttribute('role','region');wrap.setAttribute('aria-label',label);wrap.setAttribute('tabindex','0');
  const t=el('table'),head=el('thead'),tr=el('tr'),body=el('tbody');heads.forEach(h=>{const th=el('th',h);th.setAttribute('scope','col');tr.append(th);});
  head.append(tr);body.append(...rows.map(row));t.append(head,body);wrap.append(t);return wrap;
}
function facts(rows){const box=el('div',null,'key-values');for(const [k,v] of rows){const line=el('div',null,'kv');line.append(el('span',k),el('strong',v??NONE));box.append(line);}return box;}
function cards(rows){const grid=el('div',null,'metric-grid');for(const [label,value,note] of rows){const card=el('div',null,'metric');card.append(el('span',label),el('strong',value),el('small',note));grid.append(card);}return grid;}
function block(title,note,...nodes){const section=el('section',null,'jv-panel');section.append(el('h2',title));if(note)section.append(el('p',note,'muted'));section.append(...nodes);return section;}
function button(text,action,className='subtle'){const b=el('button',text,className);b.setAttribute('type','button');b.addEventListener('click',action);return b;}
function fill(select,options,keep=select.value){select.replaceChildren(...options.map(([value,label])=>{const o=el('option',label);o.setAttribute('value',value);return o;}));select.value=options.some(([v])=>v===keep)?keep:options[0][0];}

const SVG='http://www.w3.org/2000/svg';
const OUTCOMES=[['wins','Wins'],['draws','Draws'],['losses','Losses']];
function trendPanel(title,points,bucketMs){
  const unit=bucketMs===86400000?'day':'week';
  if(!points.length)return block(title,null,el('p','No finished matches for these filters.','empty'));
  const svg=document.createElementNS(SVG,'svg'),width=Math.max(20,points.length)*16,max=Math.max(...points.map(p=>p.games)),games=points.reduce((a,p)=>a+p.games,0);
  svg.setAttribute('viewBox',`0 0 ${width} 100`);svg.setAttribute('class','trend');svg.setAttribute('role','img');svg.setAttribute('aria-label',`${games} finished matches by ${unit}, ${day(points[0].start)} to ${day(points.at(-1).start)}. The table below has every figure.`);
  points.forEach((p,i)=>{let y=98;for(const [key] of OUTCOMES){const h=p[key]/max*94;if(!h)continue;y-=h;const r=document.createElementNS(SVG,'rect');for(const [k,v] of Object.entries({x:i*16+2,y,width:12,height:h,class:`is-${key}`}))r.setAttribute(k,v);svg.append(r);}});
  const legend=el('p',null,'trend-legend');for(const [key,label] of OUTCOMES)legend.append(el('span',label,`is-${key}`));
  const quality=points.some(p=>'jevDecisions' in p);
  return block(title,`Finished matches per UTC ${unit}, from the player’s side. ${unit==='week'?'Weeks':'Days'} without a match are left out.`,svg,legend,table(`${title} figures`,[unit==='week'?'Week of':'Day','Games','W / D / L','Result rate',...(quality?['Jev optimal']:[])],[...points].reverse().map(p=>[day(p.start),p.games,`${p.wins} / ${p.draws} / ${p.losses}`,pct(p.resultRate),...(quality?[share(p.jevOptimal,p.jevDecisions)]:[])])));
}
/** Jev's own play. Forced and fallback moves are counted beside it and never in it. */
function qualityPanels(q){
  const n=q.jev.n,grid=el('div',null,'analytics-grid');
  const measured=(label,group,name)=>table(label,['','Decisions','Optimal','Mean regret','Median time'],Object.entries(group).map(([k,v])=>[name(k),v.n,pct(v.optimalRate),num(v.meanRegret,3),ms(v.p50LatencyMs)]));
  grid.append(
    block('How Jev’s mistakes cost it',game.qualityNote,facts([...game.errors.map(([k,label])=>[label,share(q.errors[k]??0,n)]),['Missed an immediate win',share(q.missedWins.n,q.missedWins.of)],['Missed a needed block',share(q.missedBlocks.n,q.missedBlocks.of)]])),
    block('Confidence against results','A well-behaved model is right more often when it reports more confidence. Watch for high bands with a low optimal rate.',table('Confidence bands',['Reported confidence','Decisions','Optimal'],q.confidenceBands.map(b=>[`${Math.round(b.lower*100)} to ${Math.round(b.upper*100)}%`,b.n,b.n?`${pct(b.optimalRate)}${sample(b.n)}`:'No data'])),el('p',`${num(q.withoutConfidence)} decisions have no recorded confidence.`,'muted')),
    block('Jev’s decision time','Server time for the whole decision, retries included.',facts([['Decisions timed',num(q.latencyMs.n)],['Median',ms(q.latencyMs.p50)],['95th percentile',ms(q.latencyMs.p95)],['99th percentile',ms(q.latencyMs.p99)],['Slowest',ms(q.latencyMs.max)]])),
    block('Errors, retries and fallback','These moves are not Jev’s and are left out of its quality figures.',facts([['Requests sent',num(q.attempts)],['Retries',num(q.retries)],...Object.entries(q.attemptResults).map(([k,v])=>[`Request result: ${words(k)}`,num(v)]),['Fallback moves',num(q.fallback)],...Object.entries(q.fallbackReasons).map(([k,v])=>[`Fallback cause: ${words(k)}`,num(v)]),['Forced moves',num(q.forced)]])),
    block('Jev by profile',null,measured('Jev by profile',q.byProfile,profile)),
    block('Jev by turn',null,measured('Jev by turn',q.byPly,k=>`Turn ${k}`)),
    block('Jev by build','A build is one model, profile, policy and code version. Compare builds, don’t average them.',measured('Jev by build',q.byBuild,short))
  );
  return [cards([['Jev decisions',num(n),`${num(q.computerMoves)} computer moves in all${sample(n)}`],['Optimal',pct(q.jev.optimalRate),`${num(q.jev.optimal)} of ${num(n)} decisions`],['Mean regret',num(q.jev.meanRegret,3),'0 is perfect, 2 turns a win into a loss'],['Mean confidence',pct(q.confidence.mean),`${num(q.confidence.n)} decisions reported one`]]),grid];
}

export function initReports({api,state,message,notice,download,movesCsv,csv,sources}) {
  let tab='record',visible=false,scope='world',playerId=null,builds=[],matchNext=null,decisionNext=null,playerNext=null,leaderNext=null;
  let logged=null,chosen=null,evidence=null; // chosen: null picks the turn worth reading first
  const flags=new Map(),stale=new Set(['record','community','matches','decisions']),tickets={};
  // Only the newest request of a kind may paint, so a slow answer never overwrites a later filter.
  const latest=kind=>{const id=tickets[kind]=(tickets[kind]??0)+1;return()=>tickets[kind]===id;};
  const query=values=>new URLSearchParams(Object.entries(values).filter(([,v])=>v!==''&&v!==null&&v!==undefined)).toString();
  const ready=()=>state().backend;
  const offline='Reports need the game service. Your game is unchanged.';
  const read=prefix=>Object.fromEntries(['difficulty','mark','config','days','outcome','ranked','source','quality','confidence'].flatMap(name=>$(`${prefix}-${name}`)?[[name,$(`${prefix}-${name}`).value]]:[]));
  const buildName=b=>`${profile(b.difficulty)} · ${b.modelId??NONE} · ${b.current?'this build':`last played ${day(b.lastAt)}`} · ${num(b.games)} games · ${short(b.configHash)}`;

  // ---- Tabs: arrow keys move between them, as in any tab list. ----
  const tabs=()=>document.querySelectorAll('[data-report]');
  function showTab(name,focus=false){
    tab=name;
    for(const t of tabs()){const on=t.dataset.report===name;t.setAttribute('aria-selected',String(on));t.setAttribute('tabindex',on?'0':'-1');t.classList.toggle('selected',on);$(`report-${t.dataset.report}`).hidden=!on;if(on&&focus)t.focus();}
    load();
  }
  /** A tab the player picked, unlike one the page shows by itself. */
  function pickTab(name,focus){if(name!==tab)trackReport(name);showTab(name,focus);}
  function load(){
    if(!visible)return;
    if(tab==='log')return renderLog();
    if(!stale.has(tab))return;stale.delete(tab);
    return {record:loadRecord,community:()=>Promise.all([loadCommunity(),loadLeaderboard()]),matches:()=>loadMatches(),decisions:()=>loadDecisions()}[tab]();
  }

  // ---- My record ----
  async function loadRecord(){
    const current=latest('record');if(!ready()){$('record-coverage').textContent=offline;return;}
    $('record-coverage').textContent='Loading your record…';
    try{
      const data=await api(`/api/analytics?${query(read('record'))}`);if(!current())return;
      const s=data.summary,c=data.coverage;
      fill($('record-config'),[['all','All builds'],['current','This build'],...data.builds.map(b=>[b.configHash,buildName(b)])]);fill($('matches-config'),[['all','All builds'],['current','This build'],...data.builds.map(b=>[b.configHash,buildName(b)])]);fill($('decisions-config'),[['all','All builds'],['current','This build'],...data.builds.map(b=>[b.configHash,buildName(b)])]);
      $('record-coverage').textContent=`${num(c.matchesIncluded)} finished matches across ${num(c.buildsIncluded)} ${c.buildsIncluded===1?'build':'builds'}${c.buildsIncluded>1?', mixed together: pick one build to compare like with like':''}${c.truncated?`. Newest ${c.newestLimit} only`:''}.`;
      $('record-summary').replaceChildren(cards([['Finished matches',num(s.matches),`${s.wins} wins · ${s.draws} draws · ${s.losses} losses`],['Your result rate',pct(s.resultRate),`Wins plus half of draws, over ${num(s.matches)} matches${sample(s.matches)}`],['Ranked matches',num(s.rankedEligible),`${num(s.matches-s.rankedEligible)} unranked · ${num(s.void)} void`],['Resigned or expired',num(s.forfeits),'Counted as losses'],['Best win streak',num(s.bestWinStreak),`Current streak ${num(s.currentWinStreak)}`]]),trendPanel('Your results over time',data.trend.points,data.trend.bucketMs));
      $('record-quality').replaceChildren(...qualityPanels(data.quality));
      sources?.(s);
    }catch(e){if(current()){$('record-coverage').textContent=message(e);stale.add('record');}}
  }

  // ---- Community ----
  function clearCommunity(text){$('community-coverage').textContent=text;for(const id of ['community-summary','community-players','community-jev'])$(id).replaceChildren();$('players-more').hidden=true;}
  async function loadCommunity(more=false){
    const current=latest('community');if(!ready()){clearCommunity(offline);return;}
    if(!more)clearCommunity('Loading…');
    try{
      const data=await api(`/api/reports/community?${query({scope,...read('community'),player:playerId,...(more?playerNext??{}:{})})}`);if(!current())return;
      const t=data.totals,where={world:'the whole world',server:'your verified Discord server',channel:'your verified Discord channel'}[scope],older=data.builds.filter(b=>!b.current).reduce((a,b)=>a+b.games,0);
      builds=data.builds;if(!playerId)fill($('community-config'),[['current','This build'],['all','All builds, mixed'],...builds.map(b=>[b.configHash,buildName(b)])]);fillLeaderBuilds();
      if(!more){
        $('community-coverage').textContent=`${num(t.games)} verified ranked matches by ${num(t.players)} ${t.players===1?'player':'players'} in ${where}, ${data.config==='all'?`across ${num(t.builds)} builds, mixed together`:data.config==='current'?'on this build':'on the chosen build'}.${data.config==='current'&&older?` ${num(older)} more were played on older builds: choose All builds or one build to see them.`:''}`;
        const table_=table('Results by profile and mark',['Profile','Side','Build','Games','W / D / L','Result rate'],data.cells.map(c=>[profile(c.difficulty),side(c.humanMark),short(c.configHash),c.games,`${c.wins} / ${c.draws} / ${c.losses}`,`${pct(c.resultRate)}${sample(c.games)}`]),'No verified ranked matches for these filters.');
        $('community-summary').replaceChildren(...(data.player?[playerHeading(data.player)]:[]),cards([['Ranked matches',num(t.games),`${num(t.wins)} wins · ${num(t.draws)} draws · ${num(t.losses)} losses`],['Players’ result rate',pct(t.resultRate),`Wins plus half of draws, over ${num(t.games)} matches${sample(t.games)}`],['Players',num(t.players),'Signed in, ranked and active'],['Resigned or expired',num(t.forfeits),'Counted as losses']]),trendPanel(data.player?'Results over time':'Community results over time',data.trend,data.bucketMs),block('By profile, side and build',null,table_));
      }
      if(data.player){$('community-players').replaceChildren(el('p','Only ranked result counts are public. This player’s moves, timings and Jev records are theirs alone.','empty'));$('community-jev').replaceChildren();return;}
      const rows=data.players.map(p=>[button(p.displayName,()=>{playerId=p.playerId;loadCommunity();$('community-title').focus();},'jv-link-btn'),p.games,`${p.wins} / ${p.draws} / ${p.losses}`,`${pct(p.resultRate)}${sample(p.games)}`,p.forfeits,p.builds]);
      if(more)$('community-players').querySelector('tbody').append(...rows.map(row));else $('community-players').replaceChildren(table('Players',['Player','Games','W / D / L','Result rate','Resigned or expired','Builds'],rows,'No ranked players for these filters yet.'));
      playerNext=data.next;$('players-more').hidden=!playerNext;
      if(!more)$('community-jev').replaceChildren(...(data.jev.withheld?[el('p',`Jev’s play is shown here once ${data.jev.minimumPlayers} players have ranked matches for these filters. So far: ${data.jev.players}. With fewer, the figures could describe one person’s games.`,'empty')]:[el('p',`Pooled over ${num(data.jev.matchesIncluded)} ranked matches by ${num(data.jev.players)} players${data.totals.games>data.jev.newestLimit?`, newest ${data.jev.newestLimit}`:''}.`,'muted'),...qualityPanels(data.jev.quality)]));
    }catch(e){if(current()){clearCommunity(message(e));if(e.status!==403)stale.add('community');}}
  }
  function playerHeading(p){const box=el('div',null,'button-row');box.append(el('h3',p.displayName),button('Back to everyone',()=>{playerId=null;loadCommunity();$('community-title').focus();}));return box;}
  function fillLeaderBuilds(){fill($('leader-build'),[['','This build'],...builds.filter(b=>!b.current&&b.difficulty===$('leader-profile').value).map(b=>[b.configHash,buildName(b)])]);}
  async function loadLeaderboard(next=false){
    const current=latest('leaders');if(!ready()){$('leader-note').textContent=offline;return;}
    try{
      const data=await api(`/api/leaderboard?${query({scope,difficulty:$('leader-profile').value,mark:$('leader-mark').value,config:$('leader-build').value,...(next?leaderNext??{}:{})})}`);if(!current())return;leaderNext=data.next;
      const me=state().me?.user?.id;
      $('leader-table').replaceChildren(...data.entries.map(r=>{const tr=row([r.provisional?'Provisional':r.rank,`${r.displayName}${r.playerId===me?' (you)':''}`,pct(r.resultRate),r.wins,r.draws,r.losses,r.games]);return tr;}));
      $('leader-note').textContent=data.entries.length?`Result rate = (wins + 0.5 × draws) / games. Build ${short(data.configHash)}.`:'No verified results on this build yet. Older builds are in the Build list when they have results.';$('leader-more').hidden=!leaderNext;
    }catch(e){if(!current())return;$('leader-table').replaceChildren();$('leader-note').textContent=message(e);$('leader-more').hidden=true;}
  }

  // ---- Match explorer ----
  async function loadMatches(more=false){
    const current=latest('matches');if(!ready()){$('matches-note').textContent=offline;return;}
    $('matches-note').textContent='Loading your matches…';
    try{
      const data=await api(`/api/reports/matches?${query({...read('matches'),...(more?matchNext??{}:{})})}`);if(!current())return;matchNext=data.next;
      if(!more)$('matches-table').replaceChildren();
      $('matches-table').append(...data.matches.map(m=>row([button('Open log',()=>openMatch(m.id),'jv-link-btn'),when(m.startedAt),profile(m.difficulty),side(m.humanMark),`${result(m)}${m.termination&&m.termination!=='board'?` (${words(m.termination)})`:''}`,m.eligible?'Ranked':'Unranked',m.moves,m.jevDecisions,m.nonOptimal??'After the match',m.fallback,m.forced,short(m.configHash)])));
      $('matches-note').textContent=data.total?`${num(data.total)} ${data.total===1?'match':'matches'} for these filters.`:'No matches for these filters yet.';$('matches-more').hidden=!matchNext;
    }catch(e){if(current()){$('matches-note').textContent=message(e);stale.add('matches');}}
  }
  async function openMatch(id,ply=null){
    const live=state().match;
    try{logged=live?.id===id?null:await api(`/api/matches/${id}`);chosen=ply?ply-1:null;evidence=null;showTab('log');trackReport('log');$('log-title').focus();}
    catch(e){notice(message(e));}
  }

  // ---- Decision explorer ----
  const decisionRow=d=>[button('Inspect',()=>openMatch(d.matchId,d.ply),'jv-link-btn'),day(d.finishedAt),profile(d.difficulty),d.ply,SOURCE[d.source]??d.source,game.place(d.cell),d.optimal===null?NONE:d.optimal?'Yes':'No',d.optimal===false?d.optimalCells.map(game.place).join(', ')||NONE:'',d.errorType?words(d.errorType):'',typeof d.confidence==='number'?pct(d.confidence):d.source==='jev'?NONE:'Not Jev',ms(d.latencyMs),d.attempts,d.fallbackReason?words(d.fallbackReason):'',({win:'Player won',draw:'Draw',loss:'Jev’s side won'})[d.outcome]??'Void'];
  async function loadDecisions(more=false){
    const current=latest('decisions');if(!ready()){$('decisions-note').textContent=offline;return;}
    $('decisions-note').textContent='Loading decisions…';
    try{
      const data=await api(`/api/reports/decisions?${query({...read('decisions'),...(more?decisionNext??{}:{})})}`);if(!current())return;decisionNext=data.next;
      if(!more)$('decisions-table').replaceChildren();$('decisions-table').append(...data.decisions.map(d=>row(decisionRow(d))));
      $('decisions-note').textContent=data.of?`${num(data.total)} of ${num(data.of)} computer moves match, from your newest ${data.newestMatchLimit} finished matches at most.`:'No finished matches for these filters yet.';$('decisions-more').hidden=!decisionNext;$('decisions-csv').disabled=!data.total;
    }catch(e){if(current()){$('decisions-note').textContent=message(e);stale.add('decisions');}}
  }
  async function decisionsCsv(){
    try{const all=[];let next={offset:0};while(next){const page=await api(`/api/reports/decisions?${query({...read('decisions'),limit:2000,...next})}`);all.push(...page.decisions);next=page.next;}
      download(`${game.slug}-decisions.csv`,csv(all.map(({attemptResults,optimalCells,...d})=>({...d,attemptResults:attemptResults.join(' '),optimalMoves:optimalCells.map(game.place).join(' ')}))),'text/csv');}
    catch(e){notice(message(e));}
  }

  // ---- Jev log ----
  const shownMatch=()=>logged??state().match;
  const flagKey=(match,turn)=>`${match.id}:${turn.ply}`;
  function renderLog(){
    const match=shownMatch(),turns=match?game.turnLog(match):[];
    $('log-current').hidden=!logged||!state().match;$('log-export').hidden=!match;$('log-csv').hidden=!match||!['complete','void'].includes(match.status);
    if(!turns.length){$('log-heading').textContent=match?'Your current game has no moves yet.':'Open a match from Matches or Jev decisions.';$('log-turns').replaceChildren();$('log-detail').replaceChildren();return;}
    const closed=turns[0].closed;if(chosen===null||chosen>=turns.length){const bad=turns.findIndex(t=>t.source==='jev'&&t.analysis?.optimal===false);chosen=Math.max(0,bad>=0?bad:turns.findLastIndex(t=>t.actor!=='human'));}
    $('log-heading').textContent=`${logged?'Match':'Your current game'} · ${match.startedAt?when(match.startedAt):''} · ${profile(match.config.difficulty)} · ${closed?result(match):'in progress, so exact scores and questions stay hidden until it ends'}${match.local?' · browser practice, not Jev':''}`;
    $('log-turns').replaceChildren(...turns.map((t,i)=>{
      const b=button(null,()=>{chosen=i;evidence=null;renderLog();$('log-turns').children[i].children[0].focus();},`log-turn${i===chosen?' selected':''}`),li=el('li');
      if(i===chosen)b.setAttribute('aria-current','true');
      b.append(el('strong',`${t.ply}. ${t.actor==='human'?'You':SOURCE[t.source]??t.source} ${game.place(t.cell)}`),el('small',[t.analysis?.optimal===false?(t.analysis.errorType?words(t.analysis.errorType):'not optimal'):t.analysis?'optimal':'',flags.has(flagKey(match,t))?'flagged':''].filter(Boolean).join(' · ')||'\u00a0'));
      b.addEventListener('keydown',event=>{const to={ArrowDown:i+1,ArrowRight:i+1,ArrowUp:i-1,ArrowLeft:i-1,Home:0,End:turns.length-1}[event.key];if(to===undefined||!turns[to])return;event.preventDefault();chosen=to;evidence=null;renderLog();$('log-turns').children[to].children[0].focus();});
      li.append(b);return li;
    }));
    $('log-detail').replaceChildren(...turnDetail(match,turns[chosen]));
  }
  function turnDetail(match,t){
    const c=match.config??{},boards=el('div',null,'log-boards'),before=el('figure'),after=el('figure'),jev=t.source==='jev';
    before.append(game.board(t.before),el('figcaption',`Before · ${side(t.toMove)} to move`));after.append(game.board(t.after,t.cell),el('figcaption',`After · ${game.place(t.cell)}`));boards.append(before,after);
    const place=x=>x===null||x===undefined?NONE:game.place(x),out=[block(`Turn ${t.ply} · ${t.actor==='human'?'You':SOURCE[t.source]??t.source} · ${game.place(t.cell)}`,t.attribution,boards)];
    if(t.actor!=='human')out.push(block('Proposal and action',null,facts([['Jev’s top preference',jev?place(t.topPreference):'Jev did not decide'],['Move Jev’s answer led to',jev?place(t.proposal):'Jev did not decide'],['Move played',place(t.cell)],['Changed after Jev answered',jev?(t.proposal===null?NONE:t.proposal===t.cell?'No':'Yes'):'Does not apply'],['How the answer became a move',t.selectionRule??(jev?(t.closed?NONE:'After the match'):'Does not apply')],...(t.fallbackReason?[['Why Jev did not decide',words(t.fallbackReason)]]:[]),['Reported confidence',jev?(t.confidence===null?NONE:pct(t.confidence)):'Not Jev'],...(jev?[['Lead over second choice',t.distribution?pct(t.distribution.topMargin):NONE],['Spread of the answer',t.distribution?`${num(t.distribution.entropyBits,2)} bits`:NONE]]:[])])));
    const a=t.analysis;
    out.push(block('Exact result of the move',a?'Worked out after the move. Jev never saw it.':null,a?(game.evaluation?.(t)??facts([['Best result before',game.value(a.valueBefore)],['Result after',game.value(a.valueAfter)],['Optimal',a.optimal?'Yes':'No'],['Optimal moves',a.optimalCells.map(game.place).join(', ')],['Regret',num(a.regret)],['Missed an immediate win',a.missedImmediateWin?'Yes':'No'],['Missed a needed block',a.missedNecessaryBlock?'Yes':'No']])):el('p',t.closed?NONE:'Shown when the match ends.','empty'),...t.factors.map(f=>el('p',f,'factor'))));
    const outcomes=t.candidates.some(x=>x.outcome),features=t.candidates.some(x=>x.features);
    out.push(block('Legal moves',t.candidateOrder==='as_sent'?'In the order Jev received them.':t.actor==='human'?'In the game’s own order.':t.closed?'In the game’s own order. No request to Jev is recorded for this turn.':'In the game’s own order. The order Jev received shows when the match ends.',table('Legal moves',['#','Move','Jev’s preference',...(outcomes?['P(win)','P(draw)','P(loss)']:[]),'Exact result',...(features?['Facts sent with it']:[])],t.candidates.map(x=>[x.order,`${game.place(x.cell)}${x.played?' (played)':''}`,x.preference===null?(jev?NONE:'Not asked'):pct(x.preference),...(outcomes?['win','draw','loss'].map(k=>x.outcome?pct(x.outcome.probabilities[k]):NONE):[]),x.exactValue===null?(t.closed?NONE:'After the match'):game.value(x.exactValue),...(features?[Object.entries(x.features??{}).map(([k,v])=>`${k}: ${v}`).join(', ')]:[])]))));
    if(t.actor!=='human'){
      const questions=(t.questions??[]).map(q=>{const d=el('details'),pre=el('pre',JSON.stringify({instructions:q.instructions,criteria:q.criteria,answer:q.answer??'not recorded'},null,2));d.append(el('summary',`${q.id} · ${q.type} · ${q.answer?`${q.answer.choice}, confidence ${pct(q.answer.confidence)}`:jev?NONE:'no usable answer'}`),pre);return d;});
      out.push(block('Questions and answers','The exact question text, options and probabilities. The model returns no written reasoning.',...(questions.length?questions:[el('p',t.closed?'No question was recorded for this turn.':'Shown when the match ends.','empty')])));
      out.push(block('Requests and timing',null,t.attempts?.length?table('Requests',['Try','Started','HTTP','Time','Result'],t.attempts.map(x=>[x.index,x.startedAt?when(Date.parse(x.startedAt)):NONE,x.httpStatus??'No response',ms(x.latencyMs),words(x.result)])):el('p',t.attempts?'No request was sent.':t.closed?NONE:'Shown when the match ends.','empty'),facts([['Whole decision',ms(t.latencyMs)],['Retries',t.attempts?num(Math.max(0,t.attempts.length-1)):NONE],['Tokens in / out',t.usage?`${num(t.usage.input_tokens)} / ${num(t.usage.output_tokens)}`:NONE],['Request size',t.inputBytes===null?NONE:`${num(t.inputBytes)} bytes`]])));
    }
    out.push(block('Version and outcome',null,facts([...(t.actor==='human'?[]:[['Model asked',t.modelRequested??(t.source==='jev'?c.modelId??NONE:'None')],['Model that answered',t.modelReported??(jev?NONE:'None')]]),['Profile',profile(c.difficulty)],['Policy',c.policyVersion??NONE],['Code version',short(c.sourceRevision)],['Build',short(match.configHash)],...(t.actor==='human'?[]:[['Request fingerprint',short(t.inputHash)]]),['Played at',when(t.acceptedAt)],['Match result',match.status==='complete'?`${result(match)} (${words(match.termination)})`:result(match)],['Record check',match.audit?match.audit.ok?'Passed':`Failed: ${words(match.audit.reason)}`:match.local?'Browser practice, not checked':'After the match']])));
    if(t.missing.length){const list=el('ul',null,'missing');list.append(...t.missing.map(x=>el('li',x)));out.push(block('Not in this record',null,list));}
    if(t.actor!=='human')out.push(flagPanel(match,t));
    const decision=match.actions[t.ply-1].decision;
    if(decision){const d=el('details',null,'jv-panel'),pre=el('pre',JSON.stringify({decision,events:(match.events??[]).filter(e=>e.payload?.ply===t.ply||e.payload?.inputHash&&e.payload.inputHash===t.inputHash)},null,2));d.append(el('summary','Raw stored record for this turn (yours only)'),pre);out.push(d);}
    return out;
  }
  function known(match){const {me}=state();return [me?.user?.displayName,me?.user?.id,me?.context?.guildId,me?.context?.channelId,match.context?.guildId,match.context?.channelId,match.id];}
  function flagPanel(match,t){
    if(!game.canFlag(t))return block('Report this decision',null,el('p',t.source==='jev'?'You can report Jev’s decisions once the match has ended.':`${t.attribution} There is nothing to report about Jev here.`,'empty'));
    const saved=flags.get(flagKey(match,t)),form=el('form',null,'flag-form'),better=el('select'),reason=el('textarea'),status=el('p',null,'muted'),review=el('div',null,'flag-review');
    const options=t.candidates.filter(x=>!x.played).map(x=>[String(x.cell),`${game.place(x.cell)}${x.exactValue===null?'':` · exact ${game.value(x.exactValue).toLowerCase()}`}`]);
    better.setAttribute('id','flag-better');fill(better,options,String(saved?.cell??t.analysis?.optimalCells?.find(c=>c!==t.cell)??options[0]?.[0]));
    reason.setAttribute('id','flag-reason');reason.setAttribute('maxlength',game.REASON_LIMIT);reason.setAttribute('rows','4');reason.value=saved?.reason??'';reason.setAttribute('aria-describedby','flag-warning');
    status.setAttribute('role','status');
    const label=(text,node)=>{const l=el('label',text);l.append(node);return l;},warning=el('p','Don’t type names, contact details or anything private. Recognised details are removed, but a name can slip through, so read the file before you download it.','muted');warning.setAttribute('id','flag-warning');
    const submit=el('button','Flag and review the file','primary');submit.setAttribute('type','submit');
    const reset=()=>{evidence=null;review.replaceChildren();};better.addEventListener('change',reset);reason.addEventListener('input',reset);
    form.append(...(t.analysis?.optimal?[el('p','The exact score says this move was already optimal. The file will say so too.','notice')]:[]),label('Better move',better),label('Why it is better',reason),warning,submit,status);
    form.addEventListener('submit',event=>{
      event.preventDefault();reset();
      try{
        const built=game.buildJagged(match,t.ply,{expectedCell:Number(better.value),reason:reason.value,known:known(match)}),json=JSON.stringify(built.report,null,2);evidence=json;
        flags.set(flagKey(match,t),{cell:Number(better.value),reason:reason.value});status.textContent='Flagged on this page only. Nothing has been sent.';
        const pre=el('pre',json);pre.setAttribute('tabindex','0');pre.setAttribute('aria-label','Exact contents of the evidence file');
        const actions=el('div',null,'button-row');actions.append(button('Download this file',()=>{if(evidence===json)download(`jagged-${game.slug}-turn-${t.ply}.json`,json);},'primary'),button('Remove flag',()=>{flags.delete(flagKey(match,t));evidence=null;renderLog();}));
        review.replaceChildren(el('h3','Review: this is the whole file'),...(built.removed.length?[el('p',`Removed from your reason: ${built.removed.join(', ')}.`,'notice')]:[]),el('p','Labeled Jagged, for TypeSafe. It holds the position, Jev’s question and answer, timing, the exact score and your note. It has no player, Discord, session or match id. You choose where it goes.','muted'),pre,actions);
      }catch(e){status.textContent=e.message;}
    });
    return block('Report this decision to TypeSafe','Makes a file labeled Jagged for you to check and download. The file is not sent anywhere.',form,review);
  }

  // ---- Wiring ----
  const list=[...tabs()];list.forEach((t,i)=>{t.addEventListener('click',()=>pickTab(t.dataset.report));t.addEventListener('keydown',event=>{const to={ArrowRight:(i+1)%list.length,ArrowLeft:(i-1+list.length)%list.length,Home:0,End:list.length-1}[event.key];if(to===undefined)return;event.preventDefault();pickTab(list[to].dataset.report,true);});});
  const on=(prefix,run)=>{for(const name of ['difficulty','mark','config','days','outcome','ranked','source','quality','confidence'])$(`${prefix}-${name}`)?.addEventListener('change',()=>run());};
  on('record',loadRecord);on('community',()=>loadCommunity());on('matches',()=>loadMatches());on('decisions',()=>loadDecisions());
  for(const b of document.querySelectorAll('[data-scope]'))b.addEventListener('click',()=>{scope=b.dataset.scope;playerId=null;leaderNext=null;for(const x of document.querySelectorAll('[data-scope]')){x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',String(x===b));}loadCommunity();loadLeaderboard();});
  $('leader-profile').addEventListener('change',()=>{fillLeaderBuilds();loadLeaderboard();});for(const id of ['leader-mark','leader-build'])$(id).addEventListener('change',()=>loadLeaderboard());
  $('leader-more').addEventListener('click',()=>loadLeaderboard(true));$('players-more').addEventListener('click',()=>loadCommunity(true));$('matches-more').addEventListener('click',()=>loadMatches(true));$('decisions-more').addEventListener('click',()=>loadDecisions(true));$('decisions-csv').addEventListener('click',decisionsCsv);
  $('refresh-reports').addEventListener('click',()=>{for(const name of ['record','community','matches','decisions'])stale.add(name);load();});
  $('log-current').addEventListener('click',()=>{logged=null;chosen=null;evidence=null;renderLog();});
  $('log-export').addEventListener('click',()=>{const m=shownMatch();if(m)download(`${game.slug}-${m.id}.json`,m);});$('log-csv').addEventListener('click',()=>{const m=shownMatch();if(m)download(`${game.slug}-${m.id}-moves.csv`,movesCsv(m),'text/csv');});
  showTab('record');
  return {
    show(){visible=true;return load();},hide(){visible=false;},openMatch,current:()=>tab,
    /** The game moved on. Repaint only what follows it, and never under a report being written. */
    matchChanged(){const m=state().match;if(m&&['complete','void'].includes(m.status))for(const name of ['record','community','matches','decisions'])stale.add(name);if(visible&&(tab!=='log'||(!logged&&!evidence&&!['flag-reason','flag-better'].includes(document.activeElement?.id))))load();},
    refresh(){for(const name of ['record','community','matches','decisions'])stale.add(name);load();}
  };
}
