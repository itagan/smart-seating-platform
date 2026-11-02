import {test,expect} from 'vitest';
import * as T from 'three';
import {atlasCell,billboardRaycast,disposeRoomProjection,roomHitIdentity} from '../src/room-three-batches';

test('real instance picking resolves stable seats after reordering and a rotated group transform',()=>{
  const group=new T.Group();group.position.set(10,0,5);group.rotation.y=Math.PI/2;
  const mesh=new T.InstancedMesh(new T.BoxGeometry(.4,.85,.4),new T.MeshBasicMaterial(),2);
  mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(-2,.425,0));mesh.setMatrixAt(1,new T.Matrix4().makeTranslation(2,.425,0));
  mesh.userData={entityId:'table',seatIds:['stable-b','stable-a']};group.add(mesh);group.updateMatrixWorld(true);
  const target=new T.Vector3(2,.425,0).applyMatrix4(group.matrixWorld);
  const ray=new T.Raycaster(target.clone().add(new T.Vector3(0,5,0)),new T.Vector3(0,-1,0));
  const hit=ray.intersectObject(group,true)[0]!;expect(hit.instanceId).toBe(1);
  expect(roomHitIdentity(hit)).toEqual({entityId:'table',seatId:'stable-a'});
  expect(roomHitIdentity({...hit,instanceId:200})).toBeUndefined();
  disposeRoomProjection(group);
});

test('batched billboard hit follows camera orientation while keeping entity and seat identities',()=>{
  const mesh=new T.InstancedMesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial(),2);
  mesh.position.set(7,0,9);mesh.rotation.y=.7;
  mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(0,1.05,0));mesh.setMatrixAt(1,new T.Matrix4().makeTranslation(4,1.05,0));
  mesh.userData={entityId:'entity',seatIds:['seat-0','seat-1']};mesh.updateMatrixWorld(true);
  const target=new T.Vector3(4,1.05,0).applyMatrix4(mesh.matrixWorld);
  const camera=new T.PerspectiveCamera(45,1,.01,100);camera.position.copy(target).add(new T.Vector3(3,3,8));camera.lookAt(target);camera.updateMatrixWorld();
  const ray=new T.Raycaster();ray.setFromCamera(new T.Vector2(0,0),camera);
  const hits:T.Intersection<T.Object3D>[]=[];billboardRaycast(mesh,ray,hits);
  expect(hits.map(roomHitIdentity)).toEqual([{entityId:'entity',seatId:'seat-1'}]);
  disposeRoomProjection(mesh);
});

test('production atlas cells stay unique and within GPU page bounds',()=>{
 const cells=Array.from({length:19},(_,i)=>atlasCell(i,512));
 expect(new Set(cells.map(c=>c.page))).toHaveProperty('size',3);
 expect(new Set(cells.map(c=>`${c.page}:${c.rect.join(',')}`)).size).toBe(19);
 for(const cell of cells){expect(cell.width).toBeLessThanOrEqual(512);expect(cell.height).toBeLessThanOrEqual(512);
   expect(cell.rect[0]).toBeGreaterThanOrEqual(0);expect(cell.rect[1]).toBeGreaterThanOrEqual(0);
   expect(cell.rect[0]+cell.rect[2]).toBeLessThanOrEqual(1);expect(cell.rect[1]+cell.rect[3]).toBeLessThanOrEqual(1);
 }
});

test('unmount releases shared geometry, material and atlas once plus every instance buffer',()=>{
  const root=new T.Group(),geometry=new T.BoxGeometry(),texture=new T.Texture();
  const material=new T.ShaderMaterial({uniforms:{atlas:{value:texture}}});
  const disposed={geometry:0,texture:0,material:0,instances:0};
  geometry.addEventListener('dispose',()=>disposed.geometry++);texture.addEventListener('dispose',()=>disposed.texture++);material.addEventListener('dispose',()=>disposed.material++);
  for(let i=0;i<2;i++){const mesh=new T.InstancedMesh(geometry,material,2);mesh.addEventListener('dispose',()=>disposed.instances++);root.add(mesh);}
  disposeRoomProjection(root);expect(disposed).toEqual({geometry:1,texture:1,material:1,instances:2});
});

test('screen-sized labels pick the glyph bounds rather than the transparent atlas cell',async()=>{
 const {billboardRaycast}=await import('../src/room-three-batches');
 const geometry=new T.PlaneGeometry(1,1),material=new T.MeshBasicMaterial(),mesh=new T.InstancedMesh(geometry,material,1);mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(0,1,0));mesh.updateMatrixWorld(true);
 Object.assign(mesh.userData,{screenLabelHeight:11,viewportHeight:600,labelTextWidths:[12],identities:[{entityId:'a',seatId:'s'}]});
 const camera=new T.PerspectiveCamera(45,800/600,.1,100);camera.position.set(0,1,10);camera.lookAt(0,1,0);camera.updateMatrixWorld(true);
 const ray=new T.Raycaster(),hits:T.Intersection<T.Object3D>[]=[];ray.setFromCamera(new T.Vector2(4/400,0),camera);billboardRaycast(mesh,ray,hits);expect(hits.map(roomHitIdentity)).toContainEqual({entityId:'a',seatId:'s'});
 hits.length=0;ray.setFromCamera(new T.Vector2(30/400,0),camera);billboardRaycast(mesh,ray,hits);expect(hits).toHaveLength(0);geometry.dispose();material.dispose();mesh.dispose();
});
