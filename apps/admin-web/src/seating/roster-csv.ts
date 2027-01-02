/**
 * 批量名单 CSV/TSV 解析器（RFC-4180 子集）：
 * - 不合并连续分隔符，保留空列（例如 `张三,,研发部,总监,VIP` 中工号列为空，后续列不会错位）；
 * - 支持双引号包裹含逗号/制表符的字段（如 `"VP, Sales"`）以及 `""` 转义引号；
 * - 若首行为表头，自动按列名映射 `姓名`、`工号/编号`、`部门`、`职务`、`VIP/等级`、`状态`
 *   （兼容 `姓名,工号` 与 `工号,姓名` 两种常见列序），并自动识别活动中已登记的自定义字段列。
 */
export interface ParsedBatchPersonRow {
  readonly lineNo: number;
  readonly name: string;
  readonly externalId: string;
  readonly externalIdAuto: boolean;
  readonly department: string;
  readonly title: string;
  readonly vipLevel: 'NONE' | 'STANDARD' | 'VIP';
  readonly status: 'CONFIRMED' | 'ABSENT' | 'CANCELLED';
  readonly customFields: Readonly<Record<string, string>>;
  readonly error?: string;
}

export interface ParsedBatchRoster {
  readonly rows: readonly ParsedBatchPersonRow[];
  readonly detectedCustomColumns: readonly string[];
  readonly usedHeader: boolean;
}

/**
 * 识别单行文本使用的主分隔符：含 Tab 优先按 TSV，否则优先英文/中文逗号。
 */
export function detectDelimiter(line: string): string {
  if (line.includes('\t')) return '\t';
  if (line.includes(',')) return ',';
  if (line.includes('，')) return '，';
  return ',';
}

/**
 * 解析单行 CSV/TSV 文本，严格保留空列与引号内分隔符。
 */
export function parseDelimitedRow(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' && current.length === 0) {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      fields.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  fields.push(current.trim());
  return fields;
}

type StandardKey = 'name' | 'externalId' | 'department' | 'title' | 'vipLevel' | 'status';

function matchStandardHeader(header: string): StandardKey | null {
  const normalized = header.replace(/\s+/g, '').toLowerCase();
  if (['姓名', 'name', '嘉宾姓名', '参会人', '人员姓名'].includes(normalized)) return 'name';
  if (['编号', '工号', 'externalid', 'id', '人员编号', '嘉宾编号', '编号(留空自动生成)', '工号(留空自动生成)'].includes(normalized)) {
    return 'externalId';
  }
  if (['部门', '单位', '公司', 'department', 'dept', '所属部门'].includes(normalized)) return 'department';
  if (['职务', '职位', '头衔', 'title', 'role'].includes(normalized)) return 'title';
  if (['vip', 'vip等级', '等级', '嘉宾等级', 'viplevel', '重要级别'].includes(normalized)) return 'vipLevel';
  if (['状态', '参会状态', 'status'].includes(normalized)) return 'status';
  return null;
}

function normalizeVip(raw: string): 'NONE' | 'STANDARD' | 'VIP' {
  const upper = raw.trim().toUpperCase();
  if (upper === 'VIP' || upper === 'VVIP' || upper === 'SVIP' || upper === '贵宾' || /^VIP\d+$/.test(upper)) {
    return 'VIP';
  }
  if (upper === 'NONE' || upper === '无') return 'NONE';
  return 'STANDARD';
}

function normalizeStatus(raw: string): 'CONFIRMED' | 'ABSENT' | 'CANCELLED' {
  const upper = raw.trim().toUpperCase();
  if (upper === 'ABSENT' || upper === '缺席' || upper === '请假' || upper === '未到场') return 'ABSENT';
  if (upper === 'CANCELLED' || upper === 'CANCELED' || upper === '取消' || upper === '已取消') return 'CANCELLED';
  return 'CONFIRMED';
}

/**
 * 解析多行批量导入文本，并基于现有人员编号集合及活动已登记自定义列执行前置校验。
 */
export function parseBatchRosterText(
  text: string,
  options: {
    readonly existingExternalIds: ReadonlySet<string>;
    readonly registeredCustomColumns: readonly string[];
    readonly mode: 'skip' | 'upsert';
    readonly idSuffix?: string;
  },
): ParsedBatchRoster {
  const rawLines = text
    .split(/\r?\n/)
    .map(l => l.replace(/^\uFEFF/, ''))
    .filter(l => l.trim().length > 0);
  if (!rawLines.length) {
    return { rows: [], detectedCustomColumns: [], usedHeader: false };
  }
  const delimiter = detectDelimiter(rawLines[0]);
  const firstCols = parseDelimitedRow(rawLines[0], delimiter);
  const customSet = new Set(options.registeredCustomColumns);

  const stdMap = new Map<StandardKey, number>();
  const customMap = new Map<string, number>();
  let usedHeader = false;
  // 仅当首行至少匹配“姓名/工号”且不含明显的纯数据值（如单独的 VIP 等级）时才视为表头，
  // 避免无表头单行数据 `张三,,研发部,总监,VIP` 被误判为表头而丢弃。
  const headerMatches = firstCols.map(col => matchStandardHeader(col));
  const hasPrimaryHeader = headerMatches.includes('name') || headerMatches.includes('externalId');
  const matchedHeaderCount = headerMatches.filter(Boolean).length;
  if (hasPrimaryHeader && matchedHeaderCount >= 2) {
    usedHeader = true;
    firstCols.forEach((col, idx) => {
      const std = headerMatches[idx];
      if (std && !stdMap.has(std)) {
        stdMap.set(std, idx);
      } else if (customSet.has(col) && !customMap.has(col)) {
        customMap.set(col, idx);
      }
    });
  }

  // 无表头时沿用批量导入弹窗说明顺序：姓名,编号(留空自动生成),部门,职务,等级,状态
  const idxOf = (key: StandardKey, fallbackIdx: number) =>
    usedHeader ? (stdMap.get(key) ?? -1) : fallbackIdx;
  const nameIdx = idxOf('name', 0);
  const extIdx = idxOf('externalId', 1);
  const deptIdx = idxOf('department', 2);
  const titleIdx = idxOf('title', 3);
  const vipIdx = idxOf('vipLevel', 4);
  const statusIdx = idxOf('status', 5);

  const suffix = options.idSuffix ?? String(Date.now()).slice(-4);
  const seenBatchIds = new Set<string>();
  const rows: ParsedBatchPersonRow[] = [];
  const startLine = usedHeader ? 1 : 0;

  for (let i = startLine; i < rawLines.length; i++) {
    const lineDelim = rawLines[i].includes('\t') ? '\t' : delimiter;
    const cols = parseDelimitedRow(rawLines[i], lineDelim);
    const read = (idx: number) => (idx >= 0 ? (cols[idx] ?? '').trim() : '');

    const name = read(nameIdx);
    const rawExt = read(extIdx);
    const externalIdAuto = !rawExt;
    const externalId = rawExt || `IMP-${String(i + 1 - startLine).padStart(3, '0')}-${suffix}`;
    const department = read(deptIdx);
    const title = read(titleIdx);
    const vipLevel = normalizeVip(read(vipIdx));
    const status = normalizeStatus(read(statusIdx));
    const customFields: Record<string, string> = {};
    for (const [colName, colIdx] of customMap.entries()) {
      const value = read(colIdx);
      if (value) customFields[colName] = value;
    }

    let error: string | undefined;
    const normExt = externalId.toLowerCase();
    if (!name) {
      error = '姓名不能为空';
    } else if (externalId.length > 64) {
      error = '工号不能超过 64 个字符';
    } else if (seenBatchIds.has(normExt)) {
      error = `批次内工号重复（${externalId}）`;
    } else if (options.mode === 'skip' && options.existingExternalIds.has(normExt)) {
      error = `工号已存在（跳过：${externalId}）`;
    }
    seenBatchIds.add(normExt);

    rows.push({
      lineNo: i + 1,
      name,
      externalId,
      externalIdAuto,
      department,
      title,
      vipLevel,
      status,
      customFields,
      error,
    });
  }

  return {
    rows,
    detectedCustomColumns: Array.from(customMap.keys()),
    usedHeader,
  };
}
