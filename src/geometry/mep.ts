// Avan proje düzeyinde tesisat şeması: ıslak hacim şaftları, pis su ve temiz su hatları, elektrik panosu ve kombi yeri.
//
// Bu bir mekanik / elektrik projesi değildir. Mimarın avan aşamada şaftları üst üste getirip getirmediğini,
// ıslak hacimlerin bir kolona bağlanıp bağlanamadığını görmesi ve yaklaşık boru metrajı için kaba bir şemadır.
// Kesin çaplar, eğimler ve güzergâh mühendisin tesisat projesinde belirlenir.
import type { BuildingLayout, FloorLayout, PlacedRoom, Rect } from "./layout";
import { furnishFloor, type Furniture } from "./furniture";

export interface MepShaft { id: string; rect: Rect; levels: number[]; label: string; kitchen: boolean }
/** atik: pis su (gri / kahverengi), temiz: temiz su (mavi) */
export interface MepPipe { level: number; kind: "atik" | "temiz"; pts: [number, number][]; dia: number; shaft: string }
export interface MepPoint { level: number; kind: "pano" | "kombi"; x: number; y: number; label: string }
export interface MepPlan {
  shafts: MepShaft[];
  pipes: MepPipe[];
  points: MepPoint[];
  totals: { atik: number; temiz: number; shafts: number; fixtures: number };
  notes: string[];
}

const WET: PlacedRoom["type"][] = ["banyo", "wc", "camasir", "mutfak"];
/** Pis su ve temiz su bağlantısı olan ıslak hacim armatürleri ve pis su çapı (mm) */
const FIXTURE_DIA: Partial<Record<Furniture["kind"], number>> = { wc: 100, basin: 50, shower: 50, bathtub: 50, sink: 50, washer: 50 };

const r2 = (v: number) => Math.round(v * 100) / 100;
const inter = (a: Rect, b: Rect): Rect | null => {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 - x0 > 0.5 && y1 - y0 > 0.5 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
};
const inter2 = (a: Rect, b: Rect) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.01 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.01;
const inRect = (r: Rect, x: number, y: number, t = 0.02) => x > r.x - t && x < r.x + r.w + t && y > r.y - t && y < r.y + r.h + t;
const plen = (pts: [number, number][]) => pts.slice(1).reduce((s, p, i) => s + Math.abs(p[0] - pts[i][0]) + Math.abs(p[1] - pts[i][1]), 0);

const cache = new WeakMap<BuildingLayout, MepPlan>();

export function mepPlan(L: BuildingLayout): MepPlan {
  const hit = cache.get(L);
  if (hit) return hit;
  // 1) ıslak hacimleri katlar boyunca üst üste binenler olarak kümele: her küme bir şaft
  type Wet = { f: FloorLayout; r: PlacedRoom };
  const wets: Wet[] = L.floors.flatMap((f) => f.rooms.filter((r) => !r.void && WET.includes(r.type)).map((r) => ({ f, r })));
  const clusters: { members: Wet[]; area: Rect }[] = [];
  // önce banyo / wc / çamaşır (kolon bunlara göre), mutfaklar sonra: mutfak bir banyo kolonuna denk geliyorsa ona bağlanır
  const order = [...wets].sort((a, b) => Number(a.r.type === "mutfak") - Number(b.r.type === "mutfak") || a.f.level - b.f.level);
  for (const w of order) {
    const c = clusters.find((k) => !k.members.some((m) => m.f === w.f) && inter(k.area, w.r.rect));
    if (c) { c.members.push(w); c.area = inter(c.area, w.r.rect)!; }
    else clusters.push({ members: [w], area: { ...w.r.rect } });
  }
  const shafts: MepShaft[] = [];
  const roomShaft = new Map<string, MepShaft>();
  const cx = L.W / 2, cy = L.D / 2;
  const furn = new Map<FloorLayout, Furniture[]>();
  const furnOf = (f: FloorLayout) => furn.get(f) ?? (furn.set(f, furnishFloor(f)), furn.get(f)!);
  // kapı kanadı bölgeleri (kapının iki yanında kanat genişliği kadar): şaft buraya düşmesin
  const doorZones = L.floors.map((f) => ({ f, zones: f.openings.filter((o) => o.kind === "door" || o.kind === "passage" || o.kind === "entrance").map((o) => {
    const a = o.center - o.width / 2 - 0.1, w = o.width + 0.2, d = o.width + 0.1;
    return o.orient === "h" ? { x: a, y: o.line - d, w, h: 2 * d } : { x: o.line - d, y: a, w: 2 * d, h: w };
  }) }));
  const hitsDoor = (rect: Rect, levels: number[]) => doorZones.some(({ f, zones }) => levels.includes(f.level) && zones.some((z) => inter2(z, rect)));
  clusters.forEach((k, i) => {
    const kitchen = k.members.every((m) => m.r.type === "mutfak");
    const s = kitchen ? 0.3 : 0.4;
    const a = k.area;
    // binanın ortasına en yakın köşe: şaft iç duvara yaslanır, cepheye düşmez
    const corners: [number, number][] = [[a.x, a.y], [a.x + a.w, a.y], [a.x, a.y + a.h], [a.x + a.w, a.y + a.h]];
    const levels = [...new Set(k.members.map((m) => m.f.level))].sort((p, q) => p - q);
    const at = ([qx, qy]: [number, number]) => ({ x: r2(qx === a.x ? a.x : a.x + a.w - s), y: r2(qy === a.y ? a.y : a.y + a.h - s), w: s, h: s });
    const sorted = corners.sort((p, q) => Math.hypot(p[0] - cx, p[1] - cy) - Math.hypot(q[0] - cx, q[1] - cy));
    // kapı kanadına düşmeyen köşelerden klozetlere (Ø100, en kısa olmalı) ve diğer armatürlere en yakını; eşitlikte merkeze yakın olan
    const fx = k.members.flatMap((m) => furnOf(m.f).filter((it) => FIXTURE_DIA[it.kind] && inRect(m.r.rect, it.x + it.w / 2, it.y + it.h / 2)));
    const cost = (c: [number, number]) => fx.reduce((t, it) => t + (it.kind === "wc" ? 3 : 1) * (Math.abs(it.x + it.w / 2 - c[0]) + Math.abs(it.y + it.h / 2 - c[1])), 0);
    const okC = sorted.filter((c) => !hitsDoor(at(c), levels));
    const rect = at((okC.length ? okC : sorted).map((c, j) => ({ c, v: cost(c) + j * 0.01 })).sort((p, q) => p.v - q.v)[0].c);
    const sh: MepShaft = { id: `S${i + 1}`, rect, levels, label: kitchen ? `Mutfak şaftı S${i + 1}` : `Tesisat şaftı S${i + 1}`, kitchen };
    shafts.push(sh);
    for (const m of k.members) roomShaft.set(`${m.f.level}:${m.r.id}`, sh);
  });

  // 2) armatürlerden şafta pis su ve temiz su hatları (duvar boyunca, dik açılı)
  const pipes: MepPipe[] = [];
  let fixtures = 0;
  for (const f of L.floors) {
    const items = furnOf(f);
    for (const it of items) {
      const dia = FIXTURE_DIA[it.kind];
      if (!dia) continue;
      const mx = it.x + it.w / 2, my = it.y + it.h / 2;
      const room = f.rooms.find((r) => !r.void && WET.includes(r.type) && inRect(r.rect, mx, my));
      if (!room) continue;
      const sh = roomShaft.get(`${f.level}:${room.id}`);
      if (!sh) continue;
      fixtures++;
      const back: [number, number] = it.facing === "n" ? [mx, it.y] : it.facing === "s" ? [mx, it.y + it.h] : it.facing === "w" ? [it.x, my] : [it.x + it.w, my];
      const sx = sh.rect.x + sh.rect.w / 2, sy = sh.rect.y + sh.rect.h / 2;
      const alongX = it.facing === "n" || it.facing === "s";
      for (const kind of ["atik", "temiz"] as const) {
        // iki hat yan yana: temiz su 8 cm kaydırılır
        const o = kind === "temiz" ? 0.08 : 0;
        const p0: [number, number] = alongX ? [back[0] + o, back[1]] : [back[0], back[1] + o];
        const pts: [number, number][] = alongX ? [p0, [sx + o, p0[1]], [sx + o, sy]] : [p0, [p0[0], sy + o], [sx, sy + o]];
        pipes.push({ level: f.level, kind, pts: pts.map(([x, y]) => [r2(x), r2(y)] as [number, number]), dia: kind === "atik" ? dia : 20, shaft: sh.id });
      }
    }
  }

  // 3) elektrik panosu ve kombi
  const points: MepPoint[] = [];
  const ground = L.floors.find((f) => f.z >= 0) ?? L.floors[0];
  const inward = (o: { orient: "h" | "v"; line: number }) => (o.orient === "h" ? (o.line < L.D / 2 ? 1 : -1) : o.line < L.W / 2 ? 1 : -1);
  for (const f of L.floors) {
    const ent = f.openings.find((o) => o.kind === "entrance" && o.width < 2.2);
    if (L.apartment) {
      // apartman: kat panosu merdiven sahanlığında; daire panosu daire kapısının yanında (şemada kat başına bir)
      if (L.stair) points.push({ level: f.level, kind: "pano", x: r2(L.stair.x + 0.3), y: r2(L.stair.y + 0.15), label: "Kat panosu" });
      // daire panosu: daire kapısının iç yanında, antrede
      for (const o of f.openings.filter((q) => q.id.includes("-dk"))) {
        const s = o.line <= L.hallBand.y + 0.01 ? -1 : 1;
        points.push({ level: f.level, kind: "pano", x: r2(o.center + o.width / 2 + 0.3), y: r2(o.line + s * 0.2), label: "Daire panosu" });
      }
    } else if (f === ground && ent) {
      const s = inward(ent), off = ent.width / 2 + 0.35;
      const x = ent.orient === "h" ? ent.center + off : ent.line + s * 0.2;
      const y = ent.orient === "h" ? ent.line + s * 0.2 : ent.center + off;
      points.push({ level: f.level, kind: "pano", x: r2(x), y: r2(y), label: "Elektrik panosu" });
    } else if (f !== ground && L.stair) {
      points.push({ level: f.level, kind: "pano", x: r2(L.stair.x + 0.3), y: r2(L.stair.y + 0.15), label: "Tali pano" });
    }
  }
  const boilerRooms = L.apartment
    ? L.floors.flatMap((f) => f.rooms.filter((r) => r.type === "mutfak").map((r) => ({ f, r })))
    : (() => {
        const all = L.floors.flatMap((f) => f.rooms.map((r) => ({ f, r })));
        const pick = all.find((q) => q.r.type === "camasir") ?? all.find((q) => q.r.type === "mutfak" && q.f.z >= 0) ?? all.find((q) => q.r.type === "mutfak");
        return pick ? [pick] : [];
      })();
  for (const { f, r } of boilerRooms) {
    const sh = roomShaft.get(`${f.level}:${r.id}`);
    // hermetik kombi: atık gaz bacası dış duvardan çıkar → odanın dış duvarına, şafta en yakın noktaya asılır
    // (pencere önüne gelmez); dış duvarı yoksa şaftın yanına (baca şafttan çatıya)
    const ext = exteriorSides(L, r).flatMap((side) => {
      const R = r.rect, along = side === "n" || side === "s";
      const line = side === "n" ? R.y : side === "s" ? R.y + R.h : side === "w" ? R.x : R.x + R.w;
      const lo = along ? R.x : R.y, hi = along ? R.x + R.w : R.y + R.h;
      const wins = f.openings.filter((o) => o.exterior && o.orient === (along ? "h" : "v") && Math.abs(o.line - line) < 0.05);
      const out: { x: number; y: number }[] = [];
      for (let t = lo + 0.35; t <= hi - 0.35 + 1e-6; t += 0.1) {
        if (wins.some((o) => Math.abs(o.center - t) < o.width / 2 + 0.35)) continue;
        const inset = side === "n" || side === "w" ? 0.2 : -0.2;
        out.push(along ? { x: t, y: line + inset } : { x: line + inset, y: t });
      }
      return out;
    });
    const sx = sh ? sh.rect.x + sh.rect.w / 2 : r.rect.x + r.rect.w / 2, sy = sh ? sh.rect.y + sh.rect.h / 2 : r.rect.y + r.rect.h / 2;
    const best = ext.sort((p, q) => Math.hypot(p.x - sx, p.y - sy) - Math.hypot(q.x - sx, q.y - sy))[0];
    if (best) points.push({ level: f.level, kind: "kombi", x: r2(best.x), y: r2(best.y), label: "Kombi (dış duvar, hermetik baca)" });
    else {
      const x = sh ? (sh.rect.x > r.rect.x + r.rect.w / 2 ? sh.rect.x - 0.3 : sh.rect.x + sh.rect.w + 0.3) : r.rect.x + 0.3;
      const y = sh ? sh.rect.y + sh.rect.h / 2 : r.rect.y + 0.2;
      points.push({ level: f.level, kind: "kombi", x: r2(x), y: r2(y), label: "Kombi (baca şafttan)" });
    }
  }

  // 4) metraj: yatay hatlar + şaftlardaki düşey kolonlar (pis su kolonu en alt kattan çatıya havalık olarak sürer)
  const vert = shafts.reduce((s, sh) => s + (Math.max(...sh.levels) - Math.min(...sh.levels) + 1) * L.H, 0);
  const vent = shafts.length * 1.0;
  const atik = r2(pipes.filter((p) => p.kind === "atik").reduce((s, p) => s + plen(p.pts), 0) + vert + vent);
  const temiz = r2(pipes.filter((p) => p.kind === "temiz").reduce((s, p) => s + plen(p.pts), 0) + vert);

  const notes: string[] = [];
  // klozet (Ø100) kolona uzak: eğim (%2) için döşemede yükseklik kaybı, tıkanma riski
  const farWc = pipes.filter((p) => p.kind === "atik" && p.dia >= 100 && plen(p.pts) > 3.5);
  if (farWc.length) notes.push(`${farWc.length} klozet kolona ${Math.max(...farWc.map((p) => plen(p.pts))).toFixed(1).replace(".", ",")} m'ye kadar uzak: Ø100 pis su hattı %2 eğimle döşemede ~${Math.round(Math.max(...farWc.map((p) => plen(p.pts))) * 2)} cm yükseklik ister; klozeti şafta yaklaştırın ya da ek kolon açın.`);
  const lone = shafts.filter((s) => !s.kitchen && s.levels.length === 1 && L.floors.filter((f) => f.rooms.some((r) => WET.includes(r.type) && r.type !== "mutfak")).length > 1);
  if (lone.length) notes.push(`${lone.map((s) => s.id).join(", ")} şaftı tek katta kalıyor: ıslak hacimler katlar arasında üst üste gelmiyor. Alt kat tavanından yatay geçiş gerekir; mümkünse banyoları üst üste getirin.`);
  const noWin = L.floors.flatMap((f) => f.rooms.filter((r) => (r.type === "banyo" || r.type === "wc") && !hasWindow(f, r)).map((r) => `${f.name} ${r.name}`));
  if (noWin.length) notes.push(`${noWin.length > 4 ? `${noWin.length} penceresiz ıslak hacim var` : `Penceresiz ıslak hacim (${noWin.join(", ")})`}: şafttan mekanik havalandırma gerekir.`);
  notes.push("Avan proje şemasıdır; boru çapları, eğimler ve güzergâh tesisat mühendisinin projesinde kesinleşir.");

  const out: MepPlan = { shafts, pipes, points, totals: { atik, temiz, shafts: shafts.length, fixtures }, notes };
  cache.set(L, out);
  return out;
}

/** Odanın bina dış duvarına bakan kenarları */
function exteriorSides(L: BuildingLayout, r: PlacedRoom): ("n" | "s" | "w" | "e")[] {
  const R = r.rect, e = 0.02, out: ("n" | "s" | "w" | "e")[] = [];
  if (Math.abs(R.y) < e) out.push("n");
  if (Math.abs(R.y + R.h - L.D) < e) out.push("s");
  if (Math.abs(R.x) < e) out.push("w");
  if (Math.abs(R.x + R.w - L.W) < e) out.push("e");
  return out;
}

/** Odanın dış duvarında pencere / balkon kapısı var mı */
export function hasWindow(f: FloorLayout, r: PlacedRoom): boolean {
  return windowArea(f, r) > 0;
}

/** Odanın dış duvarındaki pencere ve balkon kapısı cam alanı (m²) */
export function windowArea(f: FloorLayout, r: PlacedRoom): number {
  const a = r.rect, t = 0.35;
  let s = 0;
  for (const o of f.openings) {
    if (!o.exterior || (o.kind !== "window" && o.kind !== "balconyDoor")) continue;
    const on = o.orient === "h"
      ? o.center > a.x && o.center < a.x + a.w && (Math.abs(o.line - a.y) < t || Math.abs(o.line - (a.y + a.h)) < t)
      : o.center > a.y && o.center < a.y + a.h && (Math.abs(o.line - a.x) < t || Math.abs(o.line - (a.x + a.w)) < t);
    if (on) s += o.width * Math.max(0, o.head - o.sill);
  }
  return s;
}
