import {expect,type Page} from '@playwright/test';
import {createRoom,addObject,array,objects} from './helpers';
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
  for(const f of [{kind:'ZONE',name:'合成全场区域',x:w/2,z:d/2,w:w-4,d:d-4},
    {kind:'CHANNEL',name:'合成主通道',x:w/2,z:d/2,w:w-4,d:2},
    {kind:'COLUMN',name:'合成柱体',x:w/2,z:d*.2,w:1,d:1},
    {kind:'ENTRANCE',name:'合成北侧入口',x:w/2,z:.25,w:2,d:.5}]) {
    await page.getByLabel('空间要素类型',{exact:true}).selectOption(f.kind);
    await page.getByLabel('空间要素名称',{exact:true}).fill(f.name);
    for(const [label,n] of [['要素中心X',f.x],['要素中心Z',f.z],['要素宽X',f.w],['要素深Z',f.d]] as const)
      await page.getByLabel(label,{exact:true}).fill(String(n));
    await page.getByLabel('空间要素来源',{exact:true}).selectOption('SYNTHETIC');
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
    objects:Array.from(svg.querySelectorAll('[data-entity-id]')).map(el=>({
      id:el.getAttribute('data-entity-id'),kind:el.querySelector('.venue-object-label')?.textContent?.trim(),
      transform:el.getAttribute('transform'),seats:el.querySelectorAll('circle').length})),
    features:Array.from(svg.querySelectorAll('[data-feature-id]')).map(el=>({
      kind:el.getAttribute('data-feature-kind'),name:el.querySelector('text')?.textContent?.trim(),
      rect:['x','y','width','height'].map(k=>el.querySelector('rect')?.getAttribute(k))})),
  }));
}
