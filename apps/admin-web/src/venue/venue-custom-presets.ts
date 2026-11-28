import type { EntityKind, VenueEntity } from "./venue-draft-api";
import { isEquipmentKind, tableInputs } from "./venue-table-form";

/**
 * 用户保存在本地的“常用自定义物品”参数配方。
 * 落位时仍复用基础 templateVersionId，由服务端分配稳定 entityId 与 seatId。
 */
export type CustomObjectPreset = {
  id: string;
  name: string;
  baseTemplateVersionId: string;
  kind: EntityKind;
  width: number;
  depth: number;
  height: number;
  seatsA: number;
  seatsB: number;
  numberPrefix: string;
  numberStart: number;
};

const CUSTOM_PRESETS_KEY = "seating:venue:custom-presets";

export function loadCustomPresets(): CustomObjectPreset[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is CustomObjectPreset =>
      !!item && typeof item.id === "string" && typeof item.name === "string"
      && typeof item.baseTemplateVersionId === "string" && typeof item.kind === "string");
  } catch {
    return [];
  }
}

export function persistCustomPresets(items: readonly CustomObjectPreset[]) {
  try {
    window.localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(items));
  } catch {}
}

export function buildCustomPresetFromEntity(entity: VenueEntity, existing: readonly CustomObjectPreset[]): CustomObjectPreset {
  const inputs = tableInputs(entity);
  const equipment = isEquipmentKind(entity.kind);
  const baseName = `${entity.name}（常用）`;
  let name = baseName;
  let seq = 2;
  const names = new Set(existing.map(item => item.name));
  while (names.has(name)) {
    name = `${entity.name}（常用 ${seq}）`;
    seq += 1;
  }
  return {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    baseTemplateVersionId: entity.templateVersionId,
    kind: entity.kind,
    width: entity.width,
    depth: entity.depth,
    height: entity.height,
    seatsA: equipment ? 0 : inputs.seatsA,
    seatsB: equipment ? 0 : inputs.seatsB,
    numberPrefix: inputs.numberPrefix,
    numberStart: inputs.numberStart,
  };
}
