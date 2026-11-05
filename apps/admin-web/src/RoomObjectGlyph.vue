<script setup lang="ts">
import {computed} from 'vue';
import {compactObjectName,shortLabel} from './venue-display';
import type {RoomEntity} from './room-core';
import {bodyParts} from './room-objects';
import {seatCode} from './table-configuration';
const props=defineProps<{entity:RoomEntity;entityId:string;selected:boolean;secondary:boolean;occupied:ReadonlySet<string>;boundsError:boolean}>();
// Pose lives on the parent. Cloned, equivalent seat geometry must not rebuild SVG children.
const signature=computed(()=>JSON.stringify([props.entity.kind,props.entity.width,props.entity.depth,props.entity.name,props.entity.rotationY,props.entity.seats.map((s,i)=>[s.seatId,s.anchorId,s.x,s.z,seatCode(s,i)])]));
</script>
<template>
 <g v-memo="[signature,selected,secondary,occupied,boundsError]">
  <ellipse v-if="entity.kind==='圆桌'" :rx="entity.width/2" :ry="entity.depth/2" :fill="selected?'#b4d3ff':secondary?'#e9f1fd':'#eef2f7'" stroke="#71849e" stroke-width="1.15" vector-effect="non-scaling-stroke" />
  <rect v-for="(part,i) in bodyParts(entity)" :key="i" :x="part.x-part.width/2" :y="part.z-part.depth/2" :width="part.width" :height="part.depth" :fill="selected?'#b4d3ff':secondary?'#e9f1fd':'#eef2f7'" stroke="#71849e" stroke-width="1.15" vector-effect="non-scaling-stroke" />
  <!-- 剧院式无本体部件：补占地轮廓，避免 2D 里只剩漂浮座位圆；仅视觉，不参与命中/几何。 -->
  <rect v-if="entity.kind==='剧院式'" class="venue-footprint" :x="-entity.width/2" :y="-entity.depth/2" :width="entity.width" :height="entity.depth" pointer-events="none" />
  <circle v-for="seat in entity.seats" :key="seat.seatId" :data-seat-id="seat.seatId" :data-anchor-id="seat.anchorId" :cx="seat.x" :cy="seat.z" r=".2" :fill="occupied.has(seat.seatId)?'#d6a23f':'#fff'" stroke="#7c91ac" stroke-width="1" vector-effect="non-scaling-stroke" />
  <text v-for="(seat,i) in entity.seats" :key="'code-'+seat.seatId" :data-label-key="entityId+':seat:'+seat.seatId" data-label-kind="seat" :x="seat.x" :y="seat.z" :transform="`rotate(${entity.rotationY*180/Math.PI},${seat.x},${seat.z})`" text-anchor="middle" dominant-baseline="central" class="venue-seat-label">{{seatCode(seat,i)}}</text>
  <rect v-if="selected || secondary || boundsError" :x="-entity.width/2-.35" :y="-entity.depth/2-.35" :width="entity.width+.7" :height="entity.depth+.7" fill="none" :stroke="boundsError?'#c83242':selected?'#1769ed':'#7d9fd4'" :stroke-width="selected||boundsError?1.5:1.2" vector-effect="non-scaling-stroke" :stroke-dasharray="secondary&&!selected?'.1 .07':'.16 .1'" pointer-events="none" />
  <text :data-label-key="entityId+':name'" data-label-kind="name" x="0" y="0" :transform="`rotate(${entity.rotationY*180/Math.PI})`" text-anchor="middle" dominant-baseline="central" class="venue-object-label"><title>{{entity.name}}</title>{{shortLabel(compactObjectName(entity.name))}}</text>
 </g>
</template>
<style scoped>
.venue-object-label,.venue-seat-label{visibility:hidden;paint-order:stroke;stroke:#fff;stroke-width:3px;vector-effect:non-scaling-stroke;font-size:var(--venue-label-size);pointer-events:none;fill:#17233d;}
.venue-footprint{fill:#f6f9fd;stroke:#a9bad0;stroke-width:1;stroke-dasharray:3 2;vector-effect:non-scaling-stroke;}
</style>
