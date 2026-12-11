// Proje denetimi: imar, asgari ölçü, gün ışığı, merdiven, iç mekân, tesisat ve müşteri isteği kontrollerini tek listede toplar.
// Her madde (varsa) plandaki yeriyle gelir; arayüz tıklanınca o katı açıp yeri daireyle işaretler.
import type { BuildingLayout, PlacedRoom } from "./layout";
import type { Program } from "../shared/schema";
import { zoningCheck } from "./zoning";
import { roomChecks } from "./roomcheck";
import { interiorChecks } from "./interior";
import { furnishFloor } from "./furniture";
import { mepPlan, windowArea } from "./mep";
import { legacyStairInfo } from "./stair";

/** hata: yönetmeliğe ya da plana aykırı; uyari: düzeltilmesi gereken; oneri: iyi uygulama, sayılmaz */
export type AuditSeverity = "hata" | "uyari" | "oneri";
export type AuditCategory = "İmar" | "Asgari ölçü" | "Gün ışığı" | "Merdiven" | "İç mekân" | "Tesisat" | "Müşteri isteği";
export interface AuditItem {
  id: string;
  severity: AuditSeverity;
  category: AuditCategory;
  text: string;
  /** Kat (level) ve plandaki yer (m) */
  level?: number;
  floor?: string;
  at?: { x: number; y: number; r: number };
}
export interface AuditResult { items: AuditItem[]; open: number; errors: number; warnings: number; tips: number; passed: number }

export const CATEGORIES: AuditCategory[] = ["İmar", "Asgari ölçü", "Gün ışığı", "Merdiven", "Tesisat", "İç mekân", "Müşteri isteği"];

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
      if (c.ok === false) add({ severity: "hata", category: "İmar", text: `${c.label}: ${c.value} (sınır ${c.limit})` });
      else if (c.ok) passed++;
    }
  } catch { /* arsa bilgisi eksik */ }

  // Asgari ölçüler (PAİY md. 29) ve programdan sapma
  for (const iss of roomChecks(L)) {
    const fl = L.floors.find((f) => f.name === iss.floor);
    const r = fl?.rooms.find((q) => q.id === iss.roomId);
    add({ severity: iss.soft ? "oneri" : "hata", category: iss.soft ? "Müşteri isteği" : "Asgari ölçü", text: `${iss.room}: ${iss.message}`, level: fl?.level, floor: fl?.name, at: r ? roomAt(r) : undefined });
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

  // Merdiven: rıht ≤ 18 cm, 2r + b = 60–65 cm, kol genişliği (konutta 1,00 m; ortak merdivende 1,20 m)
  if (L.stair) {
    const s = L.stairInfo ?? legacyStairInfo(L.stair, L.H);
    const fl = L.floors[0];
    const at = { x: L.stair.x + L.stair.w / 2, y: L.stair.y + L.stair.h / 2, r: Math.max(L.stair.w, L.stair.h) / 2 };
    const step = 2 * s.riser + s.tread;
    const minW = L.apartment ? 1.2 : 1.0;
    if (s.riser > 0.18 + 1e-3) add({ severity: "hata", category: "Merdiven", text: `Rıht ${Math.round(s.riser * 100)} cm; en çok 18 cm olmalı.`, level: fl.level, floor: fl.name, at });
    else passed++;
    if (step < 0.6 - 1e-3 || step > 0.65 + 1e-3) add({ severity: "uyari", category: "Merdiven", text: `Adım ölçüsü 2r + b = ${Math.round(step * 100)} cm; 60–65 cm arası rahattır.`, level: fl.level, floor: fl.name, at });
    else passed++;
    if (s.flightW < minW - 1e-3) add({ severity: "hata", category: "Merdiven", text: `Merdiven kol genişliği ${f2(s.flightW)} m; ${L.apartment ? "ortak merdivende" : "konutta"} en az ${f2(minW)} m.`, level: fl.level, floor: fl.name, at });
    else passed++;
  }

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

  const errors = items.filter((i) => i.severity === "hata").length;
  const warnings = items.filter((i) => i.severity === "uyari").length;
  const tips = items.length - errors - warnings;
  return { items, open: errors + warnings, errors, warnings, tips, passed };
}
