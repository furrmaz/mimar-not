// Yönetmelik denetimi (avan proje ön kontrolü): asansör, sığınak, otopark, yangın kaçışı.
// Kaynaklar (Aralık 2026 itibarıyla yürürlükte):
//  - Planlı Alanlar İmar Yönetmeliği (PAİY), son değişiklik 01.07.2026: md. 29 (hol/koridor ≥ 1,20 m), md. 31 (merdiven),
//    md. 34 ve tanımlar (kat adedi 3 → asansör yeri, ≥ 4 → asansör; tek bağımsız bölümlü konut hariç)
//  - Sığınak Yönetmeliği, 07.11.2025 değişikliği (RG 33070): 10'dan az bağımsız bölümlü yalnız konut yapıları muaf;
//    kişi başı ≥ 1 m² net; daire başına 1 odada 2, 2 odada 3, 3+ odada 4 kişi; diğer kullanımlarda alan / 20 kişi
//  - Otopark Yönetmeliği (25.03.2021 değişikliği, son değişiklik 27.12.2025): konutta daire büyüklüğüne göre
//    < 80 m² 3 daireye 1, 80–120 m² 2 daireye 1, 120–180 m² daireye 1, > 180 m² daireye 2; dükkân/mağaza 50 m²'ye 1
//    (her bağımsız bölüm için en az 1); birim park alanı manevra dahil ≥ 20 m²
//  - Binaların Yangından Korunması Hakkında Yönetmelik (2007, değişiklikleriyle; 1 Ocak 2028'de yerini 27.11.2026 tarihli
//    yeni yönetmeliğe bırakacak): md. 48 konutlar — bodrum dahil 4 katı geçmeyen konut ve tek evler serbest; yapı yüksekliği
//    < 21,50 m tek normal merdiven; 21,50–30,50 m en az 2 merdiven (biri korunumlu); 30,50–51,50 m 2 korunumlu merdiven
//    (biri yangın güvenlik holü ya da basınçlandırmalı); > 51,50 m 2 merdiven, ikisi de güvenlik holü + basınçlandırma ve
//    acil durum asansörü. Daire içinde en uzak noktadan daire kapısına ≤ 20 m (yağmurlamalı 30 m).
// Belediye imar yönetmelikleri ve plan notları farklı (daha ağır) kurallar getirebilir; maddeler bunu belirtir.
import type { BuildingLayout, PlacedRoom } from "./layout";
import { isParking } from "./layout";
import { parkingFit } from "./zoning";
import type { Program, Room } from "../shared/schema";
import type { ApFloor } from "./blocks";

export type RegSeverity = "hata" | "uyari" | "oneri";
export interface RegItem {
  rule: string;
  severity: RegSeverity;
  text: string;
  /** Mevzuat dayanağı (kısa) */
  ref: string;
  level?: number;
  floor?: string;
  at?: { x: number; y: number; r: number };
}
export interface RegResult { items: RegItem[]; passed: string[]; facts: RegFacts }
export interface RegFacts {
  /** Konut bağımsız bölüm (daire) sayısı (çok bloklu projede bu blok) */
  dwellings: number;
  /** İskân edilen kat adedi (bodrum dahil) */
  floors: number;
  /** Yapı yüksekliği (m): en alt kat döşemesinden en üst kat döşemesine + bir kat (yaklaşık) */
  buildingHeight: number;
  /** Gereken / sağlanan otopark */
  parkingNeed: number;
  parkingHave: number;
  /** Gereken / sağlanan sığınak (m² net); gerekmiyorsa need 0 */
  shelterNeed: number;
  shelterHave: number;
}

const f1 = (v: number) => v.toFixed(1).replace(".", ",");
const f2 = (v: number) => v.toFixed(2).replace(".", ",");
const INDOOR_EXCL = (r: Room) => r.zone === "dis" || r.type === "balkon" || r.type === "teras" || isParking(r) || /havuz/i.test(r.name);
const BEDS = new Set(["yatak", "ebeveyn", "cocuk", "misafir"]);
const NONRES = new Set(["magaza", "ofis"]);
const isShelter = (r: { name: string }) => /s[ıi]ğ[ıi]nak|siginak/i.test(r.name);
/** Brüt alan tahmini: net × 1,20 (duvarlar, şaftlar) */
const GROSS = 1.2;

/** Sığınak Yönetmeliği md. 8: dairede oda sayısına göre kişi (salon + yatak odaları) */
function dwellingPersons(rooms: Room[]) {
  const n = rooms.filter((r) => BEDS.has(r.type) || r.type === "salon").length;
  return n <= 1 ? 2 : n === 2 ? 3 : 4;
}
/** Otopark Yönetmeliği Ek-1 (2021): daire büyüklüğüne göre otopark */
function dwellingParking(grossArea: number) {
  return grossArea < 80 ? 1 / 3 : grossArea < 120 ? 1 / 2 : grossArea <= 180 ? 1 : 2;
}

export function regulationChecks(program: Program, L: BuildingLayout): RegResult {
  const items: RegItem[] = [];
  const passed: string[] = [];
  const add = (it: RegItem) => items.push(it);
  const floors = program.floors as ApFloor[];
  const units = floors.flatMap((f) => (f.units ?? []).filter((u) => u.part !== "upper"));
  const apartment = !!L.apartment;
  const dwellings = apartment ? units.length : 1;
  const nFloors = L.floors.filter((f) => f.rooms.length).length;
  const below = L.floors.filter((f) => f.level < 0).length;
  const above = L.floors.filter((f) => f.level >= 0).length;
  const buildingHeight = (below + above) * L.H;
  const allRooms = floors.flatMap((f) => f.rooms);
  const nonResArea = allRooms.filter((r) => NONRES.has(r.type) && !r.unit).reduce((s, r) => s + r.area, 0);
  const nonResidential = !apartment && allRooms.filter((r) => !INDOOR_EXCL(r)).reduce((s, r) => s + (NONRES.has(r.type) ? r.area : 0), 0) > allRooms.filter((r) => !INDOOR_EXCL(r)).reduce((s, r) => s + r.area, 0) * 0.5;
  const grossBuilding = L.floors.reduce((s, f) => s + (f.rooms.length ? L.W * L.D : 0), 0);
  const firstFloor = L.floors.find((f) => f.level >= 0) ?? L.floors[0];
  const stairAt = L.stair ? { x: L.stair.x + L.stair.w / 2, y: L.stair.y + L.stair.h / 2, r: Math.max(L.stair.w, L.stair.h) / 2 } : undefined;

  // ---- Asansör (PAİY md. 34 ve tanımlar): kat adedi 3 → asansör yeri, ≥ 4 → asansör; tek bağımsız bölümlü konut hariç
  const singleHouse = !apartment && !nonResidential;
  const ref34 = "PAİY md. 34";
  if (singleHouse) passed.push("asansor-yok");
  else if (nFloors >= 4) {
    if (L.elevator) passed.push("asansor-yok");
    else add({ rule: "asansor-yok", severity: "hata", ref: ref34, text: `Bodrum dahil ${nFloors} katlı binada asansör zorunlu; planda asansör yok.`, level: firstFloor.level, floor: firstFloor.name, at: stairAt });
  } else if (nFloors === 3) {
    if (L.elevator) passed.push("asansor-yok");
    else add({ rule: "asansor-yok", severity: "uyari", ref: ref34, text: "3 katlı binada asansör yeri (kuyu) bırakılmalı; planda ayrılmamış.", level: firstFloor.level, floor: firstFloor.name, at: stairAt });
  } else passed.push("asansor-yok");
  if (L.elevator && nFloors > 10) add({ rule: "asansor-sayi", severity: "uyari", ref: ref34, text: `${nFloors} katlı binada tek asansör var; yüksek binada en az iki asansör (biri sedye taşıyabilen) gerekir, belediye yönetmeliğine bakın.` });

  // ---- Sığınak (Sığınak Yönetmeliği, 07.11.2025)
  const shelterHave = allRooms.filter(isShelter).reduce((s, r) => s + r.area, 0);
  let shelterNeed = 0;
  const refS = "Sığınak Yön. md. 7–8";
  const resRequired = apartment && dwellings >= 10;
  const mixedExempt = apartment && dwellings < 10 && (nonResArea === 0 || grossBuilding < 1500);
  const nonResRequired = !apartment && nonResidential && grossBuilding * (above / Math.max(1, above + below)) >= 1500;
  if (resRequired || nonResRequired || (apartment && !mixedExempt)) {
    const persons = units.reduce((s, u) => s + dwellingPersons(u.rooms.concat((u as { upperRooms?: Room[] }).upperRooms ?? [])), 0) + Math.ceil(nonResArea / 20) + (nonResRequired ? Math.ceil(grossBuilding / 20) : 0);
    shelterNeed = persons;
    const where = L.floors.find((f) => f.rooms.some(isShelter)) ?? L.floors[0];
    if (shelterHave <= 0) add({ rule: "siginak-yok", severity: "hata", ref: refS, text: `${apartment ? `${dwellings} daireli` : "Bu"} yapıda sığınak zorunlu (≈ ${persons} kişi × 1 m² = ${persons} m² net); programda sığınak yok. Bodrum katta, merdivene yakın serpinti sığınağı ekleyin.`, level: where.level, floor: where.name });
    else {
      passed.push("siginak-yok");
      const r = where.rooms.find(isShelter);
      if (shelterHave < persons - 0.5) add({ rule: "siginak-alan", severity: "uyari", ref: refS, text: `Sığınak ${f1(shelterHave)} m²; ${persons} kişi için en az ${persons} m² net gerekir (daire başına oda sayısına göre 2–4 kişi).`, level: where.level, floor: where.name, at: r ? { x: r.rect.x + r.rect.w / 2, y: r.rect.y + r.rect.h / 2, r: 1.5 } : undefined });
      else passed.push("siginak-alan");
    }
  } else passed.push("siginak-yok");

  // ---- Otopark (Otopark Yönetmeliği Ek-1)
  const refO = "Otopark Yön. Ek-1";
  let need = 0;
  if (apartment) need += units.reduce((s, u) => s + dwellingParking(u.area * GROSS), 0);
  else if (!nonResidential) need += dwellingParking(allRooms.filter((r) => !INDOOR_EXCL(r)).reduce((s, r) => s + r.area, 0) * GROSS);
  const shops = allRooms.filter((r) => r.type === "magaza" && !r.unit);
  need += shops.reduce((s, r) => s + Math.max(1, (r.area * GROSS) / 50), 0);
  const parkingNeed = Math.ceil(need - 1e-6);
  const garageCars = L.floors.flatMap((f) => f.rooms).filter((r) => r.type === "garaj").reduce((s, r) => {
    const m = /(\d+)\s*(araç|araba|otomobil)/i.exec(r.name);
    const a = r.rect.w * r.rect.h;
    return s + (m ? +m[1] : apartment ? Math.floor(a / 20) : Math.max(1, Math.floor(a / 15)));
  }, 0);
  const parkingHave = garageCars + L.parking.reduce((s, q) => s + q.cars, 0);
  if (nonResidential && !shops.length) add({ rule: "otopark", severity: "oneri", ref: refO, text: "Büro / işyeri otopark ihtiyacı belediyenin otopark yönetmeliğindeki alan oranına göre hesaplanır; açık ya da kapalı otopark ekleyin." });
  else if (parkingHave >= parkingNeed) passed.push("otopark");
  else {
    const detail = apartment ? `${dwellings} daire${shops.length ? ` + ${shops.length} dükkân` : ""}` : "konut";
    add({ rule: "otopark", severity: "uyari", ref: refO, text: `Otopark: ${detail} için en az ${parkingNeed} araç gerekir, programda ${parkingHave}. Parselde çözülemezse otopark bedeli ödenir; belediye yönetmeliği daha fazlasını isteyebilir.` });
  }
  // açık otopark yerleri parsele sığıyor mu (2,50 × 5,00 m; girişin önü ve havuz boş)
  if (L.parking.length && program.site?.width) {
    const pf = parkingFit(program, L);
    if (pf.unplaced > 0) add({ rule: "otopark-yer", severity: "uyari", ref: refO, text: `Açık otoparkta ${pf.unplaced} araç parsele sığmadı (${pf.stalls.length} park yeri çizildi; 2,50 × 5,00 m, giriş önü ve havuz boş bırakıldı). Kapalı otopark ya da bodrum garajı düşünün.` });
    else passed.push("otopark-yer");
  }

  // ---- Yangın kaçışı (BYKHY md. 48 konutlar)
  const refY = "Yangın Yön. md. 48";
  if (!apartment || buildingHeight < 21.5 || (L.stair2 && buildingHeight <= 30.5)) passed.push("kacis-ust");
  else if (L.stair2) add({ rule: "kacis-ust", severity: "uyari", ref: refY, text: `Yapı yüksekliği ≈ ${f2(buildingHeight)} m: planda iki kaçış merdiveni var (ikincisi yangın kapılı, korunumlu). ${buildingHeight > 51.5 ? "51,50 m üstünde ikisi de yangın güvenlik holü ve basınçlandırmalı olmalı, acil durum asansörü gerekir" : "30,50 m üstünde ikisi de korunumlu olmalı, biri yangın güvenlik holü ya da basınçlandırma ister"}; ana merdivene yangın kapısı ve basınçlandırma ekleyin.`, level: firstFloor.level, floor: firstFloor.name, at: stairAt });
  else {
    const lvl = buildingHeight > 51.5 ? "ikisi de yangın güvenlik holü ve basınçlandırmalı iki kaçış merdiveni ve acil durum asansörü"
      : buildingHeight > 30.5 ? "iki korunumlu kaçış merdiveni (biri yangın güvenlik holü ya da basınçlandırmalı)"
      : "en az iki kaçış merdiveni (biri korunumlu)";
    add({ rule: "kacis-ust", severity: "hata", ref: refY, text: `Yapı yüksekliği ≈ ${f2(buildingHeight)} m (21,50 m üstü): her daireden ulaşılan ${lvl} gerekir; planda tek merdiven var.`, level: firstFloor.level, floor: firstFloor.name, at: stairAt });
  }
  // daire içinde en uzak noktadan daire kapısına ≤ 20 m (yürüme yolu yaklaşık: dik açılı mesafe)
  if (apartment) {
    let worst: { d: number; u: string; fl: (typeof L.floors)[number]; r: PlacedRoom } | null = null;
    for (const fl of L.floors) for (const u of fl.units ?? []) {
      if (u.part === "upper") continue;
      const rooms = fl.rooms.filter((r) => r.unit === u.label);
      const door = rooms.find((r) => r.type === "antre") ?? rooms.find((r) => r.type === "hol");
      if (!door) continue;
      const hy = L.hallBand.y, hh = L.hallBand.h;
      const dx = door.rect.x + door.rect.w / 2;
      const dy = door.rect.y >= hy + hh - 0.05 ? door.rect.y : door.rect.y + door.rect.h <= hy + 0.05 ? door.rect.y + door.rect.h : door.rect.y + door.rect.h / 2;
      for (const r of rooms) {
        const fx = Math.abs(r.rect.x - dx) > Math.abs(r.rect.x + r.rect.w - dx) ? r.rect.x : r.rect.x + r.rect.w;
        const fy = Math.abs(r.rect.y - dy) > Math.abs(r.rect.y + r.rect.h - dy) ? r.rect.y : r.rect.y + r.rect.h;
        const d = Math.abs(fx - dx) + Math.abs(fy - dy) - 0.6; // köşeden 30 cm içeride
        if (!worst || d > worst.d) worst = { d, u: u.label, fl, r };
      }
    }
    if (worst && worst.d > 20) add({ rule: "kacis-uzaklik", severity: "uyari", ref: refY, text: `${worst.u} dairesinde ${worst.r.name} köşesinden daire kapısına ≈ ${f1(worst.d)} m; yağmurlama yoksa en çok 20 m olmalı.`, level: worst.fl.level, floor: worst.fl.name, at: { x: worst.r.rect.x + worst.r.rect.w / 2, y: worst.r.rect.y + worst.r.rect.h / 2, r: 1.2 } });
    else passed.push("kacis-uzaklik");
    // 2028'de yürürlüğe girecek yeni yangın yönetmeliği
    add({ rule: "yangin-2028", severity: "oneri", ref: "Yeni Yangın Yön. (RG 27.11.2026)", text: "1 Ocak 2028'den sonra ruhsat alacaksa yeni Binaların Yangından Korunması Hakkında Yönetmelik uygulanır: tek kanatlı kaçış kapısı net 90 cm, kaçış koridoru 120 cm olur." });
  }

  // ---- Ortak merdiven ve kat holü (PAİY md. 31, md. 29)
  if (apartment && L.stair) {
    const hall = firstFloor.rooms.find((r) => r.band === "hall" && r.type === "hol");
    const hallW = hall ? Math.min(hall.rect.w, hall.rect.h) : L.hallBand.h;
    if (hallW < 1.2 - 1e-3) add({ rule: "kat-holu", severity: "hata", ref: "PAİY md. 29", text: `Kat holü genişliği ${f2(hallW)} m; en az 1,20 m olmalı.`, level: firstFloor.level, floor: firstFloor.name, at: stairAt });
    else passed.push("kat-holu");
  }

  return { items, passed, facts: { dwellings, floors: nFloors, buildingHeight, parkingNeed, parkingHave, shelterNeed, shelterHave } };
}
