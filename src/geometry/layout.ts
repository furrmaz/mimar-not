// Bina programından deterministik yerleşim üretir.
// Koordinatlar metre. x: sokak cephesi boyunca (0 → W), y: derinlik (0 = ön cephe → D = arka cephe).
// Her katta üç bant vardır: ön bant (gündüz mekânları), orta bant (hol + merdiven), arka bant (gece mekânları).
// Orta bant tüm katlarda aynı yerde olduğu için merdiven katlar arasında üst üste gelir.

import { lotBelowRoad, siteSlope, type Adjacency, type DesignOptions, type Program, type Room, type RoomType, type Zone } from "../shared/schema";
import type { ApFloor, UnitSlot } from "./blocks";
import { commonStairLength, legacyStairInfo, stairCalc, type StairInfo } from "./stair";
import { applyMassing, effectiveMassing, type CarvedKind, type MassFeature, type OpenEdge, type Side } from "./massing";
import { furnitureKey, roomSig, type Furniture } from "./furniture";
import { layoutFit } from "./planfit";
import { floorProblems } from "./layoutcheck";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedRoom {
  id: string;
  name: string;
  type: RoomType | "merdiven";
  zone: Zone;
  requestedArea: number;
  rect: Rect;
  band: "front" | "hall" | "back";
  /** Apartmanda ait olduğu daire */
  unit?: string;
  /** Pencereli (holün karşısındaki) duvar; yoksa banttan çıkarılır (ön bant: n, arka bant: s) */
  facade?: "n" | "s" | "w" | "e";
  /** Döşemesi olmayan hacim (galeri boşluğu): alt kattaki mekân çift yüksekliklidir */
  void?: boolean;
}

/** passage: kanatsız geçiş (açık plan, salona geniş giriş) */
export type OpeningKind = "door" | "window" | "entrance" | "balconyDoor" | "passage";

export interface Opening {
  id: string;
  kind: OpeningKind;
  orient: "h" | "v"; // h: y sabit olan duvarda, v: x sabit olan duvarda
  line: number; // duvar çizgisinin koordinatı (h → y, v → x)
  center: number; // duvar boyunca merkez (h → x, v → y)
  width: number;
  sill: number; // döşemeden denizlik yüksekliği
  head: number; // döşemeden lento yüksekliği
  exterior: boolean;
  /** Kapı kanadının açıldığı taraf: duvar çizgisine dik eksende +1 ya da -1 */
  swing: 1 | -1;
}

export interface WallPiece {
  orient: "h" | "v";
  line: number;
  a: number; // başlangıç (duvar boyunca)
  b: number; // bitiş
  thickness: number;
  exterior: boolean;
}

export interface FloorLayout {
  level: number;
  name: string;
  z: number; // döşeme üst kotu (m), zemin kat = 0
  rooms: PlacedRoom[];
  openings: Opening[];
  walls: WallPiece[]; // açıklıklar düşülmüş duvar parçaları
  wallLines: WallPiece[]; // açıklıksız tam duvar çizgileri
  outdoor: {
    name: string; area: number; rect: Rect; type: string;
    /** Kütle oyumuyla bina oturumunun içinde oluşan dış mekân: sundurma (üstü kapalı), teras (alt katın çatısı), avlu (açık) */
    carved?: CarvedKind;
    /** Korkuluk gereken kenarlar (oyulmuş teraslarda) */
    rails?: Side[];
  }[];
  /** Kütle oyumuyla boş kalan (altında da hacim olmayan) alanlar */
  voids?: Rect[];
  /** Açık plan kenarları (duvarsız komşu mekânlar) */
  openEdges?: OpenEdge[];
  /** İç korkuluklar (galeri boşluğu kenarı) */
  rails?: { orient: "h" | "v"; line: number; a: number; b: number }[];
  /** Sürüklenebilir sütun sınırları (iç sınırların x değerleri) */
  cols: { band: "front" | "back"; key: string; xs: number[] }[];
  /** Dubleks dairelerin iç merdivenleri */
  stairs?: Rect[];
  /** Apartman katında daireler */
  units?: { label: string; type: string; part: UnitSlot["part"]; rect: Rect; area: number }[];
  /** Mimarın elle düzenlediği mobilya (yoksa otomatik yerleşim) */
  furniture?: Furniture[];
}

export interface BuildingLayout {
  W: number;
  D: number;
  H: number; // kat yüksekliği
  slab: number;
  extWall: number;
  intWall: number;
  roof: Program["roof"];
  stair: Rect | null;
  hallBand: { y: number; h: number };
  floors: FloorLayout[];
  cutX: number; // A-A kesit hattı (x = sabit)
  totalHeight: number; // en üst döşeme üstü + çatı hariç
  roofHeight: number;
  variant: number;
  /** Açık otopark: binaya bağlanmaz, vaziyet planında ön bahçede gösterilir */
  parking: { name: string; area: number; cars: number }[];
  /** Apartman bloğunda asansör kuyusu */
  elevator?: Rect | null;
  apartment?: boolean;
  /** Arsa eğimi (oran), sokaktan arkaya artı yükselir; çizimler zemini buna göre çizer */
  siteSlope?: number;
  /** Arsa zemini yol kotunun kaç metre altında (çukur / kazılmış arsa); bodrum katı cepheye açılır, girişe köprüyle varılır */
  lotBelowRoad?: number;
  /** Merdiven hesabı ve yönü (yoksa eski hol bandı merdiveni) */
  stairInfo?: StairInfo;
  /** İkinci (korunumlu) kaçış merdiveni: yapı yüksekliği 21,50 m'yi aşan apartmanlarda çekirdeğin öbür ucunda */
  stair2?: Rect | null;
  stair2Info?: StairInfo;
  /** Plan döndürülmüş: koridor sokaktan bahçeye (y yönünde) uzanır; hallBand bu durumda x aralığıdır (y → x) */
  rotated?: boolean;
  /** Plan aramasının seçtiği iç ayarlar (mimar düzenlerken design.planKnobs olarak korunur) */
  knobs?: HouseKnobs;
  /** Uygulanan kütle artikülasyonu (yoksa sade dikdörtgen kutu) */
  massing?: { features: MassFeature[]; notes: string[] };
}

/** Açık otopark / araç park yeri (bina oturumuna ve kat planına girmez). */
export function isParking(r: Room) {
  return (r.zone === "dis" || r.type === "balkon" || r.type === "teras" || r.type === "diger") && /otopark|park yeri|araç park|carport/i.test(`${r.name} ${r.note}`)
    || (r.type === "garaj" && r.zone === "dis");
}

/** Havuz: bina dışı, vaziyet planında ve 3D'de bahçede gösterilir. */
export function isPool(r: Room) {
  return (r.zone === "dis" || r.type === "diger") && /havuz|pool/i.test(r.name);
}
const isSiteItem = (r: Room) => isParking(r) || isPool(r);

export const VARIANTS = [
  { id: 0, name: "A · Gündüz sokak tarafında", short: "A" },
  { id: 1, name: "B · Gündüz bahçe tarafında", short: "B" },
  { id: 2, name: "C · Oda sırası ters", short: "C" },
];

const EXT = 0.25;
const INT = 0.12;
const SLAB = 0.2;
const EPS = 1e-6;

const FRONT_ORDER: Partial<Record<RoomType, number>> = {
  antre: -1, garaj: -0.5, wc: 0.5, calisma: 1, ofis: 1, misafir: 1.5, magaza: 2, salon: 3, yemek: 4, kiler: 4.5, mutfak: 5,
};
const BACK_ORDER: Partial<Record<RoomType, number>> = {
  ebeveyn: 0, giyinme: 1, banyo: 2, wc: 2.5, yatak: 3, cocuk: 4, camasir: 6, depo: 7, teknik: 8,
};
const MIN_WIDTH: Partial<Record<RoomType, number>> = {
  wc: 1.3, banyo: 1.9, camasir: 1.6, depo: 1.4, kiler: 1.3, teknik: 1.5, giyinme: 1.8, antre: 2.0,
  mutfak: 2.6, salon: 3.6, garaj: 3.0, ebeveyn: 3.2, yatak: 2.8, cocuk: 2.8,
};
const WET: RoomType[] = ["banyo", "wc", "camasir"];
/** Holden değil, komşu mekândan girilebilen küçük hacimler (ikili sütunda cephe tarafına geçebilir) */
const viaNeighbour = (r: Room) => r.type === "giyinme" || (r.type === "banyo" && /ebeveyn/i.test(r.name));
/** İkili sütun: ebeveyn süitinin iki hacmi (giyinme + ebeveyn banyosu) ya da biri süit, öbürü holden girilen küçük hacim (süit cephe tarafında kalır, yatak odasına komşu olmalı) */
const STORE: RoomType[] = ["kiler", "depo", "teknik"];
const SMALL_OK: RoomType[] = ["banyo", "wc", "camasir", "depo", "kiler", "teknik", "giyinme"];
/** İkili sütun olabilecek iki küçük hacim: ikisi de ıslak / servis hacmi; biri holden, öbürü komşu mekândan girilir.
 *  Ebeveyn süiti hacimleri yalnız birbiriyle eşleşir (yatak odasına komşu kalmalı). */
const canPair = (a: Room, b: Room) =>
  (viaNeighbour(a) && viaNeighbour(b)) || (STORE.includes(a.type) && (STORE.includes(b.type) || b.type === "camasir")) || (STORE.includes(b.type) && a.type === "camasir")
  // iki ortak banyo: biri holden, öbürü komşu yatak odasından (süit) girilir
  || (a.type === "banyo" && b.type === "banyo" && !viaNeighbour(a) && !viaNeighbour(b));
/** İkili sütunda cephe tarafına geçme önceliği (büyük olan cephede, komşu mekândan girilir; küçük olan holden). */
const facadeSide = (r: Room) => (viaNeighbour(r) ? 4 : r.type === "banyo" ? 3 : STORE.includes(r.type) ? 2 : r.type === "camasir" ? 1 : 0);
/** Dar kalan küçük hacmin hol tarafına yerleşebileceği (holle teması olmadan da komşudan girilebilen) büyük mekânlar */
const HOST_OK: RoomType[] = ["mutfak", "yemek", "salon", "calisma", "ofis", "diger", "magaza"];

export function buildLayout(program: Program, design: DesignOptions = program.design ?? {}): BuildingLayout {
  const L = buildLayoutInner(program, design);
  const s = siteSlope({ site: program.site, design });
  if (s) L.siteSlope = s;
  const drop = lotBelowRoad({ site: program.site, design });
  if (drop > 0) {
    L.lotBelowRoad = drop;
    addGardenDoor(L);
  }
  // iç mekân düzenlemesi: oda düzeni aynı kaldıkça mimarın mobilya listesi kullanılır
  const fur = design.furniture;
  if (fur) for (const f of L.floors) {
    const e = fur[furnitureKey(program.blockIndex, f.level)];
    if (e && e.sig === roomSig(f)) f.furniture = e.items as Furniture[];
  }
  return L;
}

/** Yol kotunun altındaki arsada önemli kotlar (zemin kat döşemesi = 0).
 *  road: yol / kaldırım kotu, lot: arsanın genel zemini, grade: binanın çevresindeki bitmiş zemin
 *  (arsa en alt kattan da aşağıdaysa bina en alt kat kotunda bir dolgu terasına oturur). */
/** Yol kotunun altındaki arsada en alt kat bahçe kotundaysa (bodrum bahçeye açılır) arka cepheye bahçe kapısı.
 *  Yoksa bahçeye ve havuza evin içinden çıkılamıyordu (bodrumda yalnız pencere vardı). */
function addGardenDoor(L: BuildingLayout) {
  const lv = siteLevels(L);
  const f = L.floors[0];
  if (!lv.sunken || !f || f.level >= 0 || f.z - lv.grade > 0.65) return;
  if (f.openings.some((o) => o.exterior && (o.kind === "balconyDoor" || o.kind === "entrance") && o.orient === "h" && near(o.line, L.D))) return;
  const WETS = ["banyo", "wc", "camasir", "teknik", "depo", "kiler", "merdiven", "hol", "koridor"];
  const hosts = f.rooms
    .filter((r) => near(r.rect.y + r.rect.h, L.D) && !WETS.includes(r.type) && r.rect.w >= 1.6)
    // sinema odası karanlık kalsın: bahçe kapısı önce oyun / spor / oturma gibi mekânlara
    .sort((a, b) => (/sinema/i.test(a.name) ? 1 : 0) - (/sinema/i.test(b.name) ? 1 : 0) || b.rect.w * b.rect.h - a.rect.w * a.rect.h);
  const h = hosts[0] ?? f.rooms.filter((r) => near(r.rect.y + r.rect.h, L.D) && r.type === "hol" && r.rect.w >= 1.6)[0];
  if (!h) return;
  const w = round2(Math.min(2.0, h.rect.w - 0.6));
  for (let i = f.openings.length - 1; i >= 0; i--) {
    const o = f.openings[i];
    if (o.kind === "window" && o.orient === "h" && near(o.line, L.D) && o.center > h.rect.x && o.center < h.rect.x + h.rect.w) f.openings.splice(i, 1);
  }
  f.openings.push({ id: `L${f.level}-bahce`, kind: "balconyDoor", orient: "h", line: L.D, center: round2(h.rect.x + h.rect.w / 2), width: w, sill: 0, head: 2.2, exterior: true, swing: -1 });
  f.walls = subtractOpenings(f.wallLines, f.openings);
}

export function siteLevels(L: Pick<BuildingLayout, "floors" | "lotBelowRoad">) {
  const road = -0.3;
  const drop = L.lotBelowRoad ?? 0;
  if (!(drop > 0)) return { road, lot: road, grade: road, sunken: false };
  const lowest = Math.min(0, ...L.floors.map((f) => f.z));
  const lot = road - drop;
  const grade = Math.min(road, Math.max(lot, lowest - 0.3));
  return { road, lot, grade, sunken: true };
}

function buildLayoutInner(program: Program, design: DesignOptions): BuildingLayout {
  if (program.floors.some((f) => (f as ApFloor).units?.length)) {
    // ikinci kaçış merdiveni çekirdeğin ucunda bir dairenin kapısını kapatıyorsa asansörün yanına alınır
    let L = apartmentLayout(program, design, "end");
    if (L.stair2 && (L as { doorBlocked?: boolean }).doorBlocked) L = apartmentLayout(program, design, "inner");
    delete (L as { doorBlocked?: boolean }).doorBlocked;
    return L;
  }
  if (!(design as UnitDesign).unitMode) {
    const L = bestHouseLayout(program, design);
    if (L) return L;
  }
  const L = legacyLayout(program, design);
  if (L.stair) L.stairInfo = legacyStairInfo(L.stair, L.H);
  return L;
}

/** Konut yerleşimi: iç ayarları (ön bant derinliği, boydan boya salon, oda bantları) deneyip şerit / dar oda,
 *  alan sapması ve mutfak–yemek kopukluğu cezası en düşük planı seçer. Kütle artikülasyonu her adayda uygulanır;
 *  erişim / çakışma denetiminde tabandan kötü olan aday seçilmez. Mimar sütun sınırlarını ya da ön bant
 *  derinliğini elle ayarladıysa arama yapılmaz (onun planı korunur). */
function bestHouseLayout(program: Program, design: DesignOptions): BuildingLayout | null {
  const spec = effectiveMassing(program, design);
  const gl = groundLevelOf(program);
  const build = (k: HouseKnobs) => {
    const L = k.rotate ? rotatedHouse(program, design, k) : houseLayout(program, design, k);
    if (L && spec.features.length) {
      const r = applyMassing(L, program, spec, { ext: EXT, int: INT, groundLevel: gl, cutWalls: cutWallLines, subtract: subtractOpenings });
      if (!L.massing && r.notes.length) L.massing = { features: [], notes: r.notes };
    }
    return L;
  };
  const problems = (L: BuildingLayout) => L.floors.reduce((s, f) => s + floorProblems(L, f, gl).length, 0);
  const edited = design.frontDepth != null || Object.keys(design.cols ?? {}).length > 0;
  let base = build({});
  let baseKnobs: HouseKnobs = {};
  if (!base && !edited) {
    // çift bant sığmıyor (sığ ya da dar oturumda merdiven + iki oda sırası): tek bant / döndürülmüş plan
    const fp = program.footprint;
    for (const k of [{ single: true }, { single: true, noEnd: true }, ...(fp.width < 9.6 || fp.depth > 12 ? [{ rotate: true }, { rotate: true, noEnd: true }, { rotate: true, single: true }] : [])] as HouseKnobs[]) {
      const L = build(k);
      if (L && (!base || layoutFit(L) < layoutFit(base))) { base = L; baseKnobs = k; }
    }
  }
  if (edited && design.planKnobs) {
    // mimar düzenlediyse aramanın seçtiği plan korunur (sütun sınırları o plana göredir)
    const L = build(design.planKnobs);
    if (L) { L.knobs = design.planKnobs; return L; }
  }
  if (!base || edited) return base;
  let best = base, bestKnobs: HouseKnobs = baseKnobs, bestCost = layoutFit(base);
  if (bestCost < 0.5) {
    if (Object.keys(baseKnobs).length) base.knobs = baseKnobs;
    return base;
  }
  const baseProblems = problems(base);
  const tryK = (k: HouseKnobs) => {
    const L = build(k);
    if (!L) return false;
    const c = layoutFit(L);
    // küçük farklar için tabandaki (alışılmış) plan korunur
    if (c < bestCost - 0.5 && problems(L) <= baseProblems) { best = L; bestKnobs = k; bestCost = c; return true; }
    return false;
  };
  if (!baseKnobs.single && !baseKnobs.rotate) for (const noEnd of [false, true]) for (const shareBias of [0, -0.12, -0.06, 0.06, 0.12]) if (noEnd || shareBias) tryK({ noEnd, shareBias });
  // sığ oturum: tek oda bandı + arka cephe boyunca hol
  if (base.D < 9.6) for (const noEnd of [false, true]) tryK({ single: true, noEnd });
  // dar ya da derin oturum: koridor sokaktan bahçeye (plan döndürülür)
  if (base.W < 8.5 || base.D > 12.5 || base.D / base.W > 1.25) {
    for (const noEnd of [false, true]) for (const shareBias of [0, -0.08, 0.08]) tryK({ rotate: true, noEnd, shareBias });
    if (base.W < 9.6) for (const noEnd of [false, true]) tryK({ rotate: true, single: true, noEnd });
  }
  // oda taşımaları: her turda en çok iyileştiren tek taşıma
  for (let round = 0; round < 3 && bestCost >= 0.5; round++) {
    const k0 = bestKnobs, from = best;
    let improved = false;
    from.floors.forEach((f, i) => {
      for (const r of f.rooms) {
        if (r.band === "hall" || r.type === "merdiven" || r.type === "koridor" || r.name.startsWith("__") || r.type === "antre" || r.type === "garaj") continue;
        if (!program.floors[i]?.rooms.some((q) => q.name === r.name)) continue;
        const moves = { ...(k0.moves ?? {}) };
        moves[i] = [...(moves[i] ?? []), r.name];
        if (tryK({ ...k0, moves })) improved = true;
      }
    });
    if (!improved) break;
  }
  // bant dizilişini ters çevirme (ıslak hacimler üst üste, salon–mutfak komşuluğu)
  for (let round = 0; round < 2 && bestCost >= 0.5; round++) {
    const k0 = bestKnobs;
    let improved = false;
    program.floors.forEach((_, i) => {
      for (const b of ["front", "back"] as const) {
        const cur = k0.flipBands?.[i] ?? [];
        const next = cur.includes(b) ? cur.filter((x) => x !== b) : [...cur, b];
        if (tryK({ ...k0, flipBands: { ...(k0.flipBands ?? {}), [i]: next } })) improved = true;
      }
    });
    if (!improved) break;
  }
  if (Object.keys(bestKnobs).length) best.knobs = bestKnobs;
  return best;
}

function legacyLayout(program: Program, design: DesignOptions): BuildingLayout {
  const variant = design.variant ?? 0;
  const W = round2(program.footprint.width);
  const D = round2(program.footprint.depth);
  const H = program.floorHeight;
  const multi = program.floors.length > 1;

  const unitMode = !!(design as UnitDesign).unitMode;
  const hallDepth = multi ? 2.4 : unitMode ? 1.2 : Math.min(1.5, D * 0.18);
  const adj = program.adjacencies ?? [];
  const parking = program.floors.flatMap((f) => f.rooms.filter(isParking)).map((r) => {
    const m = /(\d+)\s*(araç|araba|otomobil)/i.exec(`${r.name} ${r.note}`);
    return { name: r.name, area: r.area, cars: Math.max(1, Math.min(6, m ? +m[1] : Math.round(r.area / 12.5))) };
  });
  const assignments = program.floors.map((f, i) =>
    unitMode
      ? assignUnitBands(f.rooms.filter((r) => !isSiteItem(r)), { reverse: variant === 2, entry: i === 0 })
      : assignBands(f.rooms.filter((r) => !isSiteItem(r)), { flip: variant === 1, reverse: variant === 2, adj: adj.filter((a) => hasRoom(f.rooms, a.a) && hasRoom(f.rooms, a.b)) }),
  );
  if (!unitMode) assignments.forEach(orderSuite);
  // Ön bant derinliği tüm katlarda ortak (merdiven hizası için); katların alan paylarının ortalamasından
  const shares = assignments
    .map((a) => ({ f: sumArea(a.front), b: sumArea(a.back) }))
    .filter((s) => s.f + s.b > 0)
    .map((s) => s.f / (s.f + s.b));
  const share = shares.length ? shares.reduce((s, v) => s + v, 0) / shares.length : 0.5;
  let frontDepth = round2((D - hallDepth) * (unitMode ? Math.min(0.75, Math.max(0.5, share)) : Math.min(0.62, Math.max(0.38, share))));
  if (unitMode) {
    // cephe sırası sığmıyorsa mutfak/yemek/çalışma iç sıraya geçer
    for (const a of assignments) {
      const need = () => a.front.reduce((t, r) => t + (MIN_WIDTH[r.type] ?? 2.6), 0);
      for (const t of ["calisma", "yemek", "mutfak", "misafir"] as RoomType[]) {
        if (need() <= W * 0.98) break;
        const i = a.front.findIndex((r) => r.type === t);
        if (i >= 0 && a.front.length > 1) a.back.unshift(...a.front.splice(i, 1));
      }
    }
    // daire: iç sıra (antre, ıslak hacim) yalnız gerektiği kadar derin, kalanı cepheye bakan odalara
    const inner = Math.max(...assignments.map((a) => sumArea(a.back)), 0);
    const innerDepth = Math.min((D - hallDepth) * 0.45, Math.max(2.1, (inner * 1.15) / W));
    frontDepth = round2(D - hallDepth - innerDepth);
    // iç sıra (antre + ıslak hacimler) gerçek alanından fazla genişliğe yayılmasın: artan kısım antreye bitişik vestiyer/depo
    for (const a of assignments) {
      // cephe sırası sıkışıkken iç sırada yer varsa mutfak iç sıraya (antreye komşu) geçer
      const frontNeed = (sumArea(a.front) * 1.1) / Math.max(1, frontDepth);
      const mi = a.front.findIndex((r) => r.type === "mutfak");
      if (mi >= 0 && a.front.length > 2 && frontNeed > W * 1.05) {
        const mw = (a.front[mi].area * 1.1) / innerDepth;
        if (W - (sumArea(a.back) * 1.1) / innerDepth >= mw) {
          const [m] = a.front.splice(mi, 1);
          a.back.unshift(m);
        }
      }
      const innerW = (sumArea(a.back) * 1.1) / innerDepth;
      const spare = W - innerW;
      if (a.back.length && spare >= 1.4) {
        const ai = a.back.findIndex((r) => r.type === "antre");
        const filler: Room = { name: spare >= 2.6 ? "Depo" : "Vestiyer", type: "depo", zone: "servis", area: round2((spare * innerDepth) / 1.1), note: "" };
        a.back.splice(ai >= 0 ? ai : a.back.length, 0, filler);
      }
    }
  }
  if (design.frontDepth != null) frontDepth = round2(Math.min(D - hallDepth - 2, Math.max(2, design.frontDepth)));
  const hallBand = { y: frontDepth, h: hallDepth };
  const stairW = multi ? Math.min(3.2, W * 0.32) : 0;
  const stair: Rect | null = multi ? { x: 0, y: hallBand.y, w: stairW, h: hallDepth } : null;

  const floors: FloorLayout[] = program.floors.map((f, i) =>
    layoutFloor(f.level, f.name, assignments[i], { W, D, hallBand, stair, isGround: f.level === groundLevelOf(program), H, cols: design.cols ?? {}, windowStyle: program.facade?.windowStyle }),
  );

  // Kesit hattı: ön ve arka cephedeki pencerelerden en çoğunu kesen x (merdiven dışında)
  const candidates = floors.flatMap((f) => f.openings.filter((o) => o.orient === "h" && o.exterior).map((o) => o.center));
  let cutX = round2(stairW + (W - stairW) * 0.5);
  let best = -1;
  for (const c of candidates) {
    if (c < stairW + 0.3) continue;
    const hits = floors.reduce(
      (s, f) => s + f.openings.filter((o) => o.orient === "h" && Math.abs(o.center - c) < o.width / 2 - 0.05).length,
      0,
    );
    const score = hits - Math.abs(c - W / 2) / W; // eşitlikte ortaya yakın olan
    if (score > best) { best = score; cutX = round2(c); }
  }
  const topFloor = program.floors[program.floors.length - 1]?.level ?? 0;
  const totalHeight = (topFloor + 1) * H;
  const roofHeight = program.roof === "duz" ? 0.9 : round2(Math.min(W, D) * 0.5 * 0.4 + 0.3);

  return {
    W, D, H, slab: SLAB, extWall: EXT, intWall: INT, roof: program.roof, stair, hallBand,
    floors, cutX, totalHeight, roofHeight, variant, parking,
  };
}

interface Ctx {
  W: number;
  D: number;
  H: number;
  hallBand: { y: number; h: number };
  stair: Rect | null;
  isGround: boolean;
  cols: Record<string, number[]>;
  /** Cephe dili: pencere biçimi */
  windowStyle?: "kare" | "dikey" | "serit" | "boy";
}

interface Assignment {
  front: Room[];
  back: Room[];
  hallRooms: Room[];
  outdoorRooms: Room[];
}

const sumArea = (a: Room[]) => a.reduce((s, r) => s + r.area, 0);

/** Odaları ön/arka banda dağıtır. */
/** Ortak merdivenler (ana merdiven + varsa ikinci kaçış merdiveni) ve hesapları */
export function commonStairs(L: Pick<BuildingLayout, "stair" | "stairInfo" | "stair2" | "stair2Info" | "H">): { rect: Rect; info: StairInfo }[] {
  const out: { rect: Rect; info: StairInfo }[] = [];
  if (L.stair) out.push({ rect: L.stair, info: L.stairInfo ?? legacyStairInfo(L.stair, L.H) });
  if (L.stair2) out.push({ rect: L.stair2, info: L.stair2Info ?? { ...legacyStairInfo(L.stair2, L.H), sign: 1 } });
  return out;
}

export function hasRoom(rooms: { name: string }[], name: string) {
  return rooms.some((r) => sameName(r.name, name));
}
export function sameName(a: string, b: string) {
  return a.trim().toLocaleLowerCase("tr") === b.trim().toLocaleLowerCase("tr");
}

export function assignBands(rooms: Room[], opts: { flip?: boolean; reverse?: boolean; adj?: Adjacency[]; modern?: boolean } = {}): Assignment {
  const adj = opts.adj ?? [];
  const near2 = adj.filter((a) => a.relation === "bitisik");
  const partners = (r: Room) => near2.flatMap((a) => (sameName(a.a, r.name) ? [a.b] : sameName(a.b, r.name) ? [a.a] : []));
  const indoor = rooms.filter((r) => r.zone !== "dis" && r.type !== "balkon" && r.type !== "teras");
  const outdoorRooms = rooms.filter((r) => !indoor.includes(r));
  const hallRooms = indoor.filter((r) => r.type === "hol" || r.type === "koridor");
  const banded = indoor.filter((r) => !hallRooms.includes(r));

  let front: Room[] = [];
  let back: Room[] = [];
  const flexible: Room[] = [];
  for (const r of banded) {
    const street = r.type === "antre" || r.type === "garaj" || r.type === "magaza";
    if (street) front.push(r);
    else if (r.zone === "gunduz") (opts.flip ? back : front).push(r);
    else if (r.zone === "gece") (opts.flip ? front : back).push(r);
    else flexible.push(r);
  }
  flexible.sort((a, b) => b.area - a.area);
  for (const r of flexible) {
    const ps = partners(r);
    if (ps.some((n) => hasRoom(front, n))) front.push(r);
    else if (ps.some((n) => hasRoom(back, n))) back.push(r);
    else (sumArea(front) <= sumArea(back) ? front : back).push(r);
  }

  // Bantlar çok dengesizse (biri toplamın %30'undan azsa) alana göre yeniden dengele
  const tot = sumArea(front) + sumArea(back);
  if (banded.length >= 2 && Math.min(sumArea(front), sumArea(back)) < tot * 0.3) {
    // Ebeveyn odası, giyinmesi ve banyosu birlikte kalsın
    const all = [...front, ...back];
    // Birlikte kalması gereken gruplar: ebeveyn süiti + "bitişik" istenen odalar
    const isSuite = (r: Room) => /ebeveyn/i.test(r.name) || r.type === "ebeveyn" || r.type === "giyinme";
    const group = new Map<Room, Room[]>();
    const join = (a: Room, b: Room) => {
      const ga = group.get(a) ?? [a], gb = group.get(b) ?? [b];
      if (ga === gb) return;
      const g = [...ga, ...gb.filter((x) => !ga.includes(x))];
      for (const x of g) group.set(x, g);
    };
    const suite = all.filter(isSuite);
    for (let i = 1; i < suite.length; i++) join(suite[0], suite[i]);
    for (const r of all) for (const n of partners(r)) { const o = all.find((x) => sameName(x.name, n)); if (o) join(r, o); }
    const half = sumArea(all) * 0.62;
    const units: Room[][] = [];
    const seen = new Set<Room>();
    for (const r of all) {
      if (seen.has(r)) continue;
      const g = group.get(r) ?? [r];
      g.forEach((x) => seen.add(x));
      if (sumArea(g) > half) units.push(...g.map((x) => [x])); // çok büyük grup bantları bozmasın
      else units.push(g);
    }
    units.sort((a, b) => sumArea(b) - sumArea(a));
    front = [];
    back = [];
    const dayBand = opts.flip ? back : front;
    const nightBand = opts.flip ? front : back;
    const cap = tot * 0.6;
    for (const u of units) {
      const ps = u.flatMap(partners);
      const pref = ps.some((n) => hasRoom(front, n)) ? front : ps.some((n) => hasRoom(back, n)) ? back : null;
      const natural = u.some((r) => r.zone === "gunduz") ? dayBand : u.some((r) => r.zone === "gece") ? nightBand : null;
      const smaller = sumArea(front) <= sumArea(back) ? front : back;
      let target = smaller;
      if (pref && sumArea(pref) + sumArea(u) <= cap) target = pref;
      else if (natural && sumArea(front) === sumArea(back)) target = natural;
      target.push(...u);
    }
    // antre/garaj sokak tarafında olsun
    for (const t of ["antre", "garaj"] as RoomType[]) {
      const i = back.findIndex((r) => r.type === t);
      if (i >= 0) front.push(...back.splice(i, 1));
    }
  }
  const fo = (r: Room) => FRONT_ORDER[r.type] ?? (opts.flip ? BACK_ORDER[r.type] : undefined) ?? 9;
  const bo = (r: Room) => BACK_ORDER[r.type] ?? (opts.flip ? FRONT_ORDER[r.type] : undefined) ?? 9;
  front.sort((a, b) => fo(a) - fo(b));
  back.sort((a, b) => bo(a) - bo(b));
  if (opts.reverse) { front.reverse(); back.reverse(); }
  // Komşuluk istekleri: "bitişik" çiftleri yan yana getir, "uzak" çiftleri ayır
  for (const band of [front, back]) {
    for (const a of adj) {
      const i = band.findIndex((r) => sameName(r.name, a.a));
      const j = band.findIndex((r) => sameName(r.name, a.b));
      if (i < 0 || j < 0) continue;
      if (a.relation === "bitisik" && Math.abs(i - j) > 1) {
        const [b] = band.splice(j, 1);
        const ni = band.findIndex((r) => sameName(r.name, a.a));
        band.splice(ni + 1, 0, b);
      } else if (a.relation === "uzak" && Math.abs(i - j) <= 1 && band.length > 2) {
        const [b] = band.splice(j, 1);
        const ni = band.findIndex((r) => sameName(r.name, a.a));
        if (ni < band.length / 2) band.push(b); else band.unshift(b);
      }
    }
  }
  if (opts.modern) {
    // giriş (antre/garaj) merdivenin karşısında, bandın başında kalsın
    for (const t of ["antre", "garaj"] as RoomType[]) {
      const i = front.findIndex((r) => r.type === t);
      if (i > 0) front.unshift(...front.splice(i, 1));
    }
    return { front, back, hallRooms, outdoorRooms };
  }
  // Merdivenin önü/arkası holle temas etmez; ilk sütuna küçük oda ya da antre gelmesin
  for (const band of [front, back]) {
    if (band.length > 1 && (SMALL_OK.includes(band[0].type) || band[0].type === "antre")) {
      let bi = 0;
      band.forEach((r, i) => { if (r.area > band[bi].area) bi = i; });
      band.unshift(...band.splice(bi, 1));
    }
  }
  return { front, back, hallRooms, outdoorRooms };
}

function layoutFloor(level: number, name: string, asg: Assignment, ctx: Ctx): FloorLayout {
  const { W, D, hallBand, stair } = ctx;
  const { front, back, hallRooms, outdoorRooms } = asg;
  const sum = sumArea;

  const placed: PlacedRoom[] = [];
  const cols: FloorLayout["cols"] = [];
  const colSpec = (band: "front" | "back") => {
    const key = `${level}-${band}`;
    const entry = { band, key, xs: [] as number[] };
    cols.push(entry);
    return { override: ctx.cols[key], report: (xs: number[]) => (entry.xs = xs) };
  };
  let uid = 0;
  const id = (p: string) => `L${level}-${p}${uid++}`;

  const frontRect: Rect = { x: 0, y: 0, w: W, h: hallBand.y };
  const backRect: Rect = { x: 0, y: hallBand.y + hallBand.h, w: W, h: D - hallBand.y - hallBand.h };

  // Tek bant doluysa diğer bantı da kullan (ör. tek odalı garaj katı)
  if (front.length && !back.length) {
    placeBand(front, { x: 0, y: 0, w: W, h: hallBand.y }, "front", placed, id, hallBand.y, colSpec("front"));
    placed.push(fillerRoom("Depo / Boş Alan", backRect, "back", id));
  } else if (!front.length && back.length) {
    placeBand(back, backRect, "back", placed, id, backRect.y, colSpec("back"));
    placed.push(fillerRoom("Boş Alan", frontRect, "front", id));
  } else if (front.length && back.length) {
    placeBand(front, frontRect, "front", placed, id, hallBand.y, colSpec("front"));
    placeBand(back, backRect, "back", placed, id, backRect.y, colSpec("back"));
  }

  // Hol + merdiven
  const hallName = hallRooms[0]?.name ?? (ctx.isGround ? "Hol" : "Kat Holü");
  const hallReq = sum(hallRooms);
  const hallX = stair ? stair.w : 0;
  const hall: PlacedRoom = {
    id: id("hol"), name: hallName, type: "hol", zone: "sirkulasyon", requestedArea: hallReq,
    rect: { x: hallX, y: hallBand.y, w: W - hallX, h: hallBand.h }, band: "hall",
  };
  placed.push(hall);
  if (stair) {
    placed.push({
      id: id("mrd"), name: "Merdiven", type: "merdiven", zone: "sirkulasyon", requestedArea: 0,
      rect: { ...stair }, band: "hall",
    });
  }

  // Açıklıklar
  const openings = makeOpenings(placed, ctx, id);

  const outdoor = placeOutdoors(outdoorRooms, placed, openings, W, D, id);

  // Duvarlar: hol ve merdiven tek bir bant olarak (aralarında duvar yok)
  const wallRooms: PlacedRoom[] = [
    ...placed.filter((p) => p.band !== "hall"),
    { ...hall, id: "band", rect: { x: 0, y: hallBand.y, w: W, h: hallBand.h } },
  ];
  const wallLines = buildWallLines(wallRooms, W, D);
  const walls = subtractOpenings(wallLines, openings);

  return { level, name, z: level * ctx.H, rooms: placed, openings, walls, wallLines, outdoor, cols };
}

/** Dış mekânlar (balkon/teras): arka cepheye, bir yaşam mekânının önüne çıkma olarak; balkon kapısı ekler. */
function placeOutdoors(outdoorRooms: Room[], placed: PlacedRoom[], openings: Opening[], W: number, D: number, id: (p: string) => string): FloorLayout["outdoor"] {
  const hostPref = (p: PlacedRoom) => {
    const i = ["salon", "ebeveyn", "yemek", "yatak", "cocuk", "misafir", "calisma", "mutfak"].indexOf(p.type);
    return i < 0 ? 99 : i;
  };
  const hosts = placed
    .filter((p) => p.band !== "hall" && near(p.rect.y + p.rect.h, D))
    .sort((a, b) => hostPref(a) - hostPref(b) || b.rect.w - a.rect.w);
  const host = outdoorRooms.length ? hosts[0] : undefined;
  // Arka cephe boyunca yan yana; sığmayan bir sonraki sıraya
  let rowY = D, rowX = 0, rowDepth = 0;
  const sized = outdoorRooms.map((r) => {
    const big = r.type === "teras" || r.area > 12;
    const depth = big ? Math.min(3.5, Math.max(2, r.area / W)) : 1.6;
    const w = Math.min(W, Math.max(2, r.area / depth));
    return { r, depth, w: round2(w) };
  });
  const totalW = sized.reduce((s, o) => s + o.w, 0);
  const cx = host ? host.rect.x + host.rect.w / 2 : W / 2;
  const startX = sized.length === 1 ? Math.min(W - sized[0].w, Math.max(0, cx - sized[0].w / 2)) : totalW <= W ? Math.min(W - totalW, Math.max(0, cx - totalW / 2)) : 0;
  rowX = startX;
  const outdoor = sized.map(({ r, depth, w }) => {
    if (rowX + w > W + 0.01) { rowY += rowDepth; rowX = 0; rowDepth = 0; }
    const rect = { x: round2(rowX), y: rowY, w, h: round2(depth) };
    rowX += w;
    rowDepth = Math.max(rowDepth, depth);
    return { name: r.name, area: r.area, type: r.type, rect };
  });
  // Balkona açılan kapı: balkonun önünde olduğu mekândan
  if (outdoor.length && host) {
    const o0 = outdoor[0].rect;
    const lo = Math.max(host.rect.x, o0.x), hi = Math.min(host.rect.x + host.rect.w, o0.x + o0.w);
    // kapı balkonun önünde kalsın (bir kısmı boşluğa açılmasın)
    const dwB = round2(Math.max(0.9, Math.min(host.type === "salon" ? 2.4 : 1.8, host.rect.w - 0.6, hi - lo - 0.3)));
    const cxd = hi - lo > 1.2 ? Math.min(hi - 0.15 - dwB / 2, Math.max(lo + 0.15 + dwB / 2, (lo + hi) / 2)) : host.rect.x + host.rect.w / 2;
    // aynı duvardaki pencereyi kaldır, balkon kapısı koy
    for (let i = openings.length - 1; i >= 0; i--) {
      const o = openings[i];
      if (o.orient === "h" && near(o.line, D) && o.center >= host.rect.x && o.center <= host.rect.x + host.rect.w && o.kind === "window") openings.splice(i, 1);
    }
    openings.push({
      id: id("bk"), kind: "balconyDoor", orient: "h", line: D, center: round2(cxd),
      width: dwB, sill: 0, head: 2.2, exterior: true, swing: -1,
    });
  }
  return outdoor;
}

function fillerRoom(name: string, rect: Rect, band: PlacedRoom["band"], id: (p: string) => string): PlacedRoom {
  return { id: id("bos"), name, type: "diger", zone: "servis", requestedArea: 0, rect, band };
}

/**
 * Odaları bant içinde sütunlar halinde dizer. Sütun genişliği alanla orantılıdır.
 * Çok dar kalacak küçük odalar (wc, banyo, depo...) ikişerli üst üste aynı sütuna konur.
 * hallEdgeY: bantın hole bakan kenarının y koordinatı.
 */
function placeBand(
  roomsIn: Room[],
  band: Rect,
  bandName: "front" | "back",
  out: PlacedRoom[],
  id: (p: string) => string,
  hallEdgeY: number,
  spec?: { override?: number[]; report: (xs: number[]) => void },
) {
  let rooms = roomsIn;
  const total = rooms.reduce((s, r) => s + r.area, 0);
  const scale = (band.w * band.h) / total;
  type Col = { rooms: Room[]; area: number; host?: boolean };
  const cols: Col[] = [];
  const minW = 2.2;
  // Dar kalacak küçük hacimleri ikili sütun olabilecek şekilde yan yana getir (ilkinin yerinde)
  const narrow = (r: Room) => SMALL_OK.includes(r.type) && (r.area * scale) / band.h < minW * 1.4;
  if (band.h >= 2.9) {
    rooms = rooms.slice();
    for (let i = 0; i < rooms.length - 1; i++) {
      const r = rooms[i];
      if (!narrow(r)) continue;
      if (narrow(rooms[i + 1]) && canPair(r, rooms[i + 1])) { i++; continue; }
      const j = rooms.findIndex((q, k) => k > i + 1 && narrow(q) && canPair(r, q));
      if (j > 0) { const [q] = rooms.splice(j, 1); rooms.splice(i + 1, 0, q); i++; }
    }
  }
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i];
    const w = (r.area * scale) / band.h;
    const next = rooms[i + 1];
    if (w < minW && band.h >= 2.9 && SMALL_OK.includes(r.type) && next && SMALL_OK.includes(next.type) && (next.area * scale) / band.h < minW * 1.4 && canPair(r, next)) {
      cols.push({ rooms: [r, next], area: r.area + next.area });
      i++;
    } else {
      cols.push({ rooms: [r], area: r.area });
    }
  }
  // Sütun genişlikleri: alanla orantılı, ama oda tipine göre asgari genişlik korunur
  const minFor = (c: Col) =>
    c.rooms.length > 1 ? 1.6 : (MIN_WIDTH[c.rooms[0].type] ?? 2.6);
  let widths = cols.map((c) => (c.area * scale) / band.h);
  // Asgari genişliğin altında kalan sütunlar, payı olan sütunlardan payları oranında alır
  const mins = cols.map(minFor);
  for (let iter = 0; iter < 8; iter++) {
    const deficit = widths.reduce((s, w, i) => s + Math.max(0, mins[i] - w), 0);
    if (deficit < 1e-3) break;
    const slack = widths.map((w, i) => Math.max(0, w - mins[i]));
    const slackSum = slack.reduce((s, v) => s + v, 0);
    if (slackSum < 1e-3) break;
    const take = Math.min(deficit, slackSum);
    widths = widths.map((w, i) => (w < mins[i] ? w + (mins[i] - w) * (take / deficit) : w - (slack[i] * take) / slackSum));
  }
  let wsum = widths.reduce((s, w) => s + w, 0);
  widths = widths.map((w) => (w * band.w) / wsum);
  // Asgari genişliğe ulaşamayan ya da çok derin şerit kalan tek küçük hacim: komşu büyük mekânla aynı sütuna,
  // hol tarafına alınır (büyük mekân cephede kalır, komşusundan girilir). Örn. 0.6 m'lik kiler mutfağın hol tarafına.
  if (band.h >= 4.5 && !spec?.override) {
    let guard = 0;
    for (let i = 0; i < cols.length && guard++ < 40; i++) {
      const c = cols[i];
      if (c.rooms.length !== 1 || !SMALL_OK.includes(c.rooms[0].type)) continue;
      const r = c.rooms[0];
      // süit hacmi (ebeveyn banyosu / giyinme) yalnız ebeveyn odasının hol tarafına; öbürleri ortak yaşam mekânlarına
      const canHost = (q: Room) => (viaNeighbour(r) ? q.type === "ebeveyn" : HOST_OK.includes(q.type));
      const tooNarrow = widths[i] < (MIN_WIDTH[r.type] ?? 1.4) * 0.85;
      const strip = band.h / Math.max(0.1, widths[i]) > 3.2;
      if (!tooNarrow && !strip) continue;
      const cand = [i - 1, i + 1]
        .filter((k) => k >= 0 && k < cols.length && cols[k].rooms.length === 1 && canHost(cols[k].rooms[0]))
        .sort((p, q) => (cols[q].rooms[0].type === "mutfak" && r.type === "kiler" ? 1 : 0) - (cols[p].rooms[0].type === "mutfak" && r.type === "kiler" ? 1 : 0) || widths[q] - widths[p]);
      if (!cand.length) {
        // komşusu uygun değilse en yakın uygun mekânın yanına taşı (sütun sırası değişir)
        const j = cols.findIndex((q, k) => k !== i && q.rooms.length === 1 && canHost(q.rooms[0]));
        if (j < 0) continue;
        const [mc] = cols.splice(i, 1), [mw] = widths.splice(i, 1), [mm] = mins.splice(i, 1);
        const at = j > i ? j : j + 1; // j'nin hemen ardı (i çıkarıldıktan sonra)
        cols.splice(at, 0, mc); widths.splice(at, 0, mw); mins.splice(at, 0, mm);
        i = -1; // baştan tara
        continue;
      }
      const k = cand[0];
      const host = cols[k].rooms[0];
      // büyük mekâna holden bir geçiş (≥ 1 m) kalmalı; kalmıyorsa birleştirme (büyük mekân ıslak hacimden girilmesin)
      {
        const mw = MIN_WIDTH[r.type] ?? 1.4;
        const hs0 = Math.min(band.h - 3.2, Math.max(1.5, Math.min(2.4, r.area / mw)));
        const ws0 = Math.max(mw, r.area / hs0);
        if (widths[i] + widths[k] - ws0 < 1.05) continue;
      }
      const merged: Col = { rooms: [r, host], area: r.area + host.area, host: true };
      const nw = widths[i] + widths[k];
      const lo = Math.min(i, k);
      cols.splice(lo, 2, merged);
      widths.splice(lo, 2, nw);
      mins.splice(lo, 2, Math.max(mins[i], mins[k]));
      i = lo;
    }
    wsum = widths.reduce((s, w) => s + w, 0);
    widths = widths.map((w) => (w * band.w) / wsum);
  }
  // Mimarın sürükleyerek verdiği sınırlar (sütun sayısı tutuyorsa)
  const ov = spec?.override;
  if (ov && ov.length === cols.length - 1) {
    const xs = [band.x, ...ov.map((v) => Math.min(band.x + band.w - 0.8, Math.max(band.x + 0.8, v))), band.x + band.w];
    const ok = xs.every((v, i) => i === 0 || v - xs[i - 1] >= 0.8);
    if (ok) widths = xs.slice(1).map((v, i) => v - xs[i]);
  }
  let x = band.x;
  const bounds: number[] = [];
  cols.forEach((c, ci) => {
    const w = ci === cols.length - 1 ? round2(band.x + band.w - x) : round2(widths[ci]);
    if (c.rooms.length === 1) {
      const r = c.rooms[0];
      out.push(mk(r, { x, y: band.y, w, h: band.h }));
    } else {
      // Hole bakan tarafa kendi kapısı holden açılacak oda gelsin; süit odaları (ebeveyn banyosu, giyinme) içeride kalır
      const ensuite = (r: Room) => r.type === "giyinme" || (r.type === "banyo" && /ebeveyn/i.test(r.name));
      const [r0, r1] = c.rooms;
      const [a, b] = c.host
        ? [r0, r1] // dar küçük hacim hol tarafında, büyük mekân cephede
        : facadeSide(r0) > facadeSide(r1) ? [r1, r0]
        : facadeSide(r1) > facadeSide(r0) ? [r0, r1]
        : ensuite(r0) && !ensuite(r1) ? [r1, r0] : r0.area > r1.area ? [r1, r0] : [r0, r1];
      const hallSideTop = near(hallEdgeY, band.y); // arka bant: hol kenarı üstte (y küçük)
      if (c.host) {
        // hol tarafı şeridi: küçük hacim + (yer kalırsa) büyük mekâna holden geçiş; büyük mekân cephe tarafında tam genişlik
        const minW = MIN_WIDTH[a.type] ?? 1.4;
        let hs = round2(Math.min(band.h - 3.2, Math.max(1.5, Math.min(2.4, a.area / minW))));
        let ws = round2(Math.min(w, Math.max(minW, a.area / hs)));
        if (w - ws < 1.0) ws = w;
        else hs = round2(Math.min(band.h - 3.2, Math.max(1.5, a.area / ws)));
        const sy = hallSideTop ? band.y : band.y + band.h - hs;
        const by = hallSideTop ? band.y + hs : band.y;
        out.push(mk(a, { x, y: sy, w: ws, h: hs }));
        if (ws < w) out.push({ id: id("koridor"), name: `Geçiş (${b.name})`, type: "koridor", zone: "sirkulasyon", requestedArea: 0, rect: { x: round2(x + ws), y: sy, w: round2(w - ws), h: hs }, band: bandName });
        out.push(mk(b, { x, y: by, w, h: round2(band.h - hs) }));
        x = round2(x + w);
        if (ci < cols.length - 1) bounds.push(x);
        return;
      }
      const ha = round2(Math.min(band.h - 1.2, Math.max(1.2, (band.h * a.area) / c.area)));
      // a hole bakan tarafta
      if (hallSideTop) {
        out.push(mk(a, { x, y: band.y, w, h: ha }));
        out.push(mk(b, { x, y: band.y + ha, w, h: band.h - ha }));
      } else {
        out.push(mk(a, { x, y: band.y + band.h - ha, w, h: ha }));
        out.push(mk(b, { x, y: band.y, w, h: band.h - ha }));
      }
    }
    x = round2(x + w);
    if (ci < cols.length - 1) bounds.push(x);
  });
  spec?.report(bounds);

  function mk(r: Room, rect: Rect): PlacedRoom {
    return { id: id(r.type), name: r.name, type: r.type, zone: r.zone, requestedArea: r.area, rect, band: bandName };
  }
}

/** Bu derinlikten itibaren bant ikiye ayrılır: cephe sırası (yaşama mahalleri) + hol tarafı sırası (ıslak / servis hacimleri). */
export const DEEP_BAND = 5.2;
/** Yaşama mahallerinin cepheden derinliği: pencereden uzaklık ≈ 2–2.5 × tavan yüksekliği (gün ışığı), oda en/boy ≤ 1:1.6 */
const roomDepthFor = (h: number) => {
  const inner = Math.min(3.6, Math.max(h < 6 ? 2.0 : 2.2, h - 5.4));
  return { dT: round2(h - inner), E: round2(inner) };
};

/**
 * Derin bant (≥ DEEP_BAND): odalar bandın tüm derinliğini kaplayınca 3 × 8 m'lik şerit odalar, 1.3 × 8 m'lik antreler çıkıyordu.
 * Mimarların derin planda yaptığı gibi bandı ikiye ayırır:
 *  - cephe sırası: yatak odaları, salon, mutfak... (≈ 4.6–5.6 m derin, pencereli)
 *  - hol tarafı sırası (≈ 2.2–3.6 m): banyo, WC, giyinme, kiler, depo — her biri ait olduğu odanın önünde;
 *    kalan genişlik o odanın giriş holüdür ("Geçiş (Oda)", odaya açık; kapı holden). Yan yana iki sütunun ıslak hacimleri
 *    birbirine bakar (tesisat duvarı ortak).
 * Yeterince geniş tek mekân (garaj ya da en/boy ≤ 1:1.8) bandın tamamını kullanır.
 * Sığmazsa false döner (eski yerleşim kullanılır).
 */
function placeBandDeep(
  rooms: Room[],
  band: Rect,
  bandName: "front" | "back",
  out: PlacedRoom[],
  id: (p: string) => string,
  hallEdgeY: number,
  spec?: { override?: number[]; report: (xs: number[]) => void },
): boolean {
  if (band.h < DEEP_BAND) return false;
  const { dT, E } = roomDepthFor(band.h);
  // yemek alanı salonun hol tarafına (açık plan, derinlemesine salon–yemek): yemek şerit sütun olmasın
  const salonIn = rooms.find((r) => r.type === "salon");
  const small = (r: Room) => SMALL_OK.includes(r.type) || (r.type === "yemek" && !!salonIn);
  const facade = rooms.filter((r) => !small(r));
  if (!facade.length || facade.length === rooms.length && facade.every((r) => band.h / Math.max(1, (r.area / band.h)) <= 1.8)) return false;
  // küçük hacimlerin ev sahibi: süit → ebeveyn, kiler → mutfak, misafir WC → antre; öbürleri bant sırasında yakın
  // ve henüz önünde küçük hacim olmayan büyük mekân (iki banyo aynı odanın önüne yığılmasın)
  const hostOf = new Map<Room, Room>();
  const load = new Map<Room, number>();
  const fixed = (r: Room) =>
    viaNeighbour(r) ? facade.find((q) => q.type === "ebeveyn")
    : r.type === "kiler" ? facade.find((q) => q.type === "mutfak")
    : r.type === "wc" ? facade.find((q) => q.type === "antre")
    : r.type === "yemek" ? salonIn
    : undefined;
  const order = rooms.filter(small).sort((a, b) => (fixed(a) ? 0 : 1) - (fixed(b) ? 0 : 1));
  for (const r of order) {
    let h = fixed(r);
    if (!h) {
      const i = rooms.indexOf(r);
      const cands = facade
        // ıslak hacim salonun / mutfağın önüne değil, yatak odası ya da antre önüne
        .filter((q) => !["salon", "yemek"].includes(q.type))
        .map((q) => ({ q, d: Math.abs(rooms.indexOf(q) - i), l: load.get(q) ?? 0 }));
      cands.sort((a, b) => a.l - b.l || a.d - b.d);
      h = cands[0]?.q ?? facade[0];
    }
    hostOf.set(r, h);
    load.set(h, (load.get(h) ?? 0) + 1);
  }
  const smallsOf = (f: Room) => rooms.filter((r) => hostOf.get(r) === f);
  const sw = (r: Room) => round2(Math.max(MIN_WIDTH[r.type] ?? 1.4, Math.min(r.area / E, r.type === "yemek" ? 6 : 3.2)));
  const ACCESS = 1.1;
  const innerNeed = (f: Room) => {
    const s = smallsOf(f);
    // yemek alanı salona açık: salona ondan da geçilir, ayrı giriş holü gerekmez
    return s.length ? s.reduce((t, r) => t + sw(r), 0) + (s.some((r) => r.type === "yemek") ? 0 : ACCESS) : 0;
  };
  // sütun genişlikleri: cephe odasının alanı / cephe derinliği, asgari genişlik ve iç sıra ihtiyacı korunarak
  const BED = ["ebeveyn", "yatak", "cocuk", "misafir"];
  const minOf = (f: Room) => Math.max((MIN_WIDTH[f.type] ?? 2.6) * (f.type === "antre" ? 1.05 : 0.85), innerNeed(f));
  let mins = facade.map(minOf);
  // sığmıyorsa (bant genişliğine göre çok oda) asgariler %20'ye kadar orantılı küçülür: eski yerleşimin
  // 0.5 m'lik WC'leri, 0.9 m'lik banyoları yerine hepsi biraz dar ama kullanılabilir kalır
  const msum = mins.reduce((s, v) => s + v, 0);
  if (msum > band.w * 1.2 + 0.01) return false;
  if (msum > band.w) {
    // önce cephe odalarının asgarisi küçülür (ıslak hacimler asgari genişliğini korusun), yetmezse hepsi
    const fmin = facade.map((f) => (MIN_WIDTH[f.type] ?? 2.6) * (f.type === "antre" ? 1.05 : 0.85));
    const inn = facade.map(innerNeed);
    let k = 1;
    // cephe odası asgarisi en çok %20 küçülür (bir yatak odası 0,9 m'ye inmesin), kalan açık bütün sütunlara orantılı paylaşılır
    for (let it = 0; it < 30 && k > 0.8 && facade.reduce((t, f, i) => t + Math.max(inn[i], fmin[i] * k), 0) > band.w; it++) k *= 0.97;
    mins = facade.map((f, i) => Math.max(inn[i], fmin[i] * k));
    const m2 = mins.reduce((t, v) => t + v, 0);
    if (m2 > band.w) mins = mins.map((v) => (v * band.w) / m2);
  }
  let widths = facade.map((f, i) => Math.max(mins[i], f.area / dT));
  for (let iter = 0; iter < 8; iter++) {
    const sum = widths.reduce((s, v) => s + v, 0);
    const k = band.w / sum;
    widths = widths.map((w, i) => Math.max(mins[i], w * k));
    if (Math.abs(widths.reduce((s, v) => s + v, 0) - band.w) < 0.01) break;
  }
  // fazla kalan genişlik (asgarilerin üstündeki pay) orantılı dağıtılsın, toplam tam band.w olsun
  {
    const sum = widths.reduce((s, v) => s + v, 0);
    const slack = widths.map((w, i) => w - mins[i]);
    const ss = slack.reduce((s, v) => s + v, 0);
    if (ss > 1e-6) widths = widths.map((w, i) => w - ((sum - band.w) * slack[i]) / ss);
  }
  const ov = spec?.override;
  if (ov && ov.length === facade.length - 1) {
    const xs = [band.x, ...ov.map((v) => Math.min(band.x + band.w - 0.8, Math.max(band.x + 0.8, v))), band.x + band.w];
    if (xs.every((v, i) => i === 0 || v - xs[i - 1] >= Math.max(0.8, mins[i - 1] - 0.3))) widths = xs.slice(1).map((v, i) => v - xs[i]);
  }
  const hallTop = near(hallEdgeY, band.y); // arka bant: hol üstte
  const facadeY = hallTop ? round2(band.y + E) : band.y;
  const innerY = hallTop ? band.y : round2(band.y + dT);
  const mk = (r: Room, rect: Rect): PlacedRoom => ({ id: id(r.type), name: r.name, type: r.type, zone: r.zone, requestedArea: r.area, rect, band: bandName });
  let x = band.x;
  const bounds: number[] = [];
  let parity = 0;
  facade.forEach((f, ci) => {
    const w = ci === facade.length - 1 ? round2(band.x + band.w - x) : round2(widths[ci]);
    const s = smallsOf(f);
    // önünde küçük hacim olmayan ortak mekân (salon, mutfak, spor salonu...) bandın tamamını kullanır;
    // yatak odasının önüne gömme dolap (giyinme) + giriş holü gelir
    const ratio = band.h / w;
    // (sinema, mutfak gibi ortak mekânlar uzun olabilir; yatak odası şerit olmasın)
    const full = f.type === "garaj" || (!s.length && (ratio <= 1.8 || !(BED.includes(f.type) || f.type === "antre")));
    // antrenin hol tarafına vestiyer (portmanto / ayakkabılık), antre şerit olmasın
    if (!full && !s.length && f.type === "antre" && w >= 2.0) s.push({ name: "Vestiyer", type: "giyinme", zone: "sirkulasyon", area: round2((w - 1.1) * E), note: "" });
    if (!full && !s.length && w >= 2.4) s.push({ name: "Gömme Dolap", type: "giyinme", zone: "gece", area: round2((w - 1.2) * E), note: "" });
    if (full) {
      out.push(mk(f, { x, y: band.y, w, h: band.h }));
    } else {
      out.push(mk(f, { x, y: facadeY, w, h: dT }));
      // iç sıra: küçük hacimler + odanın giriş holü. Islak hacimler komşu sütundakilere yaslanır.
      const ws = s.map(sw);
      let tot = ws.reduce((t, v) => t + v, 0);
      const acc = s.some((r) => r.type === "yemek") ? 0 : ACCESS;
      if (tot > w - acc) {
        // önce asgari genişliğin üstündeki paylar küçülür (banyo 1.9 m'nin altına inmesin), yetmezse hepsi
        const mw = s.map((r) => Math.min(MIN_WIDTH[r.type] ?? 1.4, sw(r)));
        const over = tot - (w - acc);
        const slack = ws.map((v, i) => v - mw[i]);
        const ss = slack.reduce((t, v) => t + v, 0);
        if (ss >= over) for (let i = 0; i < ws.length; i++) ws[i] = round2(ws[i] - (over * slack[i]) / ss);
        else { const k = (w - acc) / tot; for (let i = 0; i < ws.length; i++) ws[i] = round2(ws[i] * k); }
        tot = ws.reduce((t, v) => t + v, 0);
      }
      // ebeveyn odası önünde giriş holü en az ACCESS; daha genişse giyinme / banyo büyür (koridor israfı olmasın)
      let gap = round2(w - tot);
      if (s.length && (gap > 1.6 || (!acc && gap > 0.05))) {
        if (!acc) { const k = w / tot; for (let i = 0; i < ws.length; i++) ws[i] = round2(ws[i] * k); tot = ws.reduce((t, v) => t + v, 0); gap = round2(w - tot); }
      }
      if (s.length && gap > 1.6) {
        const extra = gap - 1.3;
        const k = (tot + extra) / tot;
        for (let i = 0; i < ws.length; i++) ws[i] = round2(Math.min(ws[i] * k, Math.max(ws[i], 3.4)));
        tot = ws.reduce((t, v) => t + v, 0);
        gap = round2(w - tot);
      }
      const smallsRight = s.length ? (parity++ % 2 === 0) : false;
      // giriş holü pencere aldığı yan cepheden uzak olsun: komşu sütunla eşleşme yeterli
      let cx = smallsRight ? round2(x + gap) : x;
      const place = (r: Room, rw: number) => { out.push(mk(r, { x: cx, y: innerY, w: rw, h: E })); cx = round2(cx + rw); };
      const order = smallsRight ? s.map((r, i) => [r, ws[i]] as const) : s.map((r, i) => [r, ws[i]] as const).reverse();
      // süit hacimleri (giyinme → banyo) ebeveyn odasının giriş holünden uzaklaşan sırada
      if (gap > 0.05) {
        const gx = smallsRight ? x : round2(x + tot);
        out.push({ id: id("koridor"), name: `Geçiş (${f.name})`, type: "koridor", zone: "sirkulasyon", requestedArea: 0, rect: { x: gx, y: innerY, w: gap, h: E }, band: bandName });
      }
      for (const [r, rw] of order) place(r, rw);
      // son parça sütunun sağ kenarına tam otursun
      const last = out[out.length - 1];
      if (s.length && smallsRight) last.rect.w = round2(x + w - last.rect.x);
    }
    x = round2(x + w);
    if (ci < facade.length - 1) bounds.push(x);
  });
  spec?.report(bounds);
  return true;
}

function makeOpenings(rooms: PlacedRoom[], ctx: Ctx, id: (p: string) => string): Opening[] {
  const { W, D, stair, hallBand } = ctx;
  const ops: Opening[] = [];
  const hall = rooms.find((r) => r.type === "hol")!;
  const hallSpan: [number, number] = [hall.rect.x, hall.rect.x + hall.rect.w];

  const banded = rooms.filter((r) => r.band !== "hall");
  // Kapı genişlikleri net geçiştir. PAİY md. 39 (13.08.2025): bütün mahal kapıları net ≥ 0,90 m (balkon ve tuvalette 0,80 m
  // indirimi kalktı). Islak hacim / kiler kenarı 0,90 m'lik kapıya yetmiyorsa 0,80 m'ye düşülür, denetim bunu gösterir.
  const narrowOk = (r: PlacedRoom) => WET.includes(r.type as RoomType) || r.type === "depo" || r.type === "kiler";
  const doorWidth = (r: PlacedRoom, len = Infinity, margin = 0.2) => (r.type === "garaj" ? 2.6 : narrowOk(r) && len < 0.9 + margin ? 0.8 : 0.9);

  const doored = new Set<string>();
  // 1) Hole komşu odalar: hol kenarına kapı
  for (const r of banded) {
    const edgeY = r.band === "front" ? r.rect.y + r.rect.h : r.rect.y;
    const touchesHall = r.band === "front" ? near(edgeY, hallBand.y) : near(edgeY, hallBand.y + hallBand.h);
    if (!touchesHall) continue;
    const lo = Math.max(r.rect.x, hallSpan[0]);
    const hi = Math.min(r.rect.x + r.rect.w, hallSpan[1]);
    const pad = r.type === "koridor" && r.name.startsWith("Geçiş") ? 0.1 : 0.3;
    const dw = doorWidth(r, hi - lo, pad);
    if (r.type === "garaj") continue; // garaj kapısı dış cepheden
    if (r.type === "giyinme" || (r.type === "banyo" && /ebeveyn/i.test(r.name))) continue; // ebeveyn odasından girilir
    // dar "Geçiş" şeridi (≈ 1.1 m) yalnız kapı içindir: kenar payı aranmaz
    if (hi - lo < dw + pad) continue;
    // Kapıyı odanın köşesine yakın koy (mobilya için duvar bırak)
    const center = hi - lo > dw + 1.2 ? lo + 0.15 + dw / 2 + 0.1 : (lo + hi) / 2;
    ops.push({
      id: id("k"), kind: "door", orient: "h", line: edgeY, center, width: dw, sill: 0, head: 2.1, exterior: false,
      swing: r.band === "front" ? -1 : 1,
    });
    doored.add(r.id);
  }
  // 1b) Holün ucuna (yan kenarına) dayanan odalar (boydan boya salon): geniş geçiş ya da kapı
  for (const r of banded) {
    if (doored.has(r.id) || r.type === "garaj") continue;
    const e = sharedEdge(r.rect, hall.rect);
    if (!e || e.orient !== "v") continue;
    const open = r.type === "salon" || r.type === "yemek";
    const dw = open ? Math.min(1.4, e.len - 0.25) : doorWidth(r, e.len);
    if (e.len < dw + 0.2 || dw < 0.8) continue;
    ops.push({
      id: id("k"), kind: open ? "passage" : "door", orient: "v", line: e.line, center: round2((e.a + e.b) / 2), width: round2(dw), sill: 0, head: open ? 2.2 : 2.1,
      exterior: false, swing: r.rect.x < e.line ? -1 : 1,
    });
    doored.add(r.id);
  }
  // 2) Holle teması olmayan odalar: en uygun komşuya kapı. Önce ulaşılabilir (kapısı olan) komşusu olanlar,
  //    böylece iki odanın yalnız birbirine açılıp ikisinin de kapalı kalması önlenir; en son kalanlar herhangi komşuya.
  for (let pass = 0; pass < banded.length + 1; pass++) {
  const last = pass === banded.length;
  let progressed = false;
  for (const r of banded) {
    if (doored.has(r.id) || r.type === "garaj") continue;
    const neighbours = banded
      .filter((n) => n.id !== r.id && (last || doored.has(n.id)))
      .map((n) => ({ n, e: sharedEdge(r.rect, n.rect) }))
      .filter((x) => x.e && x.e.len >= doorWidth(r, x.e.len) + 0.2) as { n: PlacedRoom; e: SharedEdge }[];
    if (!neighbours.length) continue;
    progressed = true;
    const pref = (n: PlacedRoom) => {
      if (n.type === "koridor" && n.name.startsWith("Geçiş")) return -1;
      const bed = n.type === "ebeveyn" || n.type === "yatak" || n.type === "cocuk" || n.type === "misafir";
      if (r.type === "giyinme" || (r.type === "banyo" && /ebeveyn/i.test(r.name))) return n.type === "ebeveyn" ? 0 : bed ? 1 : doored.has(n.id) ? 2 : 3;
      if (WET.includes(r.type as RoomType)) return WET.includes(n.type as RoomType) ? 5 : bed ? 4 : doored.has(n.id) ? 1 : 2;
      if (STORE.includes(r.type as RoomType)) return n.type === "mutfak" && r.type === "kiler" ? 0 : n.type === "camasir" ? 1 : WET.includes(n.type as RoomType) ? 5 : n.type === "ebeveyn" || n.type === "yatak" || n.type === "cocuk" ? 4 : 2;
      if (r.type === "mutfak" || r.type === "yemek") return n.type === "salon" || n.type === "yemek" ? 0 : 2;
      if (WET.includes(n.type as RoomType)) return 5; // ıslak hacimden geçilmez
      if (n.type === "ebeveyn" || n.type === "yatak" || n.type === "cocuk") return 4;
      return doored.has(n.id) ? (n.zone === r.zone ? 0 : 1) : 3;
    };
    neighbours.sort((a, b) => pref(a.n) - pref(b.n) || b.e.len - a.e.len);
    const { e } = neighbours[0];
    const dw = doorWidth(r, e.len);
    // yan duvardaki kapı hol tarafındaki uca (cephe köşesine konunca mutfak tezgâhını, yatak başını kesiyordu)
    const hallSide = e.orient === "v" && (r.band === "front" ? r.rect.y + r.rect.h <= hallBand.y + 0.01 : r.rect.y >= hallBand.y + hallBand.h - 0.01) && e.len > dw + 0.6;
    const dc = hallSide ? (r.band === "front" ? e.b - 0.15 - dw / 2 - 0.05 : e.a + 0.15 + dw / 2 + 0.05) : r.band === "front" && e.orient === "v" && e.len > dw + 0.6 ? e.b - 0.15 - dw / 2 - 0.05 : e.a + 0.15 + dw / 2 + 0.05;
    ops.push({
      id: id("k"), kind: "door", orient: e.orient, line: e.line, center: dc, width: dw, sill: 0, head: 2.1,
      exterior: false, swing: e.orient === "h" ? (r.rect.y < e.line ? -1 : 1) : r.rect.x < e.line ? -1 : 1,
    });
    doored.add(r.id);
  }
  if (last) break;
  if (!progressed) pass = banded.length - 1;
  }

  // 3) Pencereler (dış cephe kenarları)
  for (const r of banded) {
    if (r.name.startsWith("Boş") || r.name.startsWith("Depo / Boş")) continue;
    const isWet = WET.includes(r.type as RoomType) || r.type === "depo" || r.type === "kiler" || r.type === "teknik";
    const ws = ctx.windowStyle ?? "kare";
    const head = Math.min(ctx.H - 0.45, ws === "boy" || ws === "dikey" ? 2.5 : 2.2);
    const winFor = (len: number) =>
      isWet ? { w: Math.min(ws === "serit" ? 1.6 : 0.7, len - 0.4), sill: 1.5, head: 2.1 } :
      ws === "boy" ? { w: Math.min(r.type === "salon" ? 4.2 : 2.4, len * (r.type === "salon" ? 0.75 : 0.6)), sill: 0, head } :
      ws === "dikey" ? { w: Math.min(r.type === "salon" ? 1.6 : 1.0, len * 0.4), sill: r.type === "salon" ? 0 : 0.6, head } :
      ws === "serit" ? { w: Math.min(len - 0.5, len * 0.85), sill: 1.0, head } :
      r.type === "salon" ? { w: Math.min(3.2, len * 0.6), sill: 0.5, head } :
      { w: Math.min(2.0, len * 0.5), sill: 0.9, head };
    const edges: { orient: "h" | "v"; line: number; a: number; b: number; swing: 1 | -1 }[] = [];
    if (near(r.rect.y, 0)) edges.push({ orient: "h", line: 0, a: r.rect.x, b: r.rect.x + r.rect.w, swing: 1 });
    if (near(r.rect.y + r.rect.h, D)) edges.push({ orient: "h", line: D, a: r.rect.x, b: r.rect.x + r.rect.w, swing: -1 });
    const primary = edges.length;
    if (near(r.rect.x, 0)) edges.push({ orient: "v", line: 0, a: r.rect.y, b: r.rect.y + r.rect.h, swing: 1 });
    if (near(r.rect.x + r.rect.w, W)) edges.push({ orient: "v", line: W, a: r.rect.y, b: r.rect.y + r.rect.h, swing: -1 });
    const first = ops.length;
    const edgeLen: number[] = [];
    edges.forEach((e, i) => {
      const len = e.b - e.a;
      if (len < (r.type === "antre" ? 1.1 : 1.2)) return;
      // yan cephede pencere: sadece cephe kenarı yoksa ya da yaşam mekânıysa
      if (i >= primary && primary > 0 && isWet) return;
      const spec = winFor(len);
      if (spec.w < 0.5) return;
      // garaj ön cephe: garaj kapısı
      if (r.type === "garaj" && e.orient === "h" && e.line === 0) {
        ops.push({ id: id("gk"), kind: "entrance", orient: "h", line: 0, center: (e.a + e.b) / 2, width: Math.min(2.8, len - 0.6), sill: 0, head: 2.3, exterior: true, swing: 1 });
        return;
      }
      // antre ön cephe: giriş kapısı
      if (ctx.isGround && r.type === "antre" && e.orient === "h" && e.line === 0) {
        ops.push({ id: id("gr"), kind: "entrance", orient: "h", line: 0, center: (e.a + e.b) / 2, width: 1.0, sill: 0, head: 2.2, exterior: true, swing: 1 });
        return;
      }
      ops.push({ id: id("p"), kind: "window", orient: e.orient, line: e.line, center: (e.a + e.b) / 2, width: round2(spec.w), sill: spec.sill, head: spec.head, exterior: true, swing: e.swing });
      edgeLen[ops.length - 1] = len;
    });
    // Yaşama mahallerinde pencere alanı döşeme alanının en az 1/8'i (gün ışığı ve havalandırma)
    if (!isWet && r.type !== "koridor" && r.type !== "antre" && r.type !== "garaj") {
      const wins = ops.slice(first).map((o, k) => ({ o, len: edgeLen[first + k] })).filter((x) => x.o.kind === "window" && x.len);
      const need = (r.rect.w * r.rect.h) / 8;
      const have = () => wins.reduce((t, x) => t + x.o.width * (x.o.head - x.o.sill), 0);
      for (let it = 0; it < 6 && wins.length && have() < need - 1e-3; it++) {
        const k = need / Math.max(0.01, have());
        for (const x of wins) x.o.width = round2(Math.min(x.len - 0.5, x.o.width * k));
        // genişlik yetmiyorsa denizliği indir (en çok 0.6 m'ye)
        if (have() < need - 1e-3) for (const x of wins) if (x.o.sill > 0.6) x.o.sill = 0.6;
      }
    }
  }

  // 4) Giriş kapısı: antre yoksa hol bandının sağ cephesinden
  if (ctx.isGround && !ops.some((o) => o.kind === "entrance" && o.width < 2)) {
    // hol bandının dış cepheye değen ucundan (salon boydan boya ise sol uç)
    const atRight = near(hall.rect.x + hall.rect.w, W);
    const atLeft = near(hall.rect.x, 0);
    const line = atRight || !atLeft ? W : 0;
    const dw = Math.min(1.0, hallBand.h - 0.2);
    for (let i = ops.length - 1; i >= 0; i--) {
      const o = ops[i];
      if (o.kind === "window" && o.orient === "v" && near(o.line, line) && Math.abs(o.center - (hallBand.y + hallBand.h / 2)) < o.width / 2 + dw / 2) ops.splice(i, 1);
    }
    ops.push({ id: id("gr"), kind: "entrance", orient: "v", line, center: hallBand.y + hallBand.h / 2, width: dw, sill: 0, head: 2.2, exterior: true, swing: line === W ? -1 : 1 });
  }
  // 5) Merdiven penceresi
  if (stair) {
    ops.push({ id: id("mp"), kind: "window", orient: "v", line: 0, center: stair.y + stair.h / 2, width: Math.min(1.2, stair.h - 0.6), sill: 1.2, head: 2.2, exterior: true, swing: 1 });
  }
  return ops;
}

interface SharedEdge { orient: "h" | "v"; line: number; a: number; b: number; len: number }

function sharedEdge(r: Rect, n: Rect): SharedEdge | null {
  // dikey ortak kenar
  for (const [x1, x2] of [[r.x + r.w, n.x], [r.x, n.x + n.w]]) {
    if (near(x1, x2)) {
      const a = Math.max(r.y, n.y), b = Math.min(r.y + r.h, n.y + n.h);
      if (b - a > EPS) return { orient: "v", line: x1, a, b, len: b - a };
    }
  }
  for (const [y1, y2] of [[r.y + r.h, n.y], [r.y, n.y + n.h]]) {
    if (near(y1, y2)) {
      const a = Math.max(r.x, n.x), b = Math.min(r.x + r.w, n.x + n.w);
      if (b - a > EPS) return { orient: "h", line: y1, a, b, len: b - a };
    }
  }
  return null;
}

/** Oda dikdörtgenlerinin kenarlarından birleşik duvar çizgileri üretir. */
function buildWallLines(rooms: PlacedRoom[], W: number, D: number): WallPiece[] {
  const lines = new Map<string, { orient: "h" | "v"; line: number; iv: [number, number][] }>();
  const add = (orient: "h" | "v", line: number, a: number, b: number) => {
    const key = `${orient}:${line.toFixed(3)}`;
    if (!lines.has(key)) lines.set(key, { orient, line, iv: [] });
    lines.get(key)!.iv.push([Math.min(a, b), Math.max(a, b)]);
  };
  for (const r of rooms) {
    const { x, y, w, h } = r.rect;
    add("h", y, x, x + w);
    add("h", y + h, x, x + w);
    add("v", x, y, y + h);
    add("v", x + w, y, y + h);
  }
  const out: WallPiece[] = [];
  for (const { orient, line, iv } of lines.values()) {
    iv.sort((p, q) => p[0] - q[0]);
    const merged: [number, number][] = [];
    for (const s of iv) {
      const last = merged[merged.length - 1];
      if (last && s[0] <= last[1] + EPS) last[1] = Math.max(last[1], s[1]);
      else merged.push([...s]);
    }
    const exterior = orient === "h" ? near(line, 0) || near(line, D) : near(line, 0) || near(line, W);
    for (const [a, b] of merged) out.push({ orient, line, a, b, thickness: exterior ? EXT : INT, exterior });
  }
  // Dış duvar köşelerini kapatmak için dış duvarları yarım kalınlık uzat
  for (const p of out) if (p.exterior) { p.a -= EXT / 2; p.b += EXT / 2; }
  return out;
}

/** Duvar çizgilerinden kapı/pencere aralıklarını çıkarır. */
export function subtractOpenings(lines: WallPiece[], ops: Opening[]): WallPiece[] {
  const out: WallPiece[] = [];
  for (const l of lines) {
    const cuts = ops
      .filter((o) => o.orient === l.orient && near(o.line, l.line) && o.center > l.a && o.center < l.b)
      .map((o) => [o.center - o.width / 2, o.center + o.width / 2] as [number, number])
      .sort((p, q) => p[0] - q[0]);
    let start = l.a;
    for (const [c0, c1] of cuts) {
      if (c0 - start > EPS) out.push({ ...l, a: start, b: c0 });
      start = Math.max(start, c1);
    }
    if (l.b - start > EPS) out.push({ ...l, a: start, b: l.b });
  }
  return out;
}

export function near(a: number, b: number, tol = 0.01) {
  return Math.abs(a - b) < tol;
}
export function round2(v: number) {
  return Math.round(v * 100) / 100;
}
export function rectArea(r: Rect) {
  return r.w * r.h;
}

export const ZONE_COLORS: Record<string, string> = {
  gunduz: "#f6e7c8",
  gece: "#d9e6f5",
  servis: "#e3eedb",
  sirkulasyon: "#efefef",
  dis: "#e8f3e8",
};

// ---------------------------------------------------------------- APARTMAN BLOĞU
type UnitDesign = DesignOptions & { unitMode?: boolean };

/** Daire içi: cephe sırası (yaşam + yatak odaları, ebeveyn süiti), daire holü, iç sıra (antre, ıslak hacimler). */
function assignUnitBands(rooms: Room[], opts: { reverse?: boolean; entry?: boolean }): Assignment {
  const indoor = rooms.filter((r) => !isOutdoorRoom(r));
  const outdoorRooms = rooms.filter((r) => isOutdoorRoom(r));
  const hallRooms = indoor.filter((r) => r.type === "hol" || r.type === "koridor");
  const banded = indoor.filter((r) => !hallRooms.includes(r));
  const ensuite = (r: Room) => r.type === "giyinme" || (r.type === "banyo" && /ebeveyn/i.test(r.name));
  const OUTER: Partial<Record<RoomType, number>> = { salon: 0, yemek: 1, mutfak: 2, calisma: 3, ofis: 3, magaza: 3, misafir: 4, cocuk: 5, yatak: 6, ebeveyn: 7, giyinme: 8, banyo: 9 };
  const INNER: Partial<Record<RoomType, number>> = { kiler: 0, camasir: 1, depo: 2, teknik: 3, garaj: 3, wc: 4, banyo: 5, antre: 9 };
  const front = banded.filter((r) => (OUTER[r.type] != null && r.type !== "banyo") || ensuite(r));
  const back = banded.filter((r) => !front.includes(r));
  if (opts.entry && !back.some((r) => r.type === "antre")) back.push({ name: "Antre", type: "antre", zone: "sirkulasyon", area: 4, note: "" });
  if (!front.length && back.length > 1) front.push(...back.splice(0, 1));
  front.sort((a, b) => (OUTER[a.type] ?? 5) - (OUTER[b.type] ?? 5));
  back.sort((a, b) => (INNER[a.type] ?? 4) - (INNER[b.type] ?? 4));
  if (opts.reverse) front.reverse();
  return { front, back, hallRooms, outdoorRooms };
}

// Kat ortasında çekirdek bandı (merdiven + asansör + kat holü) boydan boya uzanır.
// Daireler ön ve arka bantlara dizilir; her daire tek konut yerleşimiyle (90° döndürülmüş) çözülür:
// dairenin kendi holü çekirdeğe dik uzanır, daire kapısı kat holüne açılır, yaşam mekânları cepheye bakar.
const CORE_H = 2.6;
const CORE_H_ELEV = 3.0;
const LOBBY = 1.4;
const ELEV_D = 1.6;
const ELEV_W = 1.9;

interface SlotXf { bx: number; by: number; bw: number; bh: number; side: "front" | "back"; mirror: boolean }
interface SlotInfo { unit: UnitSlot; xf: SlotXf; local: FloorLayout[]; localStair: Rect | null; localHall: { y: number; h: number } }

const isOutdoorRoom = (r: Room) => r.zone === "dis" || r.type === "balkon" || r.type === "teras";

function apartmentLayout(program: Program, design: DesignOptions, stair2At: "end" | "inner" = "end"): BuildingLayout {
  const variant = design.variant ?? 0;
  const W = round2(program.footprint.width);
  const D = round2(program.footprint.depth);
  const H = program.floorHeight;
  const floorsIn = program.floors as ApFloor[];
  const parking = floorsIn.flatMap((f) => f.rooms.filter(isParking)).map((r) => {
    const m = /(\d+)\s*(araç|araba|otomobil)/i.exec(`${r.name} ${r.note}`);
    return { name: r.name, area: r.area, cars: Math.max(1, Math.min(6, m ? +m[1] : Math.round(r.area / 12.5))) };
  });
  const elevW = floorsIn.length > 2 ? ELEV_W : 0;
  // PAİY md. 31: asansörsüz binada rıht ≤ 16 cm, asansörlüde ≤ 18 cm; basamak ≥ 27 cm; sahanlık ≥ 1,20 m
  const maxRiser = elevW ? 0.18 : 0.16;
  const stairW = round2(Math.min(Math.max(4.2, commonStairLength(H, maxRiser)), Math.max(commonStairLength(H, maxRiser), W * 0.16)));
  // Asansörlü çekirdek: merdiven önünde sahanlık, asansör sahanlığa açılır, arkasından geçiş
  const coreStart = elevW ? stairW + LOBBY + elevW : stairW;
  // Yangın Yön. md. 48: yapı yüksekliği 21,50 m'yi aşan konutta en az iki kaçış merdiveni (biri korunumlu).
  // İkinci merdiven çekirdeğin sağ ucunda, yangın kapılı duvarlarla ayrılır; önünden geçen kaçış holü girişe uzanır.
  const needSecond = floorsIn.length * H > 21.5 && W >= coreStart + 1.5 + stairW;
  const coreH = needSecond ? round2(Math.max(elevW ? CORE_H_ELEV : CORE_H, ESC_HALL + CORE_H)) : elevW ? CORE_H_ELEV : CORE_H;

  // Daireleri ön/arka banda böl (sayı farkı en çok 1, alan dengeli); ortak mekânlar ayrı bir "daire" gibi
  const slotsOf = (f: ApFloor): UnitSlot[] => {
    const units = (f.units ?? []).filter((u) => u.part !== "upper");
    const common = f.rooms.filter((r) => !r.unit && !isSiteItem(r));
    if (units.length && common.filter((r) => !isOutdoorRoom(r) && r.type !== "hol" && r.type !== "koridor").length) {
      units.push({ label: "", type: "Ortak alan", part: "single", rooms: common, area: sumArea(common.filter((r) => !isOutdoorRoom(r))) });
    }
    return units;
  };
  const split = (units: UnitSlot[]) => {
    const f: UnitSlot[] = [], b: UnitSlot[] = [];
    const ar = (a: UnitSlot[]) => a.reduce((s, u) => s + u.area, 0);
    for (const u of [...units].sort((x, y) => y.area - x.area)) {
      if (f.length - b.length >= 1) b.push(u);
      else if (b.length - f.length >= 1) f.push(u);
      else (ar(f) <= ar(b) ? f : b).push(u);
    }
    const order = (a: UnitSlot[]) => units.filter((u) => a.includes(u));
    return { front: order(f), back: order(b), share: ar(f) / Math.max(1, ar(f) + ar(b)) };
  };
  const splits = new Map<number, ReturnType<typeof split>>();
  for (const f of floorsIn) { const s = slotsOf(f); if (s.length) splits.set(f.level, split(s)); }
  const shares = [...splits.values()].filter((s) => s.front.length && s.back.length).map((s) => s.share);
  const share = shares.length ? shares.reduce((a, v) => a + v, 0) / shares.length : 0.5;
  let frontDepth = round2((D - coreH) * Math.min(0.6, Math.max(0.4, share)));
  if (design.frontDepth != null) frontDepth = round2(Math.min(D - coreH - 4, Math.max(4, design.frontDepth)));
  const hallBand = { y: frontDepth, h: coreH };
  const stair: Rect = { x: 0, y: hallBand.y, w: stairW, h: coreH };
  const stair2: Rect | null = needSecond ? { x: round2(stair2At === "end" ? W - stairW : coreStart), y: round2(hallBand.y + ESC_HALL), w: stairW, h: round2(coreH - ESC_HALL) } : null;
  // arka banttaki daire kapıları kaçış merdivenine açılamaz
  const doorMaxX = W - 0.7 - (stair2 && stair2At === "end" ? stairW : 0);
  const doorMinX = coreStart + 0.7 + (stair2 && stair2At === "inner" ? stairW : 0);
  let doorBlocked = false;
  const elevator: Rect | null = elevW ? { x: stairW + LOBBY, y: hallBand.y, w: elevW, h: ELEV_D } : null;
  const groundLevel = floorsIn.find((f) => f.level >= 0)?.level ?? floorsIn[0].level;
  const slotsByLevel = new Map<number, SlotInfo[]>();
  // Çekme kat: en üst kat sokak ve bahçe cephesinde geri çekilir, daireler daralan derinliğe yerleşir, çevresi teras olur
  const mspec = effectiveMassing(program, design);
  const topLevelIn = floorsIn[floorsIn.length - 1].level;
  const wantCk = mspec.features.includes("cekme_kat");
  const ckOk = wantCk && program.roof === "duz" && topLevelIn > groundLevel && splits.has(topLevelIn);
  const ckDepth = round2(Math.min(3, Math.max(1.5, mspec.terraceDepth ?? 2)));
  const insetOf = (level: number) => (ckOk && level === topLevelIn ? Math.min(ckDepth, round2(Math.min(hallBand.y, D - hallBand.y - hallBand.h) - 5)) : 0);

  const floors: FloorLayout[] = floorsIn.map((f) => {
    let uid = 0;
    const id = (p: string) => `L${f.level}-${p}${uid++}`;
    const sp = splits.get(f.level);
    const lowerSlots = slotsByLevel.get(f.level - 1);
    const hasUpper = (f.units ?? []).some((u) => u.part === "upper") && lowerSlots;

    // Yalnız ortak mekânlı kat (bodrum, otopark, dükkan katı): tek konut yerleşimi, aynı çekirdek
    if (!sp && !hasUpper) {
      const rooms = f.rooms.filter((r) => !isSiteItem(r));
      const fl = layoutFloor(f.level, f.name, assignBands(rooms, { flip: variant === 1, reverse: variant === 2 }), { W, D, hallBand, stair, isGround: f.level === groundLevel, H, cols: {} });
      if (elevator) addElevator(fl, elevator, id);
      if (stair2) addEscapeStair(fl, stair2, id, f.level === groundLevel);
      fl.cols = [];
      return fl;
    }

    const placed: PlacedRoom[] = [];
    const wallRooms: PlacedRoom[] = [];
    const openings: Opening[] = [];
    const outdoor: FloorLayout["outdoor"] = [];
    const units: NonNullable<FloorLayout["units"]> = [];
    const stairs: Rect[] = [];
    const infos: SlotInfo[] = [];
    const ins = Math.max(0, insetOf(f.level));

    if (sp) {
      for (const side of ["front", "back"] as const) {
        let list = side === "front" ? sp.front : sp.back;
        const by = side === "front" ? ins : hallBand.y + hallBand.h;
        const bh = side === "front" ? hallBand.y - ins : D - by - ins;
        const tot = list.reduce((s, u) => s + u.area, 0) || 1;
        // Daireler bandı dolduramıyorsa (ör. zemin katta az daire) şişirilmez; artan genişlik ortak alana kalır
        const need = list.map((u) => (u.area * 1.22) / bh);
        const needSum = need.reduce((a, v) => a + v, 0);
        const spare = W - needSum;
        let widths = list.map((u) => (W * u.area) / tot);
        if (spare >= 3) {
          widths = need;
          list = [...list, { label: "", type: "Ortak alan", part: "single", rooms: [{ name: "Ortak Alan / Depo", type: "depo", zone: "servis", area: round2(spare * bh * 0.8), note: "" }], area: round2(spare * bh * 0.8) }];
          widths.push(spare);
        } else if (spare > 0 && needSum > 0) {
          widths = need.map((v) => (v * W) / needSum);
        }
        let x = 0;
        list.forEach((u, k) => {
          const bw = k === list.length - 1 ? round2(W - x) : round2(widths[k]);
          const info = layoutSlot(program, u, { bx: x, by, bw, bh, side, mirror: false }, variant, side === "back" ? doorMinX - 0.7 : coreStart, W, side === "back" ? doorMaxX : W - 0.7);
          infos.push(info);
          x = round2(x + bw);
        });
      }
    } else if (lowerSlots) {
      // Dubleks üst katı: alt kattaki daire yerleşimleri
      for (const s of lowerSlots) {
        if (s.unit.part === "lower" && s.local[1]) infos.push({ ...s, unit: { ...s.unit, part: "upper", rooms: s.unit.upperRooms ?? [] } });
        else infos.push({ ...s, local: [], unit: { ...s.unit, part: "upper", label: "" } });
      }
    }
    slotsByLevel.set(f.level, infos);

    for (const info of infos) {
      const { xf, unit } = info;
      const T = slotTransform(xf);
      const slotRect: Rect = { x: xf.bx, y: xf.by, w: xf.bw, h: xf.bh };
      const local = unit.part === "upper" ? info.local[1] : info.local[0];
      if (!local) {
        const filler: PlacedRoom = { id: id("bos"), name: "Çatı Terası", type: "teras", zone: "dis", requestedArea: 0, rect: slotRect, band: xf.side };
        placed.push(filler);
        wallRooms.push(filler);
        continue;
      }
      const pre = unit.label ? `${unit.label}-` : "C-";
      const rooms = local.rooms.map((r) => ({ ...r, id: id(pre + r.type), rect: T.rect(r.rect), unit: unit.label || undefined }));
      placed.push(...rooms.filter((r) => r.type !== "merdiven"));
      // duvar: dairenin holü ile iç merdiveni tek parça
      const lhb = info.localHall;
      const hallRect = T.rect({ x: 0, y: lhb.y, w: xf.bw, h: lhb.h });
      wallRooms.push(...rooms.filter((r) => r.band !== "hall"), { ...rooms[0], id: "uband", band: "hall", rect: hallRect });
      if (info.localStair) stairs.push(T.rect(info.localStair));
      // açıklıklar: yalnız blok dış cephesindeki pencereler, iç kapılar
      for (const o of local.openings) {
        if (o.kind === "entrance" || o.kind === "balconyDoor") continue;
        const t = T.op(o);
        if (o.exterior) {
          const ext = t.orient === "h" ? near(t.line, ins) || near(t.line, D - ins) : near(t.line, 0) || near(t.line, W);
          if (!ext) continue;
        }
        openings.push({ ...t, id: id("o") });
      }
      // daire kapısı: kat holüne
      if (unit.part !== "upper") {
        const target = local.rooms.find((r) => r.type === "antre" && near(r.rect.y + r.rect.h, xf.bh))
          ?? local.rooms.filter((r) => near(r.rect.y + r.rect.h, xf.bh)).sort((a, b) => b.rect.w - a.rect.w)[0];
        if (target) {
          const lc = target.rect.x + target.rect.w / 2;
          const lineY = xf.side === "front" ? hallBand.y : hallBand.y + hallBand.h;
          const lo = xf.side === "back" ? doorMinX : coreStart + 0.7, hi = xf.side === "back" ? doorMaxX : W - 0.7;
          if (stair2 && xf.side === "back" && (T.x(lc) > hi + 0.3 || T.x(lc) < lo - 0.3)) doorBlocked = true;
          const cx = Math.min(xf.bx + xf.bw - 0.7, Math.max(xf.bx + 0.7, Math.min(hi, Math.max(lo, T.x(lc)))));
          openings.push({ id: id("dk"), kind: "door", orient: "h", line: lineY, center: round2(cx), width: 1.0, sill: 0, head: 2.1, exterior: false, swing: xf.side === "front" ? -1 : 1 });
        }
      }
      // balkonlar: dairenin cephesine çıkma
      const outs = unit.rooms.filter(isOutdoorRoom).filter((r) => !isSiteItem(r));
      const facadeY = xf.side === "front" ? ins : D - ins;
      const hostPref = (p: PlacedRoom) => ["salon", "ebeveyn", "yatak", "cocuk", "yemek", "mutfak"].indexOf(p.type as string);
      const hosts = rooms
        .filter((r) => r.band !== "hall" && hostPref(r) >= 0 && near(xf.side === "front" ? r.rect.y : r.rect.y + r.rect.h, facadeY))
        .sort((a, b) => hostPref(a) - hostPref(b) || b.rect.w - a.rect.w);
      const taken: [number, number][] = [];
      if (ins > 0 && hosts[0]) {
        // çekme kat: çıkma balkon yerine terasa açılan cam kapı
        const host = hosts[0];
        for (let i = openings.length - 1; i >= 0; i--) {
          const op = openings[i];
          if (op.orient === "h" && near(op.line, facadeY) && op.kind === "window" && op.center > host.rect.x && op.center < host.rect.x + host.rect.w) openings.splice(i, 1);
        }
        openings.push({ id: id("tk"), kind: "balconyDoor", orient: "h", line: facadeY, center: round2(host.rect.x + host.rect.w / 2), width: round2(Math.min(2.4, host.rect.w - 0.6)), sill: 0, head: 2.2, exterior: true, swing: xf.side === "front" ? 1 : -1 });
      }
      if (!ins) outs.forEach((o, k) => {
        const host = hosts[k % Math.max(1, hosts.length)];
        const depth = o.type === "teras" || o.area > 10 ? 2.0 : 1.5;
        const w = round2(Math.min(xf.bw - 0.4, Math.max(2, o.area / depth)));
        let x0 = host ? host.rect.x + host.rect.w / 2 - w / 2 : xf.bx + (xf.bw - w) / 2;
        x0 = Math.min(xf.bx + xf.bw - 0.2 - w, Math.max(xf.bx + 0.2, x0));
        for (const [a, b] of taken) if (x0 < b && x0 + w > a) x0 = b;
        if (x0 + w > xf.bx + xf.bw - 0.1) return;
        taken.push([x0, x0 + w]);
        const rect = { x: round2(x0), y: xf.side === "front" ? -depth : D, w, h: depth };
        outdoor.push({ name: unit.label ? `${o.name} (${unit.label})` : o.name, area: o.area, type: o.type, rect });
        if (host) {
          const lo = Math.max(host.rect.x, x0), hi = Math.min(host.rect.x + host.rect.w, x0 + w);
          if (hi - lo > 1.0) {
            for (let i = openings.length - 1; i >= 0; i--) {
              const op = openings[i];
              if (op.orient === "h" && near(op.line, facadeY) && op.kind === "window" && op.center > host.rect.x && op.center < host.rect.x + host.rect.w) openings.splice(i, 1);
            }
            openings.push({ id: id("bk"), kind: "balconyDoor", orient: "h", line: facadeY, center: round2((lo + hi) / 2), width: round2(Math.min(1.8, hi - lo - 0.4)), sill: 0, head: 2.2, exterior: true, swing: xf.side === "front" ? 1 : -1 });
          }
        }
      });
      if (unit.label) units.push({ label: unit.label, type: unit.type, part: unit.part, rect: slotRect, area: unit.area });
    }

    // Çekirdek: merdiven + asansör + kat holü
    const commonHall = f.rooms.find((r) => !r.unit && (r.type === "hol" || r.type === "antre"));
    const isGround = f.level === groundLevel;
    const hall: PlacedRoom = {
      id: id("hol"), name: commonHall?.name ?? (isGround ? "Giriş Holü" : "Kat Holü"), type: "hol", zone: "sirkulasyon",
      requestedArea: commonHall?.area ?? 0, rect: { x: stairW, y: hallBand.y, w: round2(W - stairW), h: coreH }, band: "hall",
    };
    placed.push(hall, { id: id("mrd"), name: "Merdiven", type: "merdiven", zone: "sirkulasyon", requestedArea: 0, rect: { ...stair }, band: "hall" });
    wallRooms.push({ ...hall, id: "band", rect: { x: 0, y: hallBand.y, w: W, h: coreH } });
    openings.push({ id: id("mp"), kind: "window", orient: "v", line: 0, center: stair.y + stair.h / 2, width: 1.2, sill: 1.2, head: 2.2, exterior: true, swing: 1 });
    if (isGround) openings.push({ id: id("gr"), kind: "entrance", orient: "v", line: W, center: hallBand.y + hallBand.h / 2, width: round2(Math.min(1.5, Math.max(1.4, hallBand.h - 0.3))), sill: 0, head: 2.4, exterior: true, swing: -1 });
    if (elevator) {
      const fl = { rooms: placed, openings, wallLines: [] as WallPiece[], walls: [] as WallPiece[] } as unknown as FloorLayout;
      splitCoreForElevator(fl, elevator, id, hall);
      wallRooms.push({ ...hall, id: "asn-w", rect: elevator });
    }
    const wallLines = buildWallLines(wallRooms, W, D);
    if (ins > 0) {
      for (const w of wallLines) if (w.orient === "h" && !w.exterior && (near(w.line, ins) || near(w.line, D - ins))) Object.assign(w, { exterior: true, thickness: EXT, a: w.a - EXT / 2, b: w.b + EXT / 2 });
      outdoor.push(
        { name: "Çekme Kat Terası", area: round2(W * ins), type: "teras", rect: { x: 0, y: 0, w: W, h: ins }, carved: "teras", rails: ["front", "left", "right"] },
        { name: "Çekme Kat Terası", area: round2(W * ins), type: "teras", rect: { x: 0, y: round2(D - ins), w: W, h: ins }, carved: "teras", rails: ["back", "left", "right"] },
      );
    }
    const walls = subtractOpenings(wallLines, openings);
    const out: FloorLayout = { level: f.level, name: f.name, z: f.level * H, rooms: placed, openings, walls, wallLines, outdoor, cols: [], units, stairs };
    if (stair2) addEscapeStair(out, stair2, id, isGround);
    return out;
  });

  const cutX = pickCut(floors, W, coreStart);
  const topFloor = floorsIn[floorsIn.length - 1]?.level ?? 0;
  return {
    W, D, H, slab: SLAB, extWall: EXT, intWall: INT, roof: program.roof, stair, hallBand,
    floors, cutX, totalHeight: (topFloor + 1) * H, roofHeight: program.roof === "duz" ? 0.9 : round2(Math.min(W, D) * 0.5 * 0.4 + 0.3),
    variant, parking, elevator, apartment: true, stairInfo: legacyStairInfo(stair, H, { maxRiser, minLanding: 1.2 }),
    ...(stair2 ? { stair2, stair2Info: { ...legacyStairInfo(stair2, H, { maxRiser, minLanding: 1.2 }), sign: 1 as const }, doorBlocked } : {}),
    ...(ckOk && insetOf(topLevelIn) > 0 ? { massing: { features: ["cekme_kat"] as MassFeature[], notes: [] } }
      : wantCk ? { massing: { features: [] as MassFeature[], notes: [splits.has(topLevelIn) ? "Çekme kat düz çatılı, en az iki katlı ve yeterince derin bloklarda uygulanır." : "Çekme kat: en üst kat dubleks üst katı olduğu için uygulanmadı; en üst katı ayrı dairelerle programlayın."] } } : {}),
  };
}

/** Bir daireyi yerel koordinatlarda çözer: yerel y = 0 cephe, y = derinlik çekirdek tarafı. */
function layoutSlot(program: Program, unit: UnitSlot, xf: SlotXf, variant: number, coreStart: number, W: number, maxX = W - 0.7): SlotInfo {
  const fl: Program["floors"] = [{ level: 0, name: "a", rooms: unit.rooms.filter((r) => !isOutdoorRoom(r) && !isSiteItem(r)) }];
  if (unit.part === "lower" && unit.upperRooms?.length) fl.push({ level: 1, name: "b", rooms: unit.upperRooms.filter((r) => !isOutdoorRoom(r)) });
  if (!fl[0].rooms.length) fl[0].rooms = [{ name: "Boş Alan", type: "diger", zone: "servis", area: xf.bw * xf.bh, note: "" }];
  const mini: Program = { ...program, footprint: { width: xf.bw, depth: xf.bh }, floors: fl, adjacencies: [], blocks: [], unitTypes: [] };
  // Daire kapısı (antre) kat holüne düşecek şekilde aynala; kenar dairede salon köşeye gelsin.
  // Kapı kat holüne düşmüyorsa (ör. ikinci kaçış merdiveni önünde) öbür oda dizilişleri denenir.
  let L = buildLayout(mini, { variant, unitMode: true } as UnitDesign);
  let mirror = near(xf.bx + xf.bw, W) && !near(xf.bx, 0);
  for (const v of [variant, ...[0, 1, 2].filter((q) => q !== variant)]) {
    const Lv = v === variant ? L : buildLayout(mini, { variant: v, unitMode: true } as UnitDesign);
    const ant = Lv.floors[0].rooms.find((r) => r.type === "antre" && near(r.rect.y + r.rect.h, xf.bh));
    const lc = ant ? ant.rect.x + ant.rect.w / 2 : xf.bw / 2;
    const ok = (m: boolean) => { const x = slotTransform({ ...xf, mirror: m }).x(lc); return x > coreStart + 0.7 && x < maxX; };
    let m = near(xf.bx + xf.bw, W) && !near(xf.bx, 0);
    if (!ok(m) && ok(!m)) m = !m;
    if (v === variant) mirror = m;
    if (ok(m)) { L = Lv; mirror = m; break; }
  }
  return { unit, xf: { ...xf, mirror }, local: L.floors, localStair: L.stair, localHall: L.hallBand };
}

function slotTransform(xf: SlotXf) {
  const x = (lx: number) => (xf.mirror ? xf.bx + xf.bw - lx : xf.bx + lx);
  const y = (ly: number) => (xf.side === "front" ? xf.by + ly : xf.by + xf.bh - ly);
  const rect = (r: Rect): Rect => {
    const xa = x(r.x), xb = x(r.x + r.w), ya = y(r.y), yb = y(r.y + r.h);
    return { x: round2(Math.min(xa, xb)), y: round2(Math.min(ya, yb)), w: round2(Math.abs(xb - xa)), h: round2(Math.abs(yb - ya)) };
  };
  const op = (o: Opening): Opening =>
    o.orient === "h"
      ? { ...o, line: round2(y(o.line)), center: round2(x(o.center)), swing: (xf.side === "front" ? o.swing : -o.swing) as 1 | -1 }
      : { ...o, line: round2(x(o.line)), center: round2(y(o.center)), swing: (xf.mirror ? -o.swing : o.swing) as 1 | -1 };
  return { x, y, rect, op };
}

/** Kat holünü asansörün çevresinde böler: merdiven sahanlığı, asansör, arkasından geçiş, asıl hol. */
function splitCoreForElevator(fl: FloorLayout, el: Rect, id: (p: string) => string, coreHall?: PlacedRoom) {
  const hall = coreHall ?? fl.rooms.find((r) => r.band === "hall" && r.type === "hol" && !r.unit);
  if (hall) {
    const hb = hall.rect;
    const x1 = el.x + el.w;
    hall.rect = { x: x1, y: hb.y, w: round2(hb.x + hb.w - x1), h: hb.h };
    fl.rooms.push(
      { id: id("shn"), name: "Sahanlık", type: "hol", zone: "sirkulasyon", requestedArea: 0, rect: { x: hb.x, y: hb.y, w: round2(el.x - hb.x), h: hb.h }, band: "hall" },
      { id: id("gcs"), name: "Geçiş", type: "hol", zone: "sirkulasyon", requestedArea: 0, rect: { x: el.x, y: round2(el.y + el.h), w: el.w, h: round2(hb.y + hb.h - el.y - el.h) }, band: "hall" },
    );
  }
  fl.rooms.push({ id: id("asn"), name: "Asansör", type: "diger", zone: "sirkulasyon", requestedArea: 0, rect: { ...el }, band: "hall" });
  fl.openings.push({ id: id("ak"), kind: "door", orient: "v", line: el.x, center: round2(el.y + el.h / 2), width: 0.9, sill: 0, head: 2.1, exterior: false, swing: -1 });
}

/** Kaçış merdiveninin önündeki hol şeridi (girişe kadar) */
const ESC_HALL = 1.4;

/** İkinci kaçış merdiveni: kat holünü kısaltır, önüne kaçış holü, yangın kapısı ve çevresine yangın duvarı ekler;
 *  giriş katında bina girişi kaçış holüne alınır (merdivenden doğrudan dışarı çıkılır). */
function addEscapeStair(fl: FloorLayout, st: Rect, id: (p: string) => string, isGround: boolean) {
  for (const r of [...fl.rooms]) {
    if (r.band !== "hall" || r.unit || r.type === "merdiven" || r.name === "Asansör") continue;
    const x1 = r.rect.x + r.rect.w, s1 = st.x + st.w;
    if (x1 <= st.x + 0.01 || r.rect.x >= s1 - 0.01) continue;
    // merdivenin sağında kalan parça ayrı hol olur (kaçış holüyle bağlı)
    if (x1 > s1 + 0.5) fl.rooms.push({ ...r, id: id("hl"), name: r.rect.x < st.x - 0.5 ? "Hol" : r.name, requestedArea: 0, rect: { ...r.rect, x: s1, w: round2(x1 - s1) } });
    if (r.rect.x < st.x - 0.5) r.rect = { ...r.rect, w: round2(st.x - r.rect.x) };
    else fl.rooms.splice(fl.rooms.indexOf(r), 1);
  }
  const corridor: Rect = { x: st.x, y: round2(st.y - ESC_HALL), w: st.w, h: ESC_HALL };
  fl.rooms.push(
    { id: id("kh"), name: "Kaçış Holü", type: "hol", zone: "sirkulasyon", requestedArea: 0, rect: corridor, band: "hall" },
    { id: id("km"), name: "Kaçış Merdiveni", type: "merdiven", zone: "sirkulasyon", requestedArea: 0, rect: { ...st }, band: "hall" },
  );
  // yangın kapısı (EI 60, kaçış yönünde merdivene açılır)
  fl.openings.push({ id: id("yk"), kind: "door", orient: "h", line: st.y, center: round2(st.x + Math.min(st.w - 0.6, 1.0)), width: 1.0, sill: 0, head: 2.1, exterior: false, swing: 1 });
  if (isGround) {
    const ent = fl.openings.find((o) => o.kind === "entrance" && o.orient === "v" && near(o.line, st.x + st.w));
    if (ent) { ent.center = round2(corridor.y + corridor.h / 2); ent.width = round2(Math.min(ent.width, corridor.h - 0.2)); }
  }
  const extra = buildWallLines([{ ...fl.rooms[0], rect: st }], 1e9, 1e9).map((w) => ({ ...w, exterior: false, thickness: 0.2 }))
    .filter((w) => !(w.orient === "v" && (near(w.line, 0) || near(w.line, fl.wallLines.reduce((m, q) => Math.max(m, q.orient === "v" ? q.line : 0), 0)))));
  // kaçış holü ile kat holü arasında duvar yok
  fl.wallLines = [...fl.wallLines.filter((w) => !(w.orient === "v" && near(w.line, st.x) && w.a < st.y - 0.01 && !w.exterior && w.b > corridor.y + 0.01 && w.a < corridor.y + corridor.h)), ...extra];
  fl.walls = subtractOpenings(fl.wallLines, fl.openings);
}

function addElevator(fl: FloorLayout, el: Rect, id: (p: string) => string) {
  splitCoreForElevator(fl, el, id);
  const extra = buildWallLines([{ ...fl.rooms[0], rect: el }], 1e9, 1e9).map((w) => ({ ...w, exterior: false, thickness: INT }));
  fl.wallLines = [...fl.wallLines, ...extra];
  fl.walls = subtractOpenings(fl.wallLines, fl.openings);
}

function pickCut(floors: FloorLayout[], W: number, x0: number) {
  const candidates = floors.flatMap((f) => f.openings.filter((o) => o.orient === "h" && o.exterior).map((o) => o.center));
  let cutX = round2(x0 + (W - x0) * 0.5);
  let best = -1;
  for (const c of candidates) {
    if (c < x0 + 0.3) continue;
    const hits = floors.reduce((s, f) => s + f.openings.filter((o) => o.orient === "h" && Math.abs(o.center - c) < o.width / 2 - 0.05).length, 0);
    const score = hits - Math.abs(c - W / 2) / W;
    if (score > best) { best = score; cutX = round2(c); }
  }
  return cutX;
}

// ---------------------------------------------------------------- MÜSTAKİL KONUT (v0.9 yerleşim motoru)
// Ön bant – koridor – arka bant düzeni korunur, ama:
//  * koridor dar (1.20–1.25 m); merdiven koridorda değil, arka (gerekirse ön) bantta kendi hacminde,
//    kollar hole dik, sahanlık cephede; rıht/basamak kat yüksekliğinden hesaplanır
//  * büyük yaşam mekânı (salon) binanın ucunda boydan boya: iki cepheden ışık alır, koridor kısalır
//  * açık mutfak / yemek salonla aynı hacimde (aradaki duvar kalkar)
//  * küçük hacimler (giyinme, ebeveyn banyosu, kiler) ikili sütunlarda gerçek alanına yakın kalır

const CORRIDOR = 1.25;

/** Oturumu döndürülmüş (en ↔ derinlik) programla yerleşim kurar ve planı köşegene göre aynalar (x ↔ y).
 *  Sonuçta koridor sokaktan bahçeye uzanır; antre ve merdiven sokak cephesine gelir, uçtaki salon bahçe cephesine.
 *  Giriş kapısı sokak cephesinde değilse, garaj varsa ya da kütle oyumu bant düzenini değiştiriyorsa aday reddedilir. */
function rotatedHouse(program: Program, design: DesignOptions, knobs: HouseKnobs): BuildingLayout | null {
  const spec = effectiveMassing(program, design);
  if (spec.features.some((f) => ["on_konsol", "arka_konsol", "kaydirilmis_kutu", "yan_konsol", "kose_oyugu", "ust_kat_teras", "galeri"].includes(f))) return null;
  if (program.floors.some((f) => f.rooms.some((r) => r.type === "garaj" && !isParking(r)))) return null;
  const swapped: Program = { ...program, footprint: { ...program.footprint, width: program.footprint.depth, depth: program.footprint.width } };
  const T = houseLayout(swapped, design, { ...knobs, rotate: false });
  if (!T) return null;
  const L = transposeLayout(T);
  const gl = groundLevelOf(program);
  const g = L.floors.find((f) => f.level === gl);
  if (!g) return null;
  // giriş: sokak cephesine (y = 0) bakan antre kenarından
  const antre = g.rooms.find((r) => r.type === "antre");
  const ents = g.openings.filter((o) => o.kind === "entrance" && o.width < 2.2);
  if (antre && near(antre.rect.y, 0) && antre.rect.w >= 1.3) {
    for (const o of ents) g.openings.splice(g.openings.indexOf(o), 1);
    const a = antre.rect.x, b = antre.rect.x + antre.rect.w;
    for (let i = g.openings.length - 1; i >= 0; i--) {
      const o = g.openings[i];
      if (o.exterior && o.orient === "h" && near(o.line, 0) && o.center > a && o.center < b) g.openings.splice(i, 1);
    }
    g.openings.push({ id: `L${gl}-gr-r`, kind: "entrance", orient: "h", line: 0, center: round2((a + b) / 2), width: 1.0, sill: 0, head: 2.2, exterior: true, swing: 1 });
    g.walls = subtractOpenings(g.wallLines, g.openings);
  } else if (!ents.some((o) => o.orient === "h" && near(o.line, 0))) return null;
  // balkon / teras: döndürmede yan cepheye düşüyordu; bahçe cephesinde yaşama mahalli varsa oraya taşınır
  for (const f of L.floors) {
    if (!f.outdoor.length || f.outdoor.some((o) => o.carved)) continue;
    const good = f.rooms.some((p) => p.band !== "hall" && near(p.rect.y + p.rect.h, L.D) && ["salon", "ebeveyn", "yemek", "yatak", "cocuk", "misafir", "calisma"].includes(p.type));
    if (!good) return null;
    const rooms = f.outdoor.map((o) => ({ name: o.name, type: o.type, zone: "dis", area: o.area, note: "" }) as Room);
    for (let i = f.openings.length - 1; i >= 0; i--) {
      const o = f.openings[i];
      if (o.kind === "balconyDoor") f.openings[i] = { ...o, kind: "window", sill: 0.9, width: round2(Math.min(o.width, 1.8)) };
    }
    let k = 0;
    f.outdoor = placeOutdoors(rooms, f.rooms, f.openings, L.W, L.D, (p) => `L${f.level}-r${p}${k++}`);
    f.walls = subtractOpenings(f.wallLines, f.openings);
  }
  L.rotated = true;
  return L;
}

const tr = (r: Rect): Rect => ({ x: r.y, y: r.x, w: r.h, h: r.w });
const tOrient = (o: "h" | "v"): "h" | "v" => (o === "h" ? "v" : "h");
const SIDE_T: Record<Side, Side> = { front: "left", left: "front", back: "right", right: "back" };

/** Planı x = y köşegenine göre aynalar (bütün geometri). */
function transposeLayout(T: BuildingLayout): BuildingLayout {
  const floors = T.floors.map((f): FloorLayout => ({
    ...f,
    rooms: f.rooms.map((r) => ({ ...r, rect: tr(r.rect), facade: r.band === "front" ? "w" : r.band === "back" ? "e" : undefined })),
    openings: f.openings.map((o) => ({ ...o, orient: tOrient(o.orient) })),
    walls: f.walls.map((w) => ({ ...w, orient: tOrient(w.orient) })),
    wallLines: f.wallLines.map((w) => ({ ...w, orient: tOrient(w.orient) })),
    outdoor: f.outdoor.map((o) => ({ ...o, rect: tr(o.rect), rails: o.rails?.map((sd) => SIDE_T[sd]) })),
    voids: f.voids?.map(tr),
    openEdges: f.openEdges?.map((e) => ({ ...e, orient: tOrient(e.orient) })),
    rails: f.rails?.map((e) => ({ ...e, orient: tOrient(e.orient) })),
    cols: [],
    stairs: f.stairs?.map(tr),
    furniture: undefined,
  }));
  const stair = T.stair ? tr(T.stair) : null;
  const L: BuildingLayout = {
    ...T, W: T.D, D: T.W, floors, stair,
    stairInfo: T.stairInfo ? { ...T.stairInfo, axis: T.stairInfo.axis === "x" ? "y" : "x" } : undefined,
    cutX: 0,
  };
  L.cutX = pickCut(floors, L.W, 0);
  return L;
}

/** Kütle oyumu için banda konan yer tutucu mahal (yerleşimden sonra dış mekâna çevrilir). */
export const POCKET = { court: "__avlu__", terrace: "__teras__", gallery: "__galeri__" } as const;
export const isPocket = (r: { name: string }) => r.name.startsWith("__");

/** Yerleşim motorunun iç ayarları: en iyi planı bulmak için denenir (mimarın ayarı değildir). */
export interface HouseKnobs extends NonNullable<DesignOptions["planKnobs"]> {
  /** ön bant payına eklenen (−0.15 … +0.15) */
  shareBias?: number;
  /** boydan boya uç salon kullanılmasın */
  noEnd?: boolean;
  /** kat sırası → öbür banda taşınacak oda adları */
  moves?: Record<number, string[]>;
  /** kat sırası → oda dizilişi ters çevrilecek bantlar (ıslak hacimleri alt kattakilerin üstüne getirmek için) */
  flipBands?: Record<number, ("front" | "back")[]>;
  /** Tek bant (sığ oturum, derinlik < ≈ 9 m): bütün odalar sokak tarafında tek sırada, hol arka cephe boyunca.
   *  Çift bantta 6,7 m derinlikten 2,3 m'lik iki oda sırası çıkıyordu; tek bantta oda sırası ≈ 5,5 m derinliğinde
   *  bölünür (cephede yaşama mahalleri, hol tarafında ıslak hacimler). */
  single?: boolean;
  /** Plan 90° döndürülür (dar ya da çok derin oturum): koridor sokaktan bahçeye boyuna uzanır, odalar iki yan
   *  cepheden ışık alır, salon bahçe cephesinde boydan boya. Giriş sokak cephesinde kalır. */
  rotate?: boolean;
}

function houseLayout(program: Program, design: DesignOptions, knobs: HouseKnobs = {}): BuildingLayout | null {
  const variant = design.variant ?? 0;
  const mspec = effectiveMassing(program, design);
  const flatRoof = program.roof === "duz";
  const aboveFloors = program.floors.filter((f) => f.level >= groundLevelOf(program));
  const wantCourt = flatRoof && mspec.features.includes("kose_oyugu");
  const wantTerrace = flatRoof && aboveFloors.length > 1 && mspec.features.includes("ust_kat_teras");
  const courtW = Math.min(4.5, Math.max(1.8, mspec.notchDepth ?? 2.6));
  const terraceW = Math.min(4.5, Math.max(1.8, mspec.terraceDepth ?? 2.6));
  // L kütle: oyulan köşe kadar oturum genişler (kat alanı korunur)
  // konsol: zemin kat geri çekilince odalar küçülmesin diye oturum biraz büyür (fark üst katta çıkma olur)
  const cant = Math.min(3, Math.max(1, mspec.cantilever ?? 1.5));
  const multiAbove = aboveFloors.length > 1;
  const kon = (k: string) => multiAbove && mspec.features.includes(k as never);
  const wantGallery = multiAbove && mspec.features.includes("galeri") && !wantCourt;
  const W = round2(program.footprint.width + (wantCourt ? courtW * 0.85 : 0) + (kon("yan_konsol") || kon("kaydirilmis_kutu") ? (cant + 0.5) * 0.6 : 0) + (wantGallery ? 1.2 : 0));
  const D = round2(program.footprint.depth + (kon("on_konsol") ? cant * 0.6 : 0) + (kon("arka_konsol") ? cant * 0.6 : 0));
  const H = program.floorHeight;
  const multi = program.floors.length > 1;
  if (W < 6 || D < 6.5) return null;
  if (knobs.single && (wantCourt || wantTerrace || wantGallery)) return null;
  const hallDepth = multi ? CORRIDOR : 1.2;
  const adj = program.adjacencies ?? [];
  const parking = program.floors.flatMap((f) => f.rooms.filter(isParking)).map((r) => {
    const m = /(\d+)\s*(araç|araba|otomobil)/i.exec(`${r.name} ${r.note}`);
    return { name: r.name, area: r.area, cars: Math.max(1, Math.min(6, m ? +m[1] : Math.round(r.area / 12.5))) };
  });
  const flip = variant === 1, reverse = variant === 2;
  const sc = multi ? stairCalc(H) : null;
  const stairArea = sc ? sc.width * sc.len : 0;
  const assignments = program.floors.map((f) => {
    const a = assignBands(f.rooms.filter((r) => !isSiteItem(r)), { flip, reverse, modern: true, adj: adj.filter((x) => hasRoom(f.rooms, x.a) && hasRoom(f.rooms, x.b)) });
    return a;
  });

  // Boydan boya uç mekân (salon): kat alanından payı oranında genişlik
  const ends = assignments.map((a) => {
    if (wantCourt || knobs.noEnd) return null; // köşe oyuğu sağ uçta; boydan boya salon yerine bantlar köşeye kadar uzanır
    const all = [...a.front, ...a.back];
    if (all.length < 4) return null;
    const cand = all.filter((r) => r.type === "salon").sort((p, q) => q.area - p.area)[0];
    if (!cand) return null;
    const tot = sumArea(all) + Math.max(sumArea(a.hallRooms), hallDepth * W * 0.7) + (sc ? sc.width * sc.len : 0);
    const w = round2(Math.min(W * 0.48, Math.max(4.2, (W * D * cand.area) / tot / D)));
    if (W - w < (sc ? sc.width + 2.6 : 5)) return null;
    // boydan boya salon koridor gibi uzun kalmasın (en/boy ≤ 1:2.6, en az 4.2 m)
    if (w > W * 0.48 + 0.01 || D / w > 2.6) return null;
    for (const band of [a.front, a.back]) {
      const i = band.indexOf(cand);
      if (i >= 0) band.splice(i, 1);
    }
    // salonla bağlantılı mekân (mutfak / yemek) bandın sonuna, salona komşu
    for (const band of [a.front, a.back]) {
      const tie = (r: Room) => r.type === "yemek" ? 2 : r.type === "mutfak" ? 1 : 0;
      const k = band.reduce((bi, r, i) => (tie(r) > (bi < 0 ? 0 : tie(band[bi])) ? i : bi), -1);
      if (k >= 0) {
        const [m] = band.splice(k, 1);
        // mutfağa bitişik istenen (kiler) hemen önüne
        const partners = adj.filter((x) => x.relation === "bitisik" && (sameName(x.a, m.name) || sameName(x.b, m.name))).map((x) => (sameName(x.a, m.name) ? x.b : x.a));
        const pi = band.findIndex((r) => partners.some((n) => sameName(n, r.name)) && r.type !== "salon");
        if (pi >= 0) { const [pr] = band.splice(pi, 1); band.push(pr); }
        band.push(m);
      }
    }
    return { room: cand, w };
  });
  // Bantları dengele: arka banda merdiven de yazılır; ağır banttan hafife, en çok iyileştiren odayı taşı
  if (knobs.single) assignments.forEach((a) => { a.front.push(...a.back.splice(0)); orderSuite(a); });
  else assignments.forEach((a) => { rebalance(a, sc ? stairArea : 0, adj); orderSuite(a); });
  // denenen oda taşımaları (en iyi plan araması)
  if (knobs.moves && !knobs.single) assignments.forEach((a, i) => {
    for (const name of knobs.moves![i] ?? []) {
      const inF = a.front.findIndex((r) => r.name === name);
      const [from, to] = inF >= 0 ? [a.front, a.back] : [a.back, a.front];
      const k = inF >= 0 ? inF : a.back.findIndex((r) => r.name === name);
      if (k < 0 || from.length < 2) continue;
      const [r] = from.splice(k, 1);
      const tail = to.length && (to[to.length - 1].type === "mutfak" || to[to.length - 1].type === "yemek") ? to.length - 1 : to.length;
      to.splice(tail, 0, r);
    }
    orderSuite(a);
  });
  if (knobs.flipBands) assignments.forEach((a, i) => {
    for (const b of knobs.flipBands![i] ?? []) (b === "front" ? a.front : a.back).reverse();
  });

  // Ön bant derinliği: katların alan paylarından (merdiven arka banda yazılır)
  const shares = assignments
    .map((a, i) => ({ f: sumArea(a.front), b: sumArea(a.back) + stairArea, endW: ends[i]?.w ?? 0 }))
    .filter((s) => s.f + s.b > 0)
    .map((s) => s.f / (s.f + s.b));
  const share = shares.length ? shares.reduce((s, v) => s + v, 0) / shares.length : 0.5;
  const avail = D - hallDepth;
  let frontDepth = round2(avail * Math.min(0.7, Math.max(0.3, Math.min(0.62, Math.max(0.38, share)) + (knobs.shareBias ?? 0))));
  if (design.frontDepth != null) frontDepth = round2(Math.min(avail - 2.4, Math.max(2.4, design.frontDepth)));
  let stairBand: "front" | "back" = "back";
  if (knobs.single) {
    frontDepth = round2(avail);
    stairBand = "front";
    if (sc && frontDepth < sc.len) return null;
  } else if (sc) {
    if (avail - frontDepth < sc.len) {
      if (avail - sc.len >= 2.5) frontDepth = round2(avail - sc.len);
      else if (frontDepth >= sc.len && avail - frontDepth >= 2.4) stairBand = "front";
      else if (avail - 2.5 >= sc.len) { frontDepth = round2(sc.len); stairBand = "front"; }
      else return null;
    }
  }
  const hallBand = { y: frontDepth, h: hallDepth };
  let stair: Rect | null = null;
  let stairInfo: StairInfo | undefined;
  let stairNicheRect: Rect | null = null;
  if (sc) {
    const by = stairBand === "back" ? hallBand.y + hallBand.h : 0;
    const bh = stairBand === "back" ? round2(D - by) : frontDepth;
    // Merdiven yalnız kollar + sahanlık kadar yer tutar; bandın kalan derinliği (cephe tarafı) bir mekâna verilir.
    // Eskiden merdiven odası bandın tamamını kaplıyor, sahanlık 5-6 m'ye uzuyordu (her katta 10-12 m² boşa).
    const spare = round2(bh - sc.len);
    // kütle oyuntusu / konsol bant derinliğini değiştiriyorsa merdiven eski düzende (bandın tamamı) kalır
    const reshapes = mspec.features.some((f) => ["on_konsol", "arka_konsol", "kaydirilmis_kutu", "yan_konsol", "kose_oyugu", "ust_kat_teras", "cekme_kat", "galeri"].includes(f));
    const compact = spare >= 1.8 && !reshapes;
    const sh = compact ? sc.len : bh;
    const sy = stairBand === "back" ? by : round2(bh - sh);
    stair = { x: 0, y: sy, w: sc.width, h: sh };
    stairInfo = { axis: "y", sign: stairBand === "back" ? 1 : -1, risers: sc.risers, riser: sc.riser, tread: sc.tread, flightW: sc.flightW, landing: round2(sh - sc.run) };
    if (compact) stairNicheRect = { x: 0, y: stairBand === "back" ? round2(by + sh) : 0, w: sc.width, h: spare };
  }
  // Merdiven arkasındaki cep: her katta cebe komşu olacak mekâna uygun küçük hacim buraya alınır
  // (mutfak yanında kiler, ebeveyn odası yanında giyinme, ortak mekân yanında depo / WC); uygun yoksa gömme dolap / depo
  const niches: (Room | null)[] = assignments.map((a, i) => {
    if (!stairNicheRect) return null;
    const band = stairBand === "back" ? a.back : a.front;
    const other = stairBand === "back" ? a.front : a.back;
    const na = stairNicheRect.w * stairNicheRect.h;
    const BED: RoomType[] = ["ebeveyn", "yatak", "cocuk", "misafir"];
    const score = (r: Room, nb: Room | undefined) => {
      const t = nb?.type;
      if (t && BED.includes(t)) return r.type === "giyinme" && t === "ebeveyn" ? 0 : r.type === "depo" ? 3 : 99;
      if (viaNeighbour(r)) return 99;
      if (t === "mutfak") return r.type === "kiler" ? 0 : STORE.includes(r.type) ? 2 : r.type === "camasir" ? 3 : 99;
      if (t && WET.includes(t)) return STORE.includes(r.type) ? 4 : 99;
      // WC merdiven arkasındaki cepte holle teması olmadan yemek / salon gibi bir mekâna açılıyordu: cebe alınmaz
      return r.type === "kiler" || r.type === "depo" ? 1 : r.type === "teknik" ? 2 : r.type === "camasir" ? 4 : 99;
    };
    let best: { r: Room; src: Room[]; v: number } | null = null;
    for (const src of [band, other]) {
      for (const r of src) {
        if (!SMALL_OK.includes(r.type) || src.length < 2) continue;
        const nb = (src === band ? band.filter((q) => q !== r) : band)[0];
        const v = score(r, nb) + Math.abs(r.area - na) / Math.max(1, na) * 0.5 + (src === band ? 0 : 0.5);
        if (v < 50 && (!best || v < best.v)) best = { r, src, v };
      }
    }
    if (best) { best.src.splice(best.src.indexOf(best.r), 1); return best.r; }
    const nb = band[0];
    const bed = nb && BED.includes(nb.type);
    return { name: program.floors[i].level < 0 ? "Depo" : bed ? "Gömme Dolap" : "Depo", type: "depo", zone: "servis", area: round2(na), note: "" } as Room;
  });


  // Sütunlar asgari genişliklerine sığmıyorsa küçük hacimleri öbür banda taşı
  if (!knobs.single) assignments.forEach((a, i) => {
    const xEnd = W - (ends[i]?.w ?? 0);
    const fw = xEnd - (stair && stairBand === "front" ? stair.w : 0);
    const bw = xEnd - (stair && stairBand === "back" ? stair.w : 0);
    fitWidths(a, fw, bw, frontDepth, D - frontDepth - hallDepth);
  });

  // Kütle oyukları: arka bandın sağ ucuna yer tutucu sütun (köşe avlusu bütün katlarda, teras en üst katta)
  if (wantCourt || wantTerrace) {
    const bd = D - frontDepth - hallDepth;
    const topIdx = program.floors.indexOf(aboveFloors[aboveFloors.length - 1]);
    assignments.forEach((a, i) => {
      if (program.floors[i].level < groundLevelOf(program)) return;
      const xEnd = W - (ends[i]?.w ?? 0);
      const B = xEnd - (stair && stairBand === "back" ? stair.w : 0);
      const need = a.back.reduce((s, r) => s + Math.max(MIN_WIDTH[r.type] ?? 2.4, (r.area * 0.8) / Math.max(1, bd)), 0);
      let free = B - need;
      const add = (name: string, w: number) => {
        const pw = Math.min(w, free);
        if (pw < 1.8) return;
        const T = sumArea(a.back);
        const area = T > 0 ? (pw * T) / Math.max(0.5, B - pw) : pw * bd;
        a.back.push({ name, type: "diger", zone: "dis", area: round2(Math.max(2, area)), note: "" });
        free -= pw;
      };
      if (wantCourt) add(POCKET.court, courtW);
      if (wantTerrace && i === topIdx) {
        // teras avlunun yanında (avlu sağ köşede kalır)
        const n = a.back.length;
        add(POCKET.terrace, terraceW);
        if (a.back.length > n && a.back[n - 1] && a.back[n - 1].name === POCKET.court) {
          const [t] = a.back.splice(n, 1);
          a.back.splice(n - 1, 0, t);
        }
      }
    });
  }

  // Çift yükseklikli salon: zemin kattaki boydan boya salonun üstünde, ilk üst katın ön bandının sağ ucunda galeri boşluğu
  if (wantGallery) {
    const gi = program.floors.indexOf(aboveFloors[0]);
    const end = ends[gi], a = assignments[gi + 1];
    if (end && a && !ends[gi + 1] && a.front.length) {
      const F = W - (stair && stairBand === "front" ? stair.w : 0);
      const need = a.front.reduce((s, r) => s + Math.max(MIN_WIDTH[r.type] ?? 2.4, (r.area * 0.8) / Math.max(1, frontDepth)), 0);
      const gw = Math.min(end.w, 4.5, F - need);
      if (gw >= 2.6) {
        const T = sumArea(a.front);
        a.front.push({ name: POCKET.gallery, type: "diger", zone: "sirkulasyon", area: round2((gw * T) / Math.max(0.5, F - gw)), note: "" });
      }
    }
  }

  const floors = program.floors.map((f, i) =>
    houseFloor(f.level, f.name, assignments[i], ends[i], {
      W, D, hallBand, stair, stairBand, niche: stairNicheRect && niches[i] ? { rect: stairNicheRect, room: niches[i]! } : null, isGround: f.level === groundLevelOf(program), H, cols: design.cols ?? {}, windowStyle: program.facade?.windowStyle,
      adj: adj.filter((a) => hasRoom(f.rooms, a.a) && hasRoom(f.rooms, a.b)),
      // kütle oyukları bant içinde yer tutucu sütun kullanır; derin bant ayrımı onlarla birlikte uygulanmaz
      noDeep: wantCourt || wantTerrace || wantGallery,
    }),
  );

  const sx = stair ? stair.w : 0;
  const cutX = pickCut(floors, W, sx);
  const topFloor = program.floors[program.floors.length - 1]?.level ?? 0;
  return {
    W, D, H, slab: SLAB, extWall: EXT, intWall: INT, roof: program.roof, stair, hallBand,
    floors, cutX, totalHeight: (topFloor + 1) * H, roofHeight: program.roof === "duz" ? 0.9 : round2(Math.min(W, D) * 0.5 * 0.4 + 0.3),
    variant, parking, stairInfo,
  };
}

interface HouseCtx extends Ctx { stairBand: "front" | "back"; adj: Adjacency[]; niche?: { rect: Rect; room: Room } | null; noDeep?: boolean }

function houseFloor(level: number, name: string, asg: Assignment, end: { room: Room; w: number } | null, ctx: HouseCtx): FloorLayout {
  const { W, D, hallBand, stair, stairBand } = ctx;
  const placed: PlacedRoom[] = [];
  const cols: FloorLayout["cols"] = [];
  let uid = 0;
  const id = (p: string) => `L${level}-${p}${uid++}`;
  const colSpec = (band: "front" | "back") => {
    const key = `${level}-${band}`;
    const entry = { band, key, xs: [] as number[] };
    cols.push(entry);
    return { override: ctx.cols[key], report: (xs: number[]) => (entry.xs = xs) };
  };
  const endW = end?.w ?? 0;
  const xEnd = round2(W - endW);
  const sw = stair?.w ?? 0;
  const fx = stair && stairBand === "front" ? sw : 0;
  const bx = stair && stairBand === "back" ? sw : 0;
  const frontRect: Rect = { x: fx, y: 0, w: round2(xEnd - fx), h: hallBand.y };
  const by = hallBand.y + hallBand.h;
  const backRect: Rect = { x: bx, y: by, w: round2(xEnd - bx), h: round2(D - by) };
  const { front, back } = asg;
  if (front.length) { const cs = colSpec("front"); if (ctx.noDeep || !placeBandDeep(front, frontRect, "front", placed, id, hallBand.y, cs)) placeBand(front, frontRect, "front", placed, id, hallBand.y, cs); }
  else placed.push(fillerRoom(level < 0 ? "Depo" : "Boş Alan", frontRect, "front", id));
  if (back.length) { const cs = colSpec("back"); if (ctx.noDeep || !placeBandDeep(back, backRect, "back", placed, id, by, cs)) placeBand(back, backRect, "back", placed, id, by, cs); }
  else if (backRect.h >= 0.5) placed.push(fillerRoom(level < 0 ? "Depo" : "Boş Alan", backRect, "back", id));
  if (end) {
    const r = end.room;
    placed.push({ id: id(r.type), name: r.name, type: r.type, zone: r.zone, requestedArea: r.area, rect: { x: xEnd, y: 0, w: endW, h: D }, band: "front" });
  }
  const hallName = asg.hallRooms[0]?.name ?? (ctx.isGround ? "Hol" : "Kat Holü");
  const hall: PlacedRoom = {
    id: id("hol"), name: hallName, type: "hol", zone: "sirkulasyon", requestedArea: sumArea(asg.hallRooms),
    rect: { x: 0, y: hallBand.y, w: xEnd, h: hallBand.h }, band: "hall",
  };
  placed.push(hall);
  if (stair) placed.push({ id: id("mrd"), name: "Merdiven", type: "merdiven", zone: "sirkulasyon", requestedArea: 0, rect: { ...stair }, band: "hall" });
  if (ctx.niche) {
    const r = ctx.niche.room;
    placed.push({ id: id(r.type), name: r.name, type: r.type, zone: r.zone, requestedArea: r.area, rect: { ...ctx.niche.rect }, band: stairBand });
  }

  const openings = makeOpenings(placed, ctx, id);

  // Açık plan: salona komşu açık mutfak / yemek arasında duvar yok
  const openEdges: SharedEdge[] = [];
  if (stair) {
    const e = sharedEdge(stair, hall.rect);
    if (e) openEdges.push(e);
  }
  // Geçiş (dar küçük hacmin yanındaki hol tarafı şeridi) bağlı olduğu mekânla tek hacim: aradaki duvar yok
  for (const g of placed.filter((p) => p.type === "koridor" && p.name.startsWith("Geçiş"))) {
    for (const p of placed) {
      if (p === g || p.band === "hall" || !g.name.includes(p.name)) continue;
      const e = sharedEdge(g.rect, p.rect);
      if (e) openEdges.push(e);
    }
  }
  const salon = placed.find((p) => p.type === "salon" && p.band !== "hall");
  if (salon) {
    for (const p of placed) {
      if (p === salon || p.band === "hall") continue;
      const isOpen = p.type === "yemek" || (p.type === "mutfak" && (/açık|acik|amerikan/i.test(`${p.name}`) || /açık|acik|amerikan/i.test(asg.front.concat(asg.back).find((r) => r.name === p.name)?.note ?? "")
        || ctx.adj.some((a) => a.relation === "bitisik" && ((sameName(a.a, p.name) && sameName(a.b, salon.name)) || (sameName(a.b, p.name) && sameName(a.a, salon.name))))));
      if (!isOpen) continue;
      const e = sharedEdge(p.rect, salon.rect);
      if (e && e.len > 1.5) openEdges.push(e);
    }
  }
  // açık kenarlardaki kapıları kaldır
  for (let i = openings.length - 1; i >= 0; i--) {
    const o = openings[i];
    if (o.exterior) continue;
    if (openEdges.some((e) => e.orient === o.orient && near(e.line, o.line) && o.center > e.a && o.center < e.b)) openings.splice(i, 1);
  }
  // açık mutfağın hole de kapısı yoksa (yalnız salondan giriliyor) sorun değil
  // Mutfak ile yemek alanı komşuysa aralarında mutlaka geçiş olsun (yemek servisi holden dolaşmasın)
  for (const k of placed.filter((p) => p.type === "mutfak")) {
    for (const y of placed.filter((p) => p.type === "yemek")) {
      const e = sharedEdge(k.rect, y.rect);
      if (!e || e.len < 1.2) continue;
      if (openEdges.some((o) => o.orient === e.orient && near(o.line, e.line) && o.a < e.b && o.b > e.a)) continue;
      const has = openings.some((o) => !o.exterior && o.orient === e.orient && near(o.line, e.line) && o.center > e.a && o.center < e.b);
      if (has) continue;
      const w = round2(Math.min(1.6, e.len - 0.4));
      openings.push({ id: id("gc"), kind: "passage", orient: e.orient, line: e.line, center: round2(e.a + 0.2 + w / 2), width: w, sill: 0, head: 2.2, exterior: false, swing: 1 });
    }
  }

  const outdoor = placeOutdoors(asg.outdoorRooms, placed, openings, W, D, id);

  const wallRooms = placed.filter((p) => p !== hall && p.type !== "merdiven").concat([{ ...hall, id: "band" }]);
  if (stair) wallRooms.push({ ...hall, id: "stairwell", rect: stair });
  let wallLines = buildWallLines(wallRooms, W, D);
  wallLines = cutWallLines(wallLines, openEdges);
  const walls = subtractOpenings(wallLines, openings);
  return { level, name, z: level * ctx.H, rooms: placed, openings, walls, wallLines, outdoor, cols, openEdges };
}

/** İç duvar çizgilerinden verilen kenar parçalarını çıkarır (açık plan). */
function cutWallLines(lines: WallPiece[], cuts: SharedEdge[]): WallPiece[] {
  const out: WallPiece[] = [];
  for (const l of lines) {
    if (l.exterior) { out.push(l); continue; }
    const cs = cuts.filter((c) => c.orient === l.orient && near(c.line, l.line)).map((c) => [c.a + INT / 2, c.b - INT / 2] as [number, number]).sort((p, q) => p[0] - q[0]);
    let start = l.a;
    for (const [c0, c1] of cs) {
      if (c1 <= start || c0 >= l.b) continue;
      if (c0 - start > 0.05) out.push({ ...l, a: start, b: c0 });
      start = Math.max(start, c1);
    }
    if (l.b - start > 0.05) out.push({ ...l, a: start, b: l.b });
  }
  return out;
}

/** Ön/arka bant alanlarını dengeler (giriş ön bantta kalır, süit ve bitişik çiftler birlikte taşınır). */
function rebalance(a: Assignment, backExtra: number, adj: Adjacency[]) {
  const pinned = (r: Room) => r.type === "antre" || r.type === "garaj";
  const partnersOf = (r: Room, band: Room[]) => {
    const names = adj.filter((x) => x.relation === "bitisik" && (sameName(x.a, r.name) || sameName(x.b, r.name))).map((x) => (sameName(x.a, r.name) ? x.b : x.a));
    const suite = /ebeveyn/i.test(r.name) || r.type === "giyinme" || r.type === "ebeveyn";
    return band.filter((q) => q !== r && (names.some((n) => sameName(n, q.name)) || (suite && (/ebeveyn/i.test(q.name) || q.type === "giyinme" || q.type === "ebeveyn"))));
  };
  for (let it = 0; it < 6; it++) {
    const f = sumArea(a.front), b = sumArea(a.back) + backExtra;
    const diff = f - b;
    if (Math.abs(diff) < (f + b) * 0.12) return;
    const [from, to] = diff > 0 ? [a.front, a.back] : [a.back, a.front];
    let best: Room[] | null = null, bestGain = 0;
    for (const r of from) {
      if (pinned(r)) continue;
      const grp = [r, ...partnersOf(r, from)];
      if (grp.some(pinned) || grp.length >= from.length) continue;
      const m = sumArea(grp);
      const nd = Math.abs(Math.abs(diff) - 2 * m);
      // gece/gündüz bölgesini bozmamak için servis odalarına öncelik
      const zonePenalty = grp.some((q) => q.zone === "gunduz" || q.zone === "gece") ? (f + b) * 0.08 : 0;
      const gain = Math.abs(diff) - nd - zonePenalty;
      if (gain > bestGain) { bestGain = gain; best = grp; }
    }
    if (!best) return;
    for (const r of best) from.splice(from.indexOf(r), 1);
    // taşınan oda bandın girişe yakın ucuna değil, sonuna eklenir (salon tarafı)
    const tail = to.length && (to[to.length - 1].type === "mutfak" || to[to.length - 1].type === "yemek") ? to.length - 1 : to.length;
    to.splice(tail, 0, ...best);
  }
}

/** Giriş katı: sıfır ya da üstündeki ilk kat (bodrum varsa onun üstü). */
function groundLevelOf(program: Program) {
  return program.floors.find((f) => f.level >= 0)?.level ?? program.floors[0]?.level ?? 0;
}

/** Ebeveyn süiti: giyinme yatak odasının hemen yanında, ebeveyn banyosu giyinmenin ardında (yatak → giyinme → banyo). */
function orderSuite(a: Assignment) {
  const isEnsuiteBath = (r: Room) => r.type === "banyo" && /ebeveyn/i.test(r.name);
  for (const band of [a.front, a.back]) {
    const bi = band.findIndex((r) => r.type === "ebeveyn");
    if (bi < 0) continue;
    const other = band === a.front ? a.back : a.front;
    // başka banttaki giyinme / ebeveyn banyosu bu banda gelsin
    for (let i = other.length - 1; i >= 0; i--) if (other[i].type === "giyinme" || isEnsuiteBath(other[i])) band.push(...other.splice(i, 1));
    const suite = band.filter((r) => r.type === "giyinme").concat(band.filter(isEnsuiteBath));
    if (!suite.length) continue;
    for (const r of suite) band.splice(band.indexOf(r), 1);
    const e = band.findIndex((r) => r.type === "ebeveyn");
    // ebeveyn bandın sonundaysa süit önüne, değilse ardına
    if (e === band.length - 1 && e > 0) band.splice(e, 0, ...suite.reverse());
    else band.splice(e + 1, 0, ...suite);
  }
}

/** Bant genişliği, odaların asgari genişlikleri toplamından darsa taşınabilir küçük hacimleri öbür banda aktarır. */
function fitWidths(a: Assignment, fw: number, bw: number, fd: number, bd: number) {
  // derin bantta (placeBandDeep) küçük hacimler hol tarafı sırasına geçer; cephe odaları cephe derinliğine göre genişlik ister
  const need = (band: Room[], depth: number) => depth >= DEEP_BAND
    ? band.filter((r) => !SMALL_OK.includes(r.type)).reduce((s, r) => s + Math.max((MIN_WIDTH[r.type] ?? 2.6) * 0.9, (r.area * 0.95) / roomDepthFor(depth).dT), 0)
    : band.reduce((s, r) => s + Math.max(MIN_WIDTH[r.type] ?? 2.4, (r.area * 0.95) / Math.max(1, depth)), 0);
  const movable = (r: Room) => !(r.type === "antre" || r.type === "garaj" || r.type === "ebeveyn" || viaNeighbour(r) || r.type === "salon");
  for (let it = 0; it < 4; it++) {
    const of = need(a.front, fd) - fw, ob = need(a.back, bd) - bw;
    if (of <= 0.05 && ob <= 0.05) return;
    const [from, to, slack] = of > ob ? [a.front, a.back, bw - need(a.back, bd)] : [a.back, a.front, fw - need(a.front, fd)];
    const cand = from.filter(movable).sort((p, q) => p.area - q.area);
    const toDepth = to === a.front ? fd : bd;
    const r = cand.find((q) => Math.max(MIN_WIDTH[q.type] ?? 2.4, q.area / Math.max(1, toDepth >= DEEP_BAND ? roomDepthFor(toDepth).dT : toDepth)) <= slack + 0.3);
    if (!r) return;
    from.splice(from.indexOf(r), 1);
    // ıslak hacimleri öbür bantta ıslak hacim ya da merdiven yanına koy
    const wi = to.findIndex((q) => WET.includes(q.type));
    to.splice(wi >= 0 ? wi : to.length, 0, r);
  }
}
