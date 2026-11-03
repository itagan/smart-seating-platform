<script setup lang="ts">
import {computed,ref,watch,nextTick,onMounted,onBeforeUnmount} from 'vue';
import type {RoomObject} from './room-core';
const props=defineProps<{items:readonly RoomObject[];selectedIds:readonly string[];primaryId?:string;busy:boolean;hiddenIds?:readonly string[]}>();
const emit=defineEmits<{select:[string];toggle:[string,boolean]}>();
const root=ref<HTMLElement>(),scroll=ref(0),height=ref(360),focused=ref('');
const rowHeight=96,overscan=3;
const start=computed(()=>Math.max(0,Math.floor(scroll.value/rowHeight)-overscan));
const end=computed(()=>Math.min(props.items.length,Math.ceil((scroll.value+height.value)/rowHeight)+overscan));
const rows=computed(()=>{
 const indices=new Set<number>();for(let i=start.value;i<end.value;i++)indices.add(i);
 const pinned=props.items.findIndex(o=>o.entityId===focused.value);if(pinned>=0)indices.add(pinned);
 return [...indices].sort((a,b)=>a-b).map(i=>({object:props.items[i],index:i}));
});
async function focusIndex(index:number){
 if(!props.items.length)return;index=Math.max(0,Math.min(props.items.length-1,index));focused.value=props.items[index].entityId;
 const y=index*rowHeight;if(root.value){if(y<root.value.scrollTop)root.value.scrollTop=y;else if(y+rowHeight>root.value.scrollTop+height.value)root.value.scrollTop=y+rowHeight-height.value;scroll.value=root.value.scrollTop;}
 await nextTick();root.value?.querySelector<HTMLElement>(`[data-object-row="${index}"] .object-name`)?.focus({preventScroll:true});root.value?.querySelector<HTMLElement>(`[data-object-row="${index}"] .object-name`)?.scrollIntoView({block:"nearest",inline:"nearest"});
}
function key(event:KeyboardEvent){
 if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;event.preventDefault();event.stopPropagation();
 const index=props.items.findIndex(o=>o.entityId===focused.value);
 void focusIndex(event.key==='Home'?0:event.key==='End'?props.items.length-1:Math.max(0,index)+(event.key==='ArrowDown'?1:-1));
}
function toggle(id:string,event:Event){const input=event.target as HTMLInputElement;emit('toggle',id,input.checked);void nextTick(()=>{input.checked=props.selectedIds.includes(id);});}
watch(()=>props.items,()=>{
 if(focused.value&&!props.items.some(o=>o.entityId===focused.value)){const hadFocus=!!root.value?.contains(document.activeElement);focused.value='';if(hadFocus)void nextTick(()=>root.value?.focus({preventScroll:true}));}
 void nextTick(()=>{if(root.value)scroll.value=root.value.scrollTop;});
});
let resize:ResizeObserver|undefined;
onMounted(()=>{resize=new ResizeObserver(()=>{height.value=root.value?.clientHeight||360;});if(root.value)resize.observe(root.value);});
onBeforeUnmount(()=>resize?.disconnect());
</script>
<template>
 <div ref="root" class="virtual-object-list" role="list" aria-label="场景对象滚动列表" tabindex="0" @keydown="key" @scroll="scroll=($event.target as HTMLElement).scrollTop">
  <div class="object-scroll-space" :style="{height:`${items.length*rowHeight}px`}">
   <div v-for="row in rows" :key="row.object.entityId" class="virtual-object-row" :class="{chosen:selectedIds.includes(row.object.entityId),'primary-selected':primaryId===row.object.entityId,'view-hidden': hiddenIds?.includes(row.object.entityId)}" :data-object-row="row.index" :data-object-id="row.object.entityId" role="listitem" :aria-posinset="row.index+1" :aria-setsize="items.length" :style="{top:`${row.index*rowHeight}px`,height:`${rowHeight}px`}" @focusin="focused=row.object.entityId">
    <input type="checkbox" :aria-label="`选择 ${row.object.entity?.name} ${row.object.entityId.slice(0,6)}`" :disabled="busy" :checked="selectedIds.includes(row.object.entityId)" @change="toggle(row.object.entityId,$event)" />
    <div class="row-content"><button class="object-name" :title="row.object.entity?.name||row.object.entityId" :disabled="busy" @click="emit('select',row.object.entityId)">{{row.object.entity?.name||row.object.entityId}}</button><small>{{row.object.entity?.kind}} · {{row.object.entity?.seats.length?`${row.object.entity.seats.length} 席`:'不产生席位'}} · {{row.object.entityId.slice(0,6)}}<span v-if="primaryId===row.object.entityId"> · 主选</span><span v-else-if="selectedIds.includes(row.object.entityId)"> · 次选</span><span v-if="row.object.entity?.locked"> · 锁定</span><span v-if="hiddenIds?.includes(row.object.entityId)"> · 已隐藏</span></small></div>
   </div>
  </div>
 </div>
</template>
<style scoped>
.virtual-object-list{height:min(400px,45dvh);min-height:192px;overflow:auto;position:relative;scrollbar-gutter:stable;outline-offset:-2px;}
.object-scroll-space{position:relative;min-width:0;}
.virtual-object-row{position:absolute;left:0;right:0;display:flex;align-items:center;gap:8px;padding:8px;box-sizing:border-box;border-bottom:1px solid #e2eaf3;}
.virtual-object-row:not(.chosen):not(.primary-selected):hover{background:#f3f8ff;}
.virtual-object-row.view-hidden{opacity:.55;}
.virtual-object-row.chosen{background:#eef5ff;}
.virtual-object-row.primary-selected{background:#e3edff;box-shadow:inset 3px 0 0 var(--blue);}
.virtual-object-row input{flex:0 0 auto;width:16px;height:16px;margin:0;}
.row-content{min-width:0;flex:1;}
.object-name{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;max-width:100%;padding:0;border:0;background:transparent;color:#24354d;font-size:12px;line-height:1.35;text-align:left;cursor:pointer;}
small{display:block;color:#526781;font-size:11px;margin-top:4px;overflow-wrap:anywhere;}
</style>
