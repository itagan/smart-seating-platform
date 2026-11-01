import {expect,test} from 'vitest';
import {qualificationEvidenceValid} from '../src/qualification-evidence';
const SHA='a'.repeat(64),context={profile:'PERF-GMIX-VENUE-200',seats:10,objects:1,build:'build',source:'source',method:'method',scene:'scene',policy:'policy',config:'adaptive',heapLimit:400000000,feedbackLimit:50,firstReadyLimit:8000,sampleCount:20};
const tag={profile:context.profile,buildSHA256:'build',policySHA256:'policy',renderConfigSHA256:'adaptive'};
const link=(role:string,data:any)=>({role,data,SHA256:SHA,verified:true});
function presentation(){const samples=Array.from({length:20},(_,i)=>({flowID:`flow-${i}`,frameID:`frame-${i}`,token:`candidate:${i}`,submittedToken:`candidate:${i}`,presentedToken:`candidate:${i}`,trustedInput:true,inputAtMs:i*100,submittedAtMs:i*100+3,presentedAtMs:i*100+5,traceSHA256:SHA}));return {id:'presented-feedback',status:'PASS',evidence:{schemaVersion:1,links:[link('trace',{adapter:'gpu-present-flow-v1',frames:structuredClone(samples)}),link('presentation',{...tag,source:'gpu-present-trace',correlationMethod:'test fixture explicit input to submitted/presented frame flow linkage',samples})]}};}
test('PASS declarations, rAF proxies and wrong frame tokens cannot supply presented qualification',()=>{
 expect(qualificationEvidenceValid({id:'presented-feedback',status:'PASS'},context,()=>true)).toBe(false);
 const p=presentation();expect(qualificationEvidenceValid(p,context,()=>true)).toBe(true);
 p.evidence.links[0].data.frames[0].presentedAtMs++;expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);p.evidence.links[0].data.frames[0].presentedAtMs--;
 const data=p.evidence.links[1].data;data.source='requestAnimationFrame';expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);
 data.source='gpu-present-trace';data.samples[0].presentedToken='confirmed:old';expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);
 data.samples[0].presentedToken='candidate:0';for(const s of data.samples)s.presentedAtMs+=100;expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);
});
test('device qualification consumes matching raw runs and actual RAM, never a claimed device role',()=>{
 const run={schemaVersion:3,environment:{deviceID:'test-device',chip:'unit fixture CPU',os:'fixtureOS',memoryBytes:16*1073741824,sourceSHA256:'source',methodSHA256:'method'},renderConfigSHA256:'adaptive',fixtureSHA256:'scene',actualViewport:{width:1440,height:900},viewport:{width:1440,height:900},webgl:{renderer:'Apple GPU'},identityBefore:Array.from({length:10},(_,i)=>i),identityAfter:Array.from({length:10},(_,i)=>i),memory:[{processRSS:[{rssKiB:1}]}]};
 const p={id:'primary-device',status:'PASS',evidence:{schemaVersion:1,deviceID:'test-device',links:[link('run',run)]}};
 expect(qualificationEvidenceValid(p,context,()=>true)).toBe(true);expect(qualificationEvidenceValid(p,context,()=>false)).toBe(false);
 run.environment.memoryBytes=24*1073741824;expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);
 run.environment.memoryBytes=16*1073741824;run.webgl.renderer='SwiftShader';expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);
});
test('identity qualification recomputes protection from full snapshots rather than PASS assertions',()=>{
 const before={revision:1,publishedSHA256:SHA,entities:[{entityId:'a',locked:false,x:1},{entityId:'b',locked:false,x:2}],seats:[{entityId:'a',seatId:'a:1',anchorId:'anchor-1',locked:true}],assignments:[{personId:'person',seatId:'a:1',locked:true}]};
 const moved=structuredClone(before);moved.revision++;moved.entities[0].x=3;
 const copied=structuredClone(before);copied.revision++;copied.entities.push({entityId:'copy',locked:false,x:4});copied.seats.push({entityId:'copy',seatId:'copy:1',anchorId:'anchor-1',locked:false});
 const cases:any[]=[{name:'move-allocation',before,after:moved},{name:'copy-fresh-unlocked',before,after:copied},{name:'historical-isolation',before,after:moved},...['dangerous-delete','dangerous-seat-reduction','template-upgrade','stale-candidate','atomic-batch-failure'].map(name=>({name,before,after:structuredClone(before),outcome:'blocked',error:'protected fixture',targetSeatIds:['a:1'],targetEntityIds:['a','b'],intentRevision:0,newInputBefore:{x:8},newInputAfter:{x:8}}))].map(c=>({...c,status:'PASS',rawTraceSHA256:SHA}));
 const p={id:'identity-protection',status:'PASS',evidence:{schemaVersion:1,links:[link('trace',{fixture:true}),link('identity',{...tag,cases})]}};
 expect(qualificationEvidenceValid(p,context,()=>true)).toBe(true);
 const empty=structuredClone(p);const move=empty.evidence.links[1].data.cases.find((c:any)=>c.name==='move-allocation');move.before.assignments=[];move.after.assignments=[];expect(qualificationEvidenceValid(empty,context,()=>true)).toBe(false);
 cases.find(c=>c.name==='dangerous-delete').after.entities.pop();expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);
});

test('cold readiness rejects slow geometry, duplicate processes and a different scene',()=>{
 const cases=Array.from({length:10},(_,i)=>({dpr:i<5?1:2,browserPID:100+i,contextID:`cold-${i}`,cachePolicy:'cleared-process-and-data',backend:'native',sceneObjects:1,sceneSeats:10,sceneSHA256:'scene',requestAtMs:100,geometryReadyAtMs:1000,interactiveAtMs:1100,editedAndUndone:true}));
 const p={id:'cold-ready',status:'PASS',evidence:{schemaVersion:1,links:[link('cold',{...tag,cases})]}};
 expect(qualificationEvidenceValid(p,context,()=>true)).toBe(true);
 cases[0].geometryReadyAtMs=8200;cases[0].interactiveAtMs=8300;expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);cases[0].geometryReadyAtMs=1000;cases[0].interactiveAtMs=1100;
 cases[0].browserPID=101;expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);cases[0].browserPID=100;
 cases[5].browserPID=100;expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);cases[5].browserPID=105;
 cases[0].sceneSHA256='other';expect(qualificationEvidenceValid(p,context,()=>true)).toBe(false);
});
