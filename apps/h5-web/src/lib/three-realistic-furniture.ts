import * as THREE from 'three';
import type { ThreeAsset } from '@itagan/venue-three';

type GeoPart = {
  geometry: THREE.BufferGeometry;
  /** 顶点基础色（与 Three.js instanceColor 相乘，椅面/桌面使用高亮度保留状态色）。 */
  color: string;
};

/**
 * 将多个带独立顶点色的子几何合并为单个非索引 BufferGeometry。
 * - 统一转成 non-indexed，确保 CylinderGeometry（圆桌桌面/立柱）与 BoxGeometry（桌腿/椅腿）安全合并；
 * - 保留各子件平滑法线，在 MeshStandardMaterial 下呈现真实的明暗过渡与高光；
 * - 合并后自动释放全部临时子几何。
 */
function mergeColoredParts(parts: GeoPart[]): THREE.BufferGeometry {
  const expanded = parts.map(({ geometry, color }) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    geometry.dispose();
    return { g, col: new THREE.Color(color) };
  });

  let totalVerts = 0;
  for (const { g } of expanded) {
    totalVerts += g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (const { g, col } of expanded) {
    const p = g.attributes.position as THREE.BufferAttribute;
    const n = g.attributes.normal as THREE.BufferAttribute;
    positions.set(p.array as Float32Array, offset * 3);
    normals.set(n.array as Float32Array, offset * 3);
    for (let i = 0; i < p.count; i += 1) {
      const ci = (offset + i) * 3;
      colors[ci] = col.r;
      colors[ci + 1] = col.g;
      colors[ci + 2] = col.b;
    }
    offset += p.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 宴会椅单位模型（归一化至 [-0.5, 0.5]）：
 * - 对齐 SDK @itagan/venue-three 约定：座椅正面朝向 -Z，靠背位于 +Z；
 * - 坐垫与微倾软包靠背使用接近白色的灰度值（0.94~1.0），完整呈现 instanceColor 状态色；
 * - 立柱、底框、四根细腿与脚垫使用深灰金属明暗（0.24~0.38），自动呈现真实椅腿质感。
 */
export function buildRealisticChairGeometry(): THREE.BufferGeometry {
  const seatMat = '#ffffff';
  const backMat = '#f1f5f9';
  const rimMat = '#d8dee8';
  const frameMat = '#5c6675';
  const legMat = '#4a5360';
  const footMat = '#323943';

  const parts: GeoPart[] = [
    // 主坐垫（柔和厚实软包）
    { geometry: new THREE.BoxGeometry(0.92, 0.11, 0.86).translate(0, -0.02, -0.03), color: seatMat },
    // 椅面承重底框
    { geometry: new THREE.BoxGeometry(0.80, 0.055, 0.72).translate(0, -0.095, -0.03), color: frameMat },

    // 微倾人体工学软包靠背（向 +Z 轻仰约 7°，正面保持完整干净）
    {
      geometry: new THREE.BoxGeometry(0.88, 0.45, 0.105).rotateX(0.12).translate(0, 0.255, 0.375),
      color: backMat,
    },
    // 靠背顶部柔和收边（与靠背同宽同厚，避免突兀外扩）
    {
      geometry: new THREE.BoxGeometry(0.88, 0.04, 0.105).rotateX(0.12).translate(0, 0.48, 0.402),
      color: rimMat,
    },
    // 左右金属靠背支撑立柱置于靠背背面（z > 0.375），不穿透正面软包
    {
      geometry: new THREE.BoxGeometry(0.065, 0.38, 0.055).rotateX(0.12).translate(-0.32, 0.07, 0.41),
      color: frameMat,
    },
    {
      geometry: new THREE.BoxGeometry(0.065, 0.38, 0.055).rotateX(0.12).translate(0.32, 0.07, 0.41),
      color: frameMat,
    },
    // 四根修长金属椅腿（底面精确落在 y = -0.50）
    { geometry: new THREE.BoxGeometry(0.08, 0.385, 0.08).translate(-0.35, -0.285, -0.34), color: legMat },
    { geometry: new THREE.BoxGeometry(0.08, 0.385, 0.08).translate(0.35, -0.285, -0.34), color: legMat },
    { geometry: new THREE.BoxGeometry(0.08, 0.385, 0.08).translate(-0.35, -0.285, 0.31), color: legMat },
    { geometry: new THREE.BoxGeometry(0.08, 0.385, 0.08).translate(0.35, -0.285, 0.31), color: legMat },
    // 脚垫（增加接地视觉锚点）
    { geometry: new THREE.BoxGeometry(0.095, 0.03, 0.095).translate(-0.35, -0.485, -0.34), color: footMat },
    { geometry: new THREE.BoxGeometry(0.095, 0.03, 0.095).translate(0.35, -0.485, -0.34), color: footMat },
    { geometry: new THREE.BoxGeometry(0.095, 0.03, 0.095).translate(-0.35, -0.485, 0.31), color: footMat },
    { geometry: new THREE.BoxGeometry(0.095, 0.03, 0.095).translate(0.35, -0.485, 0.31), color: footMat },
  ];

  return mergeColoredParts(parts);
}

/**
 * 宴会圆桌单位模型（归一化至 [-0.5, 0.5]）：
 * - 顶部浅色亚麻桌布桌面 + 微内收垂边裙边 + 桌面中央浅灰蓝转盘圆盘；
 * - 下部深色金属中柱与加重圆盘底座，消除“实心圆饼”扁平感。
 */
export function buildRealisticRoundTableGeometry(): THREE.BufferGeometry {
  const topCloth = '#f8fafc';
  const skirtCloth = '#e2e8f0';
  const shadowRim = '#cbd5e1';
  const centerpiece = '#d8e3f0';
  const pedestal = '#475569';
  const basePlate = '#334155';

  const parts: GeoPart[] = [
    // 主桌面（36 段圆滑倒角感）
    { geometry: new THREE.CylinderGeometry(0.50, 0.495, 0.075, 36).translate(0, 0.452, 0), color: topCloth },
    // 桌布垂边裙边
    { geometry: new THREE.CylinderGeometry(0.49, 0.475, 0.14, 36).translate(0, 0.35, 0), color: skirtCloth },
    // 裙边下沿内收阴影环
    { geometry: new THREE.CylinderGeometry(0.46, 0.44, 0.035, 32).translate(0, 0.27, 0), color: shadowRim },
    // 桌面中央转盘（Lazy Susan）
    { geometry: new THREE.CylinderGeometry(0.22, 0.225, 0.022, 32).translate(0, 0.495, 0), color: centerpiece },
    // 中心金属支撑立柱
    { geometry: new THREE.CylinderGeometry(0.068, 0.082, 0.72, 20).translate(0, -0.09, 0), color: pedestal },
    // 十字加强连接盘
    { geometry: new THREE.CylinderGeometry(0.24, 0.24, 0.03, 24).translate(0, 0.255, 0), color: pedestal },
    // 底部加重圆盘底座（精确接地 y = -0.50）
    { geometry: new THREE.CylinderGeometry(0.26, 0.285, 0.065, 28).translate(0, -0.4675, 0), color: basePlate },
  ];

  return mergeColoredParts(parts);
}

/**
 * 会议长桌单位模型（归一化至 [-0.5, 0.5]）：
 * - 桌面厚板 + 内收裙板 + 两侧 T 型深色金属桌脚与水平横梁。
 */
export function buildRealisticRectTableGeometry(): THREE.BufferGeometry {
  const topCloth = '#f8fafc';
  const apronColor = '#dbe3ed';
  const metalColor = '#475569';
  const footColor = '#334155';

  const parts: GeoPart[] = [
    // 主桌面
    { geometry: new THREE.BoxGeometry(1.0, 0.065, 1.0).translate(0, 0.4675, 0), color: topCloth },
    // 桌下裙板（微内收增加层次）
    { geometry: new THREE.BoxGeometry(0.92, 0.11, 0.88).translate(0, 0.38, 0), color: apronColor },
    // 中央金属连梁
    { geometry: new THREE.BoxGeometry(0.76, 0.055, 0.08).translate(0, -0.18, 0), color: metalColor },
    // 左右双立柱
    { geometry: new THREE.BoxGeometry(0.065, 0.80, 0.08).translate(-0.38, -0.06, 0), color: metalColor },
    { geometry: new THREE.BoxGeometry(0.065, 0.80, 0.08).translate(0.38, -0.06, 0), color: metalColor },
    // 左右 T 型底座脚（精确接地 y = -0.50）
    { geometry: new THREE.BoxGeometry(0.09, 0.055, 0.72).translate(-0.38, -0.4725, 0), color: footColor },
    { geometry: new THREE.BoxGeometry(0.09, 0.055, 0.72).translate(0.38, -0.4725, 0), color: footColor },
  ];

  return mergeColoredParts(parts);
}

/**
 * 主舞台单位模型（归一化至 [-0.5, 0.5]）：
 * - 深灰地毯台面 + 金属收边条 + 观众侧前缘微光灯带 + 居中双级踏步。
 */
export function buildRealisticStageGeometry(): THREE.BufferGeometry {
  const deck = '#3b4a5e';
  const rim = '#64748b';
  const skirt = '#27313f';
  const accent = '#93c5fd';
  const stepTop = '#475569';

  const parts: GeoPart[] = [
    // 主台体裙板（底面精确落在 y = -0.50）
    { geometry: new THREE.BoxGeometry(0.98, 0.86, 0.90).translate(0, -0.07, -0.04), color: skirt },
    // 顶部地毯台面（微外挑）
    { geometry: new THREE.BoxGeometry(1.0, 0.14, 0.94).translate(0, 0.43, -0.03), color: deck },
    // 前沿收边装饰条
    { geometry: new THREE.BoxGeometry(1.0, 0.06, 0.03).translate(0, 0.47, 0.445), color: rim },
    // 前沿微光指示灯带（观众视角可见）
    { geometry: new THREE.BoxGeometry(0.96, 0.035, 0.02).translate(0, 0.34, 0.42), color: accent },
    // 观众侧居中双级踏步（+Z 方向，总深仍控制在 +0.50 内）
    { geometry: new THREE.BoxGeometry(0.24, 0.52, 0.06).translate(0, -0.24, 0.44), color: stepTop },
    { geometry: new THREE.BoxGeometry(0.24, 0.26, 0.06).translate(0, -0.37, 0.47), color: rim },
  ];

  return mergeColoredParts(parts);
}

/**
 * LED 大屏单位模型（归一化至 [-0.5, 0.5]）：
 * - 超窄金属边框 + 深蓝黑显示面板 + 屏幕底沿微光条 + 落地支撑立柱与底座脚。
 */
export function buildRealisticScreenGeometry(): THREE.BufferGeometry {
  const frame = '#26303d';
  const bezel = '#475569';
  const screen = '#1e3a5f';
  const glow = '#60a5fa';
  const stand = '#334155';

  const parts: GeoPart[] = [
    // 屏体主背框
    { geometry: new THREE.BoxGeometry(1.0, 0.84, 0.28).translate(0, 0.08, 0), color: frame },
    // 正面显示面板（+Z 面向观众）
    { geometry: new THREE.BoxGeometry(0.95, 0.76, 0.04).translate(0, 0.09, 0.145), color: screen },
    // 上下金属窄边框
    { geometry: new THREE.BoxGeometry(1.0, 0.04, 0.05).translate(0, 0.48, 0.14), color: bezel },
    { geometry: new THREE.BoxGeometry(1.0, 0.04, 0.05).translate(0, -0.30, 0.14), color: bezel },
    // 底部亮蓝装饰线
    { geometry: new THREE.BoxGeometry(0.92, 0.025, 0.03).translate(0, -0.26, 0.16), color: glow },
    // 左右落地支撑立柱与底座脚（精确接地 y = -0.50）
    { geometry: new THREE.BoxGeometry(0.06, 0.18, 0.16).translate(-0.32, -0.40, 0), color: stand },
    { geometry: new THREE.BoxGeometry(0.06, 0.18, 0.16).translate(0.32, -0.40, 0), color: stand },
    { geometry: new THREE.BoxGeometry(0.14, 0.045, 0.65).translate(-0.32, -0.4775, 0), color: frame },
    { geometry: new THREE.BoxGeometry(0.14, 0.045, 0.65).translate(0.32, -0.4775, 0), color: frame },
  ];

  return mergeColoredParts(parts);
}

/**
 * 演讲台单位模型（归一化至 [-0.5, 0.5]）：
 * - 稳重底座 + 立柱与前饰板 + 倾斜演讲台面板 + 挡书条 + 鹅颈麦克风。
 */
export function buildRealisticPodiumGeometry(): THREE.BufferGeometry {
  const wood = '#8b5e3c';
  const darkWood = '#5c3d28';
  const trim = '#cbd5e1';
  const mic = '#1e293b';

  const parts: GeoPart[] = [
    // 底部配重基座（精确接地 y = -0.50）
    { geometry: new THREE.BoxGeometry(0.86, 0.09, 0.84).translate(0, -0.455, 0), color: darkWood },
    // 主体斜梯感立柱
    { geometry: new THREE.BoxGeometry(0.68, 0.78, 0.56).translate(0, -0.02, 0.02), color: wood },
    // 正面徽标装饰条（面向观众 +Z）
    { geometry: new THREE.BoxGeometry(0.46, 0.42, 0.04).translate(0, 0.08, 0.30), color: trim },
    // 倾斜阅读面板（面向演讲者）
    { geometry: new THREE.BoxGeometry(0.94, 0.075, 0.82).rotateX(-0.26).translate(0, 0.40, 0), color: wood },
    // 顶部金属挡书沿
    { geometry: new THREE.BoxGeometry(0.92, 0.04, 0.05).translate(0, 0.33, -0.37), color: trim },
    // 细长鹅颈麦克风
    { geometry: new THREE.CylinderGeometry(0.025, 0.025, 0.14, 10).rotateX(0.35).translate(0.18, 0.44, 0.12), color: mic },
  ];

  return mergeColoredParts(parts);
}

/**
 * 音控台单位模型（归一化至 [-0.5, 0.5]）：
 * - 封闭式暗灰台体 + 操作桌面 + 双调音控制面板 + 后侧双倾角监视屏。
 */
export function buildRealisticAvDeskGeometry(): THREE.BufferGeometry {
  const body = '#334155';
  const top = '#475569';
  const consolePad = '#1e293b';
  const monitor = '#0f172a';
  const screenGlow = '#38bdf8';

  const parts: GeoPart[] = [
    // 主柜体（精确接地 y = -0.50）
    { geometry: new THREE.BoxGeometry(0.94, 0.78, 0.78).translate(0, -0.11, 0), color: body },
    // 桌面台板
    { geometry: new THREE.BoxGeometry(1.0, 0.07, 0.90).translate(0, 0.30, 0), color: top },
    // 左右调音台/控台面板
    { geometry: new THREE.BoxGeometry(0.40, 0.04, 0.50).translate(-0.22, 0.35, 0.08), color: consolePad },
    { geometry: new THREE.BoxGeometry(0.30, 0.04, 0.50).translate(0.24, 0.35, 0.08), color: consolePad },
    // 后侧双监视器与支架
    { geometry: new THREE.BoxGeometry(0.05, 0.12, 0.05).translate(-0.20, 0.38, -0.26), color: consolePad },
    { geometry: new THREE.BoxGeometry(0.05, 0.12, 0.05).translate(0.20, 0.38, -0.26), color: consolePad },
    { geometry: new THREE.BoxGeometry(0.32, 0.20, 0.035).translate(-0.20, 0.42, -0.24), color: monitor },
    { geometry: new THREE.BoxGeometry(0.32, 0.20, 0.035).translate(0.20, 0.42, -0.24), color: monitor },
    // 微弱屏幕状态亮边
    { geometry: new THREE.BoxGeometry(0.28, 0.025, 0.02).translate(-0.20, 0.47, -0.215), color: screenGlow },
    { geometry: new THREE.BoxGeometry(0.28, 0.025, 0.02).translate(0.20, 0.47, -0.215), color: screenGlow },
  ];

  return mergeColoredParts(parts);
}

/**
 * 摄像机位单位模型（归一化至 [-0.5, 0.5]）：
 * - 三脚架斜撑 + 云台中心柱 + 摄像机身 + 面向舞台（-Z）的镜头筒。
 */
export function buildRealisticCameraGeometry(): THREE.BufferGeometry {
  const metal = '#334155';
  const body = '#1e293b';
  const lens = '#0f172a';
  const accent = '#64748b';

  const parts: GeoPart[] = [
    // 三脚架斜腿（底端接近 y = -0.50）
    { geometry: new THREE.CylinderGeometry(0.035, 0.025, 0.80, 10).rotateX(0.32).translate(0, -0.14, 0.18), color: metal },
    { geometry: new THREE.CylinderGeometry(0.035, 0.025, 0.80, 10).rotateZ(-0.28).rotateX(-0.18).translate(-0.17, -0.14, -0.10), color: metal },
    { geometry: new THREE.CylinderGeometry(0.035, 0.025, 0.80, 10).rotateZ(0.28).rotateX(-0.18).translate(0.17, -0.14, -0.10), color: metal },
    // 接地脚垫环
    { geometry: new THREE.CylinderGeometry(0.06, 0.06, 0.03, 10).translate(0, -0.485, 0.30), color: accent },
    { geometry: new THREE.CylinderGeometry(0.06, 0.06, 0.03, 10).translate(-0.28, -0.485, -0.18), color: accent },
    { geometry: new THREE.CylinderGeometry(0.06, 0.06, 0.03, 10).translate(0.28, -0.485, -0.18), color: accent },
    // 云台中心柱
    { geometry: new THREE.CylinderGeometry(0.075, 0.075, 0.14, 14).translate(0, 0.25, 0), color: accent },
    // 机身
    { geometry: new THREE.BoxGeometry(0.34, 0.22, 0.42).translate(0, 0.39, 0.04), color: body },
    // 面向舞台（-Z）的长镜头筒
    { geometry: new THREE.CylinderGeometry(0.095, 0.075, 0.28, 16).rotateX(Math.PI / 2).translate(0, 0.39, -0.28), color: lens },
  ];

  return mergeColoredParts(parts);
}

/**
 * 签到台单位模型（归一化至 [-0.5, 0.5]）：
 * - 踢脚内收底座 + 清新青白前饰面 + 高位接待台面与内侧工作台面。
 */
export function buildRealisticReceptionGeometry(): THREE.BufferGeometry {
  const plinth = '#334155';
  const facade = '#f8fafc';
  const accent = '#0d9488';
  const top = '#e2e8f0';

  const parts: GeoPart[] = [
    // 内收踢脚线底座（精确接地 y = -0.50）
    { geometry: new THREE.BoxGeometry(0.94, 0.10, 0.80).translate(0, -0.45, 0), color: plinth },
    // 柜体主立面
    { geometry: new THREE.BoxGeometry(0.98, 0.72, 0.86).translate(0, -0.04, 0), color: facade },
    // 前立面品牌青色装饰腰带
    { geometry: new THREE.BoxGeometry(0.99, 0.10, 0.04).translate(0, 0.10, 0.43), color: accent },
    // 顶部工作台面
    { geometry: new THREE.BoxGeometry(1.0, 0.06, 0.94).translate(0, 0.35, 0), color: top },
    // 外侧加高接待挡板
    { geometry: new THREE.BoxGeometry(1.0, 0.12, 0.24).translate(0, 0.44, 0.35), color: facade },
  ];

  return mergeColoredParts(parts);
}

/**
 * 全部写实程序化 3D 家具与设备资产包（均使用 MeshStandardMaterial 承接场景光照）。
 */
export function createRealisticFurnitureAssets(): {
  assets: Map<string, ThreeAsset>;
  stageMaterial: THREE.MeshStandardMaterial;
  partMaterial: THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const chairGeo = buildRealisticChairGeometry();
  const roundGeo = buildRealisticRoundTableGeometry();
  const rectGeo = buildRealisticRectTableGeometry();
  const stageGeo = buildRealisticStageGeometry();
  const screenGeo = buildRealisticScreenGeometry();
  const podiumGeo = buildRealisticPodiumGeometry();
  const avDeskGeo = buildRealisticAvDeskGeometry();
  const cameraGeo = buildRealisticCameraGeometry();
  const receptionGeo = buildRealisticReceptionGeometry();

  const chairMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.10,
  });
  const tableMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.46,
    metalness: 0.06,
  });
  const equipMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.50,
    metalness: 0.14,
  });
  const stageMaterial = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.74,
    metalness: 0.06,
  });
  const partMaterial = new THREE.MeshStandardMaterial({
    color: '#f1f5f9',
    roughness: 0.52,
    metalness: 0.06,
  });

  const assets = new Map<string, ThreeAsset>([
    ['banquet-chair', { geometry: chairGeo, material: chairMat }],
    ['round-table', { geometry: roundGeo, material: tableMat }],
    ['rect-table', { geometry: rectGeo, material: tableMat }],
    ['stage', { geometry: stageGeo, material: equipMat }],
    ['x-screen', { geometry: screenGeo, material: equipMat }],
    ['x-podium', { geometry: podiumGeo, material: equipMat }],
    ['x-av-desk', { geometry: avDeskGeo, material: equipMat }],
    ['x-camera', { geometry: cameraGeo, material: equipMat }],
    ['x-reception', { geometry: receptionGeo, material: equipMat }],
  ]);

  return {
    assets,
    stageMaterial,
    partMaterial,
    dispose: () => {
      chairGeo.dispose();
      roundGeo.dispose();
      rectGeo.dispose();
      stageGeo.dispose();
      screenGeo.dispose();
      podiumGeo.dispose();
      avDeskGeo.dispose();
      cameraGeo.dispose();
      receptionGeo.dispose();
      chairMat.dispose();
      tableMat.dispose();
      equipMat.dispose();
      stageMaterial.dispose();
      partMaterial.dispose();
      assets.clear();
    },
  };
}
