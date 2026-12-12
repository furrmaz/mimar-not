// Çok bloklu / apartman projeleri: blok tanımlarını, daire tiplerini katlara açar.
// Her blok, mevcut çizim zincirinin (plan, kesit, cephe, DXF, IFC) kullanabileceği
// sıradan bir "Program" görünümüne çevrilir; daireler katın içinde "units" olarak taşınır.
import type { Block, Floor, Program, Room, UnitType } from "../shared/schema";

export interface UnitSlot {
  /** Daire numarası, ör. "D5" */
  label: string;
  /** Daire tipi adı, ör. "3+1 Tip B" */
  type: string;
  /** single: tek katlı daire, lower/upper: dubleksin alt/üst katı */
  part: "single" | "lower" | "upper";
  rooms: Room[];
  /** Dubleks alt katında üst kat odaları (yerleşim iki katı birlikte çözer) */
  upperRooms?: Room[];
  /** Dairenin toplam kapalı alanı (dubleksin iki katı) */
  area: number;
}
export type ApFloor = Floor & { units?: UnitSlot[] };

export const isMultiBlock = (p: Program) => (p.blocks?.length ?? 0) > 0;

const norm = (s: string) => s.toLocaleLowerCase("tr").replace(/\s+/g, " ").trim();
const isOutdoor = (r: Room) => r.zone === "dis" || r.type === "balkon" || r.type === "teras";

export function findUnitType(p: Program, name: string): UnitType | undefined {
  const list = p.unitTypes ?? [];
  return list.find((u) => norm(u.name) === norm(name)) ?? list.find((u) => norm(u.name).includes(norm(name)) || norm(name).includes(norm(u.name)));
}

/** sameAs zincirini çözer; her blok için tanımı (kat listesi + oturum) döndürür. */
export function resolveBlock(p: Program, i: number): Block {
  const blocks = p.blocks ?? [];
  let b = blocks[i];
  for (let k = 0; k < 4 && b && b.sameAs && !b.floors.length; k++) {
    const t = blocks.find((x) => x !== b && norm(x.name) === norm(b!.sameAs));
    if (!t) break;
    b = { ...t, name: blocks[i].name, sameAs: blocks[i].sameAs };
  }
  return b;
}

/** Blok tiplerini ayırt etmek için anahtar (aynı tanımlı bloklar aynı yerleşimi paylaşır). */
export function blockTypeKey(p: Program, i: number) {
  const blocks = p.blocks ?? [];
  let b = blocks[i];
  for (let k = 0; k < 4 && b && b.sameAs && !b.floors.length; k++) {
    const t = blocks.find((x) => x !== b && norm(x.name) === norm(b!.sameAs));
    if (!t) break;
    b = t;
  }
  return b ? b.name : String(i);
}

/** Bloğun kat listesini dairelere açar. */
export function expandBlock(p: Program, b: Block): ApFloor[] {
  const floors = [...b.floors].sort((a, c) => a.level - c.level);
  const out: ApFloor[] = [];
  let no = 0;
  const byLevel = new Map<number, ApFloor>();
  for (const f of floors) {
    const ap: ApFloor = { level: Math.round(f.level), name: f.name, rooms: (f.rooms ?? []).map((r) => ({ ...r })), units: [] };
    out.push(ap);
    byLevel.set(ap.level, ap);
  }
  for (const f of floors) {
    const ap = byLevel.get(Math.round(f.level))!;
    for (const tname of f.units ?? []) {
      const t = findUnitType(p, tname);
      if (!t) continue;
      const label = `D${++no}`;
      const tag = (r: Room): Room => ({ ...r, unit: label });
      const indoorArea = t.rooms.filter((r) => !isOutdoor(r)).reduce((s, r) => s + r.area, 0);
      const lower = t.rooms.filter((r) => !t.duplex || !r.upper).map(tag);
      const upper = t.duplex ? t.rooms.filter((r) => r.upper).map(tag) : [];
      const above = byLevel.get(ap.level + 1);
      const aboveOrig = floors.find((x) => Math.round(x.level) === ap.level + 1);
      const duplex = upper.length > 0 && !aboveOrig?.units?.length;
      if (!duplex) {
        // dubleksin üstü yoksa (ya da üst katta başka daire varsa) tek katta çöz
        ap.units!.push({ label, type: t.name, part: "single", rooms: [...lower, ...upper], area: indoorArea });
        continue;
      }
      ap.units!.push({ label, type: t.name, part: "lower", rooms: lower, upperRooms: upper, area: indoorArea });
      let up = above;
      if (!up) {
        up = { level: ap.level + 1, name: `${ap.level + 1}. Kat (dubleks üst)`, rooms: [], units: [] };
        byLevel.set(up.level, up);
        out.push(up);
      }
      up.units!.push({ label, type: t.name, part: "upper", rooms: upper, area: indoorArea });
    }
  }
  out.sort((a, c) => a.level - c.level);
  for (const f of out) f.rooms = [...f.rooms, ...(f.units ?? []).flatMap((u) => u.rooms)];
  return out.filter((f) => f.rooms.length > 0);
}

/** i. bloğun çizimler için program görünümü. Tek binalı projede programı aynen döndürür. */
export function blockView(p: Program, i = p.blockIndex ?? 0): Program {
  if (!isMultiBlock(p)) return p;
  const n = p.blocks!.length;
  const idx = Math.min(n - 1, Math.max(0, i));
  const b = resolveBlock(p, idx);
  const floors = expandBlock(p, b);
  return {
    ...p,
    projectName: n > 1 ? `${p.projectName} · ${p.blocks![idx].name}` : p.projectName,
    footprint: { width: b.footprint.width, depth: b.footprint.depth },
    floors,
    adjacencies: [],
    blockIndex: idx,
  };
}

/** Daire sayımı: tip → adet, ortalama alan (tüm bloklar) */
export function unitCounts(p: Program) {
  const rows = new Map<string, { type: string; count: number; area: number; outdoor: number; blocks: Set<string> }>();
  (p.blocks ?? []).forEach((blk, i) => {
    const b = resolveBlock(p, i);
    for (const f of b.floors)
      for (const tname of f.units ?? []) {
        const t = findUnitType(p, tname);
        if (!t) continue;
        const row = rows.get(t.name) ?? { type: t.name, count: 0, area: 0, outdoor: 0, blocks: new Set<string>() };
        row.count++;
        row.area = t.rooms.filter((r) => !isOutdoor(r)).reduce((s, r) => s + r.area, 0);
        row.outdoor = t.rooms.filter(isOutdoor).reduce((s, r) => s + r.area, 0);
        row.blocks.add(blk.name);
        rows.set(t.name, row);
      }
  });
  return [...rows.values()];
}

/** "3+1", "4+1 Dubleks" gibi bir addan varsayılan daire tipi üretir (Claude tipi tanımlamayı unutursa). */
export function synthUnitType(name: string): UnitType | null {
  const m = /(\d)\s*\+\s*(\d)/.exec(name);
  if (!m) return null;
  const k = Math.max(1, Math.min(6, +m[1]));
  const duplex = /dubleks|duplex/i.test(name);
  const R = (n: string, type: Room["type"], zone: Room["zone"], area: number, upper = false) => ({ name: n, type, zone, area, note: "", upper });
  const rooms = [
    R("Antre", "antre", "sirkulasyon", 4 + k), R("Salon", "salon", "gunduz", 20 + 3 * k), R("Mutfak", "mutfak", "gunduz", 7 + k),
    R("Hol", "hol", "sirkulasyon", 3 + 2 * k),
    R("Ebeveyn Yatak Odası", "ebeveyn", "gece", 13, duplex),
    ...(k >= 3 ? [R("Ebeveyn Banyosu", "banyo", "gece", 4, duplex)] : []),
    ...Array.from({ length: k - 1 }, (_, i) => R(k > 2 ? `Yatak Odası ${i + 1}` : "Yatak Odası", "yatak", "gece", 10.5, duplex)),
    R("Banyo", "banyo", "gece", 5, duplex),
    ...(k >= 2 ? [R("WC", "wc", "servis", 2)] : []),
    ...(duplex ? [R("Üst Hol", "hol", "sirkulasyon", 6, true)] : []),
    R("Balkon", "balkon", "dis", 5 + k),
  ];
  return { name, duplex, rooms };
}

/** Claude'un çok bloklu yanıtındaki tutarsızlıkları onarır; mimara gösterilecek uyarıları döndürür. */
export function repairProgram(p: Program): string[] {
  const w: string[] = [];
  const blocks = p.blocks ?? [];
  if (!blocks.length) return w;
  p.unitTypes ??= [];
  const missing = new Set<string>();
  blocks.forEach((b) => b.floors.forEach((f) => f.units.forEach((u) => { if (!findUnitType(p, u)) missing.add(u); })));
  for (const name of missing) {
    const t = synthUnitType(name);
    if (t) {
      p.unitTypes.push(t);
      w.push(`"${name}" daire tipinin odaları yanıtta yoktu; standart ${t.duplex ? "dubleks " : ""}oda listesiyle eklendi. Program sekmesinden düzenleyebilirsiniz.`);
    } else w.push(`"${name}" daire tipi tanımlı değil; bu daireler çizilmedi.`);
  }
  blocks.forEach((b, i) => {
    if (!b.floors.length && !(b.sameAs && blocks.some((x) => x !== b && norm(x.name) === norm(b.sameAs)))) {
      // aynı olduğu blok bulunamazsa ilk tanımlı bloğu kullan
      const src = blocks.find((x) => x.floors.length);
      if (src) { b.sameAs = src.name; w.push(`${b.name} için kat düzeni yoktu; ${src.name} ile aynı kabul edildi.`); }
      else w.push(`${b.name} için kat düzeni yok.`);
    }
    const fit = fitBlockFootprint(p, b);
    if (fit) w.push(fit);
    const empty = b.floors.filter((f) => !f.units.length && !f.rooms.length);
    if (empty.length) w.push(`${b.name}: ${empty.map((f) => f.name).join(", ")} boş geldi (daire ya da mekân yok).`);
    void i;
  });
  // aynı tanımlı bloklar ve programın oturumu düzeltilen oturumu izlesin
  for (const b of blocks) if (b.sameAs && !b.floors.length) { const src = blocks.find((x) => x !== b && norm(x.name) === norm(b.sameAs)); if (src) b.footprint = { ...src.footprint }; }
  p.footprint = { ...blocks[0].footprint };
  return w;
}

const isSite = (r: Room) => /otopark|park yeri|havuz/i.test(r.name) && (r.zone === "dis" || r.type === "diger");
/**
 * Apartman bloğunun oturumu dairelere yetmiyorsa ya da daire bantları çok sığsa (< 7 m: odalar şerit olur) oturumu düzeltir.
 * Yerleşim: daireler ön ve arka bantlara, merdiven–asansör çekirdeği aradaki bantta. Uyarı metni ya da null döner.
 */
export function fitBlockFootprint(p: Program, b: Block): string | null {
  if (!b.floors.length || !b.floors.some((f) => f.units.length)) return null;
  const floors = expandBlock(p, b);
  if (!floors.length) return null;
  const coreH = floors.length > 2 ? 3.0 : 2.6;
  let need = 0, units = 0;
  for (const f of floors) {
    need = Math.max(need, f.rooms.filter((r) => !isOutdoor(r) && !isSite(r) && r.type !== "garaj").reduce((s, r) => s + r.area, 0));
    units = Math.max(units, (f.units ?? []).length + (f.rooms.some((r) => !r.unit && !isOutdoor(r) && !isSite(r) && r.type !== "hol" && r.type !== "koridor" && r.type !== "garaj") && f.units?.length ? 1 : 0));
  }
  if (need <= 0) return null;
  const bands = units >= 2 ? 2 : 1;
  const { width: W0, depth: D0 } = b.footprint;
  const bandDepth = (D0 - coreH) / bands;
  const cap = W0 * (D0 - coreH);
  const needGross = need * 1.12; // iç duvar ve daire içi kayıp payı
  if (bandDepth >= 7 && cap >= needGross * 0.97) return null;
  const avg = need / Math.max(1, units);
  // bant derinliği: daire büyüdükçe 7,5 → 9,5 m; arsa derinliği (çekmeler düşülünce) izin verdiği kadar
  const z = p.zoning;
  const maxD = (p.site?.depth ?? 0) - (z?.frontSetback ?? 5) - (z?.rearSetback ?? 3);
  let dB = Math.min(9.5, Math.max(7.5, Math.sqrt(avg) * 0.95));
  if (maxD > 0 && bands * dB + coreH > maxD) dB = Math.max(7, (maxD - coreH) / bands);
  const D = bandDepth >= 7 ? D0 : Math.round((bands * dB + coreH) * 10) / 10;
  const W = Math.round(Math.max(9, needGross / (D - coreH)) * 10) / 10;
  if (Math.abs(W - W0) < 0.3 && Math.abs(D - D0) < 0.3) return null;
  b.footprint = { width: W, depth: D };
  const why = bandDepth < 7 ? `daireler ${bandDepth.toFixed(1).replace(".", ",")} m derinliğe sıkışıyordu` : `kat alanı dairelerin toplamına (${Math.round(need)} m² net) yetmiyordu`;
  return `${b.name} oturumu ${W0} × ${D0} m iken ${why}; ${W} × ${D} m olarak düzeltildi. İmar sınırlarını Denetim sekmesinden kontrol edin.`;
}
