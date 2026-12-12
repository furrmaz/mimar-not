// Sunum turu ve tanıtım videosu: dış bakış noktaları, oda durakları ve zamanlı kamera çekimleri.
// Sahne koordinatı: x = plan x, y = yukarı, z = plan y (0 = ön cephe / sokak, D = bahçe).
import type { BuildingLayout, FloorLayout, PlacedRoom } from "./layout";
import type { Program } from "../shared/schema";
import { furnishFloor } from "./furniture";
import { freeNear, walkObstacles, walkBlocked } from "./walk";
import { areaTable } from "./roomcheck";

export type Ambience = "gunduz" | "gunbatimi" | "gece";
export const AMBIENCE_NAMES: Record<Ambience, string> = { gunduz: "Gündüz", gunbatimi: "Gün batımı", gece: "Gece" };
export type V3 = [number, number, number];
export interface CamPose { pos: V3; target: V3; fov: number }
export interface TourStop {
  id: string; label: string; kind: "ext" | "room"; pose: CamPose;
  level?: number; roomId?: string; area?: number; size?: string;
}
export interface Shot { id: string; dur: number; ambience: Ambience; inside: boolean; pose: (u: number) => CamPose; title?: string; sub?: string }

const ROOM_ORDER = ["salon", "mutfak", "yemek", "ebeveyn", "yatak", "cocuk", "calisma", "banyo", "misafir"];

function frame(L: BuildingLayout, aspect: number) {
  const H = L.totalHeight + L.roofHeight;
  const base = Math.min(0, ...L.floors.map((f) => f.z));
  const cx = L.W / 2, cz = L.D / 2;
  // dikey kadrajda (9:16) daha uzaktan bakılır
  const wide = Math.max(L.W, L.D, H);
  const r = wide * 1.25 * (aspect < 1 ? 1.7 : aspect < 1.3 ? 1.25 : 1);
  return { H, base, cx, cz, r };
}
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
export const ease = (u: number) => u * u * (3 - 2 * u);
const orbit = (L: BuildingLayout, aspect: number, theta: number, height: number, rMul = 1, fov = 40): CamPose => {
  const f = frame(L, aspect);
  const r = f.r * rMul;
  return { pos: [f.cx + r * Math.sin(theta), height, f.cz - r * Math.cos(theta)], target: [f.cx, f.base + f.H * 0.38, f.cz], fov };
};

/** Odanın içinden en iyi bakış: büyük penceresine doğru, karşı köşeden. */
export function roomView(L: BuildingLayout, f: FloorLayout, r: PlacedRoom): { eye: { x: number; y: number }; look: { x: number; y: number } } | null {
  const world = walkObstacles(L, f, furnishFloor(f));
  const R = r.rect;
  const inR = (x: number, y: number, pad = 0.35) => x > R.x - pad && x < R.x + R.w + pad && y > R.y - pad && y < R.y + R.h + pad;
  const wins = f.openings.filter((o) => (o.kind === "window" || o.kind === "balconyDoor") && o.exterior && inR(o.orient === "h" ? o.center : o.line, o.orient === "h" ? o.line : o.center))
    .sort((a, b) => b.width * (b.head - b.sill) - a.width * (a.head - a.sill));
  let look: { x: number; y: number };
  if (wins.length) {
    const o = wins[0];
    look = o.orient === "h" ? { x: o.center, y: o.line } : { x: o.line, y: o.center };
  } else look = R.w >= R.h ? { x: R.x + R.w, y: R.y + R.h / 2 } : { x: R.x + R.w / 2, y: R.y + R.h };
  const cx = R.x + R.w / 2, cy = R.y + R.h / 2;
  // karşı taraf: pencereden merkeze, merkezden öteye; yana biraz kaydır (köşegen bakış)
  const dx = cx - look.x, dy = cy - look.y;
  const len = Math.hypot(dx, dy) || 1;
  const reach = Math.max(0.6, Math.min(R.w, R.h) / 2 - 0.45);
  const side = { x: -dy / len, y: dx / len };
  const sideAmt = Math.max(0, Math.min(R.w, R.h) * 0.22);
  const cands = [
    { x: cx + (dx / len) * reach + side.x * sideAmt, y: cy + (dy / len) * reach + side.y * sideAmt },
    { x: cx + (dx / len) * reach - side.x * sideAmt, y: cy + (dy / len) * reach - side.y * sideAmt },
    { x: cx + (dx / len) * reach * 0.5, y: cy + (dy / len) * reach * 0.5 },
    { x: cx, y: cy },
  ];
  for (const c of cands) {
    if (!inR(c.x, c.y, -0.3)) continue;
    const p = walkBlocked(world, c.x, c.y) ? freeNear(world, c.x, c.y) : c;
    if (p && inR(p.x, p.y, -0.25)) return { eye: p, look: { x: look.x + (cx - look.x) * 0.15, y: look.y + (cy - look.y) * 0.15 } };
  }
  return null;
}

/** Sunumda gezilecek odalar (öncelik sırasıyla, en fazla n) */
export function featuredRooms(L: BuildingLayout, n = 6): { f: FloorLayout; r: PlacedRoom }[] {
  const all = L.floors.flatMap((f) => f.rooms.filter((r) => !r.void && ROOM_ORDER.includes(r.type) && r.rect.w * r.rect.h >= 4).map((r) => ({ f, r })));
  const out: { f: FloorLayout; r: PlacedRoom }[] = [];
  const used = new Set<string>();
  for (const t of ROOM_ORDER) {
    // her tipten bir tane (en büyüğü); yatak/çocuk birlikte bir kez
    const key = t === "cocuk" ? "yatak" : t;
    if (used.has(key)) continue;
    const c = all.filter((x) => x.r.type === t).sort((a, b) => b.r.rect.w * b.r.rect.h - a.r.rect.w * a.r.rect.h)[0];
    if (!c) continue;
    used.add(key);
    out.push(c);
    if (out.length >= n) break;
  }
  // kat sırasına göre (zemin → üst)
  return out.sort((a, b) => a.f.level - b.f.level || ROOM_ORDER.indexOf(a.r.type) - ROOM_ORDER.indexOf(b.r.type));
}

function roomPose(L: BuildingLayout, f: FloorLayout, r: PlacedRoom, swing = 0, dolly = 0): CamPose | null {
  const v = roomView(L, f, r);
  if (!v) return null;
  const dx = v.look.x - v.eye.x, dy = v.look.y - v.eye.y;
  const a = Math.atan2(dy, dx) + swing;
  const d = Math.hypot(dx, dy);
  const ex = v.eye.x + Math.cos(a - swing) * dolly, ey = v.eye.y + Math.sin(a - swing) * dolly;
  return { pos: [ex, f.z + 1.55, ey], target: [ex + Math.cos(a) * d, f.z + 1.3, ey + Math.sin(a) * d], fov: 68 };
}

export function tourStops(L: BuildingLayout, aspect = 1.6): TourStop[] {
  const fr = frame(L, aspect);
  const stops: TourStop[] = [
    { id: "havadan", label: "Havadan", kind: "ext", pose: orbit(L, aspect, 0.7, fr.base + fr.H + fr.r * 0.75) },
    { id: "on", label: "Ön cephe", kind: "ext", pose: orbit(L, aspect, 0.18, Math.max(fr.base, 0) + 1.7, 0.95, 45) },
    { id: "bahce", label: "Bahçe cephesi", kind: "ext", pose: orbit(L, aspect, Math.PI - 0.4, Math.max(fr.base, 0) + fr.H * 0.85, 1.1, 42) },
  ];
  for (const { f, r } of featuredRooms(L)) {
    const p = roomPose(L, f, r);
    if (!p) continue;
    stops.push({ id: `${f.level}:${r.id}`, label: r.name, kind: "room", pose: p, level: f.level, roomId: r.id, area: r.rect.w * r.rect.h, size: `${r.rect.w.toFixed(2)} × ${r.rect.h.toFixed(2)} m` });
  }
  return stops;
}

/** Tanıtım videosu çekim listesi (toplam ≈ 30–45 sn). */
export function videoShots(L: BuildingLayout, program: Program, aspect: number, credits: string[] = []): Shot[] {
  const fr = frame(L, aspect);
  const g0 = Math.max(fr.base, 0);
  const area = areaTable(L).total;
  const shots: Shot[] = [];
  const hi = fr.base + fr.H + fr.r * 0.7;
  shots.push({
    id: "giris", dur: 5, ambience: "gunduz", inside: false,
    pose: (u) => orbit(L, aspect, lerp(1.05, 0.55, ease(u)), lerp(hi * 1.15, hi * 0.8, ease(u)), lerp(1.15, 1, ease(u))),
    title: program.projectName, sub: [program.buildingType, `${L.floors.length} kat`, `${Math.round(area.gross)} m² brüt`].filter(Boolean).join(" · "),
  });
  shots.push({ id: "on", dur: 4, ambience: "gunduz", inside: false, pose: (u) => orbit(L, aspect, lerp(-0.25, 0.2, ease(u)), g0 + 1.7, lerp(1.25, 0.95, ease(u)), 45), title: "Ön cephe" });
  shots.push({ id: "bahce", dur: 4, ambience: "gunduz", inside: false, pose: (u) => orbit(L, aspect, lerp(Math.PI - 0.7, Math.PI - 0.2, ease(u)), g0 + fr.H * lerp(1.05, 0.8, ease(u)), 1.12, 42), title: "Bahçe cephesi" });
  for (const { f, r } of featuredRooms(L, 5)) {
    const a = roomPose(L, f, r, -0.22, 0), b = roomPose(L, f, r, 0.22, 0.35);
    if (!a || !b) continue;
    const pose = (u: number): CamPose => {
      const e = ease(u);
      const m = (i: 0 | 1 | 2, k: "pos" | "target") => lerp(a[k][i], b[k][i], e);
      return { pos: [m(0, "pos"), m(1, "pos"), m(2, "pos")], target: [m(0, "target"), m(1, "target"), m(2, "target")], fov: 68 };
    };
    shots.push({ id: `oda-${f.level}-${r.id}`, dur: 3.6, ambience: "gunduz", inside: true, pose, title: r.name, sub: `${(r.rect.w * r.rect.h).toFixed(1)} m² · ${f.name}` });
  }
  shots.push({ id: "gunbatimi", dur: 4.2, ambience: "gunbatimi", inside: false, pose: (u) => orbit(L, aspect, lerp(0.35, 0.85, ease(u)), lerp(hi * 0.55, hi * 0.4, ease(u)), 1.02), title: "Gün batımı" });
  shots.push({ id: "gece", dur: 4.2, ambience: "gece", inside: false, pose: (u) => orbit(L, aspect, lerp(-0.6, -0.15, ease(u)), lerp(g0 + 3.5, g0 + 2, ease(u)), 1.0, 42), title: "Gece" });
  shots.push({
    id: "kapanis", dur: 4.5, ambience: "gece", inside: false, pose: (u) => orbit(L, aspect, lerp(-0.15, 0.25, u), lerp(hi * 0.65, hi * 0.9, ease(u)), lerp(1.0, 1.2, ease(u))),
    title: credits[0] || program.projectName, sub: credits.slice(1).join(" · ") || undefined,
  });
  return shots;
}

export const shotsDuration = (s: Shot[]) => s.reduce((t, x) => t + x.dur, 0);
/** t saniyesindeki çekim ve çekim içi ilerleme */
export function shotAt(shots: Shot[], t: number): { i: number; u: number; local: number } | null {
  let acc = 0;
  for (let i = 0; i < shots.length; i++) {
    if (t < acc + shots[i].dur) return { i, u: (t - acc) / shots[i].dur, local: t - acc };
    acc += shots[i].dur;
  }
  return null;
}
