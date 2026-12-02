import { nextTick, ref, watch, type ComputedRef, type Ref } from 'vue';

/**
 * 2D 画布对象右键上下文菜单状态与焦点导航：
 * 仅持有菜单位置和当前确认选择，确认修订、选择、投影或交互模式改变时关闭旧菜单，
 * 动作仍由插槽转发给工作台既有命令，菜单自身不提交命令。
 */
export function useVenueObjectContextMenu(options: {
  stage: Ref<HTMLElement | undefined>;
  canOpen: ComputedRef<boolean>;
  hasSlot: () => boolean;
  isBusy: () => boolean;
  revision: () => number | undefined;
  draftId: () => string | undefined;
  selectedIds: () => readonly string[] | undefined;
  viewBox: Ref<string>;
  objectAt: (event: MouseEvent) => string | undefined;
  emitSelect: (id: string) => void;
}) {
  const objectContext = ref<{ x: number; y: number; id: string }>();
  const objectContextRoot = ref<HTMLElement>();

  function closeObjectContext(restoreFocus = false) {
    if (!objectContext.value) return;
    objectContext.value = undefined;
    if (restoreFocus) options.stage.value?.focus({ preventScroll: true });
  }

  async function openObjectContext(event: MouseEvent) {
    if (!options.hasSlot()) return;
    event.preventDefault();
    closeObjectContext();
    if (!options.canOpen.value || options.isBusy()) return;
    const id = options.objectAt(event);
    const rect = options.stage.value?.getBoundingClientRect();
    if (!id || !rect) return;
    const rev = options.revision();
    const dId = options.draftId();
    if (!options.selectedIds()?.includes(id)) options.emitSelect(id);
    await nextTick();
    if (
      !options.canOpen.value
      || options.revision() !== rev
      || options.draftId() !== dId
      || !options.selectedIds()?.includes(id)
    ) {
      return;
    }
    objectContext.value = { id, x: event.clientX - rect.left, y: event.clientY - rect.top };
    await nextTick();
    const menu = objectContextRoot.value;
    if (!menu || objectContext.value?.id !== id) return;
    objectContext.value = {
      id,
      x: Math.max(4, Math.min(objectContext.value.x, rect.width - menu.offsetWidth - 4)),
      y: Math.max(4, Math.min(objectContext.value.y, rect.height - menu.offsetHeight - 4)),
    };
    menu.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  watch(
    [options.revision, options.draftId, options.selectedIds, options.canOpen, options.viewBox],
    () => closeObjectContext(),
  );

  watch(objectContext, (open, _, onCleanup) => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !objectContextRoot.value?.contains(event.target)) closeObjectContext();
    };
    document.addEventListener('pointerdown', outside, true);
    onCleanup(() => document.removeEventListener('pointerdown', outside, true));
  });

  function objectContextFocusout(event: FocusEvent) {
    if (event.relatedTarget instanceof Node && objectContextRoot.value?.contains(event.relatedTarget)) return;
    closeObjectContext();
  }

  function objectContextKey(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      closeObjectContext(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(objectContextRoot.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus({ preventScroll: true });
  }

  return {
    objectContext,
    objectContextRoot,
    openObjectContext,
    closeObjectContext,
    objectContextFocusout,
    objectContextKey,
  };
}
