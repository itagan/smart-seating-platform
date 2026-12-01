import { VenueHttpError, type DraftState, type ObjectPreset, type PendingVenueCommand,
  type VenueEntity, type venueDraftApi } from "./venue-draft-api";
import { fitsVenueRoom } from "./venue-footprint";
import { VENUE_MAX_OBJECTS } from "./venue-scale";

type VenueApi = ReturnType<typeof venueDraftApi>;

/**
 * 演示目录仅包含工程合成物品。席位身份在确认放置时生成，移动时保留。
 */
const presets: ObjectPreset[] = [
  { templateVersionId: "demo-round", kind: "ROUND_TABLE", name: "圆桌", width: 1.8, depth: 1.8, height: .75,
    slots: Array.from({ length: 8 }, (_, index) => ({
      slot: String(index + 1), code: String(index + 1),
      x: Math.cos(index * Math.PI / 4) * 1.2, z: Math.sin(index * Math.PI / 4) * 1.2,
    })) },
  { templateVersionId: "demo-stage", kind: "STAGE", name: "舞台", width: 4, depth: 2, height: .4, slots: [] },
  { templateVersionId: "demo-screen", kind: "SCREEN", name: "大屏", width: 3, depth: .35, height: 2, slots: [] },
];

/**
 * 每次进入演示创建一个独立内存会话。写入前验证草稿修订和引用，成功后一起更新
 * 文档与命令回执，便于沿用工作台的重试与恢复流程。
 */
export function createVenueDemoApi(): VenueApi {
  const eventId = "demo-event";
  const draftId = "demo-draft";
  let state: DraftState = {
    draftId, revision: 1,
    document: {
      schemaVersion: 2, sceneId: "demo-scene", coordinateSystem: "Y_UP_METERS", origin: "NORTHWEST_FLOOR",
      room: { roomId: "demo-room", name: "合成会议厅", width: 18, depth: 12.5, height: 4.5,
        source: { kind: "SYNTHETIC", detail: "静态演示样板，工程合成尺寸" } },
      entities: [], features: [],
    },
  };
  const receipts = new Map<string, { signature: string; state: DraftState }>();

  function requireEvent(id: string) {
    if (id !== eventId) throw new VenueHttpError(404, "NOT_FOUND", "演示活动不存在。");
  }

  function requireDraft(id: string, draft: string) {
    requireEvent(id);
    if (draft !== draftId) throw new VenueHttpError(404, "NOT_FOUND", "演示草稿不存在。");
  }

  function unsupported(): never {
    throw new VenueHttpError(422, "DEMO_UNAVAILABLE", "静态演示支持物品放置、移动和 2D/3D 查看。此操作需连接会场服务。");
  }

  function nextEntities(command: PendingVenueCommand): readonly VenueEntity[] {
    const { room, entities } = state.document;
    if ("placement" in command && !command.placement.template) {
      const { x, z, rotationY = 0 } = command.placement;
      const preset = presets.find(item => item.templateVersionId === command.placement.preset.templateVersionId);
      if (!preset || entities.length >= VENUE_MAX_OBJECTS || !fitsVenueRoom(room, preset, preset.slots, x, z, rotationY)) {
        throw new VenueHttpError(422, "INVALID_PLACEMENT", "物品无法放置，请调整位置或选择其他预设。");
      }
      const { slots, ...definition } = preset;
      const entityId = command.commandId;
      return [...entities, {
        ...definition, entityId, x, z, rotationY, assetVersionId: null, locked: false,
        anchors: slots.map(slot => ({ ...slot, seatId: `${entityId}:seat:${slot.slot}`,
          anchorId: `${entityId}:anchor:${slot.slot}`, locked: false })),
      }];
    }
    if ("transform" in command || "remove" in command) {
      const id = "transform" in command ? command.entityId : command.remove;
      const entity = entities.find(item => item.entityId === id);
      if (!entity || entity.locked || entity.anchors.some(slot => slot.locked)) {
        throw new VenueHttpError(422, "INVALID_OBJECT", "物品不存在或已锁定。");
      }
      if ("remove" in command) return entities.filter(item => item.entityId !== id);
      const { name, x, z, rotationY } = command.transform;
      if (!name.trim() || !fitsVenueRoom(room, entity, entity.anchors, x, z, rotationY)) {
        throw new VenueHttpError(422, "INVALID_TRANSFORM", "请检查物品名称、位置和朝向。");
      }
      return entities.map(item => item.entityId === id ? { ...item, name, x, z, rotationY } : item);
    }
    return unsupported();
  }

  const demo: Partial<VenueApi> = {
    events: async () => [{ eventId, name: "合成会议 · 演示活动", canEdit: true }],
    drafts: async id => {
      requireEvent(id);
      return [{ draftId, revision: state.revision, roomName: state.document.room.name }];
    },
    load: async (id, draft) => {
      requireDraft(id, draft);
      return structuredClone(state);
    },
    presets: async id => {
      requireEvent(id);
      return structuredClone(presets);
    },
    commit: async command => {
      requireDraft(command.eventId, command.draftId);
      const { commandId, baseRevision } = command;
      const signature = JSON.stringify(command);
      const receipt = receipts.get(commandId);
      if (receipt) {
        if (receipt.signature !== signature) throw new VenueHttpError(422, "COMMAND_REUSED", "命令编号已使用。");
        return { commandId, state: structuredClone(receipt.state) };
      }
      if (baseRevision !== state.revision) throw new VenueHttpError(409, "REVISION_CONFLICT", "草稿已更新，请重新预览。");
      const entities = nextEntities(command);
      state = { ...state, revision: state.revision + 1, document: { ...state.document, entities } };
      receipts.set(commandId, { signature, state });
      return { commandId, state: structuredClone(state) };
    },
    lookup: async ({ eventId, draftId, commandId }) => {
      requireDraft(eventId, draftId);
      const receipt = receipts.get(commandId);
      if (!receipt) throw new VenueHttpError(404, "NOT_FOUND", "尚无该命令的结果。");
      return { commandId, state: structuredClone(receipt.state) };
    },
  };

  /**
   * 未覆盖的功能以业务错误结束，永远不回退到真实 HTTP 客户端。
   */
  return new Proxy(demo as VenueApi, {
    get(target, method: keyof VenueApi) {
      return target[method] ?? (async () => unsupported());
    },
  });
}
