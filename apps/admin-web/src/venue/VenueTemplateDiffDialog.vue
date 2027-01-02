<script setup lang="ts">
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import { ElButton } from "../ep";
import type { TemplateInstancePreview } from "./venue-templates";

defineProps<{ preview: TemplateInstancePreview }>();
const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <ElDialog :model-value="true" title="模板变更明细" width="min(900px, calc(100vw - 40px))"
            append-to-body align-center :close-on-click-modal="false"
            @update:model-value="value => { if (!value) emit('close'); }">
    <p class="subtitle">基础修订 {{ preview.baseRevision }} · 固定 v{{ preview.sourceVersion }} → v{{ preview.targetVersion }} · 尚未保存</p>
    <!-- 使用真正的列标题；滚动区可通过键盘聚焦和阅读，不需要从颜色判断保留或移除。 -->
    <div v-if="preview.differences.length" class="table-scroll" tabindex="0" role="region" aria-label="模板变更差异表">
      <table>
        <thead><tr><th scope="col">配置项</th><th scope="col">固定来源</th><th scope="col">当前值</th><th scope="col">待应用值</th></tr></thead>
        <tbody>
          <tr v-for="(item, index) in preview.differences" :key="index">
            <th scope="row"><strong>{{ item.subject }}</strong><small>{{ item.field }}</small></th>
            <td>{{ item.fixed }}</td><td>{{ item.current }}</td>
            <td>{{ item.next }}<small v-if="item.override" class="kept">保留覆盖</small></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="subtitle">此操作只改变固定版本，房间、物品和席位不变。</p>
    <template #footer><ElButton type="primary" @click="emit('close')">返回画布确认</ElButton></template>
  </ElDialog>
</template>

<style scoped>
.subtitle { margin:0 0 12px; color:#52617b; }
.table-scroll { max-height:calc(100dvh - 225px); overflow:auto; border:1px solid #dbe3ef; border-radius:8px; }
table { width:100%; min-width:560px; table-layout:fixed; border-collapse:collapse; border:0; border-radius:0; text-align:left; color:#24334c; }
th, td { padding:9px 12px; border-bottom:1px solid #e1e7f1; vertical-align:top; overflow-wrap:anywhere; }
thead th { position:sticky; top:0; background:#f0f3fa; }
tbody th { font-weight:400; }
tr:last-child td, tbody tr:last-child th { border-bottom:0; }
small { display:block; color:#52617b; margin-top:3px; }
.kept { color:#3a50aa; }
</style>
