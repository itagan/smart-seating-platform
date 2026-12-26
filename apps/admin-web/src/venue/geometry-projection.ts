/**
 * 两端都消费不可变的业务快照。命中同一引用时常量时间返回。
 * 新快照只忽略单独发送的锁定字段，其余新增字段默认使几何失效。
 */
function sameGeometry(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameGeometry(item, b[i]));
  }
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right, key) && (key === 'locked' || sameGeometry(left[key], right[key])));
}

/**
 * 写入成功才推进修订。候选与确认态分别计数，取消候选也需要重放确认态。
 * 修订只在当前挂载内有效，不能作为服务端保存令牌。
 */
export function createGeometryProjection<Input extends object, Output>(project: (source: Input) => Output) {
  let current: { source: Input; scope: string; preview: boolean; document: Output;
    geometryRevision: number; previewSequence: number } | undefined;
  return (source: Input, scope: string, preview = false) => {
    if (current && current.scope === scope && current.preview === preview && sameGeometry(current.source, source)) return current;
    current = {
      source, scope, preview, document: project(source),
      geometryRevision: (current?.geometryRevision ?? 0) + (preview ? 0 : 1),
      previewSequence: (current?.previewSequence ?? 0) + (preview ? 1 : 0),
    };
    return current;
  };
}
