import * as T from 'three';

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

/** Production atlas cell layout, shared by allocation and GPU-bound tests. */
export function atlasCell(index:number,maxTextureSize:number){
  const columns=Math.floor(Math.min(2048,maxTextureSize)/512),rows=Math.floor(Math.min(512,maxTextureSize)/64);
  if(!columns||!rows)throw Error('GPU不支持席号图集尺寸，请返回2D');
  const capacity=columns*rows,page=Math.floor(index/capacity),slot=index%capacity,column=slot%columns,row=Math.floor(slot/columns);
  return {columns,rows,page,slot,column,row,width:columns*512,height:rows*64,rect:[column/columns,1-(row+1)/rows,1/columns,1/rows]};
}

// Use Three's own billboard intersection math, matching the instanced label shader.
// This CPU-only probe is never rendered and owns no GPU allocation.
const pickSprite=new T.Sprite(new T.SpriteMaterial());
const labelScale=new T.Vector3(1.6,.2,1),identityRotation=new T.Quaternion();
export function billboardRaycast(mesh:T.InstancedMesh,ray:T.Raycaster,hits:T.Intersection<T.Object3D>[]){
  const matrix=new T.Matrix4(),center=new T.Vector3();
  for(let i=0;i<mesh.count;i++){
    mesh.getMatrixAt(i,matrix);center.setFromMatrixPosition(matrix).applyMatrix4(mesh.matrixWorld);
    const camera=ray.camera;
    if(mesh.userData.screenLabelHeight&&camera instanceof T.PerspectiveCamera){const z=Math.abs(center.clone().applyMatrix4(camera.matrixWorldInverse).z),height=mesh.userData.screenLabelHeight*2*z/(camera.projectionMatrix.elements[5]*mesh.userData.viewportHeight);labelScale.set((mesh.userData.labelTextWidths?.[i]||mesh.userData.screenLabelHeight*8)*height/mesh.userData.screenLabelHeight,height,1);}else labelScale.set(1.6,.2,1);
    pickSprite.matrixWorld.compose(center,identityRotation,labelScale);
    const found:T.Intersection<T.Object3D>[]=[];pickSprite.raycast(ray,found);
    for(const hit of found)hits.push({...hit,object:mesh,instanceId:i});
  }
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
