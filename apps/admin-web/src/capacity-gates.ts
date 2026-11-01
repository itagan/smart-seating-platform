export type GateStatus='PASS'|'FAIL'|'BLOCKED'|'INCOMPLETE';
export type GatePolicy={revision:string;integritySHA256?:string;measurement:{independentRuns:number;dprs:number[];frameDurationMs:number;actionSamples:number;checkSamples:number;longDurationMs:number;longViewPairs:number};thresholds:Record<string,number>;profiles:GateProfile[];qualificationEvidence:string[]};
export type GateProfile={id:string;objects:number|null;seats:number|null;people:number|null;adapter:string|null;scope:string;requiredGates:string[];thresholdOverrides?:Record<string,number>};
export function preflightGate(profile:GateProfile,objectLimit:number){
  const reasons:string[]=[];
  if(profile.adapter!=='prototype-ui')reasons.push('缺少此规模/业务的真实执行适配器与数据清单');
  if(profile.objects===null)reasons.push('物品实体数量尚未由实际数据清单确定');
  else if(profile.objects>objectLimit)reasons.push(`当前原型上限${objectLimit}物品，目标${profile.objects}；禁止旁路上限或以渲染假数据代测`);
  if(profile.people)reasons.push('生产名单/求解/服务/发布证据尚未接入，不能用无人员场景代测');
  return {status:reasons.length?'BLOCKED' as const:'READY' as const,reasons};
}
export type GateCheck={id:string;status:GateStatus;detail:string};
export function assessCapacityRecords(policy:GatePolicy,profile:GateProfile,records:any[]){
  const checks:GateCheck[]=[],add=(id:string,status:GateStatus,detail:string)=>checks.push({id,status,detail});
  const expected=policy.measurement.independentRuns*policy.measurement.dprs.length;
  const eligible=records.filter(r=>r.mode==='gate_measurement'&&r.dataset===profile.id);
  add('independent-runs',eligible.length===expected?'PASS':'INCOMPLETE',`${eligible.length}/${expected}；冒烟及其他数据集不计入`);
  for(const dpr of policy.measurement.dprs){
    const group=eligible.filter(r=>r.dpr===dpr),indices=new Set(group.map(r=>r.independentRun));
    add(`DPR${dpr}-independence`,group.length===policy.measurement.independentRuns&&indices.size===group.length&&group.every(r=>Number.isInteger(r.independentRun)&&r.independentRun>=1&&r.independentRun<=policy.measurement.independentRuns)?'PASS':'INCOMPLETE',`${group.length}份，独立编号${indices.size}个`);
  }
  const contexts=new Set(eligible.map(r=>r.contextEvidenceID));
  add('fresh-contexts',eligible.length&&contexts.size===eligible.length&&eligible.every(r=>typeof r.contextEvidenceID==='string')?'PASS':'INCOMPLETE','每个编号使用独立新浏览器上下文');
  const pids=new Set(eligible.map(r=>r.browserPID));
  add('fresh-processes',eligible.length&&pids.size===eligible.length&&eligible.every(r=>Number.isInteger(r.browserPID)&&r.browserPID>0)?'PASS':'INCOMPLETE','每次全新浏览器进程，不能将同进程的5次操作当5次独立运行');
  const builds=new Set(eligible.map(r=>r.environment?.buildIndexSHA256)),hashes=new Set(eligible.map(r=>r.fixtureSHA256)),sources=new Set(eligible.map(r=>r.environment?.sourceSHA256));
  add('same-input-build',eligible.length&&builds.size===1&&hashes.size===1&&sources.size===1&&eligible.every(r=>r.fixtureSHA256&&r.environment?.buildIndexSHA256&&r.environment?.sourceSHA256&&r.gatePolicyRevision===policy.revision&&r.gatePolicySHA256===policy.integritySHA256)?'PASS':'INCOMPLETE','同一数据hash/源码/构建/门禁版本，禁止混入旧基准');
  const m=policy.measurement,t={...policy.thresholds,...profile.thresholdOverrides};
  const stats=(values:unknown)=>{
    if(!Array.isArray(values)||!values.length||!values.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0))return {n:0,p95:undefined};
    const sorted=[...values].sort((a,b)=>a-b);return {n:values.length,p95:sorted[Math.ceil(sorted.length*.95)-1] as number};
  };
  for(const r of eligible){
    const key=`DPR${r.dpr}/run${r.independentRun}`;
    add(`${key}/business`,r.completed&&r.errors?.length===0&&r.fixtureSHA256===r.finalFixtureSHA256&&r.manifest?.objects?.length===profile.objects&&new Set(r.manifest.objects.map((o:any)=>o.id)).size===profile.objects&&r.manifest.objects.every((o:any)=>typeof o.id==='string'&&o.id.length>0)&&r.manifest.objects.reduce((n:number,o:any)=>n+o.seats,0)===profile.seats&&Number.isInteger(r.initialRevision)&&r.finalRevision===r.initialRevision+2*m.actionSamples?'PASS':'FAIL','确认物品/ID及投影摘要、预期手势/撤销修订增量；完整席位/人员身份另由正确性门禁验证');
    const metric=(name:string,value:number|undefined,limit:number,valid:boolean)=>add(`${key}/${name}`,!valid||!Number.isFinite(value)||!Number.isFinite(limit)?'INCOMPLETE':value!==undefined&&value<=limit?'PASS':'FAIL',`${value??'缺失'} / 上限${limit}`);
    for(const [field,limit] of [['frame2D',t.frame2DMs],['frame3D',t.frame3DMs],['frame3DLow',t.frame3DMs]] as const){
      const sample=stats(r[field]?.rawFrameIntervalsMs);metric(field,sample.p95,limit,r[field]?.durationMs>=m.frameDurationMs&&sample.n>1);
    }
    for(const field of ['selection','drag']){const sample=stats(r.feedback?.[field]);metric(field,sample.p95,t.localFeedbackMs,sample.n===m.actionSamples);}
    const shared=stats(r.feedback?.threePreview);metric('shared-change-rAF',shared.p95,t.sharedViewFeedbackMs,shared.n===m.actionSamples);
    const batch=stats(r.uiRoundTrips?.batchPreview);metric('batch-preview-UI',batch.p95,t.batchPreviewMs,batch.n===m.actionSamples);
    metric('first-3D-mount',r.first3DMountMs,t.first3DMountMs,true);
    const heaps=[...(r.memory||[]),r.heapBeforeCyclesAfterGC,r.heapAfterCyclesAfterGC].map(x=>x?.heap);
    metric('JS-heap',Math.max(...heaps),t.jsHeapBytes,heaps.length>=3&&heaps.every(Number.isFinite));
  }
  const long=eligible.filter(r=>r.longRun?.elapsedMs>=m.longDurationMs&&r.longRun?.switches>=m.longViewPairs);
  add('long-edit-and-switch',long.length?'PASS':'INCOMPLETE',`${long.length}份达到30分钟/100次往返，不能引用其他构建的旧长测`);
  const measuredStatus:GateStatus=checks.some(c=>c.status==='FAIL')?'FAIL':checks.some(c=>c.status!=='PASS')?'INCOMPLETE':'PASS';
  // These are deliberately not inferred from frame cadence or a local role demo.
  const qualification=policy.qualificationEvidence.map((detail,i)=>({id:`Q${i+1}`,status:'INCOMPLETE' as const,detail}));
  return {profile:profile.id,policyRevision:policy.revision,scope:'本次实测环境的诊断子门禁；rAF不等于GPU呈现',measuredStatus,status:measuredStatus==='FAIL'?'FAIL' as const:'INCOMPLETE' as const,checks,qualification};
}
