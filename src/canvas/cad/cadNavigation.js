import { DEFAULT_CAD_VIEW, normalizeCadView } from './cadModel.js';

/**
 * 3D Camera (Perspective & Orthographic), ViewCube presets, Raycasting,
 * and Tinkercad Interactive 3D Gizmo math (Z-up right-handed, mm).
 */

export const CAD_VIEW_PRESETS = {
  home:   { yaw: -0.78, pitch: 0.54 },
  front:  { yaw: -Math.PI / 2, pitch: 0.02 },
  back:   { yaw: Math.PI / 2, pitch: 0.02 },
  right:  { yaw: 0, pitch: 0.02 },
  left:   { yaw: Math.PI, pitch: 0.02 },
  top:    { yaw: -Math.PI / 2, pitch: 1.50 },
  bottom: { yaw: -Math.PI / 2, pitch: -1.50 },
};

export function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3];
    out[col * 4]     = a[0] * b0 + a[4] * b1 + a[8] * b2  + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2  + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

export function mat4PerspectiveZO(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / Math.max(0.1, aspect);
  out[5] = f;
  out[10] = far * nf;
  out[11] = -1;
  out[14] = far * near * nf;
  return out;
}

export function mat4OrthoZO(left, right, bottom, top, near, far) {
  const rl = 1 / (right - left);
  const tb = 1 / (top - bottom);
  const fn = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = 2 * rl;
  out[5] = 2 * tb;
  out[10] = fn;
  out[12] = -(right + left) * rl;
  out[13] = -(top + bottom) * tb;
  out[14] = near * fn;
  out[15] = 1;
  return out;
}

export function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  const zLen = Math.hypot(zx, zy, zz) || 1;
  zx /= zLen; zy /= zLen; zz /= zLen;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xLen = Math.hypot(xx, xy, xz);
  if (xLen < 1e-6) { xx = 1; xy = 0; xz = 0; xLen = 1; }
  xx /= xLen; xy /= xLen; xz /= xLen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const out = new Float32Array(16);
  out[0] = xx; out[4] = xy; out[8] = xz; out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[1] = yx; out[5] = yy; out[9] = yz; out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[2] = zx; out[6] = zy; out[10] = zz; out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[3] = 0;  out[7] = 0;  out[11] = 0;  out[15] = 1;
  return out;
}

export function buildCadCamera(rawView, aspect = 1.25) {
  const view = normalizeCadView(rawView);
  const safeAspect = Math.max(0.2, Number(aspect) || 1.25);
  const fov = (38 * Math.PI) / 180;
  const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
  const target = view.target;
  const eye = [
    target[0] + view.distance * cp * cy,
    target[1] + view.distance * cp * sy,
    target[2] + view.distance * sp,
  ];
  // Basis vectors for picking, panning, and gizmo sizing
  let fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen; fy /= fLen; fz /= fLen;

  let rx = fy * 1 - fz * 0;
  let ry = fz * 0 - fx * 1;
  let rz = 0;
  let rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-5) { rx = -sy; ry = cy; rz = 0; rLen = Math.hypot(rx, ry) || 1; }
  rx /= rLen; ry /= rLen; rz /= rLen;

  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const viewMat = mat4LookAt(eye, target, [0, 0, 1]);
  const orthoHalfH = view.distance * Math.tan(fov * 0.5);
  const projMat = view.ortho
    ? mat4OrthoZO(-orthoHalfH * safeAspect, orthoHalfH * safeAspect, -orthoHalfH, orthoHalfH, 0.5, 1600)
    : mat4PerspectiveZO(fov, safeAspect, 0.5, 1600);
  const mvp = mat4Multiply(projMat, viewMat);

  return {
    view,
    aspect: safeAspect,
    fov,
    ortho: view.ortho,
    orthoHalfH,
    eye,
    target,
    forward: [fx, fy, fz],
    right: [rx, ry, rz],
    up: [ux, uy, uz],
    viewMat,
    projMat,
    mvp,
  };
}

export function projectCadPoint(mvp, x, y, z) {
  const cx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
  const cy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
  const cz = mvp[2] * x + mvp[6] * y + mvp[10] * z + mvp[14];
  const cw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
  if (cw <= 0.001) return null;
  return { nx: cx / cw, ny: cy / cw, nz: cz / cw, w: cw };
}

/** Converts normalized canvas coordinates u, v in [0..1] (top-left origin) to a world-space ray. */
export function screenToRay(u, v, camera) {
  const ndcX = u * 2 - 1;
  const ndcY = 1 - v * 2;
  const { eye, forward, right, up, aspect, fov, ortho, orthoHalfH } = camera;
  if (ortho) {
    const ox = eye[0] + right[0] * (ndcX * orthoHalfH * aspect) + up[0] * (ndcY * orthoHalfH);
    const oy = eye[1] + right[1] * (ndcX * orthoHalfH * aspect) + up[1] * (ndcY * orthoHalfH);
    const oz = eye[2] + right[2] * (ndcX * orthoHalfH * aspect) + up[2] * (ndcY * orthoHalfH);
    return { origin: [ox, oy, oz], dir: [forward[0], forward[1], forward[2]] };
  }
  const tanHalf = Math.tan(fov * 0.5);
  let dx = forward[0] + right[0] * (ndcX * aspect * tanHalf) + up[0] * (ndcY * tanHalf);
  let dy = forward[1] + right[1] * (ndcX * aspect * tanHalf) + up[1] * (ndcY * tanHalf);
  let dz = forward[2] + right[2] * (ndcX * aspect * tanHalf) + up[2] * (ndcY * tanHalf);
  const len = Math.hypot(dx, dy, dz) || 1;
  return { origin: [...eye], dir: [dx / len, dy / len, dz / len] };
}

export function intersectRayZPlane(ray, z = 0) {
  const dz = ray.dir[2];
  if (Math.abs(dz) < 1e-6) return null;
  const t = (z - ray.origin[2]) / dz;
  if (t < 0) return null;
  return [ray.origin[0] + ray.dir[0] * t, ray.origin[1] + ray.dir[1] * t, z];
}

/** Intersects a ray with a vertical plane passing through `anchor` facing the camera horizontally. */
export function intersectRayVerticalPlane(ray, anchor, camera) {
  let nx = camera.eye[0] - anchor[0], ny = camera.eye[1] - anchor[1];
  const nLen = Math.hypot(nx, ny);
  if (nLen < 1e-5) { nx = 1; ny = 0; } else { nx /= nLen; ny /= nLen; }
  const denom = ray.dir[0] * nx + ray.dir[1] * ny;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((anchor[0] - ray.origin[0]) * nx + (anchor[1] - ray.origin[1]) * ny) / denom;
  if (t < 0) return null;
  return [
    ray.origin[0] + ray.dir[0] * t,
    ray.origin[1] + ray.dir[1] * t,
    ray.origin[2] + ray.dir[2] * t,
  ];
}

function rayIntersectsAabb(ray, b) {
  let tmin = -Infinity, tmax = Infinity;
  const o = ray.origin, d = ray.dir;
  const mins = [b.minX, b.minY, b.minZ], maxs = [b.maxX, b.maxY, b.maxZ];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-8) {
      if (o[i] < mins[i] || o[i] > maxs[i]) return false;
    } else {
      let t1 = (mins[i] - o[i]) / d[i];
      let t2 = (maxs[i] - o[i]) / d[i];
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return false;
    }
  }
  return tmax >= 0;
}

/** Möller–Trumbore ray-triangle intersection (returns distance t or null). */
function rayTriangleDist(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const hx = dy * e2z - dz * e2y;
  const hy = dz * e2x - dx * e2z;
  const hz = dx * e2y - dy * e2x;
  const a = e1x * hx + e1y * hy + e1z * hz;
  if (Math.abs(a) < 1e-7) return null;
  const f = 1 / a;
  const sx = ox - ax, sy = oy - ay, sz = oz - az;
  const u = f * (sx * hx + sy * hy + sz * hz);
  if (u < 0 || u > 1) return null;
  const qx = sy * e1z - sz * e1y;
  const qy = sz * e1x - sx * e1z;
  const qz = sx * e1y - sy * e1x;
  const v = f * (dx * qx + dy * qy + dz * qz);
  if (v < 0 || u + v > 1) return null;
  const t = f * (e2x * qx + e2y * qy + e2z * qz);
  return t > 1e-4 ? t : null;
}

/** Picks the closest 3D shape hit by `ray` across all evaluated meshes. */
export function pickCadShape(evaluated, ray) {
  let best = null;
  let bestT = Infinity;
  const [ox, oy, oz] = ray.origin;
  const [dx, dy, dz] = ray.dir;

  for (const item of evaluated.items || []) {
    if (!item.triangleCount || !rayIntersectsAabb(ray, item.bounds)) continue;
    const pos = item.positions;
    for (let i = 0; i < pos.length; i += 9) {
      const t = rayTriangleDist(
        ox, oy, oz, dx, dy, dz,
        pos[i], pos[i + 1], pos[i + 2],
        pos[i + 3], pos[i + 4], pos[i + 5],
        pos[i + 6], pos[i + 7], pos[i + 8],
      );
      if (t !== null && t < bestT) {
        bestT = t;
        best = { id: item.id, distance: t, point: [ox + dx * t, oy + dy * t, oz + dz * t] };
      }
    }
  }
  return best;
}

// ---------- Tinkercad Selection Gizmos ----------

export function computeSelectionGizmos(shape, bounds, camera) {
  if (!shape || !bounds || shape.locked) return null;
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const baseZ = bounds.minZ;
  const topZ = bounds.maxZ;
  const scale = Math.max(1.8, Math.min(5.5, (camera?.view?.distance || 140) * 0.024));
  const liftOffset = Math.max(7, scale * 2.5);
  const rotRadius = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY) * 0.5 + scale * 2.6;

  const handles = [
    // 4 Tinkercad white corner resize handles on shape base
    { id: 'corner-0', kind: 'corner', corner: [-1, -1], pos: [bounds.minX, bounds.minY, baseZ], size: scale, color: [1, 1, 1] },
    { id: 'corner-1', kind: 'corner', corner: [1, -1],  pos: [bounds.maxX, bounds.minY, baseZ], size: scale, color: [1, 1, 1] },
    { id: 'corner-2', kind: 'corner', corner: [1, 1],   pos: [bounds.maxX, bounds.maxY, baseZ], size: scale, color: [1, 1, 1] },
    { id: 'corner-3', kind: 'corner', corner: [-1, 1],  pos: [bounds.minX, bounds.maxY, baseZ], size: scale, color: [1, 1, 1] },
    // Top center white height handle
    { id: 'height', kind: 'height', pos: [cx, cy, topZ], size: scale, color: [1, 1, 1] },
    // Tinkercad iconic black cone lift handle
    { id: 'lift', kind: 'lift', pos: [cx, cy, topZ + liftOffset], size: scale * 1.15, color: [0.11, 0.13, 0.18] },
    // Rotation handle in XY plane
    { id: 'rotate-z', kind: 'rotate', pos: [cx + rotRadius, cy, baseZ + 0.5], size: scale * 0.95, color: [0.06, 0.58, 0.96] },
  ];
  return {
    shapeId: shape.id,
    bounds,
    center: [cx, cy, (baseZ + topZ) * 0.5],
    baseZ,
    topZ,
    rotRadius,
    handles,
  };
}

export function hitTestCadGizmo(gizmos, mvp, px, py, width, height) {
  if (!gizmos?.handles?.length) return null;
  let best = null;
  let bestDist = 15; // generous touch/mouse hit radius in CSS px
  for (const handle of gizmos.handles) {
    const proj = projectCadPoint(mvp, handle.pos[0], handle.pos[1], handle.pos[2]);
    if (!proj) continue;
    const sx = (proj.nx * 0.5 + 0.5) * width;
    const sy = (0.5 - proj.ny * 0.5) * height;
    const d = Math.hypot(px - sx, py - sy);
    if (d < bestDist) {
      bestDist = d;
      best = handle;
    }
  }
  return best;
}

// ---------- Camera Manipulation ----------

export function orbitCadView(view, dx, dy) {
  return normalizeCadView({
    ...view,
    yaw: view.yaw - dx * 0.0085,
    pitch: Math.max(-1.48, Math.min(1.50, view.pitch + dy * 0.0085)),
  });
}

export function panCadView(view, dx, dy, width, height) {
  const cam = buildCadCamera(view, width / Math.max(1, height));
  const worldPerPx = (2 * cam.orthoHalfH) / Math.max(1, height);
  const shiftX = -dx * worldPerPx;
  const shiftY = dy * worldPerPx;
  return normalizeCadView({
    ...view,
    target: [
      view.target[0] + cam.right[0] * shiftX + cam.up[0] * shiftY,
      view.target[1] + cam.right[1] * shiftX + cam.up[1] * shiftY,
      view.target[2] + cam.right[2] * shiftX + cam.up[2] * shiftY,
    ],
  });
}

export function zoomCadView(view, factor) {
  return normalizeCadView({
    ...view,
    distance: Math.max(30, Math.min(500, view.distance * factor)),
  });
}

export function fitCadViewToBounds(view, bounds) {
  if (!bounds) {
    return normalizeCadView({ ...view, ...CAD_VIEW_PRESETS.home, distance: DEFAULT_CAD_VIEW.distance, target: [...DEFAULT_CAD_VIEW.target] });
  }
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ) * 0.5;
  const span = Math.max(18, Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, bounds.maxZ - bounds.minZ));
  return normalizeCadView({
    ...view,
    target: [cx, cy, cz],
    distance: Math.max(48, Math.min(360, span * 2.15)),
  });
}
