/** Qualification accepts hashed raw evidence, never a standalone PASS declaration. */
export type EvidenceLink={role:string;SHA256:string;verified:boolean;data:any};
export type StructuredProof={id:string;status:string;evidence?:{schemaVersion:number;deviceID?:string;links?:EvidenceLink[]};};
const sha=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const finite=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const p95=(xs:number[])=>[...xs].sort((a,b)=>a-b)[Math.ceil(xs.length*.95)-1];
export function qualificationEvidenceValid(proof:StructuredProof,context:{profile:string;seats:number|null;objects:number|null;build:string;source:string;method:string;scene:string;policy:string;config:string;heapLimit:number;feedbackLimit:number;firstReadyLimit:number;sampleCount:number},validDeviceRuns:(runs:any[])=>boolean){
 const evidence=proof.evidence,links=evidence?.links;
 if(evidence?.schemaVersion!==1||!links?.length||links.some(l=>!l.verified||!sha(l.SHA256)||!l.data))return false;
 const get=(role:string)=>links.filter(l=>l.role===role).map(l=>l.data);
 const same=(d:any)=>d.profile===context.profile&&d.buildSHA256===context.build&&d.policySHA256===context.policy&&d.renderConfigSHA256===context.config;
 if(['primary-device','compatibility-device'].includes(proof.id)){
  const runs=get('run'),target=proof.id==='primary-device'?16:8;
  if(!evidence.deviceID||!validDeviceRuns(runs))return false;
  const devices=new Set(runs.map(r=>[r.environment?.deviceID,r.environment?.chip,r.environment?.memoryBytes,r.webgl?.renderer].join('|')));
  return devices.size===1&&runs.every(r=>r.schemaVersion>=3&&r.environment?.deviceID===evidence.deviceID&&finite(r.environment?.memoryBytes)&&Math.abs(r.environment.memoryBytes/1073741824-target)<1&&r.environment?.chip&&r.environment?.os&&r.webgl?.renderer&&/Apple|NVIDIA|AMD|Radeon|Intel|Adreno|Mali/i.test(r.webgl.renderer)&&!/swiftshader|llvmpipe|software/i.test(r.webgl.renderer)&&r.renderConfigSHA256===context.config&&r.environment?.methodSHA256===context.method&&r.environment?.sourceSHA256===context.source&&r.fixtureSHA256===context.scene&&r.actualViewport?.width===r.viewport?.width&&r.actualViewport?.height===r.viewport?.height&&r.identityBefore?.length===context.seats&&equal(r.identityBefore,r.identityAfter)&&r.memory?.some((m:any)=>m.processRSS?.length));
 }
 if(proof.id==='identity-protection'){
  const cases=get('identity').flatMap(d=>same(d)?d.cases||[]:[]);
  const names=['move-allocation','copy-fresh-unlocked','dangerous-delete','dangerous-seat-reduction','template-upgrade','stale-candidate','historical-isolation','atomic-batch-failure'];
  const validCase=(c:any)=>{
   if(c.status!=='PASS'||!sha(c.rawTraceSHA256)||!links.some(l=>l.role==='trace'&&l.SHA256===c.rawTraceSHA256))return false;
   const before=c.before,after=c.after;
   if(!before||!after||!Array.isArray(before.entities)||!before.entities.length||!Array.isArray(after.entities)||!Array.isArray(before.seats)||!Array.isArray(after.seats)||!Array.isArray(before.assignments)||!Array.isArray(after.assignments)||!Number.isInteger(before.revision)||!Number.isInteger(after.revision)||before.revision<0||after.revision<0)return false;
   const ids=(xs:any[],key:string)=>xs.map(x=>x[key]);
   for(const state of [before,after])if(state.entities.some((e:any)=>typeof e.entityId!=='string'||!e.entityId||typeof e.locked!=='boolean')||state.assignments.some((a:any)=>typeof a.personId!=='string'||!a.personId||typeof a.seatId!=='string'||!state.seats.some((s:any)=>s.seatId===a.seatId))||new Set(ids(state.entities,'entityId')).size!==state.entities.length||new Set(ids(state.seats,'seatId')).size!==state.seats.length||state.seats.some((s:any)=>typeof s.seatId!=='string'||!s.seatId||typeof s.anchorId!=='string'||!s.anchorId||typeof s.locked!=='boolean'||!state.entities.some((e:any)=>e.entityId===s.entityId))||new Set(ids(state.assignments,'personId')).size!==state.assignments.length||new Set(ids(state.assignments,'seatId')).size!==state.assignments.length)return false;
   if(c.name==='move-allocation')return before.assignments.length>0&&before.assignments.some((a:any)=>a.locked===true)&&equal(ids(before.entities,'entityId'),ids(after.entities,'entityId'))&&equal(before.seats,after.seats)&&equal(before.assignments,after.assignments)&&after.revision===before.revision+1&&before.entities.every((e:any,i:number)=>e.locked===after.entities[i].locked)&&before.entities.some((e:any,i:number)=>['x','z','rotationY'].some(key=>e[key]!==after.entities[i][key]));
   if(c.name==='copy-fresh-unlocked'){
    const added=after.entities.filter((e:any)=>!before.entities.some((b:any)=>b.entityId===e.entityId)),addedSeats=after.seats.filter((s:any)=>!before.seats.some((b:any)=>b.seatId===s.seatId));
    return added.length>0&&added.every((e:any)=>e.locked===false)&&addedSeats.every((s:any)=>s.locked===false&&added.some((e:any)=>e.entityId===s.entityId))&&before.entities.every((e:any)=>after.entities.some((a:any)=>equal(a,e)))&&before.seats.every((s:any)=>after.seats.some((a:any)=>equal(a,s)))&&equal(before.assignments,after.assignments)&&after.revision===before.revision+1;
   }
   if(c.name==='historical-isolation')return sha(before.publishedSHA256)&&before.publishedSHA256===after.publishedSHA256&&!equal(before.entities,after.entities)&&after.revision>before.revision;
   if(!equal(before,after)||c.outcome!=='blocked'||typeof c.error!=='string'||!c.error.trim())return false;
   if(['dangerous-delete','dangerous-seat-reduction'].includes(c.name)&&!before.seats.some((s:any)=>(s.locked||before.assignments.some((a:any)=>a.seatId===s.seatId))&&c.targetSeatIds?.includes(s.seatId)))return false;
   if(c.name==='stale-candidate'&&!(c.intentRevision<before.revision&&c.newInputBefore&&equal(c.newInputBefore,c.newInputAfter)))return false;
   if(c.name==='atomic-batch-failure'&&!(c.targetEntityIds?.length>=2&&c.targetEntityIds.every((id:string)=>before.entities.some((e:any)=>e.entityId===id))))return false;
   return true;
  };
  return names.every(name=>cases.some(c=>c.name===name&&validCase(c)));
 }
 if(proof.id==='presented-feedback'){
  const traces=get('presentation').filter(same),samples=traces.flatMap(d=>d.samples||[]);
  return traces.length>0&&traces.every(d=>d.source==='gpu-present-trace'&&typeof d.correlationMethod==='string'&&d.correlationMethod.length>20)&&samples.length>=context.sampleCount&&new Set(samples.map(s=>s.token)).size===samples.length&&samples.every(s=>typeof s.token==='string'&&s.token.startsWith('candidate:')&&s.token===s.submittedToken&&s.token===s.presentedToken&&s.trustedInput===true&&finite(s.inputAtMs)&&finite(s.submittedAtMs)&&finite(s.presentedAtMs)&&s.presentedAtMs>=s.submittedAtMs&&s.submittedAtMs>=s.inputAtMs&&sha(s.traceSHA256)&&links.some(l=>l.role==='trace'&&l.SHA256===s.traceSHA256&&l.data.adapter==='gpu-present-flow-v1'&&typeof s.flowID==='string'&&typeof s.frameID==='string'&&l.data.frames?.some((f:any)=>f.flowID===s.flowID&&f.frameID===s.frameID&&f.token===s.token&&f.inputAtMs===s.inputAtMs&&f.submittedAtMs===s.submittedAtMs&&f.presentedAtMs===s.presentedAtMs)))&&p95(samples.map(s=>s.presentedAtMs-s.inputAtMs))<=context.feedbackLimit;
 }
 if(proof.id==='cold-ready'){
  const cases=get('cold').filter(same).flatMap(d=>d.cases||[]);
  return cases.length===10&&new Set(cases.map(c=>c.browserPID)).size===10&&new Set(cases.map(c=>c.contextID)).size===10&&[1,2].every(dpr=>{const group=cases.filter(c=>c.dpr===dpr);return group.length===5&&new Set(group.map(c=>c.browserPID)).size===5&&new Set(group.map(c=>c.contextID)).size===5&&group.every(c=>Number.isInteger(c.browserPID)&&c.browserPID>0&&typeof c.contextID==='string'&&c.contextID.length>0&&c.cachePolicy==='cleared-process-and-data'&&c.backend==='native'&&c.sceneObjects===context.objects&&c.sceneSeats===context.seats&&c.sceneSHA256===context.scene&&finite(c.requestAtMs)&&finite(c.geometryReadyAtMs)&&finite(c.interactiveAtMs)&&c.geometryReadyAtMs>=c.requestAtMs&&c.geometryReadyAtMs-c.requestAtMs<=context.firstReadyLimit&&c.interactiveAtMs>=c.geometryReadyAtMs&&c.editedAndUndone===true);});
 }
 if(proof.id==='resource-recovery'){
  const resources=get('resource').filter(same),recovery=get('recovery').filter(same).flatMap(d=>d.cases||[]);
  return resources.length>0&&resources.every(d=>d.elapsedMs>=1800000&&d.viewPairs>=100&&d.samples?.length>=3&&d.samples.every((s:any)=>finite(s.elapsedMs)&&finite(s.jsHeapBytes)&&s.jsHeapBytes<=context.heapLimit&&finite(s.processRSSBytes)&&s.processRSSBytes>0&&finite(s.gpuBytes)&&s.gpuBytes>0)&&d.samples.at(-1).elapsedMs-d.samples[0].elapsedMs>=1800000&&d.trendReview?.status==='PASS'&&typeof d.trendReview?.method==='string'&&d.trendReview.method.length>20)&&['context-loss','module-failure','initialization-failure','physical-input-interruption'].every(name=>recovery.some(c=>c.name===name&&c.status==='PASS'&&c.returnedTo2D===true&&c.revisionBefore===c.revisionAfter&&sha(c.confirmedBeforeSHA256)&&c.confirmedBeforeSHA256===c.confirmedAfterSHA256&&sha(c.pendingBeforeSHA256)&&c.pendingBeforeSHA256===c.pendingAfterSHA256&&(name!=='physical-input-interruption'||c.inputSource==='physical-mouse-or-trackpad')));
 }
 // Production adapter and its raw service/Solver/release collectors are a separate phase.
 return false;
}
