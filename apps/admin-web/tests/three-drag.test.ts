import { describe, expect, it } from "vitest";
import {
  beginThreeDrag,
  finishThreeDrag,
  updateThreeDrag,
} from "../src/three-drag";
import {
  activeActivity,
  emptyTemplateWorkspace,
  replaceActiveScene,
} from "../src/template-core";
import { commitRoom, syntheticRoom } from "../src/room-core";
import { createObject } from "../src/room-objects";
import { commitVenueEdit, editFence } from "../src/venue-editing";

function workspace() {
  let w = emptyTemplateWorkspace();
  w = replaceActiveScene(
    w,
    commitRoom(
      activeActivity(w).scene,
      { type: "ConfigureRoom", baseRevision: 0, room: syntheticRoom("3d") },
      true,
    ),
  );
  return commitVenueEdit(
    w,
    editFence(w, {
      type: "CreateObject",
      baseRevision: activeActivity(w).scene.revision,
      object: createObject("圆桌", "table", 5, 5),
    }),
    true,
  );
}

describe("3D object drag fences", () => {
  it("keeps the start fence and rejects a release after scene or object changes", () => {
    const w = workspace(),
      state = activeActivity(w).scene,
      object = state.objects[0],
      drag = beginThreeDrag({
        pointerId: 7,
        ground: { x: 5.4, z: 5.3 },
        object,
        fence: {
          activityId: w.activeId,
          workspaceRevision: w.revision,
          revision: state.revision,
        },
      });
    const moved = updateThreeDrag(drag, 7, { x: 6.4, z: 5.3 })!;
    expect(moved.drag.currentX).toBe(6);

    const changed = commitVenueEdit(
      w,
      editFence(w, {
        type: "TransformObject",
        baseRevision: state.revision,
        entityId: "table",
        name: object.entity!.name,
        x: 8,
        z: 5,
        rotationY: object.entity!.rotationY,
      }),
      true,
    );
    const currentScene = activeActivity(changed).scene;
    const finished = finishThreeDrag(
      moved.drag,
      7,
      currentScene.objects[0],
      {
        activityId: changed.activeId,
        workspaceRevision: changed.revision,
        revision: currentScene.revision,
      },
      true,
      false,
    );
    expect(finished).toMatchObject({ status: "canceled", reason: "stale-fence" });
    expect("edit" in finished ? finished.edit : null).toBeNull();
  });

  it("emits one old-fence edit on a matched unchanged context and ignores other pointers or late releases", () => {
    const w = workspace(),
      object = activeActivity(w).scene.objects[0],
      fence = {
        activityId: w.activeId,
        workspaceRevision: w.revision,
        revision: activeActivity(w).scene.revision,
      },
      drag = beginThreeDrag({ pointerId: 7, ground: { x: 5, z: 5 }, object, fence }),
      moved = updateThreeDrag(drag, 7, { x: 6, z: 5 })!;
    expect(updateThreeDrag(moved.drag, 8, { x: 8, z: 5 })).toBeNull();
    const finished = finishThreeDrag(moved.drag, 7, object, fence, true, false);
    expect(finished).toMatchObject({ status: "preview" });
    if (finished.status !== "preview") throw Error("unreachable");
    expect(finished.edit.command).toMatchObject({
      type: "TransformObject",
      baseRevision: fence.revision,
      entityId: "table",
      x: 6,
      z: 5,
    });
    expect(finishThreeDrag(null, 7, object, fence, true, false)).toMatchObject({
      status: "ignored",
    });
  });

  it("cancels read-only, busy, locked, missing, or no-op releases without a command", () => {
    const w = workspace(),
      object = activeActivity(w).scene.objects[0],
      fence = {
        activityId: w.activeId,
        workspaceRevision: w.revision,
        revision: activeActivity(w).scene.revision,
      },
      drag = beginThreeDrag({ pointerId: 7, ground: { x: 5, z: 5 }, object, fence });
    expect(finishThreeDrag(drag, 7, object, fence, false, false)).toMatchObject({
      status: "canceled",
      reason: "read-only",
    });
    expect(finishThreeDrag(drag, 7, object, fence, true, true)).toMatchObject({
      status: "canceled",
      reason: "busy",
    });
    const locked = structuredClone(object);
    locked.entity!.locked = true;
    expect(finishThreeDrag(drag, 7, locked, fence, true, false)).toMatchObject({
      status: "canceled",
      reason: "locked",
    });
    expect(finishThreeDrag(drag, 7, undefined, fence, true, false)).toMatchObject({
      status: "canceled",
      reason: "missing",
    });
    expect(finishThreeDrag(drag, 7, object, fence, true, false)).toMatchObject({
      status: "noop",
    });
  });
});
