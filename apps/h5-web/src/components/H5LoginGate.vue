<script setup lang="ts">
import { isMockDataSource } from "../../../shared/api-transport";
import { computed, ref } from "vue";
import { VanActionSheet, VanButton, VanField, VanTab, VanTabs, VanTag } from "../lib/vant";
import type { EventSummary } from "../types/seating";

/**
 * H5 登录与身份选择入口：
 * 优先展示服务端/演示环境真实返回的活动列表，仅在开发或静态演示模式提供快捷示例入口，
 * 同时支持工作人员/管理员凭服务凭据进入现场轻量调座工作台。
 */
const DEMO_EVENT_PRESETS = [
  { eventId: "venue-event-a", label: "合成演示会场（默认演示）", sampleTicket: "DEMO-003" },
  { eventId: "showcase-10000", label: "万人体育馆看台 (10,000席)", sampleTicket: "W10000-00003" },
  { eventId: "showcase-3600", label: "三千人综合会展 (3,600席)", sampleTicket: "M3600-00003" },
  { eventId: "showcase-1000", label: "千人国际峰会厅 (1,008席)", sampleTicket: "K1000-00003" },
  { eventId: "showcase-100", label: "百人圆桌宴会厅 (120席)", sampleTicket: "B100-00003" },
] as const;

const isDemoEnv = import.meta.env.DEV || isMockDataSource();

const props = defineProps<{
  theme: "light" | "dark";
  busy: boolean;
  authError: string;
  eventChoice: string;
  ticketInput: string;
  availableEvents?: readonly EventSummary[];
  availableEventIds?: readonly string[];
}>();

const mergedEventOptions = computed(() => {
  if (props.availableEvents?.length) {
    return props.availableEvents.map(ev => ({
      eventId: ev.eventId,
      label: ev.name,
      available: true,
    }));
  }
  return DEMO_EVENT_PRESETS.map(item => ({
    eventId: item.eventId,
    label: item.label,
    available: isEventReady(item.eventId),
  }));
});

function isEventReady(id: string) {
  if (props.availableEvents?.length) return props.availableEvents.some(e => e.eventId === id);
  return !props.availableEventIds?.length || props.availableEventIds.includes(id);
}
const hasUnavailablePresets = computed(() =>
  isDemoEnv && DEMO_EVENT_PRESETS.some((item) => !isEventReady(item.eventId)),
);

const emit = defineEmits<{
  "update:eventChoice": [value: string];
  "update:ticketInput": [value: string];
  toggleTheme: [];
  clearAuthError: [];
  enterAttendee: [options?: { preferredEventId?: string; query?: string }];
  connectStaff: [account: string, password: string];
}>();

const loginTab = ref<"attendee" | "staff">("attendee");
const account = ref("");
const password = ref("");
const showPassword = ref(false);
const eventPickerOpen = ref(false);

const selectedEventLabel = computed(() => {
  const hit = mergedEventOptions.value.find(item => item.eventId === props.eventChoice);
  return hit ? hit.label : mergedEventOptions.value[0]?.label ?? "请选择活动";
});

const eventActions = computed(() =>
  mergedEventOptions.value.map(item => ({
    name: item.available ? item.label : `${item.label}（暂未初始化）`,
    value: item.eventId,
    disabled: !item.available,
    color: item.eventId === props.eventChoice ? "#1989fa" : undefined,
  })),
);

function onSelectEvent(action: { value?: string; disabled?: boolean }) {
  if (action.value && !action.disabled) {
    emit("update:eventChoice", action.value);
  }
  eventPickerOpen.value = false;
}
</script>

<template>
  <main class="h5-login" :class="{ 'is-dark': props.theme === 'dark' }">
    <div class="login-card">
      <header class="login-head">
        <div class="badge-row">
          <VanTag type="primary" plain round class="login-badge">H5 现场排座导览</VanTag>
          <VanButton
            size="small"
            class="icon-btn"
            aria-label="切换浅色或深色主题"
            title="切换浅色/深色风格"
            @click="emit('toggleTheme')"
          >
            ◐
          </VanButton>
        </div>
        <h1>{{ loginTab === "attendee" ? "查找我的座位" : "现场排座协调台" }}</h1>
        <p>
          {{
            loginTab === "attendee"
              ? "选择活动并输入您的姓名或票号，立即定位席位、同部门同行伙伴与入场路线。"
              : "现场工作人员可切换发布态与方案态，进行指派、换座、锁座微调与版本发布。"
          }}
        </p>
      </header>

      <VanTabs
        v-model:active="loginTab"
        type="card"
        class="login-tabs-van"
        aria-label="选择身份入口"
        @change="emit('clearAuthError')"
      >
        <VanTab name="attendee" title="普通参会人查座" />
        <VanTab name="staff" title="工作人员 / 管理员" />
      </VanTabs>

      <!-- 普通参会人查座表单 -->
      <form
        v-if="loginTab === 'attendee'"
        class="login-form"
        @submit.prevent="emit('enterAttendee')"
      >
        <VanField
          id="att-event"
          :model-value="selectedEventLabel"
          label="会场案例"
          placeholder="请选择活动"
          readonly
          is-link
          :disabled="busy"
          class="van-field-boxed"
          @click="!busy && (eventPickerOpen = true)"
        />
        <VanActionSheet
          v-model:show="eventPickerOpen"
          :actions="eventActions"
          title="选择会场案例"
          cancel-text="取消"
          close-on-click-action
          teleport="body"
          @select="onSelectEvent"
        />

        <VanField
          id="att-query"
          :model-value="props.ticketInput"
          label="查座信息"
          maxlength="80"
          placeholder="输入姓名、票号或席号（可留空）"
          clearable
          :disabled="busy"
          class="van-field-boxed"
          @update:model-value="emit('update:ticketInput', $event)"
        />

        <p v-if="authError" class="login-error" role="alert">{{ authError }}</p>
        <VanButton native-type="submit" type="primary" block round :loading="busy" :disabled="busy">
          {{ busy ? "正在加载会场…" : "进入查看我的座位" }}
        </VanButton>

        <div v-if="isDemoEnv" class="quick-demo-box">
          <span>一键快速体验演示场景：</span>
          <div class="quick-demo-btns">
            <button
              v-for="ev in mergedEventOptions.filter(i => i.available).slice(0, 2)"
              :key="ev.eventId"
              type="button"
              class="demo-chip"
              :disabled="busy"
              @click="emit('enterAttendee', { preferredEventId: ev.eventId, query: '张伟' })"
            >
              ✨ {{ ev.label.slice(0, 12) }} · 张伟(消歧)
            </button>
          </div>
          <small v-if="hasUnavailablePresets" class="demo-unavailable-hint">
            未显示的案例需先在 PC 管理端初始化并发布 H5 查座版。
          </small>
        </div>

        <p class="demo-disclaimer">
          参会嘉宾仅可查看已发布的正式座位与入场路线，无法修改任何排座数据。
        </p>
      </form>

      <!-- 工作人员 / 管理员入口 -->
      <form v-else class="login-form" @submit.prevent="emit('connectStaff', account, password)">
        <VanField
          id="h5-account"
          v-model="account"
          label="工作人员账号"
          autocomplete="username"
          placeholder="请输入工作人员账号"
          clearable
          :disabled="busy"
          class="van-field-boxed"
        />
        <VanField
          id="h5-password"
          v-model="password"
          label="登录密码"
          :type="showPassword ? 'text' : 'password'"
          :right-icon="showPassword ? 'eye-o' : 'closed-eye'"
          autocomplete="current-password"
          placeholder="请输入登录密码"
          clearable
          :disabled="busy"
          class="van-field-boxed"
          @click-right-icon="showPassword = !showPassword"
        />
        <p v-if="authError" class="login-error" role="alert">{{ authError }}</p>
        <VanButton native-type="submit" type="primary" block round :loading="busy" :disabled="busy || !account.trim() || !password">
          {{ busy ? "连接中…" : "登录现场工作台" }}
        </VanButton>
        <div v-if="isDemoEnv" class="quick-demo-btns">
          <button
            type="button"
            class="demo-chip"
            :disabled="busy"
            @click="account = 'editor'; password = 'editor-local'"
          >
            填入协调员 (editor)
          </button>
          <button
            type="button"
            class="demo-chip"
            :disabled="busy"
            @click="account = 'viewer'; password = 'viewer-local'"
          >
            填入只读 (viewer)
          </button>
        </div>
      </form>
    </div>
  </main>
</template>

<style scoped>
.h5-login {
  height: 100%;
  overflow: auto;
  display: grid;
  place-items: center;
  padding: 16px;
}

.login-card {
  width: 100%;
  max-width: 420px;
  box-sizing: border-box;
  display: grid;
  gap: 12px;
  padding: 18px;
  border-radius: 16px;
  border: 1px solid #dbe4f2;
  background: #ffffff;
  box-shadow: 0 14px 36px rgba(15, 23, 42, 0.08);
}

@media (max-width: 639px) {
  .h5-login {
    align-items: flex-start;
    padding: calc(12px + env(safe-area-inset-top, 0px)) 12px calc(16px + env(safe-area-inset-bottom, 0px));
  }
}
.login-badge {
  padding: 4px 10px;
  font-weight: 600;
}

@media (max-width: 360px) {
  .h5-login {
    padding: 8px;
  }
  .login-card {
    gap: 8px;
    padding: 12px;
    border-radius: 12px;
  }
}

.h5-login.is-dark .login-card {
  background: #171b24;
  border-color: #2a3040;
}

.badge-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.login-head .badge {
  display: inline-block;
  padding: 3px 9px;
  border-radius: 999px;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 11px;
  font-weight: 600;
}

.icon-btn {
  border: 1px solid #dbe4f2;
  background: #ffffff;
  color: #334155;
  border-radius: 8px;
  width: 34px;
  height: 34px;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
}

.h5-login.is-dark .icon-btn {
  background: #232938;
  border-color: #333c4f;
  color: #e2e8f0;
}

.login-head h1 {
  margin: 8px 0 4px;
  font-size: 20px;
}

.login-head p {
  margin: 0;
  font-size: 12px;
  color: #475569;
  line-height: 1.5;
}

.h5-login.is-dark .login-head h1 {
  color: #f1f5f9;
}

.h5-login.is-dark .login-head p {
  color: #94a3b8;
}

.login-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 3px;
  border-radius: 11px;
  background: #f1f5fa;
}

.h5-login.is-dark .login-head .badge {
  background: rgba(59, 130, 246, 0.18);
  color: #93c5fd;
}

.h5-login.is-dark .login-tabs {
  background: #0e1320;
}

.login-tabs button {
  border: 0;
  border-radius: 8px;
  min-height: 38px;
  padding: 7px 10px;
  font-size: 13px;
  color: #475569;
  background: transparent;
  cursor: pointer;
}

.h5-login.is-dark .login-tabs button {
  color: #94a3b8;
}

.login-tabs button[aria-pressed="true"] {
  background: #ffffff;
  color: #1d4ed8;
  font-weight: 600;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
}

.h5-login.is-dark .login-tabs button[aria-pressed="true"] {
  background: #232938;
  color: #60a5fa;
}

.h5-login.is-dark :deep(.el-button--primary.is-disabled),
.h5-login.is-dark :deep(.el-button--primary.is-disabled:hover) {
  background: #1e293b;
  border-color: #334155;
  color: #64748b;
  opacity: 0.72;
}

.login-tabs-van {
  --van-tabs-card-height: 36px;
  --van-tab-font-size: 13px;
}
.login-tabs-van :deep(.van-tabs__wrap) {
  margin: 0;
}
.login-tabs-van :deep(.van-tabs__nav--card) {
  margin: 0;
  border-radius: 10px;
  overflow: hidden;
}
.van-field-boxed {
  border: 1px solid var(--van-border-color, #dbe4f2);
  border-radius: 10px;
  padding: 9px 12px;
  --van-field-label-width: 6.2em;
}
.login-form {
  display: grid;
  gap: 10px;
}

.login-form label {
  margin: 0;
  font-size: 12px;
  color: #334155;
  font-weight: 600;
}

.h5-login.is-dark .login-form label {
  color: #cbd5e1;
}

.login-error {
  margin: 0;
  font-size: 12px;
  color: #dc2626;
}
.h5-login.is-dark .login-error {
  color: #f87171;
}

.quick-demo-box {
  display: grid;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px dashed #e2e8f0;
  font-size: 11px;
  color: #64748b;
}

.quick-demo-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.demo-chip {
  border: 1px solid #dbe4f2;
  background: #f8fafc;
  color: #1e293b;
  border-radius: 999px;
  min-height: 32px;
  padding: 5px 11px;
  font-size: 12px;
  cursor: pointer;
}

.demo-chip:hover:not(:disabled) {
  border-color: #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
}

.demo-chip:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.demo-unavailable-hint {
  font-size: 11px;
  color: #64748b;
  line-height: 1.4;
}

.h5-login.is-dark .demo-unavailable-hint {
  color: #94a3b8;
}

.h5-login.is-dark .demo-chip {
  background: #232938;
  border-color: #333c4f;
  color: #e2e8f0;
}

.h5-login.is-dark .demo-chip:disabled {
  background: #131823;
  border-color: #232938;
  color: #52617b;
  opacity: 0.52;
}

.h5-login.is-dark .quick-demo-box {
  border-top-color: #2a3040;
  color: #94a3b8;
}

.demo-disclaimer {
  margin: 2px 0 0;
  font-size: 11px;
  color: #64748b;
  line-height: 1.45;
}
</style>
