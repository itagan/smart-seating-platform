/** Session view preferences and derived screen-space labels; never scene state. */
import {canvasDisplayBudget} from '../../../docs/planning/venue-gates.json';
export type LabelMode='auto'|'full'|'hidden';
export type CanvasDisplay={names:LabelMode;seats:LabelMode;grid:boolean;scale:boolean};
export const DEFAULT_CANVAS_DISPLAY:CanvasDisplay={names:'auto',seats:'auto',grid:true,scale:false};
export const DISPLAY_POLICY=canvasDisplayBudget;
export type LabelBox={key:string;x:number;y:number;width:number;height:number;priority:number;full?:boolean};
export function visibleLabelKeys(boxes:LabelBox[],viewport:{x:number;y:number;width:number;height:number},limit=DISPLAY_POLICY.automaticLabelLimit,fullOccupiesSpace=false){
 const result=new Set<string>(),cells=new Map<string,LabelBox[]>();let count=0;
 const keys=(b:LabelBox)=>{const keys:string[]=[];for(let x=Math.floor(b.x/64);x<=Math.floor((b.x+b.width)/64);x++)for(let y=Math.floor(b.y/64);y<=Math.floor((b.y+b.height)/64);y++)keys.push(`${x},${y}`);return keys;};
 // 正式视图可先登记强制显示的文字，让自动标签避开它们；全显标签之间仍保留压力对照行为。
 for(const b of [...boxes].sort((a,b)=>(fullOccupiesSpace ? Number(!!b.full)-Number(!!a.full) : 0)||a.priority-b.priority||a.key.localeCompare(b.key))){
  if(b.x<viewport.x||b.y<viewport.y||b.x+b.width>viewport.x+viewport.width||b.y+b.height>viewport.y+viewport.height)continue;
  if(b.full&&!fullOccupiesSpace){result.add(b.key);continue;}
  if(!b.full&&count>=limit)continue;
  const padded={...b,x:b.x-2,y:b.y-2,width:b.width+4,height:b.height+4},tiles=keys(padded);
  if(!b.full&&tiles.some(k=>(cells.get(k)||[]).some(o=>padded.x<o.x+o.width&&padded.x+padded.width>o.x&&padded.y<o.y+o.height&&padded.y+padded.height>o.y)))continue;
  result.add(b.key);if(!b.full)count++;for(const k of tiles){const group=cells.get(k)||[];group.push(padded);cells.set(k,group);}
 }
 return result;
}
/** 视口剔除：仅保留与当前视口（含余量比例，默认 25%）相交的对象；纯渲染层过滤，不改命中与统计。 */
export function viewportCull<T extends {minX:number;maxX:number;minZ:number;maxZ:number}>(
 objects:readonly T[],view:{x:number;z:number;width:number;depth:number},marginFraction=.25):readonly T[]{
 if(![view.x,view.z,view.width,view.depth].every(Number.isFinite)||view.width<=0||view.depth<=0)return objects;
 const mx=view.width*marginFraction,mz=view.depth*marginFraction;
 const minX=view.x-mx,maxX=view.x+view.width+mx,minZ=view.z-mz,maxZ=view.z+view.depth+mz;
 return objects.filter(o=>o.maxX>=minX&&o.minX<=maxX&&o.maxZ>=minZ&&o.minZ<=maxZ);
}
export function gridStep(worldPerPixel:number){const value=worldPerPixel*24,power=10**Math.floor(Math.log10(Math.max(.001,value)));return ([1,2,5,10].find(n=>n*power>=value)||10)*power;}
export function compactObjectName(name:string){return name.replace(/^(圆桌|长桌|U 型|课桌式|剧院式|舞台|大屏|讲台) [a-f0-9]{6}(?=\s|$)/,'$1');}
export function shortLabel(name:string){return [...name].length>18?[...name].slice(0,17).join('')+'…':name;}

export type ThreeDisplay={quality:'standard'|'low';labels:'adaptive'|'full';hideNearWall:boolean;hideSeatLabels?:boolean};
export const DEFAULT_THREE_DISPLAY:ThreeDisplay={quality:'standard',labels:'adaptive',hideNearWall:false};
/** 2D↔3D 切换间保留的相机快照：仅观察状态，不是场景事实。 */
export type SavedThreeCamera={
  mode:"room"|"stage"|"selected"|"eye"|"free";
  position:[number,number,number];
  target:[number,number,number];
  near:number;
  far:number;
};
