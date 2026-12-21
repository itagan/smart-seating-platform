import { editorCommand } from '@itagan/venue-engine/interaction';
import { onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue';
import { isNudgeKey, type NudgeKey } from '../venue-keyboard';
import type { ObjectPose, VenueEntity } from './venue-draft-api';
import type { GestureBase } from './useVenuePointer';
import { projectNudge, type NudgeGhost, type NudgeStep } from './venue-nudge';

type Hold = GestureBase & {
  key: NudgeKey; step: NudgeStep; ticks: number; entities: readonly VenueEntity[];
  area: readonly number[];
};
type Options = {
  draftId: () => string | undefined; revision: () => number | undefined;
  editable: () => boolean; blocked: () => boolean;
  entities: () => readonly VenueEntity[]; selection: () => readonly string[];
  fits: (ghost: NudgeGhost) => boolean; reject: (message: string) => void;
  commit: (id: string, revision: number, pose: ObjectPose) => void;
  commitBatch: (base: GestureBase, ids: readonly string[], dx: number, dz: number) => void;
};

/**
 * 正式会场键盘手势的临时投影：按住只生成临时投影，松键复核上下文后交给已有单件/批量命令。
 * 捕获阶段处理取消，避免同一次 Ctrl+Z 或 Esc 又穿透到撤销/清空选择。
 * 焦点、窗口与布局变化均取消；晚到松键及取消后的自动重复键不能重新开始业务写入。
 */
export function useVenueKeyboardNudge(stage: Ref<HTMLElement | undefined>, options: Options) {
  let hold: Hold | undefined;
  const preview = shallowRef<(ReturnType<typeof projectNudge> & { issue: string; step: NudgeStep; ticks: number })>();
  function cancel() { hold = undefined; preview.value = undefined; }
  function area() {
    const box = stage.value?.getBoundingClientRect();
    return box ? [box.x, box.y, box.width, box.height, innerWidth, innerHeight, devicePixelRatio] : [];
  }
  function dialogVisible() {
    return Array.from(document.querySelectorAll('[role="dialog"]')).some(element =>
      element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
  }
  /**
   * 仅容器或真实物品图形焦点允许微调，工具按钮与文本输入使用自身按键。
   */
  function focused() {
    /*
     * 读取真实DOM焦点，工具按钮和输入框保留自身按键。
     */
    const active = document.activeElement;
    return !!stage.value && !!active && stage.value.contains(active) &&
      (active === stage.value || active.matches('[data-venue-entity][role="button"]')) && document.visibilityState === 'visible';
  }
  function stillCurrent(owner: Hold) {
    const ids = options.selection(), now = area();
    return options.editable() && !options.blocked() && focused() && !dialogVisible()
      && options.draftId() === owner.draftId && options.revision() === owner.revision
      && ids.length === owner.entities.length && owner.entities.every(entity => ids.includes(entity.entityId))
      && now.length === owner.area.length && now.every((value, index) => Math.abs(value - owner.area[index]!) < .01);
  }
  function projection(owner: Hold) {
    const value = projectNudge(owner.entities, owner.key, owner.step, owner.ticks);
    const locked = owner.entities.find(entity => entity.locked);
    const outside = value.ghosts.find(ghost => !options.fits(ghost));
    return { ...value, step: owner.step, ticks: owner.ticks,
      issue: locked ? `物品已锁定：${locked.name}` : outside ? `物品或座位超出房间：${outside.entity.name}` : '' };
  }
  function keydown(event: KeyboardEvent) {
    const command = editorCommand(event);
    if (hold && (command === 'cancel' || command === 'undo' || command === 'redo')) {
      cancel(); event.preventDefault(); event.stopPropagation(); return;
    }
    if (event.isComposing || event.defaultPrevented || !isNudgeKey(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!options.editable() || options.blocked() || !focused() || dialogVisible()) return;
    if (hold && hold.key !== event.key) { event.preventDefault(); return; }
    if (!hold) {
      if (event.repeat) return;
      const ids = options.selection(), draftId = options.draftId(), revision = options.revision();
      const entities = options.entities().filter(entity => ids.includes(entity.entityId));
      if (!draftId || revision === undefined || !entities.length || entities.length !== ids.length) return;
      const locked = entities.find(entity => entity.locked);
      if (locked) { event.preventDefault(); options.reject(`物品已锁定：${locked.name}`); return; }
      hold = { draftId, revision, entities: [...entities], key: event.key, step: event.shiftKey ? 1 : .1, ticks: 0, area: area() };
    }
    if (!stillCurrent(hold)) { cancel(); return; }
    hold = { ...hold, ticks: hold.ticks + 1 };
    preview.value = projection(hold);
    event.preventDefault(); event.stopPropagation();
  }
  function keyup(event: KeyboardEvent) {
    const owner = hold;
    if (!owner || event.key !== owner.key) return;
    const valid = stillCurrent(owner), value = projection(owner);
    cancel(); event.preventDefault(); event.stopPropagation();
    if (!valid) return;
    if (value.issue) { options.reject(value.issue); return; }
    // 每次有效松键只发一个意图，服务仍核对修订、权限、锁定与完整边界。
    if (owner.entities.length === 1) options.commit(owner.entities[0]!.entityId, owner.revision, value.ghosts[0]!.pose);
    else options.commitBatch({ draftId: owner.draftId, revision: owner.revision }, owner.entities.map(entity => entity.entityId), value.dx, value.dz);
  }
  const focusChanged = () => { if (hold && !focused()) cancel(); };
  watch([options.draftId, options.revision, options.editable, options.selection], cancel, { flush: 'sync' });
  onMounted(() => {
    window.addEventListener('keydown', keydown, true); window.addEventListener('keyup', keyup, true);
    window.addEventListener('blur', cancel); window.addEventListener('resize', cancel);
    window.addEventListener('pointerdown', cancel, true);
    document.addEventListener('focusin', focusChanged, true); document.addEventListener('visibilitychange', cancel);
  });
  onBeforeUnmount(() => {
    cancel();
    window.removeEventListener('keydown', keydown, true); window.removeEventListener('keyup', keyup, true);
    window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel);
    window.removeEventListener('pointerdown', cancel, true);
    document.removeEventListener('focusin', focusChanged, true); document.removeEventListener('visibilitychange', cancel);
  });
  return { preview, cancel };
}
