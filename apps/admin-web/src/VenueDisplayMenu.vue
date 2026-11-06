<script setup lang="ts">
import {computed,ref,onMounted,onBeforeUnmount,watch} from 'vue';
import {VENUE_LAYERS,type VenueLayers,type VenueLayer} from './venue-layers';
import type {CanvasDisplay,LabelMode} from './venue-display';
import {ElSelect,ElOption,ElCheckbox} from './ep';
const props=defineProps<{display:CanvasDisplay;layers:VenueLayers;view:string;disabled:boolean}>();
const emit=defineEmits<{display:[CanvasDisplay];layer:[VenueLayer,boolean]}>();
const hiddenCategories=computed(()=>VENUE_LAYERS.filter(item=>!props.layers[item.key]).map(item=>item.label));
const root=ref<HTMLDetailsElement>();
function close(focus=false){if(root.value?.open){root.value.open=false;if(focus)root.value.querySelector('summary')?.focus();}}
function outside(e:PointerEvent){if(!root.value?.contains(e.target as Node))close();}
function blur(e:FocusEvent){const next=e.relatedTarget as Node|null;// 点击隐藏 input 时 relatedTarget 为 null 且焦点未离开组件，不关闭。
if(next&&!root.value?.contains(next))close();}
function label(key:'names'|'seats',e:Event){emit('display',{...props.display,[key]:(e.target as HTMLSelectElement).value as LabelMode});}
watch(()=>props.view,()=>close());
onMounted(()=>window.addEventListener('pointerdown',outside));onBeforeUnmount(()=>window.removeEventListener('pointerdown',outside));
</script>
<template>
 <details ref="root" class="venue-display-menu" @keydown.esc.stop.prevent="close(true)" @focusout="blur"><summary aria-label="画布显示" :title="hiddenCategories.length ? `已隐藏：${hiddenCategories.join('、')}；展开可恢复` : '所有分类均显示'">画布显示<span v-if="hiddenCategories.length" class="hidden-indicator" aria-hidden="true">隐</span></summary><div class="venue-display-options">
  <fieldset :disabled="disabled"><legend>分类显隐 · 两种视图共用</legend>
   <ElCheckbox v-for="item in VENUE_LAYERS" :key="item.key" :model-value="layers[item.key]" :aria-label="`显示${item.label}`" @update:model-value="(v: unknown) => emit('layer', item.key, Boolean(v))">{{item.label}}</ElCheckbox>
  </fieldset>
  <small v-if="disabled">请先确认或取消候选/放置，再调整分类。</small>
  <template v-if="view==='2d'">
   <label>名称<ElSelect aria-label="2D名称显示" :model-value="display.names" @update:model-value="(v: string) => emit('display', {...display, names: v as LabelMode})"><ElOption value="auto" label="自动避让" /><ElOption value="hidden" label="隐藏" /></ElSelect></label>
   <label>席号<ElSelect aria-label="2D席号显示" :model-value="display.seats" @update:model-value="(v: string) => emit('display', {...display, seats: v as LabelMode})"><ElOption value="auto" label="自动避让" /><ElOption value="hidden" label="隐藏" /><ElOption value="full" label="全席号压力对照" /></ElSelect></label>
   <ElCheckbox class="grid-choice" :model-value="display.grid" aria-label="显示画布网格" @update:model-value="(v: unknown) => emit('display', {...display, grid: Boolean(v)})">显示网格</ElCheckbox>
   <ElCheckbox class="grid-choice" :model-value="display.scale" aria-label="显示标尺与刻度" @update:model-value="(v: unknown) => emit('display', {...display, scale: Boolean(v)})">显示标尺与刻度</ElCheckbox>
  </template>
  <small>隐藏不删除物品、席位或检查事实；完整名称仍可从列表和属性查看。刷新清空显示偏好。</small>
 </div></details>
</template>
<style scoped>
.venue-display-menu{position:relative;font-size:12px;flex-shrink:0;}
summary{position:relative;cursor:pointer;padding:7px 9px;border:1px solid #dbe3ef;border-radius:6px;background:white;white-space:nowrap;}
.hidden-indicator{position:absolute;right:-4px;top:-5px;border:1px solid #dca746;border-radius:4px;background:#fff6e8;color:#825208;font-size:10px;line-height:13px;padding:0 2px;}
[open]>summary{color:var(--blue);background:#edf4ff;}
.venue-display-options{position:absolute;right:0;top:calc(100% + 8px);z-index:30;width:250px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 150px);overflow:auto;padding:12px;background:white;border:1px solid #dbe3ef;border-radius:8px;box-shadow:0 6px 18px #17233d12;display:grid;gap:10px;}
fieldset{display:grid;grid-template-columns:1fr 1fr;gap:8px;border:0;padding:0;min-width:0;}
legend{font-weight:600;padding:0 0 9px;color:#24354d;}
label{display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:8px;margin:0;min-height:28px;}
fieldset label,.grid-choice{justify-content:flex-start;}
input{accent-color:var(--blue);width:16px;height:16px;flex-shrink:0;}
select{max-width:155px;font:inherit;padding:5px;border:1px solid #ccd7e6;border-radius:4px;}
small{color:#56647a;line-height:1.5;}
</style>
