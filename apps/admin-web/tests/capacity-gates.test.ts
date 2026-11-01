import {test,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {preflightGate,assessCapacityRecords,classifyWebGL,type GatePolicy} from '../src/capacity-gates';
const policy:GatePolicy={...JSON.parse(readFileSync('../../docs/planning/venue-gates.json','utf8')),integritySHA256:'policy-hash'};
const profile=policy.profiles[0];
function evidence(){return policy.measurement.dprs.flatMap(dpr=>Array.from({length:5},(_,i)=>({mode:'gate_measurement',dataset:profile.id,dpr,independentRun:i+1,browserPID:dpr*1000+i+1,contextEvidenceID:`context-${dpr}-${i}`,gatePolicyRevision:policy.revision,gatePolicySHA256:'policy-hash',environment:{buildIndexSHA256:'build',sourceSHA256:'source'},fixtureSHA256:'fixture',finalFixtureSHA256:'fixture',manifest:{objects:Array.from({length:200},(_,n)=>({id:`entity-${n}`,seats:n===0?1724:0}))},completed:true,errors:[],initialRevision:19,finalRevision:59,frame2D:{durationMs:30001,rawFrameIntervalsMs:Array(1800).fill(16.7),summary:{n:1800,p95:16.7}},frame3D:{durationMs:30001,rawFrameIntervalsMs:Array(1800).fill(16.7),summary:{n:1800,p95:16.7}},frame3DLow:{durationMs:30001,rawFrameIntervalsMs:Array(1800).fill(16.7),summary:{n:1800,p95:16.7}},feedback:{selection:Array(20).fill(20),drag:Array(20).fill(20),threePreview:Array(20).fill(20)},uiRoundTrips:{batchPreview:Array(20).fill(80)},feedbackSummary:{selection:{n:20,p95:20},drag:{n:20,p95:20},threePreview:{n:20,p95:20}},uiRoundTripSummary:{batchPreview:{n:20,p95:80}},first3DMountMs:500,memory:[{heap:20000000}],heapBeforeCyclesAfterGC:{heap:20000000},heapAfterCyclesAfterGC:{heap:21000000},longRun:{elapsedMs:dpr===1&&i===0?1800001:1000,switches:dpr===1&&i===0?100:5}})));}
test('future 10k and business gates block before execution; no fallback to 200',()=>{
 for(const p of policy.profiles.slice(1))expect(preflightGate(p,200).status).toBe('BLOCKED');
 expect(policy.profiles.find(p=>p.id==='PERF-B10')?.people).toBe(10000);
 expect(policy.profiles.find(p=>p.id==='PERF-G10R')?.objects).toBe(1000);
 expect(preflightGate(profile,200).status).toBe('READY');
});
test('all local metrics can pass without falsely qualifying production or physical devices',()=>{
 const r=assessCapacityRecords(policy,profile,evidence());expect(r.measuredStatus).toBe('PASS');expect(r.status).toBe('INCOMPLETE');expect(r.qualification.every(c=>c.status==='INCOMPLETE')).toBe(true);
});
test('failed timings and identity writes are retained as FAIL',()=>{
 const records=evidence();records[0].frame3D.rawFrameIntervalsMs.fill(70);records[1].finalRevision=60;
 const r=assessCapacityRecords(policy,profile,records);expect(r.measuredStatus).toBe('FAIL');expect(r.checks.filter(c=>c.status==='FAIL')).toHaveLength(2);
});
test('smoke, duplicate contexts, missing runs and mixed builds cannot satisfy independent runs',()=>{
 const records=evidence();records[0].mode='smoke_not_baseline';records[2].contextEvidenceID=records[3].contextEvidenceID;records[4].environment.buildIndexSHA256='other';
 const r=assessCapacityRecords(policy,profile,records);expect(r.measuredStatus).toBe('INCOMPLETE');expect(r.checks.filter(c=>c.status==='INCOMPLETE').length).toBeGreaterThanOrEqual(4);
});

test('summaries cannot hide bad raw samples or short frame captures',()=>{
 const records=evidence();records[0].feedback.selection.fill(150);records[1].frame3D.durationMs=500;
 const result=assessCapacityRecords(policy,profile,records);expect(result.measuredStatus).toBe('FAIL');
 expect(result.checks.some(c=>c.id.endsWith('/frame3D')&&c.status==='INCOMPLETE')).toBe(true);
});

test('venue qualification needs native backend and verified same-build evidence; business stays blocked',()=>{
 const records:any[]=evidence();for(const r of records)r.webgl={renderer:'ANGLE Metal Renderer: Apple M4'};
 const ids=['primary-device','compatibility-device','identity-protection','presented-feedback','cold-ready','resource-recovery'];
 const proofs=ids.map(id=>({id,status:'PASS' as const,profile:profile.id,buildSHA256:'build',policySHA256:'policy-hash',artifactSHA256:'a'.repeat(64),verified:true,reviewedBy:'test reviewer'}));
 expect(assessCapacityRecords(policy,profile,records,{tier:'venue'}).status).toBe('INCOMPLETE');
 expect(assessCapacityRecords(policy,profile,records,{tier:'venue',proofs}).status).toBe('INCOMPLETE'); // Standalone PASS flags are not raw evidence.
 expect(assessCapacityRecords(policy,profile,records,{tier:'business',proofs}).status).toBe('BLOCKED');
 proofs[0].verified=false;expect(assessCapacityRecords(policy,profile,records,{tier:'venue',proofs}).status).toBe('INCOMPLETE');
 proofs[0].verified=true;records[0].webgl.renderer='SwiftShader';expect(assessCapacityRecords(policy,profile,records,{tier:'venue',proofs}).status).toBe('BLOCKED');
});

test('LOD configuration and GPU backend cannot be pooled into one diagnostic result',()=>{
 const records:any[]=evidence();for(const r of records){r.schemaVersion=2;r.renderConfigSHA256='full';r.webgl={renderer:'Apple M4'};}
 records[1].renderConfigSHA256='adaptive';records[2].webgl.renderer='SwiftShader';
 const report=assessCapacityRecords(policy,profile,records);expect(report.measuredStatus).toBe('INCOMPLETE');
 expect(report.checks.filter(c=>['same-render-config','same-backend'].includes(c.id)).every(c=>c.status==='INCOMPLETE')).toBe(true);
});

test('explicit experimental preflight enables only declared adapters and their own limits',()=>{
 for(const p of policy.profiles.filter(p=>p.experimental)){expect(preflightGate(p,p.objects!,true).status).toBe('READY');expect(preflightGate(p,p.objects!,false).status).toBe('BLOCKED');if(p.objects!>200)expect(preflightGate(p,200,true).status).toBe('BLOCKED');}
 expect(preflightGate(policy.profiles.find(p=>p.id==='PERF-G10T')!,10000,true).status).toBe('BLOCKED');
});

test('short over-budget evidence rejects early but short under-budget never turns formal green',()=>{
 const r:any=evidence()[0];r.mode='short_not_baseline';r.frame2D.rawFrameIntervalsMs.fill(50);
 const report=assessCapacityRecords(policy,profile,[r]);expect(report.status).toBe('FAIL');expect(report.checks.some(c=>c.id==='short/DPR1/frame2D'&&c.status==='FAIL')).toBe(true);
 r.frame2D.rawFrameIntervalsMs.fill(16);expect(assessCapacityRecords(policy,profile,[r]).status).toBe('INCOMPLETE');
});
test('schema3 cannot claim completion with missing identity lists and stale render markers',()=>{
 const records:any[]=evidence();records[0].schemaVersion=3;records[0].completionMarkers=Array.from({length:20},()=>({token:'confirmed:old',submittedToken:'confirmed:old',trustedInput:true}));
 const r=assessCapacityRecords(policy,profile,records);expect(r.status).toBe('FAIL');expect(r.checks.some(c=>c.id.endsWith('/complete-identities')&&c.status==='FAIL')).toBe(true);expect(r.checks.some(c=>c.id.endsWith('/shared-change-CPU-submit')&&c.status==='INCOMPLETE')).toBe(true);
});

test('malformed reviewed evidence is incomplete and cannot crash qualification',()=>{
 const records:any[]=evidence();for(const r of records)r.webgl={renderer:'Apple M4'};
 const proofs:any[]=[{id:'primary-device',status:'PASS',profile:profile.id,buildSHA256:'build',policySHA256:'policy-hash',artifactSHA256:'a'.repeat(64),verified:true}];expect(()=>assessCapacityRecords(policy,profile,records,{tier:'venue',proofs})).not.toThrow();expect(assessCapacityRecords(policy,profile,records,{tier:'venue',proofs}).status).toBe('INCOMPLETE');
});

test('software and unknown renderer strings never qualify as native hardware',()=>{
 for(const label of ['SwiftShader','Mesa llvmpipe','Microsoft Basic Render Driver','ANGLE D3D11 WARP','Mesa lavapipe','Apple Software Renderer'])expect(classifyWebGL(label)).toBe('software');
 expect(classifyWebGL('ANGLE Metal Apple M4')).toBe('native');expect(classifyWebGL('')).toBe('unknown');expect(classifyWebGL('unidentified driver')).toBe('unknown');
});
