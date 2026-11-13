import { computed, ref } from 'vue';

/**
 * 仅持有工作台会话布局，不接触草稿、表单或候选。
 * 专注模式临时隐藏两栏，退出时恢复进入前的独立开关，不靠重挂组件恢复输入。
 */
export function useVenuePanels() {
  /**
   * 资源栏独立偏好；专注期间仍保留原值。
   */
  const resources = ref(true);
  /**
   * 属性栏独立偏好；候选的可达性由宿主额外保证。
   */
  const inspector = ref(true);
  /**
   * 临时全画布观察状态，不写入服务端文档。
   */
  const focused = ref(false);
  /**
   * 实际资源栏可见性；临时专注状态不覆盖独立偏好。
   */
  const resourcesVisible = computed(() => resources.value && !focused.value);
  /**
   * 实际属性栏可见性；确认候选由宿主单独保留可达入口。
   */
  const inspectorVisible = computed(() => inspector.value && !focused.value);

  /**
   * 专注时点击栏入口表示显式展开该栏并退出专注；另一栏恢复自己的原偏好。
   */
  function toggle(side: 'resources' | 'inspector') {
    /**
     * 仅选择对应的会话偏好，另一栏保持进入专注前的值。
     */
    const preference = side === 'resources' ? resources : inspector;
    preference.value = focused.value ? true : !preference.value;
    focused.value = false;
  }
  return { resourcesVisible, inspectorVisible, focused, toggle };
}
