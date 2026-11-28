import { describe, expect, it } from "vitest";
import { buildSeatCardModel } from "../src/lib/seat-card-export";
import type { ProjectedSeat } from "../src/lib/seating-projection";

describe("H5 seat card export (H5-2)", () => {
  it("builds seat card model with attendee info, route and QR SVG", () => {
    const seat: ProjectedSeat = {
      seatId: "s1",
      anchorId: "a1",
      slot: "ring-3",
      entityId: "e1",
      entityName: "01号圆桌",
      entityKind: "ROUND_TABLE",
      zoneId: "z1",
      zoneName: "前排嘉宾桌区",
      code: "T01-03",
      x: 10,
      z: 10,
      locked: false,
      disabled: false,
      status: "occupied",
      person: {
        personId: "p1",
        externalId: "ext-1",
        name: "张伟",
        department: "产品中心",
        title: "总监",
        vipLevel: "VIP",
        status: "CONFIRMED",
      },
    };
    const model = buildSeatCardModel(seat, "从南礼仪主入口步行约 1 分钟", "https://example.com/?seatId=s1");
    expect(model.seatCode).toBe("T01-03");
    expect(model.attendeeName).toBe("张伟");
    expect(model.attendeeMeta).toBe("产品中心 · 总监");
    expect(model.locationLine).toBe("前排嘉宾桌区 · 01号圆桌");
    expect(model.qrSvg).toContain("<svg");
    expect(model.fileName).toBe("seat-guide-T01-03.png");
  });
});
