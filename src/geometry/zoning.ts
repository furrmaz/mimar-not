// İmar kontrolleri: TAKS, KAKS (emsal), kat adedi, Hmax, çekme mesafeleri.
// Not: Ön tasarım kontrolüdür; emsal dışı alanlar (balkon, merdiven evi muafiyetleri vb.) basitleştirilmiştir.
import type { Program } from "../shared/schema";
import { buildLayout, isPool, type BuildingLayout } from "./layout";
import { blockTypeKey, blockView, isMultiBlock } from "./blocks";
import { floorFootprintArea } from "./massing";
import { kotInfo, type KotInfo } from "./kot";
import { envelopeOf, parcelOf, placeInParcel, rectOverlapArea, rectSegDist, roleDistances, type Parcel, type Pt } from "./parcel";

export interface SiteBlock { name: string; index: number; L: BuildingLayout; x: number; y: number }

export interface Check {
  label: string;
  value: string;
  limit: string;
  ok: boolean | null; // null = sınır tanımlı değil
  /** Mevzuat dayanağı */
  ref?: string;
  /** Ek açıklama (ör. zarf dışında kalan alan) */
  note?: string;
  /** Bilgi satırı (sınır yok ama eksik de değil) */
  info?: boolean;
}

export interface ZoningResult {
  siteArea: number;
  footprintArea: number;
  grossTotal: number; // emsale giren brüt alan (bodrum hariç)
  taks: number;
  kaks: number;
  setbacks: { front: number; side: number; rear: number };
  building: { x: number; y: number }; // arsa içindeki konum (sol-ön köşe)
  actual: { front: number; side: number; rear: number };
  height: number;
  checks: Check[];
  /** Çok bloklu projede tüm bloklar (arsa koordinatında) */
  blocks?: SiteBlock[];
  /** Parsel (poligon ya da dikdörtgen) ve kenar tipleri */
  parcel?: Parcel;
  /** İmar zarfı: yapı yaklaşma sınırı poligonu */
  envelope?: Pt[];
  /** Zarfın dışında kalan taban alanı (m²) */
  overflow?: number;
  /** Kotlandırma */
  kot?: KotInfo;
}

// Planlı Alanlar İmar Yönetmeliği varsayılanları (plan notu yoksa)
export const DEFAULT_SETBACKS = { front: 5, side: 3, rear: 3 };

const extent = (L: BuildingLayout) => {
  const out = L.floors.flatMap((f) => f.outdoor.map((o) => o.rect));
  return { front: Math.max(0, ...out.map((r) => -r.y)), back: Math.max(0, ...out.map((r) => r.y + r.h - L.D)) };
};

/** Blokları arsaya ızgara halinde yerleştirir (ön sıra sokakta); artan boşluk bloklar arasına dağıtılır. */
export function siteBlocks(p: Program, setbacks: { front: number; side: number; rear: number }) {
  const cache = new Map<string, BuildingLayout>();
  const list = (p.blocks ?? []).map((b, i) => {
    const key = blockTypeKey(p, i);
    if (!cache.has(key)) cache.set(key, buildLayout(blockView(p, i)));
    return { name: b.name, index: i, L: cache.get(key)! };
  });
  const n = list.length;
  const gap = Math.max(p.blockSpacing ?? 0, 2 * setbacks.side);
  const availW = p.site.width - 2 * setbacks.side;
  const availD = p.site.depth - setbacks.front - setbacks.rear;
  let best: { c: number; r: number; colW: number[]; rowD: number[]; score: number } | null = null;
  for (let r = 1; r <= n; r++) {
    const c = Math.ceil(n / r);
    if ((r - 1) * c >= n) continue;
    const colW = Array(c).fill(0), rowD = Array(r).fill(0);
    list.forEach((b, k) => {
      const e = extent(b.L);
      colW[k % c] = Math.max(colW[k % c], b.L.W);
      rowD[Math.floor(k / c)] = Math.max(rowD[Math.floor(k / c)], b.L.D + e.front + e.back);
    });
    const tw = colW.reduce((a, v) => a + v, 0) + gap * (c - 1);
    const td = rowD.reduce((a, v) => a + v, 0) + gap * (r - 1);
    const over = Math.max(0, tw - availW) + Math.max(0, td - availD);
    const score = over > 0 ? -over * 100 : Math.min((availW - tw) / availW, (availD - td) / availD);
    if (!best || score > best.score) best = { c, r, colW, rowD, score };
  }
  const { c, r, colW, rowD } = best!;
  const tw = colW.reduce((a, v) => a + v, 0), td = rowD.reduce((a, v) => a + v, 0);
  const gx = c > 1 ? Math.max(gap, (availW - tw) / (c - 1)) : 0;
  const gy = r > 1 ? Math.max(gap, Math.min((availD - td) / (r - 1), gap * 3)) : 0;
  const x0 = setbacks.side + (c > 1 ? Math.min(0, (availW - tw - gap * (c - 1)) / 2) : Math.max(0, (availW - tw) / 2));
  const blocks: SiteBlock[] = list.map((b, k) => {
    const ci = k % c, ri = Math.floor(k / c);
    const cellX = x0 + colW.slice(0, ci).reduce((a, v) => a + v, 0) + gx * ci;
    const cellY = setbacks.front + rowD.slice(0, ri).reduce((a, v) => a + v, 0) + gy * ri;
    return { ...b, x: cellX + (colW[ci] - b.L.W) / 2, y: cellY + extent(b.L).front };
  });
  // en yakın iki blok arası
  let minGap = Infinity;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = blocks[i], b = blocks[j];
    const dx = Math.max(b.x - (a.x + a.L.W), a.x - (b.x + b.L.W), 0);
    const dy = Math.max(b.y - (a.y + a.L.D), a.y - (b.y + b.L.D), 0);
    minGap = Math.min(minGap, Math.hypot(dx, dy));
  }
  return { blocks, gap, minGap: Number.isFinite(minGap) ? minGap : 0 };
}

function zoningMulti(p: Program, L: BuildingLayout): ZoningResult {
  const z = p.zoning ?? { taks: null, kaks: null, maxFloors: null, hmax: null, frontSetback: null, sideSetback: null, rearSetback: null };
  // yan / arka bahçe: 4 katın üzerindeki her kat için +0,50 m (md. 23/1-ç), en yüksek bloğa göre
  const tallest = Math.max(1, ...(p.blocks ?? []).map((_, i) => blockView(p, i).floors.filter((f) => f.level >= 0).length));
  const inc = Math.max(0, tallest - 4) * 0.5;
  const setbacks = { front: z.frontSetback ?? DEFAULT_SETBACKS.front, side: (z.sideSetback ?? DEFAULT_SETBACKS.side) + inc, rear: (z.rearSetback ?? DEFAULT_SETBACKS.rear) + inc };
  const { blocks, gap, minGap } = siteBlocks(p, setbacks);
  const parcel = parcelOf(p, setbacks);
  const siteArea = parcel.area;
  const footprintArea = blocks.reduce((s, b) => s + b.L.W * b.L.D, 0);
  const grossTotal = blocks.reduce((s, b) => {
    const above = b.L.floors.filter((f) => f.z >= 0);
    return s + above.length * b.L.W * b.L.D + above.reduce((a, f) => a + f.outdoor.reduce((q, o) => q + o.area, 0), 0);
  }, 0);
  const actual = {
    front: Math.min(...blocks.map((b) => b.y - extent(b.L).front)),
    side: Math.min(...blocks.map((b) => Math.min(b.x, p.site.width - b.x - b.L.W))),
    rear: Math.min(...blocks.map((b) => p.site.depth - b.y - b.L.D - extent(b.L).back)),
  };
  const height = Math.max(...blocks.map((b) => b.L.totalHeight));
  const floors = Math.max(...blocks.map((b) => b.L.floors.filter((f) => f.z >= 0).length));
  const taks = footprintArea / siteArea, kaks = grossTotal / siteArea;
  const sel = blocks.find((b) => b.index === (p.blockIndex ?? 0)) ?? blocks[0];
  const checks: Check[] = [
    chk("TAKS", taks, z.taks),
    chk("KAKS (emsal)", kaks, z.kaks),
    chk("Kat adedi", floors, z.maxFloors, "", true, 0),
    chk("Bina yüksekliği", height, z.hmax, " m"),
    chk("Ön bahçe mesafesi", actual.front, setbacks.front, " m", false),
    chk("Yan bahçe mesafesi", actual.side, setbacks.side, " m", false),
    chk("Arka bahçe mesafesi", actual.rear, setbacks.rear, " m", false),
  ];
  if (blocks.length > 1) checks.push(chk("Bloklar arası mesafe", minGap, gap, " m", false));
  return { siteArea, footprintArea, grossTotal, taks, kaks, setbacks, building: { x: sel?.x ?? 0, y: sel?.y ?? 0 }, actual, height, checks, blocks, parcel, envelope: envelopeOf(parcel) };
}

const fmt = (v: number, d = 2) => v.toFixed(d);
const REFS: Record<string, string> = {
  TAKS: "İmar durumu · PAİY md. 4 (TAKS)",
  "KAKS (emsal)": "İmar durumu · PAİY md. 22 (emsal)",
  "Kat adedi": "İmar durumu",
  "Bina yüksekliği": "İmar durumu · PAİY md. 4/1-n, md. 10–12 (kot)",
  "Ön bahçe mesafesi": "İmar durumu · PAİY md. 23",
  "Yan bahçe mesafesi": "İmar durumu · PAİY md. 23",
  "Arka bahçe mesafesi": "İmar durumu · PAİY md. 23",
  "Bloklar arası mesafe": "PAİY md. 23",
  "Kat adedi (yol genişliği)": "PAİY md. 9",
};
function chk(label: string, value: number, limit: number | null, unit = "", lessIsOk = true, d = 2): Check {
  return {
    ref: REFS[label] ?? (label.includes("md. 41") ? "PAİY md. 41" : undefined),
    label,
    value: fmt(value, d) + unit,
    limit: limit == null ? "—" : (lessIsOk ? "≤ " : "≥ ") + fmt(limit, d) + unit,
    ok: limit == null ? null : lessIsOk ? value <= limit + 1e-6 : value >= limit - 1e-6,
  };
}

export function zoningCheck(p: Program, L: BuildingLayout): ZoningResult {
  if (isMultiBlock(p)) return zoningMulti(p, L);
  const z = p.zoning ?? { taks: null, kaks: null, maxFloors: null, hmax: null, frontSetback: null, sideSetback: null, rearSetback: null };
  const above = L.floors.filter((f) => f.z >= 0);
  // taban alanı: zemin katın oturumu (girintili kütlede konsol altı ve avlu hariç)
  const footprintArea = above.length ? floorFootprintArea(L, above[0]) : L.W * L.D;
  const outdoorArea = above.reduce((s, f) => s + f.outdoor.filter((o) => o.carved !== "avlu" && o.carved !== "sundurma").reduce((a, o) => a + o.area, 0), 0);
  const grossTotal = above.reduce((s, f) => s + floorFootprintArea(L, f), 0) + outdoorArea;
  const base = {
    front: z.frontSetback ?? DEFAULT_SETBACKS.front,
    side: z.sideSetback ?? DEFAULT_SETBACKS.side,
    rear: z.rearSetback ?? DEFAULT_SETBACKS.rear,
  };
  // parsel ve kenar tipleri; yan / arka mesafeye 4 katın üstündeki her kat için 0,50 m (md. 23/1-ç)
  const parcel = parcelOf(p, base, above.length);
  const siteArea = parcel.area;
  const env = envelopeOf(parcel);
  const maxOut = Math.max(0, ...L.floors.flatMap((f) => f.outdoor.map((o) => o.rect.y + o.rect.h - L.D)));
  let x: number, y: number;
  if (parcel.custom) ({ x, y } = placeInParcel(parcel, env, L.W, L.D + maxOut));
  else {
    x = (p.site.width - L.W) / 2;
    const sbF = Math.max(...parcel.edges.filter((e) => e.role === "front" && Math.abs(e.a.y) < 1e-6 && Math.abs(e.b.y) < 1e-6).map((e) => e.setback), base.front);
    const sbR = Math.max(0, ...parcel.edges.filter((e) => e.role !== "front" && Math.abs(e.a.y - p.site.depth) < 1e-6 && Math.abs(e.b.y - p.site.depth) < 1e-6).map((e) => e.setback));
    const fitsFront = p.site.depth - L.D - maxOut - sbF >= sbR;
    y = fitsFront ? sbF : Math.max(0, (p.site.depth - L.D) / 2);
    // yan kenar yola bakıyorsa (köşe başı) ya da ikiz / bitişik nizamda bina yan sınırlar arasında yeniden ortalanır
    const left = parcel.edges.find((e) => Math.abs(e.a.x) < 1e-6 && Math.abs(e.b.x) < 1e-6);
    const right = parcel.edges.find((e) => Math.abs(e.a.x - p.site.width) < 1e-6 && Math.abs(e.b.x - p.site.width) < 1e-6);
    if (left && right && Math.abs(left.setback - right.setback) > 1e-6) {
      const free = p.site.width - L.W - left.setback - right.setback;
      x = free >= 0 ? left.setback + free / 2 : (p.site.width - L.W) * (left.setback / (left.setback + right.setback || 1));
    }
  }
  const brect = { x, y, w: L.W, h: L.D + maxOut };
  const rd = roleDistances(parcel, brect);
  // rol başına: sınır > 0 olan kenarlara en kısa uzaklık (ikiz/bitişik nizamda sınırı 0 olan kenar hariç)
  const roleVal = (role: "front" | "side" | "rear") => {
    const es = parcel.edges.filter((e) => e.role === role);
    if (!es.length) return null;
    const pos = es.filter((e) => e.setback > 0);
    const use = pos.length ? pos : es;
    const ds = use.map((e) => ({ d: rectSegDist(brect, e.a, e.b), need: e.setback }));
    return ds.reduce((a, b) => (b.d - b.need < a.d - a.need ? b : a));
  };
  const setbacks = {
    front: roleVal("front")?.need ?? base.front,
    side: roleVal("side")?.need ?? 0,
    rear: roleVal("rear")?.need ?? 0,
  };
  const actual = { front: roleVal("front")?.d ?? 0, side: roleVal("side")?.d ?? 0, rear: roleVal("rear")?.d ?? 0 };
  // bina yüksekliği: binanın kot aldığı noktadan saçak seviyesine (md. 4/1-n)
  const kot = kotInfo(p, L, { x, y }, parcel, setbacks.front);
  const height = L.totalHeight - kot.kotPoint;
  const taks = footprintArea / siteArea;
  const kaks = grossTotal / siteArea;

  const checks: Check[] = [
    chk("TAKS", taks, z.taks),
    chk("KAKS (emsal)", kaks, z.kaks),
    chk("Kat adedi", above.length, z.maxFloors, "", true, 0),
    chk("Bina yüksekliği", height, z.hmax, " m"),
  ];
  checks[3].note = `Kot alınan noktadan (${kot.method === "tabii" ? "köşe kotları ortalaması" : "tretuvar"}) saçağa`;
  // imar planında kat adedi yoksa yol genişliğine göre en çok kat (md. 9)
  const rw = Math.max(0, ...parcel.edges.filter((e) => e.kind === "yol").map((e) => e.roadWidth ?? 0));
  if (z.maxFloors == null && rw > 0) checks.push(chk("Kat adedi (yol genişliği)", above.filter((f) => f.level >= 0).length, floorsByRoad(rw), "", true, 0));
  const inc = Math.max(0, above.length - 4) * 0.5;
  for (const [role, label] of [["front", "Ön bahçe mesafesi"], ["side", "Yan bahçe mesafesi"], ["rear", "Arka bahçe mesafesi"]] as const) {
    const v = roleVal(role);
    if (!v) continue;
    const c = chk(label, v.d, v.need, " m", false);
    if (role !== "front" && inc > 0) c.note = `${above.length} katlı binada 4 katın üzerindeki her kat için +0,50 m (md. 23/1-ç): sınır ${fmt(v.need - inc, 2)} + ${fmt(inc, 2)} m`;
    checks.push(c);
  }
  if (parcel.corner) checks.push({ label: "Köşe başı parsel", value: `${parcel.edges.filter((e) => e.kind === "yol").length} yol cephesi`, limit: "—", ok: null, info: true, ref: "PAİY md. 13, 23/1-a", note: "Tüm yol cephelerinde ön bahçe mesafesi uygulanır; kot, yüksek olan yoldan verilir." });
  // imar zarfı (yapı yaklaşma sınırı) aşımı: zarfın dışında kalan taban alanı
  const overflow = Math.max(0, brect.w * brect.h - (env.length >= 3 ? rectOverlapArea(env, brect) : 0));
  if (overflow > 0.05) {
    const sf = rd.shortfall;
    const c = checks.find((q) => q.ok === false && /bahçe/.test(q.label));
    const len = (v: number) => (v < 1 ? `${fmt(v * 100, 0)} cm` : `${fmt(v, 2).replace(".", ",")} m`);
    const parts = [sf.front > 0.005 && `önde ${len(sf.front)}`, sf.side > 0.005 && `yanda ${len(sf.side)}`, sf.rear > 0.005 && `arkada ${len(sf.rear)}`].filter(Boolean);
    const txt = `Bina yapı yaklaşma sınırını ${parts.join(", ")} aşıyor: ${fmt(overflow, 2).replace(".", ",")} m² zarfın dışında`;
    if (c) c.note = c.note ? `${txt}. ${c.note}` : txt;
  }
  checks.push(...kot.checks.map((c) => ({ ...c, info: c.ok === null && !/girilmedi/.test(c.value) })));
  // Çıkmalar (PAİY md. 41): kapalı çıkma ≤ 1,50 m, altı ≥ 2,40 m, yan/arka çıkma parsel sınırına ≥ 3,00 m
  const ground = above[0];
  const cant = (ground?.outdoor ?? []).filter((o) => o.carved === "sundurma").map((o) => {
    const front = Math.abs(o.rect.y) < 0.01, back = Math.abs(o.rect.y + o.rect.h - L.D) < 0.01;
    return { side: front ? "front" : back ? "back" : "side", depth: front || back ? o.rect.h : o.rect.w };
  });
  if (cant.length) {
    checks.push(chk("Kapalı çıkma derinliği (md. 41)", Math.max(...cant.map((c) => c.depth)), 1.5, " m"));
    checks.push(chk("Çıkma altı yüksekliği (md. 41)", L.H - L.slab + Math.max(0, ground.z) + 0.3, 2.4, " m", false));
    const edge = Math.min(...cant.filter((c) => c.side !== "front").map((c) => (c.side === "back" ? actual.rear : actual.side)));
    if (Number.isFinite(edge)) checks.push(chk("Çıkma – parsel sınırı (md. 41)", edge, 3, " m", false));
  }
  // Otopark ihtiyacı daire büyüklüğüne göre regulation.ts'de denetlenir
  return { siteArea, footprintArea, grossTotal, taks, kaks, setbacks, building: { x, y }, actual, height, checks, parcel, envelope: env, overflow, kot };
}

/** Yol genişliğine göre en çok kat adedi (bodrum hariç), PAİY md. 9/1-a */
export function floorsByRoad(w: number) {
  const t: [number, number][] = [[7, 2], [10, 3], [12, 4], [15, 5], [20, 6], [25, 8], [35, 10], [50, 14]];
  for (const [lim, n] of t) if (w <= lim + 1e-9) return n;
  return 18;
}

/** Açık otopark yerleri: ön bahçede, binanın sağ kenarına hizalı 2.5 × 5 m park yerleri (arsa koordinatı, sokak y=0). */
export interface Stall { x: number; y: number; w: number; h: number; dir: "dik" | "paralel" | "yan" }
/** Açık otopark yerleşimi (arsa koordinatı). Otopark Yön.: park yeri 2,50 × 5,00 m; yola paralel 2,30 × 6,00 m.
 *  Önce ön bahçe (yola dik; derinlik yetmezse yola paralel), sonra yan bahçeler (yola dik, art arda).
 *  Bina girişinin önünde 1,8 m yaya yolu boş kalır; havuz ve bina üstüne park yeri konmaz.
 *  unplaced: parselde yer bulamayan araç sayısı. */
export function parkingFit(p: Program, L: BuildingLayout, z = zoningCheck(p, L)): { stalls: Stall[]; unplaced: number } {
  const n = L.parking.reduce((s, k) => s + k.cars, 0);
  if (!n) return { stalls: [], unplaced: 0 };
  const sw = p.site.width, sd = p.site.depth, M = 0.3;
  if (z.blocks) {
    // çok bloklu sitede ön bahçe boyunca, yan çekme mesafesinden başlayarak
    const x0 = Math.max(0.5, z.setbacks.side), cap = Math.max(0, Math.floor((sw - 2 * x0) / 2.5));
    const k = Math.min(n, cap);
    return { stalls: Array.from({ length: k }, (_, i) => ({ x: x0 + i * 2.5, y: M, w: 2.5, h: 5, dir: "dik" as const })), unplaced: n - k };
  }
  const b = z.building;
  const minOutY = Math.min(0, ...L.floors.flatMap((f) => f.outdoor.map((o) => o.rect.y)));
  const frontD = b.y + minOutY; // binanın (ön balkonlar dahil) önündeki derinlik
  const ew = entranceWalk(L, z);
  const walk = ew ? [ew.x, ew.x + ew.w] : null;
  const pool = sitePool(p, L, z);
  const blocked: { x: number; y: number; w: number; h: number }[] = [{ x: b.x - 0.3, y: b.y + minOutY, w: L.W + 0.6, h: L.D - minOutY + 0.3 }];
  if (pool) blocked.push({ x: pool.x - 1.2, y: pool.y - 1.2, w: pool.w + 2.4, h: pool.h + 2.4 });
  const inPoly = (r: { x: number; y: number; w: number; h: number }) => !z.parcel?.custom
    || rectOverlapArea(z.parcel.poly, r) >= r.w * r.h - 0.05;
  const free = (r: { x: number; y: number; w: number; h: number }) => inPoly(r) && r.x >= M - 1e-6 && r.x + r.w <= sw - M + 1e-6 && r.y >= -1e-6 && r.y + r.h <= sd - M + 1e-6
    && !blocked.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y)
    && !(walk && r.y < b.y && r.x < walk[1] && r.x + r.w > walk[0]);
  const stalls: Stall[] = [];
  const place = (r: Stall) => { if (stalls.length < n && free(r)) { stalls.push(r); blocked.push(r); return true; } return false; };
  // ön bahçe: sağdan sola (giriş genellikle solda)
  // (park yeri parsel sınırından başlar: araç doğrudan yoldan girer)
  if (frontD >= 5 - 1e-6) {
    for (let x = sw - M - 2.5; x >= M - 1e-6 && stalls.length < n; x -= 2.5) if (!place({ x, y: 0, w: 2.5, h: 5, dir: "dik" })) x += 2.5 - 0.5;
  } else if (frontD >= 2.3 + 0.3) {
    for (let x = sw - M - 6; x >= M - 1e-6 && stalls.length < n; x -= 6) if (!place({ x, y: 0, w: 6, h: 2.3, dir: "paralel" })) x += 6 - 0.5;
  }
  // yan bahçeler: yola dik, art arda (sıralı park)
  // (yoldan kesintisiz erişim: ilk dolu yerden sonra durur, en çok 3 araç art arda)
  for (const x of [sw - M - 2.5, M]) {
    for (let y = 0, k = 0; y + 5 <= sd - M && stalls.length < n && k < 3; y += 5, k++) {
      if (!place({ x, y, w: 2.5, h: 5, dir: "yan" })) break;
    }
  }
  return { stalls, unplaced: n - stalls.length };
}

/** Sokaktan bina girişine yaya yolu (arsa koordinatı, 1,8 m); giriş ön cephede değilse null. */
export function entranceWalk(L: BuildingLayout, z: ZoningResult): { x: number; y: number; w: number; h: number } | null {
  if (z.blocks) return null;
  const g = L.floors.find((f) => f.z >= -0.01) ?? L.floors[0];
  const ent = g?.openings.find((o) => o.kind === "entrance" && o.orient === "h" && Math.abs(o.line) < 0.05);
  if (!ent) return null;
  const minOutY = Math.min(0, ...L.floors.flatMap((f) => f.outdoor.filter((o) => o.rect.x < ent.center + 0.9 && o.rect.x + o.rect.w > ent.center - 0.9).map((o) => o.rect.y)));
  const h = z.building.y + minOutY;
  return h > 0.2 ? { x: z.building.x + ent.center - 0.9, y: 0, w: 1.8, h } : null;
}

export function parkingStalls(p: Program, L: BuildingLayout, z = zoningCheck(p, L)): Stall[] {
  return parkingFit(p, L, z).stalls;
}

/** Havuz: arka bahçede (sığmazsa yan bahçede), arsa koordinatında; veranda payı 1,2 m. Havuz yoksa null. */
export function sitePool(p: Program, L: BuildingLayout, z = zoningCheck(p, L)): { x: number; y: number; w: number; h: number; name: string } | null {
  if (z.blocks) return null;
  const room = p.floors.flatMap((f) => f.rooms).find(isPool);
  if (!room && !p.design?.pool) return null;
  const area = Math.min(120, Math.max(15, room?.area && room.area > 8 ? room.area : 32));
  let w = Math.min(12, Math.max(5, Math.sqrt(area * 2))), h = area / w;
  const sw = p.site.width, sd = p.site.depth;
  const maxOut = Math.max(0, ...L.floors.flatMap((f) => f.outdoor.map((o) => o.rect.y + o.rect.h - L.D)));
  const by = z.building.y + L.D + maxOut;
  const name = room?.name ?? "Havuz";
  const okIn = <T extends { x: number; y: number; w: number; h: number }>(r: T | null): T | null => !r || !z.parcel?.custom
    || rectOverlapArea(z.parcel.poly, { x: r.x - 1.2, y: r.y - 1.2, w: r.w + 2.4, h: r.h + 2.4 }) >= (r.w + 2.4) * (r.h + 2.4) - 0.05 ? r : null;
  const fit = (x: number, y: number) => ({ x: Math.min(sw - w - 1.5, Math.max(1.5, x)), y, w, h, name });
  if (sd - by >= h + 4 && sw >= w + 3) { const r = okIn(fit(z.building.x + L.W / 2 - w / 2, by + 2.5)); if (r) return r; }
  // yan bahçe: havuz uzun kenarı derinlik yönünde
  [w, h] = [h, w];
  const right = sw - (z.building.x + L.W);
  if (right >= w + 3.5 && sd >= h + 3 && okIn({ x: z.building.x + L.W + 2, y: Math.min(sd - h - 1.5, Math.max(1.5, z.building.y + L.D / 2 - h / 2)), w, h })) return { x: z.building.x + L.W + 2, y: Math.min(sd - h - 1.5, Math.max(1.5, z.building.y + L.D / 2 - h / 2)), w, h, name };
  if (z.building.x >= w + 3.5 && sd >= h + 3 && okIn({ x: z.building.x - 2 - w, y: Math.min(sd - h - 1.5, Math.max(1.5, z.building.y + L.D / 2 - h / 2)), w, h })) return { x: z.building.x - 2 - w, y: Math.min(sd - h - 1.5, Math.max(1.5, z.building.y + L.D / 2 - h / 2)), w, h, name };
  return null;
}
