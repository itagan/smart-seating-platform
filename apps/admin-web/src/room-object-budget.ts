/** Execution context only. Not persisted in geometry or used as server authorization. */
export const ROOM_OBJECT_LIMIT=200;
export type CapacityPolicy=Readonly<{mode:'standard'|'experiment';profileId:string;objectLimit:number}>;
export const STANDARD_CAPACITY:CapacityPolicy=Object.freeze({mode:'standard',profileId:'standard',objectLimit:ROOM_OBJECT_LIMIT});
export const experimentalProfiles=Object.freeze([
 {id:'PERF-GMIX-VENUE-500',limit:500,label:'500物品混排'},
 {id:'PERF-G10R',limit:1000,label:'1000圆桌 / 10000席'},
 {id:'PERF-GMIX',limit:1003,label:'1003物品 / 五类混排'},
 {id:'PERF-GEQUIP-VENUE-200',limit:200,label:'200设备 / 不产生席位'},
 {id:'PERF-GMAX-VENUE-200',limit:200,label:'200圆桌最大配置 / 唯一长中文'},
]);
export function experimentalCapacity(profileId:string):CapacityPolicy{
 const profile=experimentalProfiles.find(p=>p.id===profileId);if(!profile)throw Error('未支持的大场实验profile；不自动降规模');
 return Object.freeze({mode:'experiment',profileId,objectLimit:profile.limit});
}
export function capacityLimit(policy:CapacityPolicy=STANDARD_CAPACITY){
 if(policy.mode==='standard'&&policy.profileId==='standard'&&policy.objectLimit===ROOM_OBJECT_LIMIT)return ROOM_OBJECT_LIMIT;
 const known=experimentalProfiles.find(p=>p.id===policy.profileId);
 if(policy.mode==='experiment'&&known&&known.limit===policy.objectLimit)return known.limit;
 throw Error('容量上下文不合法，请重新进入独立实验会话');
}
export function capacityFromSearch(search:string):CapacityPolicy{
 const params=new URLSearchParams(search);return params.has('venueLab')?experimentalCapacity(params.get('venueLab')||''):STANDARD_CAPACITY;
}
export function capacityMessage(policy:CapacityPolicy=STANDARD_CAPACITY){return policy.mode==='experiment'?`当前实验最多${capacityLimit(policy)}个对象（${policy.profileId}）`:`本轮原型最多${ROOM_OBJECT_LIMIT}个对象`;}
