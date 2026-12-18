import { createId } from '../canvasIds.js';
import { normalizeCadShape, snapValue } from './cadModel.js';

/**
 * Pure-JS 3D Primitive Mesh Builder + Exact BSP CSG Boolean Engine (Union / Subtract / Intersect)
 * + Tinkercad Scene Operations (Group / Ungroup / Align / Mirror / Duplicate / Drop) + STL/OBJ Export.
 *
 * Coordinate convention (Tinkercad Z-up right-handed, units in mm):
 * - Workplane lies on Z = 0, centered at (0, 0).
 * - Every primitive is generated closed & manifold in local coordinates
 *   X in [-w/2, +w/2], Y in [-d/2, +d/2], Z in [0, h] so pos = [x, y, 0] sits flush on the Workplane.
 */

const EPSILON = 1e-4;
const MAX_BSP_DEPTH = 44;
const MAX_CSG_POLYGONS = 6000;

// ---------- Vector & Color Helpers ----------

export function parseHexColorRgb(hex) {
  const clean = String(hex || '#3498db').replace('#', '');
  if (clean.length !== 6) return [0.204, 0.596, 0.859];
  const n = parseInt(clean, 16);
  if (!Number.isFinite(n)) return [0.204, 0.596, 0.859];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  clone() { return new Vec3(this.x, this.y, this.z); }
  negated() { return new Vec3(-this.x, -this.y, -this.z); }
  plus(b) { return new Vec3(this.x + b.x, this.y + b.y, this.z + b.z); }
  minus(b) { return new Vec3(this.x - b.x, this.y - b.y, this.z - b.z); }
  times(s) { return new Vec3(this.x * s, this.y * s, this.z * s); }
  dot(b) { return this.x * b.x + this.y * b.y + this.z * b.z; }
  lerp(b, t) { return new Vec3(this.x + (b.x - this.x) * t, this.y + (b.y - this.y) * t, this.z + (b.z - this.z) * t); }
  length() { return Math.hypot(this.x, this.y, this.z); }
  unit() { const l = this.length(); return l > 1e-9 ? this.times(1 / l) : new Vec3(0, 0, 1); }
  cross(b) {
    return new Vec3(
      this.y * b.z - this.z * b.y,
      this.z * b.x - this.x * b.z,
      this.x * b.y - this.y * b.x,
    );
  }
}

class Vertex {
  constructor(pos, normal) {
    this.pos = pos instanceof Vec3 ? pos : new Vec3(pos[0], pos[1], pos[2]);
    this.normal = normal instanceof Vec3 ? normal : new Vec3(normal[0], normal[1], normal[2]);
  }
  clone() { return new Vertex(this.pos.clone(), this.normal.clone()); }
  flip() { this.normal = this.normal.negated(); }
  interpolate(other, t) {
    return new Vertex(this.pos.lerp(other.pos, t), this.normal.lerp(other.normal, t).unit());
  }
}

class Plane {
  constructor(normal, w) { this.normal = normal; this.w = w; }
  clone() { return new Plane(this.normal.clone(), this.w); }
  flip() { this.normal = this.normal.negated(); this.w = -this.w; }
  static fromPoints(a, b, c) {
    const cross = b.minus(a).cross(c.minus(a));
    const len = cross.length();
    if (len < 1e-8) return null;
    const n = cross.times(1 / len);
    return new Plane(n, n.dot(a));
  }
  splitPolygon(polygon, coplanarFront, coplanarBack, front, back) {
    const COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;
    let polygonType = 0;
    const verts = polygon.vertices;
    const types = new Array(verts.length);
    for (let i = 0; i < verts.length; i++) {
      const t = this.normal.dot(verts[i].pos) - this.w;
      const type = t < -EPSILON ? BACK : t > EPSILON ? FRONT : COPLANAR;
      polygonType |= type;
      types[i] = type;
    }
    switch (polygonType) {
      case COPLANAR:
        (this.normal.dot(polygon.plane.normal) > 0 ? coplanarFront : coplanarBack).push(polygon);
        break;
      case FRONT:
        front.push(polygon);
        break;
      case BACK:
        back.push(polygon);
        break;
      case SPANNING: {
        const f = [], b = [];
        for (let i = 0; i < verts.length; i++) {
          const j = (i + 1) % verts.length;
          const ti = types[i], tj = types[j];
          const vi = verts[i], vj = verts[j];
          if (ti !== BACK) f.push(vi);
          if (ti !== FRONT) b.push(ti !== BACK ? vi.clone() : vi);
          if ((ti | tj) === SPANNING) {
            const denom = this.normal.dot(vj.pos.minus(vi.pos));
            const t = Math.abs(denom) > 1e-9 ? Math.max(0, Math.min(1, (this.w - this.normal.dot(vi.pos)) / denom)) : 0.5;
            const v = vi.interpolate(vj, t);
            f.push(v);
            b.push(v.clone());
          }
        }
        if (f.length >= 3) {
          const fp = Polygon.create(f, polygon.shared);
          if (fp) front.push(fp);
        }
        if (b.length >= 3) {
          const bp = Polygon.create(b, polygon.shared);
          if (bp) back.push(bp);
        }
        break;
      }
    }
  }
}

class Polygon {
  constructor(vertices, shared, plane) {
    this.vertices = vertices;
    this.shared = shared;
    this.plane = plane;
  }
  static create(vertices, shared) {
    if (vertices.length < 3) return null;
    // Find first non-collinear triple to compute a robust plane
    let plane = null;
    for (let i = 1; i < vertices.length - 1 && !plane; i++) {
      plane = Plane.fromPoints(vertices[0].pos, vertices[i].pos, vertices[i + 1].pos);
    }
    if (!plane) return null;
    return new Polygon(vertices, shared, plane);
  }
  clone() {
    return new Polygon(this.vertices.map(v => v.clone()), this.shared, this.plane.clone());
  }
  flip() {
    this.vertices.reverse().forEach(v => v.flip());
    this.plane.flip();
  }
}

class BspNode {
  constructor(polygons = null, depth = 0) {
    this.plane = null;
    this.front = null;
    this.back = null;
    this.polygons = [];
    if (polygons?.length) this.build(polygons, depth);
  }
  clone() {
    const node = new BspNode();
    node.plane = this.plane && this.plane.clone();
    node.front = this.front && this.front.clone();
    node.back = this.back && this.back.clone();
    node.polygons = this.polygons.map(p => p.clone());
    return node;
  }
  invert() {
    for (let i = 0; i < this.polygons.length; i++) this.polygons[i].flip();
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    const tmp = this.front;
    this.front = this.back;
    this.back = tmp;
  }
  clipPolygons(polygons) {
    if (!this.plane) return polygons.slice();
    let front = [], back = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  }
  clipTo(bsp) {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  }
  allPolygons(out = []) {
    for (let i = 0; i < this.polygons.length; i++) out.push(this.polygons[i]);
    if (this.front) this.front.allPolygons(out);
    if (this.back) this.back.allPolygons(out);
    return out;
  }
  build(polygons, depth = 0) {
    if (!polygons.length) return;
    if (depth >= MAX_BSP_DEPTH) {
      for (let i = 0; i < polygons.length; i++) this.polygons.push(polygons[i]);
      return;
    }
    if (!this.plane) {
      // Pick middle polygon as splitter to stay balanced on regular meshes
      this.plane = polygons[polygons.length >> 1].plane.clone();
    }
    const front = [], back = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], this.polygons, this.polygons, front, back);
    }
    if (front.length) {
      if (!this.front) this.front = new BspNode();
      this.front.build(front, depth + 1);
    }
    if (back.length) {
      if (!this.back) this.back = new BspNode();
      this.back.build(back, depth + 1);
    }
  }
}

export class CSG {
  constructor(polygons = []) {
    this.polygons = polygons;
  }
  clone() { return new CSG(this.polygons.map(p => p.clone())); }
  union(other) {
    if (!this.polygons.length) return other.clone();
    if (!other.polygons.length) return this.clone();
    if (!aabbOverlaps(polygonsBounds(this.polygons), polygonsBounds(other.polygons))) {
      return new CSG([...this.polygons.map(p => p.clone()), ...other.polygons.map(p => p.clone())]);
    }
    const a = new BspNode(this.clone().polygons);
    const b = new BspNode(other.clone().polygons);
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    const result = a.allPolygons();
    return new CSG(result.length > MAX_CSG_POLYGONS ? result.slice(0, MAX_CSG_POLYGONS) : result);
  }
  subtract(other) {
    if (!this.polygons.length || !other.polygons.length) return this.clone();
    if (!aabbOverlaps(polygonsBounds(this.polygons), polygonsBounds(other.polygons))) {
      return this.clone();
    }
    const a = new BspNode(this.clone().polygons);
    const b = new BspNode(other.clone().polygons);
    a.invert();
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    a.invert();
    const result = a.allPolygons();
    return new CSG(result.length > MAX_CSG_POLYGONS ? result.slice(0, MAX_CSG_POLYGONS) : result);
  }
  intersect(other) {
    if (!this.polygons.length || !other.polygons.length) return new CSG([]);
    const a = new BspNode(this.clone().polygons);
    const b = new BspNode(other.clone().polygons);
    a.invert();
    b.clipTo(a);
    b.invert();
    a.clipTo(b);
    b.clipTo(a);
    a.build(b.allPolygons());
    a.invert();
    return new CSG(a.allPolygons());
  }
}

function polygonsBounds(polygons) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < polygons.length; i++) {
    const verts = polygons[i].vertices;
    for (let j = 0; j < verts.length; j++) {
      const p = verts[j].pos;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
    }
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

function aabbOverlaps(a, b) {
  return a.minX <= b.maxX + EPSILON && a.maxX >= b.minX - EPSILON
    && a.minY <= b.maxY + EPSILON && a.maxY >= b.minY - EPSILON
    && a.minZ <= b.maxZ + EPSILON && a.maxZ >= b.minZ - EPSILON;
}

// ---------- Primitive Polygon Builders ----------

function makePoly(points, shared, smoothNormals = null) {
  if (points.length < 3) return null;
  const vecs = points.map(p => (p instanceof Vec3 ? p : new Vec3(p[0], p[1], p[2])));
  const plane = Plane.fromPoints(vecs[0], vecs[1], vecs[2]);
  if (!plane) return null;
  const verts = vecs.map((pos, idx) => new Vertex(pos, smoothNormals ? smoothNormals[idx] : plane.normal.clone()));
  return new Polygon(verts, shared, plane);
}

function pushTri(out, a, b, c, shared, na = null, nb = null, nc = null) {
  const poly = makePoly([a, b, c], shared, na && nb && nc ? [na, nb, nc] : null);
  if (poly) out.push(poly);
}

function pushQuad(out, a, b, c, d, shared, normals = null) {
  if (normals) {
    pushTri(out, a, b, c, shared, normals[0], normals[1], normals[2]);
    pushTri(out, a, c, d, shared, normals[0], normals[2], normals[3]);
  } else {
    const poly = makePoly([a, b, c, d], shared);
    if (poly) out.push(poly);
  }
}

function buildBoxPolygons(w, d, h, bevel, shared) {
  const b = Math.min(Number(bevel) || 0, Math.min(w, d, h) * 0.35);
  const hx = w / 2, hy = d / 2;
  const polys = [];
  if (b <= 0.05) {
    const v = [
      [-hx, -hy, 0], [hx, -hy, 0], [hx, hy, 0], [-hx, hy, 0],
      [-hx, -hy, h], [hx, -hy, h], [hx, hy, h], [-hx, hy, h],
    ];
    pushQuad(polys, v[0], v[3], v[2], v[1], shared); // bottom (-Z)
    pushQuad(polys, v[4], v[5], v[6], v[7], shared); // top (+Z)
    pushQuad(polys, v[0], v[1], v[5], v[4], shared); // front (-Y)
    pushQuad(polys, v[2], v[3], v[7], v[6], shared); // back (+Y)
    pushQuad(polys, v[1], v[2], v[6], v[5], shared); // right (+X)
    pushQuad(polys, v[3], v[0], v[4], v[7], shared); // left (-X)
    return polys;
  }
  // Chamfered box using 3-tier octagonal extrusion (closed & manifold)
  const ix = hx - b, iy = hy - b;
  const profile = (rx, ry, z) => [
    [rx - b * 0.0, -ry, z],
    [rx, -ry + b * 0.0, z],
  ];
  // Use 8-point chamfered rectangle at z = 0, b, h - b, h
  const oct = (ox, oy, ch, z) => [
    [-ox + ch, -oy, z],
    [ox - ch, -oy, z],
    [ox, -oy + ch, z],
    [ox, oy - ch, z],
    [ox - ch, oy, z],
    [-ox + ch, oy, z],
    [-ox, oy - ch, z],
    [-ox, -oy + ch, z],
  ];
  const rings = [
    oct(ix, iy, b * 0.5, 0),
    oct(hx, hy, b, b),
    oct(hx, hy, b, h - b),
    oct(ix, iy, b * 0.5, h),
  ];
  const n = 8;
  // Bottom cap (CW when viewed from +Z => outward -Z)
  for (let i = 1; i < n - 1; i++) pushTri(polys, rings[0][0], rings[0][i + 1], rings[0][i], shared);
  // Top cap (CCW when viewed from +Z => outward +Z)
  for (let i = 1; i < n - 1; i++) pushTri(polys, rings[3][0], rings[3][i], rings[3][i + 1], shared);
  // Side strips
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < n; i++) {
      const next = (i + 1) % n;
      pushQuad(polys, rings[r][i], rings[r][next], rings[r + 1][next], rings[r + 1][i], shared);
    }
  }
  void profile;
  return polys;
}

function buildExtrudedRingPolygons(ring2d, h, shared, smoothSide = false) {
  const n = ring2d.length;
  const polys = [];
  const bottom = ring2d.map(([x, y]) => new Vec3(x, y, 0));
  const top = ring2d.map(([x, y]) => new Vec3(x, y, h));

  // Bottom cap (-Z)
  let cx = 0, cy = 0;
  for (const [x, y] of ring2d) { cx += x; cy += y; }
  cx /= n; cy /= n;
  const cBot = new Vec3(cx, cy, 0), cTop = new Vec3(cx, cy, h);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    pushTri(polys, cBot, bottom[j], bottom[i], shared);
    pushTri(polys, cTop, top[i], top[j], shared);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (smoothSide) {
      const ni = new Vec3(ring2d[i][0] - cx, ring2d[i][1] - cy, 0).unit();
      const nj = new Vec3(ring2d[j][0] - cx, ring2d[j][1] - cy, 0).unit();
      pushQuad(polys, bottom[i], bottom[j], top[j], top[i], shared, [ni, nj, nj, ni]);
    } else {
      pushQuad(polys, bottom[i], bottom[j], top[j], top[i], shared);
    }
  }
  return polys;
}

function buildCylinderPolygons(w, d, h, sides, shared) {
  const n = Math.max(8, Math.min(48, Math.round(sides || 24)));
  const rx = w / 2, ry = d / 2;
  const ring = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    ring.push([Math.cos(a) * rx, Math.sin(a) * ry]);
  }
  return buildExtrudedRingPolygons(ring, h, shared, n >= 16);
}

function buildPolygonPrismPolygons(w, d, h, sides, shared) {
  const n = Math.max(3, Math.min(12, Math.round(sides || 6)));
  const rx = w / 2, ry = d / 2;
  const ring = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    ring.push([Math.cos(a) * rx, Math.sin(a) * ry]);
  }
  return buildExtrudedRingPolygons(ring, h, shared, false);
}

function buildStarPolygons(w, d, h, points, innerRatio, shared) {
  const count = Math.max(4, Math.min(10, Math.round(points || 5)));
  const inner = Math.max(0.18, Math.min(0.82, Number(innerRatio) || 0.45));
  const rx = w / 2, ry = d / 2;
  const ring = [];
  for (let i = 0; i < count * 2; i++) {
    const a = (i / (count * 2)) * Math.PI * 2 - Math.PI / 2;
    const scale = i % 2 === 0 ? 1 : inner;
    ring.push([Math.cos(a) * rx * scale, Math.sin(a) * ry * scale]);
  }
  return buildExtrudedRingPolygons(ring, h, shared, false);
}

function buildConePolygons(w, d, h, topRadiusRatio, sides, shared) {
  const n = Math.max(3, Math.min(48, Math.round(sides || 24)));
  const rx = w / 2, ry = d / 2;
  const tr = Math.max(0, Math.min(1, Number(topRadiusRatio) || 0));
  const polys = [];
  const bottom = [], top = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + (n === 4 ? Math.PI / 4 : 0);
    const s = n === 4 ? Math.SQRT2 : 1;
    const ca = Math.cos(a) * s, sa = Math.sin(a) * s;
    bottom.push(new Vec3(ca * rx, sa * ry, 0));
    top.push(new Vec3(ca * rx * tr, sa * ry * tr, h));
  }
  const cBot = new Vec3(0, 0, 0), apex = new Vec3(0, 0, h);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    pushTri(polys, cBot, bottom[j], bottom[i], shared);
    if (tr <= 0.01) {
      pushTri(polys, bottom[i], bottom[j], apex, shared);
    } else {
      pushTri(polys, apex, top[i], top[j], shared);
      pushQuad(polys, bottom[i], bottom[j], top[j], top[i], shared);
    }
  }
  return polys;
}

function buildSpherePolygons(w, d, h, sides, half, shared) {
  const segs = Math.max(8, Math.min(32, Math.round(sides || 20)));
  const stacks = Math.max(6, Math.round(segs * (half ? 0.5 : 0.75)));
  const rx = w / 2, ry = d / 2, rz = half ? h : h / 2;
  const zCenter = half ? 0 : h / 2;
  const maxPhi = half ? Math.PI / 2 : Math.PI;
  const polys = [];

  const pt = (phi, theta) => {
    const sp = Math.sin(phi), cp = Math.cos(phi);
    const ct = Math.cos(theta), st = Math.sin(theta);
    const pos = new Vec3(rx * sp * ct, ry * sp * st, zCenter + rz * cp);
    const norm = new Vec3((sp * ct) / Math.max(0.01, rx), (sp * st) / Math.max(0.01, ry), cp / Math.max(0.01, rz)).unit();
    return { pos, norm };
  };

  for (let st = 0; st < stacks; st++) {
    const phi0 = (st / stacks) * maxPhi;
    const phi1 = ((st + 1) / stacks) * maxPhi;
    for (let sg = 0; sg < segs; sg++) {
      const th0 = (sg / segs) * Math.PI * 2;
      const th1 = ((sg + 1) / segs) * Math.PI * 2;
      const p00 = pt(phi0, th0), p10 = pt(phi1, th0), p11 = pt(phi1, th1), p01 = pt(phi0, th1);
      if (st === 0) {
        pushTri(polys, p00.pos, p10.pos, p11.pos, shared, p00.norm, p10.norm, p11.norm);
      } else if (!half && st === stacks - 1) {
        pushTri(polys, p00.pos, p10.pos, p01.pos, shared, p00.norm, p10.norm, p01.norm);
      } else {
        pushQuad(polys, p00.pos, p10.pos, p11.pos, p01.pos, shared, [p00.norm, p10.norm, p11.norm, p01.norm]);
      }
    }
  }
  if (half) {
    const cBot = new Vec3(0, 0, 0);
    for (let sg = 0; sg < segs; sg++) {
      const th0 = (sg / segs) * Math.PI * 2;
      const th1 = ((sg + 1) / segs) * Math.PI * 2;
      const a = new Vec3(Math.cos(th0) * rx, Math.sin(th0) * ry, 0);
      const b = new Vec3(Math.cos(th1) * rx, Math.sin(th1) * ry, 0);
      pushTri(polys, cBot, b, a, shared);
    }
  }
  return polys;
}

function buildRoofPolygons(w, d, h, shared) {
  const hx = w / 2, hy = d / 2;
  const p = [
    [-hx, -hy, 0], [hx, -hy, 0], [hx, hy, 0], [-hx, hy, 0],
    [0, -hy, h], [0, hy, h],
  ];
  const polys = [];
  pushQuad(polys, p[0], p[3], p[2], p[1], shared); // bottom
  pushTri(polys, p[0], p[1], p[4], shared); // front gable
  pushTri(polys, p[2], p[3], p[5], shared); // back gable
  pushQuad(polys, p[1], p[2], p[5], p[4], shared); // right slope
  pushQuad(polys, p[3], p[0], p[4], p[5], shared); // left slope
  return polys;
}

function buildWedgePolygons(w, d, h, shared) {
  const hx = w / 2, hy = d / 2;
  const p = [
    [-hx, -hy, 0], [hx, -hy, 0], [hx, hy, 0], [-hx, hy, 0],
    [-hx, -hy, h], [-hx, hy, h],
  ];
  const polys = [];
  pushQuad(polys, p[0], p[3], p[2], p[1], shared); // bottom
  pushQuad(polys, p[3], p[0], p[4], p[5], shared); // vertical back (-X)
  pushQuad(polys, p[1], p[2], p[5], p[4], shared); // ramp
  pushTri(polys, p[0], p[1], p[4], shared); // front (-Y)
  pushTri(polys, p[2], p[3], p[5], shared); // back (+Y)
  return polys;
}

function buildTorusPolygons(w, d, h, tubeRatio, sides, shared) {
  const uSegs = Math.max(12, Math.min(36, Math.round(sides || 24)));
  const vSegs = Math.max(8, Math.min(20, Math.round(uSegs * 0.6)));
  const tRatio = Math.max(0.08, Math.min(0.48, Number(tubeRatio) || 0.26));
  const majorX = (w / 2) * (1 - tRatio), majorY = (d / 2) * (1 - tRatio);
  const minorXY = (Math.min(w, d) / 2) * tRatio;
  const minorZ = h / 2;
  const zMid = h / 2;
  const polys = [];

  const pt = (u, v) => {
    const cu = Math.cos(u), su = Math.sin(u), cv = Math.cos(v), sv = Math.sin(v);
    const pos = new Vec3(
      (majorX + minorXY * cv) * cu,
      (majorY + minorXY * cv) * su,
      zMid + minorZ * sv,
    );
    const norm = new Vec3(cv * cu, cv * su, sv * (minorXY / Math.max(0.01, minorZ))).unit();
    return { pos, norm };
  };

  for (let i = 0; i < uSegs; i++) {
    const u0 = (i / uSegs) * Math.PI * 2, u1 = ((i + 1) / uSegs) * Math.PI * 2;
    for (let j = 0; j < vSegs; j++) {
      const v0 = (j / vSegs) * Math.PI * 2, v1 = ((j + 1) / vSegs) * Math.PI * 2;
      const a = pt(u0, v0), b = pt(u1, v0), c = pt(u1, v1), dd = pt(u0, v1);
      pushQuad(polys, a.pos, b.pos, c.pos, dd.pos, shared, [a.norm, b.norm, c.norm, dd.norm]);
    }
  }
  return polys;
}

function buildTubePolygons(w, d, h, wallRatio, sides, shared) {
  const n = Math.max(10, Math.min(40, Math.round(sides || 24)));
  const wall = Math.max(0.08, Math.min(0.45, Number(wallRatio) || 0.25));
  const rx = w / 2, ry = d / 2;
  const irx = rx * (1 - wall * 2), iry = ry * (1 - wall * 2);
  const polys = [];
  const oBot = [], oTop = [], iBot = [], iTop = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    oBot.push(new Vec3(ca * rx, sa * ry, 0));
    oTop.push(new Vec3(ca * rx, sa * ry, h));
    iBot.push(new Vec3(ca * irx, sa * iry, 0));
    iTop.push(new Vec3(ca * irx, sa * iry, h));
  }
  for (let k = 0; k < n; k++) {
    const next = (k + 1) % n;
    // Outer wall
    pushQuad(polys, oBot[k], oBot[next], oTop[next], oTop[k], shared);
    // Inner wall (facing inward)
    pushQuad(polys, iBot[next], iBot[k], iTop[k], iTop[next], shared);
    // Top ring
    pushQuad(polys, oTop[k], oTop[next], iTop[next], iTop[k], shared);
    // Bottom ring
    pushQuad(polys, oBot[next], oBot[k], iBot[k], iBot[next], shared);
  }
  return polys;
}

function buildPrimitiveLocalPolygons(shape, shared) {
  const [w, d, h] = shape.size;
  const p = shape.params || {};
  switch (shape.type) {
    case 'box': return buildBoxPolygons(w, d, h, p.bevel, shared);
    case 'cylinder': return buildCylinderPolygons(w, d, h, p.sides, shared);
    case 'sphere': return buildSpherePolygons(w, d, h, p.sides, false, shared);
    case 'half-sphere': return buildSpherePolygons(w, d, h, p.sides, true, shared);
    case 'cone': return buildConePolygons(w, d, h, p.topRadius, p.sides, shared);
    case 'pyramid': return buildConePolygons(w, d, h, 0, p.sides || 4, shared);
    case 'roof': return buildRoofPolygons(w, d, h, shared);
    case 'wedge': return buildWedgePolygons(w, d, h, shared);
    case 'torus': return buildTorusPolygons(w, d, h, p.tube, p.sides, shared);
    case 'tube': return buildTubePolygons(w, d, h, p.wall, p.sides, shared);
    case 'polygon': return buildPolygonPrismPolygons(w, d, h, p.sides, shared);
    case 'star': return buildStarPolygons(w, d, h, p.points, p.innerRatio, shared);
    default: return buildBoxPolygons(w, d, h, 0, shared);
  }
}

// ---------- 3D Rigid + Mirror Transform ----------

export function buildShapeTransform(shape) {
  const [tx, ty, tz] = shape.pos || [0, 0, 0];
  const [rxDeg, ryDeg, rzDeg] = shape.rot || [0, 0, 0];
  const [, , h] = shape.size || [20, 20, 20];
  const mx = shape.mirror?.[0] ? -1 : 1;
  const my = shape.mirror?.[1] ? -1 : 1;
  const mz = shape.mirror?.[2] ? -1 : 1;
  const detSign = mx * my * mz;

  const rx = (rxDeg * Math.PI) / 180;
  const ry = (ryDeg * Math.PI) / 180;
  const rz = (rzDeg * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // R = Rz * Ry * Rx
  const r00 = cz * cy, r01 = cz * sy * sx - sz * cx, r02 = cz * sy * cx + sz * sx;
  const r10 = sz * cy, r11 = sz * sy * sx + cz * cx, r12 = sz * sy * cx - cz * sx;
  const r20 = -sy,     r21 = cy * sx,                r22 = cy * cx;

  // Apply mirror around center [0, 0, h/2], then rotate around center, then translate
  const cz0 = h * 0.5;
  return {
    flipWinding: detSign < 0,
    point(v) {
      const lx = v.x * mx;
      const ly = v.y * my;
      const lz = (v.z - cz0) * mz;
      return new Vec3(
        r00 * lx + r01 * ly + r02 * lz + tx,
        r10 * lx + r11 * ly + r12 * lz + ty,
        r20 * lx + r21 * ly + r22 * lz + tz + cz0,
      );
    },
    normal(n) {
      const nx = n.x * mx, ny = n.y * my, nz = n.z * mz;
      return new Vec3(
        r00 * nx + r01 * ny + r02 * nz,
        r10 * nx + r11 * ny + r12 * nz,
        r20 * nx + r21 * ny + r22 * nz,
      ).unit();
    },
  };
}

function transformPolygons(polygons, xform, overrideColor = null) {
  const out = [];
  for (let i = 0; i < polygons.length; i++) {
    const poly = polygons[i];
    const verts = poly.vertices.map(v => new Vertex(xform.point(v.pos), xform.normal(v.normal)));
    if (xform.flipWinding) verts.reverse();
    const shared = overrideColor ? { color: overrideColor } : poly.shared;
    const next = Polygon.create(verts, shared);
    if (next) out.push(next);
  }
  return out;
}

// ---------- Memoized CSG Evaluation ----------

const csgEvalCache = new Map();
const MAX_CACHE_ENTRIES = 256;

function shapeGeometryKey(shape) {
  if (shape.type === 'group') {
    return JSON.stringify({
      t: 'g', p: shape.pos, s: shape.size, r: shape.rot, m: shape.mirror,
      c: shape.color, mc: shape.multicolor, mode: shape.mode,
      ch: (shape.children || []).map(c => shapeGeometryKey(c)),
    });
  }
  return JSON.stringify({
    t: shape.type, p: shape.pos, s: shape.size, r: shape.rot, m: shape.mirror,
    c: shape.color, mode: shape.mode, pr: shape.params,
  });
}

/** Recursively evaluates a shape or CSG group into world-space polygons. */
export function buildShapeWorldPolygons(shape) {
  const key = shapeGeometryKey(shape);
  const cached = csgEvalCache.get(key);
  if (cached) return cached;

  let polygons;
  if (shape.type === 'group' && shape.children?.length) {
    const solids = [];
    const holes = [];
    for (const child of shape.children) {
      if (child.hidden) continue;
      const childPolys = buildShapeWorldPolygons(child);
      if (!childPolys.length) continue;
      if (child.mode === 'hole') holes.push(new CSG(childPolys));
      else solids.push(new CSG(childPolys));
    }
    let combined = null;
    for (const solid of solids) {
      combined = combined ? combined.union(solid) : solid;
    }
    if (combined) {
      for (const hole of holes) {
        combined = combined.subtract(hole);
      }
      const xform = buildShapeTransform(shape);
      const overrideColor = shape.multicolor ? null : parseHexColorRgb(shape.color);
      polygons = transformPolygons(combined.polygons, xform, overrideColor);
    } else if (holes.length) {
      // Group containing only holes acts as a compound hole
      let compoundHole = holes[0];
      for (let i = 1; i < holes.length; i++) compoundHole = compoundHole.union(holes[i]);
      const xform = buildShapeTransform(shape);
      polygons = transformPolygons(compoundHole.polygons, xform, parseHexColorRgb(shape.color));
    } else {
      polygons = [];
    }
  } else {
    const rgb = parseHexColorRgb(shape.color);
    const localPolys = buildPrimitiveLocalPolygons(shape, { color: rgb });
    const xform = buildShapeTransform(shape);
    polygons = transformPolygons(localPolys, xform);
  }

  if (csgEvalCache.size >= MAX_CACHE_ENTRIES) {
    csgEvalCache.delete(csgEvalCache.keys().next().value);
  }
  csgEvalCache.set(key, polygons);
  return polygons;
}

/** Triangulates world polygons into packed vertex buffers for WebGPU + ray picking. */
function packPolygonsToMesh(polygons, fallbackRgb, alpha = 1) {
  let triCount = 0;
  for (let i = 0; i < polygons.length; i++) {
    const n = polygons[i].vertices.length;
    if (n >= 3) triCount += n - 2;
  }
  // Interleaved vertex: [x, y, z, nx, ny, nz, r, g, b, a] = 10 floats per vertex
  const vertices = new Float32Array(triCount * 3 * 10);
  const positions = new Float32Array(triCount * 9); // for fast ray-triangle picking
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let vi = 0, pi = 0;

  for (let pIdx = 0; pIdx < polygons.length; pIdx++) {
    const poly = polygons[pIdx];
    const verts = poly.vertices;
    if (verts.length < 3) continue;
    const col = poly.shared?.color || fallbackRgb;
    const v0 = verts[0];
    for (let i = 1; i < verts.length - 1; i++) {
      const tri = [v0, verts[i], verts[i + 1]];
      for (let k = 0; k < 3; k++) {
        const { pos, normal } = tri[k];
        if (pos.x < minX) minX = pos.x;
        if (pos.y < minY) minY = pos.y;
        if (pos.z < minZ) minZ = pos.z;
        if (pos.x > maxX) maxX = pos.x;
        if (pos.y > maxY) maxY = pos.y;
        if (pos.z > maxZ) maxZ = pos.z;
        vertices[vi++] = pos.x;
        vertices[vi++] = pos.y;
        vertices[vi++] = pos.z;
        vertices[vi++] = normal.x;
        vertices[vi++] = normal.y;
        vertices[vi++] = normal.z;
        vertices[vi++] = col[0];
        vertices[vi++] = col[1];
        vertices[vi++] = col[2];
        vertices[vi++] = alpha;

        positions[pi++] = pos.x;
        positions[pi++] = pos.y;
        positions[pi++] = pos.z;
      }
    }
  }
  const bounds = triCount > 0
    ? { minX, minY, minZ, maxX, maxY, maxZ }
    : { minX: -10, minY: -10, minZ: 0, maxX: 10, maxY: 10, maxZ: 20 };
  return { vertices, positions, triangleCount: triCount, bounds };
}

/** Extracts crisp feature crease edges (> 24° dihedral angle) for CAD visual clarity. */
function buildCreaseEdges(polygons, color = [0.1, 0.14, 0.22, 0.35], width = 1.1) {
  const edgeMap = new Map();
  const q = v => Math.round(v * 20);
  const keyOf = (a, b) => {
    const ka = `${q(a.x)},${q(a.y)},${q(a.z)}`;
    const kb = `${q(b.x)},${q(b.y)},${q(b.z)}`;
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };
  const lines = [];
  for (let i = 0; i < polygons.length; i++) {
    const poly = polygons[i];
    const verts = poly.vertices;
    const n = poly.plane.normal;
    for (let j = 0; j < verts.length; j++) {
      const a = verts[j].pos, b = verts[(j + 1) % verts.length].pos;
      const key = keyOf(a, b);
      const prev = edgeMap.get(key);
      if (!prev) {
        edgeMap.set(key, { a, b, n, count: 1 });
      } else {
        prev.count++;
        if (prev.count === 2 && prev.n.dot(n) < 0.91) {
          lines.push(a.x, a.y, a.z, b.x, b.y, b.z, color[0], color[1], color[2], color[3], width);
        }
      }
    }
  }
  return lines;
}

/**
 * Evaluates all visible CAD shapes into GPU-ready solid meshes, striped hole meshes,
 * bounding boxes, crease edges, and pickable triangles.
 */
export function evaluateCadScene(shapes = []) {
  const items = [];
  let totalTriangles = 0;
  for (const raw of shapes) {
    if (!raw || raw.hidden) continue;
    const shape = normalizeCadShape(raw);
    const polygons = buildShapeWorldPolygons(shape);
    const rgb = parseHexColorRgb(shape.color);
    const isHole = shape.mode === 'hole';
    const mesh = packPolygonsToMesh(polygons, isHole ? [0.55, 0.62, 0.72] : rgb, isHole ? 0.42 : 1.0);
    const edges = buildCreaseEdges(polygons, isHole ? [0.22, 0.28, 0.38, 0.48] : [0.08, 0.11, 0.18, 0.26], isHole ? 1.15 : 0.95);
    totalTriangles += mesh.triangleCount;
    items.push({
      id: shape.id,
      shape,
      isHole,
      vertices: mesh.vertices,
      positions: mesh.positions,
      triangleCount: mesh.triangleCount,
      bounds: mesh.bounds,
      edges,
    });
  }
  return { items, totalTriangles };
}

export function computeShapeWorldBounds(shape) {
  const polygons = buildShapeWorldPolygons(normalizeCadShape(shape));
  if (!polygons.length) {
    const [x, y, z] = shape.pos || [0, 0, 0];
    const [w, d, h] = shape.size || [20, 20, 20];
    return { minX: x - w / 2, maxX: x + w / 2, minY: y - d / 2, maxY: y + d / 2, minZ: z, maxZ: z + h };
  }
  return polygonsBounds(polygons);
}

export function combineBounds(list) {
  if (!list.length) return null;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const b of list) {
    if (!b) continue;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.minZ < minZ) minZ = b.minZ;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
    if (b.maxZ > maxZ) maxZ = b.maxZ;
  }
  return Number.isFinite(minX) ? { minX, minY, minZ, maxX, maxY, maxZ } : null;
}

// ---------- Tinkercad Modeling Operations ----------

/** Groups selected shapes (solids + holes) into a single non-destructive CSG boolean group. */
export function groupShapes(shapes, selectedIds) {
  const sel = new Set(selectedIds);
  const picked = shapes.filter(s => sel.has(s.id) && !s.locked);
  if (picked.length < 2) return null;
  const bounds = combineBounds(picked.map(computeShapeWorldBounds));
  if (!bounds) return null;
  const cx = Math.round(((bounds.minX + bounds.maxX) / 2) * 100) / 100;
  const cy = Math.round(((bounds.minY + bounds.maxY) / 2) * 100) / 100;
  const cz = Math.round(bounds.minZ * 100) / 100;
  const w = Math.max(1, Math.round((bounds.maxX - bounds.minX) * 100) / 100);
  const d = Math.max(1, Math.round((bounds.maxY - bounds.minY) * 100) / 100);
  const h = Math.max(1, Math.round((bounds.maxZ - bounds.minZ) * 100) / 100);

  const firstSolid = picked.find(s => s.mode !== 'hole') || picked[0];
  const children = picked.map(s => normalizeCadShape({
    ...s,
    pos: [
      Math.round((s.pos[0] - cx) * 100) / 100,
      Math.round((s.pos[1] - cy) * 100) / 100,
      Math.round((s.pos[2] - cz) * 100) / 100,
    ],
  }));
  const group = normalizeCadShape({
    id: createId(),
    type: 'group',
    name: `CSG 그룹 (${picked.length})`,
    mode: picked.every(s => s.mode === 'hole') ? 'hole' : 'solid',
    color: firstSolid.color,
    multicolor: false,
    pos: [cx, cy, cz],
    size: [w, d, h],
    rot: [0, 0, 0],
    children,
  });

  const next = [];
  let inserted = false;
  for (const s of shapes) {
    if (sel.has(s.id) && !s.locked) {
      if (!inserted) { next.push(group); inserted = true; }
    } else {
      next.push(s);
    }
  }
  return { shapes: next, selectedIds: [group.id] };
}

/** Ungroups selected CSG group(s) back into their original world-space shapes. */
export function ungroupShapes(shapes, selectedIds) {
  const sel = new Set(selectedIds);
  const next = [];
  const restoredIds = [];
  let changed = false;

  for (const s of shapes) {
    if (sel.has(s.id) && s.type === 'group' && s.children?.length && !s.locked) {
      changed = true;
      const [gx, gy, gz] = s.pos || [0, 0, 0];
      const [grx, gry, grz] = s.rot || [0, 0, 0];
      const gxform = buildShapeTransform(s);
      for (const child of s.children) {
        const cCenter = new Vec3(child.pos[0], child.pos[1], child.pos[2] + (child.size?.[2] || 20) * 0.5);
        const worldCenter = gxform.point(cCenter);
        const ch = child.size?.[2] || 20;
        const restored = normalizeCadShape({
          ...child,
          id: child.id || createId(),
          pos: [
            Math.round(worldCenter.x * 100) / 100,
            Math.round(worldCenter.y * 100) / 100,
            Math.round((worldCenter.z - ch * 0.5) * 100) / 100,
          ],
          rot: [
            Math.round(((child.rot?.[0] || 0) + grx) * 10) / 10,
            Math.round(((child.rot?.[1] || 0) + gry) * 10) / 10,
            Math.round(((child.rot?.[2] || 0) + grz) * 10) / 10,
          ],
          mirror: [
            Boolean(child.mirror?.[0]) !== Boolean(s.mirror?.[0]),
            Boolean(child.mirror?.[1]) !== Boolean(s.mirror?.[1]),
            Boolean(child.mirror?.[2]) !== Boolean(s.mirror?.[2]),
          ],
        });
        void gx; void gy; void gz;
        next.push(restored);
        restoredIds.push(restored.id);
      }
    } else {
      next.push(s);
    }
  }
  return changed ? { shapes: next, selectedIds: restoredIds } : null;
}

/** Tinkercad 3-axis Align (axis: 'x' | 'y' | 'z', align: 'min' | 'center' | 'max'). */
export function alignShapes(shapes, selectedIds, axis, align) {
  const sel = new Set(selectedIds);
  const targets = shapes.filter(s => sel.has(s.id) && !s.locked);
  if (targets.length < 2) return null;
  const boundsMap = new Map(targets.map(s => [s.id, computeShapeWorldBounds(s)]));
  const all = combineBounds([...boundsMap.values()]);
  if (!all) return null;

  const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const minKey = axis === 'x' ? 'minX' : axis === 'y' ? 'minY' : 'minZ';
  const maxKey = axis === 'x' ? 'maxX' : axis === 'y' ? 'maxY' : 'maxZ';
  const targetVal = align === 'min' ? all[minKey] : align === 'max' ? all[maxKey] : (all[minKey] + all[maxKey]) * 0.5;

  return shapes.map(s => {
    const b = boundsMap.get(s.id);
    if (!b) return s;
    const curVal = align === 'min' ? b[minKey] : align === 'max' ? b[maxKey] : (b[minKey] + b[maxKey]) * 0.5;
    const delta = targetVal - curVal;
    if (Math.abs(delta) < 1e-4) return s;
    const pos = [...s.pos];
    pos[axisIdx] = Math.round((pos[axisIdx] + delta) * 100) / 100;
    return normalizeCadShape({ ...s, pos });
  });
}

/** Flips selected shapes across X, Y, or Z axis. */
export function mirrorShapes(shapes, selectedIds, axis) {
  const sel = new Set(selectedIds);
  const axisIdx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  let changed = false;
  const next = shapes.map(s => {
    if (!sel.has(s.id) || s.locked) return s;
    changed = true;
    const mirror = [Boolean(s.mirror?.[0]), Boolean(s.mirror?.[1]), Boolean(s.mirror?.[2])];
    mirror[axisIdx] = !mirror[axisIdx];
    return normalizeCadShape({ ...s, mirror });
  });
  return changed ? next : null;
}

/** Tinkercad [D] shortcut: drops each selected shape so its lowest point rests on workplaneZ. */
export function dropShapesToWorkplane(shapes, selectedIds, workplaneZ = 0) {
  const sel = new Set(selectedIds);
  let changed = false;
  const next = shapes.map(s => {
    if (!sel.has(s.id) || s.locked) return s;
    const b = computeShapeWorldBounds(s);
    const delta = workplaneZ - b.minZ;
    if (Math.abs(delta) < 1e-3) return s;
    changed = true;
    return normalizeCadShape({
      ...s,
      pos: [s.pos[0], s.pos[1], Math.round((s.pos[2] + delta) * 100) / 100],
    });
  });
  return changed ? next : null;
}

/** Smart duplicates selected shapes with a small Workplane offset. */
export function duplicateShapes(shapes, selectedIds, snapStep = 1) {
  const sel = new Set(selectedIds);
  const clones = [];
  const cloneIds = [];
  const offset = Math.max(4, snapStep * 4);
  const cloneNode = node => normalizeCadShape({
    ...node,
    id: createId(),
    children: node.children ? node.children.map(cloneNode) : undefined,
  });
  for (const s of shapes) {
    if (!sel.has(s.id)) continue;
    const copy = cloneNode({
      ...s,
      pos: [snapValue(s.pos[0] + offset, snapStep), snapValue(s.pos[1] - offset, snapStep), s.pos[2]],
      locked: false,
    });
    clones.push(copy);
    cloneIds.push(copy.id);
  }
  if (!clones.length) return null;
  return { shapes: [...shapes, ...clones], selectedIds: cloneIds };
}

// ---------- 3D Export (ASCII STL & Wavefront OBJ) ----------

export function exportSceneToSTL(evaluated, solidName = 'agora_cad_model') {
  const safeName = String(solidName || 'agora_cad_model').replace(/[^a-zA-Z0-9_-]/g, '_');
  const lines = [`solid ${safeName}`];
  for (const item of evaluated.items || []) {
    if (item.isHole) continue;
    const v = item.vertices;
    for (let i = 0; i < v.length; i += 30) {
      const ax = v[i], ay = v[i + 1], az = v[i + 2];
      const bx = v[i + 10], by = v[i + 11], bz = v[i + 12];
      const cx = v[i + 20], cy = v[i + 21], cz = v[i + 22];
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      lines.push(
        `  facet normal ${nx.toFixed(6)} ${ny.toFixed(6)} ${nz.toFixed(6)}`,
        '    outer loop',
        `      vertex ${ax.toFixed(4)} ${ay.toFixed(4)} ${az.toFixed(4)}`,
        `      vertex ${bx.toFixed(4)} ${by.toFixed(4)} ${bz.toFixed(4)}`,
        `      vertex ${cx.toFixed(4)} ${cy.toFixed(4)} ${cz.toFixed(4)}`,
        '    endloop',
        '  endfacet',
      );
    }
  }
  lines.push(`endsolid ${safeName}`);
  return lines.join('\n');
}

export function exportSceneToOBJ(evaluated, modelName = 'agora_cad_model') {
  const lines = [`# Exported from Agora 3D CAD (WebGPU) - ${modelName}`, '# Units: millimeters (Z-up)'];
  let vertexOffset = 1;
  for (const item of evaluated.items || []) {
    if (item.isHole) continue;
    const name = String(item.shape?.name || item.id).replace(/\s+/g, '_');
    lines.push(`o ${name}`);
    const v = item.vertices;
    const vertCount = v.length / 10;
    for (let i = 0; i < v.length; i += 10) {
      lines.push(`v ${v[i].toFixed(4)} ${v[i + 1].toFixed(4)} ${v[i + 2].toFixed(4)}`);
    }
    for (let i = 0; i < v.length; i += 10) {
      lines.push(`vn ${v[i + 3].toFixed(5)} ${v[i + 4].toFixed(5)} ${v[i + 5].toFixed(5)}`);
    }
    for (let t = 0; t < vertCount; t += 3) {
      const a = vertexOffset + t, b = a + 1, c = a + 2;
      lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
    }
    vertexOffset += vertCount;
  }
  return lines.join('\n');
}
