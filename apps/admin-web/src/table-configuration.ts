/** Supported session-only table parameters and semantic slots. No renderer state. */
import type { RoomEntity, TableConfiguration } from "./room-core";
export const configurableTable = (e: RoomEntity) => e.kind === "圆桌" || e.kind === "长桌";
export function tableConfiguration(e: RoomEntity): TableConfiguration {
  if (!configurableTable(e)) throw Error("此类型仍使用固定预设");
  return structuredClone(e.tableConfiguration || {
    width: e.width, depth: e.depth,
    seatsA: e.kind === "圆桌" ? 10 : 4,
    seatsB: e.kind === "圆桌" ? 0 : 4,
    numberPrefix: "", numberStart: 1,
  });
}
export function tableSlots(kind: string, c: TableConfiguration) {
  if (![c.width, c.depth].every(Number.isFinite) ||
    !Number.isInteger(c.seatsA) || !Number.isInteger(c.seatsB) ||
    !Number.isInteger(c.numberStart) || c.numberStart < 1 || c.numberStart > 9999 ||
    typeof c.numberPrefix !== "string" || c.numberPrefix.length > 12)
    throw Error("桌型参数须为有限尺寸、整数席数及1–9999的起始编号；前缀最多12字");
  if (kind === "圆桌") {
    if (c.width < .8 || c.width > 4 || c.depth !== c.width || c.seatsA < 2 || c.seatsA > 24 || c.seatsB !== 0)
      throw Error("圆桌直径须为0.8–4米、席数2–24（原型范围）");
    return Array.from({ length: c.seatsA }, (_, i) => ({
      slot: `ring-${i + 1}`,
      x: Math.cos(i * 2 * Math.PI / c.seatsA) * (c.width / 2 + .3),
      z: Math.sin(i * 2 * Math.PI / c.seatsA) * (c.width / 2 + .3),
    }));
  }
  if (kind !== "长桌" || c.width < 1 || c.width > 8 || c.depth < .6 || c.depth > 2 ||
    c.seatsA < 1 || c.seatsA > 12 || c.seatsB < 1 || c.seatsB > 12)
    throw Error("长桌长1–8米、宽0.6–2米；两条长边各1–12席，不支持端席（原型范围）");
  return (["A", "B"] as const).flatMap(side => {
    const count = side === "A" ? c.seatsA : c.seatsB;
    return Array.from({ length: count }, (_, i) => ({
      slot: `${side}-${i + 1}`,
      x: (side === "A" ? 1 : -1) * (-c.width / 2 + c.width * (i + .5) / count),
      z: (side === "A" ? -1 : 1) * (c.depth / 2 + .3),
    }));
  });
}
/** Legacy anchors are migrated once by their explicit preset IDs, never by current array position. */
export function seatSlot(e: RoomEntity, s: RoomEntity["seats"][number]) {
  if (s.slot) return s.slot;
  const n = /^anchor-([1-9]\d*)$/.exec(s.anchorId);
  if (!n) throw Error("无法映射旧锚点，请保留原配置");
  const ordinal = Number(n[1]);
  return e.kind === "圆桌" ? `ring-${ordinal}` : ordinal <= 4 ? `A-${ordinal}` : `B-${ordinal - 4}`;
}
export function configuredEntity(
  entityId: string, e: RoomEntity, c: TableConfiguration,
  allocate: (slot: string) => string,
): RoomEntity {
  if (!configurableTable(e)) throw Error("此类型仍使用固定预设");
  const slots = tableSlots(e.kind, c);
  const old = new Map(e.seats.map(s => [seatSlot(e, s), s]));
  return {
    ...e, width: c.width, depth: c.depth, tableConfiguration: structuredClone(c),
    seats: slots.map((p, i) => {
      const previous = old.get(p.slot), anchorId = previous?.anchorId || allocate(p.slot);
      if (!anchorId) throw Error(`新增席位${p.slot}缺少新锚点身份`);
      return { ...p, anchorId, seatId: previous?.seatId || `${entityId}:${anchorId}`,
        locked: previous?.locked || false,
        code: `${c.numberPrefix}${String(c.numberStart + i).padStart(2, "0")}` };
    }),
  };
}
export function configurationLabel(c: TableConfiguration) {
  return `${c.width}×${c.depth}米 / ${c.seatsA}+${c.seatsB}席 / ${c.numberPrefix || '无前缀'}${c.numberStart}起`;
}
export function seatCode(s: RoomEntity["seats"][number], index: number) {
  return s.code ?? String(index + 1).padStart(2, "0");
}
