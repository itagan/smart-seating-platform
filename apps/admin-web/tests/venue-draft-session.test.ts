import { afterEach, describe, expect, it, vi } from "vitest";
import { useVenueDraft } from "../src/venue/useVenueDraft";
import type { DraftState, ObjectPreset, RoomInput } from "../src/venue/venue-draft-api";
import { scopedComposable } from './scoped-composable';

const createSession = scopedComposable(useVenueDraft);

const eventId = "venue-event-a";
const room = (width = 18): RoomInput => ({
  name: "测试房间", width, depth: 12.5, height: 4.5,
  source: { kind: "USER_UNVERIFIED", detail: "合成测试输入" },
});
const state = (draftId: string, revision: number, width = 18): DraftState => ({
  draftId, revision,
  document: {
    schemaVersion: 2, sceneId: "scene-1", coordinateSystem: "Y_UP_METERS", origin: "NORTHWEST_FLOOR",
    room: { roomId: "room-1", ...room(width) }, entities: [], features: [],
  },
});
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const screen: ObjectPreset = { templateVersionId: 'screen-v1', kind: 'SCREEN', name: '大屏', width: 4,
  depth: 0.3, height: 2.5, slots: [] };

async function setup(canEdit = true, existing = false) {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(response([{ eventId, name: "测试活动", canEdit }]))
    .mockResolvedValueOnce(response(existing ? [{ draftId: "draft-1", revision: 1, roomName: "测试房间" }] : []));
  vi.stubGlobal("fetch", fetch);
  const session = createSession();
  await session.signIn("editor", "placeholder");
  await session.chooseEvent(eventId);
  return { fetch, session };
}

afterEach(() => vi.unstubAllGlobals());

describe("venue draft session", () => {
  it('canvas creation rejects an old pointer baseline and submits one frozen placement for a valid click', async () => {
    const { fetch, session } = await setup(true, true);
    fetch.mockResolvedValueOnce(response(state('draft-1', 1)));
    await session.openDraft('draft-1'); session.startPlacement(screen);
    await session.placeOnCanvas({ draftId: 'other', revision: 1 }, 5, 4);
    await session.placeOnCanvas({ draftId: 'draft-1', revision: 0 }, 5, 4);
    expect(fetch).toHaveBeenCalledTimes(3);
    await session.placeOnCanvas({ draftId: 'draft-1', revision: 1 }, 18, 4);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(session.candidate.value).toBeUndefined();
    fetch.mockResolvedValueOnce(response({ commandId: 'accepted', state: state('draft-1', 2) }));
    await session.placeOnCanvas({ draftId: 'draft-1', revision: 1 }, 5, 4);
    const sent = JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body));
    expect(sent).toMatchObject({ type: 'PlaceObject', baseRevision: 1, x: 5, z: 4, templateVersionId: screen.templateVersionId });
    expect(fetch).toHaveBeenCalledTimes(4); expect(session.editMode.value).toBeUndefined();
    expect(session.state.value?.revision).toBe(2);
  });

  it('unknown canvas creation keeps one command and does not accept another click', async () => {
    const { fetch, session } = await setup(true, true);
    fetch.mockResolvedValueOnce(response(state('draft-1', 1)));
    await session.openDraft('draft-1'); session.setContinuousPlacement(true); session.startPlacement(screen);
    fetch.mockRejectedValueOnce(new TypeError('lost response'));
    await session.placeOnCanvas({ draftId: 'draft-1', revision: 1 }, 5, 4);
    const pending = session.candidate.value;
    expect(session.phase.value).toBe('unknown');
    await session.placeOnCanvas({ draftId: 'draft-1', revision: 1 }, 10, 8);
    expect(fetch).toHaveBeenCalledTimes(4); expect(session.candidate.value).toBe(pending);
    expect(session.placementCandidate.value?.x).toBe(5);
  });

  it.each(['commit', 'lookup', 'retry'] as const)('continuous placement waits for %s acknowledgement, then requires a fresh point', async path => {
    const { fetch, session } = await setup(true, true);
    fetch.mockResolvedValueOnce(response(state('draft-1', 1)));
    await session.openDraft('draft-1');
    session.setContinuousPlacement(true); session.startPlacement(screen);
    session.locatePlacement(5, 4); session.preview();
    const pending = session.candidate.value!;
    session.setContinuousPlacement(false);
    expect(session.continuousPlacement.value).toBe(true);
    const reply = { commandId: pending.commandId, state: state('draft-1', 2) };
    if (path === 'commit') fetch.mockResolvedValueOnce(response(reply));
    else fetch.mockRejectedValueOnce(new TypeError('lost reply'));
    await session.submit();
    if (path !== 'commit') {
      session.cancelEdit(); session.setContinuousPlacement(false);
      expect(session.phase.value).toBe('unknown');
      expect(session.candidate.value).toBe(pending);
      expect(session.continuousPlacement.value).toBe(true);
      fetch.mockResolvedValueOnce(response(reply));
      if (path === 'lookup') await session.lookup(); else await session.submit();
      if (path === 'retry') expect(fetch.mock.calls.at(-1)?.[1]?.body).toBe(fetch.mock.calls.at(-2)?.[1]?.body);
    }
    expect(session.state.value?.revision).toBe(2);
    expect(session.editMode.value).toBe('place');
    expect(session.candidate.value).toBeUndefined();
    expect(session.canPreview.value).toBe(false);
    expect(Number.isNaN(session.placement.value?.x)).toBe(true);
    expect(Number.isNaN(session.placement.value?.z)).toBe(true);
    const count = fetch.mock.calls.length;
    session.preview(); expect(fetch).toHaveBeenCalledTimes(count);
    session.locatePlacement(10, 8); session.preview();
    expect(session.candidate.value?.commandId).not.toBe(pending.commandId);
    expect(session.candidate.value?.baseRevision).toBe(2);
    expect(session.placementCandidate.value?.x).toBe(10);
    session.cancelPreview(); session.cancelEdit();
    expect(session.editMode.value).toBeUndefined();
    expect(session.state.value?.revision).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(count);
  });

  it('continuous preference stays local, can be disabled before preview and resets at a draft boundary', async () => {
    const { fetch, session } = await setup(true, true);
    fetch.mockResolvedValueOnce(response(state('draft-1', 1)));
    await session.openDraft('draft-1');
    session.setContinuousPlacement(true); session.startPlacement(screen); session.setContinuousPlacement(false);
    session.preview();
    const pending = session.candidate.value!;
    fetch.mockResolvedValueOnce(response({ commandId: pending.commandId, state: state('draft-1', 2) }));
    await session.submit();
    expect(session.editMode.value).toBeUndefined();
    expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).not.toHaveProperty('continuousPlacement');
    session.setContinuousPlacement(true);
    fetch.mockResolvedValueOnce(response(state('draft-2', 1)));
    await session.openDraft('draft-2');
    expect(session.continuousPlacement.value).toBe(false);
  });

  it("copies candidate input without writing and supports explicit cancellation", async () => {
    const { fetch, session } = await setup();
    session.start("create");
    session.form.value.width = 17;
    session.preview();
    session.form.value.width = 19;
    expect(session.roomCandidate.value?.width).toBe(17);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(session.state.value).toBeUndefined();
    session.cancelPreview();
    expect(session.candidate.value).toBeUndefined();
    expect(session.form.value.width).toBe(19);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the same frozen request after a lost response and does not treat lookup 404 as failure", async () => {
    const { fetch, session } = await setup();
    session.start("create");
    session.preview();
    const pending = session.candidate.value!;
    fetch.mockRejectedValueOnce(new TypeError("connection lost"))
      .mockResolvedValueOnce(response({ code: "COMMAND_NOT_FOUND" }, 404))
      .mockResolvedValueOnce(response({ commandId: pending.commandId, state: state(pending.draftId, 1) }, 201));
    await session.submit();
    expect(session.phase.value).toBe("unknown");
    session.cancelEdit();
    expect(session.candidate.value).toBe(pending);
    await session.lookup();
    expect(session.phase.value).toBe("unknown");
    expect(session.state.value).toBeUndefined();
    await session.submit();
    const firstPost = fetch.mock.calls[2]?.[1];
    const replay = fetch.mock.calls[4]?.[1];
    expect(replay?.body).toEqual(firstPost?.body);
    expect(replay?.headers).toEqual(firstPost?.headers);
    expect(session.state.value?.revision).toBe(1);
    expect(session.editMode.value).toBeUndefined();
  });

  it("preserves the conflicting form, then requires an explicit preview against the new revision", async () => {
    const { fetch, session } = await setup(true, true);
    fetch.mockResolvedValueOnce(response(state("draft-1", 1)));
    await session.openDraft("draft-1");
    session.start("configure");
    session.form.value.width = 19;
    fetch.mockResolvedValueOnce(response({ baseRevision: 1, room: room(19), objectCount: 0, seatCount: 0, featureCount: 0 }));
    await session.preview();
    expect(session.candidate.value?.baseRevision).toBe(1);
    fetch.mockResolvedValueOnce(response({ code: "REVISION_CONFLICT", message: "旧修订" }, 409))
      .mockResolvedValueOnce(response(state("draft-1", 2, 20)));
    await session.submit();
    expect(session.phase.value).toBe("conflict");
    expect(session.form.value.width).toBe(19);
    await session.preview();
    expect(session.candidate.value).toBeUndefined();
    await session.reloadForReview();
    expect(session.state.value?.document.room.width).toBe(20);
    expect(session.form.value.width).toBe(19);
    expect(session.candidate.value).toBeUndefined();
    fetch.mockResolvedValueOnce(response({ baseRevision: 2, room: room(19), objectCount: 0, seatCount: 0, featureCount: 0 }));
    await session.preview();
    expect(session.candidate.value?.baseRevision).toBe(2);
  });

  it("does not offer local preview or writes to a read-only member", async () => {
    const { fetch, session } = await setup(false, true);
    session.start("create");
    session.preview();
    await session.submit();
    expect(session.editMode.value).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("keeps spatial input after a failed read and rechecks an explicit new revision after conflict", async () => {
    const { fetch, session } = await setup(true, true);
    fetch.mockResolvedValueOnce(response(state("draft-1", 1)));
    await session.openDraft("draft-1");
    session.features.start(true);
    session.features.form.value = { ...session.features.form.value, name: "入口", kind: "ENTRANCE",
      x: 0.5, z: 6, width: 1, depth: 2, sourceDetail: "场务录入，待核验" };
    fetch.mockRejectedValueOnce(new TypeError("connection lost"));
    await session.features.compare();
    expect(session.phase.value).toBe("ready");
    expect(session.candidate.value).toBeUndefined();
    expect(session.features.form.value.x).toBe(0.5);
    fetch.mockResolvedValueOnce(response({ code: "REVISION_CONFLICT", message: "旧修订" }, 409));
    await session.features.compare();
    expect(session.phase.value).toBe("conflict");
    expect(session.candidate.value).toBeUndefined();
    fetch.mockResolvedValueOnce(response(state("draft-1", 2)));
    await session.reloadForReview();
    expect(session.features.form.value.sourceDetail).toBe("场务录入，待核验");
    expect(session.candidate.value).toBeUndefined();
    const feature = { kind: "ENTRANCE", name: "入口", x: 0.5, z: 6, width: 1, depth: 2,
      source: { kind: "USER_UNVERIFIED", detail: "场务录入，待核验" }, channelThreshold: null };
    fetch.mockResolvedValueOnce(response({ baseRevision: 2, type: "CreateSpaceFeature", featureId: null,
      feature, beforeCount: 0, afterCount: 1, objectCount: 0, seatCount: 0 }));
    await session.features.compare();
    expect(session.candidate.value?.baseRevision).toBe(2);
    session.features.form.value.x = 1;
    expect(session.candidate.value && "spaceFeature" in session.candidate.value
      && "feature" in session.candidate.value.spaceFeature && session.candidate.value.spaceFeature.feature.x).toBe(0.5);
    expect(session.state.value?.document.features).toEqual([]);
  });

  it("retains the report request after a lost response and marks its original revision stale", async () => {
    const { fetch, session } = await setup(true, true);
    fetch.mockResolvedValueOnce(response(state("draft-1", 1)));
    await session.openDraft("draft-1");
    fetch.mockRejectedValueOnce(new TypeError("connection lost"));
    await session.spatial.run();
    expect(session.spatial.phase.value).toBe("unknown");
    expect(session.phase.value).toBe("ready");
    const request = fetch.mock.calls.at(-1)?.[1];
    fetch.mockResolvedValueOnce(response(state("draft-1", 2)));
    await session.openDraft("draft-1");
    fetch.mockResolvedValueOnce(response({ currentRevision: 2, report: { reportId: "original", baseRevision: 1, issues: [] } }));
    await session.spatial.run(true);
    expect(fetch.mock.calls.at(-1)?.[1]?.body).toBe(request?.body);
    expect(session.spatial.stale.value).toBe(true);
    expect(session.state.value?.revision).toBe(2);
  });

  it("does not call a report current when the server has a newer draft than this page", async () => {
    const { fetch, session } = await setup(true, true);
    fetch.mockResolvedValueOnce(response(state("draft-1", 1)));
    await session.openDraft("draft-1");
    fetch.mockResolvedValueOnce(response({ currentRevision: 2, report: { reportId: "old", baseRevision: 1, issues: [] } }));
    await session.spatial.load();
    expect(session.spatial.phase.value).toBe("conflict");
    expect(session.spatial.revision.value).toBe(2);
    expect(session.spatial.stale.value).toBe(true);
    fetch.mockResolvedValueOnce(response(state("draft-1", 2)))
      .mockResolvedValueOnce(response({ currentRevision: 2, report: { reportId: "old", baseRevision: 1, issues: [] } }));
    await session.spatial.reload();
    expect(session.state.value?.revision).toBe(2);
    expect(session.spatial.phase.value).toBe("ready");
    expect(session.spatial.stale.value).toBe(true);
  });

  it("includes legacy template spatial geometry in a creation candidate without allocating feature identities", async () => {
    const { fetch, session } = await setup();
    const version = { templateId: "legacy", version: 1, kind: "ROOM", name: "旧模板", sourceRevision: 1,
      objectCount: 0, seatCount: 0, featureCount: 1 };
    const feature = { key: "template-local-area", kind: "ZONE", name: "原分区", x: 4, z: 4, width: 2, depth: 2,
      sourceKind: "SYNTHETIC", channelThreshold: null };
    fetch.mockResolvedValueOnce(response([{ templateId: "legacy", kind: "ROOM", name: "旧模板", latestVersion: 1 }]))
      .mockResolvedValueOnce(response({ version, snapshot: { schemaVersion: 1, kind: "ROOM",
        room: { name: "旧模板", width: 18, depth: 12.5, height: 4.5, sourceKind: "SYNTHETIC" }, objects: [], features: [feature] } }));
    await session.templates.open();
    await session.templates.select("legacy", 1);
    session.useTemplate("活动草稿");
    expect(session.templateRoomCandidate.value?.features).toEqual([feature]);
    expect(session.templateRoomCandidate.value?.features[0]).not.toHaveProperty("featureId");
    expect(session.state.value).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});

it('空账号重新检查时只加载当次登录的成员关系，保留服务端只读权限', async () => {
  let finish!: (value: Response) => void;
  const late = new Promise<Response>(resolve => { finish = resolve; });
  const joined = [{eventId, name:'加入的活动', canEdit:false}];
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(response([]))
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce(response([]))
    .mockResolvedValueOnce(response(joined));
  vi.stubGlobal('fetch',fetch);
  const session = createSession();
  await session.signIn('first','placeholder');
  const old = session.refreshEmptyAccount();
  session.signOut();
  await session.signIn('second','placeholder');
  finish(response([{eventId:'old',name:'前一账号',canEdit:true}]));
  await old;
  expect(session.events.value).toEqual([]);
  await session.refreshEmptyAccount();
  expect(session.events.value).toEqual(joined);
  expect(session.event.value).toBeUndefined();
  await session.refreshEmptyAccount();
  expect(fetch).toHaveBeenCalledTimes(4);
});
