import {createHash} from 'node:crypto';
import {readFileSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadQualificationProofs,loadGateRecords} from '../src/qualification-artifacts.ts';
import {preflightGate,assessCapacityRecords} from '../src/capacity-gates.ts';
import {ROOM_OBJECT_LIMIT,experimentalCapacity} from '../src/room-object-budget.ts';
const app=fileURLToPath(new URL('..',import.meta.url));process.chdir(app);
const policy=JSON.parse(readFileSync('../../docs/planning/venue-gates.json','utf8'));
policy.integritySHA256=createHash('sha256').update(readFileSync('../../docs/planning/venue-gates.json')).digest('hex');
const args=process.argv.slice(2),profileID=args.includes('--profile')?args[args.indexOf('--profile')+1]:'all';
const option=(name,fallback)=>args.includes(name)?args[args.indexOf(name)+1]:fallback;
const tier=option('--tier','diagnostic'),backend=option('--backend',tier==='diagnostic'?'software':'native');
if(!['diagnostic','venue','business'].includes(tier)||!['native','software'].includes(backend))throw Error('Invalid tier/backend');
const canvasLabels=option('--canvas-labels','auto');
if(!['auto','full'].includes(canvasLabels))throw Error('Invalid canvas labels');
const experimental=args.includes('--experimental');
const limitFor=p=>{if(!experimental||!p.experimental)return ROOM_OBJECT_LIMIT;try{return experimentalCapacity(p.id).objectLimit;}catch{return ROOM_OBJECT_LIMIT;}};
const proofs=args.includes('--evidence')?loadQualificationProofs(option('--evidence')):[];
const smoke=args.includes('--smoke'),runId=process.env.VENUE_BENCH_RUN||`gate-${new Date().toISOString().replace(/[:.]/g,'-')}`;
mkdirSync('benchmark-results',{recursive:true});
const write=report=>{writeFileSync(`benchmark-results/${runId}-gate.json`,JSON.stringify({...report,runId,atUTC:new Date().toISOString(),policyRevision:policy.revision},null,2)+'\n');console.log(JSON.stringify(report,null,2));};
if(profileID==='all'||args.includes('--preflight')){
  const profiles=policy.profiles.filter(p=>profileID==='all'||p.id===profileID).map(p=>({profile:p.id,objects:p.objects,seats:p.seats,people:p.people,...preflightGate(p,limitFor(p),experimental)}));
  if(!profiles.length)throw Error(`Unknown profile: ${profileID}`);
  write({status:profiles.some(p=>p.status==='BLOCKED')?'BLOCKED':'INCOMPLETE',scope:'仅能力预检，READY不是测试通过',profiles});process.exit(2);
}
const profile=policy.profiles.find(p=>p.id===profileID);if(!profile)throw Error(`Unknown profile: ${profileID}`);
const preflight=preflightGate(profile,limitFor(profile),experimental);
if(preflight.status==='BLOCKED'){write({profile:profileID,...preflight});process.exit(2);}
const env={...process.env,VENUE_GATE:'1',VENUE_GATE_DEVICE_ID:option('--device-id','local-unqualified'),VENUE_GATE_PROFILE:profileID,VENUE_GATE_EXPERIMENT:experimental&&profile.experimental?'1':'0',VENUE_GATE_BACKEND:backend,VENUE_GATE_LABELS:option('--labels','full'),VENUE_GATE_CANVAS_LABELS:canvasLabels,VENUE_BENCH_RUN:runId};delete env.VENUE_BENCH_SMOKE;delete env.VENUE_GATE_SMOKE;delete env.VENUE_GATE_QUICK;
if(smoke)env.VENUE_GATE_SMOKE='1';else if(args.includes('--quick'))env.VENUE_GATE_QUICK='1';
if(!args.includes('--records'))write({profile:profileID,status:'INCOMPLETE',phase:'executing',expectedObjects:profile.objects,backend,tier,labels:env.VENUE_GATE_LABELS,buildSHA256:createHash('sha256').update(readFileSync('dist/client/index.html')).digest('hex')});
const child=args.includes('--records')?{status:0}:spawnSync(process.execPath,['node_modules/@playwright/test/cli.js','test','--config','playwright.benchmark.config.ts'],{stdio:'inherit',env});
const records=args.includes('--records')?loadGateRecords(option('--records')):[];
if(!args.includes('--records'))for(const dpr of policy.measurement.dprs)for(let i=1;i<=(smoke?1:policy.measurement.independentRuns);i++){
  const path=`benchmark-results/${runId}-${profile.objects}-dpr${dpr}-run${i}.json`;if(existsSync(path))records.push(JSON.parse(readFileSync(path,'utf8')));
}
const assessment=assessCapacityRecords(policy,profile,records,{tier,proofs});
if(child.status!==0){assessment.status='FAIL';assessment.measuredStatus='FAIL';assessment.checks.push({id:'browser-runner',status:'FAIL',detail:`child exit ${child.status??child.signal}`});}
write(assessment);
// No green full qualification from proxy frames or missing production/physical evidence.
process.exit(assessment.status==='PASS'?0:assessment.status==='FAIL'?1:assessment.status==='BLOCKED'?2:3);
