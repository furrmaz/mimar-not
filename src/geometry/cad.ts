// Profesyonel panelin CAD çizimi: öğe modeli, otomatik planı çizime açma, geometri (yakalama, kesişim, kırp/uzat),
// SVG (ekran ve pafta) ve DXF çıktısı. Öğeler program.design.cad["<blok>:<kat>"] içinde saklanır.
import type { CadEnt, CadLayer, CadOpenKind, CadSheet, Program, V2 } from "../shared/schema";
import type { BuildingLayout, FloorLayout } from "./layout";
import { commonStairs } from "./layout";
import { furnishFloor, furnitureKey, furnitureSymbol, roomSig } from "./furniture";
import { legacyStairInfo, stairGeom } from "./stair";
import type { Space } from "./dxfwriter";

export type { CadEnt, CadLayer, CadSheet, V2 };

export const DEFAULT_CAD_LAYERS: CadLayer[] = [
  { name: "A-DUVAR", color: "#e8e8e8" },
  { name: "A-KAPI", color: "#4cc38a" },
  { name: "A-PENCERE", color: "#5aa9ff" },
  { name: "A-MAHAL", color: "#f2c14e" },
  { name: "A-OLCU", color: "#ff6b5a" },
  { name: "A-MOBILYA", color: "#9aa0a6" },
  { name: "A-MERDIVEN", color: "#b0b4ba" },
  { name: "A-BALKON", color: "#c58af9" },
  { name: "A-TARAMA", color: "#8a8f98" },
  { name: "A-CIZIM", color: "#ffffff" },
  { name: "A-YAZI", color: "#ffd166" },
];
/** Paftada (beyaz kâğıt) katman rengi: açık ekran renkleri yerine baskı renkleri */
const PLOT: Record<string, string> = {
  "A-DUVAR": "#1d1d1f", "A-KAPI": "#1d1d1f", "A-PENCERE": "#2f6fb0", "A-MAHAL": "#1d1d1f", "A-OLCU": "#7a4e2d",
  "A-MOBILYA": "#55575c", "A-MERDIVEN": "#55575c", "A-BALKON": "#55575c", "A-TARAMA": "#8a8f98", "A-CIZIM": "#1d1d1f", "A-YAZI": "#1d1d1f",
};

export const cadKey = furnitureKey;
export function cadLayers(p: Program): CadLayer[] {
  const own = p.design?.cadLayers ?? [];
  const names = new Set(own.map((l) => l.name));
  return [...own, ...DEFAULT_CAD_LAYERS.filter((l) => !names.has(l.name))];
}
export function cadSheet(p: Program, level: number): CadSheet | undefined {
  const s = p.design?.cad?.[cadKey(p.blockIndex, level)];
  return s && (s.exploded || s.ents.length) ? s : undefined;
}

let seq = 0;
export const newId = () => `c${Date.now().toString(36)}${(seq++).toString(36)}`;

// ---------------------------------------------------------------- vektör yardımcıları
export const add = (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
export const mul = (a: V2, k: number): V2 => [a[0] * k, a[1] * k];
export const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const dot = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
export const dirOf = (deg: number): V2 => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
export const angOf = (v: V2) => (Math.atan2(v[1], v[0]) * 180) / Math.PI;
const norm = (v: V2): V2 => { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; };
const left = (v: V2): V2 => [-v[1], v[0]];
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const rp = (p: V2): V2 => [r3(p[0]), r3(p[1])];

export function segDist(p: V2, a: V2, b: V2) {
  const ab = sub(b, a);
  const L2 = dot(ab, ab);
  const t = L2 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2)) : 0;
  return dist(p, add(a, mul(ab, t)));
}
/** İki doğru parçasının kesişimi; inf: doğrular sonsuz kabul edilir */
export function segX(a: V2, b: V2, c: V2, d: V2, inf = false): { p: V2; t: number; u: number } | null {
  const r = sub(b, a), s = sub(d, c);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(c, a), s) / den, u = cross(sub(c, a), r) / den;
  if (!inf && (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6)) return null;
  return { p: add(a, mul(r, t)), t, u };
}
export function pointInPoly(p: V2, pts: V2[]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function polyArea(pts: V2[]) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) s += cross(pts[i], pts[(i + 1) % pts.length]);
  return s / 2;
}
const inArc = (deg: number, a0: number, a1: number) => {
  const n = (v: number) => ((v % 360) + 360) % 360;
  const s = n(a0), e = n(a1), d = n(deg);
  return s <= e ? d >= s && d <= e : d >= s || d <= e;
};
export function arcFrom3(p1: V2, p2: V2, p3: V2): { c: V2; r: number; a0: number; a1: number } | null {
  const ax = p1[0], ay = p1[1], bx = p2[0], by = p2[1], cx = p3[0], cy = p3[1];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return null;
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const c: V2 = [ux, uy];
  const A1 = angOf(sub(p1, c)), A2 = angOf(sub(p2, c)), A3 = angOf(sub(p3, c));
  // p2 saat yönü tersine p1→p3 arasında mı?
  return inArc(A2, A1, A3) ? { c, r: dist(c, p1), a0: A1, a1: A3 } : { c, r: dist(c, p1), a0: A3, a1: A1 };
}

/** Öğenin doğru parçaları (yakalama, kesişim, kırpma için) */
export function segments(e: CadEnt): [V2, V2][] {
  switch (e.type) {
    case "line": case "wall": case "dim": return [[e.a, e.b]];
    case "pline": case "hatch": {
      const out: [V2, V2][] = [];
      for (let i = 0; i < e.pts.length - 1; i++) out.push([e.pts[i], e.pts[i + 1]]);
      if ((e.type === "hatch" || e.closed) && e.pts.length > 2) out.push([e.pts[e.pts.length - 1], e.pts[0]]);
      return out;
    }
    case "open": { const u = dirOf(e.ang); return [[add(e.c, mul(u, -e.w / 2)), add(e.c, mul(u, e.w / 2))]]; }
    default: return [];
  }
}

export type SnapKind = "uç" | "orta" | "merkez" | "kesişim" | "yakın" | "dik";
export function snapPoints(e: CadEnt): { p: V2; k: SnapKind }[] {
  const out: { p: V2; k: SnapKind }[] = [];
  if (e.type === "circle") { out.push({ p: e.c, k: "merkez" }); for (const a of [0, 90, 180, 270]) out.push({ p: add(e.c, mul(dirOf(a), e.r)), k: "uç" }); return out; }
  if (e.type === "arc") { out.push({ p: e.c, k: "merkez" }, { p: add(e.c, mul(dirOf(e.a0), e.r)), k: "uç" }, { p: add(e.c, mul(dirOf(e.a1), e.r)), k: "uç" }); return out; }
  if (e.type === "text") return [{ p: e.p, k: "uç" }];
  if (e.type === "open") out.push({ p: e.c, k: "merkez" });
  if (e.type === "wall") {
    // duvar yüzlerinin köşeleri de yakalanır
    const n = mul(left(norm(sub(e.b, e.a))), e.t / 2);
    for (const q of [e.a, e.b]) out.push({ p: add(q, n), k: "uç" }, { p: sub(q, n), k: "uç" });
  }
  for (const [a, b] of segments(e)) out.push({ p: a, k: "uç" }, { p: b, k: "uç" }, { p: mul(add(a, b), 0.5), k: "orta" });
  return out;
}

/** Nokta ile öğe arasındaki uzaklık (seçim için) */
export function hitDist(e: CadEnt, p: V2): number {
  switch (e.type) {
    case "wall": {
      const u = norm(sub(e.b, e.a)), q = sub(p, e.a), L = dist(e.a, e.b);
      const s = dot(q, u), n = Math.abs(cross(u, q));
      if (s >= 0 && s <= L && n <= e.t / 2) return 0;
      return segDist(p, e.a, e.b) - e.t / 2;
    }
    case "hatch": return pointInPoly(p, e.pts) ? 0 : Math.min(...segments(e).map(([a, b]) => segDist(p, a, b)));
    case "circle": return Math.abs(dist(p, e.c) - e.r);
    case "arc": {
      if (inArc(angOf(sub(p, e.c)), e.a0, e.a1)) return Math.abs(dist(p, e.c) - e.r);
      return Math.min(dist(p, add(e.c, mul(dirOf(e.a0), e.r))), dist(p, add(e.c, mul(dirOf(e.a1), e.r))));
    }
    case "text": {
      const lines = e.s.split("\n");
      const w = Math.max(...lines.map((l) => l.length)) * e.h * 0.6, h = lines.length * e.h * 1.25;
      const u = dirOf(e.rot ?? 0), q = sub(p, e.p);
      const s = dot(q, u), n = cross(u, q);
      const dx = Math.max(0, Math.abs(s) - w / 2), dy = n > e.h ? n - e.h : n < e.h - h ? e.h - h - n : 0;
      return Math.hypot(dx, dy);
    }
    case "dim": { const [a, b] = dimLine(e); return Math.min(segDist(p, a, b), segDist(p, e.a, a), segDist(p, e.b, b)); }
    case "open": {
      const u = dirOf(e.ang), q = sub(p, e.c);
      const s = dot(q, u), n = cross(u, q);
      const depth = e.kind === "door" || e.kind === "entrance" ? e.w : e.t / 2;
      if (Math.abs(s) <= e.w / 2 && (n * e.swing >= -e.t / 2 && n * e.swing <= depth)) return 0;
      return segDist(p, ...segments(e)[0]);
    }
    default: return Math.min(...segments(e).map(([a, b]) => segDist(p, a, b)), Infinity);
  }
}

export function bbox(e: CadEnt): [V2, V2] {
  let pts: V2[];
  switch (e.type) {
    case "circle": case "arc": pts = [sub(e.c, [e.r, e.r]), add(e.c, [e.r, e.r])]; break;
    case "text": { const w = Math.max(...e.s.split("\n").map((l) => l.length)) * e.h * 0.6; pts = [sub(e.p, [w / 2, e.h * e.s.split("\n").length * 1.25]), add(e.p, [w / 2, e.h])]; break; }
    case "dim": { const [a, b] = dimLine(e); pts = [e.a, e.b, a, b]; break; }
    case "wall": { const n = mul(left(norm(sub(e.b, e.a))), e.t / 2); pts = [add(e.a, n), sub(e.a, n), add(e.b, n), sub(e.b, n)]; break; }
    case "open": { const u = dirOf(e.ang), n = left(u); const d = e.kind === "door" || e.kind === "entrance" ? e.w : e.t / 2; pts = [add(e.c, mul(u, -e.w / 2)), add(e.c, mul(u, e.w / 2)), add(add(e.c, mul(n, e.swing * d)), mul(u, e.w / 2)), sub(e.c, mul(n, e.swing * e.t / 2))]; break; }
    default: pts = segments(e).flat();
  }
  return [[Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))], [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]];
}

export function dimLine(e: Extract<CadEnt, { type: "dim" }>): [V2, V2] {
  const n = mul(left(norm(sub(e.b, e.a))), e.off);
  return [add(e.a, n), add(e.b, n)];
}

// ---------------------------------------------------------------- dönüşümler
export type Xf = (p: V2) => V2;
export function transform(e: CadEnt, f: Xf, opts: { rot?: number; mirror?: boolean; scale?: number } = {}): CadEnt {
  const k = opts.scale ?? 1;
  const A = (deg: number) => (opts.mirror ? opts.rot! * 2 - deg : deg + (opts.rot ?? 0));
  switch (e.type) {
    case "line": case "wall": return { ...e, a: rp(f(e.a)), b: rp(f(e.b)), ...(e.type === "wall" ? { t: r3(e.t * k) } : {}) } as CadEnt;
    case "dim": return { ...e, a: rp(f(e.a)), b: rp(f(e.b)), off: r3((opts.mirror ? -1 : 1) * e.off * k) };
    case "pline": case "hatch": return { ...e, pts: e.pts.map((p) => rp(f(p))) };
    case "circle": return { ...e, c: rp(f(e.c)), r: r3(e.r * k) };
    case "arc": return opts.mirror ? { ...e, c: rp(f(e.c)), a0: A(e.a1), a1: A(e.a0) } : { ...e, c: rp(f(e.c)), r: r3(e.r * k), a0: A(e.a0), a1: A(e.a1) };
    case "text": return { ...e, p: rp(f(e.p)), h: r3(e.h * k), rot: opts.mirror ? e.rot : ((e.rot ?? 0) + (opts.rot ?? 0)) % 360 || undefined };
    case "open": return { ...e, c: rp(f(e.c)), w: r3(e.w * k), ang: opts.mirror ? A(e.ang) : A(e.ang), swing: opts.mirror ? (-e.swing as 1 | -1) : e.swing };
  }
}
export const translate = (e: CadEnt, d: V2) => transform(e, (p) => add(p, d));
export function rotate(e: CadEnt, c: V2, deg: number) {
  const [co, si] = dirOf(deg);
  return transform(e, (p) => { const q = sub(p, c); return add(c, [q[0] * co - q[1] * si, q[0] * si + q[1] * co]); }, { rot: deg });
}
export function mirror(e: CadEnt, a: V2, b: V2) {
  const u = norm(sub(b, a));
  return transform(e, (p) => { const q = sub(p, a); const along = mul(u, dot(q, u)); return add(a, sub(mul(along, 2), q)); }, { rot: angOf(u), mirror: true });
}
export function scale(e: CadEnt, c: V2, k: number) {
  return transform(e, (p) => add(c, mul(sub(p, c), k)), { scale: k });
}

/** Ötele (offset): side noktasının bulunduğu tarafa d kadar paralel kopya */
export function offset(e: CadEnt, d: number, side: V2): CadEnt | null {
  if (e.type === "line" || e.type === "wall") {
    const n = left(norm(sub(e.b, e.a)));
    const s = Math.sign(dot(sub(side, e.a), n)) || 1;
    const v = mul(n, s * d);
    return { ...e, id: newId(), a: rp(add(e.a, v)), b: rp(add(e.b, v)) };
  }
  if (e.type === "circle" || e.type === "arc") {
    const s = dist(side, e.c) > e.r ? 1 : -1;
    const r = e.r + s * d;
    return r > 0 ? { ...e, id: newId(), r: r3(r) } : null;
  }
  if (e.type === "pline" && e.pts.length > 1) {
    const closed = !!e.closed && e.pts.length > 2;
    // tarafı en yakın parçaya göre seç; kapalıysa iç/dış
    const segs = segments(e);
    let s: number;
    if (closed) s = (pointInPoly(side, e.pts) ? -1 : 1) * (polyArea(e.pts) > 0 ? -1 : 1);
    else {
      let best = 0, bd = Infinity;
      segs.forEach(([a, b], i) => { const dd = segDist(side, a, b); if (dd < bd) { bd = dd; best = i; } });
      const [a, b] = segs[best];
      s = Math.sign(dot(sub(side, a), left(norm(sub(b, a))))) || 1;
    }
    const lines = segs.map(([a, b]) => { const v = mul(left(norm(sub(b, a))), s * d); return [add(a, v), add(b, v)] as [V2, V2]; });
    const n = e.pts.length;
    const pts: V2[] = e.pts.map((_, i) => {
      const prev = closed ? lines[(i - 1 + lines.length) % lines.length] : lines[i - 1];
      const next = lines[i] && (closed || i < n - 1) ? lines[i] : undefined;
      if (prev && next) { const x = segX(prev[0], prev[1], next[0], next[1], true); return x ? x.p : next[0]; }
      return next ? next[0] : prev![1];
    });
    return { ...e, id: newId(), pts: pts.map(rp) };
  }
  return null;
}

/** Kesişim / kırpma için öğenin eksen çizgileri (duvar ekseni dahil) */
function cutSegs(ents: CadEnt[], skip: string): [V2, V2][] {
  return ents.filter((e) => e.id !== skip && e.type !== "text" && e.type !== "dim" && e.type !== "open").flatMap(segments);
}
function cutParams(a: V2, b: V2, ents: CadEnt[], skip: string) {
  const ts: number[] = [];
  for (const [c, d] of cutSegs(ents, skip)) { const x = segX(a, b, c, d); if (x && x.t > 1e-4 && x.t < 1 - 1e-4) ts.push(x.t); }
  for (const e of ents) if (e.id !== skip && (e.type === "circle" || e.type === "arc")) ts.push(...circleX(a, b, e).filter((t) => t > 1e-4 && t < 1 - 1e-4));
  return ts.sort((p, q) => p - q);
}
function circleX(a: V2, b: V2, c: { c: V2; r: number; type: string; a0?: number; a1?: number }): number[] {
  const d = sub(b, a), f = sub(a, c.c);
  const A = dot(d, d), B = 2 * dot(f, d), C = dot(f, f) - c.r * c.r;
  const disc = B * B - 4 * A * C;
  if (disc < 0 || !A) return [];
  const sq = Math.sqrt(disc);
  return [(-B - sq) / (2 * A), (-B + sq) / (2 * A)].filter((t) => c.type !== "arc" || inArc(angOf(sub(add(a, mul(d, t)), c.c)), c.a0!, c.a1!));
}
/** Kırp: tıklanan çizginin/duvarın, en yakın iki kesişim arasındaki parçasını siler */
export function trim(ents: CadEnt[], id: string, at: V2): CadEnt[] | null {
  const e = ents.find((q) => q.id === id);
  if (!e || (e.type !== "line" && e.type !== "wall")) return null;
  const ab = sub(e.b, e.a), L2 = dot(ab, ab);
  const t0 = Math.max(0, Math.min(1, dot(sub(at, e.a), ab) / L2));
  const ts = cutParams(e.a, e.b, ents, id);
  const lo = [...ts].reverse().find((t) => t < t0) ?? 0, hi = ts.find((t) => t > t0) ?? 1;
  const rest = ents.filter((q) => q.id !== id);
  const P = (t: number) => rp(add(e.a, mul(ab, t)));
  if (lo > 0) rest.push({ ...e, id: newId(), a: e.a, b: P(lo) });
  if (hi < 1) rest.push({ ...e, id: newId(), a: P(hi), b: e.b });
  return rest;
}
/** Uzat: tıklanan uca en yakın sınır öğesine kadar */
export function extend(ents: CadEnt[], id: string, at: V2): CadEnt[] | null {
  const e = ents.find((q) => q.id === id);
  if (!e || (e.type !== "line" && e.type !== "wall")) return null;
  const endB = dist(at, e.b) < dist(at, e.a);
  const from = endB ? e.a : e.b, to = endB ? e.b : e.a;
  const dir = sub(to, from);
  let best: number | null = null;
  for (const [c, d] of cutSegs(ents, id)) {
    const x = segX(from, to, c, d, true);
    if (!x || x.u < -1e-6 || x.u > 1 + 1e-6 || x.t <= 1 + 1e-6) continue;
    if (best == null || x.t < best) best = x.t;
  }
  if (best == null) return null;
  const np = rp(add(from, mul(dir, best)));
  return ents.map((q) => (q.id === id ? ({ ...e, ...(endB ? { b: np } : { a: np }) } as CadEnt) : q));
}
/** Birleştir (yarıçap 0 köşe): iki çizgi/duvarı kesişimlerine kadar uzatır ya da kırpar; tıklanan taraflar kalır */
export function fillet(ents: CadEnt[], id1: string, p1: V2, id2: string, p2: V2): CadEnt[] | null {
  const e1 = ents.find((q) => q.id === id1), e2 = ents.find((q) => q.id === id2);
  if (!e1 || !e2 || id1 === id2) return null;
  if ((e1.type !== "line" && e1.type !== "wall") || (e2.type !== "line" && e2.type !== "wall")) return null;
  const x = segX(e1.a, e1.b, e2.a, e2.b, true);
  if (!x) return null;
  const fix = (e: typeof e1, p: V2): CadEnt => {
    const ab = sub(e.b, e.a), L2 = dot(ab, ab) || 1;
    const tp = dot(sub(p, e.a), ab) / L2, tx = dot(sub(x.p, e.a), ab) / L2;
    // tıklanan taraf kalır: tıklama kesişimden önceyse a ucu korunur, b ucu kesişime taşınır
    const keepA = tp < tx;
    const other = e === e1 ? e2 : e1;
    // duvarlar köşede birbirinin yarı kalınlığı kadar uzar (dolu köşe)
    const ext = e.type === "wall" && other.type === "wall" ? other.t / 2 : 0;
    const end = add(x.p, mul(norm(keepA ? ab : mul(ab, -1)), ext));
    return { ...e, ...(keepA ? { b: rp(end) } : { a: rp(end) }) } as CadEnt;
  };
  const n1 = fix(e1, p1), n2 = fix(e2, p2);
  return ents.map((q) => (q.id === id1 ? n1 : q.id === id2 ? n2 : q));
}
/** Patlat: çoklu çizgi → çizgiler */
export function explodeEnt(e: CadEnt): CadEnt[] {
  if (e.type !== "pline") return [e];
  return segments(e).map(([a, b]) => ({ id: newId(), layer: e.layer, type: "line", a, b }));
}

// ---------------------------------------------------------------- grip (tutamak) düzenleme
export function grips(e: CadEnt): V2[] {
  switch (e.type) {
    case "line": case "wall": return [e.a, e.b, mul(add(e.a, e.b), 0.5)];
    case "pline": case "hatch": return e.pts;
    case "circle": return [e.c, add(e.c, [e.r, 0])];
    case "arc": return [e.c, add(e.c, mul(dirOf(e.a0), e.r)), add(e.c, mul(dirOf(e.a1), e.r))];
    case "text": return [e.p];
    case "dim": { const [a, b] = dimLine(e); return [e.a, e.b, mul(add(a, b), 0.5)]; }
    case "open": return [e.c];
  }
}
export function moveGrip(e: CadEnt, i: number, p: V2): CadEnt {
  p = rp(p);
  switch (e.type) {
    case "line": case "wall": {
      if (i === 2) { const d = sub(p, mul(add(e.a, e.b), 0.5)); return { ...e, a: rp(add(e.a, d)), b: rp(add(e.b, d)) }; }
      return { ...e, ...(i === 0 ? { a: p } : { b: p }) };
    }
    case "pline": case "hatch": return { ...e, pts: e.pts.map((q, j) => (j === i ? p : q)) };
    case "circle": return i === 0 ? { ...e, c: p } : { ...e, r: r3(Math.max(0.01, dist(p, e.c))) };
    case "arc": return i === 0 ? { ...e, c: p } : { ...e, r: r3(dist(p, e.c)), ...(i === 1 ? { a0: angOf(sub(p, e.c)) } : { a1: angOf(sub(p, e.c)) }) };
    case "text": return { ...e, p };
    case "dim": {
      if (i < 2) return { ...e, ...(i === 0 ? { a: p } : { b: p }) };
      return { ...e, off: r3(cross(norm(sub(e.b, e.a)), sub(p, e.a))) };
    }
    case "open": return { ...e, c: p };
  }
}

// ---------------------------------------------------------------- otomatik planı çizime aç
export type NoId = CadEnt extends infer T ? (T extends CadEnt ? Omit<T, "id"> : never) : never;
export function explodeFloor(L: BuildingLayout, fl: FloorLayout): CadEnt[] {
  const out: CadEnt[] = [];
  const P = (orient: "h" | "v", line: number, u: number): V2 => (orient === "h" ? [u, line] : [line, u]);
  const push = (e: NoId) => out.push({ id: newId(), ...e } as CadEnt);
  // duvarlar: açıklıksız tam çizgiler; kapı/pencere duvarı kendisi keser
  for (const w of fl.wallLines) push({ layer: "A-DUVAR", type: "wall", a: rp(P(w.orient, w.line, w.a)), b: rp(P(w.orient, w.line, w.b)), t: w.thickness });
  for (const o of fl.openings) {
    const kind: CadOpenKind = o.kind;
    push({ layer: o.kind === "window" || o.kind === "balconyDoor" ? "A-PENCERE" : "A-KAPI", type: "open", kind, c: rp(P(o.orient, o.line, o.center)), w: o.width, ang: o.orient === "h" ? 0 : 90, t: o.exterior ? L.extWall : L.intWall, swing: (o.orient === "h" ? o.swing : -o.swing) as 1 | -1, hand: -1 });
  }
  for (const r of fl.rooms) {
    if (r.type === "merdiven") continue;
    const a = r.rect;
    const small = a.w < 2.2 || a.h < 1.6;
    const h = Math.max(0.1, Math.min(small ? 0.16 : 0.25, (a.w - 0.3) / (r.name.length * 0.62)));
    push({ layer: "A-MAHAL", type: "text", p: rp([a.x + a.w / 2, a.y + a.h / 2 + h * 0.4]), h: r3(h), s: `${r.name}\n${(a.w * a.h).toFixed(2)} m²` });
    if (r.void) { push({ layer: "A-CIZIM", type: "line", a: [a.x, a.y], b: [a.x + a.w, a.y + a.h] }); push({ layer: "A-CIZIM", type: "line", a: [a.x, a.y + a.h], b: [a.x + a.w, a.y] }); }
    if (r.name === "Asansör") { push({ layer: "A-MERDIVEN", type: "line", a: [a.x + 0.2, a.y + 0.2], b: [a.x + a.w - 0.2, a.y + a.h - 0.2] }); push({ layer: "A-MERDIVEN", type: "line", a: [a.x + 0.2, a.y + a.h - 0.2], b: [a.x + a.w - 0.2, a.y + 0.2] }); }
  }
  const rectPts = (x: number, y: number, w: number, h: number): V2[] => [rp([x, y]), rp([x + w, y]), rp([x + w, y + h]), rp([x, y + h])];
  for (const o of fl.outdoor) {
    const a = o.rect;
    push({ layer: "A-BALKON", type: "pline", pts: rectPts(a.x, a.y, a.w, a.h), closed: true });
    push({ layer: "A-MAHAL", type: "text", p: rp([a.x + a.w / 2, a.y + a.h / 2]), h: 0.2, s: `${o.name} ${o.area.toFixed(1)} m²` });
  }
  for (const rl of fl.rails ?? []) push({ layer: "A-BALKON", type: "line", a: rp(P(rl.orient, rl.line, rl.a)), b: rp(P(rl.orient, rl.line, rl.b)) });
  for (const cs of commonStairs(L)) {
    const g = stairGeom(cs.rect, cs.info, L.H);
    for (const r of [g.landing, ...g.flights.map((f) => f.rect)]) push({ layer: "A-MERDIVEN", type: "pline", pts: rectPts(r.x, r.y, r.w, r.h), closed: true });
    for (const f of g.flights) for (const [x1, y1, x2, y2] of f.lines) push({ layer: "A-MERDIVEN", type: "line", a: rp([x1, y1]), b: rp([x2, y2]) });
    push({ layer: "A-MERDIVEN", type: "pline", pts: g.path.map(([x, y]) => rp([x, y])) });
    push({ layer: "A-MERDIVEN", type: "text", p: rp(g.labelAt as V2), h: 0.12, s: g.label });
  }
  for (const st of fl.stairs ?? []) {
    const g = stairGeom(st, legacyStairInfo(st, L.H), L.H);
    for (const r of [g.landing, ...g.flights.map((f) => f.rect)]) push({ layer: "A-MERDIVEN", type: "pline", pts: rectPts(r.x, r.y, r.w, r.h), closed: true });
    for (const f of g.flights) for (const [x1, y1, x2, y2] of f.lines) push({ layer: "A-MERDIVEN", type: "line", a: rp([x1, y1]), b: rp([x2, y2]) });
  }
  for (const f of furnishFloor(fl)) for (const pr of furnitureSymbol(f)) {
    if (pr.t === "rect") push({ layer: "A-MOBILYA", type: "pline", pts: rectPts(pr.x, pr.y, pr.w, pr.h), closed: true });
    else if (pr.t === "line") push({ layer: "A-MOBILYA", type: "line", a: rp([pr.x1, pr.y1]), b: rp([pr.x2, pr.y2]) });
    else push({ layer: "A-MOBILYA", type: "circle", c: rp([pr.cx, pr.cy]), r: r3(pr.r) });
  }
  push({ layer: "A-OLCU", type: "dim", a: [0, 0], b: [L.W, 0], off: -1.4 });
  push({ layer: "A-OLCU", type: "dim", a: [L.W, 0], b: [L.W, L.D], off: -1.4 });
  return out;
}
export const floorSig = roomSig;

// ---------------------------------------------------------------- akıllı duvar: açıklıkların kestiği parçalar
export function wallPieces(w: Extract<CadEnt, { type: "wall" }>, opens: Extract<CadEnt, { type: "open" }>[], joints?: Set<string>): [V2, V2][] {
  const u0 = norm(sub(w.b, w.a));
  // başka bir duvarın ucuyla birleşen uç yarım kalınlık uzar: L köşeler dolu çıkar
  const ea = joints?.has(jk(w.a)) ? w.t / 2 : 0, eb = joints?.has(jk(w.b)) ? w.t / 2 : 0;
  w = { ...w, a: sub(w.a, mul(u0, ea)), b: add(w.b, mul(u0, eb)) };
  const u = u0, L = dist(w.a, w.b);
  const cuts: [number, number][] = [];
  for (const o of opens) {
    const du = dirOf(o.ang);
    if (Math.abs(cross(u, du)) > 0.02) continue;
    const q = sub(o.c, w.a);
    if (Math.abs(cross(u, q)) > Math.max(w.t / 2, 0.03)) continue;
    const s = dot(q, u);
    const a = Math.max(0, s - o.w / 2), b = Math.min(L, s + o.w / 2);
    if (b > a) cuts.push([a, b]);
  }
  cuts.sort((p, q) => p[0] - q[0]);
  const out: [V2, V2][] = [];
  let s = 0;
  for (const [a, b] of cuts) { if (a > s + 1e-4) out.push([add(w.a, mul(u, s)), add(w.a, mul(u, a))]); s = Math.max(s, b); }
  if (L > s + 1e-4) out.push([add(w.a, mul(u, s)), w.b]);
  return out;
}
const jk = (p: V2) => `${Math.round(p[0] * 200)},${Math.round(p[1] * 200)}`;
/** İki ya da daha çok duvar ucunun buluştuğu noktalar */
export function wallJoints(walls: Extract<CadEnt, { type: "wall" }>[]): Set<string> {
  const n = new Map<string, number>();
  for (const w of walls) for (const p of [w.a, w.b]) n.set(jk(p), (n.get(jk(p)) ?? 0) + 1);
  return new Set([...n].filter(([, c]) => c > 1).map(([k]) => k));
}
function wallPoly(a: V2, b: V2, t: number): V2[] {
  const n = mul(left(norm(sub(b, a))), t / 2);
  return [add(a, n), add(b, n), sub(b, n), sub(a, n)];
}
/** Kapı / pencere sembolü: yerel çizim komutları (dünya koordinatında) */
function openPrims(o: Extract<CadEnt, { type: "open" }>) {
  const u = dirOf(o.ang), n = left(u);
  const L = (s: number, v: number): V2 => add(o.c, add(mul(u, s), mul(n, v)));
  const lines: { a: V2; b: V2; dash?: boolean; bold?: boolean; glass?: boolean }[] = [];
  // duvardaki boşluk (altlıktaki duvarı örter)
  const gap: V2[] = [L(-o.w / 2, -o.t / 2 - 0.005), L(o.w / 2, -o.t / 2 - 0.005), L(o.w / 2, o.t / 2 + 0.005), L(-o.w / 2, o.t / 2 + 0.005)];
  const polys: V2[][] = [];
  const arcs: V2[][] = [];
  const t = o.t, w = o.w, h = o.hand;
  if (o.kind === "window" || o.kind === "balconyDoor") {
    polys.push([L(-w / 2, -t / 2), L(w / 2, -t / 2), L(w / 2, t / 2), L(-w / 2, t / 2)]);
    for (const k of [-0.15, 0.15]) lines.push({ a: L(-w / 2, k * t), b: L(w / 2, k * t), glass: true });
    if (o.kind === "balconyDoor") lines.push({ a: L(h * w / 2, 0), b: L(h * w / 2, o.swing * w * 0.5) });
  } else if (o.kind === "passage") {
    for (const k of [-t / 2, t / 2]) lines.push({ a: L(-w / 2, k), b: L(w / 2, k), dash: true });
  } else {
    // menteşe hand tarafında; kanat açık (duvara dik), yay kapalı konuma
    const hs = h * w / 2;
    lines.push({ a: L(hs, 0), b: L(hs, o.swing * w), bold: o.kind === "entrance" });
    const pts: V2[] = [];
    for (let i = 0; i <= 16; i++) { const a = (Math.PI / 2) * (i / 16); pts.push(L(hs - h * Math.cos(a) * w, o.swing * Math.sin(a) * w)); }
    arcs.push(pts);
    lines.push({ a: L(-w / 2, -t / 2), b: L(-w / 2, t / 2) }, { a: L(w / 2, -t / 2), b: L(w / 2, t / 2) });
  }
  return { lines, polys, arcs, gap };
}

// ---------------------------------------------------------------- SVG
export interface CadView { X: (x: number) => number; Y: (y: number) => number; S: number }
/** a rengini b'ye k oranında karıştırır (k = a'nın payı) */
export function mix(a: string, b: string, k: number) {
  const h = (c: string) => { const x = c.replace("#", ""); return x.length === 3 ? x.split("").map((q) => parseInt(q + q, 16)) : [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)); };
  const A = h(a), B = h(b);
  if (A.some(isNaN) || B.some(isNaN)) return a;
  return "#" + A.map((v, i) => Math.round(v * k + B[i] * (1 - k)).toString(16).padStart(2, "0")).join("");
}
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const f1 = (v: number) => v.toFixed(1);

/** Öğeleri SVG'ye çizer. plot: beyaz kâğıt (pafta) renkleri; ghost: altlık (soluk, tek renk); sel: seçili öğeler */
export function cadSVG(ents: CadEnt[], layers: CadLayer[], v: CadView, opts: { plot?: boolean; ghost?: string; sel?: Set<string>; hover?: string | null; bg?: string } = {}): string {
  const bg = opts.bg ?? (opts.plot ? "#ffffff" : "#1b1e23");
  const lay = new Map(layers.map((l) => [l.name, l]));
  const vis = ents.filter((e) => lay.get(e.layer)?.visible !== false);
  const col = (e: CadEnt) => {
    if (opts.sel?.has(e.id)) return "#3d8bff";
    if (opts.ghost) return opts.ghost;
    const l = lay.get(e.layer);
    return opts.plot ? PLOT[e.layer] ?? l?.color ?? "#1d1d1f" : l?.color ?? "#ffffff";
  };
  const { X, Y, S } = v;
  const pt = (p: V2) => `${f1(X(p[0]))},${f1(Y(p[1]))}`;
  const sw = (base: number, e: CadEnt) => (opts.sel?.has(e.id) || opts.hover === e.id ? base + 1.2 : base);
  const dashSel = (e: CadEnt) => (opts.sel?.has(e.id) ? ` stroke-dasharray="6 3"` : "");
  const out: string[] = [];
  const opens = vis.filter((e): e is Extract<CadEnt, { type: "open" }> => e.type === "open");
  const walls = vis.filter((e): e is Extract<CadEnt, { type: "wall" }> => e.type === "wall");
  // taramalar en altta
  for (const e of vis) if (e.type === "hatch") {
    const c = col(e);
    if (e.pat === "solid") out.push(`<polygon points="${e.pts.map(pt).join(" ")}" fill="${c}" fill-opacity="${opts.plot ? 0.35 : 0.3}" stroke="none"/>`);
    else {
      const id = `h${e.id}`;
      const g = Math.max(4, 0.15 * S);
      out.push(`<defs><pattern id="${id}" width="${f1(g)}" height="${f1(g)}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${f1(g)}" stroke="${c}" stroke-width="0.8"/>${e.pat === "ansi37" ? `<line x1="0" y1="${f1(g / 2)}" x2="${f1(g)}" y2="${f1(g / 2)}" stroke="${c}" stroke-width="0.8"/>` : ""}</pattern></defs>`);
      out.push(`<polygon points="${e.pts.map(pt).join(" ")}" fill="url(#${id})" stroke="${c}" stroke-width="${sw(0.6, e)}"${dashSel(e)}/>`);
    }
  }
  // duvarlar: önce kontur (geniş çizgi), sonra dolgu → birleşim yerlerinde iç çizgi kalmaz
  const wallFill = (e: Extract<CadEnt, { type: "wall" }>) => (opts.sel?.has(e.id) ? "#3d8bff" : opts.ghost ? opts.ghost : opts.plot ? (e.t >= 0.2 ? "#1d1d1f" : "#3b3b3e") : col(e));
  const wallPoche = (e: Extract<CadEnt, { type: "wall" }>) => (opts.plot ? wallFill(e) : mix(wallFill(e), bg, opts.ghost ? 0.2 : 0.38));
  const joints = wallJoints(walls);
  const pieces = walls.map((w) => ({ w, ps: wallPieces(w, opens, joints) }));
  if (!opts.plot) for (const { w, ps } of pieces) for (const [a, b] of ps) out.push(`<polygon points="${wallPoly(a, b, w.t).map(pt).join(" ")}" fill="none" stroke="${wallFill(w)}" stroke-width="${sw(1.4, w)}"/>`);
  for (const { w, ps } of pieces) for (const [a, b] of ps) out.push(`<polygon points="${wallPoly(a, b, w.t).map(pt).join(" ")}" fill="${wallPoche(w)}" stroke="none"/>`);
  for (const e of vis) {
    const c = col(e);
    switch (e.type) {
      case "line": out.push(`<line x1="${f1(X(e.a[0]))}" y1="${f1(Y(e.a[1]))}" x2="${f1(X(e.b[0]))}" y2="${f1(Y(e.b[1]))}" stroke="${c}" stroke-width="${sw(1, e)}"${dashSel(e)}/>`); break;
      case "pline": out.push(`<${e.closed ? "polygon" : "polyline"} points="${e.pts.map(pt).join(" ")}" fill="none" stroke="${c}" stroke-width="${sw(1, e)}"${dashSel(e)}/>`); break;
      case "circle": out.push(`<circle cx="${f1(X(e.c[0]))}" cy="${f1(Y(e.c[1]))}" r="${f1(e.r * S)}" fill="none" stroke="${c}" stroke-width="${sw(1, e)}"${dashSel(e)}/>`); break;
      case "arc": {
        const p0 = add(e.c, mul(dirOf(e.a0), e.r)), p1 = add(e.c, mul(dirOf(e.a1), e.r));
        const span = (((e.a1 - e.a0) % 360) + 360) % 360;
        // y ekseni SVG'de ters: saat yönü tersine yay SVG'de sweep 0
        out.push(`<path d="M${pt(p0)} A${f1(e.r * S)} ${f1(e.r * S)} 0 ${span > 180 ? 1 : 0} 0 ${pt(p1)}" fill="none" stroke="${c}" stroke-width="${sw(1, e)}"${dashSel(e)}/>`);
        break;
      }
      case "text": {
        const lines = e.s.split("\n");
        const hp = e.h * S;
        const rot = -(e.rot ?? 0);
        const x = X(e.p[0]), y = Y(e.p[1]);
        out.push(`<text x="${f1(x)}" y="${f1(y)}" font-size="${f1(hp)}" fill="${c}" text-anchor="middle" font-family="Inter, 'Segoe UI', Arial, sans-serif"${rot ? ` transform="rotate(${f1(rot)} ${f1(x)} ${f1(y)})"` : ""}${opts.plot ? ` paint-order="stroke" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"` : ""}>${lines.map((l, i) => `<tspan x="${f1(x)}" dy="${i ? f1(hp * 1.25) : 0}"${i ? ` font-size="${f1(hp * 0.8)}"` : ` font-weight="600"`}>${esc(l)}</tspan>`).join("")}</text>`);
        if (opts.sel?.has(e.id)) { const [lo, hi] = bbox(e); out.push(`<rect x="${f1(X(lo[0]))}" y="${f1(Y(hi[1]))}" width="${f1((hi[0] - lo[0]) * S)}" height="${f1((hi[1] - lo[1]) * S)}" fill="none" stroke="#3d8bff" stroke-dasharray="4 3"/>`); }
        break;
      }
      case "dim": {
        const [a, b] = dimLine(e);
        const u = norm(sub(e.b, e.a)), n = left(u);
        const sg = Math.sign(e.off) || 1;
        const ext = mul(n, sg * 0.12);
        const tk = 0.09;
        const len = dist(e.a, e.b);
        const m = add(mul(add(a, b), 0.5), mul(n, 0.08));
        let ang = angOf(u);
        if (ang > 90.01 || ang < -89.99) ang += 180;
        const hp = Math.max(8, 0.2 * S);
        out.push(`<g stroke="${c}" stroke-width="${sw(0.8, e)}"><line x1="${f1(X(e.a[0]))}" y1="${f1(Y(e.a[1]))}" x2="${f1(X(a[0] + ext[0]))}" y2="${f1(Y(a[1] + ext[1]))}"/><line x1="${f1(X(e.b[0]))}" y1="${f1(Y(e.b[1]))}" x2="${f1(X(b[0] + ext[0]))}" y2="${f1(Y(b[1] + ext[1]))}"/><line x1="${f1(X(a[0] - u[0] * 0.1))}" y1="${f1(Y(a[1] - u[1] * 0.1))}" x2="${f1(X(b[0] + u[0] * 0.1))}" y2="${f1(Y(b[1] + u[1] * 0.1))}"/>${[a, b].map((q) => `<line x1="${f1(X(q[0] - (u[0] + n[0]) * tk))}" y1="${f1(Y(q[1] - (u[1] + n[1]) * tk))}" x2="${f1(X(q[0] + (u[0] + n[0]) * tk))}" y2="${f1(Y(q[1] + (u[1] + n[1]) * tk))}" stroke-width="1.6"/>`).join("")}</g>`);
        out.push(`<text x="${f1(X(m[0]))}" y="${f1(Y(m[1]))}" font-size="${f1(hp)}" fill="${c}" text-anchor="middle" font-family="Inter, 'Segoe UI', Arial, sans-serif" transform="rotate(${f1(-ang)} ${f1(X(m[0]))} ${f1(Y(m[1]))})">${len.toFixed(2)}</text>`);
        break;
      }
      case "open": {
        const pr = openPrims(e);
        const fill = bg;
        if (!opts.ghost) out.push(`<polygon points="${pr.gap.map(pt).join(" ")}" fill="${bg}" stroke="none"/>`);
        for (const p of pr.polys) out.push(`<polygon points="${p.map(pt).join(" ")}" fill="${fill}" stroke="${c}" stroke-width="${sw(0.8, e)}"/>`);
        for (const l of pr.lines) out.push(`<line x1="${f1(X(l.a[0]))}" y1="${f1(Y(l.a[1]))}" x2="${f1(X(l.b[0]))}" y2="${f1(Y(l.b[1]))}" stroke="${l.glass && opts.plot && !opts.sel?.has(e.id) ? "#2f6fb0" : c}" stroke-width="${sw(l.bold ? 2.4 : l.glass ? 0.9 : 1.4, e)}"${l.dash ? ` stroke-dasharray="4 3"` : ""}/>`);
        for (const a of pr.arcs) out.push(`<polyline points="${a.map(pt).join(" ")}" fill="none" stroke="${c}" stroke-width="${sw(0.7, e)}" stroke-dasharray="3 2"/>`);
        break;
      }
    }
  }
  return out.join("");
}

/** Kat planı paftasına CAD çizimi (planSVG kullanır) */
export function cadPlanSVG(program: Program, level: number, v: CadView): { svg: string; exploded: boolean } | null {
  const sh = cadSheet(program, level);
  if (!sh) return null;
  return { svg: cadSVG(sh.ents, cadLayers(program), v, { plot: true }), exploded: !!sh.exploded };
}

// ---------------------------------------------------------------- DXF
const HEX_ACI: [string, number][] = [["#ff0000", 1], ["#ffff00", 2], ["#00ff00", 3], ["#00ffff", 4], ["#0000ff", 5], ["#ff00ff", 6], ["#ffffff", 7], ["#808080", 8], ["#c0c0c0", 9], ["#ff7f00", 30], ["#7f3f00", 32]];
/** Onaltılık renge en yakın AutoCAD renk indeksi (kullanıcı katmanları için) */
export function hexToAci(hex: string): number {
  const h = hex.replace("#", "");
  if (h.length !== 6) return 7;
  const rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  let best = 7, bd = Infinity;
  for (const [c, aci] of HEX_ACI) {
    const q = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const d = q.reduce((s, v, i) => s + (v - rgb[i]) ** 2, 0);
    if (d < bd) { bd = d; best = aci; }
  }
  return best;
}
export function cadToDXF(d: Space, ents: CadEnt[], layers: CadLayer[], P: (x: number, y: number) => [number, number]) {
  const hidden = new Set(layers.filter((l) => l.visible === false).map((l) => l.name));
  const vis = ents.filter((e) => !hidden.has(e.layer));
  const Q = (p: V2) => P(p[0], p[1]);
  const opens = vis.filter((e): e is Extract<CadEnt, { type: "open" }> => e.type === "open");
  const joints = wallJoints(vis.filter((e): e is Extract<CadEnt, { type: "wall" }> => e.type === "wall"));
  for (const e of vis) {
    switch (e.type) {
      case "line": d.line(e.layer, ...Q(e.a), ...Q(e.b)); break;
      case "pline": d.pline(e.layer, e.pts.map(Q), !!e.closed); break;
      case "circle": d.circle(e.layer, ...Q(e.c), e.r); break;
      case "arc": d.arc(e.layer, ...Q(e.c), e.r, e.a0, e.a1); break;
      case "text": {
        e.s.split("\n").forEach((l, i) => { const [x, y] = Q(add(e.p, mul(left(dirOf(e.rot ?? 0)), -i * e.h * 1.25))); d.text(e.layer, x, y, i ? e.h * 0.8 : e.h, l, 1, e.rot ?? 0); });
        break;
      }
      case "dim": {
        const horiz = Math.abs(e.a[1] - e.b[1]) < 1e-6, vert = Math.abs(e.a[0] - e.b[0]) < 1e-6;
        const [a, b] = dimLine(e);
        if (horiz || vert) d.dim(e.layer, ...Q(e.a), ...Q(e.b), horiz ? a[1] - e.a[1] : a[0] - e.a[0]);
        else {
          d.line(e.layer, ...Q(e.a), ...Q(a)); d.line(e.layer, ...Q(e.b), ...Q(b)); d.line(e.layer, ...Q(a), ...Q(b));
          const m = mul(add(a, b), 0.5);
          let ang = angOf(sub(e.b, e.a)); if (ang > 90 || ang < -90) ang += 180;
          d.text(e.layer, ...Q(add(m, mul(left(norm(sub(e.b, e.a))), 0.08))), 0.18, dist(e.a, e.b).toFixed(2), 1, ang);
        }
        break;
      }
      case "wall": {
        for (const [a, b] of wallPieces(e, opens, joints)) {
          const poly = wallPoly(a, b, e.t).map(Q);
          d.pline(e.layer, poly, true);
          d.hatch("A-DUVAR-POSE", [poly]);
        }
        break;
      }
      case "open": {
        const pr = openPrims(e);
        for (const p of pr.polys) d.pline(e.layer, p.map(Q), true);
        for (const l of pr.lines) d.line(e.layer, ...Q(l.a), ...Q(l.b));
        for (const a of pr.arcs) d.pline(e.layer, a.map(Q));
        break;
      }
      case "hatch": {
        const poly = e.pts.map(Q);
        d.pline(e.layer, poly, true);
        d.hatch(e.layer, [poly], e.pat === "solid" ? undefined : { name: e.pat.toUpperCase(), scale: 0.05 * d.k });
        break;
      }
    }
  }
}
