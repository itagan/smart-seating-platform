/** A keyboard hold is one temporary gesture; it owns no writable scene/history. */
import type {RoomObject} from './room-core';
import type {VenueEdit} from './venue-editing';
export type NudgeKey='ArrowLeft'|'ArrowRight'|'ArrowUp'|'ArrowDown';
export type KeyNudge={key:NudgeKey;step:number;ticks:number;objects:readonly RoomObject[];activityId:string;workspaceRevision:number;revision:number};
export function isNudgeKey(key:string):key is NudgeKey{return ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key);}
export function nudgeEdit(g:KeyNudge):VenueEdit {
 const dx=(g.key==='ArrowLeft'?-1:g.key==='ArrowRight'?1:0)*g.step*g.ticks,dz=(g.key==='ArrowUp'?-1:g.key==='ArrowDown'?1:0)*g.step*g.ticks;
 const moves=g.objects.flatMap(o=>o.entity?[{entityId:o.entityId,name:o.entity.name,x:Math.round((o.entity.x+dx)*1000)/1000,z:Math.round((o.entity.z+dz)*1000)/1000,rotationY:o.entity.rotationY}]:[]);
 if(!moves.length)throw Error('请先选择物品');
 return {activityId:g.activityId,workspaceRevision:g.workspaceRevision,command:moves.length===1?{type:'TransformObject',baseRevision:g.revision,...moves[0]}:{type:'BatchTransformObject',baseRevision:g.revision,moves}};
}
