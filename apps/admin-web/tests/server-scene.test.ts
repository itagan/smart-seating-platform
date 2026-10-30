import { test, expect } from "vitest";
import golden from "../../../contracts/scene-golden.json";
import { preview, worldAnchors, type Document } from "../src/server-scene-core";
import { projectedSeats } from "../src/server-scene-adapter";
const document = golden as Document;
test("physical right-handed quarter turn, stable identity, assignments and serialization", () => {
  const before = JSON.stringify(document),
    state = { revision: 0, document };
  const next = preview(state, { x: 6, z: 5, rotationY: Math.PI / 2 });
  expect(worldAnchors(next)[0]).toEqual({ seatId: "seat-gold-1", x: 6, z: 4 });
  expect(projectedSeats(next)[0]).toMatchObject({
    id: "seat-gold-1",
    entityId: "table-gold-1",
    x: 600,
    y: 400,
    tableRotation: -90,
  });
  expect(next.assignments).toEqual(document.assignments);
  expect(JSON.stringify(document)).toBe(before);
  expect(JSON.parse(JSON.stringify(next))).toEqual(next);
});
test("uncalibrated legacy, locks, invalid poses and bounds cannot pass preview", () => {
  expect(() =>
    preview(
      {
        revision: 0,
        document: {
          ...document,
          calibration: { ...document.calibration, status: "UNCALIBRATED" },
        },
      },
      { x: 6, z: 5, rotationY: 0 },
    ),
  ).toThrow("未标定");
  for (const pose of [
    { x: 0, z: 4, rotationY: 0 },
    { x: NaN, z: 4, rotationY: 0 },
    { x: 6, z: 5, rotationY: 4 },
  ])
    expect(() => preview({ revision: 0, document }, pose)).toThrow();
  expect(() =>
    preview(
      {
        revision: 0,
        document: { ...document, entity: { ...document.entity, locked: true } },
      },
      { x: 6, z: 5, rotationY: 0 },
    ),
  ).toThrow("锁定");
});
