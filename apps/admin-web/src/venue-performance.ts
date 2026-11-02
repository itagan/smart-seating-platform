/** Bounded, observation-only performance entries. Never a business revision. */
let sequence=0;
const counts=new Map<string,number>();
export function venueCommandSequence(){return sequence;}
export function measureVenuePhase<T>(phase:string,work:()=>T,detail:Record<string,unknown>={}):T {
  const start=performance.now();if(phase==='command')sequence++;
  try{return work();}finally{recordVenuePhase(phase,start,detail);}
}
let inputSerial=0;
let input:{operationId:string;at:number;trusted:boolean;action:string}|null=null;
export function observeVenueInput(event:Event){
 const target=event.target instanceof Element?event.target.closest<HTMLElement>('[data-venue-operation]'):null;
 if(!target)return;
 input={operationId:`input-${++inputSerial}`,at:performance.now(),trusted:event.isTrusted,action:target.dataset.venueOperation!};
 recordVenuePhase('input',input.at,input);
}
export function takeVenueInput(){const value=input;input=null;return value&&performance.now()-value.at<1000?value:null;}
export function recordVenuePhase(phase:string,start:number,detail:Record<string,unknown>={}){
  const name=`venue:${phase}`,count=(counts.get(name)||0)+1;
  if(count>128){performance.clearMeasures(name);counts.set(name,1);}else counts.set(name,count);
  performance.measure(name,{start,end:performance.now(),detail:{sequence,...detail}});
}
