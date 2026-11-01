import {createHash} from 'node:crypto';
import {readFileSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {preflightGate,assessCapacityRecords} from '../src/capacity-gates.ts';
import {ROOM_OBJECT_LIMIT} from '../src/room-object-budget.ts';
const app=fileURLToPath(new URL('..',import.meta.url));process.chdir(app);
const policy=JSON.parse(readFileSync('../../docs/planning/venue-gates.json','utf8'));
policy.integritySHA256=createHash('sha256').update(readFileSync('../../docs/planning/venue-gates.json')).digest('hex');
const args=process.argv.slice(2),profileID=args.includes('--profile')?args[args.indexOf('--profile')+1]:'all';
const smoke=args.includes('--smoke'),runId=process.env.VENUE_BENCH_RUN||`gate-${new Date().toISOString().replace(/[:.]/g,'-')}`;
mkdirSync('benchmark-results',{recursive:true});
const write=report=>{writeFileSync(`benchmark-results/${runId}-gate.json`,JSON.stringify({...report,runId,atUTC:new Date().toISOString(),policyRevision:policy.revision},null,2)+'\n');console.log(JSON.stringify(report,null,2));};
if(profileID==='all'||args.includes('--preflight')){
  const profiles=policy.profiles.filter(p=>profileID==='all'||p.id===profileID).map(p=>({profile:p.id,objects:p.objects,seats:p.seats,people:p.people,...preflightGate(p,ROOM_OBJECT_LIMIT)}));
  if(!profiles.length)throw Error(`Unknown profile: ${profileID}`);
  write({status:profiles.some(p=>p.status==='BLOCKED')?'BLOCKED':'INCOMPLETE',scope:'仅能力预检，READY不是测试通过',profiles});process.exit(2);
}
const profile=policy.profiles.find(p=>p.id===profileID);if(!profile)throw Error(`Unknown profile: ${profileID}`);
const preflight=preflightGate(profile,ROOM_OBJECT_LIMIT);
if(preflight.status==='BLOCKED'){write({profile:profileID,...preflight});process.exit(2);}
const env={...process.env,VENUE_GATE:'1',VENUE_BENCH_RUN:runId};delete env.VENUE_BENCH_SMOKE;delete env.VENUE_GATE_SMOKE;
if(smoke)env.VENUE_GATE_SMOKE='1';
const child=spawnSync(process.execPath,['node_modules/@playwright/test/cli.js','test','--config','playwright.benchmark.config.ts'],{stdio:'inherit',env});
const records=[];
for(const dpr of policy.measurement.dprs)for(let i=1;i<=(smoke?1:policy.measurement.independentRuns);i++){
  const path=`benchmark-results/${runId}-200-dpr${dpr}-run${i}.json`;if(existsSync(path))records.push(JSON.parse(readFileSync(path,'utf8')));
}
const assessment=assessCapacityRecords(policy,profile,records);
if(child.status!==0){assessment.status='FAIL';assessment.measuredStatus='FAIL';assessment.checks.push({id:'browser-runner',status:'FAIL',detail:`child exit ${child.status??child.signal}`});}
write(assessment);
// No green full qualification from proxy frames or missing production/physical evidence.
process.exit(assessment.status==='FAIL'?1:3);
