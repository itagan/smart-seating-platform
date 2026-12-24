import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';

/** 通过实际会务适配器、公开 SDK 入口及浏览器指针验证 81 席竞争 80 个名额。 */
const server = await createServer({
  configFile: false, server: {host: '127.0.0.1',port: 0},
  plugins: [{name:'labels-fixture',configureServer(s) {
    s.middlewares.use('/fixture', (_,res)=>{
      res.setHeader('Content-Type','text/html');
      res.end('<body style="margin:0"><main style="width:900px;height:600px"></main><script type="module" src="/labels-entry.js"></script>');
    });
  },resolveId(id) { if (id==='/labels-entry.js') return id; },
  load(id) { if (id==='/labels-entry.js') return `
    import {createPixiViewer} from '@itagan/venue-engine/viewer';
    import {sample} from '/sdk-validation/src/sample.ts';
    import {meetingDocument} from '/src/venue/meeting-sdk-document.ts';
    const base = sample.document.entities.find(e=>e.kind==='ROUND_TABLE');
    const doc = meetingDocument({...sample.document,room:{...sample.document.room,width:45,depth:30},
      entities:Array.from({length:81},(_,i)=>({...base,entityId:'t'+i,name:'T'+i,x:2+(i%10)*4,z:2+Math.floor(i/10)*3,
        anchors:[{...base.anchors[0],anchorId:'a'+i,seatId:'s'+(i+1),x:0,z:0}]})),
      features:[{featureId:'gate',kind:'ENTRANCE',name:'Gate',x:32,z:28,width:2,depth:1}]});
    const v=createPixiViewer(doc,{overlayLabelMode:'external',pickableFeatures:true});
    await v.mount(document.querySelector('main'));
    v.setSeatOverlays(new Map(doc.seats.map(s=>[s.id,{label:s.id}])));
    v.focusBounds({minX:0,maxX:45,minZ:0,maxZ:30},{padding:10});
    const opts={limit:80,kinds:['seat','feature'],avoidOverlap:true,measure:()=>({width:40,height:20})};
    const old=v.projectLabels(opts);
    const ranked=v.projectLabels({...opts,priorityIds:['gate','s81'],reservedAreas:[{...old[0],width:40,height:20}]});
    v.onPickFeature(id=>document.body.dataset.picked=id);
    window.result={old:old.map(l=>l.id),ranked};
  `; }}],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:900,height:600}});
  page.on('pageerror',e=>console.error(e));
  await page.goto(server.resolvedUrls.local[0]+'fixture');
  await page.waitForFunction(()=>window.result,undefined,{timeout:10000});
  const {old,ranked}=await page.evaluate(()=>window.result);
  expect(old).toEqual(Array.from({length:80},(_,i)=>'s'+(i+1)));
  expect(ranked.map(l=>l.id)).toEqual(['s81','gate',...old.slice(1,79)]);
  for(const [i,a] of ranked.entries()) for(const b of ranked.slice(i+1)) {
    if(Math.abs(a.x-b.x)<44 && Math.abs(a.y-b.y)<24) throw Error('collision '+a.id+' '+b.id);
  }
  const gate=ranked[1];
  await page.mouse.click(gate.x,gate.y+14);
  await expect(page.locator('body')).toHaveAttribute('data-picked','gate');
  console.log('81 seats + entrance, default order, priority, reserved area, 80 non-overlapping labels and feature pick passed');
} finally { await browser?.close(); await server.close(); }
