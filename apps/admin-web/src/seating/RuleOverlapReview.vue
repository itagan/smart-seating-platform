<script setup lang="ts">
import { ref } from 'vue';
import { ElDialog } from 'element-plus';
import { ElButton } from '../ep';
import type { RuleOverlap } from './rule-overlap';

/**
 * 逐组展示共同可用范围。只负责解释与跳转，不能在诊断弹窗内静默改动硬规则。
 * 关闭动画完成后再定位目标，避免弹窗的焦点恢复覆盖参数栏焦点。
 */
defineProps<{issues:readonly RuleOverlap[]}>();
const emit = defineEmits<{review:[id:string]}>();
const open = ref(false);
let destination:string | undefined;
function closeTo(id:string) {
  destination = id;
  open.value = false;
}
function closed() {
  const id = destination;
  destination = undefined;
  if (id) emit('review',id);
}
</script>

<template>
  <ElButton type="danger" plain size="small" @click="open = true">范围冲突 {{ issues.length }} 组</ElButton>
  <ElDialog v-model="open" title="硬规则范围冲突" append-to-body width="min(580px,90vw)" @closed="closed">
    <div class="overlap-review">
      <p>本地检查 · 同一人必须同时满足以下规则。查看或定位不会修改规则。</p>
      <section v-for="item in issues" :key="item.people[0].personId">
        <div class="counts">
          <strong>{{ item.people.length }} 人 · {{ item.common ? '共同可用 ' + item.capacity + ' 席' : '没有共同席位' }}</strong>
          <b>缺 {{ item.people.length - item.capacity }} 席</b>
        </div>
        <p v-if="item.common > item.capacity">共同范围内扣除了 {{ item.common - item.capacity }} 个禁用或本组不可用的锁定席。</p>
        <details>
          <summary>{{ item.people.slice(0,2).map(p => p.name).join('、') }}{{ item.people.length > 2 ? '等' : '' }} · 核对人员</summary>
          <ul><li v-for="person in item.people" :key="person.personId">{{ person.name }} · {{ person.externalId || person.personId }}</li></ul>
        </details>
        <div v-for="limit in item.limits" :key="limit.id" class="constraint">
          <div><strong>{{ limit.name }}</strong><p>{{ limit.scope }}</p></div>
          <ElButton size="small" :aria-label="'核对规则 ' + limit.name" @click="closeTo(limit.id)">核对规则</ElButton>
        </div>
      </section>
    </div>
    <template #footer><ElButton @click="open = false">返回工作台</ElButton></template>
  </ElDialog>
</template>

<style scoped>
.overlap-review { max-height:52vh; overflow:auto; font-size:13px; line-height:1.6; overflow-wrap:anywhere; }
.overlap-review p { margin:0; color:#52617b; }
section { padding:12px; background:#f6f8fc; border-radius:8px; margin-top:10px; }
.counts,.constraint { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.counts b { color:#b33825; white-space:nowrap; }
.constraint { padding:8px 0; border-top:1px solid #dde4ed; }
.constraint div { min-width:0; }
details { margin:6px 0 10px; }
summary { cursor:pointer; color:#2458af; }
ul { padding-left:18px; margin:4px 0; max-height:120px; overflow:auto; }
</style>
