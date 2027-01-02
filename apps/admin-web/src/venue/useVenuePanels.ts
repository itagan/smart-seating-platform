import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

/**
 * 仅持有工作台会话布局，不接触草稿、表单或候选。
 * 专注模式临时隐藏两栏，退出时恢复进入前的独立开关，不靠重挂组件恢复输入。
 * 桌面窄屏（<=1100px）自动保持单侧展开互斥，确保画布始终拥有可编辑宽度。
 */
export function useVenuePanels() {
  const resources = ref(true);
  const inspector = ref(true);
  const focused = ref(false);
  const resourcesVisible = computed(() => resources.value && !focused.value);
  const inspectorVisible = computed(() => inspector.value && !focused.value);

  function isNarrow() {
    return typeof window !== 'undefined' && Math.min(window.innerWidth, document.documentElement.clientWidth) <= 1100;
  }

  function syncForNarrowViewport() {
    if (isNarrow() && resources.value && inspector.value) {
      resources.value = false;
    }
  }

  onMounted(() => {
    syncForNarrowViewport();
    window.addEventListener('resize', syncForNarrowViewport);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('resize', syncForNarrowViewport);
  });

  function toggle(side: 'resources' | 'inspector') {
    const preference = side === 'resources' ? resources : inspector;
    const next = focused.value ? true : !preference.value;
    preference.value = next;
    focused.value = false;
    if (next && isNarrow()) {
      const other = side === 'resources' ? inspector : resources;
      other.value = false;
    }
  }
  return { resourcesVisible, inspectorVisible, focused, toggle };
}
