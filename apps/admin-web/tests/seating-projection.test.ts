import { createSeatingSearch, findSeatingTargets, seatStatusLabel } from '../src/seating/seat-lookup';
import { describe, expect, it } from "vitest";
import { buildSeatingCsv } from "../src/seating/seating-export";
import { findTableLockTargets, groupSeatsByTable, planAutoAssignments, planTableAutoAssignments, planZoneAutoAssignments, projectSeatingState, summarizeDepartmentProgress, summarizeTableSeats } from "../src/seating/seating-projection";
import type { PlanState } from "../src/seating/seating-types";

function makePlan(): PlanState {
  return {
    planId: "plan-1",
    name: "主会场排座",
    draftId: "draft-1",
    draftRevision: 3,
    planRevision: 1,
    updatedAt: "2026-12-01T12:00:00Z",
    activeReleaseId: null,
    document: {
      schemaVersion: 2,
      sceneId: "scene-1",
      coordinateSystem: "Y_UP_METERS",
      origin: "NORTHWEST_FLOOR",
      room: {
        roomId: "room-1",
        name: "主厅",
        width: 20,
        depth: 12,
        height: 4,
        source: { kind: "SYNTHETIC", detail: "测试" },
      },
      features: [],
      entities: [
        {
          entityId: "tbl-1",
          templateVersionId: "tv-1",
          kind: "LONG_TABLE",
          name: "01号长桌",
          x: 10,
          z: 5,
          rotationY: Math.PI / 2,
          width: 2,
          depth: 0.8,
          height: 0.75,
          assetVersionId: null,
          locked: false,
          anchors: [
            { seatId: "s-1", anchorId: "a-1", slot: "A1", code: "01", x: 1, z: 0, locked: false },
            { seatId: "s-2", anchorId: "a-2", slot: "A2", code: "02", x: -1, z: 0, locked: false },
            { seatId: "s-3", anchorId: "a-3", slot: "A3", code: "03", x: 0, z: 1, locked: false },
          ],
        },
      ],
    },
    people: [
      { personId: "p-1", externalId: "E01", name: "张伟", department: "研发", title: "总监", vipLevel: "NONE", status: "CONFIRMED" },
      { personId: "p-2", externalId: "E02", name: "李敏", department: "高管", title: "VP", vipLevel: "VIP1", status: "CONFIRMED" },
      { personId: "p-3", externalId: "E03", name: "王强", department: "产品", title: "经理", vipLevel: "NONE", status: "CONFIRMED" },
    ],
    assignments: [{ seatId: "s-1", personId: "p-1", locked: false }],
    seatStates: [{ seatId: "s-2", locked: false, disabled: true }],
  };
}

describe("seating-projection", () => {
  it("按实体旋转角准确投影席位世界坐标并汇总状态计数", () => {
    const projection = projectSeatingState(makePlan());
    const s1 = projection.seatsById.get("s-1")!;
    // rotationY = +PI/2 时，cos=0, sin=1 -> x' = 10 + 0 = 10, z' = 5 - 1 = 4
    expect(s1.x).toBeCloseTo(10, 5);
    expect(s1.z).toBeCloseTo(4, 5);
    expect(s1.status).toBe("assigned");
    expect(s1.person?.name).toBe("张伟");

    expect(projection.seatsById.get("s-2")?.status).toBe("disabled");
    expect(projection.seatsById.get("s-3")?.status).toBe("available");
    expect(projection.counts).toEqual({
      totalSeats: 3,
      availableSeats: 1,
      assignedSeats: 1,
      lockedSeats: 0,
      disabledSeats: 1,
      totalPeople: 3,
      assignedPeople: 1,
      unassignedPeople: 2,
    });
  });

  it("智能补排优先安排 VIP 且跳过已占用、锁定或禁用席位", () => {
    const projection = projectSeatingState(makePlan());
    const auto = planAutoAssignments(projection);
    expect(auto.pairs).toHaveLength(1);
    expect(auto.pairs[0]!.person.personId).toBe("p-2");
    expect(auto.pairs[0]!.seat.seatId).toBe("s-3");
    expect(auto.remainingPeople).toBe(1);
  });

  it("缺席与已取消人员不参与智能补排，锁定席位不可作为空闲席", () => {
    const plan = makePlan();
    const withLockedAndAbsent: PlanState = {
      ...plan,
      people: [
        ...plan.people,
        { personId: "p-4", externalId: "E04", name: "赵六", department: "市场", title: "专员", vipLevel: "VIP1", status: "CANCELLED" },
      ],
      seatStates: [
        ...plan.seatStates,
        { seatId: "s-3", locked: true, disabled: false },
      ],
    };
    const projection = projectSeatingState(withLockedAndAbsent);
    expect(projection.counts.lockedSeats).toBe(1);
    expect(projection.counts.availableSeats).toBe(0);
    const auto = planAutoAssignments(projection);
    expect(auto.pairs).toHaveLength(0);
  });

  it("整桌补排支持按部门过滤并准确汇总桌内席位状态", () => {
    const projection = projectSeatingState(makePlan());
    const summary = summarizeTableSeats(projection, "tbl-1");
    expect(summary.total).toBe(3);
    expect(summary.available).toBe(1);
    expect(summary.assignedUnlocked).toBe(1);
    expect(summary.disabled).toBe(1);

    const productPairs = planTableAutoAssignments(projection, "tbl-1", "产品");
    expect(productPairs).toHaveLength(1);
    expect(productPairs[0]!.person.personId).toBe("p-3");
    expect(productPairs[0]!.seat.seatId).toBe("s-3");
  });

  it("支持同部门聚拢补排策略并正确导出含未排人员的 CSV", () => {
    const plan = makePlan();
    const projection = projectSeatingState(plan);
    const clustered = planAutoAssignments(projection, 50, "department-cluster");
    expect(clustered.pairs).toHaveLength(1);
    // "产品" 字典序在 "高管" 之前，聚拢模式优先按部门分组
    expect(clustered.pairs[0]!.person.department).toBe("产品");

    const csv = buildSeatingCsv(plan, projection);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("张伟,研发,总监,NONE,CONFIRMED,,01号长桌,01,未锁定");
    expect(csv).toContain("李敏,高管,VP,VIP1,CONFIRMED,,未排座,,");

    const groups = groupSeatsByTable(projection);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.entityName).toBe("01号长桌");
    expect(groups[0]!.assignedCount).toBe(1);
    expect(groups[0]!.seats.map(s => s.code)).toEqual(["01", "02", "03"]);

    const deptProgress = summarizeDepartmentProgress(plan.people, projection);
    expect(deptProgress).toEqual([
      { department: "产品", total: 1, assigned: 0, unassigned: 1 },
      { department: "高管", total: 1, assigned: 0, unassigned: 1 },
      { department: "研发", total: 1, assigned: 1, unassigned: 0 },
    ]);

    // s-2 为不可用席位，锁定整桌应仅返回未锁定且可用的 s-1 与 s-3
    expect(findTableLockTargets(projection, "tbl-1", true).map(s => s.seatId)).toEqual(["s-1", "s-3"]);
    expect(findTableLockTargets(projection, "tbl-1", false)).toEqual([]);
  });
});

it("方案显式解锁优先于会场初始锁定，人员锁仍有效", () => {
  const plan = makePlan();
  const entity = plan.document.entities[0]!;
  const unlocked = {...plan, document:{...plan.document,entities:[{
    ...entity, anchors:entity.anchors.map(anchor => ({...anchor, locked:true})),
  }]},seatStates:[{seatId:'s-1',locked:false,disabled:false}]};
  const projection = projectSeatingState(unlocked);
  expect(projection.seatsById.get('s-1')?.locked).toBe(false);
  expect(projection.seatsById.get('s-3')?.locked).toBe(true);
  const assignmentLocked = projectSeatingState({...unlocked,assignments:[{seatId:'s-1',personId:'p-1',locked:true}]});
  expect(assignmentLocked.seatsById.get('s-1')?.locked).toBe(true);
});

describe('跨视图席位查找', () => {
  it('全角和小写席号优先精确匹配，同号保留稳定身份，支持按桌和已排姓名搜索', () => {
    const {seats} = projectSeatingState(makePlan());
    const sample = [{...seats[0],code:'T01-02'}, {...seats[1],code:'T01'}, {...seats[2],code:'T01'}];
    expect(findSeatingTargets(sample,' ｔ０１ ').map(s => s.seatId)).toEqual(['s-2','s-3','s-1']);
    expect(findSeatingTargets(sample,'张伟')).toEqual([sample[0]]);
    expect(findSeatingTargets(sample,'长桌')).toHaveLength(3);
    expect(findSeatingTargets(sample,'李敏')).toEqual([]);
    expect(findSeatingTargets(sample,'  ')).toBe(sample);
  });

  it('同一索引连续查座，投影换人后不再返回旧姓名', () => {
    const {seats} = projectSeatingState(makePlan());
    const search = createSeatingSearch(seats);
    expect(search('张伟')).toEqual([seats[0]]);
    expect(search('长桌')).toHaveLength(3);
    const next = createSeatingSearch(seats.map(s => ({...s, person: null})));
    expect(next('张伟')).toEqual([]);
  });

  it('席位状态区分锁定空席、锁定人员、禁用和可用', () => {
    const {seats} = projectSeatingState(makePlan());
    expect(seatStatusLabel({...seats[0],locked:true})).toBe('张伟（已锁定）');
    expect(seatStatusLabel(seats[1])).toBe('不可用');
    expect(seatStatusLabel(seats[2])).toBe('空闲可用');
    expect(seatStatusLabel({...seats[2],locked:true})).toBe('空席（已锁定）');
  });

  it('按分区与部门规划批量补排时仅匹配该分区内空闲可用席位', () => {
    const plan = makePlan();
    const projection = projectSeatingState(plan);
    const pairs = planZoneAutoAssignments(projection, new Set(['tbl-1']), '产品');
    expect(pairs).toHaveLength(1);
    expect(pairs[0].person.personId).toBe('p-3');
    expect(pairs[0].seat.seatId).toBe('s-3');
  });
});
