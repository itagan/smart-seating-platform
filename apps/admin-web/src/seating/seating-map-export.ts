import { isVip } from './rule-matching';
import { buildDepartmentColorMap, type SeatingColorLens } from './seating-lens';
import type { SeatingProjection } from './seating-projection';
import type { PlanState } from './seating-types';

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export interface SeatMapExportOptions {
  readonly eventTitle?: string;
  readonly colorLens?: SeatingColorLens;
  readonly departmentColors?: ReadonlyMap<string, string>;
}

/**
 * 生成带标题栏、分区（兼容凹多边形 outline）、舞台/入口、桌组占用率与嘉宾姓名的矢量排座总图（SVG）。
 * 纯函数实现，无 DOM 依赖，可直接用于单元测试、浏览器下载与栅格化高清 PNG 导出。
 */
export function buildAnnotatedSeatMapSvg(
  plan: PlanState,
  projection: SeatingProjection,
  options: SeatMapExportOptions = {},
): string {
  const room = plan.document.room;
  const lens = options.colorLens ?? 'status';
  const deptColors = options.departmentColors ?? buildDepartmentColorMap(plan.people);
  const scale = 42;
  const padX = 56;
  const headerH = 84;
  const legendH = 68;
  const mapW = Math.max(480, Math.round(room.width * scale));
  const mapH = Math.max(320, Math.round(room.depth * scale));
  const totalW = mapW + padX * 2;
  const totalH = headerH + mapH + legendH;
  const ox = padX;
  const oy = headerH;
  const px = (x: number) => Number((ox + x * scale).toFixed(1));
  const py = (z: number) => Number((oy + z * scale).toFixed(1));

  const title = options.eventTitle
    ? `${options.eventTitle} · ${plan.name}（r${plan.planRevision}）`
    : `${plan.name}（r${plan.planRevision}）`;
  const counts = projection.counts;
  const summary = `总席 ${counts.totalSeats} · 已排 ${counts.assignedSeats} · 空闲 ${counts.availableSeats} · 锁定 ${counts.lockedSeats} · 不可用 ${counts.disabledSeats} · 未排 ${counts.unassignedPeople}`;

  const featureMarkup: string[] = [];
  for (const f of plan.document.features) {
    const stroke = f.kind === 'EMERGENCY_EXIT' ? '#059669' : f.kind === 'CHANNEL' ? '#d97706' : f.kind === 'ENTRANCE' ? '#0284c7' : '#2563eb';
    const fill = f.kind === 'ZONE' ? 'rgba(37,99,235,0.06)' : f.kind === 'CHANNEL' ? 'rgba(245,158,11,0.10)' : f.kind === 'EMERGENCY_EXIT' ? 'rgba(16,185,129,0.10)' : 'rgba(148,163,184,0.14)';
    if (f.outline && f.outline.length >= 3) {
      const pts = f.outline.map(pt => `${px(pt.x)},${py(pt.z)}`).join(' ');
      featureMarkup.push(`<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="6,4" />`);
    } else {
      featureMarkup.push(
        `<rect x="${px(f.x - f.width / 2)}" y="${py(f.z - f.depth / 2)}" width="${(f.width * scale).toFixed(1)}" height="${(f.depth * scale).toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-dasharray="${f.kind === 'ZONE' ? '6,4' : 'none'}" />`,
      );
    }
    featureMarkup.push(
      `<text x="${px(f.x)}" y="${py(f.z)}" text-anchor="middle" dominant-baseline="central" font-size="11" font-weight="600" fill="${stroke}">${esc(f.name)}</text>`,
    );
  }

  const seatsByEntity = new Map<string, typeof projection.seats[number][]>();
  for (const s of projection.seats) {
    const arr = seatsByEntity.get(s.entityId) ?? [];
    arr.push(s);
    seatsByEntity.set(s.entityId, arr);
  }

  const entityMarkup: string[] = [];
  for (const e of plan.document.entities) {
    const cx = px(e.x);
    const cy = py(e.z);
    const w = e.width * scale;
    const h = e.depth * scale;
    const deg = -(e.rotationY * 180) / Math.PI;
    const isEquip = e.anchors.length === 0;
    const fill = isEquip ? '#1e293b' : '#f1f5f9';
    const stroke = isEquip ? '#0f172a' : '#64748b';
    const labelColor = isEquip ? '#f8fafc' : '#0f172a';
    const eSeats = seatsByEntity.get(e.entityId) ?? [];
    const occCount = eSeats.filter(s => !!s.person).length;
    const shape = e.kind === 'ROUND_TABLE'
      ? `<circle cx="${cx}" cy="${cy}" r="${(w / 2).toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" />`
      : `<rect x="${(cx - w / 2).toFixed(1)}" y="${(cy - h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="1.5" transform="rotate(${deg.toFixed(2)} ${cx} ${cy})" />`;
    entityMarkup.push(shape);
    entityMarkup.push(
      `<text x="${cx}" y="${isEquip ? cy : cy - 6}" text-anchor="middle" dominant-baseline="central" font-size="${isEquip ? 12 : 11}" font-weight="700" fill="${labelColor}">${esc(e.name)}</text>`,
    );
    if (!isEquip) {
      entityMarkup.push(
        `<text x="${cx}" y="${cy + 9}" text-anchor="middle" dominant-baseline="central" font-size="10" fill="#475569">${occCount}/${eSeats.length}</text>`,
      );
    }
  }

  const seatMarkup: string[] = [];
  for (const seat of projection.seats) {
    const sx = px(seat.x);
    const sy = py(seat.z);
    let fill = '#ffffff';
    let stroke = '#138576';
    if (seat.disabled) {
      fill = '#cbd5e1';
      stroke = '#64748b';
    } else if (seat.locked) {
      fill = '#f59e0b';
      stroke = '#b45309';
    } else if (seat.person) {
      if (lens === 'department') {
        const dc = deptColors.get(seat.person.department.trim()) ?? '#2563eb';
        fill = dc;
        stroke = dc;
      } else if (lens === 'vip') {
        if (isVip(seat.person)) {
          fill = '#d97706';
          stroke = '#92400e';
        } else {
          fill = '#cbd5e1';
          stroke = '#64748b';
        }
      } else {
        fill = '#2563eb';
        stroke = isVip(seat.person) ? '#d97706' : '#1e40af';
      }
    }
    const ringW = seat.person && isVip(seat.person) ? 2.6 : 1.5;
    seatMarkup.push(`<circle cx="${sx}" cy="${sy}" r="11" fill="${fill}" stroke="${stroke}" stroke-width="${ringW}" />`);
    seatMarkup.push(
      `<text x="${sx}" y="${sy}" text-anchor="middle" dominant-baseline="central" font-size="7" font-weight="600" fill="${seat.person && !seat.disabled ? '#ffffff' : '#334155'}">${esc(seat.code)}</text>`,
    );
    if (seat.person) {
      seatMarkup.push(
        `<text x="${sx}" y="${(sy + 18).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-size="9.5" font-weight="600" fill="#0f172a">${esc(seat.person.name)}</text>`,
      );
    }
  }

  const legendItems: { color: string; stroke: string; label: string }[] = lens === 'department' && deptColors.size
    ? Array.from(deptColors.entries()).slice(0, 10).map(([dept, color]) => ({ color, stroke: color, label: dept }))
    : [
        { color: '#ffffff', stroke: '#138576', label: '空闲可用' },
        { color: '#2563eb', stroke: '#1e40af', label: '已排座' },
        { color: '#2563eb', stroke: '#d97706', label: 'VIP 嘉宾' },
        { color: '#f59e0b', stroke: '#b45309', label: '已锁定' },
        { color: '#cbd5e1', stroke: '#64748b', label: '不可用' },
      ];
  const legendMarkup = legendItems
    .map((item, idx) => {
      const lx = padX + idx * Math.min(115, Math.floor(mapW / Math.max(legendItems.length, 1)));
      const ly = headerH + mapH + 30;
      return `<circle cx="${lx + 6}" cy="${ly}" r="5.5" fill="${item.color}" stroke="${item.stroke}" stroke-width="1.6" /><text x="${lx + 16}" y="${ly}" dominant-baseline="central" font-size="11" fill="#334155">${esc(item.label)}</text>`;
    })
    .join('');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif">`,
    `<rect width="${totalW}" height="${totalH}" fill="#f8fafc" />`,
    `<text x="${padX}" y="34" font-size="20" font-weight="700" fill="#0f172a">${esc(title)}</text>`,
    `<text x="${padX}" y="58" font-size="12.5" fill="#475569">${esc(summary)} · ${esc(room.name)}（${room.width}×${room.depth} 米）</text>`,
    `<rect x="${ox}" y="${oy}" width="${mapW}" height="${mapH}" rx="8" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5" />`,
    ...featureMarkup,
    ...entityMarkup,
    ...seatMarkup,
    legendMarkup,
    `<text x="${totalW - padX}" y="${headerH + mapH + 54}" text-anchor="end" font-size="10" fill="#94a3b8">导出时间：${esc(new Date().toLocaleString('zh-CN'))}</text>`,
    `</svg>`,
  ].join('\n');
}

export function downloadAnnotatedSeatMapSvg(
  plan: PlanState,
  projection: SeatingProjection,
  options: SeatMapExportOptions = {},
): void {
  const svg = buildAnnotatedSeatMapSvg(plan, projection, options);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${plan.name || '排座总图'}-r${plan.planRevision}.svg`;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * 将带人名的矢量排座总图栅格化为 2x 高清 PNG 下载，便于直接发群审阅或打印张贴。
 */
export async function downloadAnnotatedSeatMapPng(
  plan: PlanState,
  projection: SeatingProjection,
  options: SeatMapExportOptions = {},
): Promise<void> {
  const svg = buildAnnotatedSeatMapSvg(plan, projection, options);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法栅格化排座总图'));
      el.src = url;
    });
    const ratio = 2;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth * ratio;
    canvas.height = img.naturalHeight * ratio;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 Canvas 导出');
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(ratio, ratio);
    ctx.drawImage(img, 0, 0);
    const pngUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = pngUrl;
    link.download = `${plan.name || '排座总图'}-r${plan.planRevision}.png`;
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}
