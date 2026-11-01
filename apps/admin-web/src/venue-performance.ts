/** Bounded, observation-only performance entries. Never a business revision. */
let sequence=0;
const counts=new Map<string,number>();
export function venueCommandSequence(){return sequence;}
export function measureVenuePhase<T>(phase:string,work:()=>T):T {
  const start=performance.now();if(phase==='command')sequence++;
  try{return work();}finally{recordVenuePhase(phase,start);}
}
export function recordVenuePhase(phase:string,start:number,detail:Record<string,unknown>={}){
  const name=`venue:${phase}`,count=(counts.get(name)||0)+1;
  if(count>128){performance.clearMeasures(name);counts.set(name,1);}else counts.set(name,count);
  performance.measure(name,{start,end:performance.now(),detail:{sequence,...detail}});
}
