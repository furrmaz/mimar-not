// Mevcut durum ↔ öneri karşılaştırması (tadilat ve kentsel dönüşüm):
// özet tablo, oda farkları, yıkılacak / yeni duvarlar ve hak sahibi daire eşleştirmesi.
import type { Program, Room } from "../shared/schema";
import { blockView, findUnitType, isMultiBlock, resolveBlock } from "./blocks";
import { buildLayout, type BuildingLayout, type FloorLayout, type WallPiece } from "./layout";
import { areaTable } from "./roomcheck";
import { planFrame, svgDoc, text } from "./svg";

const isOutdoor = (r: Pick<Room, "zone" | "type">) => r.zone === "dis" || r.type === "balkon" || r.type === "teras";
const norm = (s: string) => s.toLocaleLowerCase("tr").replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Programın tüm bloklarının yerleşimleri (tek binada bir tane) */
export function allLayouts(p: Program): { name: string; program: Program; L: BuildingLayout }[] {
  if (!isMultiBlock(p)) return [{ name: p.projectName, program: p, L: buildLayout(p) }];
  return (p.blocks ?? []).map((b, i) => { const v = blockView(p, i); return { name: b.name, program: v, L: buildLayout(v) }; });
}

export interface UnitInfo { id: string; label: string; type: string; area: number; block: string; floor: string }

/** Bağımsız bölümler: apartmanda daireler, tek binada binanın kendisi */
export function unitList(p: Program, layouts = allLayouts(p)): UnitInfo[] {
  if (!isMultiBlock(p)) {
    const net = layouts[0] ? areaTable(layouts[0].L).total.net : 0;
    return [{ id: "B1", label: "Bina", type: p.buildingType || "Konut", area: r1(net), block: "", floor: "" }];
  }
  const out: UnitInfo[] = [];
  let n = 0;
  (p.blocks ?? []).forEach((blk, i) => {
    const b = resolveBlock(p, i);
    for (const f of [...(b?.floors ?? [])].sort((a, c) => a.level - c.level))
      for (const tname of f.units ?? []) {
        const t = findUnitType(p, tname);
        if (!t) continue;
        n++;
        out.push({ id: `U${n}`, label: `${(p.blocks?.length ?? 0) > 1 ? blk.name + " · " : ""}${f.name} · D${n}`, type: t.name, area: r1(t.rooms.filter((r) => !isOutdoor(r)).reduce((s, r) => s + r.area, 0)), block: blk.name, floor: f.name });
      }
  });
  return out;
}

export interface Stat { key: string; label: string; before: number; after: number; unit: string }

export function compareStats(before: Program, after: Program): Stat[] {
  const lb = allLayouts(before), la = allLayouts(after);
  const sum = (ls: typeof lb, f: (L: BuildingLayout) => number) => ls.reduce((s, x) => s + f(x.L), 0);
  const gross = (L: BuildingLayout) => areaTable(L).total.gross;
  const net = (L: BuildingLayout) => areaTable(L).total.net;
  const floors = (ls: typeof lb) => Math.max(0, ...ls.map((x) => x.L.floors.length));
  const rooms = (p: Program, pred: (r: Room) => boolean) => {
    if (isMultiBlock(p)) return unitList(p).reduce((s, u) => s + (findUnitType(p, u.type)?.rooms.filter(pred).length ?? 0), 0);
    return p.floors.reduce((s, f) => s + f.rooms.filter(pred).length, 0);
  };
  const bed = (r: Room) => r.type === "yatak" || r.type === "ebeveyn" || r.type === "cocuk" || r.type === "misafir";
  const wet = (r: Room) => r.type === "banyo" || r.type === "wc";
  const ub = unitList(before, lb), ua = unitList(after, la);
  const foot = (ls: typeof lb) => ls.reduce((s, x) => s + (x.L.W + x.L.extWall) * (x.L.D + x.L.extWall), 0);
  return [
    { key: "floors", label: "Kat sayısı", before: floors(lb), after: floors(la), unit: "" },
    { key: "foot", label: "Oturum alanı", before: r1(foot(lb)), after: r1(foot(la)), unit: "m²" },
    { key: "gross", label: "Toplam brüt alan", before: r1(sum(lb, gross)), after: r1(sum(la, gross)), unit: "m²" },
    { key: "net", label: "Toplam net alan", before: r1(sum(lb, net)), after: r1(sum(la, net)), unit: "m²" },
    { key: "units", label: "Bağımsız bölüm", before: isMultiBlock(before) ? ub.length : 1, after: isMultiBlock(after) ? ua.length : 1, unit: "" },
    { key: "bed", label: "Yatak odası", before: rooms(before, bed), after: rooms(after, bed), unit: "" },
    { key: "wet", label: "Banyo + WC", before: rooms(before, wet), after: rooms(after, wet), unit: "" },
  ];
}

export interface RoomDiff { floor: string; level: number; name: string; before: number | null; after: number | null; change: "eklendi" | "kaldırıldı" | "büyüdü" | "küçüldü" | "aynı" }

/** Tek binada kat kat oda farkları (planda çizilen alanlarla) */
export function roomDiff(before: BuildingLayout, after: BuildingLayout): RoomDiff[] {
  const out: RoomDiff[] = [];
  const levels = [...new Set([...before.floors, ...after.floors].map((f) => f.level))].sort((a, b) => a - b);
  for (const lv of levels) {
    const fb = before.floors.find((f) => f.level === lv), fa = after.floors.find((f) => f.level === lv);
    const list = (f?: FloorLayout) => (f?.rooms ?? []).filter((r) => r.type !== "merdiven" && !r.void).map((r) => ({ name: r.name, key: norm(r.name), area: r.rect.w * r.rect.h }));
    const B = list(fb), A = list(fa);
    const used = new Set<number>();
    const floorName = (fa ?? fb)!.name;
    for (const b of B) {
      // önce aynı ad, yoksa aynı türden ilk kelime (ör. "Yatak Odası 1" ↔ "Yatak Odası 2" değil, "Salon" ↔ "Salon + Yemek")
      let j = A.findIndex((a, k) => !used.has(k) && a.key === b.key);
      if (j < 0) j = A.findIndex((a, k) => !used.has(k) && (a.key.startsWith(b.key) || b.key.startsWith(a.key)));
      if (j < 0) { out.push({ floor: floorName, level: lv, name: b.name, before: r1(b.area), after: null, change: "kaldırıldı" }); continue; }
      used.add(j);
      const a = A[j], d = a.area - b.area;
      out.push({ floor: floorName, level: lv, name: a.name === b.name ? a.name : `${b.name} → ${a.name}`, before: r1(b.area), after: r1(a.area), change: Math.abs(d) < Math.max(0.5, b.area * 0.05) ? "aynı" : d > 0 ? "büyüdü" : "küçüldü" });
    }
    A.forEach((a, k) => { if (!used.has(k)) out.push({ floor: floorName, level: lv, name: a.name, before: null, after: r1(a.area), change: "eklendi" }); });
  }
  return out;
}

export interface WallSeg { orient: "h" | "v"; line: number; a: number; b: number; exterior: boolean }

/** a'daki duvar çizgilerinden b'de olmayan parçalar (aynı eksende ±tol içinde) */
export function wallMinus(a: WallPiece[], b: WallPiece[], tol = 0.2): WallSeg[] {
  const out: WallSeg[] = [];
  for (const w of a) {
    let segs: [number, number][] = [[Math.min(w.a, w.b), Math.max(w.a, w.b)]];
    for (const o of b) {
      if (o.orient !== w.orient || Math.abs(o.line - w.line) > tol) continue;
      const lo = Math.min(o.a, o.b) - tol, hi = Math.max(o.a, o.b) + tol;
      segs = segs.flatMap(([s, e]) => (hi <= s || lo >= e ? [[s, e]] : [[s, Math.max(s, lo)], [Math.min(e, hi), e]].filter(([x, y]) => y - x > 0.05)) as [number, number][]);
    }
    for (const [s, e] of segs) if (e - s >= 0.3) out.push({ orient: w.orient, line: w.line, a: s, b: e, exterior: w.exterior });
  }
  return out;
}

export interface DemoPlan {
  level: number; name: string; removed: WallSeg[]; added: WallSeg[]; kept: WallPiece[]; removedLen: number; addedLen: number;
  /** Mevcut iç duvarların yıkılan oranı (0-1): yüksekse kat baştan kurgulanmıştır */
  ratio: number;
}

/** Yıkım / yapım: her katta kaldırılacak ve yeni örülecek duvarlar */
export function demolition(before: BuildingLayout, after: BuildingLayout): DemoPlan[] {
  return after.floors.map((fa) => {
    const fb = before.floors.find((f) => f.level === fa.level);
    const bw = fb?.wallLines ?? [];
    const removed = wallMinus(bw, fa.wallLines);
    const added = wallMinus(fa.wallLines, bw);
    const len = (l: WallSeg[]) => r1(l.reduce((s, w) => s + (w.b - w.a), 0));
    const inner = bw.filter((w) => !w.exterior).reduce((s, w) => s + Math.abs(w.b - w.a), 0);
    return { level: fa.level, name: fa.name, removed, added, kept: fa.walls, removedLen: len(removed), addedLen: len(added), ratio: inner > 0 ? len(removed) / inner : 0 };
  });
}

/** Yıkım / yapım planı paftası: korunan duvarlar gri, yıkılacaklar kırmızı kesik, yeniler koyu dolu */
export function demolitionSVG(before: BuildingLayout, after: BuildingLayout, level: number, title: string): string {
  const fa = after.floors.find((f) => f.level === level) ?? after.floors[0];
  const d = demolition(before, after).find((x) => x.level === fa.level)!;
  const fr = planFrame(after, fa);
  const { X, Y } = fr;
  const S = fr.S;
  const p: string[] = [];
  p.push(text(16, 26, `${title} — ${fa.name}: yıkım / yapım planı`, 18, { anchor: "start", weight: 600 }));
  p.push(text(16, 44, `Yıkılacak duvar ≈ ${d.removedLen} m · yeni duvar ≈ ${d.addedLen} m (kat yüksekliği ${after.H} m ile ≈ ${r1(d.removedLen * after.H)} m² / ${r1(d.addedLen * after.H)} m²)`, 11, { anchor: "start", fill: "#666" }));
  // dış mekânlar (balkon, teras) ve odalar (öneri)
  for (const o of fa.outdoor) {
    const r = o.rect;
    p.push(`<rect x="${X(r.x)}" y="${Y(r.y + r.h)}" width="${r.w * S}" height="${r.h * S}" fill="#f3f1ec" stroke="#bbb" stroke-dasharray="6 3"/>`);
    p.push(text(X(r.x + r.w / 2), Y(r.y + r.h / 2) + 4, `${o.name} · ${o.area.toFixed(1)} m²`, 10, { fill: "#777" }));
  }
  for (const r of fa.rooms) {
    if (r.void) continue;
    p.push(`<rect x="${X(r.rect.x)}" y="${Y(r.rect.y + r.rect.h)}" width="${r.rect.w * S}" height="${r.rect.h * S}" fill="#fafaf7" stroke="none"/>`);
    const cx = X(r.rect.x + r.rect.w / 2), cy = Y(r.rect.y + r.rect.h / 2);
    p.push(text(cx, cy - 2, r.name, 10, { weight: 600, halo: "#fafaf7" }), text(cx, cy + 11, `${(r.rect.w * r.rect.h).toFixed(1)} m²`, 9, { fill: "#666", halo: "#fafaf7" }));
  }
  const line = (w: { orient: "h" | "v"; line: number; a: number; b: number }, stroke: string, width: number, dash = "") =>
    w.orient === "h"
      ? `<line x1="${X(w.a)}" y1="${Y(w.line)}" x2="${X(w.b)}" y2="${Y(w.line)}" stroke="${stroke}" stroke-width="${width}" ${dash ? `stroke-dasharray="${dash}"` : ""} stroke-linecap="butt"/>`
      : `<line x1="${X(w.line)}" y1="${Y(w.a)}" x2="${X(w.line)}" y2="${Y(w.b)}" stroke="${stroke}" stroke-width="${width}" ${dash ? `stroke-dasharray="${dash}"` : ""} stroke-linecap="butt"/>`;
  for (const w of d.kept) p.push(line(w, "#9a9a9a", Math.max(3, w.thickness * S), ""));
  for (const w of d.added) p.push(line(w, "#1f1f1f", Math.max(4, (w.exterior ? after.extWall : after.intWall) * S)));
  for (const w of d.removed) p.push(line(w, "#d0342c", Math.max(3, before.intWall * S), "8 5"));
  // lejant
  const ly = fr.height - 18;
  p.push(`<line x1="16" y1="${ly}" x2="46" y2="${ly}" stroke="#9a9a9a" stroke-width="5"/>`, text(52, ly + 4, "Korunan", 11, { anchor: "start" }));
  p.push(`<line x1="130" y1="${ly}" x2="160" y2="${ly}" stroke="#d0342c" stroke-width="4" stroke-dasharray="8 5"/>`, text(166, ly + 4, "Yıkılacak", 11, { anchor: "start" }));
  p.push(`<line x1="250" y1="${ly}" x2="280" y2="${ly}" stroke="#1f1f1f" stroke-width="5"/>`, text(286, ly + 4, "Yeni duvar", 11, { anchor: "start" }));
  return svgDoc(Math.max(fr.width, 760), fr.height, p.join("\n"), { title: `${fa.name} yıkım / yapım planı`, no: `T-${fa.level < 0 ? "B" + -fa.level : fa.level}`, scale: "1:100" });
}

export interface OwnerMatch { owner: UnitInfo; unit: UnitInfo | null; gain: number; ok: boolean }

/**
 * Kentsel dönüşüm: her mevcut bağımsız bölüme (hak sahibi) yeni binada bir daire.
 * Büyükten küçüğe, eski alanın (1 + minGain) katını karşılayan en küçük boş daire; yoksa kalan en büyük (ok=false).
 * Kalan daireler müteahhit payıdır.
 */
export function matchOwners(owners: UnitInfo[], units: UnitInfo[], minGain = 0): { matches: OwnerMatch[]; contractor: UnitInfo[]; ownerArea: number; contractorArea: number } {
  const free = [...units].sort((a, b) => a.area - b.area);
  const matches: OwnerMatch[] = [];
  for (const o of [...owners].sort((a, b) => b.area - a.area)) {
    const need = o.area * (1 + minGain / 100);
    let i = free.findIndex((u) => u.area >= need - 0.05);
    const ok = i >= 0;
    if (!ok) i = free.length - 1;
    const u = i >= 0 ? free.splice(i, 1)[0] : null;
    matches.push({ owner: o, unit: u, gain: u ? r1(((u.area - o.area) / Math.max(1, o.area)) * 100) : -100, ok: ok && Boolean(u) });
  }
  const ownerArea = r1(matches.reduce((s, m) => s + (m.unit?.area ?? 0), 0));
  const contractorArea = r1(free.reduce((s, u) => s + u.area, 0));
  return { matches, contractor: free.sort((a, b) => b.area - a.area), ownerArea, contractorArea };
}

/** CSV (Excel Türkçe: ; ayraç, ondalık virgül) */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => (v == null ? "" : typeof v === "number" ? String(v).replace(".", ",") : /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return "﻿" + rows.map((r) => r.map(cell).join(";")).join("\n");
}
