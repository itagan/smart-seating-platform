import type { VenueEntity, VenueRoom } from "./venue-draft-api";
import type { VenueFeature } from "./venue-features";

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * 将已确认会场几何（房间边界、空间要素、物品与席位圆点、比例尺）导出为矢量 SVG 平面图，
 * 不包含未确认草稿预览或客户端临时状态。
 */
export function buildFloorplanSvg(
  room: Pick<VenueRoom, "name" | "width" | "depth">,
  entities: readonly VenueEntity[],
  features: readonly VenueFeature[] = [],
): { svg: string; fileName: string } {
  const padX = 48;
  const headerH = 68;
  const padBottom = 42;
  const targetWidth = 1120;
  const scale = targetWidth / Math.max(1, room.width);
  const mapW = room.width * scale;
  const mapH = room.depth * scale;
  const totalW = Math.round(mapW + padX * 2);
  const totalH = Math.round(headerH + mapH + padBottom);
  const totalSeats = entities.reduce((sum, item) => sum + item.anchors.length, 0);

  const scaleMeters = room.width >= 100 ? 20 : room.width >= 40 ? 10 : 5;
  const scalePx = scaleMeters * scale;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}" font-family="-apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif">`,
    `<rect width="${totalW}" height="${totalH}" fill="#ffffff"/>`,
    `<text x="${padX}" y="34" font-size="20" font-weight="700" fill="#0f172a">${escapeXml(room.name)}</text>`,
    `<text x="${padX}" y="54" font-size="12" fill="#475569">${room.width} × ${room.depth} 米 · ${entities.length} 件物品 · ${totalSeats} 席</text>`,
    `<g transform="translate(${totalW - padX - scalePx}, 40)">`,
    `<line x1="0" y1="0" x2="${scalePx.toFixed(1)}" y2="0" stroke="#334155" stroke-width="2"/>`,
    `<line x1="0" y1="-4" x2="0" y2="4" stroke="#334155" stroke-width="2"/>`,
    `<line x1="${scalePx.toFixed(1)}" y1="-4" x2="${scalePx.toFixed(1)}" y2="4" stroke="#334155" stroke-width="2"/>`,
    `<text x="${(scalePx / 2).toFixed(1)}" y="-6" text-anchor="middle" font-size="11" fill="#334155">${scaleMeters} 米</text>`,
    `</g>`,
    `<g transform="translate(${padX}, ${headerH})">`,
    `<rect x="0" y="0" width="${mapW.toFixed(1)}" height="${mapH.toFixed(1)}" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.5"/>`,
  ];

  for (const f of features) {
    const fx = (f.x - f.width / 2) * scale;
    const fz = (f.z - f.depth / 2) * scale;
    const fw = f.width * scale;
    const fd = f.depth * scale;
    const color =
      f.kind === "ZONE" ? "#bfdbfe"
      : f.kind === "ENTRANCE" ? "#6ee7b7"
      : f.kind === "COLUMN" ? "#94a3b8"
      : "#fde68a";
    const opacity = f.kind === "COLUMN" ? "0.7" : "0.35";
    lines.push(
      `<rect x="${fx.toFixed(1)}" y="${fz.toFixed(1)}" width="${fw.toFixed(1)}" height="${fd.toFixed(1)}" fill="${color}" fill-opacity="${opacity}" stroke="#64748b" stroke-width="0.6"/>`,
    );
  }

  for (const e of entities) {
    const cx = e.x * scale;
    const cz = e.z * scale;
    const deg = (-e.rotationY * 180) / Math.PI;
    lines.push(`<g transform="translate(${cx.toFixed(1)}, ${cz.toFixed(1)}) rotate(${deg.toFixed(2)})">`);
    if (e.kind === "ROUND_TABLE") {
      const rx = (e.width * scale) / 2;
      const rz = (e.depth * scale) / 2;
      lines.push(`<ellipse cx="0" cy="0" rx="${rx.toFixed(1)}" ry="${rz.toFixed(1)}" fill="#ffffff" stroke="#334155" stroke-width="1"/>`);
    } else {
      const ew = e.width * scale;
      const ed = e.depth * scale;
      const fill = e.kind === "STAGE" ? "#cbd5e1" : e.kind === "SCREEN" ? "#0ea5e9" : "#ffffff";
      lines.push(`<rect x="${(-ew / 2).toFixed(1)}" y="${(-ed / 2).toFixed(1)}" width="${ew.toFixed(1)}" height="${ed.toFixed(1)}" fill="${fill}" stroke="#334155" stroke-width="1"/>`);
    }
    const seatR = Math.max(1.5, Math.min(4.5, 0.16 * scale));
    for (const s of e.anchors) {
      lines.push(`<circle cx="${(s.x * scale).toFixed(1)}" cy="${(s.z * scale).toFixed(1)}" r="${seatR.toFixed(1)}" fill="#3b82f6"/>`);
    }
    lines.push(`</g>`);
    if (entities.length <= 160) {
      lines.push(
        `<text x="${cx.toFixed(1)}" y="${(cz + 3).toFixed(1)}" text-anchor="middle" font-size="9" fill="#0f172a">${escapeXml(e.name)}</text>`,
      );
    }
  }

  lines.push(`</g></svg>`);
  const safeName = room.name.replace(/[^A-Za-z0-9\u4e00-\u9fa5_-]+/g, "-");
  return { svg: lines.join(""), fileName: `floorplan-${safeName || "venue"}.svg` };
}

/** 触发已确认 2D 会场矢量平面图下载。 */
export function downloadFloorplanSvg(
  room: Pick<VenueRoom, "name" | "width" | "depth">,
  entities: readonly VenueEntity[],
  features: readonly VenueFeature[] = [],
): string {
  const { svg, fileName } = buildFloorplanSvg(room, entities, features);
  const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return fileName;
}
