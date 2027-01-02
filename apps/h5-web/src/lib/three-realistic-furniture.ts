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
    { geometry: new THREE.BoxGeometry(0.92, 0.11, 0.84).translate(0, -0.02, -0.04), color: seatMat },
    // 坐垫前缘微圆润收边
    { geometry: new THREE.BoxGeometry(0.90, 0.08, 0.08).translate(0, -0.035, -0.45), color: rimMat },
    // 椅面承重底框
    { geometry: new THREE.BoxGeometry(0.80, 0.055, 0.72).translate(0, -0.095, -0.03), color: frameMat },

    // 微倾人体工学软包靠背（向 +Z 轻仰约 7°）
    {
      geometry: new THREE.BoxGeometry(0.86, 0.42, 0.11).rotateX(0.12).translate(0, 0.255, 0.37),
      color: backMat,
    },
    // 靠背顶部包边装饰条
    {
      geometry: new THREE.BoxGeometry(0.88, 0.055, 0.125).rotateX(0.12).translate(0, 0.47, 0.395),
      color: rimMat,
    },
    // 左右金属靠背支撑立柱
    {
      geometry: new THREE.BoxGeometry(0.085, 0.38, 0.085).rotateX(0.09).translate(-0.34, 0.075, 0.33),
      color: frameMat,
    },
    {
      geometry: new THREE.BoxGeometry(0.085, 0.38, 0.085).rotateX(0.09).translate(0.34, 0.075, 0.33),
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
 * 舞台/复合桌部件统一材质（使用 MeshStandardMaterial 承接场景光照，告别扁平纯色块）。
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
  ]);

  return {
    assets,
    stageMaterial,
    partMaterial,
    dispose: () => {
      chairGeo.dispose();
      roundGeo.dispose();
      rectGeo.dispose();
      chairMat.dispose();
      tableMat.dispose();
      stageMaterial.dispose();
      partMaterial.dispose();
      assets.clear();
    },
  };
}
