import * as THREE from "three";
import type { ProjectedSeat } from "./seating-projection";
import type { VenueEntity } from "../types/seating";

type BoxSpec = Readonly<{
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  shade: number;
  rx?: number;
}>;

/**
 * 构建带顶点明暗通道的合并低多边形座椅几何（坐垫、微倾靠背、双立柱支撑、底框与四腿）：
 * 全场万人坐席仍共用单个 InstancedMesh（1 次绘制提交），Three.js 会自动将顶点灰度与
 * instanceColor 状态色相乘，实现既具真实椅型轮廓又能独立区分状态/黑灰椅腿的效果。
 */
export function buildInstancedChairGeometry(): THREE.BufferGeometry {
  const parts: BoxSpec[] = [
    // 主坐垫（完整承受状态色）
    { x: 0, y: 0.425, z: 0.01, w: 0.40, h: 0.065, d: 0.38, shade: 1.0 },
    // 微倾人体工学靠背（sitter 面向 +Z，故靠背在 -Z）
    { x: 0, y: 0.67, z: -0.155, w: 0.38, h: 0.28, d: 0.05, shade: 0.94, rx: -0.1 },
    // 左右靠背支撑立柱
    { x: -0.145, y: 0.54, z: -0.145, w: 0.036, h: 0.27, d: 0.036, shade: 0.42 },
    { x: 0.145, y: 0.54, z: -0.145, w: 0.036, h: 0.27, d: 0.036, shade: 0.42 },
    // 坐下承重框
    { x: 0, y: 0.378, z: 0.01, w: 0.34, h: 0.03, d: 0.32, shade: 0.38 },
    // 四根修长金属椅腿
    { x: -0.145, y: 0.189, z: -0.135, w: 0.034, h: 0.378, d: 0.034, shade: 0.36 },
    { x: 0.145, y: 0.189, z: -0.135, w: 0.034, h: 0.378, d: 0.034, shade: 0.36 },
    { x: -0.145, y: 0.189, z: 0.145, w: 0.034, h: 0.378, d: 0.034, shade: 0.36 },
    { x: 0.145, y: 0.189, z: 0.145, w: 0.034, h: 0.378, d: 0.034, shade: 0.36 },
  ];

  const sample = new THREE.BoxGeometry(1, 1, 1);
  const posPerBox = sample.attributes.position.count;
  const idxPerBox = sample.index!.count;
  sample.dispose();

  const totalVerts = parts.length * posPerBox;
  const totalIndices = parts.length * idxPerBox;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint16Array(totalIndices);

  const transform = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();

  let vertOffset = 0;
  let indexOffset = 0;

  for (const part of parts) {
    const geo = new THREE.BoxGeometry(part.w, part.h, part.d);
    euler.set(part.rx ?? 0, 0, 0);
    quat.setFromEuler(euler);
    pos.set(part.x, part.y, part.z);
    scale.set(1, 1, 1);
    transform.compose(pos, quat, scale);
    geo.applyMatrix4(transform);

    const pAttr = geo.attributes.position;
    const nAttr = geo.attributes.normal;
    positions.set(pAttr.array as Float32Array, vertOffset * 3);
    normals.set(nAttr.array as Float32Array, vertOffset * 3);
    for (let v = 0; v < posPerBox; v += 1) {
      const cIdx = (vertOffset + v) * 3;
      colors[cIdx] = part.shade;
      colors[cIdx + 1] = part.shade;
      colors[cIdx + 2] = part.shade;
    }
    const idxArr = geo.index!.array;
    for (let k = 0; k < idxPerBox; k += 1) {
      indices[indexOffset + k] = vertOffset + idxArr[k];
    }

    geo.dispose();
    vertOffset += posPerBox;
    indexOffset += idxPerBox;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 根据桌型语义与舞台坐标计算每把座椅的合理朝向角（局部 +Z 指向视线方向）：
 * - 圆桌/U形桌：朝向各自桌台中心；
 * - 长桌/课桌式：长边两侧座椅垂直指向桌面对边，端头座椅指向桌台中心；
 * - 剧院看台：有主舞台/大屏时面向舞台（兼容环形体育馆 8 向看台向心聚焦）。
 */
export function computeSeatFacingYaw(
  seat: Pick<ProjectedSeat, "x" | "z">,
  entity: VenueEntity | undefined,
  focalStage: { x: number; z: number } | undefined,
): number {
  if (!entity) {
    if (focalStage) {
      return Math.atan2(focalStage.x - seat.x, focalStage.z - seat.z);
    }
    return Math.PI;
  }

  if (entity.kind === "THEATER") {
    if (focalStage) {
      const dx = focalStage.x - seat.x;
      const dz = focalStage.z - seat.z;
      if (dx * dx + dz * dz > 0.01) {
        return Math.atan2(dx, dz);
      }
    }
    return entity.rotationY + Math.PI;
  }

  if (entity.kind === "LONG_TABLE" || entity.kind === "CLASSROOM") {
    const dxWorld = seat.x - entity.x;
    const dzWorld = seat.z - entity.z;
    const c = Math.cos(entity.rotationY);
    const s = Math.sin(entity.rotationY);
    // 将世界偏移反旋转回桌体局部坐标系，判断坐在长边还是端头。
    const lx = dxWorld * c - dzWorld * s;
    const lz = dxWorld * s + dzWorld * c;
    const halfD = entity.depth / 2;
    const localDirX = Math.abs(lz) >= Math.max(0.15, halfD * 0.45) ? 0 : -Math.sign(lx);
    const localDirZ = Math.abs(lz) >= Math.max(0.15, halfD * 0.45) ? -Math.sign(lz) : 0;
    const wx = localDirX * c + localDirZ * s;
    const wz = -localDirX * s + localDirZ * c;
    if (wx * wx + wz * wz > 0.001) {
      return Math.atan2(wx, wz);
    }
  }

  const dx = entity.x - seat.x;
  const dz = entity.z - seat.z;
  if (dx * dx + dz * dz > 0.001) {
    return Math.atan2(dx, dz);
  }
  return entity.rotationY;
}
