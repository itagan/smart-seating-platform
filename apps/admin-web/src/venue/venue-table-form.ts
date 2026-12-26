import type { EntityKind, TableInput, VenueEntity } from "./venue-draft-api";

const EQUIPMENT_KINDS: ReadonlySet<EntityKind> = new Set([
  "STAGE", "SCREEN", "PODIUM", "RECEPTION_DESK", "AV_BOOTH", "CAMERA_SPOT",
]);

export function isEquipmentKind(kind?: EntityKind) {
  return !!kind && EQUIPMENT_KINDS.has(kind);
}

export function canConfigureTable(entity?: VenueEntity) {
  if (!entity) return false;
  return entity.kind === "ROUND_TABLE" || entity.kind === "LONG_TABLE"
    || entity.kind === "CLASSROOM" || entity.kind === "VIP_SOFA"
    || isEquipmentKind(entity.kind);
}

/** Counts are derived from stable slots; only pre-configuration presets need label inference. */
export function tableInputs(entity: VenueEntity): TableInput {
  const round = entity.kind === "ROUND_TABLE";
  if (isEquipmentKind(entity.kind)) {
    return {
      width: entity.width, depth: entity.depth, seatsA: 0, seatsB: 0,
      numberPrefix: entity.numbering?.prefix ?? "", numberStart: entity.numbering?.start ?? 1,
    };
  }
  const seatsA = (round || entity.kind === "VIP_SOFA")
    ? entity.anchors.length
    : entity.anchors.filter(seat => /^A-\d+$|^anchor-[1-4]$/.test(seat.slot)).length;
  const legacy = entity.anchors[0]?.code.match(/^(.*?)(\d+)$/);
  return {
    width: entity.width, depth: entity.depth, seatsA, seatsB: entity.anchors.length - seatsA,
    numberPrefix: entity.numbering?.prefix ?? legacy?.[1] ?? "",
    numberStart: entity.numbering?.start ?? (legacy ? Number(legacy[2]) : 1),
  };
}

/** Immediate limits for the form; preview and confirmation both recheck on the service. */
export function tableInputIssue(table: TableInput, round: boolean, kind?: EntityKind) {
  const number = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;
  const integer = (value: number, min: number, max: number) => Number.isInteger(value) && number(value, min, max);
  if (isEquipmentKind(kind)) {
    return number(table.width, 0.4, 24) && number(table.depth, 0.2, 12)
      ? "" : "设备长 0.4–24 米、宽 0.2–12 米。";
  }
  if (!integer(table.numberStart, 1, 9999) || Array.from(table.numberPrefix).length > 12 ||
      /[\u0000-\u001f\u007f-\u009f]/u.test(table.numberPrefix)) {
    return "编号从 1–9999 开始，前缀最多 12 字且不可包含控制字符。";
  }
  if (round) {
    return number(table.width, .8, 4) && integer(table.seatsA, 2, 24)
      ? "" : "圆桌直径须为 0.8–4 米，席位须为 2–24 个。";
  }
  if (kind === "VIP_SOFA") {
    return number(table.width, 0.8, 6) && number(table.depth, 0.6, 1.8) && integer(table.seatsA, 1, 8)
      ? "" : "贵宾沙发长 0.8–6 米、宽 0.6–1.8 米，席位 1–8 个。";
  }
  return number(table.width, 1, 8) && number(table.depth, .6, 2.4)
    && integer(table.seatsA, 1, 12) && integer(table.seatsB, 0, 12)
    ? "" : "桌长 1–8 米、宽 0.6–2.4 米，A 侧 1–12 席、B 侧 0–12 席。";
}
