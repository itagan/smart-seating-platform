import { renderQrSvg } from "./qrcode";
import type { ProjectedSeat } from "./seating-projection";

export type SeatCardModel = Readonly<{
  seatCode: string;
  attendeeName: string;
  attendeeMeta: string;
  locationLine: string;
  routeLine: string;
  qrSvg: string;
  fileName: string;
}>;

/**
 * 组装离线座位导览卡纯展示数据，方便单测校验字段语义与文件名规范。
 */
export function buildSeatCardModel(
  seat: ProjectedSeat,
  routeText: string,
  shareUrl: string,
): SeatCardModel {
  const attendeeName = seat.person ? seat.person.name : "未指派席位";
  const attendeeMeta = seat.person
    ? [seat.person.department, seat.person.title].filter(Boolean).join(" · ") || "普通参会人"
    : "空座";
  const locationLine = [seat.zoneName || "主会场", seat.entityName].filter(Boolean).join(" · ");
  const safeCode = seat.code.replace(/[^A-Za-z0-9_-]+/g, "-");
  return {
    seatCode: seat.code,
    attendeeName,
    attendeeMeta,
    locationLine,
    routeLine: routeText || "请根据现场导视前往对应区域",
    qrSvg: shareUrl ? renderQrSvg(shareUrl, 220).svg : "",
    fileName: `seat-guide-${safeCode}.png`,
  };
}

/**
 * 在纯前端 Canvas 2D 上绘制 720×960 高清离线座位导览卡并导出 PNG 下载。
 * 无外部字体或网络请求，确保会场弱网/离线场景下仍可稳定保存至手机相册。
 */
export async function exportSeatCardPng(
  seat: ProjectedSeat,
  routeText: string,
  shareUrl: string,
): Promise<string> {
  const model = buildSeatCardModel(seat, routeText, shareUrl);
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 960;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器不支持离线导览卡绘制");

  // 背景与顶部渐变卡片
  ctx.fillStyle = "#f4f7fb";
  ctx.fillRect(0, 0, 720, 960);

  const headerGrad = ctx.createLinearGradient(0, 0, 720, 260);
  headerGrad.addColorStop(0, "#1d4ed8");
  headerGrad.addColorStop(1, "#2563eb");
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, 720, 250);

  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = "600 24px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("智能排座 · 参会人座位导览卡", 48, 64);

  ctx.fillStyle = "#ffffff";
  ctx.font = "800 72px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(model.seatCode, 48, 162);

  ctx.fillStyle = "#dbeafe";
  ctx.font = "500 26px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(model.locationLine, 48, 214);

  // 主体信息白卡
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(40, 286, 640, 620);
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 286, 640, 620);

  ctx.fillStyle = "#0f172a";
  ctx.font = "700 40px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(model.attendeeName, 76, 360);

  ctx.fillStyle = "#64748b";
  ctx.font = "500 24px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(model.attendeeMeta, 76, 404);

  ctx.fillStyle = "#f1f5f9";
  ctx.fillRect(76, 434, 568, 92);
  ctx.fillStyle = "#047857";
  ctx.font = "600 24px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("进场路线指引", 100, 472);
  ctx.fillStyle = "#1e293b";
  ctx.font = "500 22px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(model.routeLine.slice(0, 34), 100, 508);

  if (model.qrSvg) {
    const svgBlob = new Blob([model.qrSvg], { type: "image/svg+xml;charset=utf-8" });
    const svgUrl = URL.createObjectURL(svgBlob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("二维码加载失败"));
        image.src = svgUrl;
      });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(240, 558, 240, 240);
      ctx.drawImage(img, 250, 568, 220, 220);
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
  }

  ctx.fillStyle = "#64748b";
  ctx.font = "500 20px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("微信扫码直达本人席位 · 支持现场离线保存", 360, 848);

  const dataUrl = canvas.toDataURL("image/png");
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = model.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  return model.fileName;
}
