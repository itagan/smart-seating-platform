import { readFileSync } from 'node:fs';
const paths=process.argv.slice(2);
if(!paths.length) throw Error('Pass benchmark JSON paths; smoke and failed records remain explicitly labelled.');
const records=paths.map(path=>({path,report:JSON.parse(readFileSync(path,'utf8'))}));
const f=n=>Number.isFinite(n)?n.toFixed(1):'—';
console.log('| 对象/DPR | 模式/完成 | 2D帧p95 ms | 3D帧p95 ms | 点击/拖动rAF p95 ms | 批量UI p95 ms | 检查UI p95 ms | 双视图往返p95 ms | GC后堆前→后 MiB |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for(const {path,report:r} of records){
  const ui=r.uiRoundTripSummary||{},feedback=r.feedbackSummary||{},mib=n=>f(n/1024/1024);
  console.log(`| ${r.count}/${r.dpr} | ${r.mode}/${r.completed?'完成':'未完成'} | ${f(r.frame2D?.summary?.p95)} | ${f(r.frame3D?.summary?.p95)} | ${f(feedback.selection?.p95)}/${f(feedback.drag?.p95)} | ${f(ui.batchPreview?.p95)} | ${f(ui.spaceCheck?.p95)} | ${f(ui.viewSwitch?.p95)} | ${mib(r.heapBeforeCyclesAfterGC?.heap)}→${mib(r.heapAfterCyclesAfterGC?.heap)} |`);
  if(r.failure) console.error(`${path}: ${r.failure}`);
  if(r.longRun?.requestedDurationMs) console.error(`${path}: ${r.longRun.elapsedMs??'running'} ms, ${r.longRun.switches??r.longRun.checkpoints?.at(-1)?.switches??0} view pairs; ${r.longRun.cycles??r.longRun.checkpoints?.at(-1)?.cycles??0} edit cycles`);
}
console.error('rAF excludes GPU presentation; UI includes automation round trips. CDP heap is not process/GPU memory. One run is not the five-run gate.');
if(records.some(({report:r})=>r.mode!=='baseline'||!r.completed)) process.exitCode=1;
