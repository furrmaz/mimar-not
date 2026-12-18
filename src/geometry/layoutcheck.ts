// Yerleşim denetimi ortak kuralları: çakışma, taşma, erişim, ıslak hacimden geçiş.
// Yerleşim motoru en iyi plan aramasında bunu kullanır; check-layouts.ts ve test-real-notes.ts de.
import type { BuildingLayout, FloorLayout, PlacedRoom } from "./layout";
import { openingFacing } from "./massing";

export const EPS = 0.02;
const inter = (a: PlacedRoom["rect"], b: PlacedRoom["rect"]) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** İki mahal arasındaki ortak kenarda duvarla kapanmayan bir nokta var mı (kapı, geçiş, açık plan)? */
function connected(fl: FloorLayout, p: PlacedRoom, q: PlacedRoom) {
  const a = p.rect, b = q.rect;
  let orient: "h" | "v" | null = null, line = 0, lo = 0, hi = 0;
  if (Math.abs(a.x + a.w - b.x) < EPS || Math.abs(b.x + b.w - a.x) < EPS) {
    orient = "v"; line = Math.abs(a.x + a.w - b.x) < EPS ? b.x : a.x;
    lo = Math.max(a.y, b.y); hi = Math.min(a.y + a.h, b.y + b.h);
  } else if (Math.abs(a.y + a.h - b.y) < EPS || Math.abs(b.y + b.h - a.y) < EPS) {
    orient = "h"; line = Math.abs(a.y + a.h - b.y) < EPS ? b.y : a.y;
    lo = Math.max(a.x, b.x); hi = Math.min(a.x + a.w, b.x + b.w);
  }
  if (!orient || hi - lo < 0.7) return false;
  // 0.75 m'lik açık bir aralık ara
  const n = Math.ceil((hi - lo) / 0.05);
  let run = 0;
  for (let i = 0; i <= n; i++) {
    const t = lo + ((hi - lo) * i) / n;
    const covered = fl.walls.some((w) => w.orient === orient && Math.abs(w.line - line) < EPS && t >= w.a - 1e-6 && t <= w.b + 1e-6);
    run = covered ? 0 : run + (hi - lo) / n;
    if (run >= 0.7) return true;
  }
  return false;
}

const connectedRect = (a: PlacedRoom["rect"], b: PlacedRoom["rect"]) => inter({ x: a.x - 0.05, y: a.y - 0.05, w: a.w + 0.1, h: a.h + 0.1 }, b) > 0.05;
const WET = new Set(["banyo", "wc", "camasir"]);

/** Bir katın yerleşim sorunları (boş liste: sorun yok). devs: istenen alandan sapmalar eklenir. */
export function floorProblems(L: BuildingLayout, fl: FloorLayout, groundLevel: number, devs: number[] = []): string[] {
  const out: string[] = [];
  const fail = (_ctx: string, msg: string) => { out.push(msg); };
  const ctx = "";
  const rooms = fl.rooms;
  for (const r of rooms) {
    const { x, y, w, h } = r.rect;
    if (w < 0.6 || h < 0.6) fail(ctx, `${r.name} çok dar (${w.toFixed(2)} × ${h.toFixed(2)})`);
    if (x < -EPS || y < -EPS || x + w > L.W + EPS || y + h > L.D + EPS) fail(ctx, `${r.name} oturumun dışına taşıyor`);
  }
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++) {
      const o = inter(rooms[i].rect, rooms[j].rect);
      if (o > 0.05) fail(ctx, `${rooms[i].name} ile ${rooms[j].name} üst üste (${o.toFixed(2)} m²)`);
    }
  const carved = fl.outdoor.filter((o) => o.carved).map((o) => o.rect).concat(fl.voids ?? []);
  for (const c of carved) for (const r of rooms) if (inter(c, r.rect) > 0.05) fail(ctx, `${r.name} oyulan alanla çakışıyor`);
  if (L.massing) for (const o of fl.openings) if (o.exterior && !openingFacing(fl, L, o)) fail(ctx, `${o.kind} dış duvarda değil (${o.orient} ${o.line.toFixed(2)} / ${o.center.toFixed(2)})`);
  const cover = rooms.reduce((s, r) => s + r.rect.w * r.rect.h, 0) + (fl.stairs ?? []).reduce((s, r) => s + r.w * r.h, 0) + carved.reduce((s, r) => s + r.w * r.h, 0);
  if (Math.abs(cover - L.W * L.D) > L.W * L.D * 0.02) fail(ctx, `mahaller kat alanını doldurmuyor (${cover.toFixed(1)} / ${(L.W * L.D).toFixed(1)} m²)`);

  // erişim: zemin katta girişin olduğu mahalden, diğer katlarda merdivenden
  const adj = new Map<PlacedRoom, PlacedRoom[]>();
  for (const p of rooms) adj.set(p, []);
  for (let i = 0; i < rooms.length; i++)
    for (let j = i + 1; j < rooms.length; j++)
      if (connected(fl, rooms[i], rooms[j])) { adj.get(rooms[i])!.push(rooms[j]); adj.get(rooms[j])!.push(rooms[i]); }
  let start: PlacedRoom | undefined;
  if (fl.level === groundLevel) {
    const ent = fl.openings.find((o) => o.kind === "entrance" && o.width < 2);
    if (!ent) { fail(ctx, "giriş kapısı yok"); return out; }
    const px = ent.orient === "h" ? ent.center : ent.line, py = ent.orient === "h" ? ent.line : ent.center;
    start = rooms.find((r) => px >= r.rect.x - EPS && px <= r.rect.x + r.rect.w + EPS && py >= r.rect.y - EPS && py <= r.rect.y + r.rect.h + EPS && r.type !== "garaj");
  } else {
    start = rooms.find((r) => r.type === "merdiven") ?? rooms.find((r) => r.type === "hol");
  }
  if (!start) { if (!L.apartment) fail(ctx, "başlangıç mahali bulunamadı"); return out; }
  // dubleks üst katı: dairenin iç merdiveninden
  const seeds = [start, ...rooms.filter((r) => (fl.stairs ?? []).some((st) => inter(st, r.rect) > 0.01 || connectedRect(st, r.rect)))];
  const seen = new Set<PlacedRoom>(seeds);
  const queue = [...seeds];
  while (queue.length) {
    const r = queue.shift()!;
    for (const n of adj.get(r)!) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  }
  for (const r of rooms) {
    if (seen.has(r) || r.type === "garaj" || r.name.startsWith("Boş") || r.name === "Asansör") continue;
    fail(ctx, `${r.name} mahaline ulaşılamıyor`);
  }
  // ıslak hacimden geçiş: kuru bir mahale yalnız ıslak hacim üzerinden girilmesin
  for (const r of rooms) {
    if (WET.has(r.type) || r.band === "hall") continue;
    const ns = adj.get(r)!;
    const storeViaLaundry = (r.type === "kiler" || r.type === "depo" || r.type === "teknik") && ns.some((n) => n.type === "camasir");
    if (ns.length && !storeViaLaundry && ns.every((n) => WET.has(n.type))) fail(ctx, `${r.name} mahaline yalnız ıslak hacimden giriliyor`);
  }
  for (const r of rooms) {
    if (r.requestedArea > 0 && r.type !== "hol") devs.push((r.rect.w * r.rect.h) / r.requestedArea - 1);
  }
  return out;
}
