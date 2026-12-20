<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import { ElButton, ElInput } from '../ep';
import { createSeatingSearch, seatStatusLabel } from './seat-lookup';
import type { ProjectedSeat } from './seating-projection';

const props = defineProps<{seats:readonly ProjectedSeat[]; selected?:ProjectedSeat | null}>();
const emit = defineEmits<{locate:[seatId:string]; exit:[]}>();
const input = ref<InstanceType<typeof ElInput>>();
const listId = useId();
const query = ref('');
const open = ref(false);
const index = ref(0);
/**
 * 索引只依赖席位投影，换人或改号时失效。键入新字符不重复构建。
 */
const search = computed(() => createSeatingSearch(props.seats));
const results = computed(() => query.value.trim() ? search.value(query.value) : props.seats);

/**
 * 一页只挂载六行。方向键跨页时保留输入框焦点，读屏按实际结果下标报数。
 * 查找只改变观察位置，不能借点选即排、互换或规则画布的点击路径写入。
 */
const pageSize = 6;
const start = computed(() => Math.floor(index.value / pageSize) * pageSize);
const visible = computed(() => results.value.slice(start.value,start.value + pageSize));

function close() {
  open.value = false;
  query.value = '';
  index.value = 0;
}

watch(() => props.seats, close, {flush:'sync'});

function locate(seat?:ProjectedSeat) {
  if (!seat) return;
  close();
  emit('locate',seat.seatId);
}

/** 键盘和鼠标共用翻页游标，长桌名换行时让活动选项进入滚动区。 */
function move(offset:number) {
  index.value = Math.max(0,Math.min(index.value + offset,results.value.length - 1));
  nextTick(() => document.getElementById(listId + '-' + index.value)?.scrollIntoView({block:'nearest'}));
}

/** 输入法合成、撤销输入与退格都由文本框处理，不向工作台传递删除或撤销快捷键。 */
function keydown(event:KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    if (!open.value) emit('exit');
    close();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.repeat) return;
    if (open.value) locate(results.value[index.value]);
    else open.value = true;
    return;
  }
  if (!['ArrowDown','ArrowUp','PageUp','PageDown'].includes(event.key)) return;
  event.preventDefault();
  const step = event.key.startsWith('Page') ? pageSize : 1;
  const offset = event.key.endsWith('Up') ? -step : step;
  if (open.value) move(offset);
  open.value = true;
}

defineExpose({focus:() => input.value?.focus()});
</script>

<template>
  <div class="lookup" @keydown.stop="keydown">
    <ElInput ref="input" v-model="query" size="small" role="combobox" aria-label="查找席位"
      aria-autocomplete="list" :aria-expanded="open" :aria-controls="listId"
      :aria-activedescendant="open && results.length ? listId + '-' + index : undefined"
      :placeholder="selected ? selected.code + ' · ' + seatStatusLabel(selected) : '查席号、桌名或已排姓名'"
      @input="index = 0; open = true" @click="open = true" @blur="close" />
    <div v-if="open" class="results" @mousedown.prevent>
      <div class="summary">
        <span role="status">{{ results.length ? '共 ' + results.length + ' 席 · ↑↓ 选择，回车定位' : '未找到席位，请核对席号、桌名或姓名' }}</span>
        <span v-if="results.length > pageSize">
          <ElButton link size="small" tabindex="-1" :disabled="start === 0" @click="move(start - index - pageSize)">上一页</ElButton>
          <ElButton link size="small" tabindex="-1" :disabled="start + pageSize >= results.length" @click="move(start - index + pageSize)">下一页</ElButton>
        </span>
      </div>
      <ul :id="listId" role="listbox" aria-label="席位查找结果">
        <li v-for="(seat,i) in visible" :id="listId + '-' + (start + i)" :key="seat.seatId"
          role="option" :aria-selected="start + i === index" :aria-posinset="start + i + 1" :aria-setsize="results.length"
          @click="locate(seat)">
          <strong>{{ seat.code }}</strong><span>{{ seat.entityName }}</span><span>{{ seatStatusLabel(seat) }}<template v-if="seat.person?.externalId"> · {{ seat.person.externalId }}</template></span>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.lookup { position:relative; width:clamp(184px,18vw,256px); }
.results { position:absolute; z-index:20; top:calc(100% + 5px); left:0; width:min(375px,38vw);
  border:1px solid #cbd5e1; border-radius:8px; background:white; box-shadow:0 8px 18px #0f172a21;
  color:#334155; font-size:12px; padding:4px; }
.summary { display:flex; align-items:center; justify-content:space-between; padding:4px 8px; color:#475569; }
ul { margin:0; padding:0; max-height:40vh; overflow:auto; }
li { display:grid; grid-template-columns:1fr 1fr 1.4fr; gap:6px; padding:7px 8px; cursor:pointer; overflow-wrap:anywhere; }
li[aria-selected=true] { color:#1e40af; background:#eaf2ff; border-radius:5px; }
li:hover { text-decoration:underline; }
</style>
