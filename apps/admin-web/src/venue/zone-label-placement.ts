/** 坐标和间隔均为 CSS 像素，仅用于当前视口，不参与场景几何或规则计算。 */
export type ScreenBox = Readonly<{ x:number; y:number; width:number; height:number }>;

/** 给文字描边、椅圈与分区边框留出可辨识的间隔。 */
const GAP = 4;

/**
 * 从左向右找可容纳整段文字的水平空隙。障碍按左边界排序后，
 * 碰到重叠项只需跳过右端点，避免按像素试探或依赖物品数组顺序。
 */
function freeRun(left:number, right:number, y:number, width:number, height:number,
  obstacles:readonly ScreenBox[]): ScreenBox | undefined {
  let x = left;
  for (const box of obstacles) {
    if (box.x >= x + width + GAP) break;
    if (box.y >= y + height + GAP || box.y + box.height + GAP <= y) continue;
    x = Math.max(x, box.x + box.width + GAP);
    if (x + width > right) return;
  }
  if (x + width <= right) return { x, y, width, height };
}

/**
 * 先在分区可见部分的上、下沿找空隙。紧贴桌椅的分区可能没有内部留白，
 * 此时只允许紧邻真实上、下边界，不能漂到别的分区或跟随屏外区域出现。
 * 仍放不下时不遮挡座次，保留工具栏的完整名称和分区跳转。
 */
export function placeZoneLabel(zone:ScreenBox, text:Pick<ScreenBox,'width'|'height'>,
  view:ScreenBox, occupied:readonly ScreenBox[], neighbors:readonly ScreenBox[]): ScreenBox | undefined {
  const {width,height} = text;
  const left = Math.max(zone.x,view.x);
  const right = Math.min(zone.x+zone.width,view.x+view.width);
  const top = Math.max(zone.y,view.y);
  const bottom = Math.min(zone.y+zone.height,view.y+view.height);
  if (left >= right || top >= bottom || width <= 0 || height <= 0) return;

  const byLeft = (a:ScreenBox,b:ScreenBox) => a.x-b.x;
  const inside = [...occupied].sort(byLeft);
  if (bottom-top >= height + 2*GAP) {
    for (const y of [top+GAP,bottom-height-GAP]) {
      const position = freeRun(left+GAP,right-GAP,y,width,height,inside);
      if (position) return position;
    }
  }
  const outside = [...inside,...neighbors].sort(byLeft);
  // 短分区允许文字向右延伸，但起点须与本区边缘对齐，不能越过视口。
  const end = Math.min(view.x+view.width,Math.max(right,left+width));
  for (const y of [zone.y-height-GAP,zone.y+zone.height+GAP]) {
    if (y < view.y || y + height > view.y + view.height) continue;
    const position = freeRun(left,end,y,width,height,outside);
    if (position) return position;
  }
}
