import { onScopeDispose, ref, shallowRef, watch } from 'vue';
import { VenueHttpError, type venueDraftApi } from './venue-draft-api';
import type { HistoryCheckpoint, HistoryDirection, HistoryPage } from './venue-history';

/**
 * 历史列表只依赖只读分页端口；凭据留在会话客户端闭包。
 */
type HistoryApi = Pick<ReturnType<typeof venueDraftApi>, 'historyPage'>;

/**
 * 同一列表绑定活动、草稿与确认修订，不绑定渲染对象或展示编号。
 */
export type HistoryScope = Readonly<{ eventId: string; draftId: string; revision: number }>;

/**
 * 列表与业务命令分离：关闭或迟到响应只影响本地展示，恢复仍走核心命令/查回。
 */
export function useVenueHistory(deps: {
  api: () => HistoryApi | undefined;
  scope: () => HistoryScope | undefined;
  blocked: () => string;
  restore: (direction: HistoryDirection, item: HistoryCheckpoint, revision: number) => Promise<void>;
}) {
  /**
   * 受控弹层可见性；关闭立即使在途读取失效。
   */
  const visible = ref(false);
  /**
   * 两方向页面顺序由服务端确定，前端只按稳定操作身份合并分页。
   */
  const undo = shallowRef<readonly HistoryCheckpoint[]>([]);
  const redo = shallowRef<readonly HistoryCheckpoint[]>([]);
  /**
   * 分页标记是服务端不透明字符串，不能当作业务修订或目标身份。
   */
  const nextUndo = ref<string | null>(null);
  const nextRedo = ref<string | null>(null);
  /**
   * 一次只读取一批；旧请求结束不能解除新请求的loading。
   */
  const loading = ref(false);
  const error = ref('');
  /**
   * 过期页可以继续阅读错误，但旧检查点不得再执行；由宿主提供显式加载最新修订入口。
   */
  const stale = ref(false);
  /**
   * 请求代次与已载入基线共同阻止跨草稿、跨修订及关闭后的迟到响应。
   */
  let generation = 0;
  let loadedScope = '';

  /**
   * 只在本地比较稳定上下文，不把JSON键上传或当作业务身份。
   */
  function key(scope = deps.scope()) {
    return scope ? JSON.stringify([scope.eventId, scope.draftId, scope.revision]) : '';
  }

  /**
   * 关闭不改变草稿或输入；正在读取的页面不再有权回写。
   */
  function close() { visible.value = false; generation++; loading.value = false; }

  /**
   * 上下文变化清除列表缓存，避免旧条目在新草稿中短暂可点击。
   */
  function invalidate() {
    close(); loadedScope = ''; undo.value = []; redo.value = [];
    nextUndo.value = nextRedo.value = null; error.value = ''; stale.value = false;
  }
  watch(() => key(), invalidate, { flush: 'sync' });
  watch(deps.blocked, reason => { if (reason) close(); }, { flush: 'sync' });
  onScopeDispose(close);

  /**
   * 页面只接受原请求方向和修订；读到更新状态时也不擅自覆盖编辑器输入。
   */
  function validate(page: HistoryPage, scope: HistoryScope, direction: HistoryDirection) {
    if (page.revision !== scope.revision || page.direction !== direction) {
      stale.value = true;
      throw new Error('历史列表已过期，请重新加载草稿后再读取。');
    }
  }

  /**
   * 首次双向读取必须一起成功；任一失败都不留下半套可执行检查点。
   */
  async function refresh() {
    const scope = deps.scope(), api = deps.api();
    if (!visible.value || !scope || !api || loading.value) return;
    const request = ++generation, expected = key(scope);
    loading.value = true; error.value = ''; stale.value = false; loadedScope = '';
    undo.value = []; redo.value = []; nextUndo.value = nextRedo.value = null;
    try {
      const [back, forward] = await Promise.all([
        api.historyPage(scope.eventId, scope.draftId, scope.revision, 'UNDO'),
        api.historyPage(scope.eventId, scope.draftId, scope.revision, 'REDO'),
      ]);
      if (request !== generation || !visible.value || key() !== expected) return;
      validate(back, scope, 'UNDO'); validate(forward, scope, 'REDO');
      undo.value = back.items; redo.value = forward.items;
      nextUndo.value = back.nextBoundary; nextRedo.value = forward.nextBoundary; loadedScope = expected;
    } catch (cause) {
      if (request === generation) {
        if (cause instanceof VenueHttpError && cause.status === 409) stale.value = true;
        error.value = cause instanceof Error ? cause.message : '无法读取历史，请重试。';
      }
    } finally { if (request === generation) loading.value = false; }
  }

  /**
   * 只追加请求方向，保留另一方向已加载页；分页不发业务命令。
   */
  async function more(direction: HistoryDirection) {
    const scope = deps.scope(), api = deps.api();
    const boundary = direction === 'UNDO' ? nextUndo.value : nextRedo.value;
    if (!visible.value || !scope || !api || loading.value || boundary === null || key(scope) !== loadedScope) return;
    const request = ++generation, expected = loadedScope;
    loading.value = true; error.value = '';
    try {
      const page = await api.historyPage(scope.eventId, scope.draftId, scope.revision, direction, boundary);
      if (request !== generation || !visible.value || key() !== expected) return;
      validate(page, scope, direction);
      if (page.nextBoundary === boundary) throw new Error('历史分页没有推进，请重新读取。');
      const items = direction === 'UNDO' ? undo : redo;
      items.value = [...new Map([...items.value, ...page.items].map(item => [item.commandId, item])).values()];
      if (direction === 'UNDO') nextUndo.value = page.nextBoundary;
      else nextRedo.value = page.nextBoundary;
    } catch (cause) {
      if (request === generation) {
        if (cause instanceof VenueHttpError && cause.status === 409) stale.value = true;
        error.value = cause instanceof Error ? cause.message : '无法读取更多历史，请重试。';
      }
    } finally { if (request === generation) loading.value = false; }
  }

  /**
   * 只接受当前可见列表的原条目；关闭后再把冻结的目标交给核心命令。
   */
  async function select(direction: HistoryDirection, item: HistoryCheckpoint) {
    const scope = deps.scope();
    const items = direction === 'UNDO' ? undo.value : redo.value;
    if (!visible.value || loading.value || stale.value || deps.blocked() || !scope || key(scope) !== loadedScope || !items.includes(item)) return;
    close();
    await deps.restore(direction, item, scope.revision);
  }

  /**
   * 原生details的展开意图仍由父级管理，打开时读取一次当前历史。
   */
  function setVisible(value: boolean) {
    if (!value) { close(); return; }
    visible.value = true;
    void refresh();
  }
  return { visible, undo, redo, loading, error, stale, nextUndo, nextRedo, setVisible, close, refresh, more, select };
}
