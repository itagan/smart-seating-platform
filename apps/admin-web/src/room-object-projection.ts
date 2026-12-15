import * as T from 'three';
import {venueModelParts,VENUE_MODEL_VERSION} from './venue-model';
import {visibleLabelKeys,type ThreeDisplay} from './venue-display';
import {atlasCell,billboardRaycast} from './room-three-batches';
import type {RenderEntity as RoomEntity,RenderObject as RoomObject} from './venue-render-geometry';
const seatCode=(s:RoomEntity['seats'][number],index:number)=>s.code??String(index+1).padStart(2,'0');
type ProjectedLabelMode = ThreeDisplay['labels'] | 'hidden';
export type ProjectionStatus={selected?:string;selectedIds?:readonly string[];selectedSeat?:string;occupied?:readonly string[];disabled?:readonly string[];reserved?:readonly string[];previewIds?:readonly string[];removedIds?:readonly string[];mutedIds?:readonly string[];hover?:string};
type Slot={key:string;index:number;local:T.Matrix4;seatId?:string};
type Handle={object:RoomObject;group:T.Group;shape:string;codes:string;chunk:string;slots:Slot[]};
type Binding={entityId:string;seatId?:string;local:T.Matrix4;tone?:number;color?:string};
type Batch={mesh:T.InstancedMesh;bindings:Binding[];label:boolean;signature?:string};
type LabelCell={page:number;rect:number[];material:T.ShaderMaterial};
const pose=(e:RoomEntity)=>[e.x,e.z,e.rotationY].join(':');
const shape=(e:RoomEntity)=>JSON.stringify([e.kind,e.width,e.depth,e.height,e.seats.map(s=>[s.seatId,s.x,s.z])]);
const codes=(e:RoomEntity)=>e.seats.map(seatCode).join('\u0000');
const matrix=(x:number,y:number,z:number,sx=1,sy=1,sz=1,rotationY=0)=>new T.Matrix4().compose(new T.Vector3(x,y,z),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),rotationY),new T.Vector3(sx,sy,sz));

/** A view-owned atlas; cells are stable until the whole label layer releases its references. */
class LabelPool {
  cells=new Map<string,LabelCell>();pages:Array<{canvas:HTMLCanvasElement;ctx:CanvasRenderingContext2D;texture:T.CanvasTexture;material:T.ShaderMaterial}>=[];
  private adaptive=false;private viewportHeight=1;private metrics=new Map<string,number>();
  private measureContext:CanvasRenderingContext2D|undefined;
  constructor(private maxTextureSize:number,private fontPx=11,private measureLimit=1024){}
  measure(code:string){let width=this.metrics.get(code);if(width!==undefined)return width;if(!this.measureContext){const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;this.measureContext=canvas.getContext('2d')||undefined;if(this.measureContext)this.measureContext.font='bold 32px sans-serif';}width=Math.min(500,this.measureContext?.measureText?.(code).width??code.length*18)*this.fontPx/32;if(this.metrics.size>=this.measureLimit)this.metrics.clear();this.metrics.set(code,width);return width;}
  layout(adaptive:boolean,height:number){this.adaptive=adaptive;this.viewportHeight=height;for(const p of this.pages){p.material.uniforms.screenLabels.value=adaptive?1:0;p.material.uniforms.viewportHeight.value=height;}}

  get(code:string){
    const cached=this.cells.get(code);if(cached)return cached;
    const {page,column,row,width,height,rect}=atlasCell(this.cells.size,this.maxTextureSize);
    if(!this.pages[page]){
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d');if(!ctx)throw Error('席号图集创建失败，请返回2D');
      ctx.font='bold 32px sans-serif';ctx.textAlign='center';ctx.fillStyle='#17233d';ctx.strokeStyle='rgba(255,255,255,0.96)';ctx.lineWidth=8;ctx.lineJoin='round';
      const texture=new T.CanvasTexture(canvas);texture.generateMipmaps=false;texture.minFilter=T.LinearFilter;
      const material=new T.ShaderMaterial({uniforms:{atlas:{value:texture},screenLabels:{value:this.adaptive?1:0},viewportHeight:{value:this.viewportHeight},labelPixels:{value:this.fontPx*2}},transparent:true,depthTest:false,depthWrite:false,
        vertexShader:`uniform float screenLabels;uniform float viewportHeight;uniform float labelPixels;attribute vec4 atlasRect;varying vec2 labelUv;void main(){vec4 center=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);float h=screenLabels>.5?labelPixels*2.*abs(center.z)/(projectionMatrix[1][1]*viewportHeight):.2;center.xy+=position.xy*vec2(h*8.,h);gl_Position=projectionMatrix*center;labelUv=atlasRect.xy+uv*atlasRect.zw;}`,
        fragmentShader:`uniform sampler2D atlas;varying vec2 labelUv;void main(){gl_FragColor=texture2D(atlas,labelUv);\n#include <colorspace_fragment>\n}`});
      this.pages.push({canvas,ctx,texture,material});
    }
    const p=this.pages[page];
    p.ctx.strokeText?.(code,column*512+256,row*64+44,500);p.ctx.fillText(code,column*512+256,row*64+44,500);p.texture.needsUpdate=true;
    const cell={page,rect,material:p.material};this.cells.set(code,cell);return cell;
  }
  dispose(){for(const p of this.pages){p.texture.dispose();p.material.dispose();}this.pages=[];this.cells.clear();this.metrics.clear();this.measureContext=undefined;}
  get bytes(){return this.pages.reduce((n,p)=>n+p.canvas.width*p.canvas.height*4,0);}
}

/** Derived, disposable GPU projection. No command, revision, allocation or undo ownership. */
export class RoomObjectProjection {
  readonly root=new T.Group();readonly groups=new Map<string,T.Group>();
  readonly handles=new Map<string,Handle>();readonly batches=new Map<string,Batch>();
  readonly box=new T.BoxGeometry(1,1,1);readonly cylinder=new T.CylinderGeometry(1,1,1,32);
  readonly material=new T.MeshStandardMaterial({color:'#ffffff',roughness:0.52,metalness:0.08});
  readonly flatMaterial=new T.MeshBasicMaterial({color:'#ffffff'});
  readonly atlas:LabelPool;
  topologyBuilds=0;matrixUpdates=0;colorUpdates=0;labelBuilds=0;labelCount=0;
  private previews=new Set<string>();
  private removedSet=new Set<string>();
  private mutedSet=new Set<string>();
  private chunkHandles=new Map<string,Set<Handle>>();
  private scratchMatrix=new T.Matrix4();
  private scratchColor=new T.Color();
  private lerpColor=new T.Color();
  private selected=new Set<string>();private selectionKey="";private selectionVersion=0;
  private hoveredId="";
  private status:ProjectionStatus={};private standard=true;private labelMode:ProjectedLabelMode='full';
  private labelVersion=0;private cameraKey='';private labelsKey='';private disposed=false;
  constructor(maxTextureSize:number,private cellSize=32,private labelLimit=512,private cachedCodes=1024,private minLabelPixels=64,private fontPx=11){this.atlas=new LabelPool(maxTextureSize,fontPx,cachedCodes);}
  private addHandleToChunk(chunk:string,handle:Handle){let set=this.chunkHandles.get(chunk);if(!set){set=new Set();this.chunkHandles.set(chunk,set);}set.add(handle);}
  private removeHandleFromChunk(chunk:string,handle:Handle){const set=this.chunkHandles.get(chunk);if(!set)return;set.delete(handle);if(!set.size)this.chunkHandles.delete(chunk);}
  sync(objects:readonly RoomObject[],status:ProjectionStatus,standard=true,labelMode:ProjectedLabelMode='full'){
    const dirty=new Set<string>(),moved:string[]=[];const wanted=new Set(objects.map(o=>o.entityId));
    for(const [id,h] of this.handles)if(!wanted.has(id)){dirty.add(h.chunk);this.removeHandleFromChunk(h.chunk,h);this.handles.delete(id);this.groups.delete(id);this.labelVersion++;}
    for(const o of objects){
      const e=o.entity;if(!e)continue;
      const previous=this.handles.get(o.entityId),signature=shape(e),text=codes(e),chunk=`${Math.floor(e.x/this.cellSize)},${Math.floor(e.z/this.cellSize)}`;
      if(!previous){const group=new T.Group();this.groups.set(o.entityId,group);const handle:Handle={object:o,group,shape:signature,codes:text,chunk,slots:[]};this.handles.set(o.entityId,handle);this.addHandleToChunk(chunk,handle);dirty.add(chunk);this.labelVersion++;}
      else{
        if(previous.shape!==signature||previous.chunk!==chunk){dirty.add(previous.chunk);dirty.add(chunk);this.labelVersion++;}
        if(previous.chunk!==chunk){this.removeHandleFromChunk(previous.chunk,previous);this.addHandleToChunk(chunk,previous);}
        if(previous.codes!==text)this.labelVersion++;
        if(pose(previous.object.entity!)!==pose(e)){moved.push(o.entityId);this.labelVersion++;}
        Object.assign(previous,{object:o,shape:signature,codes:text,chunk});
      }
      const h=this.handles.get(o.entityId)!;h.group.position.set(e.x,0,e.z);h.group.rotation.y=e.rotationY;h.group.updateMatrixWorld(true);
    }
    if(this.standard!==standard)for(const h of this.handles.values())dirty.add(h.chunk);
    if(this.standard!==standard||this.labelMode!==labelMode)this.labelVersion++;
    this.standard=standard;this.labelMode=labelMode;
    this.status=status;
    this.previews=new Set(status.previewIds);
    this.removedSet=new Set(status.removedIds);
    this.mutedSet=new Set(status.mutedIds);
    this.occupied=new Set(status.occupied);
    this.disabled=new Set(status.disabled);
    this.reserved=new Set(status.reserved);
    const selection=new Set([...(status.selectedIds||[]),...(status.selected?[status.selected]:[])]),key=[...selection].sort().join("|");
    if(key!==this.selectionKey){this.selectionKey=key;this.selectionVersion++;}this.selected=selection;
    const rebuilt=new Set<string>();
    for(const chunk of dirty){this.rebuildBodies(chunk,'box');this.rebuildBodies(chunk,'cylinder');rebuilt.add(`${chunk}/box`);rebuilt.add(`${chunk}/cylinder`);}
    const changed=new Set<string>();for(const id of moved)this.updatePose(id,changed);
    this.finishMatrices(changed);this.updateColors(rebuilt);
  }
  private drop(key:string){
    const batch=this.batches.get(key);if(!batch)return;
    const chunk=key.slice(0,key.indexOf('/'));
    const targets=this.chunkHandles.get(chunk);
    if(targets){for(const h of targets)h.slots=h.slots.filter(s=>s.key!==key);}
    else{for(const h of this.handles.values())h.slots=h.slots.filter(s=>s.key!==key);}
    this.root.remove(batch.mesh);batch.mesh.dispose();if(batch.label)batch.mesh.geometry.dispose();this.batches.delete(key);
  }
  private rebuildBodies(chunk:string,kind:'box'|'cylinder'){
    const key=`${chunk}/${kind}`;this.drop(key);
    const chunkSet=this.chunkHandles.get(chunk);
    if(!chunkSet?.size)return;
    const bindings:Binding[]=[];
    for(const h of chunkSet){
      const e=h.object.entity!;
      for(const p of venueModelParts(e,this.standard))if(p.kind===kind)bindings.push({entityId:h.object.entityId,seatId:p.seatId,tone:p.tone,color:p.color,local:matrix(p.x,p.y,p.z,p.width/(kind==='cylinder'?2:1),p.height,p.depth/(kind==='cylinder'?2:1),p.rotationY)});
    }
    if(!bindings.length)return;
    const mesh=new T.InstancedMesh(kind==='box'?this.box:this.cylinder,this.standard?this.material:this.flatMaterial,bindings.length);
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.userData.identities=bindings.map(({entityId,seatId})=>({entityId,seatId}));
    const m=this.scratchMatrix;
    for(let index=0;index<bindings.length;index++){const b=bindings[index];const h=this.handles.get(b.entityId)!;h.slots.push({key,index,local:b.local,seatId:b.seatId});mesh.setMatrixAt(index,m.multiplyMatrices(h.group.matrix,b.local));mesh.setColorAt(index,this.bindingColor(b,this.scratchColor));}
    mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor!.needsUpdate=true;mesh.computeBoundingSphere();
    this.batches.set(key,{mesh,bindings,label:false});this.root.add(mesh);this.topologyBuilds++;
  }
  private color(b:Pick<Binding,'entityId'|'seatId'>){
    const s=this.status;
    // 原位置和待删除对象仍可辨认；临时色调只在投影中存在，不修改确认几何。
    if(this.removedSet.has(b.entityId))return '#be6672';
    if(this.mutedSet.has(b.entityId))return '#d6dde6';
    if(!b.seatId){const e=this.handles.get(b.entityId)?.object.entity;return this.previews.has(b.entityId)?'#4ca5b8':this.selected.has(b.entityId)?'#8fbdf5':this.hoveredId===b.entityId?'#b9d4f2':e?.kind==='舞台'?'#64748b':e?.kind==='大屏'?'#1e293b':'#e9eff7';}
    return s.selectedSeat===b.seatId?'#1769ed':this.disabled.has(b.seatId)?'#6b7280':this.occupied.has(b.seatId)?'#d6a23f':this.reserved.has(b.seatId)?'#a3b7d6':this.previews.has(b.entityId)?'#4ca5b8':this.selected.has(b.entityId)?'#3579cf':this.hoveredId===b.entityId?'#b3cdf0':'#58759b';
  }
  private bindingColor(b:Binding,out=new T.Color()){
    const override=this.removedSet.has(b.entityId)||this.mutedSet.has(b.entityId);
    const highlighted=this.selected.has(b.entityId)||this.previews.has(b.entityId)||this.hoveredId===b.entityId;
    if(b.color&&!override){
      out.set(b.color);
      if(highlighted)out.lerp(this.lerpColor.set(this.color(b)),.45);
      return out.multiplyScalar(b.tone??1);
    }
    return out.set(this.color(b)).multiplyScalar(b.tone??1);
  }
  private occupied=new Set<string>();private disabled=new Set<string>();private reserved=new Set<string>();
  private updateColors(skip?:Set<string>){
    this.occupied=new Set(this.status.occupied);this.disabled=new Set(this.status.disabled);this.reserved=new Set(this.status.reserved);
    const before=new T.Color(),after=new T.Color();
    for(const [key,batch] of this.batches){
      if(batch.label||skip?.has(key))continue;let changed=false;
      batch.bindings.forEach((b,i)=>{batch.mesh.getColorAt(i,before);this.bindingColor(b,after);if(Math.abs(before.r-after.r)+Math.abs(before.g-after.g)+Math.abs(before.b-after.b)>1e-6){batch.mesh.setColorAt(i,after);batch.mesh.instanceColor!.addUpdateRange(i*3,3);changed=true;this.colorUpdates++;}});
      if(changed)batch.mesh.instanceColor!.needsUpdate=true;
    }
  }
  private updatePose(id:string,dirty:Set<string>){
    const h=this.handles.get(id);if(!h)return;h.group.updateMatrixWorld(true);const m=new T.Matrix4();
    for(const s of h.slots){const batch=this.batches.get(s.key);if(!batch)continue;batch.mesh.setMatrixAt(s.index,m.multiplyMatrices(h.group.matrix,s.local));batch.mesh.instanceMatrix.addUpdateRange(s.index*16,16);dirty.add(s.key);this.matrixUpdates++;}
  }
  private finishMatrices(dirty:Set<string>){for(const key of dirty){const mesh=this.batches.get(key)?.mesh;if(mesh){mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();}}}
  previewPose(id:string,x:number,z:number,rotationY:number){const h=this.handles.get(id);if(!h)return;h.group.position.set(x,0,z);h.group.rotation.y=rotationY;const changed=new Set<string>();this.updatePose(id,changed);this.finishMatrices(changed);}
  /** 悬停高亮：只做色调刷新（hover 变化频率高，不走整体 sync）。 */
  setHover(id:string|undefined){const next=id||"";if(next===this.hoveredId)return;this.hoveredId=next;this.updateColors();}
  /**
   * 自适应标签可增加屏幕留白。留白只参与取舍，
   * 图集尺寸、拾取边界和业务席号继续沿用原投影。
   */
  prepareLabels(camera:T.PerspectiveCamera,pixelHeight:number,labelClearance=0){
    // 全席号（full）模式的标签集合与世界系批矩阵均与相机关阵无关（朝向由着色器承担）：
    // 键不含相机状态，相机移动不再重跑 4800 条目构建与全量签名比对（GMAX 尖峰根因）。
    // 自适应（adaptive）模式的可见集依赖视锥与屏幕空间，保持按相机状态重算。
    const adaptive=this.labelMode==='adaptive';
    const cameraKey=`${this.labelVersion}/${this.standard}/${this.labelMode}/`+(adaptive
      ?`${this.selectionVersion}|${camera.matrixWorld.elements.join(',')}|${camera.projectionMatrix.elements.join(',')}|${pixelHeight}|${labelClearance}`
      :`${pixelHeight}`);
    if(cameraKey===this.cameraKey)return;this.cameraKey=cameraKey;
    this.atlas.layout(adaptive,pixelHeight);
    for(const b of this.batches.values())if(b.label){b.mesh.userData.screenLabelHeight=adaptive?this.fontPx:0;b.mesh.userData.viewportHeight=pixelHeight;b.mesh.userData.labelTextWidths=adaptive?(b.mesh.userData.labelCodes||[]).map((code:string)=>this.atlas.measure(code)):[];}
    type Entry={entityId:string;seatId:string;code:string;local:T.Matrix4;chunk:string};let entries:Entry[]=[];
    if(this.standard && this.labelMode!=='hidden'){
      const frustum=adaptive?new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)):null;
      const candidates=[...this.handles.entries()].sort(([a,ha],[b,hb])=>Number(b===this.status.selected)-Number(a===this.status.selected)||Number(this.selected.has(b))-Number(this.selected.has(a))||ha.object.entity!.z-hb.object.entity!.z||ha.object.entity!.x-hb.object.entity!.x||ha.object.entity!.kind.localeCompare(hb.object.entity!.kind)||a.localeCompare(b));
      for(const [id,h] of candidates){
        const e=h.object.entity!;
        if(this.labelMode==='adaptive'){
          const bounds=new T.Box3(new T.Vector3(h.object.minX,0,h.object.minZ),new T.Vector3(h.object.maxX,Math.max(e.height,1.2),h.object.maxZ));
          if(frustum&&!frustum.intersectsBox(bounds))continue;
          const distance=Math.max(.01,camera.position.distanceTo(new T.Vector3(e.x,1,e.z))),size=e.width*pixelHeight/(2*distance*Math.tan(T.MathUtils.degToRad(camera.fov/2)));
          if(!this.selected.has(id)&&size<this.minLabelPixels)continue;
        }
        e.seats.forEach((s,i)=>{entries.push({entityId:id,seatId:s.seatId,code:seatCode(s,i),local:matrix(s.x,1.18,s.z),chunk:h.chunk});});
      }
    }
    if(adaptive){
      const width=pixelHeight*camera.aspect;
      const boxes=entries.flatMap(e=>{
        const h=this.handles.get(e.entityId)!;
        const point=new T.Vector3(e.local.elements[12],1.18,e.local.elements[14]).applyMatrix4(h.group.matrix).project(camera);
        if(point.z< -1||point.z>1)return [];
        const w=this.atlas.measure(e.code)+2*labelClearance;
        const height=this.fontPx+2*labelClearance;
        return [{key:e.entityId+':'+e.seatId,x:(point.x+1)*width/2-w/2,y:(1-point.y)*pixelHeight/2-height/2,
          width:w,height,priority:e.entityId===this.status.selected?0:this.selected.has(e.entityId)?1:2}];
      });
      const visible=visibleLabelKeys(boxes,{x:0,y:0,width,height:pixelHeight},this.labelLimit);entries=entries.filter(e=>visible.has(e.entityId+':'+e.seatId));
    }
    const labelKey=entries.map(e=>e.entityId+':'+e.seatId+':'+e.code+':'+e.chunk+':'+e.local.elements[12]+','+e.local.elements[14]).join('|');
    // 标准档隐藏标签会保留图集以便恢复；进入低配时，即便可见集合仍为空也须释放缓存。
    const releaseCachedAtlas = !this.standard && this.atlas.pages.length > 0;
    if (labelKey === this.labelsKey && !releaseCachedAtlas) return;
    this.labelsKey = labelKey;
    const currentCodes=new Set(entries.map(e=>e.code));
    const resetAtlas=!this.standard||new Set([...this.atlas.cells.keys(),...currentCodes]).size>Math.max(this.cachedCodes,currentCodes.size);
    if(resetAtlas){for(const [key,b] of this.batches)if(b.label)this.drop(key);this.atlas.dispose();}
    const grouped=new Map<string,Array<Entry&{cell:LabelCell}>>();
    for(const e of entries){const cell=this.atlas.get(e.code),key=`${e.chunk}/labels/${cell.page}`;if(!grouped.has(key))grouped.set(key,[]);grouped.get(key)!.push({...e,cell});}
    for(const [key,b] of this.batches)if(b.label&&!grouped.has(key))this.drop(key);
    for(const [key,labels] of grouped){
      const signature=labels.map(e=>e.entityId+e.seatId+e.code+e.local.elements.join(',')).join('|');
      if(this.batches.get(key)?.signature===signature)continue;this.drop(key);
      const geometry=new T.PlaneGeometry(1,1),uvs=new Float32Array(labels.length*4),mesh=new T.InstancedMesh(geometry,labels[0].cell.material,labels.length);
      labels.forEach((e,i)=>{const h=this.handles.get(e.entityId)!;mesh.setMatrixAt(i,new T.Matrix4().multiplyMatrices(h.group.matrix,e.local));uvs.set(e.cell.rect,i*4);h.slots.push({key,index:i,local:e.local,seatId:e.seatId});});
      geometry.setAttribute('atlasRect',new T.InstancedBufferAttribute(uvs,4));mesh.instanceMatrix.needsUpdate=true;mesh.frustumCulled=false;
      mesh.userData.screenLabelHeight=adaptive?this.fontPx:0;mesh.userData.viewportHeight=pixelHeight;mesh.userData.labelCodes=labels.map(e=>e.code);mesh.userData.labelTextWidths=adaptive?labels.map(e=>this.atlas.measure(e.code)):[];
      mesh.userData.identities=labels.map(({entityId,seatId})=>({entityId,seatId}));mesh.raycast=(ray,hits)=>billboardRaycast(mesh,ray,hits);
      this.batches.set(key,{mesh,bindings:labels,label:true,signature});this.root.add(mesh);
    }
    this.labelCount=entries.length;this.labelBuilds++;
  }
  stats(){return {renderModel:VENUE_MODEL_VERSION,materialProfile:this.standard?'standard':'flat',labelLayout:this.labelMode==='adaptive'?'screen-auto-v2':'world-full-v1',bodyInstances:[...this.batches.values()].filter(b=>!b.label).reduce((n,b)=>n+b.bindings.length,0),previewCount:this.previews.size,selectedCount:this.selected.size,topologyBuilds:this.topologyBuilds,matrixUpdates:this.matrixUpdates,colorUpdates:this.colorUpdates,labelBuilds:this.labelBuilds,labelCount:this.labelCount,labelMode:this.labelMode,atlasBytes:this.atlas.bytes,atlasCodes:this.atlas.cells.size};}
  dispose(){if(this.disposed)return;this.disposed=true;for(const key of [...this.batches.keys()])this.drop(key);this.box.dispose();this.cylinder.dispose();this.material.dispose();this.flatMaterial.dispose();this.atlas.dispose();this.handles.clear();this.groups.clear();this.root.removeFromParent();}
}
