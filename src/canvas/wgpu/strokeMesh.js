import { buildStrokeGeometry } from '../inkStrokeRenderer.js';
import { INK_BRUSH, inkStrokeSize, strokePaintSize } from '../inkStroke.js';
import { strokeOpacity } from '../penStyles.js';

/** Path builder that flattens to polylines, so a stroke's canvas path can be
 * tessellated for the GPU. World units; the tolerance stays under half a device
 * pixel at the highest canvas zoom. */
const FLATNESS = .02;
class ContourBuilder {
  constructor() { this.contours = []; this.current = null; this.convex = true; }
  moveTo(x, y) { this.current = [x, y]; this.contours.push(this.current); }
  lineTo(x, y) { if (this.current) this.current.push(x, y); else this.moveTo(x, y); }
  quadraticCurveTo(cx, cy, x, y) {
    if (!this.current) this.moveTo(cx, cy);
    const points = this.current, x0 = points.at(-2), y0 = points.at(-1);
    // Distance between a quadratic and its chord is |p0 - 2c + p1| / 4, and falls with n².
    const deviation = Math.hypot(x0 - 2 * cx + x, y0 - 2 * cy + y) / 4;
    const steps = Math.max(1, Math.min(32, Math.ceil(Math.sqrt(deviation / FLATNESS))));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      points.push(u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y);
    }
  }
  closePath() { this.current = null; }
  rect(x, y, w, h) { this.contours.push([x, y, x + w, y, x + w, y + h, x, y + h]); this.current = null; }
  arc(cx, cy, radius) {
    if (!(radius > 0)) return;
    const sides = Math.max(8, Math.min(64, Math.ceil(Math.PI * Math.sqrt(radius / (2 * FLATNESS)))));
    const ring = [];
    for (let i = 0; i < sides; i++) { const a = i / sides * Math.PI * 2; ring.push(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius); }
    // Spray stamps open each dot with a moveTo; the ring replaces that stub.
    if (this.current && this.current.length === 2) this.contours.pop();
    this.contours.push(ring); this.current = null;
  }
}

/** A round-capped polyline as the union of discs and quads, all wound the same way. */
function polylineContours(contours, width) {
  const out = new ContourBuilder(), radius = width / 2;
  for (const points of contours) {
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i], y = points[i + 1];
      out.arc(x, y, radius);
      if (i + 2 >= points.length) continue;
      const nx = points[i + 2], ny = points[i + 3], length = Math.hypot(nx - x, ny - y);
      if (length < 1e-4) continue;
      const ox = -(ny - y) / length * radius, oy = (nx - x) / length * radius;
      out.contours.push([x - ox, y - oy, nx - ox, ny - oy, nx + ox, ny + oy, x + ox, y + oy]);
    }
  }
  return out.contours;
}

/** Premultiplied RGBA8 (little endian: R in the low byte) from a CSS hex color. */
function premultiplied(color, alpha) {
  const match = /^#([0-9a-f]{6})$/i.exec(color || '') || /^#([0-9a-f]{6})$/i.exec('#263b35');
  const rgb = parseInt(match[1], 16), a = Math.max(0, Math.min(1, alpha)), byte = v => Math.round(v * a);
  return ((Math.round(a * 255) << 24) | (byte(rgb & 255) << 16) | (byte(rgb >> 8 & 255) << 8) | byte(rgb >> 16 & 255)) >>> 0;
}

/** Only hex colors tessellate; anything else keeps the 2D painter. */
export const hasMeshColor = stroke => !stroke?.color || /^#[0-9a-f]{6}$/i.test(stroke.color);

/** The fields a worker needs to rebuild a stroke, without collaboration metadata. */
export function strokeMeshInput(stroke) {
  return { points: stroke.points, brush: stroke.brush, strokeWidth: stroke.strokeWidth, color: stroke.color, opacity: stroke.opacity,
    simulatePressure: stroke.simulatePressure, rotation: stroke.rotation, shadowEnabled: false };
}

/** Triangulation input for one stroke: the same shape drawStroke() paints. */
export function strokeMeshData(stroke, width, height) {
  const built = buildStrokeGeometry(stroke, width, height, () => new ContourBuilder());
  if (!built.bounds) return null;
  const opacity = strokeOpacity(stroke), brush = stroke.brush;
  const filled = brush === INK_BRUSH || brush === 'pen' || brush === 'highlighter' || brush === 'spray' || built.dot;
  const alpha = brush === INK_BRUSH ? opacity * .94 : brush === 'highlighter' ? opacity * .35 : opacity;
  const fills = [];
  // Overlap is invisible in opaque ink, so separate discs skip the costlier merge.
  const separable = alpha >= 1 && (brush === 'spray' || !filled || built.dot);
  fills.push({ contours: filled ? built.path.contours : polylineContours(built.path.contours, strokePaintSize(stroke)), alpha, convex: separable });
  if (brush === INK_BRUSH && built.bristles && opacity * .05 * (1 - opacity * .94) >= 1 / 255) {
    const bristleWidth = Math.max(.2, inkStrokeSize(stroke.strokeWidth) * .025);
    for (const bristle of built.bristles) fills.push({ contours: polylineContours(bristle.contours, bristleWidth), alpha: opacity * .05, convex: false });
  }
  const angle = (Number(stroke.rotation) || 0) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const { centerX, centerY } = built, coords = [], lengths = [], triples = [];
  for (const fill of fills) {
    const contours = fill.contours.filter(points => points.length >= 6);
    if (!contours.length) continue;
    triples.push(contours.length, premultiplied(stroke.color, fill.alpha), fill.convex ? 1 : 0);
    for (const points of contours) {
      lengths.push(points.length / 2);
      for (let i = 0; i < points.length; i += 2) {
        const x = points[i] - centerX, y = points[i + 1] - centerY;
        coords.push(x * cos - y * sin, x * sin + y * cos);
      }
    }
  }
  if (!triples.length) return null;
  return { originX: centerX, originY: centerY, coords: new Float32Array(coords), lengths: new Uint32Array(lengths), fills: new Uint32Array(triples) };
}

/** Build and upload one stroke. False when it cannot be tessellated. */
export function uploadStrokeMesh(renderer, id, stroke, width, height) {
  const data = strokeMeshData(stroke, width, height);
  return Boolean(data && renderer.set_mesh(id, data.originX, data.originY, data.coords, data.lengths, data.fills));
}
