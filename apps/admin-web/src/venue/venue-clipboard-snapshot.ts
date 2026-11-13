import type { VenueEntity } from './venue-draft-api';

/**
 * 会话剪贴板只保存确认修订与显示所需几何；身份分配和写入由服务端负责。
 * 不持久化到浏览器，避免跨账户或草稿误用来源。
 */
export type ClipboardSnapshot = Readonly<{
  draftId: string;
  revision: number;
  sources: readonly VenueEntity[];
}>;

/**
 * 与原型一致跳过锁定来源；逐字段复制席位，避免引用响应式实体或依赖JSON反序列化。
 * 快照中的旧身份仅供服务端寻址，不作为副本身份提交。
 * numbering 与席位同为嵌套对象：若只随展开共享引用，来源实体被原地改写编号前缀或
 * 起始值时会同步污染快照显示；因此存在时复制一层。缺省时保持缺省（undefined），
 * 不构造 {prefix:'',start:0} 之类的“有效编号”，粘贴预览的编号语义与服务端一致。
 */
export function captureClipboard(draftId: string, revision: number, entities: readonly VenueEntity[]): ClipboardSnapshot {
  return { draftId, revision, sources: entities.filter(entity => !entity.locked).map(entity => ({
    ...entity, anchors: entity.anchors.map(anchor => ({ ...anchor })),
    numbering: entity.numbering === undefined ? undefined : { ...entity.numbering },
  })) };
}

/**
 * 群组中心对齐指针；没有有效指针时沿两轴偏移半米，避免默认与原物品重叠。
 * 坐标保留毫米精度，房间边界由同一预览/提交校验处理，不在这里截断位置。
 */
export function clipboardOffset(snapshot: ClipboardSnapshot, anchor?: Readonly<{ x: number; z: number }>) {
  if (!anchor || !snapshot.sources.length) return { dx: .5, dz: .5 };
  /*
   * 先累计所有物品中心，再除以数量，保持群组相对位置；不是占地包围盒中心。
   * 与原型质心语义一致，避免大小不同的设备和桌子改变粘贴锚点定义。
   */
  const center = snapshot.sources.reduce((sum, source) => ({ x: sum.x + source.x, z: sum.z + source.z }), { x: 0, z: 0 });
  return {
    dx: Math.round((anchor.x - center.x / snapshot.sources.length) * 1000) / 1000,
    dz: Math.round((anchor.z - center.z / snapshot.sources.length) * 1000) / 1000,
  };
}
