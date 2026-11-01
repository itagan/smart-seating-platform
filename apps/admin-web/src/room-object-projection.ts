import * as T from 'three';
import {bodyParts} from './room-objects';
import {seatCode} from './table-configuration';
import {atlasCell,billboardRaycast} from './room-three-batches';
import type {RoomEntity,RoomObject} from './room-core';
export type ProjectionStatus={selected?:string;selectedIds?:readonly string[];selectedSeat?:string;occupied?:readonly string[];disabled?:readonly string[];reserved?:readonly string[]};
type Slot={key:string;index:number;local:T.Matrix4;seatId?:string};
type Handle={object:RoomObject;group:T.Group;shape:string;codes:string;chunk:string;slots:Slot[]};
type Binding={entityId:string;seatId?:string;local:T.Matrix4};
type Batch={mesh:T.InstancedMesh;bindings:Binding[];label:boolean;signature?:string};
type LabelCell={page:number;rect:number[];material:T.ShaderMaterial};
const pose=(e:RoomEntity)=>[e.x,e.z,e.rotationY].join(':');
const shape=(e:RoomEntity)=>JSON.stringify([e.kind,e.width,e.depth,e.height,e.seats.map(s=>[s.seatId,s.x,s.z])]);
const codes=(e:RoomEntity)=>e.seats.map(seatCode).join('\u0000');
const matrix=(x:number,y:number,z:number,sx=1,sy=1,sz=1)=>new T.Matrix4().compose(new T.Vector3(x,y,z),new T.Quaternion(),new T.Vector3(sx,sy,sz));

/** A view-owned atlas; cells are stable until the whole label layer releases its references. */
class LabelPool {
  cells=new Map<string,LabelCell>();pages:Array<{canvas:HTMLCanvasElement;ctx:CanvasRenderingContext2D;texture:T.CanvasTexture;material:T.ShaderMaterial}>=[];
  constructor(private maxTextureSize:number){}
  get(code:string){
    const cached=this.cells.get(code);if(cached)return cached;
    const {page,column,row,width,height,rect}=atlasCell(this.cells.size,this.maxTextureSize);
    if(!this.pages[page]){
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d');if(!ctx)throw Error('席号图集创建失败，请返回2D');
      ctx.font='bold 32px sans-serif';ctx.textAlign='center';ctx.fillStyle='#17233d';
      const texture=new T.CanvasTexture(canvas);texture.generateMipmaps=false;texture.minFilter=T.LinearFilter;
      const material=new T.ShaderMaterial({uniforms:{atlas:{value:texture}},transparent:true,depthTest:false,depthWrite:false,
        vertexShader:`attribute vec4 atlasRect;varying vec2 labelUv;void main(){vec4 center=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);center.xy+=position.xy*vec2(1.6,.2);gl_Position=projectionMatrix*center;labelUv=atlasRect.xy+uv*atlasRect.zw;}`,
        fragmentShader:`uniform sampler2D atlas;varying vec2 labelUv;void main(){gl_FragColor=texture2D(atlas,labelUv);\n#include <colorspace_fragment>\n}`});
      this.pages.push({canvas,ctx,texture,material});
    }
    const p=this.pages[page];
    p.ctx.fillText(code,column*512+256,row*64+44,500);p.texture.needsUpdate=true;
    const cell={page,rect,material:p.material};this.cells.set(code,cell);return cell;
  }
  dispose(){for(const p of this.pages){p.texture.dispose();p.material.dispose();}this.pages=[];this.cells.clear();}
  get bytes(){return this.pages.reduce((n,p)=>n+p.canvas.width*p.canvas.height*4,0);}
}

/** Derived, disposable GPU projection. No command, revision, allocation or undo ownership. */
export class RoomObjectProjection {
  readonly root=new T.Group();readonly groups=new Map<string,T.Group>();
  readonly handles=new Map<string,Handle>();readonly batches=new Map<string,Batch>();
  readonly box=new T.BoxGeometry(1,1,1);readonly cylinder=new T.CylinderGeometry(1,1,1,32);
  readonly material=new T.MeshBasicMaterial({color:'#ffffff'});
  readonly atlas:LabelPool;
  topologyBuilds=0;matrixUpdates=0;colorUpdates=0;labelBuilds=0;labelCount=0;
  private selected=new Set<string>();private selectionKey="";private selectionVersion=0;
  private status:ProjectionStatus={};private standard=true;private labelMode:'full'|'adaptive'='full';
  private labelVersion=0;private cameraKey='';private labelsKey='';private disposed=false;
  constructor(maxTextureSize:number,private cellSize=32,private labelLimit=512,private cachedCodes=1024,private minLabelPixels=64){this.atlas=new LabelPool(maxTextureSize);}
  sync(objects:readonly RoomObject[],status:ProjectionStatus,standard=true,labelMode:'full'|'adaptive'='full'){
    const dirty=new Set<string>(),moved:string[]=[];const wanted=new Set(objects.map(o=>o.entityId));
    for(const [id,h] of this.handles)if(!wanted.has(id)){dirty.add(h.chunk);this.handles.delete(id);this.groups.delete(id);this.labelVersion++;}
    for(const o of objects){
      const e=o.entity;if(!e)continue;
      const previous=this.handles.get(o.entityId),signature=shape(e),text=codes(e),chunk=`${Math.floor(e.x/this.cellSize)},${Math.floor(e.z/this.cellSize)}`;
      if(!previous){const group=new T.Group();this.groups.set(o.entityId,group);this.handles.set(o.entityId,{object:o,group,shape:signature,codes:text,chunk,slots:[]});dirty.add(chunk);this.labelVersion++;}
      else{
        if(previous.shape!==signature||previous.chunk!==chunk){dirty.add(previous.chunk);dirty.add(chunk);this.labelVersion++;}
        if(previous.codes!==text)this.labelVersion++;
        if(pose(previous.object.entity!)!==pose(e)){moved.push(o.entityId);this.labelVersion++;}
        Object.assign(previous,{object:o,shape:signature,codes:text,chunk});
      }
      const h=this.handles.get(o.entityId)!;h.group.position.set(e.x,0,e.z);h.group.rotation.y=e.rotationY;h.group.updateMatrixWorld(true);
    }
    if(this.standard!==standard||this.labelMode!==labelMode)this.labelVersion++;
    this.standard=standard;this.labelMode=labelMode;
    this.status=status;
    const selection=new Set([...(status.selectedIds||[]),...(status.selected?[status.selected]:[])]),key=[...selection].sort().join("|");
    if(key!==this.selectionKey){this.selectionKey=key;this.selectionVersion++;}this.selected=selection;
    for(const chunk of dirty){this.rebuildBodies(chunk,'box');this.rebuildBodies(chunk,'cylinder');}
    const changed=new Set<string>();for(const id of moved)this.updatePose(id,changed);
    this.finishMatrices(changed);this.updateColors();
  }
  private drop(key:string){
    const batch=this.batches.get(key);if(!batch)return;
    for(const h of this.handles.values())h.slots=h.slots.filter(s=>s.key!==key);
    this.root.remove(batch.mesh);batch.mesh.dispose();if(batch.label)batch.mesh.geometry.dispose();this.batches.delete(key);
  }
  private rebuildBodies(chunk:string,kind:'box'|'cylinder'){
    const key=`${chunk}/${kind}`;this.drop(key);
    const bindings:Binding[]=[];
    for(const [entityId,h] of this.handles){
      if(h.chunk!==chunk)continue;const e=h.object.entity!;
      if(kind==='cylinder'&&e.kind==='圆桌')bindings.push({entityId,local:matrix(0,e.height/2,0,e.width/2,e.height,e.depth/2)});
      if(kind==='box'){
        for(const p of bodyParts(e))bindings.push({entityId,local:matrix(p.x,e.height/2,p.z,p.width,e.height,p.depth)});
        for(const s of e.seats)bindings.push({entityId,seatId:s.seatId,local:matrix(s.x,.425,s.z,.4,.85,.4)});
      }
    }
    if(!bindings.length)return;
    const mesh=new T.InstancedMesh(kind==='box'?this.box:this.cylinder,this.material,bindings.length);
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.userData.identities=bindings.map(({entityId,seatId})=>({entityId,seatId}));
    bindings.forEach((b,index)=>{const h=this.handles.get(b.entityId)!;h.slots.push({key,index,local:b.local,seatId:b.seatId});mesh.setMatrixAt(index,new T.Matrix4().multiplyMatrices(h.group.matrix,b.local));mesh.setColorAt(index,new T.Color(this.color(b)));});
    mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor!.needsUpdate=true;mesh.computeBoundingSphere();
    this.batches.set(key,{mesh,bindings,label:false});this.root.add(mesh);this.topologyBuilds++;
  }
  private color(b:Pick<Binding,'entityId'|'seatId'>){
    const s=this.status;
    if(!b.seatId){const e=this.handles.get(b.entityId)?.object.entity;return this.selected.has(b.entityId)?'#8fbdf5':e?.kind==='舞台'?'#a6b7ce':e?.kind==='大屏'?'#365271':'#c9d6e8';}
    return s.selectedSeat===b.seatId?'#1769ed':this.disabled.has(b.seatId)?'#6b7280':this.occupied.has(b.seatId)?'#d6a23f':this.reserved.has(b.seatId)?'#a3b7d6':this.selected.has(b.entityId)?'#3579cf':'#9fb2cd';
  }
  private occupied=new Set<string>();private disabled=new Set<string>();private reserved=new Set<string>();
  private updateColors(){
    this.occupied=new Set(this.status.occupied);this.disabled=new Set(this.status.disabled);this.reserved=new Set(this.status.reserved);
    const before=new T.Color(),after=new T.Color();
    for(const batch of this.batches.values()){
      if(batch.label)continue;let changed=false;
      batch.bindings.forEach((b,i)=>{batch.mesh.getColorAt(i,before);after.set(this.color(b));if(Math.abs(before.r-after.r)+Math.abs(before.g-after.g)+Math.abs(before.b-after.b)>1e-6){batch.mesh.setColorAt(i,after);batch.mesh.instanceColor!.addUpdateRange(i*3,3);changed=true;this.colorUpdates++;}});
      if(changed)batch.mesh.instanceColor!.needsUpdate=true;
    }
  }
  private updatePose(id:string,dirty:Set<string>){
    const h=this.handles.get(id);if(!h)return;h.group.updateMatrixWorld(true);const m=new T.Matrix4();
    for(const s of h.slots){const batch=this.batches.get(s.key);if(!batch)continue;batch.mesh.setMatrixAt(s.index,m.multiplyMatrices(h.group.matrix,s.local));batch.mesh.instanceMatrix.addUpdateRange(s.index*16,16);dirty.add(s.key);this.matrixUpdates++;}
  }
  private finishMatrices(dirty:Set<string>){for(const key of dirty){const mesh=this.batches.get(key)?.mesh;if(mesh){mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();}}}
  previewPose(id:string,x:number,z:number,rotationY:number){const h=this.handles.get(id);if(!h)return;h.group.position.set(x,0,z);h.group.rotation.y=rotationY;const changed=new Set<string>();this.updatePose(id,changed);this.finishMatrices(changed);}
  prepareLabels(camera:T.PerspectiveCamera,pixelHeight:number){
    const cameraKey=`${this.labelVersion}/${this.standard}/${this.labelMode}/${this.labelMode==='adaptive'?this.selectionVersion+'|'+camera.matrixWorld.elements.join(',')+'|'+camera.projectionMatrix.elements.join(',')+'|'+pixelHeight:''}`;
    if(cameraKey===this.cameraKey)return;this.cameraKey=cameraKey;
    type Entry={entityId:string;seatId:string;code:string;local:T.Matrix4;chunk:string};let entries:Entry[]=[];
    if(this.standard){
      const frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      const candidates=[...this.handles.entries()].sort(([a,ha],[b,hb])=>Number(b===this.status.selected)-Number(a===this.status.selected)||Number(this.selected.has(b))-Number(this.selected.has(a))||ha.object.entity!.z-hb.object.entity!.z||ha.object.entity!.x-hb.object.entity!.x||ha.object.entity!.kind.localeCompare(hb.object.entity!.kind)||a.localeCompare(b));
      for(const [id,h] of candidates){
        const e=h.object.entity!;
        if(this.labelMode==='adaptive'){
          const bounds=new T.Box3(new T.Vector3(h.object.minX,0,h.object.minZ),new T.Vector3(h.object.maxX,Math.max(e.height,1.2),h.object.maxZ));
          if(!frustum.intersectsBox(bounds))continue;
          const distance=Math.max(.01,camera.position.distanceTo(new T.Vector3(e.x,1,e.z))),size=e.width*pixelHeight/(2*distance*Math.tan(T.MathUtils.degToRad(camera.fov/2)));
          if(!this.selected.has(id)&&size<this.minLabelPixels)continue;
        }
        e.seats.forEach((s,i)=>{if(this.labelMode==='adaptive'&&entries.length>=this.labelLimit)return;entries.push({entityId:id,seatId:s.seatId,code:seatCode(s,i),local:matrix(s.x,1.05,s.z),chunk:h.chunk});});
      }
    }
    const labelKey=entries.map(e=>e.entityId+':'+e.seatId+':'+e.code+':'+e.chunk+':'+e.local.elements[12]+','+e.local.elements[14]).join('|');if(labelKey===this.labelsKey)return;this.labelsKey=labelKey;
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
      mesh.userData.identities=labels.map(({entityId,seatId})=>({entityId,seatId}));mesh.raycast=(ray,hits)=>billboardRaycast(mesh,ray,hits);
      this.batches.set(key,{mesh,bindings:labels,label:true,signature});this.root.add(mesh);
    }
    this.labelCount=entries.length;this.labelBuilds++;
  }
  stats(){return {selectedCount:this.selected.size,topologyBuilds:this.topologyBuilds,matrixUpdates:this.matrixUpdates,colorUpdates:this.colorUpdates,labelBuilds:this.labelBuilds,labelCount:this.labelCount,labelMode:this.labelMode,atlasBytes:this.atlas.bytes,atlasCodes:this.atlas.cells.size};}
  dispose(){if(this.disposed)return;this.disposed=true;for(const key of [...this.batches.keys()])this.drop(key);this.box.dispose();this.cylinder.dispose();this.material.dispose();this.atlas.dispose();this.handles.clear();this.groups.clear();this.root.removeFromParent();}
}
