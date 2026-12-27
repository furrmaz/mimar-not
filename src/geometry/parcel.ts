// Poligon parsel: köşe noktaları, kenar tipleri (yol / komşu / kamusal alan), imar zarfı (yapı yaklaşma sınırı)
// ve binanın parsele yerleştirilmesi. Koordinatlar arsa koordinatıdır: x sokak boyunca sağa, y sokaktan arkaya (m).
// Parsel girilmemişse genişlik × derinlik dikdörtgeni kullanılır (ön kenar yol, diğerleri komşu).
import type { Program } from "../shared/schema";

export type Pt = { x: number; y: number };
export type EdgeKind = "yol" | "komsu" | "kamusal";
/** Kenarın hangi bahçe mesafesine bağlandığı */
export type EdgeRole = "front" | "side" | "rear";

export interface ParcelEdge { a: Pt; b: Pt; kind: EdgeKind; role: EdgeRole; len: number; setback: number; roadWidth?: number | null }
export interface Parcel {
  poly: Pt[];
  edges: ParcelEdge[];
  area: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  /** Kullanıcı poligon girdi mi (yoksa dikdörtgen) */
  custom: boolean;
  /** Köşe başı parsel (birden fazla yol cephesi) */
  corner: boolean;
}

export const EDGE_LABEL: Record<EdgeKind, string> = { yol: "Yol", komsu: "Komşu parsel", kamusal: "Park / yeşil alan" };

export function signedArea(poly: Pt[]) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a.x * b.y - b.x * a.y; }
  return s / 2;
}
export const polyArea = (poly: Pt[]) => Math.abs(signedArea(poly));

/** Sutherland–Hodgman: poligonu bir yarı düzleme (dot(p - a, n) >= 0) kırpar. */
function clipHalf(poly: Pt[], a: Pt, n: Pt): Pt[] {
  const out: Pt[] = [];
  const f = (p: Pt) => (p.x - a.x) * n.x + (p.y - a.y) * n.y;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }); }
  }
  return out;
}

/** Poligonun dikdörtgenle kesişim alanı */
export function rectOverlapArea(poly: Pt[], r: { x: number; y: number; w: number; h: number }) {
  let c = poly;
  c = clipHalf(c, { x: r.x, y: 0 }, { x: 1, y: 0 });
  c = clipHalf(c, { x: r.x + r.w, y: 0 }, { x: -1, y: 0 });
  c = clipHalf(c, { x: 0, y: r.y }, { x: 0, y: 1 });
  c = clipHalf(c, { x: 0, y: r.y + r.h }, { x: 0, y: -1 });
  return c.length >= 3 ? polyArea(c) : 0;
}

function segPointDist(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
/** Dikdörtgen ile kenar (doğru parçası) arasındaki en kısa uzaklık; kesişiyorsa 0 */
export function rectSegDist(r: { x: number; y: number; w: number; h: number }, a: Pt, b: Pt) {
  const cs = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
  const inR = (p: Pt) => p.x >= r.x - 1e-9 && p.x <= r.x + r.w + 1e-9 && p.y >= r.y - 1e-9 && p.y <= r.y + r.h + 1e-9;
  if (inR(a) || inR(b)) return 0;
  let d = Math.min(...cs.map((c) => segPointDist(c, a, b)));
  for (let i = 0; i < 4; i++) d = Math.min(d, segPointDist(a, cs[i], cs[(i + 1) % 4]), segPointDist(b, cs[i], cs[(i + 1) % 4]));
  return d;
}

export function pointInPoly(p: Pt, poly: Pt[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const isOrder = (p: Program, re: RegExp) => re.test((p.zoning?.order ?? "").toLocaleLowerCase("tr"));

/** Yan ve arka bahçe mesafesine dörtten fazla katlı binalarda eklenen pay: PAİY md. 23/1-ç (4 katın üzerindeki her kat için 0,50 m). */
export function setbackIncrease(floorsAbove: number) {
  return Math.max(0, floorsAbove - 4) * 0.5;
}

/** Parsel: kullanıcı poligonu ya da dikdörtgen. Kenar rolleri: yol ve kamusal alan → ön bahçe mesafesi;
 *  ana yolun karşısındaki komşu kenar → arka bahçe; diğer komşu kenarlar → yan bahçe.
 *  need: imar durumundaki (ya da varsayılan) ön / yan / arka mesafeler; floorsAbove: md. 23/1-ç artışı için. */
export function parcelOf(p: Program, need: { front: number; side: number; rear: number }, floorsAbove = 0): Parcel {
  const raw = (p.site.polygon ?? []).filter((q) => Number.isFinite(q?.x) && Number.isFinite(q?.y));
  const custom = raw.length >= 3 && polyArea(raw) > 1;
  let poly: Pt[] = custom ? raw.map((q) => ({ x: q.x, y: q.y })) : [{ x: 0, y: 0 }, { x: p.site.width, y: 0 }, { x: p.site.width, y: p.site.depth }, { x: 0, y: p.site.depth }];
  let kinds: EdgeKind[] = custom ? poly.map((_, i) => (p.site.edges?.[i]?.kind as EdgeKind) ?? (i === 0 ? "yol" : "komsu")) : ["yol", "komsu", "komsu", "komsu"];
  let roads = custom ? poly.map((_, i) => p.site.edges?.[i]?.roadWidth ?? null) : [p.site.edges?.[0]?.roadWidth ?? null, null, null, null];
  if (!custom && p.site.edges?.length === 4) {
    // dikdörtgen parselde de kenar tipleri seçilebilir (köşe başı parsel vb.)
    kinds = p.site.edges.map((e, i) => (e?.kind as EdgeKind) ?? kinds[i]);
    roads = p.site.edges.map((e, i) => e?.roadWidth ?? roads[i]);
  }
  if (!kinds.includes("yol")) kinds[0] = "yol";
  // saat yönünün tersine (alan > 0); kenar tipleri kenarlarla birlikte döner
  if (signedArea(poly) < 0) {
    const n = poly.length;
    poly = poly.slice().reverse();
    // eski kenar i: P[i]→P[i+1]; ters sırada kenar k: P'[k]→P'[k+1] = P[n-1-k]→P[n-2-k] = eski kenar n-2-k
    const map = (arr: any[]) => poly.map((_, k) => arr[((n - 2 - k) % n + n) % n]);
    kinds = map(kinds); roads = map(roads);
  }
  const xs = poly.map((q) => q.x), ys = poly.map((q) => q.y);
  const bbox = { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
  const len = (i: number) => Math.hypot(poly[(i + 1) % poly.length].x - poly[i].x, poly[(i + 1) % poly.length].y - poly[i].y);
  // ana yol: en uzun yol kenarı
  const roadIdx = kinds.map((k, i) => (k === "yol" ? i : -1)).filter((i) => i >= 0);
  const main = roadIdx.reduce((a, i) => (len(i) > len(a) ? i : a), roadIdx[0]);
  const dir = (i: number) => { const a = poly[i], b = poly[(i + 1) % poly.length], l = len(i) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
  const md = dir(main);
  const inc = setbackIncrease(floorsAbove);
  const bitisik = isOrder(p, /biti[şs]ik/), ikiz = isOrder(p, /ikiz/);
  const edges: ParcelEdge[] = poly.map((a, i) => {
    const b = poly[(i + 1) % poly.length], kind = kinds[i];
    const d = dir(i), cos = d.x * md.x + d.y * md.y; // ana yolla aynı yönde ≈ 1, karşı kenar ≈ -1
    const role: EdgeRole = kind !== "komsu" ? "front" : cos < -0.7 ? "rear" : "side";
    const setback = role === "front" ? need.front : role === "rear" ? need.rear + inc : need.side + inc;
    return { a, b, kind, role, len: len(i), setback, roadWidth: roads[i] };
  });
  // bitişik nizam: yan komşu kenarlarda bahçe mesafesi yok; ikiz nizam: bir yanda (sağdaki)
  if (bitisik || ikiz) {
    const sides = edges.filter((e) => e.role === "side" && e.kind === "komsu");
    const right = sides.reduce<ParcelEdge | null>((r, e) => (!r || (e.a.x + e.b.x) > (r.a.x + r.b.x) ? e : r), null);
    for (const e of sides) if (bitisik || e === right) e.setback = 0;
  }
  return { poly, edges, area: polyArea(poly), bbox, custom, corner: edges.filter((e) => e.kind === "yol").length > 1 };
}

/** İmar zarfı (yapı yaklaşma sınırı): parselin her kenarı kendi bahçe mesafesi kadar içeri alınır.
 *  Dışbükey parsellerde tamdır; içbükey parsellerde güvenli tarafta kalır. */
export function envelopeOf(pc: Parcel): Pt[] {
  let env = pc.poly;
  for (const e of pc.edges) {
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, l = Math.hypot(dx, dy) || 1;
    const n = { x: -dy / l, y: dx / l }; // saat yönü tersinde iç normal
    env = clipHalf(env, { x: e.a.x + n.x * e.setback, y: e.a.y + n.y * e.setback }, n);
    if (env.length < 3) return [];
  }
  return env;
}

export type BRect = { x: number; y: number; w: number; h: number };
/** Binanın kenar rollerine göre en yakın uzaklıkları (yoksa Infinity) */
export function roleDistances(pc: Parcel, r: BRect) {
  const out = { front: Infinity, side: Infinity, rear: Infinity };
  const short = { front: 0, side: 0, rear: 0 };
  for (const e of pc.edges) {
    const d = rectSegDist(r, e.a, e.b);
    if (d < out[e.role]) out[e.role] = d;
    short[e.role] = Math.max(short[e.role], e.setback - d);
  }
  return { dist: out, shortfall: short };
}

/** Kenar başına gereken mesafe (rol bazında en büyük); yoksa null */
export function roleNeed(pc: Parcel) {
  const m = { front: null as number | null, side: null as number | null, rear: null as number | null };
  for (const e of pc.edges) m[e.role] = Math.max(m[e.role] ?? 0, e.setback);
  return m;
}

const placeCache = new Map<string, { x: number; y: number }>();
/** Binayı poligon parsele yerleştirir: önce zarf dışında kalan alanı en aza indirir,
 *  sonra binayı ön bahçe çizgisine yaslar ve yan bahçeler arasında ortalar. */
export function placeInParcel(pc: Parcel, env: Pt[], W: number, D: number) {
  const key = JSON.stringify([pc.poly, pc.edges.map((e) => e.setback), W, D]);
  const hit = placeCache.get(key);
  if (hit) return hit;
  const { minX, minY, maxX, maxY } = pc.bbox;
  const score = (x: number, y: number) => {
    const r = { x, y, w: W, h: D };
    const over = W * D - (env.length >= 3 ? rectOverlapArea(env, r) : 0);
    const outP = W * D - rectOverlapArea(pc.poly, r);
    const fronts = pc.edges.filter((e) => e.role === "front");
    const sides = pc.edges.filter((e) => e.role === "side");
    const fGap = Math.min(...fronts.map((e) => rectSegDist(r, e.a, e.b) - e.setback));
    const sd = sides.map((e) => rectSegDist(r, e.a, e.b) - e.setback);
    const bal = sd.length >= 2 ? Math.max(...sd) - Math.min(...sd) : 0;
    return outP * 1e5 + over * 1e3 + Math.max(0, fGap) * 4 + bal * 0.6;
  };
  let best = { x: (minX + maxX - W) / 2, y: minY, s: Infinity };
  const scan = (x0: number, x1: number, y0: number, y1: number, st: number) => {
    for (let x = x0; x <= x1 + 1e-9; x += st) for (let y = y0; y <= y1 + 1e-9; y += st) {
      const s = score(x, y);
      if (s < best.s - 1e-9) best = { x, y, s };
    }
  };
  const st = Math.max(0.25, Math.max(maxX - minX, maxY - minY) / 120);
  scan(minX, Math.max(minX, maxX - W), minY, Math.max(minY, maxY - D), st);
  scan(best.x - st, best.x + st, best.y - st, best.y + st, st / 5);
  const res = { x: Math.round(best.x * 100) / 100, y: Math.round(best.y * 100) / 100 };
  if (placeCache.size > 200) placeCache.clear();
  placeCache.set(key, res);
  return res;
}
