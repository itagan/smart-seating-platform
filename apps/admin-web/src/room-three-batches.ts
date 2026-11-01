import * as T from 'three';
import {seatCode} from './table-configuration';
import type {RoomEntity,RoomObject} from './room-core';

/** A renderer-local, rebuilt lookup. Instance numbers never leave this adapter. */
export function roomHitIdentity(hit:T.Intersection<T.Object3D>) {
  const identities=hit.object.userData.identities as Array<{entityId:string;seatId?:string}>|undefined;
  if(identities){const i=hit.instanceId;if(i===undefined||!Number.isInteger(i)||i<0||i>=identities.length)return undefined;return identities[i];}
  const entityId=hit.object.userData.entityId;
  if(typeof entityId!=='string')return undefined;
  const ids=hit.object.userData.seatIds as readonly string[]|undefined;
  if(ids){
    const i=hit.instanceId;
    if(i===undefined||!Number.isInteger(i)||i<0||i>=ids.length)return undefined;
    return {entityId,seatId:ids[i]};
  }
  return {entityId,seatId:hit.object.userData.seatId as string|undefined};
}

type AtlasCell={page:number;rect:[number,number,number,number]};
export function atlasLayout(codes:readonly string[],maxTextureSize:number){
  const unique=[...new Set(codes)],width=Math.min(2048,maxTextureSize);
  if(width<512||maxTextureSize<64)throw Error('GPU不支持席号图集尺寸，请返回2D');
  const columns=Math.floor(width/512),pageCapacity=columns*Math.floor(maxTextureSize/64);
  const pages:Array<{width:number;height:number;codes:string[]}>=[];
  const cells=new Map<string,AtlasCell>();
  for(let from=0;from<unique.length;from+=pageCapacity){
    const entries=unique.slice(from,from+pageCapacity),height=Math.ceil(entries.length/columns)*64,page=pages.length;
    pages.push({width:columns*512,height,codes:entries});
    entries.forEach((code,i)=>cells.set(code,{page,rect:[(i%columns)*512/(columns*512),1-(Math.floor(i/columns)+1)*64/height,512/(columns*512),64/height]}));
  }
  return {pages,cells};
}

// Use Three's own billboard intersection math, matching the instanced label shader.
// This CPU-only probe is never rendered and owns no GPU allocation.
const pickSprite=new T.Sprite(new T.SpriteMaterial());
const labelScale=new T.Vector3(1.6,.2,1),identityRotation=new T.Quaternion();
export function billboardRaycast(mesh:T.InstancedMesh,ray:T.Raycaster,hits:T.Intersection<T.Object3D>[]){
  const matrix=new T.Matrix4(),center=new T.Vector3();
  for(let i=0;i<mesh.count;i++){
    mesh.getMatrixAt(i,matrix);center.setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld);
    pickSprite.matrixWorld.compose(center,identityRotation,labelScale);
    const found:T.Intersection<T.Object3D>[]=[];pickSprite.raycast(ray,found);
    for(const hit of found)hits.push({...hit,object:mesh,instanceId:i});
  }
}

export function createSeatBatches(objects:readonly RoomObject[],standard:boolean,maxTextureSize:number,
  status:{selected?:string;selectedSeat?:string;occupied?:readonly string[];disabled?:readonly string[];reserved?:readonly string[]}) {
  const layout=atlasLayout(standard?objects.flatMap(o=>o.entity?.seats.map((s,i)=>seatCode(s,i))||[]):[],maxTextureSize);
  const materials=layout.pages.map(page=>{
    const canvas=document.createElement('canvas');canvas.width=page.width;canvas.height=page.height;
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('席号图集创建失败，请返回2D');
    ctx.font='bold 32px sans-serif';ctx.textAlign='center';ctx.fillStyle='#17233d';
    const columns=page.width/512;
    page.codes.forEach((code,i)=>ctx.fillText(code,(i%columns)*512+256,Math.floor(i/columns)*64+44,500));
    const atlas=new T.CanvasTexture(canvas);atlas.generateMipmaps=false;atlas.minFilter=T.LinearFilter;
    return new T.ShaderMaterial({uniforms:{atlas:{value:atlas}},transparent:true,depthTest:false,depthWrite:false,
      vertexShader:`attribute vec4 atlasRect; varying vec2 labelUv;
        void main(){ vec4 center=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
          center.xy+=position.xy*vec2(1.6,.2);gl_Position=projectionMatrix*center;
          labelUv=atlasRect.xy+uv*atlasRect.zw; }`,
      fragmentShader:`uniform sampler2D atlas; varying vec2 labelUv;
        void main(){gl_FragColor=texture2D(atlas,labelUv);\n#include <colorspace_fragment>\n}`});
  });
  const chairGeometry=new T.BoxGeometry(.4,.85,.4),chairMaterial=new T.MeshBasicMaterial({color:'#ffffff'});
  const occupied=new Set(status.occupied),disabled=new Set(status.disabled),reserved=new Set(status.reserved);
  const matrix=new T.Matrix4(),color=new T.Color();
  return (group:T.Group,e:RoomEntity,entityId:string)=>{
    if(!e.seats.length)return;
    const chairs=new T.InstancedMesh(chairGeometry,chairMaterial,e.seats.length);
    chairs.userData={entityId:entityId,seatIds:e.seats.map(s=>s.seatId)};
    e.seats.forEach((s,i)=>{
      chairs.setMatrixAt(i,matrix.makeTranslation(s.x,.425,s.z));
      color.set(status.selectedSeat===s.seatId?'#1769ed':disabled.has(s.seatId)?'#6b7280':occupied.has(s.seatId)?'#d6a23f':reserved.has(s.seatId)?'#a3b7d6':status.selected===entityId?'#3579cf':'#9fb2cd');chairs.setColorAt(i,color);
    });
    chairs.instanceMatrix.needsUpdate=true;chairs.instanceColor!.needsUpdate=true;chairs.computeBoundingSphere();group.add(chairs);
    if(!standard)return;
    for(let page=0;page<materials.length;page++){
      const seats=e.seats.map((s,i)=>({s,cell:layout.cells.get(seatCode(s,i))!})).filter(v=>v.cell.page===page);
      if(!seats.length)continue;
      const geometry=new T.PlaneGeometry(1,1),uvs=new Float32Array(seats.length*4);
      const labels=new T.InstancedMesh(geometry,materials[page],seats.length);
      labels.userData={entityId:entityId,seatIds:seats.map(v=>v.s.seatId)};labels.frustumCulled=false;
      seats.forEach(({s,cell},i)=>{labels.setMatrixAt(i,matrix.makeTranslation(s.x,1.05,s.z));uvs.set(cell.rect,i*4);});
      geometry.setAttribute('atlasRect',new T.InstancedBufferAttribute(uvs,4));labels.instanceMatrix.needsUpdate=true;
      labels.raycast=(ray,hits)=>billboardRaycast(labels,ray,hits);group.add(labels);
    }
  };
}

/** Shared atlas/geometry resources are released exactly once per projection. */
export function disposeRoomProjection(root:T.Object3D){
  const geometries=new Set<T.BufferGeometry>(),materials=new Set<T.Material>(),textures=new Set<T.Texture>();
  root.traverse(o=>{
    if(o instanceof T.InstancedMesh)o.dispose();
    if(o instanceof T.Mesh||o instanceof T.LineSegments||o instanceof T.Sprite){
      geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);
    }
  });
  for(const material of materials){
    const mapped=material as T.Material&{map?:T.Texture};if(mapped.map)textures.add(mapped.map);
    if(material instanceof T.ShaderMaterial)for(const u of Object.values(material.uniforms))if(u.value instanceof T.Texture)textures.add(u.value);
  }
  textures.forEach(t=>t.dispose());materials.forEach(m=>m.dispose());geometries.forEach(g=>g.dispose());
}
