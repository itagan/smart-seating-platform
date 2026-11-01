import {qualificationEvidenceValid,type StructuredProof} from "./qualification-evidence.ts";
export type GateStatus='PASS'|'FAIL'|'BLOCKED'|'INCOMPLETE';
export type GatePolicy={revision:string;integritySHA256?:string;measurement:{independentRuns:number;dprs:number[];frameDurationMs:number;actionSamples:number;checkSamples:number;longDurationMs:number;longViewPairs:number};thresholds:Record<string,number>;profiles:GateProfile[];qualificationEvidence:string[];qualificationRequirements?:Array<{id:string;detail:string}>};
export type GateProfile={experimental?:boolean;id:string;objects:number|null;seats:number|null;people:number|null;adapter:string|null;features?:number;scope:string;requiredGates:string[];thresholdOverrides?:Record<string,number>};
export function preflightGate(profile:GateProfile,objectLimit:number,allowExperimental=false){
  const reasons:string[]=[];
  if(profile.experimental&&!allowExperimental)reasons.push('需显式--experimental独立空场会话，不自动提高普通容量');
  if(profile.adapter!=='prototype-ui')reasons.push('缺少此规模/业务的真实执行适配器与数据清单');
  if(profile.objects===null)reasons.push('物品实体数量尚未由实际数据清单确定');
  else if(profile.objects>objectLimit)reasons.push(`当前原型上限${objectLimit}物品，目标${profile.objects}；禁止旁路上限或以渲染假数据代测`);
  if(profile.people)reasons.push('生产名单/求解/服务/发布证据尚未接入，不能用无人员场景代测');
  return {status:reasons.length?'BLOCKED' as const:'READY' as const,reasons};
}
export type GateCheck={id:string;status:GateStatus;detail:string};
export type GateTier='diagnostic'|'venue'|'business';
export type QualificationProof=StructuredProof&{id:string;status:GateStatus;profile:string;buildSHA256:string;policySHA256:string;artifactSHA256:string;verified:boolean;reviewedBy:string};
export type GateOptions={tier?:GateTier;proofs?:QualificationProof[]};
export function classifyWebGL(renderer:unknown):'native'|'software'|'unknown'{
  if(typeof renderer!=='string'||!renderer.trim())return 'unknown';
  if(/swiftshader|llvmpipe|softpipe|lavapipe|basic render driver|WARP|software/i.test(renderer))return 'software';
  return /Apple|NVIDIA|AMD|Radeon|Intel|Adreno|Mali/i.test(renderer)?'native':'unknown';
}
/** A short run can expose a failure, but cannot satisfy formal sampling or qualification. */
export function shortCapacityFindings(policy:GatePolicy,profile:GateProfile,records:any[]){
 const t={...policy.thresholds,...profile.thresholdOverrides},rows:Array<{id:string;status:GateStatus;detail:string}>=[];
 const sample=(r:any,name:string,xs:unknown,limit:number)=>{if(!Array.isArray(xs)||xs.length<2||!xs.every(x=>typeof x==='number'&&Number.isFinite(x)&&x>=0))return;const sorted=[...xs].sort((a,b)=>a-b),value=sorted[Math.ceil(sorted.length*.95)-1];rows.push({id:`short/DPR${r.dpr}/${name}`,status:value>limit?'FAIL':'INCOMPLETE',detail:`短测p95 ${value} / 上限${limit}；未超标不等于正式通过`});};
 for(const r of records.filter(r=>r.mode==='short_not_baseline'&&r.dataset===profile.id)){
  for(const [name,limit] of [['frame2D',t.frame2DMs],['frame3D',t.frame3DMs],['frame3DLow',t.frame3DMs]] as const)sample(r,name,r[name]?.rawFrameIntervalsMs,limit);
  sample(r,'selection',r.feedback?.selection,t.localFeedbackMs);sample(r,'drag',r.feedback?.drag,t.localFeedbackMs);sample(r,'batch-preview-UI',r.uiRoundTrips?.batchPreview,t.batchPreviewMs);sample(r,'shared-change-rAF',r.feedback?.threePreview,t.sharedViewFeedbackMs);
  const heaps=[...(r.memory||[]),r.heapBeforeCyclesAfterGC,r.heapAfterCyclesAfterGC].map((m:any)=>m?.heap);sample(r,'JS-heap',heaps,t.jsHeapBytes);
  if(Number.isFinite(r.first3DMountMs)&&r.first3DMountMs>t.first3DMountMs)rows.push({id:`short/DPR${r.dpr}/first-3D-mount`,status:'FAIL',detail:`短测 ${r.first3DMountMs} / 上限${t.first3DMountMs}`});
  if(r.schemaVersion>=3)sample(r,'shared-change-CPU-submit',r.completionMarkers?.map((p:any)=>p.submittedAtMs-p.inputAtMs),t.sharedViewFeedbackMs);
 }
 return rows;
}
export function assessCapacityRecords(policy:GatePolicy,profile:GateProfile,records:any[],options:GateOptions={}){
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
  const digest=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
  if(eligible.some(r=>r.schemaVersion>=3))add('same-observation-method',new Set(eligible.map(r=>r.environment?.methodSHA256)).size===1&&eligible.every(r=>r.schemaVersion>=3&&digest(r.environment?.methodSHA256))?'PASS':'INCOMPLETE','同一schema与实际测量方法，不能混池');
  const configs=new Set(eligible.map(r=>r.renderConfigSHA256));
  add('same-render-config',eligible.length&&configs.size===1&&eligible.every(r=>r.schemaVersion!==2||r.renderConfigSHA256)?'PASS':'INCOMPLETE','不同LOD/标签及资产预算不得混池');
  const backends=new Set(eligible.map(r=>r.webgl?.renderer||'legacy-unknown'));
  add('same-backend',backends.size===1?'PASS':'INCOMPLETE','原生与软件后端分别诊断');
  const m=policy.measurement,t={...policy.thresholds,...profile.thresholdOverrides};
  const stats=(values:unknown)=>{
    if(!Array.isArray(values)||!values.length||!values.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0))return {n:0,p95:undefined};
    const sorted=[...values].sort((a,b)=>a-b);return {n:values.length,p95:sorted[Math.ceil(sorted.length*.95)-1] as number};
  };
  for(const r of eligible){
    const key=`DPR${r.dpr}/run${r.independentRun}`;
    add(`${key}/business`,r.completed&&r.errors?.length===0&&r.fixtureSHA256===r.finalFixtureSHA256&&r.manifest?.objects?.length===profile.objects&&new Set(r.manifest.objects.map((o:any)=>o.id)).size===profile.objects&&r.manifest.objects.every((o:any)=>typeof o.id==='string'&&o.id.length>0)&&r.manifest.objects.reduce((n:number,o:any)=>n+o.seats,0)===profile.seats&&Number.isInteger(r.initialRevision)&&r.finalRevision===r.initialRevision+2*m.actionSamples?'PASS':'FAIL','确认物品/ID及投影摘要、预期手势/撤销修订增量；完整席位/人员身份另由正确性门禁验证');
    if(r.schemaVersion>=3){
      const entities=new Set(r.manifest?.objects?.map((o:any)=>o.id)),before=r.identityBefore,after=r.identityAfter,features=r.manifest?.features?.map((f:any)=>f.id),markers=r.completionMarkers;
      const identity=Array.isArray(before)&&Array.isArray(after)&&before.length===profile.seats&&new Set(before.map((s:any)=>s.seatId)).size===before.length&&new Set(before.map((s:any)=>s.entityId+'/'+s.anchorId)).size===before.length&&before.every((s:any)=>typeof s.seatId==='string'&&s.seatId&&typeof s.anchorId==='string'&&s.anchorId&&entities.has(s.entityId))&&JSON.stringify(before)===JSON.stringify(after)&&JSON.stringify([...entities])===JSON.stringify(r.entityIdsAfter)&&Array.isArray(features)&&features.length===profile.features&&new Set(features).size===features.length&&features.every((id:any)=>typeof id==='string'&&id.length)&&JSON.stringify(features)===JSON.stringify(r.featureIdsAfter);
      add(`${key}/complete-identities`,identity?'PASS':'FAIL','完整entity/anchor/seat/feature清单前后稳定；空席设备不伪造人员');
      const valid=Array.isArray(markers)&&markers.length===m.actionSamples&&new Set(markers.map((p:any)=>p.token)).size===markers.length&&markers.every((p:any)=>p.trustedInput===true&&typeof p.token==='string'&&p.token.startsWith('candidate:')&&p.token===p.submittedToken&&p.tokenBefore?.startsWith('confirmed:')&&p.stage==='CPU-draw-submit-only'&&Number.isFinite(p.inputAtMs)&&Number.isFinite(p.submittedAtMs)&&p.submittedAtMs>=p.inputAtMs);
      const xs=stats(valid?markers.map((p:any)=>p.submittedAtMs-p.inputAtMs):[]);
      add(`${key}/shared-change-CPU-submit`,!valid?'INCOMPLETE':xs.p95!<=t.sharedViewFeedbackMs?'PASS':'FAIL',`${xs.p95??'缺失'} / 上限${t.sharedViewFeedbackMs}；匹配候选token的CPU绘制提交，不是GPU呈现`);
      add(`${key}/scene-asset-method-contract`,digest(r.assetSHA256)&&digest(r.environment?.methodSHA256)&&digest(r.environment?.sourceSHA256)&&digest(r.environment?.buildIndexSHA256)&&digest(r.fixtureSHA256)&&digest(r.renderConfigSHA256)&&r.actualViewport?.width===r.viewport?.width&&r.actualViewport?.height===r.viewport?.height&&r.manifest?.room?'PASS':'INCOMPLETE','实际内容视口、场景/资产/方法指纹完整');
    }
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
  checks.push(...shortCapacityFindings(policy,profile,records));
  const measuredStatus:GateStatus=checks.some(c=>c.status==='FAIL')?'FAIL':checks.some(c=>c.status!=='PASS')?'INCOMPLETE':'PASS';
  // These are deliberately not inferred from frame cadence or a local role demo.
  const tier=options.tier||'diagnostic';
  const requirements=[['primary-device','主编辑设备/DPR1及2各5次原生GPU证据'],['compatibility-device','兼容设备/DPR1及2各5次原生GPU证据'],['identity-protection','完整身份/危险修改/锁定/旧候选/历史隔离'],['presented-feedback','真实共享变更反馈及呈现证据，非rAF代理'],['cold-ready','冷数据入口及可操作证据'],['resource-recovery','30分钟/100往返的资源趋势、显存及故障恢复']];
  if(policy.qualificationRequirements)requirements.splice(0,requirements.length,...policy.qualificationRequirements.map(q=>[q.id,q.detail]));
  if(tier==='business')requirements.push(['production-business','真实后端/独立Solver/发布/查座门禁']);
  const qualification:GateCheck[]=requirements.map(([id,detail])=>{
    const proof=options.proofs?.find(p=>p.id===id&&p.profile===profile.id&&p.buildSHA256===eligible[0]?.environment?.buildIndexSHA256&&p.policySHA256===policy.integritySHA256&&/^[a-f0-9]{64}$/.test(p.artifactSHA256)&&p.verified===true&&typeof p.reviewedBy==='string'&&p.reviewedBy.trim());
    return {id,status:!proof?'INCOMPLETE':proof.status==='FAIL'||proof.status==='BLOCKED'?proof.status:proof.status==='PASS'&&qualificationEvidenceValid(proof,{profile:profile.id,seats:profile.seats,objects:profile.objects,build:eligible[0]?.environment?.buildIndexSHA256,source:eligible[0]?.environment?.sourceSHA256,method:eligible[0]?.environment?.methodSHA256,scene:eligible[0]?.fixtureSHA256,policy:policy.integritySHA256||'',config:eligible[0]?.renderConfigSHA256,heapLimit:t.jsHeapBytes,feedbackLimit:t.sharedViewFeedbackMs,firstReadyLimit:t.first3DMountMs,sampleCount:m.actionSamples},runs=>assessCapacityRecords(policy,profile,runs).measuredStatus==='PASS')?'PASS':'INCOMPLETE',detail};
  });
  if(tier!=='diagnostic'){
    qualification.push({id:'native-backend',status:eligible.length&&eligible.every(r=>classifyWebGL(r.webgl?.renderer)==='native')?'PASS':'BLOCKED',detail:'布场资格要求实际原生后端，软件诊断不能替代'});
    if(profile.people||tier==='business')qualification.push({id:'business-adapter',status:profile.adapter==='production-business'?'PASS':'BLOCKED',detail:'生产业务必须接真实执行适配器'});
  }
  const status:GateStatus=measuredStatus==='FAIL'||qualification.some(q=>q.status==='FAIL')?'FAIL':tier==='diagnostic'?'INCOMPLETE':qualification.some(q=>q.status==='BLOCKED')?'BLOCKED':measuredStatus==='PASS'&&qualification.every(q=>q.status==='PASS')?'PASS':'INCOMPLETE';
  return {profile:profile.id,policyRevision:policy.revision,tier,scope:tier==='venue'?'布场性能资格，不代表生产上线或排座资格':tier==='business'?'生产业务资格':'本次实测环境的诊断子门禁；rAF不等于GPU呈现',measuredStatus,status,checks,qualification};
}
