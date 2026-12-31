/** What the shared Reports page needs to know about this game. */
import {coordinate} from './game/rules.js';
import {turnLog,canFlag,buildJagged,REASON_LIMIT} from './game/jevlog.js';
const SVG='http://www.w3.org/2000/svg';
export const reportGame={
  slug:'tic-tac-typed',turnLog,canFlag,buildJagged,REASON_LIMIT,
  profiles:[['easy','Easy'],['normal','Normal'],['hard','Hard'],['jev','Jev']],
  sides:[['X','X'],['O','O']],
  place:coordinate,
  value:v=>v===1?'Win':v===0?'Draw':v===-1?'Loss':'Not recorded',
  errors:[['win_to_draw','Win thrown to a draw'],['win_to_loss','Win thrown to a loss'],['draw_to_loss','Draw thrown to a loss']],
  qualityNote:'Optimal means no other move had a better result under exact minimax. Scores are computed after the move and never shown to Jev.',
  /** A small, labelled picture of a stored position. */
  board(before,played=null){
    const svg=document.createElementNS(SVG,'svg'),rows=[0,3,6].map(i=>[...before.slice(i,i+3)].map(c=>c==='.'?'empty':c).join(', '));
    svg.setAttribute('viewBox','0 0 96 96');svg.setAttribute('class','log-board');svg.setAttribute('role','img');
    svg.setAttribute('aria-label',`Board, top to bottom: ${rows.join('; ')}${played===null?'':`. Played ${coordinate(played)}`}`);
    for(let cell=0;cell<9;cell++){
      const x=cell%3*32,y=Math.floor(cell/3)*32,box=document.createElementNS(SVG,'rect'),label=document.createElementNS(SVG,'text');
      for(const [k,v] of Object.entries({x:x+1,y:y+1,width:30,height:30,class:cell===played?'is-played':''}))box.setAttribute(k,v);
      for(const [k,v] of Object.entries({x:x+16,y:y+17,class:before[cell]==='.'?'is-empty':''}))label.setAttribute(k,v);
      label.textContent=before[cell]==='.'?coordinate(cell):before[cell]==='X'?'×':'○';svg.append(box,label);
    }
    return svg;
  }
};
