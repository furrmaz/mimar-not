// Ruhsat seti: paftaların ruhsat sırası ve numaraları (MIM-00 kapak … MIM-xx çizelgeler), imar özeti ve alan
// hesabı paftaları. Ekranda, PDF'te ve DXF'te aynı numaralar kullanılır.
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "./layout";
import { zoningCheck, DEFAULT_SETBACKS } from "./zoning";
import { areaTable } from "./roomcheck";
import { tableSVG } from "./schedules";
import { permitInfo, parcelLabel } from "./permit";
import { FACADE_NAMES, planSVG, sectionSVG, elevationSVG, sitePlanSVG, withSheetNo, type Facade } from "./svg";
import { DETAILS, detailSVG } from "./details";
import { roomScheduleSVG, openingScheduleSVG } from "./schedules";
import { roofPlanSVG } from "./roofplan";
import { energyCheck } from "./energy";
import { kotText } from "./kot";

const n2 = (v: number) => v.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lim = (v: number | null | undefined, unit = "") => (v == null ? "EKSİK" : `${n2(v)}${unit}`);

/** İmar özeti paftası: parsel künyesi, imar değerleri ve projenin karşılığı */
export function imarSummarySVG(L: BuildingLayout, p: Program): string {
  const z = zoningCheck(p, L);
  const k = permitInfo(p);
  const zo = p.zoning;
  const row = (label: string, limit: string, value: string, ok: boolean | null, ref: string) => [label, limit, value, ok == null ? "EKSİK" : ok ? "Uygun" : "Aşıyor", ref];
  const c = (label: string) => z.checks.find((q) => q.label === label);
  const rows: string[][] = [
    ["Yer", parcelLabel(p) || "EKSİK", "", "", "Tapu / imar durumu"],
    ["Proje kodu", k.projectCode || "—", "", "", "Dijital Proje Yön. EK-1"],
    ["Uygulanan yönetmelik", k.regulation.name, "", "", "PAİY md. 69"],
    ["Yapı nizamı", zo?.order || "—", "", "", "İmar durumu"],
    ["Parsel alanı", `${n2(z.siteArea)} m²`, z.parcel?.custom ? `${z.parcel.poly.length} köşeli parsel${z.parcel.corner ? ", köşe başı" : ""}` : `${n2(p.site.width)} × ${n2(p.site.depth)} m${z.parcel?.corner ? ", köşe başı" : ""}`, null, "Tapu"],
  ].map((r) => r.map(String));
  rows[4][3] = "";
  const t = c("TAKS"), ka = c("KAKS (emsal)"), fl = c("Kat adedi"), h = c("Bina yüksekliği");
  rows.push(row("TAKS", lim(zo?.taks), `${t?.value ?? "—"} (${n2(z.footprintArea)} m² taban)`, t?.ok ?? null, t?.ref ?? ""));
  rows.push(row("KAKS / emsal", lim(zo?.kaks), `${ka?.value ?? "—"} (${n2(z.grossTotal)} m² emsale giren)`, ka?.ok ?? null, ka?.ref ?? ""));
  rows.push(row("Kat adedi", zo?.maxFloors == null ? "EKSİK" : String(zo.maxFloors), fl?.value ?? "—", fl?.ok ?? null, fl?.ref ?? ""));
  rows.push(row("Bina yüksekliği", lim(zo?.hmax, " m"), h?.value ?? "—", h?.ok ?? null, h?.ref ?? ""));
  for (const [lab, key, def] of [["Ön bahçe mesafesi", "frontSetback", DEFAULT_SETBACKS.front], ["Yan bahçe mesafesi", "sideSetback", DEFAULT_SETBACKS.side], ["Arka bahçe mesafesi", "rearSetback", DEFAULT_SETBACKS.rear]] as const) {
    const q = c(lab);
    const v = zo?.[key];
    rows.push([lab, (q?.limit && q.limit !== "—" ? q.limit.replace(/^≥ /, "") : `${n2(v ?? def)} m`) + (v == null ? " (PAİY varsayılanı)" : ""), q?.value ?? "—", q?.ok == null ? "EKSİK" : q.ok ? "Uygun" : "Aşıyor", q?.ref ?? ""]);
  }
  if (z.kot) {
    const k2 = z.kot;
    rows.push(["Kotlandırma", k2.methodText, `±0.00 = ${k2.zeroAbs != null ? n2(k2.zeroAbs) : `yol + ${n2(-k2.road)} m`}`, "", "PAİY md. 10–12"]);
    rows.push(["Kot alınan nokta", k2.roadAbs != null ? `yol ${n2(k2.roadAbs)}` : "EKSİK (kot belgesi)", `${kotText(k2.kotPoint, k2)} · subasman ${n2(k2.subasman)} m`, k2.subasman <= 1.2 ? "Uygun" : "Aşıyor", "PAİY md. 9/1-c, 11"]);
  }
  for (const n of (zo?.planNotes ?? []).slice(0, 8)) rows.push(["Plan notu", n, "", "", "İmar durumu"]);
  return tableSVG(`${p.projectName} — İmar durumu özeti`, "İmar durumu belgesindeki değerler ve projenin karşılığı · EKSİK: belgeden girilmedi, denetlenmedi",
    [{ label: "Konu", w: 1.6 }, { label: "İmar durumu", w: 2.8 }, { label: "Proje", w: 2.4 }, { label: "Durum", w: 0.8, align: "middle" }, { label: "Dayanak", w: 1.8 }],
    rows, { title: "İmar durumu özeti", no: "MIM-02" });
}

/** Alan tabloları: kat kat net / brüt alan, açık alanlar, emsal hesabı */
export function areaCalcSVG(L: BuildingLayout, p: Program): string {
  const { rows, total } = areaTable(L);
  const z = zoningCheck(p, L);
  const body = rows.map((r) => [r.floor, String(r.rooms), n2(r.net), n2(r.gross), n2(r.outdoor)]);
  body.push(["Toplam", String(total.rooms), n2(total.net), n2(total.gross), n2(total.outdoor)]);
  body.push(["", "", "", "", ""]);
  body.push(["Emsale giren alan (bodrum hariç)", "", "", n2(z.grossTotal), ""]);
  body.push(["Taban oturumu", "", "", n2(z.footprintArea), ""]);
  body.push(["Parsel alanı", "", "", n2(z.siteArea), ""]);
  return tableSVG(`${p.projectName} — Alan tabloları`, "m² · brüt alan dış duvar yüzünden; açık alanlar balkon, teras ve sundurma · emsal dışı alanlar (PAİY md. 22) sadeleştirilmiştir",
    [{ label: "Kat", w: 2.4 }, { label: "Mahal sayısı", w: 1, align: "end" }, { label: "Net alan", w: 1.2, align: "end" }, { label: "Brüt alan", w: 1.2, align: "end" }, { label: "Açık alan", w: 1.2, align: "end" }],
    body, { title: "Alan tabloları", no: "MIM-xx" });
}

/** Isı yalıtımı özeti (TS 825:2024): iklim bölgesi, hedef U değerleri, önerilen kesitler ve yalıtım kalınlıkları */
export function energySVG(L: BuildingLayout, p: Program): string {
  const e = energyCheck(p, L);
  const n3 = (v: number) => v.toFixed(2).replace(".", ",");
  const rows = e.elements.map((q) => [q.name, n2(q.area), `≤ ${n3(q.target)}`, n3(q.u), q.u <= q.target + 1e-6 ? "Uygun" : "Aşıyor", q.layers]);
  rows.push(["Ortalama (alan ağırlıklı)", n2(e.totalArea), "", n3(e.meanU), "", `pencere / dış duvar oranı %${(e.glazingRatio * 100).toFixed(0)}`]);
  for (const n of e.notes) rows.push(["Not", "", "", "", "", n]);
  const zt = e.zone == null ? "iklim bölgesi EKSİK (3. bölgeye göre)" : `${e.zone}. iklim bölgesi (${e.source === "elle" ? "elle seçildi" : e.source === "ilce" ? "ilçeden" : "ilden"})`;
  return tableSVG(`${p.projectName} — Isı yalıtımı özeti (TS 825:2024)`, `${zt} · U: W/m²K · avan proje ön hesabıdır; kesin hesap ve Enerji Kimlik Belgesi ısı yalıtım projesinde`,
    [{ label: "Yapı bileşeni", w: 2 }, { label: "Alan m²", w: 0.8, align: "end" }, { label: "Hedef U", w: 0.8, align: "end" }, { label: "Hesap U", w: 0.8, align: "end" }, { label: "Durum", w: 0.7, align: "middle" }, { label: "Önerilen kesit", w: 4.6 }],
    rows, { title: "Isı yalıtımı özeti", no: "MIM-xx" });
}

export interface PermitSheet { no: string; title: string; svg: string }

/** Ruhsat sırasıyla paftalar. Kapak (MIM-00) arayüzde HTML olarak basılır; listede başlığıyla yer alır. */
export function permitSheets(L: BuildingLayout, p: Program): PermitSheet[] {
  const list: { title: string; make: () => string }[] = [
    { title: "Vaziyet planı", make: () => sitePlanSVG(L, p) },
    { title: "İmar durumu özeti", make: () => imarSummarySVG(L, p) },
    ...L.floors.map((f) => ({ title: `${f.name} planı`, make: () => planSVG(L, f, p) })),
    { title: "Çatı planı", make: () => roofPlanSVG(L, p) },
    { title: "A-A kesiti", make: () => sectionSVG(L, p) },
    ...(Object.keys(FACADE_NAMES) as Facade[]).map((f) => ({ title: FACADE_NAMES[f], make: () => elevationSVG(L, p, f) })),
    ...DETAILS.filter((d) => d.id !== "parapet" || L.roof === "duz").map((d) => ({ title: d.name, make: () => detailSVG(d.id, p, L) })),
    { title: "Doğrama çizelgesi", make: () => openingScheduleSVG(L, p) },
    { title: "Mahal listesi", make: () => roomScheduleSVG(L, p) },
    { title: "Alan tabloları", make: () => areaCalcSVG(L, p) },
    { title: "Isı yalıtımı özeti", make: () => energySVG(L, p) },
  ];
  return list.map((s, i) => {
    const no = `MIM-${String(i + 1).padStart(2, "0")}`;
    return { no, title: s.title, svg: withSheetNo(no, s.make) };
  });
}
