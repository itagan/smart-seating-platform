import { expect, test } from "vitest";
import { createVenueDemoApi } from "../src/venue/venue-demo-api";

test("演示命令以当前修订提交，重试返回同一回执，移动保留席位身份", async () => {
  const api = createVenueDemoApi();
  const [{ eventId }] = await api.events();
  const [{ draftId, revision }] = await api.drafts(eventId);
  const [preset] = await api.presets(eventId);
  const command = { eventId, draftId, commandId: "place", baseRevision: revision, placement: { preset, x: 6, z: 5 } };
  const placed = await api.commit(command);
  const [table] = placed.state.document.entities;
  expect(await api.commit(command)).toEqual(placed);
  expect(await api.lookup(command)).toEqual(placed);

  const move = { eventId, draftId, entityId: table.entityId, commandId: "move",
    baseRevision: revision, transform: { name: table.name, x: 9, z: 5, rotationY: 0 } };
  await expect(api.commit(move)).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
  await expect(api.commit({ ...move, baseRevision: placed.state.revision,
    transform: { ...move.transform, x: -10 } })).rejects.toMatchObject({ code: "INVALID_TRANSFORM" });
  expect(await api.load(eventId, draftId)).toEqual(placed.state);

  const moved = await api.commit({ ...move, baseRevision: placed.state.revision });
  expect(moved.state.document.entities).toEqual([{ ...table, x: 9 }]);
  expect((await createVenueDemoApi().load(eventId, draftId)).document.entities).toEqual([]);
  await expect(api.templates(eventId)).rejects.toMatchObject({ code: "DEMO_UNAVAILABLE" });
});
