// Proje denetimi: imar, asgari ölçü, gün ışığı, merdiven, iç mekân, tesisat ve müşteri isteği kontrollerini tek listede toplar.
// Her madde (varsa) plandaki yeriyle gelir; arayüz tıklanınca o katı açıp yeri daireyle işaretler.
import type { BuildingLayout, PlacedRoom } from "./layout";
import type { Program } from "../shared/schema";
import { zoningCheck } from "./zoning";
import { roofInfo } from "./roofplan";
import { energyCheck, U_TARGET } from "./energy";
import { roomChecks } from "./roomcheck";
import { interiorChecks } from "./interior";
import { furnishFloor } from "./furniture";
import { mepPlan, windowArea } from "./mep";
import { legacyStairInfo } from "./stair";
import { regulationChecks, type RegFacts } from "./regulation";
import { permitChecks, regulationOf, type RegulationProfile } from "./permit";

/** hata: yönetmeliğe ya da plana aykırı; uyari: düzeltilmesi gereken; oneri: iyi uygulama, sayılmaz;
 *  eksik: denetim için gereken bilgi (imar durumu, künye) girilmemiş, kontrol yapılmadı */
export type AuditSeverity = "hata" | "uyari" | "oneri" | "eksik";
export type AuditCategory = "İmar" | "Yönetmelik" | "Asgari ölçü" | "Kapı ve korkuluk" | "Çatı ve enerji" | "Gün ışığı" | "Merdiven" | "İç mekân" | "Tesisat" | "Müşteri isteği";
export interface AuditItem {
  id: string;
  severity: AuditSeverity;
  category: AuditCategory;
  text: string;
  /** Kat (level) ve plandaki yer (m) */
  level?: number;
  floor?: string;
  at?: { x: number; y: number; r: number };
  /** Kural kimliği (testler ve filtre için), ör. "siginak-yok" */
  rule?: string;
  /** Mevzuat dayanağı, ör. "PAİY md. 31" */
  ref?: string;
}
export interface AuditResult { items: AuditItem[]; open: number; errors: number; warnings: number; tips: number; missing: number; passed: number; facts?: RegFacts; profile: RegulationProfile }

export const CATEGORIES: AuditCategory[] = ["İmar", "Yönetmelik", "Asgari ölçü", "Kapı ve korkuluk", "Çatı ve enerji", "Merdiven", "Gün ışığı", "Tesisat", "İç mekân", "Müşteri isteği"];

const HABITABLE: PlacedRoom["type"][] = ["salon", "yemek", "ebeveyn", "yatak", "cocuk", "misafir", "calisma", "mutfak"];
const f2 = (v: number) => v.toFixed(2).replace(".", ",");
const roomAt = (r: PlacedRoom) => ({ x: r.rect.x + r.rect.w / 2, y: r.rect.y + r.rect.h / 2, r: Math.max(0.6, Math.min(2.2, Math.max(r.rect.w, r.rect.h) / 2)) });

export function projectAudit(program: Program, L: BuildingLayout, extraRequirements: { text: string; status: string; how?: string }[] = []): AuditResult {
  const items: AuditItem[] = [];
  let passed = 0;
  let n = 0;
  const add = (it: Omit<AuditItem, "id">) => items.push({ ...it, id: `a${n++}` });

  // İmar
  try {
    const z = zoningCheck(program, L);
    for (const c of z.checks) {
      if (c.ok === false) add({ severity: "hata", category: "İmar", rule: "imar", ref: c.ref ?? "İmar durumu", text: `${c.label}: ${c.value} (sınır ${c.limit})${c.note ? `. ${c.note}` : ""}` });
      else if (c.ok) passed++;
      else if (c.ok === null && c.note && c.ref?.includes("md.")) add({ severity: /girilmedi/.test(c.value) ? "eksik" : "oneri", category: "İmar", rule: "kot", ref: c.ref, text: `${c.label}: ${c.value}. ${c.note}` });
    }
  } catch { /* arsa bilgisi eksik */ }

  // Ruhsat denetimi (il yönetmeliği profiline göre): eksik imar bilgisi, asgari mahal ölçüleri, kapı, iç yükseklik, korkuluk
  const prof = regulationOf(program);
  const pc = permitChecks(program, L);
  for (const it of pc.items) {
    const category: AuditCategory = it.category === "İmar" ? "İmar" : it.category === "Asgari ölçü" ? "Asgari ölçü" : it.category === "İç yükseklik" ? "Yönetmelik" : "Kapı ve korkuluk";
    add({ ...it, category });
  }
  passed += pc.passed.length;
  // Çatı (PAİY md. 40) ve ısı yalıtımı (TS 825:2024)
  try {
    const rf = roofInfo(L, program);
    if (rf.type !== "duz") {
      if (rf.ridge > 5 + 1e-6) add({ severity: "hata", category: "Çatı ve enerji", rule: "cati-mahya", ref: "PAİY md. 40/4", text: `Mahya yüksekliği ${rf.ridge.toFixed(2).replace(".", ",")} m: en çok 5,00 m olabilir.` });
      else passed++;
      if (/biti[şs]ik/i.test(program.zoning?.order ?? "") && rf.type === "kirma") add({ severity: "oneri", category: "Çatı ve enerji", rule: "cati-nizam", ref: "PAİY md. 40/4", text: "İki taraftan bitişik binalarda çatı ön ve arka cepheye akıntılı beşik çatı varsayılarak belirlenir; kırma çatı yerine beşik çatı düşünün." });
    } else if (L.roofHeight < 1.1 - 1e-6) add({ severity: "oneri", category: "Çatı ve enerji", rule: "cati-parapet", ref: "PAİY md. 40/6", text: `Teras çatı parapeti ${L.roofHeight.toFixed(2).replace(".", ",")} m: teras kullanıma açıksa 1,10 m parapet ya da korkuluk zorunludur.` });
    const en = energyCheck(program, L);
    if (en.zone == null) add({ severity: "eksik", category: "Çatı ve enerji", rule: "ts825-bolge", ref: "TS 825:2024", text: "TS 825 iklim bölgesi bulunamadı: künyeye ili girin ya da İmar sekmesinden bölgeyi seçin; ısı yalıtımı kalınlıkları 3. bölgeye göre önerildi." });
    const ins = en.elements.filter((e) => e.insulation).map((e) => `${e.name.toLocaleLowerCase("tr")} ${e.insulation!.cm} cm`);
    add({ severity: "oneri", category: "Çatı ve enerji", rule: "ts825", ref: "TS 825:2024 · MHGM-2025/1", text: `${en.zone ?? 3}. iklim bölgesi (U duvar ≤ ${U_TARGET[en.zone ?? 3].wall.toFixed(2).replace(".", ",")}): en az ${ins.join(", ")} yalıtım (λ ≤ 0,035–0,040) ve Uw ≤ 1,8 doğrama gerekir. Kesin hesap ısı yalıtım projesinde yapılır.` });
    for (const n of en.notes.slice(0, 1)) add({ severity: "oneri", category: "Çatı ve enerji", rule: "enerji", ref: "Binalarda Enerji Performansı Yön.", text: n });
  } catch { /* çatı / enerji hesabı yapılamadı */ }
  // programdan sapma (müşterinin istediği alan)
  for (const iss of roomChecks(L, prof)) {
    if (!iss.soft && !/Diğer oda|Giriş holü/.test(iss.message)) continue; // yönetmelik maddeleri yukarıda, madde numarasıyla
    const fl = L.floors.find((f) => f.name === iss.floor);
    const r = fl?.rooms.find((q) => q.id === iss.roomId);
    add({ severity: iss.soft ? "oneri" : "uyari", category: iss.soft ? "Müşteri isteği" : "Asgari ölçü", text: `${iss.room}: ${iss.message}`, level: fl?.level, floor: fl?.name, at: r ? roomAt(r) : undefined });
  }

  // Gün ışığı: yaşama mekânında pencere alanı ≥ taban alanının 1/8'i
  for (const fl of L.floors) for (const r of fl.rooms) {
    if (r.void || !HABITABLE.includes(r.type)) continue;
    const a = r.rect.w * r.rect.h, w = windowArea(fl, r);
    const name = r.unit ? `${r.unit} · ${r.name}` : r.name;
    if (w <= 0) add({ severity: r.type === "mutfak" ? "uyari" : "hata", category: "Gün ışığı", text: `${name} penceresiz.`, level: fl.level, floor: fl.name, at: roomAt(r) });
    else if (w < a / 8 - 0.01) add({ severity: "uyari", category: "Gün ışığı", text: `${name}: pencere ${f2(w)} m², taban alanının 1/8'i (${f2(a / 8)} m²) altında.`, level: fl.level, floor: fl.name, at: roomAt(r) });
    else passed++;
  }

  // Merdiven (PAİY md. 31): ortak merdivende kol ve sahanlık ≥ 1,20 m, bağımsız bölüm içinde ≥ 1,00 m;
  // rıht asansörsüz binada ≤ 16 cm, asansörlüde ≤ 18 cm; basamak 2a + b = 60–64 cm ve ≥ 27 cm
  if (L.stair) {
    const s = L.stairInfo ?? legacyStairInfo(L.stair, L.H);
    const fl = L.floors.find((f) => f.level >= 0) ?? L.floors[0];
    const at = { x: L.stair.x + L.stair.w / 2, y: L.stair.y + L.stair.h / 2, r: Math.max(L.stair.w, L.stair.h) / 2 };
    const step = 2 * s.riser + s.tread;
    const common = !!L.apartment;
    const ps = prof.stair;
    const minW = common ? ps.common : ps.inside;
    const ref = prof.art.stair;
    const m = { category: "Merdiven" as const, level: fl.level, floor: fl.name, at, ref };
    const maxRiser = common && !L.elevator ? ps.riserNoLift : ps.riserLift;
    if (s.riser > maxRiser + 1e-3) add({ ...m, severity: "hata", rule: "merdiven-riht", text: `Rıht ${f2(s.riser * 100)} cm; ${common && !L.elevator ? "asansörsüz binada" : ""} en çok ${Math.round(maxRiser * 100)} cm olmalı.`.replace(";  en", "; en") });
    else passed++;
    if (!common && !L.elevator && s.riser > ps.riserNoLift + 1e-3) add({ ...m, severity: "oneri", rule: "merdiven-riht", text: `Rıht ${f2(s.riser * 100)} cm. ${prof.short} asansörsüz binalarda ${f2(ps.riserNoLift * 100)} cm'yi esas alır; bağımsız bölüm içi merdivende belediyenin yorumunu doğrulayın.` });
    if (s.tread < ps.treadMin - 1e-3) add({ ...m, severity: "hata", rule: "merdiven-basamak", text: `Basamak genişliği ${f2(s.tread * 100)} cm; en az ${Math.round(ps.treadMin * 100)} cm olmalı.` });
    else passed++;
    if (step < ps.stepMin - 1e-3 || step > ps.stepMax + 1e-3) add({ ...m, severity: "uyari", rule: "merdiven-adim", text: `Adım ölçüsü ${ps.formula} = ${Math.round(step * 100)} cm; ${Math.round(ps.stepMin * 100)}–${Math.round(ps.stepMax * 100)} cm arasında olmalı.` });
    else passed++;
    if (s.flightW < minW - 1e-3) add({ ...m, severity: "hata", rule: "merdiven-kol", text: `Merdiven kol genişliği ${f2(s.flightW)} m; ${common ? "ortak merdivende" : "konut içinde"} en az ${f2(minW)} m.` });
    else passed++;
    if (common && s.landing < 1.2 - 1e-3) add({ ...m, severity: "hata", rule: "merdiven-sahanlik", text: `Sahanlık ${f2(s.landing)} m; ortak merdivende en az 1,20 m olmalı.` });
    else if (common) passed++;
  }

  // Yönetmelik: asansör, sığınak, otopark, yangın kaçışı, kat holü
  const reg = regulationChecks(program, L);
  for (const it of reg.items) add({ ...it, category: "Yönetmelik" });
  passed += reg.passed.length;

  // Tesisat: tek katta kalan şaftlar, penceresiz ıslak hacim
  const mp = mepPlan(L);
  const wetFloors = L.floors.filter((f) => f.rooms.some((r) => r.type === "banyo" || r.type === "wc")).length;
  for (const s of mp.shafts) {
    if (s.kitchen || s.levels.length > 1 || wetFloors < 2) { passed++; continue; }
    const fl = L.floors.find((f) => f.level === s.levels[0])!;
    add({ severity: "oneri", category: "Tesisat", text: `${s.label} tek katta kalıyor (${fl.name}): üstünde ya da altında ıslak hacim yok, pis su tavandan yatayda taşınacak.`, level: fl.level, floor: fl.name, at: { x: s.rect.x + s.rect.w / 2, y: s.rect.y + s.rect.h / 2, r: 0.6 } });
  }
  for (const fl of L.floors) for (const r of fl.rooms) {
    if ((r.type !== "banyo" && r.type !== "wc") || windowArea(fl, r) > 0) continue;
    add({ severity: "oneri", category: "Tesisat", text: `${r.unit ? `${r.unit} · ` : ""}${r.name} penceresiz: şafttan mekanik havalandırma gerekir.`, level: fl.level, floor: fl.name, at: roomAt(r) });
  }

  // İç mekân (mobilya önü geçiş, kapı kanadı vb.)
  for (const fl of L.floors) {
    const furn = furnishFloor(fl);
    for (const iss of interiorChecks(fl, furn)) {
      const r = fl.rooms.find((q) => q.id === iss.roomId);
      const it = furn.find((q) => q.id === iss.itemId);
      const at = it ? { x: it.x + it.w / 2, y: it.y + it.h / 2, r: Math.max(0.5, Math.max(it.w, it.h) / 2 + 0.2) } : r ? roomAt(r) : undefined;
      add({ severity: iss.level === "uyari" ? "uyari" : "oneri", category: "İç mekân", text: `${iss.room}: ${iss.message}`, level: fl.level, floor: fl.name, at });
    }
  }

  // Müşteri istekleri (not, form, görsel)
  for (const r of [...extraRequirements, ...(program.requirements ?? [])]) {
    if (r.status === "karsilandi") { passed++; continue; }
    add({ severity: r.status === "karsilanmadi" ? "uyari" : "oneri", category: "Müşteri isteği", text: `${r.text}${r.how ? ` (${r.how})` : ""}` });
  }

  // Apartmanda aynı tip dairelerde tekrarlanan madde tek satırda toplanır: "D1–D18 (18 daire) · Mutfak: ..."
  const grouped: AuditItem[] = [];
  const byKey = new Map<string, { first: AuditItem; units: string[] }>();
  for (const it of items) {
    const m = /^(D\d+) · (.*)$/.exec(it.text);
    if (!m) { grouped.push(it); continue; }
    const key = `${it.severity}|${it.category}|${m[2]}`;
    const g = byKey.get(key);
    if (g) { g.units.push(m[1]); continue; }
    const first = { ...it };
    byKey.set(key, { first, units: [m[1]] });
    grouped.push(first);
  }
  for (const { first, units } of byKey.values()) {
    if (units.length < 2) continue;
    const rest = first.text.replace(/^D\d+ · /, "");
    const span = units.length > 3 ? `${units[0]}–${units[units.length - 1]}` : units.join(", ");
    first.text = `${span} (${units.length} daire) · ${rest}`;
  }
  items.length = 0;
  items.push(...grouped);

  const errors = items.filter((i) => i.severity === "hata").length;
  const warnings = items.filter((i) => i.severity === "uyari").length;
  const missing = items.filter((i) => i.severity === "eksik").length;
  const tips = items.length - errors - warnings - missing;
  return { items, open: errors + warnings, errors, warnings, tips, missing, passed, facts: reg.facts, profile: prof };
}
