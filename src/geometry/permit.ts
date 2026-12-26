// Ruhsat (yapı izni) denetimi: il yönetmeliği profili, asgari mahal ölçüleri, kapı, iç yükseklik, korkuluk ve
// eksik imar bilgisi. Her bulgu madde numarasıyla gelir.
//
// Kaynaklar (Aralık 2026'da yürürlükte olan metinler):
//  - Planlı Alanlar İmar Yönetmeliği (PAİY): md. 28/4–5 iç yükseklik, md. 29 asgari mahal ölçüleri, md. 31 merdiven,
//    md. 38 korkuluk, md. 39 kapılar (13.08.2025 değişikliği, RG 32985: balkon ve tuvalet kapısında 0,80 m indirimi kalktı)
//  - İstanbul İmar Yönetmeliği (İİY): md. 30/5, 31, 33, 43
//  - Ankara İmar Yönetmeliği (AİY): md. 25, 32, 42
//  - İzmir İmar Yönetmeliği (İzİY): md. 31, 33, 42
// İl yönetmelikleri, uygulama imar planında aksine hüküm yoksa o ilde PAİY yerine uygulanır (PAİY md. 69).
// Plan notları ve imar durumu belgesi her zaman önce gelir.
import type { Program, Room } from "../shared/schema";
import type { BuildingLayout, PlacedRoom } from "./layout";

export type RegulationId = "paiy" | "istanbul" | "ankara" | "izmir";

interface RoomRule { area: number; side: number }
export interface RegulationProfile {
  id: RegulationId;
  /** Kısa ad, ör. "PAİY" */
  short: string;
  name: string;
  /** Madde önekleri */
  art: { rooms: string; ceiling: string; stair: string; rail: string; door: string; hall: string };
  rooms: { salon: RoomRule; yatak: RoomRule; mutfak: RoomRule; banyo: RoomRule; wc: RoomRule };
  /** 3 ve daha az odalı konutta banyo + tuvalet aynı yerdeyse en az alan / dar kenar */
  bathWc: RoomRule;
  hall: number;
  ceiling: { habitable: number; wet: number; service: number };
  stair: { riserNoLift: number; riserLift: number; stepMin: number; stepMax: number; treadMin: number; common: number; inside: number; formula: string };
  door: { height: number; building: number; unit: number; room: number; wcBalcony: number };
}

const PAIY: RegulationProfile = {
  id: "paiy", short: "PAİY", name: "Planlı Alanlar İmar Yönetmeliği",
  art: { rooms: "PAİY md. 29/1", ceiling: "PAİY md. 28/4", stair: "PAİY md. 31", rail: "PAİY md. 38", door: "PAİY md. 39", hall: "PAİY md. 29/3" },
  rooms: { salon: { area: 12, side: 3 }, yatak: { area: 9, side: 2.5 }, mutfak: { area: 3.3, side: 1.5 }, banyo: { area: 3, side: 1.5 }, wc: { area: 1.2, side: 1 } },
  bathWc: { area: 4.2, side: 1.5 },
  hall: 1.2,
  ceiling: { habitable: 2.6, wet: 2.2, service: 2.2 },
  stair: { riserNoLift: 0.16, riserLift: 0.18, stepMin: 0.6, stepMax: 0.64, treadMin: 0.27, common: 1.2, inside: 1.0, formula: "2a + b" },
  door: { height: 2.1, building: 1.5, unit: 1.0, room: 0.9, wcBalcony: 0.9 },
};

export const PROFILES: Record<RegulationId, RegulationProfile> = {
  paiy: PAIY,
  istanbul: {
    ...PAIY, id: "istanbul", short: "İİY", name: "İstanbul İmar Yönetmeliği",
    art: { rooms: "İİY md. 31/1", ceiling: "İİY md. 30/5", stair: "İİY md. 33", rail: "İİY md. 40", door: "İİY md. 43", hall: "İİY md. 31/3" },
    rooms: { ...PAIY.rooms, yatak: { area: 8, side: 2.4 }, banyo: { area: 3, side: 1.2 } },
    bathWc: { area: 3.6, side: 1.2 },
    hall: 1.1,
    ceiling: { habitable: 2.6, wet: 2.5, service: 2.2 },
    stair: { ...PAIY.stair, inside: 0.9 },
    door: { height: 2.1, building: 1.5, unit: 1.0, room: 0.9, wcBalcony: 0.8 },
  },
  ankara: {
    ...PAIY, id: "ankara", short: "AİY", name: "Ankara İmar Yönetmeliği",
    art: { rooms: "AİY md. 32/1", ceiling: "AİY md. 31", stair: "AİY md. 25", rail: "AİY md. 38", door: "AİY md. 42", hall: "AİY md. 32" },
    rooms: { ...PAIY.rooms, mutfak: { area: 4, side: 1.5 }, wc: { area: 1.4, side: 1 } },
    bathWc: { area: 3, side: 1.5 },
    stair: { riserNoLift: 0.16, riserLift: 0.175, stepMin: 0.61, stepMax: 0.65, treadMin: 0.28, common: 1.2, inside: 1.0, formula: "2h + b" },
    door: { height: 2.1, building: 1.5, unit: 1.0, room: 0.9, wcBalcony: 0.8 },
  },
  izmir: {
    ...PAIY, id: "izmir", short: "İzİY", name: "İzmir İmar Yönetmeliği",
    art: { rooms: "İzİY md. 31/1", ceiling: "İzİY md. 30", stair: "İzİY md. 33", rail: "İzİY md. 40", door: "İzİY md. 42", hall: "İzİY md. 31" },
    bathWc: { area: 4, side: 1.5 },
    door: { height: 2.1, building: 1.5, unit: 1.0, room: 0.9, wcBalcony: 0.8 },
  },
};

const norm = (s: string) => s.toLocaleLowerCase("tr").replace(/[ıi̇]/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c").trim();

/** Projeye uygulanacak yönetmelik: elle seçilen, yoksa ilden (İstanbul, Ankara, İzmir), yoksa PAİY. */
export function regulationOf(p: Pick<Program, "zoning" | "site">): RegulationProfile {
  const sel = p.zoning?.regulation;
  if (sel && PROFILES[sel]) return PROFILES[sel];
  const il = norm(p.site?.il ?? "");
  if (il === "istanbul") return PROFILES.istanbul;
  if (il === "ankara") return PROFILES.ankara;
  if (il === "izmir") return PROFILES.izmir;
  return PAIY;
}

/** Mahal tipine göre asgari ölçü kuralı (yoksa undefined) */
export function roomRule(prof: RegulationProfile, type: PlacedRoom["type"] | Room["type"]): (RoomRule & { label: string }) | undefined {
  const r = prof.rooms;
  switch (type) {
    case "salon": return { ...r.salon, label: "Oturma odası" };
    case "ebeveyn": case "yatak": case "cocuk": case "misafir": return { ...r.yatak, label: "Yatak odası" };
    case "mutfak": return { ...r.mutfak, label: "Mutfak" };
    case "banyo": return { ...r.banyo, label: "Banyo" };
    case "wc": return { ...r.wc, label: "Tuvalet" };
    default: return undefined;
  }
}

/** Projeyi tanıtan künye (pafta antedi ve kapak) */
export interface PermitInfo {
  il: string; ilce: string; mahalle: string; pafta: string; ada: string; parsel: string; projectCode: string;
  regulation: RegulationProfile;
}
export function permitInfo(p: Program): PermitInfo {
  const s = p.site ?? ({} as Program["site"]);
  return { il: s.il ?? "", ilce: s.ilce ?? "", mahalle: s.mahalle ?? "", pafta: s.pafta ?? "", ada: s.ada ?? "", parsel: s.parsel ?? "", projectCode: s.projectCode ?? "", regulation: regulationOf(p) };
}
/** "Kocaeli / İzmit · Ada 1203 Parsel 7" */
export function parcelLabel(p: Program): string {
  const k = permitInfo(p);
  const where = [k.il, k.ilce].filter(Boolean).join(" / ");
  const ap = [k.ada && `Ada ${k.ada}`, k.parsel && `Parsel ${k.parsel}`].filter(Boolean).join(" ");
  return [where, k.mahalle && `${k.mahalle} Mah.`, ap].filter(Boolean).join(" · ");
}

export type PermitSeverity = "hata" | "uyari" | "oneri" | "eksik";
export interface PermitItem {
  rule: string;
  severity: PermitSeverity;
  category: "İmar" | "Asgari ölçü" | "Kapı" | "Korkuluk" | "İç yükseklik";
  text: string;
  ref: string;
  level?: number;
  floor?: string;
  at?: { x: number; y: number; r: number };
}

const f2 = (v: number) => v.toFixed(2).replace(".", ",");
const roomAt = (r: PlacedRoom) => ({ x: r.rect.x + r.rect.w / 2, y: r.rect.y + r.rect.h / 2, r: Math.max(0.6, Math.min(2.2, Math.max(r.rect.w, r.rect.h) / 2)) });
const BEDS = new Set(["ebeveyn", "yatak", "cocuk", "misafir"]);
const WET = new Set(["banyo", "wc", "camasir"]);
/** Döşeme kaplaması + tavan sıvası payı (m): iç yükseklik = kat yüksekliği − döşeme − bu pay */
export const FINISH = 0.1;

/** İskân edilen katın net iç yüksekliği (m) */
export function clearHeight(L: BuildingLayout) {
  return L.H - L.slab - FINISH;
}

/** Ruhsat denetimi (yönetmelik profiline göre). Asgari mahal ölçüleri roomcheck.ts'de de bu kurallarla hesaplanır. */
export function permitChecks(program: Program, L: BuildingLayout): { items: PermitItem[]; passed: string[]; profile: RegulationProfile } {
  const prof = regulationOf(program);
  const items: PermitItem[] = [];
  const passed: string[] = [];
  const add = (it: PermitItem) => items.push(it);
  const z = program.zoning;
  const site = program.site;

  // ---- Eksik bilgi: uydurulmaz, "EKSİK" diye işaretlenir
  const missing: string[] = [];
  if (!site?.width || !site?.depth) missing.push("arsa ölçüleri");
  if (z?.taks == null) missing.push("TAKS");
  if (z?.kaks == null) missing.push("KAKS / emsal");
  if (z?.hmax == null && z?.maxFloors == null) missing.push("Hmax ya da kat adedi");
  const sb = [z?.frontSetback == null && "ön", z?.sideSetback == null && "yan", z?.rearSetback == null && "arka"].filter(Boolean);
  if (missing.length) add({ rule: "imar-eksik", severity: "eksik", category: "İmar", ref: "İmar durumu belgesi", text: `${missing.join(", ")} imar durumundan girilmedi; bu kontroller yapılmadı. İmar sekmesinden girin ya da imar durumu belgesini okutun.` });
  else passed.push("imar-eksik");
  if (sb.length) add({ rule: "cekme-eksik", severity: "eksik", category: "İmar", ref: "PAİY md. 23", text: `${(sb.join(", ") as string).replace(/^./, (c) => c.toLocaleUpperCase("tr"))} bahçe mesafesi girilmedi; PAİY varsayılanı (ön 5 m, yan 3 m, arka 3 m) kullanıldı. Plan notunda farklıysa girin.` });
  else passed.push("cekme-eksik");
  if (!site?.il || !site?.ada || !site?.parsel) add({ rule: "kunye-eksik", severity: "eksik", category: "İmar", ref: "Ruhsat künyesi", text: `Künyede ${[!site?.il && "il", !site?.ada && "ada", !site?.parsel && "parsel"].filter(Boolean).join(", ")} yok; paftaların antedinde boş kalır.` });

  const apartment = !!L.apartment;
  // ---- Asgari mahal ölçüleri (dar kenar: odaya sığan en büyük kare; dikdörtgen odada kısa kenar)
  const unitRooms = new Map<string, PlacedRoom[]>();
  for (const fl of L.floors) for (const r of fl.rooms) {
    const key = r.unit ?? "_";
    unitRooms.set(key, [...(unitRooms.get(key) ?? []), r]);
  }
  const fewRooms = (unit: string) => (unitRooms.get(unit) ?? []).filter((r) => BEDS.has(r.type) || r.type === "salon").length <= 3;
  let roomFails = 0;
  for (const fl of L.floors) for (const r of fl.rooms) {
    if (r.void) continue;
    const rule = roomRule(prof, r.type);
    if (!rule) continue;
    const area = r.rect.w * r.rect.h, side = Math.min(r.rect.w, r.rect.h);
    const name = r.unit ? `${r.unit} · ${r.name}` : r.name;
    // 3 ve daha az odalı konutta tek ıslak hacim (banyo + tuvalet aynı yerde) daha büyük alan ister
    const combined = r.type === "banyo" && !(unitRooms.get(r.unit ?? "_") ?? []).some((q) => q.type === "wc") && fewRooms(r.unit ?? "_");
    const need = combined ? { ...prof.bathWc, label: "Banyo + tuvalet" } : rule;
    const base = { category: "Asgari ölçü" as const, ref: combined ? `${prof.art.rooms.replace(/\/1$/, "")}/2` : prof.art.rooms, level: fl.level, floor: fl.name, at: roomAt(r) };
    if (area < need.area - 0.05) { roomFails++; add({ ...base, rule: "mahal-alan", severity: "hata", text: `${name}: ${need.label} en az ${f2(need.area)} m² olmalı (${prof.short}); planda ${f2(area)} m².` }); }
    if (side < need.side - 0.01) { roomFails++; add({ ...base, rule: "mahal-kenar", severity: "hata", text: `${name}: ${need.label} dar kenarı en az ${f2(need.side)} m olmalı (${prof.short}); planda ${f2(side)} m.` }); }
  }
  if (!roomFails) passed.push("mahal");
  // hol ve koridor
  for (const fl of L.floors) for (const r of fl.rooms) {
    if ((r.type !== "hol" && r.type !== "koridor") || r.name.startsWith("Geçiş")) continue;
    const w = Math.min(r.rect.w, r.rect.h);
    if (w < prof.hall - 0.01) add({ rule: "koridor", severity: "hata", category: "Asgari ölçü", ref: prof.art.hall, level: fl.level, floor: fl.name, at: roomAt(r), text: `${r.unit ? `${r.unit} · ` : ""}${r.name} genişliği ${f2(w)} m; en az ${f2(prof.hall)} m olmalı.` });
  }

  // ---- İç yükseklik
  const clear = clearHeight(L);
  if (clear < prof.ceiling.habitable - 0.005) add({ rule: "ic-yukseklik", severity: "hata", category: "İç yükseklik", ref: prof.art.ceiling, text: `İskân edilen katlarda iç yükseklik ≈ ${f2(clear)} m (kat ${f2(L.H)} − döşeme ${f2(L.slab)} − kaplama ${f2(FINISH)}); en az ${f2(prof.ceiling.habitable)} m olmalı. Kat yüksekliğini en az ${f2(prof.ceiling.habitable + L.slab + FINISH)} m yapın.` });
  else passed.push("ic-yukseklik");

  // ---- Kapılar (net geçiş: Planhane kapı genişlikleri net geçiş ölçüsüdür)
  let doorFails = 0;
  const groups = new Map<string, { n: number; first: PermitItem }>();
  for (const fl of L.floors) {
    for (const o of fl.openings) {
      if (o.kind === "window" || o.kind === "passage") continue;
      const touch = fl.rooms.filter((r) => (o.orient === "h" ? Math.abs(r.rect.y - o.line) < 0.05 || Math.abs(r.rect.y + r.rect.h - o.line) < 0.05 : Math.abs(r.rect.x - o.line) < 0.05 || Math.abs(r.rect.x + r.rect.w - o.line) < 0.05)
        && (o.orient === "h" ? o.center > r.rect.x && o.center < r.rect.x + r.rect.w : o.center > r.rect.y && o.center < r.rect.y + r.rect.h));
      let need = prof.door.room, what = "Oda kapısı", ref = `${prof.art.door}/1-c`;
      if (o.kind === "entrance") {
        if (apartment || !o.exterior) { need = prof.door.building; what = "Bina giriş kapısı"; ref = `${prof.art.door}/1-b`; }
        else { need = prof.door.unit; what = "Giriş kapısı"; }
      } else if (o.kind === "balconyDoor") { need = prof.door.wcBalcony; what = "Balkon kapısı"; }
      else if (apartment && touch.some((r) => r.type === "antre" && r.unit) && touch.some((r) => !r.unit)) { need = prof.door.unit; what = "Daire giriş kapısı"; }
      else if (touch.some((r) => r.type === "garaj")) continue;
      else if (touch.some((r) => WET.has(r.type)) && !touch.some((r) => !WET.has(r.type) && r.type !== "hol" && r.type !== "koridor" && r.type !== "antre" && !BEDS.has(r.type) && r.type !== "giyinme")) { need = prof.door.wcBalcony; what = "Islak hacim kapısı"; }
      if (o.kind === "balconyDoor" && o.width >= 0.9) continue;
      if (o.width < need - 0.005) {
        doorFails++;
        const key = `${what}|${f2(o.width)}|${f2(need)}`;
        const g = groups.get(key);
        if (g) { g.n++; continue; }
        const it: PermitItem = { rule: "kapi-genislik", severity: "hata", category: "Kapı", ref, level: fl.level, floor: fl.name, at: { x: o.orient === "h" ? o.center : o.line, y: o.orient === "h" ? o.line : o.center, r: 0.7 }, text: `${what} net ${f2(o.width)} m; en az ${f2(need)} m olmalı.` };
        groups.set(key, { n: 1, first: it });
        add(it);
      }
      if (o.head < prof.door.height - 0.005 && o.kind !== "balconyDoor") add({ rule: "kapi-yukseklik", severity: "hata", category: "Kapı", ref: `${prof.art.door}/1-a`, level: fl.level, floor: fl.name, text: `${what} yüksekliği ${f2(o.head)} m; en az ${f2(prof.door.height)} m olmalı.` });
    }
  }
  for (const { n, first } of groups.values()) if (n > 1) first.text += ` (${n} kapıda)`;
  if (!doorFails) passed.push("kapi");

  // ---- Korkuluk: döşemeden 0,90 m'den alçak pencere boşluğunda 1,10 m korkuluk (PAİY 38/1)
  let low = 0;
  let lowAt: PermitItem["at"]; let lowFl: (typeof L.floors)[number] | undefined;
  for (const fl of L.floors) {
    if (fl.z < 0.5 && fl.level <= 0) continue; // zemin kat ve bodrumda düşme yüksekliği yok sayılır
    for (const o of fl.openings) if (o.kind === "window" && o.exterior && o.sill < 0.9 - 1e-3) {
      low++;
      if (!lowAt) { lowAt = { x: o.orient === "h" ? o.center : o.line, y: o.orient === "h" ? o.line : o.center, r: 0.8 }; lowFl = fl; }
    }
  }
  if (low) add({ rule: "korkuluk-pencere", severity: "uyari", category: "Korkuluk", ref: `${prof.art.rail}/1`, level: lowFl?.level, floor: lowFl?.name, at: lowAt, text: `${low} pencerenin denizliği döşemeden 0,90 m'den alçak: döşemeden 1,10 m'ye kadar korkuluk (cam korkuluk ya da fransız balkon) gösterin; boşluklar en çok 10 cm.` });
  else passed.push("korkuluk-pencere");
  const outdoorUp = L.floors.some((fl) => fl.z > 0.5 && fl.outdoor.some((o) => o.type === "balkon" || o.type === "teras"));
  if (outdoorUp) add({ rule: "korkuluk-balkon", severity: "oneri", category: "Korkuluk", ref: `${prof.art.rail}/1`, text: "Balkon, teras ve galeri kenarlarındaki korkuluklar 1,10 m (son kat terasında parapet dahil) ve boşlukları en çok 10 cm çizildi; detayda gösterin." });

  return { items, passed, profile: prof };
}

/** İmar zarfı (yapı yaklaşma sınırı) dışında kalan alan (m²): çekme mesafesi aşılan kenarlarda, bina kenarı boyunca. */
export function envelopeOverflow(L: BuildingLayout, actual: { front: number; side: number; rear: number }, need: { front: number; side: number; rear: number }) {
  const df = Math.max(0, need.front - actual.front), dr = Math.max(0, need.rear - actual.rear), ds = Math.max(0, need.side - actual.side);
  const depth = L.D;
  const area = df * L.W + dr * L.W + 2 * ds * Math.max(0, depth - df - dr);
  return { area, front: df, rear: dr, side: ds };
}
