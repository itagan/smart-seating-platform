<script setup lang="ts">
import {computed} from 'vue';
import type {RoomEntity} from './room-core';
import {bodyParts} from './room-objects';
import {seatCode} from './table-configuration';
const props=defineProps<{entity:RoomEntity;selected:boolean;occupied:ReadonlySet<string>;boundsError:boolean}>();
// Pose lives on the parent. Cloned, equivalent seat geometry must not rebuild SVG children.
const signature=computed(()=>JSON.stringify([props.entity.kind,props.entity.width,props.entity.depth,props.entity.seats.map((s,i)=>[s.seatId,s.anchorId,s.x,s.z,seatCode(s,i)])]));
</script>
<template>
 <g v-memo="[signature,selected,occupied,boundsError]">
  <ellipse v-if="entity.kind==='圆桌'" :rx="entity.width/2" :ry="entity.depth/2" :fill="selected?'#b4d3ff':'#dce5f1'" stroke="#5276a2" stroke-width=".045" />
  <rect v-for="(part,i) in bodyParts(entity)" :key="i" :x="part.x-part.width/2" :y="part.z-part.depth/2" :width="part.width" :height="part.depth" :fill="selected?'#b4d3ff':'#dce5f1'" stroke="#5276a2" stroke-width=".045" />
  <circle v-for="seat in entity.seats" :key="seat.seatId" :data-seat-id="seat.seatId" :data-anchor-id="seat.anchorId" :cx="seat.x" :cy="seat.z" r=".2" :fill="occupied.has(seat.seatId)?'#d6a23f':'#fff'" stroke="#1769ed" stroke-width=".035" />
  <text v-for="(seat,i) in entity.seats" :key="'code-'+seat.seatId" :x="seat.x" :y="seat.z+.06" text-anchor="middle" style="font-size:.16px;pointer-events:none;fill:#17233d">{{seatCode(seat,i)}}</text>
  <rect v-if="selected" :x="-entity.width/2-.35" :y="-entity.depth/2-.35" :width="entity.width+.7" :height="entity.depth+.7" fill="none" :stroke="boundsError?'#c83242':'#1769ed'" stroke-width=".055" stroke-dasharray=".16 .1" pointer-events="none" />
  <text y=".08" text-anchor="middle" class="venue-object-label">{{entity.kind}}</text>
 </g>
</template>
<style scoped>
.venue-object-label{font-size:var(--venue-label-size);pointer-events:none;fill:#17233d;}
</style>
