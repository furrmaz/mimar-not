// Excel metraj: metraj ve keşif (formüllü), mahal listesi, doğrama listesi, alan tabloları ve ısı yalıtımı özeti.
// Birim fiyatlar ofisin Maliyet sekmesindeki fiyatlarıdır; Excel'de değiştirince tutarlar yeniden hesaplanır.
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "./layout";
import { costReport, type CostBlock, type CostSettings } from "./costreport";
import { roomSchedule, openingSchedule } from "./schedules";
import { areaTable } from "./roomcheck";
import { energyCheck } from "./energy";
import { zoningCheck } from "./zoning";
import { parcelLabel } from "./permit";
import { buildXlsx, type Cell, type Sheet } from "./xlsx";

const r2 = (v: number) => Math.round(v * 100) / 100;

export function metrajWorkbook(p: Program, L: BuildingLayout, blocks: CostBlock[], s: CostSettings): Uint8Array {
  const rep = costReport(blocks, s);
  const date = new Date().toLocaleDateString("tr-TR");
  // 1) Metraj ve keşif
  const m: Cell[][] = [
    [{ v: `${p.projectName} — Metraj ve keşif özeti`, style: "title" }],
    [`${parcelLabel(p) || "Parsel girilmedi"} · ${date} · birim fiyatlar ${rep.priceDate}, KDV hariç · avan proje metrajıdır (± %10–15)`],
    [],
    ["Sıra", "Grup", "İş kalemi", "Miktar", "Birim", "Birim fiyat", "Tutar", "Açıklama"].map((v) => ({ v, style: "head" as const })),
  ];
  const first = m.length + 1; // Excel satır no (1 tabanlı)
  let k = 0;
  const groupRows: number[] = [];
  for (const g of rep.groups) {
    const start = m.length + 2;
    for (const i of rep.items.filter((q) => q.group === g.group)) {
      k++;
      const row = m.length + 1;
      m.push([k, g.group, i.name, r2(i.qty), i.unit, { v: i.price, style: "money" }, { f: `D${row}*F${row}`, v: r2(i.qty * i.price), style: "money" }, i.note ?? ""]);
    }
    const end = m.length;
    m.push([null, null, { v: `${g.group} toplamı`, style: "bold" }, null, null, null, { f: `SUM(G${start}:G${end})`, v: r2(g.total), style: "boldmoney" }]);
    groupRows.push(m.length);
  }
  void first;
  const sub = m.length + 1;
  m.push([null, null, { v: "Ara toplam", style: "bold" }, null, null, null, { f: groupRows.map((r) => `G${r}`).join("+"), v: r2(rep.subtotal), style: "boldmoney" }]);
  m.push([null, null, "Öngörülmeyen + genel gider", { v: s.contingency, style: "num" }, "oran", null, { f: `G${sub}*D${sub + 1}`, v: r2(rep.contingency), style: "money" }]);
  m.push([null, null, { v: "Toplam (KDV hariç)", style: "bold" }, null, null, null, { f: `G${sub}+G${sub + 1}`, v: r2(rep.total), style: "boldmoney" }]);
  m.push([null, null, "KDV", { v: 0.2, style: "num" }, "oran", null, { f: `G${sub + 2}*D${sub + 3}`, v: r2(rep.total * 0.2), style: "money" }]);
  m.push([null, null, { v: "Genel toplam (KDV dahil)", style: "bold" }, null, null, null, { f: `G${sub + 2}+G${sub + 3}`, v: r2(rep.total * 1.2), style: "boldmoney" }]);
  m.push([]);
  m.push([null, null, `Bakanlık 2026 ${rep.ministry.cls} sınıfı resmî birim maliyet: ${rep.ministry.unit.toLocaleString("tr-TR")} ₺/m² × ${r2(rep.costArea)} m²`, null, null, null, { v: r2(rep.ministry.total), style: "money" }]);

  // 2) Mahal listesi
  const rooms = roomSchedule(L);
  const ml: Cell[][] = [
    [{ v: `${p.projectName} — Mahal listesi`, style: "title" }], [],
    ["No", "Kat", "Mahal", "Net alan (m²)", "Çevre (m)", "Yükseklik (m)", "Döşeme", "Duvar", "Tavan", "Süpürgelik", "Gün ışığı"].map((v) => ({ v, style: "head" as const })),
    ...rooms.map((r) => [r.code, r.floor, r.name, r2(r.area), r2(r.perimeter), r2(r.height), r.floorFinish, r.wallFinish, r.ceiling, r.skirting, r.light] as Cell[]),
  ];
  ml.push([null, null, { v: "Toplam", style: "bold" }, { f: `SUM(D4:D${ml.length})`, v: r2(rooms.reduce((a, r) => a + r.area, 0)), style: "boldnum" }]);

  // 3) Doğrama listesi
  const ops = openingSchedule(L, p);
  const dl: Cell[][] = [
    [{ v: `${p.projectName} — Kapı ve pencere listesi`, style: "title" }],
    ["Kapılar net geçiş genişliği (PAİY md. 39), pencereler kaba boşluk ölçüsüdür."],
    ["Kod", "Tür", "Genişlik (m)", "Yükseklik (m)", "Denizlik (m)", "Adet", "Toplam alan (m²)", "Katlar", "Özellik"].map((v) => ({ v, style: "head" as const })),
    ...ops.map((o, i) => { const row = i + 4; return [o.code, o.kind, r2(o.width), r2(o.height), r2(o.sill), o.count, { f: `C${row}*D${row}*F${row}`, v: r2(o.width * o.height * o.count) }, o.floors, o.spec] as Cell[]; }),
  ];

  // 4) Alan tabloları ve imar
  const at = areaTable(L);
  const z = zoningCheck(p, L);
  const al: Cell[][] = [
    [{ v: `${p.projectName} — Alan tabloları`, style: "title" }], [],
    ["Kat", "Mahal sayısı", "Net alan (m²)", "Brüt alan (m²)", "Açık alan (m²)"].map((v) => ({ v, style: "head" as const })),
    ...at.rows.map((r) => [r.floor, r.rooms, r2(r.net), r2(r.gross), r2(r.outdoor)] as Cell[]),
  ];
  const last = al.length;
  al.push([{ v: "Toplam", style: "bold" }, { f: `SUM(B4:B${last})`, v: at.total.rooms, style: "boldnum" }, { f: `SUM(C4:C${last})`, v: r2(at.total.net), style: "boldnum" }, { f: `SUM(D4:D${last})`, v: r2(at.total.gross), style: "boldnum" }, { f: `SUM(E4:E${last})`, v: r2(at.total.outdoor), style: "boldnum" }]);
  al.push([]);
  al.push(["Parsel alanı", null, null, r2(z.siteArea)]);
  al.push(["Taban oturumu", null, null, r2(z.footprintArea)]);
  al.push(["Emsale giren alan", null, null, r2(z.grossTotal)]);
  al.push(["TAKS", null, null, { f: `D${al.length - 1}/D${al.length - 2}`, v: r2(z.taks) }]);
  al.push(["KAKS (emsal)", null, null, { f: `D${al.length - 1}/D${al.length - 3}`, v: r2(z.kaks) }]);

  // 5) Isı yalıtımı (TS 825:2024)
  const e = energyCheck(p, L);
  const el: Cell[][] = [
    [{ v: `${p.projectName} — Isı yalıtımı özeti (TS 825:2024)`, style: "title" }],
    [e.zone == null ? "İklim bölgesi girilmedi (3. bölgeye göre)" : `${e.zone}. iklim bölgesi`],
    ["Yapı bileşeni", "Alan (m²)", "Hedef U (W/m²K)", "Hesap U (W/m²K)", "Yalıtım", "Kalınlık (cm)", "Kesit"].map((v) => ({ v, style: "head" as const })),
    ...e.elements.map((q) => [q.name, r2(q.area), q.target, r2(q.u), q.insulation?.name ?? "", q.insulation?.cm ?? null, q.layers] as Cell[]),
    [],
    ...e.notes.map((n) => [n] as Cell[]),
  ];

  const sheets: Sheet[] = [
    { name: "Metraj ve keşif", rows: m, widths: [6, 16, 44, 12, 8, 14, 16, 40], freeze: 4 },
    { name: "Mahal listesi", rows: ml, widths: [8, 18, 22, 12, 10, 12, 30, 26, 24, 14, 12], freeze: 3 },
    { name: "Doğrama", rows: dl, widths: [8, 18, 12, 12, 12, 8, 14, 22, 50], freeze: 3 },
    { name: "Alanlar", rows: al, widths: [26, 14, 14, 14, 14] },
    { name: "Isı yalıtımı", rows: el, widths: [44, 10, 14, 14, 28, 12, 90] },
  ];
  return buildXlsx(sheets, { title: `${p.projectName} metraj` });
}
