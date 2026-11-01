import {test,expect,type Page,type CDPSession} from '@playwright/test';
import {mkdirSync,writeFileSync,readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {budgetFixture,sceneManifest,fixtureVersion} from './fixtures';
import {objects,surface,selectObject,drag,undo,library,revision} from './helpers';

type Probe={action:string|null;samples:Record<string,number[]>;frames:number[];phase:boolean;raf:number};
declare global {interface Window {__venueBenchmark:Probe}}
const smoke=process.env.VENUE_BENCH_SMOKE==='1';
const repeats=smoke?2:20, frameMs=smoke?500:30000;
function hash(value:unknown){return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function semantic(manifest:Awaited<ReturnType<typeof sceneManifest>>){return {...manifest,objects:manifest.objects.map(({id,...rest})=>rest)};}
function summary(xs:number[]){const s=[...xs].sort((a,b)=>a-b);return {n:s.length,min:s[0]??null,p50:s[Math.ceil(s.length*.5)-1]??null,p95:s[Math.ceil(s.length*.95)-1]??null,max:s.at(-1)??null};}
async function observe(page:Page){
  await page.evaluate(()=>{
    const p:Probe=window.__venueBenchmark={action:null,samples:{},frames:[],phase:false,raf:0};
    document.addEventListener('pointerdown',e=>{
      if(!p.action || p.action==='drag') return;
      const kind=p.action;p.action=null;const start=performance.now();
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
async function heap(cdp:CDPSession){
  const {metrics}=await cdp.send('Performance.getMetrics');
  const values=Object.fromEntries(metrics.map((m:{name:string;value:number})=>[m.name,m.value]));
  return {at:new Date().toISOString(),heap:values.JSHeapUsedSize,nodes:values.Nodes,listeners:values.JSEventListeners};
}
async function frameWork(page:Page,mode:'2d'|'3d'){
  if(mode==='2d') await page.getByRole('button',{name:'平移',exact:true}).click();
  const area=mode==='2d'?surface(page):page.locator('.room-three canvas');
  const r=(await area.boundingBox())!;
  await page.evaluate(()=>{window.__venueBenchmark.frames=[];window.__venueBenchmark.phase=true;});
  await page.mouse.move(r.x+r.width*.48,r.y+r.height*.6);await page.mouse.down();
  const start=Date.now();let i=0;
  while(Date.now()-start<frameMs){
    await page.mouse.move(r.x+r.width*.48+Math.sin(i/8)*24,r.y+r.height*.6+Math.cos(i/8)*16);i++;
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  const frames=await page.evaluate(()=>{window.__venueBenchmark.phase=false;return [...window.__venueBenchmark.frames];});
  return {durationMs:Date.now()-start,moves:i,rawFrameIntervalsMs:frames,summary:summary(frames)};
}
async function enter3D(page:Page){
  const t=performance.now();await page.getByRole('button',{name:'3D',exact:true}).click();
  await expect(page.locator('.room-three canvas')).toBeVisible({timeout:30000});
  await expect(page.locator('.room-three canvas')).toHaveAttribute('data-draw-calls',/\d+/);
  return performance.now()-t;
}
function environment(){
  const p=JSON.parse(execFileSync('system_profiler',['SPHardwareDataType','SPDisplaysDataType','-json'],{encoding:'utf8'}));
  const h=p.SPHardwareDataType[0];
  return {os:execFileSync('sw_vers',['-productVersion'],{encoding:'utf8'}).trim(),arch:process.arch,node:process.version,
    model:h.machine_name,chip:h.chip_type,cores:h.number_processors,memory:h.physical_memory,
    gpu:p.SPDisplaysDataType.map((g:Record<string,string>)=>({name:g.sppci_model,cores:g.sppci_cores})),
    dependencyLockSHA256:createHash('sha256').update(readFileSync('package-lock.json')).digest('hex'),
    sourceSHA256:hash(readdirSync('src').filter(n=>/\.(vue|ts|css)$/.test(n)).sort().map(n=>[n,readFileSync(`src/${n}`,'utf8')])),
    buildIndexSHA256:createHash('sha256').update(readFileSync('dist/client/index.html')).digest('hex'),baseCommit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()};
}

// Long test first: all six cases still use fresh contexts, and never reuse the user's 5173 page.
for(const [count,dpr] of [[200,1],[1,1],[50,1],[1,2],[50,2],[200,2]] as const){
  test(`budget ${count} objects DPR${dpr}${smoke?' smoke':' baseline'}`,async({browser},testInfo)=>{
    const context=await browser.newContext({baseURL:'http://127.0.0.1:4173',viewport:{width:1440,height:900},deviceScaleFactor:dpr});
    const page=await context.newPage();await page.bringToFront();
    const cdp=await context.newCDPSession(page);await cdp.send('Performance.enable');
    const report:any={mode:smoke?'smoke_not_baseline':'baseline',dataset:`PERF-GMIX-VENUE-${count}`,fixtureVersion,
      runId:testInfo.config.metadata.runId,startUTC:new Date().toISOString(),count,dpr,viewport:{width:1440,height:900},
      browser:browser.version(),environment:environment(),network:'loopback; RTT/bandwidth not independently calibrated',
      memoryDefinition:'CDP JS heap/DOM, not OS or GPU process memory',feedbackDefinition:'trusted pointer event to next rAF; excludes GPU presentation; UI round trips listed separately',
      errors:[],warnings:[],memory:[],uiRoundTrips:{selection:[],dragUndo:[],batchPreview:[],spaceCheck:[],viewSwitch:[]}};
    page.on('pageerror',e=>report.errors.push(String(e)));
    page.on('console',m=>{if(m.type()==='warning'&&report.warnings.length<40)report.warnings.push(m.text());});
    mkdirSync('benchmark-results',{recursive:true});
    const out=`benchmark-results/${report.runId}-${count}-dpr${dpr}.json`;
    const checkpoint=()=>writeFileSync(out,JSON.stringify(report,null,2)+'\n');
    try{
      const cold=performance.now();await page.goto('/');await expect(page.getByRole('button',{name:'预览创建房间',exact:true})).toBeVisible();report.coldNavigationMs=performance.now()-cold;
      const seed=performance.now();await budgetFixture(page,count);report.uiFixtureBuildMs=performance.now()-seed;
      const initial=await sceneManifest(page);report.manifest=initial;report.fixtureSHA256=hash(semantic(initial));
      expect(initial.objects.length).toBe(count);expect(initial.features.length).toBe(4);
      report.confirmedInventory=await page.locator('.inventory-bar').innerText();
      await selectObject(page);await observe(page);report.memory.push(await heap(cdp));
      for(let i=0;i<repeats;i++){
        await arm(page,'selection');const t=performance.now();await objects(page).nth(i%count).click();report.uiRoundTrips.selection.push(performance.now()-t);
      }
      await objects(page).first().press('Enter');
      const transform=(await objects(page).first().getAttribute('transform'))!;
      const xy=transform.match(/translate\(([^,]+),([^\)]+)\)/)!.slice(1).map(Number) as [number,number];
      for(let i=0;i<repeats;i++){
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
          await page.getByRole('button',{name:'预览整体移动',exact:true}).click();await expect(page.getByRole('button',{name:'确认对象操作',exact:true})).toBeVisible();
          report.uiRoundTrips.batchPreview.push(performance.now()-t);await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
        }
      }
      await page.getByRole('button',{name:'空间要素',exact:true}).click();
      for(let i=0;i<(smoke?1:5);i++){
        await arm(page,'spaceCheck');const t=performance.now();await page.getByRole('button',{name:'执行 / 重新检查',exact:true}).click();
        await expect(page.locator('[data-check-id="SP01"]')).toBeVisible();report.uiRoundTrips.spaceCheck.push(performance.now()-t);
      }
      report.frame2D=await frameWork(page,'2d');await page.getByRole('button',{name:'选择',exact:true}).click();
      await page.getByRole('button',{name:'适应全场',exact:true}).click();
      report.first3DMountMs=await enter3D(page);
      report.webgl=await page.locator('.room-three canvas').evaluate((canvas)=>{
        const gl=(canvas as HTMLCanvasElement).getContext('webgl2')!,ext=gl.getExtension('WEBGL_debug_renderer_info');
        return {vendor:ext?gl.getParameter(ext.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),renderer:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),version:gl.getParameter(gl.VERSION),assetBudget:{...(canvas as HTMLCanvasElement).dataset}};
      });
      report.frame3D=await frameWork(page,'3d');
      report.standard3DHeight=await page.locator('.room-three canvas').evaluate(c=>c.getBoundingClientRect().height);
      await page.getByRole('button',{name:'切换低配',exact:true}).click();
      report.lowAssetBudget=await page.locator('.room-three canvas').evaluate(c=>({... (c as HTMLCanvasElement).dataset}));
      await page.getByRole('button',{name:'2D',exact:true}).click();
      const longMs=!smoke&&count===200&&dpr===1?30*60*1000:0,desiredSwitches=longMs?100:smoke?1:5;
      const longStart=Date.now();let cycles=0,switches=0,lastLog=Date.now();
      report.longRun={requestedDurationMs:longMs,desiredSwitches,checkpoints:[]};
      await cdp.send('HeapProfiler.collectGarbage');report.heapBeforeCyclesAfterGC=await heap(cdp);
      while(Date.now()-longStart<longMs||switches<desiredSwitches){
        await objects(page).nth(cycles%count).press('Enter');
        const x=await page.getByLabel('对象 X',{exact:true}).inputValue();
        await page.getByLabel('对象 X',{exact:true}).fill(String(Number(x)+.1));
        await page.getByRole('button',{name:'预览对象修改',exact:true}).click();
        await page.getByRole('button',{name:'取消对象预览',exact:true}).click();
        if(switches<desiredSwitches){const t=performance.now();await enter3D(page);await page.getByRole('button',{name:'2D',exact:true}).click();report.uiRoundTrips.viewSwitch.push(performance.now()-t);switches++;}
        else {await page.getByRole('button',{name:cycles%2?'放大画布':'缩小画布',exact:true}).click();}
        cycles++;
        if(cycles%5===0)report.memory.push(await heap(cdp));
        if(Date.now()-lastLog>=60000){
          const point={elapsedMs:Date.now()-longStart,cycles,switches,memory:await heap(cdp)};report.longRun.checkpoints.push(point);
          console.log('VENUE-BENCH',count,dpr,JSON.stringify(point));checkpoint();lastLog=Date.now();
        }
        if(longMs)await page.waitForTimeout(1000);
      }
      report.longRun.elapsedMs=Date.now()-longStart;report.longRun.cycles=cycles;report.longRun.switches=switches;
      report.feedback=await page.evaluate(()=>window.__venueBenchmark.samples);
      report.feedbackSummary=Object.fromEntries(Object.entries(report.feedback as Record<string,number[]>).map(([k,v])=>[k,summary(v)]));
      report.uiRoundTripSummary=Object.fromEntries(Object.entries(report.uiRoundTrips as Record<string,number[]>).map(([k,v])=>[k,summary(v)]));
      await cdp.send('HeapProfiler.collectGarbage');report.heapAfterCyclesAfterGC=await heap(cdp);
      const final=await sceneManifest(page);report.finalFixtureSHA256=hash(semantic(final));expect(report.finalFixtureSHA256).toBe(report.fixtureSHA256);
      expect(final.objects.map(o=>o.id)).toEqual(initial.objects.map(o=>o.id));expect(report.errors).toEqual([]);
      report.finalRevision=await revision(page);report.completed=true;
      await page.getByRole('button',{name:'适应全场',exact:true}).click();await page.screenshot({path:`benchmark-results/${report.runId}-${count}-dpr${dpr}.png`});
    }catch(e){report.completed=false;report.failure=String(e);throw e;}
    finally{report.endUTC=new Date().toISOString();checkpoint();await context.close();}
  });
}
