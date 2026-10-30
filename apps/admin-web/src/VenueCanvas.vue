<script setup lang="ts">
import { Application, Container, Graphics, Text } from "pixi.js";
import { ref, onMounted, onBeforeUnmount, watch } from "vue";
import { sceneEntities } from "./scene";
import { relations } from "./domain";
import type { Seat, Anchor, Kind } from "./domain";
const props = defineProps<{
  caption?: string;
  seats?: Seat[];
  occupied?: Record<string, string>;
  selected?: string;
  definition?: Anchor[];
  kind?: string;
  extraEdge?: boolean;
  relations?: boolean;
  revision?: number;
}>();
const emit = defineEmits<{
  select: [string];
  move: [string, number, number];
}>();
const host = ref<HTMLElement>(),
  error = ref(""),
  zoom = ref(1),
  count = ref(0);
let app: Application | null = null,
  scene: Container | null = null,
  ro: ResizeObserver | null = null,
  dead = false,
  initialized = false,
  drag: { x: number; y: number; sx: number; sy: number } | null = null;
let duration = ref(0);
function fit() {
  if (!app || !scene) return;
  const w = props.definition ? 680 : 1800,
    h = props.definition ? 430 : 1250;
  zoom.value = Math.min(app.screen.width / w, app.screen.height / h) * 0.95;
  scene.scale.set(zoom.value);
  scene.position.set(
    (app.screen.width - w * zoom.value) / 2,
    (app.screen.height - h * zoom.value) / 2,
  );
  draw();
}
function scale(d: number) {
  if (!scene || !app) return;
  const before = zoom.value;
  zoom.value = Math.max(0.15, Math.min(3, zoom.value * d));
  const x = app.screen.width / 2,
    y = app.screen.height / 2;
  scene.position.set(
    x - ((x - scene.x) * zoom.value) / before,
    y - ((y - scene.y) * zoom.value) / before,
  );
  scene.scale.set(zoom.value);
  draw();
}
function label(
  text: string,
  x: number,
  y: number,
  size = 15,
  color = 0x53657e,
) {
  if (!scene) return;
  const t = new Text({
    text,
    style: {
      fontFamily: "-apple-system, PingFang SC, Microsoft YaHei, sans-serif",
      fontSize: size,
      fill: color,
    },
  });
  t.position.set(x, y);
  scene.addChild(t);
}
function draw() {
  if (!scene || !app) return;
  const start = performance.now();
  scene.removeChildren().forEach((c) => c.destroy());
  const g = new Graphics();
  scene.addChild(g);
  for (let x = 0; x < 1900; x += 20)
    for (let y = 0; y < 1300; y += 20) g.circle(x, y, 0.65).fill(0xdce5f3);
  if (props.definition) {
    const anchors = props.definition;
    const px = (a: Anchor) => 340 + a.x * 85,
      py = (a: Anchor) => 205 + a.y * 85;
    if (props.kind === "圆桌")
      g.circle(340, 205, 80)
        .fill(0xeef2f8)
        .stroke({ width: 2, color: 0x8397b5 });
    else if (props.kind === "U 型")
      g.moveTo(250, 140)
        .lineTo(250, 245)
        .lineTo(430, 245)
        .lineTo(430, 140)
        .stroke({ width: 34, color: 0xdce5f1 });
    else if (props.kind === "课桌式") {
      g.roundRect(230, 155, 220, 32, 6)
        .fill(0xe8eef7)
        .stroke({ width: 2, color: 0x8397b5 });
      g.roundRect(230, 225, 220, 32, 6)
        .fill(0xe8eef7)
        .stroke({ width: 2, color: 0x8397b5 });
    } else if (props.kind === "剧院式") label("过道", 350, 205, 13);
    else
      g.roundRect(150, 150, 380, 112, 6)
        .fill(0xeef2f8)
        .stroke({ width: 2, color: 0x8397b5 });
    if (props.relations) {
      const rel = relations({ kind: props.kind as Kind, anchors } as any);
      for (const [aId, bId] of rel.adjacent) {
        const a = anchors.find((x) => x.id === aId)!,
          b = anchors.find((x) => x.id === bId)!;
        g.moveTo(px(a), py(a))
          .lineTo(px(b), py(b))
          .stroke({ width: 3, color: 0x1769ed });
      }
      for (const [aId, bId] of rel.opposite) {
        const a = anchors.find((x) => x.id === aId)!,
          b = anchors.find((x) => x.id === bId)!;
        g.moveTo(px(a), py(a))
          .lineTo(px(b), py(b))
          .stroke({ width: 1, color: 0x9eacc1 });
      }
      if (props.extraEdge && anchors[3] && anchors[4])
        g.moveTo(px(anchors[3]), py(anchors[3]))
          .lineTo(px(anchors[4]), py(anchors[4]))
          .stroke({ width: 4, color: 0xdb414a });
    }
    for (const a of anchors) {
      g.circle(px(a), py(a), 19)
        .fill(a.id === props.selected ? 0xd8e8ff : 0xffffff)
        .stroke({
          width: 2,
          color: a.id === props.selected ? 0x1769ed : 0x7c8fab,
        });
      label(a.code, px(a) - 10, py(a) - 9, 17, 0x17233d);
    }
    label("模板定义 · 不含人员与分配", 195, 365, 15);
    count.value = anchors.length;
  } else {
    const used = new Set(Object.values(props.occupied || {}));
    for (let z = 0; z < 3; z++) {
      g.roundRect(30 + z * 570, 90, 545, 1110, 12)
        .fill({ color: [0xe9f2ff, 0xeaf6f0, 0xfff7e8][z], alpha: 0.7 })
        .stroke({ width: 1, color: 0xc5d3e6 });
      label(`${String.fromCharCode(65 + z)} 区`, 65 + z * 570, 102, 25);
    }
    g.roundRect(550, 10, 650, 50, 6).fill(0xdce4f0);
    label("舞台", 838, 24, 24);
    for (const entity of sceneEntities(props.seats || [])) {
      const x = 0, y = 0;
      const arr = [{ kind: entity.kind }];
      const g = new Graphics();
      g.position.set(entity.x, entity.z);
      g.rotation = entity.rotation * Math.PI / 180;
      scene.addChild(g);
      if (entity.seatIds.includes(props.selected || ''))
        g.roundRect(-25, -25, 50, 50, 4).stroke({ width: 2, color: 0x1769ed });
      if (arr[0].kind === "圆桌")
        g.circle(x, y, 12).fill(0xffffff).stroke({ width: 1, color: 0xaabbd0 });
      else if (arr[0].kind === "U 型")
        g.moveTo(x - 13, y - 12)
          .lineTo(x - 13, y + 12)
          .lineTo(x + 13, y + 12)
          .lineTo(x + 13, y - 12)
          .stroke({ width: 5, color: 0xd0ddec });
      else if (arr[0].kind !== "剧院式")
        g.roundRect(x - 15, y - 5, 30, 10, 2)
          .fill(0xffffff)
          .stroke({ width: 1, color: 0xaabbd0 });
    }
    for (const s of props.seats || []) {
      const selected = s.id === props.selected;
      const color = s.disabled
        ? 0xa8b2c3
        : s.reserved
          ? 0xe3a43a
          : used.has(s.id)
            ? 0x65a3ed
            : 0xffffff;
      g.roundRect(s.x - 3, s.y - 3, 6, 6, 1.7)
        .fill(color)
        .stroke({
          width: selected ? 3 : 0.7,
          color: selected ? 0x075ded : 0x7f9fbe,
        });
      if (selected) {
        g.circle(s.x, s.y, 11).stroke({ width: 2, color: 0x1769ed });
        label(s.code, s.x + 13, s.y - 15, 17, 0x075ded);
      }
    }
    count.value = props.seats?.length || 0;
  }
  app.render();
  duration.value = Math.round((performance.now() - start) * 10) / 10;
}
function click(e: PointerEvent) {
  if (!scene || !app || !host.value) return;
  const b = app.canvas.getBoundingClientRect(),
    x = (e.clientX - b.left - scene.x) / zoom.value,
    y = (e.clientY - b.top - scene.y) / zoom.value;
  if (props.definition) {
    const a = props.definition.find(
      (a) => Math.hypot(x - (340 + a.x * 85), y - (205 + a.y * 85)) < 23,
    );
    if (a) emit("select", a.id);
  } else {
    let best: Seat | undefined,
      dist = 15;
    for (const s of props.seats || []) {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < dist) {
        best = s;
        dist = d;
      }
    }
    if (best) emit("select", best.id);
    else {
      const entity = sceneEntities(props.seats || []).find(e => Math.hypot(e.x - x, e.z - y) < 25);
      if (entity) emit("select", entity.seatIds[0]);
    }
  }
}
function down(e: PointerEvent) {
  if (e.button === 1 || e.altKey) {
    e.preventDefault();
    if (scene) drag = { x: e.clientX, y: e.clientY, sx: scene.x, sy: scene.y };
  }
}
function move(e: PointerEvent) {
  if (drag && scene && app) {
    scene.position.set(
      drag.sx + e.clientX - drag.x,
      drag.sy + e.clientY - drag.y,
    );
    app.render();
  }
}
function up() {
  drag = null;
}
function wheel(e: WheelEvent) {
  e.preventDefault();
  scale(e.deltaY < 0 ? 1.1 : 1 / 1.1);
}
onMounted(async () => {
  try {
    app = new Application();
    await app.init({
      resizeTo: host.value,
      background: 0xfafcff,
      antialias: true,
      autoStart: false,
      resolution: Math.min(devicePixelRatio, 2),
      autoDensity: true,
    });
    initialized = true;
    if (dead) {
      app.destroy(true);
      return;
    }
    host.value!.prepend(app.canvas);
    scene = new Container();
    app.stage.addChild(scene);
    ro = new ResizeObserver(() => {
      if (app && host.value) {
        app.renderer.resize(host.value.clientWidth, host.value.clientHeight);
        fit();
      }
    });
    ro.observe(host.value!);
    app.canvas.addEventListener("click", click);
    app.canvas.addEventListener("pointerdown", down);
    app.canvas.addEventListener("pointermove", move);
    app.canvas.addEventListener("pointerup", up);
    app.canvas.addEventListener("pointerleave", up);
    app.canvas.addEventListener("wheel", wheel, { passive: false });
    fit();
  } catch (e) {
    error.value = String(e);
  }
});
watch(
  () => [
    props.revision,
    props.selected,
    props.definition,
    props.relations,
    props.extraEdge,
  ],
  draw,
  { deep: true },
);
watch(() => props.seats, draw);
onBeforeUnmount(() => {
  dead = true;
  ro?.disconnect();
  if (initialized) app?.destroy(true, { children: true });
});
</script>
<template>
  <div class="canvas-host" ref="host">
    <div v-if="error" class="canvas-error">
      图形初始化失败，请使用下方文字席位选择器。{{ error }}
    </div>
    <div class="canvas-caption">
      {{ caption || (definition ? "模板局部坐标" : "真实样例对象 · 非建筑安全认证") }} ·
      {{ count.toLocaleString() }} {{ definition ? "锚点" : "席" }}
    </div>
    <div class="canvas-controls">
      <button aria-label="缩小画布" @click="scale(0.8)">−</button
      ><span>{{ Math.round(zoom * 100) }}%</span
      ><button aria-label="放大画布" @click="scale(1.25)">＋</button
      ><button @click="fit">适应全场</button>
    </div>
    <div class="canvas-hint">
      Alt＋拖动平移 · 滚轮缩放
      <span>本次绘制 {{ duration }} ms（本机单次观察）</span>
    </div>
  </div>
</template>
