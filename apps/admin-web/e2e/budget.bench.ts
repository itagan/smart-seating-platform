import {test,expect,chromium,type Page,type CDPSession} from '@playwright/test';
import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {platform,release,cpus,totalmem} from 'node:os';
import {DEFAULT_VENUE_LAYERS as LAYER_DEFAULTS} from '../src/venue-layers';
import {budgetFixture,largeFixture,sceneManifest,fixtureVersion} from './fixtures';
import {objects,surface,selectObject,drag,undo,library,revision} from './helpers';

type Probe={inputs:Array<{at:number;action:string;trusted:boolean;tokenBefore?:string}>;action:string|null;samples:Record<string,number[]>;frames:number[];phase:boolean;raf:number;phases:Array<{name:string;startTime:number;duration:number;sequence:number;reason?:string;renderToken?:string;operationId?:string;commandType?:string;stage?:string;trusted?:boolean;action?:string}>;interruptions:any[]};
declare global {interface Window {__venueBenchmark:Probe}}
const gate=process.env.VENUE_GATE==='1';
const quick=process.env.VENUE_GATE_QUICK==='1';
const requestedLabelMode=process.env.VENUE_GATE_LABELS||'full';
const requestedCanvasLabels=process.env.VENUE_GATE_CANVAS_LABELS||'auto';
const requestedBackend=process.env.VENUE_GATE_BACKEND||'software';
const smoke=process.env.VENUE_BENCH_SMOKE==='1'||process.env.VENUE_GATE_SMOKE==='1';
const policy=JSON.parse(readFileSync('../../docs/planning/venue-gates.json','utf8'));
const DISPLAY_POLICY=policy.canvasDisplayBudget;

const gateProfile=process.env.VENUE_GATE_PROFILE||'PERF-GMIX-VENUE-200';
const profile=policy.profiles.find((p:any)=>p.id===gateProfile);
const experimental=process.env.VENUE_GATE_EXPERIMENT==='1';
const gateRuns=smoke||quick?1:policy.measurement.independentRuns;
const repeats=smoke?2:gate?policy.measurement.actionSamples:20, frameMs=smoke?500:quick?3000:gate?policy.measurement.frameDurationMs:30000;
function hash(value:unknown){return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function semantic(manifest:Awaited<ReturnType<typeof sceneManifest>>){
 const {roomId,...room}=manifest.room||{};
 return {...manifest,room,objects:manifest.objects.map(({id,...rest})=>({...rest,meta:rest.meta?{...rest.meta,name:rest.meta.name.replace(/^(圆桌|长桌|U 型|课桌式|剧院式|舞台|大屏|讲台) [a-f0-9]{6}/,'$1 {generated-id}')}:null})),features:manifest.features.map(({id,meta,...rest})=>{const {featureId,...detail}=meta||{};return {...rest,meta:detail};})};
}
function legacyGeometry(manifest:Awaited<ReturnType<typeof sceneManifest>>){return {objects:manifest.objects.map(o=>({kind:o.kind,transform:o.transform,seats:o.seats,shapes:o.shapes.filter(s=>s.tag!=='ellipse').map(s=>({tag:s.tag,geometry:s.geometry.slice(0,7)})),labels:o.labels})),features:manifest.features.map(f=>({kind:f.kind,name:f.name,rect:f.rect}))};}
function summary(xs:number[]){const s=[...xs].sort((a,b)=>a-b);return {n:s.length,min:s[0]??null,p50:s[Math.ceil(s.length*.5)-1]??null,p95:s[Math.ceil(s.length*.95)-1]??null,max:s.at(-1)??null};}
async function seatIdentities(page:Page){return surface(page).locator('[data-seat-id]').evaluateAll(nodes=>nodes.map(n=>({entityId:n.closest('[data-entity-id]')?.getAttribute('data-entity-id'),seatId:n.getAttribute('data-seat-id'),anchorId:n.getAttribute('data-anchor-id')})));}
async function observe(page:Page){
  await page.evaluate(()=>{
    const p:Probe=window.__venueBenchmark={action:null,samples:{},frames:[],phase:false,raf:0,phases:[],interruptions:[],inputs:[]};
    for(const event of ['blur','resize','pointercancel','lostpointercapture','visibilitychange'])window.addEventListener(event,()=>p.interruptions.push({event,at:performance.now(),focused:document.hasFocus(),visibility:document.visibilityState}));
    new PerformanceObserver(list=>{for(const entry of list.getEntries()){if(entry.name.startsWith('venue:'))p.phases.push({name:entry.name,startTime:entry.startTime,duration:entry.duration,sequence:(entry as PerformanceMeasure).detail?.sequence,reason:(entry as PerformanceMeasure).detail?.reason,renderToken:(entry as PerformanceMeasure).detail?.renderToken,operationId:(entry as PerformanceMeasure).detail?.operationId,commandType:(entry as PerformanceMeasure).detail?.commandType,stage:(entry as PerformanceMeasure).detail?.stage,trusted:(entry as PerformanceMeasure).detail?.trusted,action:(entry as PerformanceMeasure).detail?.action});}}).observe({entryTypes:['measure']});
    document.addEventListener('pointerdown',e=>{
      if(!p.action || p.action==='drag') return;
      const kind=p.action;p.action=null;const start=performance.now();p.inputs.push({at:start,action:kind,trusted:e.isTrusted,tokenBefore:document.querySelector<HTMLCanvasElement>('.room-three canvas')?.dataset.renderToken});
      requestAnimationFrame(()=>{(p.samples[kind]??=[]).push(performance.now()-start);});
    },true);
    document.addEventListener('pointerup',()=>{
      if(p.action!=='drag') return;p.action=null;const start=performance.now();
      requestAnimationFrame(()=>{(p.samples.drag??=[]).push(performance.now()-start);});
    },true);
    let previous=performance.now();
    const frame=(now:number)=>{if(p.phase)p.frames.push(now-previous);previous=now;p.raf=requestAnimationFrame(frame);};
    p.raf=requestAnimationFrame(frame);
  });
}
async function arm(page:Page,kind:string){await page.evaluate(k=>window.__venueBenchmark.action=k,kind);}
function processSnapshot(root?:number){
  if(!root)return {status:'UNMEASURED',reason:'Browser PID unavailable',rows:undefined};
  if(platform()==='win32')return {status:'UNMEASURED',reason:'Windows process RSS collector is not implemented',rows:undefined};
  try{const rows=execFileSync('ps',['-axo','pid=,ppid=,rss=,command='],{encoding:'utf8'}).trim().split('\n').flatMap(line=>{
    const m=line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);return m?[{pid:+m[1],ppid:+m[2],rssKiB:+m[3],command:m[4]}]:[];
  });
  const ids=new Set([root]);let previous=0;while(ids.size!==previous){previous=ids.size;for(const r of rows)if(ids.has(r.ppid))ids.add(r.pid);}
  return {status:'MEASURED',method:'Unix ps RSS (KiB); ancestry from actual browser PID',rows:rows.filter(r=>ids.has(r.pid)).map(r=>({pid:r.pid,ppid:r.ppid,rssKiB:r.rssKiB,role:r.pid===root?'browser':r.command.includes('--type=gpu-process')?'gpu-process':r.command.includes('--type=renderer')?'renderer':'utility'}))};}
  catch{return {status:'UNMEASURED',reason:'Unix ps unavailable; resource qualification remains incomplete',rows:undefined};}
}
async function heap(cdp:CDPSession,browserPID?:number){
  const {metrics}=await cdp.send('Performance.getMetrics');
  const values=Object.fromEntries(metrics.map((m:{name:string;value:number})=>[m.name,m.value]));
  const rss=processSnapshot(browserPID);return {at:new Date().toISOString(),heap:values.JSHeapUsedSize,nodes:values.Nodes,listeners:values.JSEventListeners,processRSS:rss.rows,processRSSObservation:{status:rss.status,reason:rss.reason,method:rss.method}};
}
async function frameWork(page:Page,mode:'2d'|'3d'){
  if(mode==='2d') await page.getByRole('button',{name:'平移',exact:true}).click();
  const area=mode==='2d'?surface(page):page.locator('.room-three canvas');
  const r=(await area.boundingBox())!;
  await page.evaluate(()=>{window.__venueBenchmark.frames=[];window.__venueBenchmark.phase=true;});
  await page.mouse.move(r.x+r.width*.48,r.y+r.height*.6);await page.mouse.down();
  const start=performance.now(),trajectory:Array<{elapsedMs:number;x:number;y:number}>=[];let i=0;
  while(performance.now()-start<frameMs){
    const elapsedMs=performance.now()-start,x=r.x+r.width*.48+Math.sin(elapsedMs*Math.PI/1000)*24,y=r.y+r.height*.6+Math.cos(elapsedMs*Math.PI/1000)*16;trajectory.push({elapsedMs,x,y});
    await page.mouse.move(x,y);i++;
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  const frames=await page.evaluate(()=>{window.__venueBenchmark.phase=false;return [...window.__venueBenchmark.frames];});
  return {durationMs:performance.now()-start,moves:i,trajectoryMethod:"2-second monotonic-time ellipse; 24×16 CSS px; Playwright pointer stream, not physical hardware",trajectory,rawFrameIntervalsMs:frames,summary:summary(frames)};
}
async function enter3D(page:Page){
  const t=performance.now();await page.getByRole('button',{name:'3D',exact:true}).click();
  await expect(page.locator('.room-three canvas')).toBeVisible({timeout:30000});
  await expect(page.locator('.room-three canvas')).toHaveAttribute('data-draw-calls',/\d+/);
  if(await page.getByRole('button',{name:'切换标准画质',exact:true}).isVisible())await page.getByRole('button',{name:'切换标准画质',exact:true}).click();
  await expect(page.locator('.room-three canvas')).toHaveAttribute('data-material-profile','standard');
  // 8b9a017 迁移 ElSelect 后无原生 select/单值 input：经下拉点选并在关闭后读 canvas 诊断属性。
  const canvas3d=page.locator('.room-three canvas');
  if(await canvas3d.getAttribute('data-label-mode')!==requestedLabelMode){
    await page.locator('.three-view-details summary').click();
    await page.getByRole('combobox',{name:'3D标签显示',exact:true}).locator('xpath=ancestor::div[contains(@class,"el-select__wrapper")]').click();
    const optionName=requestedLabelMode==='full'?'全席号压力对照':new RegExp('^自适应');
    await page.locator('.el-select__popper[aria-hidden="false"]').getByRole('option',{name:optionName,exact:requestedLabelMode==='full'}).click();
    await page.locator('.three-view-details summary').click();
  }
  await expect(canvas3d).toHaveAttribute('data-label-mode',requestedLabelMode);
  return performance.now()-t;
}
function environment(){
  return {deviceID:process.env.VENUE_GATE_DEVICE_ID||'local-unqualified',os:`${platform()} ${release()}`,arch:process.arch,node:process.version,
    model:cpus()[0]?.model||'unknown',chip:cpus()[0]?.model||'unknown',cores:cpus().length,memoryBytes:totalmem(),memory:`${Math.round(totalmem()/1073741824)} GB`,
    methodSHA256:hash(['e2e/budget.bench.ts','e2e/fixtures.ts','e2e/helpers.ts','playwright.benchmark.config.ts'].map(p=>[p,readFileSync(p,'utf8')])),
    dependencyLockSHA256:createHash('sha256').update(readFileSync('package-lock.json')).digest('hex'),
    sourceSHA256:hash(readdirSync('src').filter(n=>/\.(vue|ts|css)$/.test(n)).sort().map(n=>[n,readFileSync(`src/${n}`,'utf8')])),
    buildIndexSHA256:createHash('sha256').update(readFileSync('dist/client/index.html')).digest('hex'),baseCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()};
}

// Long test first: all six cases still use fresh contexts, and never reuse the user's 5173 page.
const scenarios=gate?policy.measurement.dprs.flatMap((dpr:number)=>Array.from({length:gateRuns},(_,i)=>[profile.objects as number,dpr,i+1] as const)):[[200,1,1],[1,1,1],[50,1,1],[1,2,1],[50,2,1],[200,2,1]] as const;
for(const [count,dpr,independentRun] of scenarios){
  test(`budget ${count} objects DPR${dpr}${gate?` run${independentRun}`:''}${smoke?' smoke':' baseline'}`,async({browser},testInfo)=>{
    const activeBrowser=gate?await chromium.launch({headless:requestedBackend!=='native'}):browser;
    const browserCDP=await activeBrowser.newBrowserCDPSession();
    const processInfo=await browserCDP.send('SystemInfo.getProcessInfo');
    const browserPID=processInfo.processInfo.find((p:{type:string})=>p.type==='browser')?.id;
    const context=await activeBrowser.newContext({baseURL:'http://127.0.0.1:4173',viewport:{width:1440,height:900},deviceScaleFactor:dpr});
    const page=await context.newPage();await page.bringToFront();
    const cdp=await context.newCDPSession(page);await cdp.send('Performance.enable');
    const report:any={schemaVersion:4,batchPipeline:[],completionMarkers:[],requestedBackend,renderConfig:{labelMode:requestedLabelMode,budget:policy.renderBudget||null,layers:LAYER_DEFAULTS,canvas2D:{policy:DISPLAY_POLICY,names:'auto',seats:requestedCanvasLabels,grid:true}},renderConfigSHA256:hash({labelMode:requestedLabelMode,budget:policy.renderBudget||null,layers:LAYER_DEFAULTS,canvas2D:{policy:DISPLAY_POLICY,names:'auto',seats:requestedCanvasLabels,grid:true}}),presentation:{status:'UNMEASURED',reason:'CPU绘制提交不等于GPU实际呈现；本采集器没有可信的呈现事件关联'},mode:smoke?'smoke_not_baseline':quick?'short_not_baseline':gate?'gate_measurement':'baseline',independentRun,contextEvidenceID:randomUUID(),gatePolicyRevision:policy.revision,gatePolicySHA256:createHash('sha256').update(readFileSync('../../docs/planning/venue-gates.json')).digest('hex'),browserPID,dataset:gate?gateProfile:`PERF-GMIX-VENUE-${count}`,fixtureVersion:experimental?'venue-large-v1':fixtureVersion,
      runId:testInfo.config.metadata.runId,startUTC:new Date().toISOString(),count,dpr,viewport:{width:1440,height:900},
      browser:activeBrowser.version(),environment:environment(),network:'loopback; RTT/bandwidth not independently calibrated',
      memoryDefinition:'CDP JS heap and DOM; processRSSObservation declares RSS measurement (KiB); GPU process RSS is not VRAM; actual VRAM unmeasured',feedbackDefinition:'trusted pointer event to next rAF; excludes GPU presentation; UI round trips listed separately',
      errors:[],warnings:[],memory:[],uiRoundTrips:{selection:[],dragUndo:[],batchPreview:[],spaceCheck:[],viewSwitch:[]}};
    page.on('pageerror',e=>report.errors.push(String(e)));
    page.on('console',m=>{if(m.type()==='error')report.errors.push(m.text());if(m.type()==='warning'&&report.warnings.length<40)report.warnings.push(m.text());});
    mkdirSync('benchmark-results',{recursive:true});
    const out=`benchmark-results/${report.runId}-${count}-dpr${dpr}${gate?`-run${independentRun}`:''}.json`;
    const checkpoint=()=>writeFileSync(out,JSON.stringify(report,null,2)+'\n');
    report.stage='starting';checkpoint();
    try{
      if(gate)report.memory.push(await heap(cdp,report.browserPID));
      const cold=performance.now();await page.goto('/prototype');await expect(page.getByRole('button',{name:'预览创建房间',exact:true})).toBeVisible();report.coldNavigationMs=performance.now()-cold;report.actualViewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,visualScale:visualViewport?.scale,outerWidth,outerHeight}));
      const seed=performance.now();if(experimental)await largeFixture(page,gateProfile);else await budgetFixture(page,count as 1|50|200);report.uiFixtureBuildMs=performance.now()-seed;report.stage='fixture-built';checkpoint();
      if(requestedCanvasLabels==='full') {
        await page.locator('.venue-display-menu summary').click();
        await page.getByLabel('2D席号显示',{exact:true}).selectOption('full');
        await page.keyboard.press('Escape');
        await expect(surface(page)).toHaveAttribute('data-seat-display','full');
      }
      const initial=await sceneManifest(page);report.manifest=initial;report.identityBefore=await seatIdentities(page);report.initialRevision=await revision(page);report.fixtureSHA256=hash(semantic(initial));report.legacyGeometrySHA256=hash(legacyGeometry(initial));
      expect(initial.objects.length).toBe(count);expect(initial.features.length).toBe(experimental?24:4);
      report.confirmedInventory=await page.locator('.inventory-bar').innerText();
      await selectObject(page);await observe(page);report.memory.push(await heap(cdp,report.browserPID));
      for(let i=0;i<repeats;i++){
        await arm(page,'selection');const t=performance.now();await objects(page).nth(i%count).locator('rect,ellipse').first().click();report.uiRoundTrips.selection.push(performance.now()-t);
      }
      await objects(page).first().press('Enter');
      const transform=(await objects(page).first().getAttribute('transform'))!;
      const xy=transform.match(/translate\(([^,]+),([^\)]+)\)/)!.slice(1).map(Number) as [number,number];
      for(let i=0;i<repeats;i++){
        await page.bringToFront();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        await arm(page,'drag');const t=performance.now();await drag(page,xy,[xy[0]+1,xy[1]]);
        await expect(objects(page).first()).not.toHaveAttribute('transform',transform);await undo(page);
        await expect(objects(page).first()).toHaveAttribute('transform',transform);report.uiRoundTrips.dragUndo.push(performance.now()-t);
      }
      if(count>1){
        await library(page);await page.getByRole('button',{name:'场景对象',exact:true}).click();
        await page.getByRole('button',{name:'全选搜索结果',exact:true}).click();
        await page.locator('.selection-shortcuts').getByRole('button',{name:'整体移动',exact:true}).click();
        for(let i=0;i<repeats;i++){
          await page.getByLabel('批量X位移',{exact:true}).fill('0.1');await arm(page,'batchPreview');const t=performance.now();
          await page.getByRole('button',{name:'预览整体移动',exact:true}).click();const clickResolved=performance.now();await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toBeVisible();
          const visibleResolved=performance.now();report.uiRoundTrips.batchPreview.push(visibleResolved-t);
          const operationId=await page.getByLabel('对象操作预览',{exact:true}).getAttribute('data-operation-id');
          report.batchPipeline.push({operationId,driverClickMs:clickResolved-t,driverVisibleAssertMs:visibleResolved-clickResolved,legacyUIRoundTripMs:visibleResolved-t,stages:await page.evaluate(id=>window.__venueBenchmark.phases.filter(p=>p.operationId===id),operationId),svgCPUSubmit:{status:'UNMEASURED',reason:'SVG/DOM has no observable CPU paint submit API'},presentation:{status:'UNMEASURED',reason:'DOM visibility and rAF are not GPU presentation'}});
          await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
        }
      }
      await page.getByRole('button',{name:'空间要素',exact:true}).click();
      for(let i=0;i<(smoke?1:gate?policy.measurement.checkSamples:5);i++){
        await arm(page,'spaceCheck');const t=performance.now();await page.getByRole('button',{name:'执行 / 重新检查',exact:true}).click();
        await expect(page.locator('[data-check-id="SP01"]')).toBeVisible();report.uiRoundTrips.spaceCheck.push(performance.now()-t);
      }
      report.frame2D=await frameWork(page,'2d');report.canvas2D=await surface(page).evaluate(s=>Object.fromEntries(['displayPolicy','nameDisplay','seatDisplay','gridDisplay','layerDisplay','visibleLabels'].map(k=>[k,(s as SVGSVGElement).dataset[k]])));report.stage='2d-measured';checkpoint();await page.getByRole('button',{name:'选择',exact:true}).click();
      await page.getByRole('button',{name:'适应全场',exact:true}).click();
      if(gate)await objects(page).first().press('Enter');
      report.first3DMountMs=await enter3D(page);
      report.webgl=await page.locator('.room-three canvas').evaluate((canvas)=>{
        const gl=(canvas as HTMLCanvasElement).getContext('webgl2')!,ext=gl.getExtension('WEBGL_debug_renderer_info');
        return {vendor:ext?gl.getParameter(ext.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),version:gl.getParameter(gl.VERSION),assetBudget:{...(canvas as HTMLCanvasElement).dataset}};
      });
      report.assetSHA256=hash({geometryCatalog:initial.objects.map(o=>[o.kind,o.meta?.width,o.meta?.depth,o.meta?.height,o.shapes,o.labels]),budget:report.renderConfig,resources:Object.fromEntries(Object.entries(report.webgl.assetBudget).filter(([k])=>['engine','renderModel','materialProfile','bodyInstances','lightingProfile','labelLayout','labelCount','atlasBytes','atlasCodes','drawCalls','triangles','geometries','textures','programs','renderPixelRatio','bufferWidth','bufferHeight'].includes(k)))});
      report.frame3D=await frameWork(page,'3d');report.stage='3d-standard-measured';checkpoint();
      if(gate){
        await page.screenshot({path:out.replace('.json','-3d-standard.png')});
        await page.getByRole('button',{name:'进入3D编辑',exact:true}).click();
        for(let i=0;i<repeats;i++){
          const canvas=page.locator('.room-three canvas');await expect(canvas).toHaveAttribute('data-render-token',/^confirmed:/);const before=await canvas.getAttribute('data-render-token');
          await arm(page,'threePreview');await page.getByRole('button',{name:'旋转+15°',exact:true}).click();
          await expect(canvas).toHaveAttribute('data-render-token',/^candidate:/);const token=await canvas.getAttribute('data-render-token');expect(token).not.toBe(before);
          await expect.poll(()=>page.evaluate(t=>window.__venueBenchmark.phases.some(p=>p.name==='venue:draw-submit'&&p.renderToken===t),token)).toBe(true);
          report.completionMarkers.push(await page.evaluate(t=>{const p=window.__venueBenchmark,phase=p.phases.find(e=>e.name==='venue:draw-submit'&&e.renderToken===t)!,input=p.inputs.filter(e=>e.action==='threePreview').at(-1)!;return {token:t,submittedToken:phase.renderToken,inputAtMs:input.at,submittedAtMs:phase.startTime+phase.duration,trustedInput:input.trusted,tokenBefore:input.tokenBefore,stage:'CPU-draw-submit-only',presentation:'UNMEASURED'};},token));
          await expect(page.getByRole('button',{name:'取消对象预览',exact:true})).toBeVisible();
          await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
        }
        await page.getByRole('button',{name:'退出3D编辑',exact:true}).click();
      }
      report.stage='shared-markers-measured';checkpoint();
      report.standard3DHeight=await page.locator('.room-three canvas').evaluate(c=>c.getBoundingClientRect().height);
      await page.getByRole('button',{name:'切换低配',exact:true}).click();
      report.lowAssetBudget=await page.locator('.room-three canvas').evaluate(c=>({... (c as HTMLCanvasElement).dataset}));
      if(gate)report.frame3DLow=await frameWork(page,'3d');
      await page.getByRole('button',{name:'2D',exact:true}).click();
      const longMs=!smoke&&!quick&&(gate||count===200)&&dpr===1&&independentRun===1?(gate?policy.measurement.longDurationMs:30*60*1000):0,desiredSwitches=longMs?(gate?policy.measurement.longViewPairs:100):smoke?1:5;
      const longStart=performance.now();let cycles=0,switches=0,lastLog=performance.now(),nudgeCancels=0,layerToggles=0,hiddenViewPairs=0;
      report.longRun={requestedDurationMs:longMs,desiredSwitches,checkpoints:[]};
      await cdp.send('HeapProfiler.collectGarbage');report.heapBeforeCyclesAfterGC=await heap(cdp,report.browserPID);
      while(performance.now()-longStart<longMs||switches<desiredSwitches){
        await objects(page).nth(cycles%count).press('Enter');
        const x=await page.getByLabel('对象 X',{exact:true}).inputValue();
        await page.getByLabel('对象 X',{exact:true}).fill(String(Number(x)+.1));
        await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
        await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
        if(switches<desiredSwitches){const t=performance.now();await enter3D(page);await page.getByRole('button',{name:'2D',exact:true}).click();report.uiRoundTrips.viewSwitch.push(performance.now()-t);switches++;}
        else {await page.getByRole('button',{name:cycles%2?'放大画布':'缩小画布',exact:true}).click();}
        if(longMs && cycles%25===0){
          const rev=await revision(page),before=await objects(page).nth(cycles%count).getAttribute('transform');
          await page.locator('.venue-interactive-svg').focus();await page.keyboard.down('ArrowRight');
          await expect(objects(page).nth(cycles%count)).not.toHaveAttribute('transform',before!);
          await page.keyboard.press('Escape');await page.keyboard.up('ArrowRight');
          await expect(objects(page).nth(cycles%count)).toHaveAttribute('transform',before!);expect(await revision(page)).toBe(rev);nudgeCancels++;
        }
        if(longMs && cycles>0 && cycles%250===0 && switches>=desiredSwitches){
          const rev=await revision(page),menu=page.locator('.venue-display-menu');
          await menu.locator('summary').click();await page.getByLabel('显示桌椅',{exact:true}).uncheck();await menu.locator('summary').press('Escape');
          await enter3D(page);await page.getByRole('button',{name:'2D',exact:true}).click();hiddenViewPairs++;
          await menu.locator('summary').click();await page.getByLabel('显示桌椅',{exact:true}).check();await menu.locator('summary').press('Escape');
          expect(await revision(page)).toBe(rev);layerToggles+=2;
        }
        cycles++;
        if(cycles%5===0)report.memory.push(await heap(cdp,report.browserPID));
        if(performance.now()-lastLog>=60000){
          const point={elapsedMs:performance.now()-longStart,cycles,switches,nudgeCancels,layerToggles,hiddenViewPairs,memory:await heap(cdp,report.browserPID)};report.longRun.checkpoints.push(point);
          console.log('VENUE-BENCH',count,dpr,JSON.stringify(point));checkpoint();lastLog=performance.now();
        }
        if(longMs)await page.waitForTimeout(1000);
      }
      report.longRun.elapsedMs=performance.now()-longStart;report.longRun.cycles=cycles;report.longRun.switches=switches;report.longRun.nudgeCancels=nudgeCancels;report.longRun.layerToggles=layerToggles;report.longRun.hiddenViewPairs=hiddenViewPairs;
      report.phaseTimings=await page.evaluate(()=>window.__venueBenchmark.phases);
      report.feedback=await page.evaluate(()=>window.__venueBenchmark.samples);
      report.feedbackSummary=Object.fromEntries(Object.entries(report.feedback as Record<string,number[]>).map(([k,v])=>[k,summary(v)]));
      report.uiRoundTripSummary=Object.fromEntries(Object.entries(report.uiRoundTrips as Record<string,number[]>).map(([k,v])=>[k,summary(v)]));
      await cdp.send('HeapProfiler.collectGarbage');report.heapAfterCyclesAfterGC=await heap(cdp,report.browserPID);
      const final=await sceneManifest(page);report.finalFixtureSHA256=hash(semantic(final));expect(report.finalFixtureSHA256).toBe(report.fixtureSHA256);
      expect(final.objects.map(o=>o.id)).toEqual(initial.objects.map(o=>o.id));expect(report.errors).toEqual([]);
      report.finalRevision=await revision(page);report.completed=true;report.stage='complete';
      report.entityIdsAfter=final.objects.map(o=>o.id);report.featureIdsAfter=final.features.map(o=>o.id);
      expect(report.featureIdsAfter).toEqual(initial.features.map(o=>o.id));
      report.identityAfter=await seatIdentities(page);expect(report.identityAfter).toEqual(report.identityBefore);
      await page.getByRole('button',{name:'适应全场',exact:true}).click();await page.screenshot({path:`benchmark-results/${report.runId}-${count}-dpr${dpr}${gate?`-run${independentRun}`:''}.png`});
    }catch(e){report.completed=false;report.failure=String(e);throw e;}
    finally{report.phaseTimings=await page.evaluate(()=>window.__venueBenchmark?.phases).catch(()=>[]);report.interruptions=await page.evaluate(()=>window.__venueBenchmark?.interruptions).catch(()=>[]);report.endUTC=new Date().toISOString();checkpoint();await context.close();if(gate)await activeBrowser.close();}
  });
}
