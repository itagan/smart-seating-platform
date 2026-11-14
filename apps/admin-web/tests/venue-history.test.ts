import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref, shallowRef, type EffectScope } from 'vue';
import { useVenueHistory, type HistoryScope } from '../src/venue/useVenueHistory';
import { VenueHttpError } from '../src/venue/venue-draft-api';
import type { HistoryDirection, HistoryPage } from '../src/venue/venue-history';

const scopes: EffectScope[] = [];
afterEach(() => { scopes.splice(0).forEach(scope => scope.stop()); });
const page = (direction: HistoryDirection, id = '', nextBoundary: string | null = null): HistoryPage => ({
  revision: 4, direction, items: id ? [{ commandId: id, label: id, steps: 1 }] : [], nextBoundary,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));
function setup() {
  const scope = shallowRef<HistoryScope | undefined>({ eventId: 'a', draftId: 'first', revision: 4 });
  const blocked = ref('');
  const historyPage = vi.fn(async (_event: string, _draft: string, _revision: number, direction: HistoryDirection, _boundary?: string) => page(direction));
  const restore = vi.fn(async () => {});
  const owner = effectScope(); scopes.push(owner);
  const history = owner.run(() => useVenueHistory({ api: () => ({ historyPage }), scope: () => scope.value,
    blocked: () => blocked.value, restore }))!;
  return { scope, blocked, historyPage, restore, history, owner };
}

describe('confirmed history timeline', () => {
  it('does not expose a partial executable list when one direction fails', async () => {
    const task = setup();
    task.historyPage.mockImplementation(async (_e, _d, _r, direction) => {
      if (direction === 'REDO') throw new VenueHttpError(503, 'FAILED', '读取失败');
      return page(direction, 'undo');
    });
    task.history.setVisible(true); await settle();
    expect(task.history.undo.value).toEqual([]);
    expect(task.history.redo.value).toEqual([]);
    expect(task.history.error.value).toBe('读取失败');
    expect(task.restore).not.toHaveBeenCalled();
  });

  it('old requests cannot populate another draft or clear its loading indicator', async () => {
    const task = setup();
    const oldUndo = deferred<HistoryPage>(), oldRedo = deferred<HistoryPage>();
    const newUndo = deferred<HistoryPage>(), newRedo = deferred<HistoryPage>();
    task.historyPage.mockImplementation((_e, draft, _r, direction) => draft === 'first'
      ? direction === 'UNDO' ? oldUndo.promise : oldRedo.promise
      : direction === 'UNDO' ? newUndo.promise : newRedo.promise);
    task.history.setVisible(true);
    task.scope.value = { eventId: 'a', draftId: 'second', revision: 4 };
    expect(task.history.visible.value).toBe(false);
    task.history.setVisible(true);
    oldUndo.resolve(page('UNDO', 'old')); oldRedo.resolve(page('REDO'));
    await settle();
    expect(task.history.loading.value).toBe(true);
    expect(task.history.undo.value).toEqual([]);
    newUndo.resolve(page('UNDO', 'new')); newRedo.resolve(page('REDO'));
    await settle();
    expect(task.history.undo.value[0]?.commandId).toBe('new');
    expect(task.history.loading.value).toBe(false);
  });

  it('keeps opaque paging tokens, merges only that direction and freezes selected revision', async () => {
    const task = setup();
    task.historyPage.mockImplementation(async (_e, _d, _r, direction, boundary) => direction === 'REDO'
      ? page(direction, 'future') : boundary ? page(direction, 'older') : page(direction, 'near', '9007199254740993'));
    task.history.setVisible(true); await settle();
    await task.history.more('UNDO');
    expect(task.historyPage).toHaveBeenLastCalledWith('a', 'first', 4, 'UNDO', '9007199254740993');
    expect(task.history.undo.value.map(item => item.commandId)).toEqual(['near', 'older']);
    expect(task.history.redo.value[0]?.commandId).toBe('future');
    const target = task.history.undo.value[1]!;
    await task.history.select('UNDO', target);
    expect(task.restore).toHaveBeenCalledWith('UNDO', target, 4);
    expect(task.history.visible.value).toBe(false);
  });

  it('a stale page blocks retained rows instead of applying them to a newer draft', async () => {
    const task = setup();
    task.historyPage.mockImplementation(async (_e, _d, _r, direction, boundary) => {
      if (boundary) throw new VenueHttpError(409, 'REVISION_CONFLICT', '草稿已变化');
      return page(direction, direction === 'UNDO' ? 'old' : '', direction === 'UNDO' ? '1' : null);
    });
    task.history.setVisible(true); await settle();
    const old = task.history.undo.value[0]!;
    await task.history.more('UNDO');
    expect(task.history.stale.value).toBe(true);
    expect(task.history.undo.value).toHaveLength(1);
    await task.history.select('UNDO', old);
    expect(task.restore).not.toHaveBeenCalled();
  });

  it('read-only users can read but dirty input and copied row objects cannot dispatch restore', async () => {
    const task = setup();
    task.blocked.value = '只读';
    task.historyPage.mockImplementation(async (_e, _d, _r, direction) => page(direction, direction === 'UNDO' ? 'row' : ''));
    task.history.setVisible(true); await settle();
    const row = task.history.undo.value[0]!;
    await task.history.select('UNDO', row);
    expect(task.history.visible.value).toBe(true);
    task.blocked.value = '';
    await task.history.select('UNDO', { ...row });
    expect(task.restore).not.toHaveBeenCalled();
    task.blocked.value = '有未保存输入';
    expect(task.history.visible.value).toBe(false);
    await task.history.select('UNDO', row);
    expect(task.restore).not.toHaveBeenCalled();
  });

  it('closing or disposing invalidates in-flight responses without changing commands', async () => {
    const task = setup(), delayed = deferred<HistoryPage>();
    task.historyPage.mockImplementation((_e, _d, _r, direction) => direction === 'UNDO' ? delayed.promise : Promise.resolve(page(direction)));
    task.history.setVisible(true);
    task.owner.stop();
    delayed.resolve(page('UNDO', 'late')); await settle();
    expect(task.history.undo.value).toEqual([]);
    expect(task.history.loading.value).toBe(false);
    expect(task.restore).not.toHaveBeenCalled();
  });
});
