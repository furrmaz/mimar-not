// Sürüm karşılaştırma (ekip sürümleri / geri alma geçmişi). Tadilat karşılaştırması: compare.ts
// İki proje sürümünü karşılaştırır: alan, kat, oda ve maliyet farkları; plan üstünde eklenen / değişen / kaldırılan mahaller.
import type { Program } from "../shared/schema";
import { buildLayout, type BuildingLayout } from "./layout";
import { blockView, isMultiBlock } from "./blocks";
import { areaTable } from "./roomcheck";
import { costReport, loadCostSettings, DEFAULT_COST, type CostSettings } from "./costreport";
import { zoningCheck } from "./zoning";

export const DIFF_COLORS = { eklendi: "#16a34a", kaldirildi: "#dc2626", degisti: "#d97706" } as const;
export type DiffKind = keyof typeof DIFF_COLORS;

export interface RoomDiff { level: number; floor: string; room: string; kind: DiffKind; a?: number; b?: number; idA?: string; idB?: string; note?: string }
export interface Metric { label: string; a: number | string; b: number | string; unit?: string; delta?: number; money?: boolean }
export interface Comparison {
  La: BuildingLayout; Lb: BuildingLayout; va: Program; vb: Program;
  metrics: Metric[];
  rooms: RoomDiff[];
  /** Program düzeyindeki değişiklikler (üslup, çatı, oturum…) */
  changes: string[];
  /** Plan boyama: kat seviyesi → oda kimliği → renk */
  marksA: Map<number, Map<string, string>>;
  marksB: Map<number, Map<string, string>>;
  /** Hiç fark yok mu */
  same: boolean;
}

const WET = new Set(["banyo", "wc", "camasir"]);
const label = (r: { name: string; unit?: string }) => (r.unit ? `${r.unit} · ${r.name}` : r.name);

function roomKeys(L: BuildingLayout) {
  const out = new Map<string, { level: number; floor: string; id: string; name: string; area: number; x: number; y: number; w: number; h: number }>();
  for (const f of L.floors) {
    const seen = new Map<string, number>();
    for (const r of f.rooms) {
      if (r.void || r.type === "merdiven") continue;
      const base = `${f.level}|${label(r)}`;
      const k = (seen.get(base) ?? 0) + 1;
      seen.set(base, k);
      out.set(`${base}#${k}`, { level: f.level, floor: f.name, id: r.id, name: label(r), area: r.rect.w * r.rect.h, ...r.rect });
    }
  }
  return out;
}

function cost(p: Program, L: BuildingLayout, s: CostSettings) {
  const blocks = isMultiBlock(p) ? (zoningCheck(p, L).blocks ?? []).map((b) => ({ name: b.name, L: b.L })) : [{ name: p.projectName, L }];
  return costReport(blocks.length ? blocks : [{ name: p.projectName, L }], s).total;
}

/** İki programı (sürüm A eski, B yeni) karşılaştır. block: çok bloklu sitede çizimi karşılaştırılan blok. */
export function compareVersions(a: Program, b: Program, block = 0, settings?: CostSettings): Comparison {
  const va = blockView(a, block), vb = blockView(b, block);
  const La = buildLayout(va), Lb = buildLayout(vb);
  let s: CostSettings = DEFAULT_COST;
  try { s = settings ?? loadCostSettings(); } catch { /* sunucu / test ortamı */ }
  const ta = areaTable(La).total, tb = areaTable(Lb).total;
  const ka = roomKeys(La), kb = roomKeys(Lb);
  const count = (L: BuildingLayout, f: (t: string) => boolean) => L.floors.reduce((n, fl) => n + fl.rooms.filter((r) => !r.void && f(r.type)).length, 0);
  const n = (v: number) => Math.round(v * 10) / 10;
  const metric = (lbl: string, x: number, y: number, unit?: string, money = false): Metric => ({ label: lbl, a: n(x), b: n(y), unit, delta: n(y - x), money });
  const metrics: Metric[] = [
    metric("Kat sayısı", La.floors.length, Lb.floors.length),
    metric("Net alan", ta.net, tb.net, "m²"),
    metric("Brüt alan", ta.gross, tb.gross, "m²"),
    metric("Balkon / teras", ta.outdoor, tb.outdoor, "m²"),
    metric("Mahal sayısı", ka.size, kb.size),
    metric("Yatak odası", count(La, (t) => ["yatak", "ebeveyn", "cocuk", "misafir"].includes(t)), count(Lb, (t) => ["yatak", "ebeveyn", "cocuk", "misafir"].includes(t))),
    metric("Islak hacim", count(La, (t) => WET.has(t)), count(Lb, (t) => WET.has(t))),
    { label: "Oturum (en × derinlik)", a: `${n(La.W)} × ${n(La.D)} m`, b: `${n(Lb.W)} × ${n(Lb.D)} m` },
    metric("Yaklaşık maliyet", Math.round(cost(a, La, s)), Math.round(cost(b, Lb, s)), "₺", true),
  ];
  const rooms: RoomDiff[] = [];
  const marksA = new Map<number, Map<string, string>>(), marksB = new Map<number, Map<string, string>>();
  const mark = (m: Map<number, Map<string, string>>, level: number, id: string, k: DiffKind) => { if (!m.has(level)) m.set(level, new Map()); m.get(level)!.set(id, DIFF_COLORS[k]); };
  for (const [k, x] of ka) {
    const y = kb.get(k);
    if (!y) { rooms.push({ level: x.level, floor: x.floor, room: x.name, kind: "kaldirildi", a: n(x.area), idA: x.id }); mark(marksA, x.level, x.id, "kaldirildi"); continue; }
    const da = y.area - x.area, moved = Math.abs(y.x - x.x) > 0.3 || Math.abs(y.y - x.y) > 0.3;
    if (Math.abs(da) >= 0.5 || moved) {
      rooms.push({ level: y.level, floor: y.floor, room: y.name, kind: "degisti", a: n(x.area), b: n(y.area), idA: x.id, idB: y.id, note: Math.abs(da) >= 0.5 ? `${da > 0 ? "+" : ""}${n(da)} m²` : "yeri değişti" });
      mark(marksA, x.level, x.id, "degisti"); mark(marksB, y.level, y.id, "degisti");
    }
  }
  for (const [k, y] of kb) if (!ka.has(k)) { rooms.push({ level: y.level, floor: y.floor, room: y.name, kind: "eklendi", b: n(y.area), idB: y.id }); mark(marksB, y.level, y.id, "eklendi"); }
  rooms.sort((p, q) => p.level - q.level || p.kind.localeCompare(q.kind));
  const changes: string[] = [];
  const ch = (lbl: string, x: unknown, y: unknown) => { const sx = String(x ?? "—"), sy = String(y ?? "—"); if (sx !== sy) changes.push(`${lbl}: ${sx} → ${sy}`); };
  ch("Proje adı", a.projectName, b.projectName);
  ch("Yapı türü", a.buildingType, b.buildingType);
  ch("Çatı", a.roof, b.roof);
  ch("Kat yüksekliği (m)", a.floorHeight, b.floorHeight);
  ch("Arsa", `${a.site?.width}×${a.site?.depth} m`, `${b.site?.width}×${b.site?.depth} m`);
  ch("Üslup", a.style, b.style);
  ch("Plan seçeneği", a.design?.variant ?? 0, b.design?.variant ?? 0);
  ch("Kütle", a.design?.massing ?? "otomatik", b.design?.massing ?? "otomatik");
  if (JSON.stringify(a.materials ?? null) !== JSON.stringify(b.materials ?? null)) changes.push("Cephe malzemeleri değişti");
  ch("İç mekân üslubu", a.design?.interiorStyle ?? a.interiorStyle ?? "otomatik", b.design?.interiorStyle ?? b.interiorStyle ?? "otomatik");
  if (JSON.stringify(a.design?.furniture ?? null) !== JSON.stringify(b.design?.furniture ?? null)) changes.push("Mobilya düzeni elle değiştirildi");
  if ((a.blocks?.length ?? 0) !== (b.blocks?.length ?? 0)) changes.push(`Blok sayısı: ${a.blocks?.length ?? 1} → ${b.blocks?.length ?? 1}`);
  const same = !rooms.length && !changes.length && metrics.every((m) => m.delta == null ? m.a === m.b : m.delta === 0);
  return { La, Lb, va, vb, metrics, rooms, changes, marksA, marksB, same };
}

/** Sürüm notu için tek satırlık özet: "Net +12 m², 1 oda eklendi, 2 oda değişti" */
export function diffSummary(c: Comparison): string {
  const parts: string[] = [];
  const net = c.metrics.find((m) => m.label === "Net alan");
  if (net?.delta) parts.push(`net ${net.delta > 0 ? "+" : ""}${net.delta} m²`);
  const k = (x: DiffKind) => c.rooms.filter((r) => r.kind === x).length;
  if (k("eklendi")) parts.push(`${k("eklendi")} mahal eklendi`);
  if (k("kaldirildi")) parts.push(`${k("kaldirildi")} mahal kaldırıldı`);
  if (k("degisti")) parts.push(`${k("degisti")} mahal değişti`);
  if (c.changes.length) parts.push(c.changes.slice(0, 2).join(", "));
  return parts.join(", ") || "değişiklik yok";
}
