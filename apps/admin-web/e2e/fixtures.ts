import {expect,type Page} from '@playwright/test';
import {createRoom,addObject,array,objects,pickOption} from './helpers';
export const fixtureVersion='venue-budget-v1';
export async function budgetFixture(page:Page,count:1|50|200) {
  await createRoom(page,count===1?18:100,count===1?12.5:80);
  if(count===1) await addObject(page,'讲台',3,3);
  else {
    const groups=[['圆桌',5,5],['长桌',55,5],['U 型',5,30],['课桌式',55,30],['剧院式',5,55]] as const;
    for(const [kind,x,z] of groups) {
      await addObject(page,kind,x,z);
      await array(page,count===50?2:kind==='剧院式'?4:5,count===50?5:kind==='剧院式'?9:8,5,4);
    }
    if(count===200){
      await addObject(page,'剧院式',55,55);
      await addObject(page,'舞台',70,55);await addObject(page,'大屏',70,60);await addObject(page,'讲台',80,55);
    }
  }
  await expect(objects(page)).toHaveCount(count);
  await page.getByRole('button',{name:'空间要素',exact:true}).click();
  const w=count===1?18:100,d=count===1?12.5:80;
  for(const f of [{kind:'ZONE',label:'分区',name:'合成全场区域',x:w/2,z:d/2,w:w-4,d:d-4},
    {kind:'CHANNEL',label:'主通道',name:'合成主通道',x:w/2,z:d/2,w:w-4,d:2},
    {kind:'COLUMN',label:'柱体',name:'合成柱体',x:w/2,z:d*.2,w:1,d:1},
    {kind:'ENTRANCE',label:'入口',name:'合成北侧入口',x:w/2,z:.25,w:2,d:.5}]) {
    // ElSelect 无原生 select：经 pickOption 点击下拉选可见 option（8b9a017 迁移后补齐）。
    await pickOption(page,'空间要素类型',f.label);
    await page.getByLabel('空间要素名称',{exact:true}).fill(f.name);
    for(const [label,n] of [['要素中心X',f.x],['要素中心Z',f.z],['要素宽X',f.w],['要素深Z',f.d]] as const)
      await page.getByLabel(label,{exact:true}).fill(String(n));
    await pickOption(page,'空间要素来源','工程合成 · 非实测');
    if(f.kind==='CHANNEL'){
      await page.getByLabel('通道最小净宽',{exact:true}).fill('1.8');
      await page.getByLabel('通道阈值来源',{exact:true}).fill('性能合成输入，非安全标准');
    }
    await page.getByRole('button',{name:'预览新增要素',exact:true}).click();
    await page.getByRole('button',{name:'确认空间要素操作',exact:true}).click();
  }
  await expect(page.locator('[data-feature-id]')).toHaveCount(4);
  await page.getByRole('button',{name:'适应全场',exact:true}).click();
}
export async function sceneManifest(page:Page){
  return page.locator('.venue-interactive-svg').evaluate(svg=>({
    room:JSON.parse(svg.getAttribute('data-room-meta')||'null'),
    objects:Array.from(svg.querySelectorAll('[data-entity-id]')).map(el=>({
      id:el.getAttribute('data-entity-id'),meta:JSON.parse(el.getAttribute('data-object-meta')||'null'),kind:JSON.parse(el.getAttribute('data-object-meta')||'null')?.kind,
      transform:el.getAttribute('transform'),seats:el.querySelectorAll('circle').length,
      shapes:Array.from(el.querySelectorAll('rect,circle,ellipse')).filter(n=>n.getAttribute('fill')!=='none').map(n=>({tag:n.tagName,geometry:['x','y','width','height','cx','cy','r','rx','ry'].map(k=>n.getAttribute(k))})),
      labels:Array.from(el.querySelectorAll('text:not(.venue-object-label)')).map(n=>n.textContent)})),
    features:Array.from(svg.querySelectorAll('[data-feature-id]')).map(el=>({
      id:el.getAttribute('data-feature-id'),meta:JSON.parse(el.getAttribute('data-feature-meta')||'null'),kind:el.getAttribute('data-feature-kind'),name:el.querySelector('text')?.textContent?.trim(),
      rect:['x','y','width','height'].map(k=>el.querySelector('rect')?.getAttribute(k))})),
  }));
}

/** All geometry enters via public UI and the shared command path; no renderer-only arrays. */
export async function largeFixture(page:Page,profile:string){
  const equipment=profile==='PERF-GEQUIP-VENUE-200',maximum=profile==='PERF-GMAX-VENUE-200',round=profile==='PERF-G10R',fiveHundred=profile==='PERF-GMIX-VENUE-500';
  if(!["PERF-GEQUIP-VENUE-200","PERF-GMAX-VENUE-200","PERF-G10R","PERF-GMIX-VENUE-500","PERF-GMIX"].includes(profile))throw Error('Unsupported large fixture');
  await createRoom(page,160,160,`/prototype?venueLab=${profile}`);
  for(let region=0;region<20;region++){
    const x=6+32*(region%5),z=23+35*Math.floor(region/5),kind=equipment?['舞台','大屏','讲台'][region%3]:round||maximum?'圆桌':['圆桌','长桌','U 型','课桌式','剧院式'][Math.floor(region/4)];
    await addObject(page,kind,x,z+(maximum?2:0));
    if(equipment)await array(page,5,2,9,4);
    else if(maximum){
      const {confirmObject}=await import('./helpers');
      if(!await page.getByLabel('桌型长度或直径',{exact:true}).isVisible())await page.getByText('桌型、席位与编号',{exact:true}).click();
      await page.getByLabel('桌型长度或直径',{exact:true}).fill('4');await page.getByLabel('圆桌或A边席数',{exact:true}).fill('24');
      await page.getByLabel('席号前缀',{exact:true}).fill('会场礼宾中文席');await page.getByLabel('起始编号',{exact:true}).fill(String(region*240+1));
      await page.getByRole('button',{name:'预览桌型与席位配置',exact:true}).click();await confirmObject(page);
      await array(page,5,2,6,6);
    }else if(fiveHundred){
      if(region<19)await array(page,5,5,5,3);
      else {await array(page,4,5,5,3);await addObject(page,kind,x,z+12);await array(page,1,2,5,3);}
    }else await array(page,10,5,5,3);
  }
  if(!equipment&&!round&&!maximum){await addObject(page,'舞台',80,8);await addObject(page,'大屏',80,3);await addObject(page,'讲台',90,8);}
  if(maximum){
    const {selectObject,confirmObject}=await import('./helpers');
    for(let i=0;i<200;i++){
      await selectObject(page,i);
      if(!await page.getByLabel('起始编号',{exact:true}).isVisible())await page.getByText('桌型、席位与编号',{exact:true}).click();
      const start=String(i*24+1);if(await page.getByLabel('起始编号',{exact:true}).inputValue()===start)continue;
      await page.getByLabel('起始编号',{exact:true}).fill(start);await page.getByRole('button',{name:'预览桌型与席位配置',exact:true}).click();await confirmObject(page);
    }
  }
  const count=equipment||maximum?200:round?1000:fiveHundred?500:1003;await expect(objects(page)).toHaveCount(count);
  await page.getByRole('button',{name:'空间要素',exact:true}).click();
  const features=Array.from({length:20},(_,i)=>({kind:'ZONE',name:`合成分区${String(i+1).padStart(2,'0')}`,x:16+32*(i%5),z:37.5+35*Math.floor(i/5),w:30,d:33}));
  features.push({kind:'CHANNEL',name:'合成北侧横通道',x:80,z:19,w:158,d:2},{kind:'COLUMN',name:'合成柱体',x:140,z:8,w:1,d:1},{kind:'ENTRANCE',name:'合成西北入口',x:4,z:.25,w:2,d:.5},{kind:'ENTRANCE',name:'合成东北入口',x:156,z:.25,w:2,d:.5});
  const kindLabels:Record<string,string>={ZONE:'分区',ENTRANCE:'入口',COLUMN:'柱体',NO_PLACEMENT:'禁放区',CHANNEL:'主通道'};
  for(const f of features){
    await pickOption(page,'空间要素类型',kindLabels[f.kind]);await page.getByLabel('空间要素名称',{exact:true}).fill(f.name);
    for(const [label,n] of [['要素中心X',f.x],['要素中心Z',f.z],['要素宽X',f.w],['要素深Z',f.d]] as const)await page.getByLabel(label,{exact:true}).fill(String(n));
    await pickOption(page,'空间要素来源','工程合成 · 非实测');
    if(f.kind==='CHANNEL'){await page.getByLabel('通道最小净宽',{exact:true}).fill('1.8');await page.getByLabel('通道阈值来源',{exact:true}).fill('性能合成输入，非安全标准');}
    await page.getByRole('button',{name:'预览新增要素',exact:true}).click();await page.getByRole('button',{name:'确认空间要素操作',exact:true}).click();
  }
  await expect(page.locator('[data-feature-id]')).toHaveCount(24);await page.getByRole('button',{name:'适应全场',exact:true}).click();
}
