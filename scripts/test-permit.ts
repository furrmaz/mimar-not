// Ruhsat denetimi ve ruhsat seti: yönetmelik profili, asgari ölçüler, kapı, iç yükseklik, EKSİK bilgi, imar zarfı,
// imar belgesi okuma sonucunun uygulanması, numaralı paftalar, EK-4 DXF katmanları ve IFC içeriği.
import { buildLayout } from "../src/geometry/layout";
import { projectAudit } from "../src/geometry/audit";
import { permitChecks, regulationOf, PROFILES, envelopeOverflow } from "../src/geometry/permit";
import { zoningCheck } from "../src/geometry/zoning";
import { permitSheets } from "../src/geometry/permitsheets";
import { buildIFC } from "../src/geometry/ifc";
import { buildDXF } from "../src/geometry/dxf";
import { applyZoningRead, ZoningReadSchema, type ZoningRead } from "../src/shared/zoningdoc";
import { SAMPLE_PROGRAM } from "../src/sample";
import { SITE_PROGRAM } from "../src/sample-site";
import { blockView } from "../src/geometry/blocks";
import { VILLA_PROGRAM } from "./fixture-villa-yol-alti";
import type { Program } from "../src/shared/schema";

let failures = 0;
const ok = (c: boolean, msg: string) => { if (!c) failures++; console.log(`  ${c ? "✓" : "✗"} ${msg}`); };
const clone = (p: Program) => structuredClone(p);

// ---- Profil seçimi
const ist = clone(SAMPLE_PROGRAM); ist.site.il = "İstanbul";
const ank = clone(SAMPLE_PROGRAM); ank.site.il = "ANKARA";
const koc = clone(SAMPLE_PROGRAM); koc.site.il = "Kocaeli";
ok(regulationOf(ist).id === "istanbul" && regulationOf(ank).id === "ankara" && regulationOf(koc).id === "paiy", "il → yönetmelik profili (İstanbul, Ankara, diğer → PAİY)");
const sel = clone(koc); sel.zoning = { ...sel.zoning, regulation: "izmir" };
ok(regulationOf(sel).id === "izmir", "elle seçilen yönetmelik ilden önce gelir");
ok(PROFILES.istanbul.rooms.yatak.area === 8 && PROFILES.paiy.rooms.yatak.area === 9 && PROFILES.ankara.rooms.mutfak.area === 4, "profil tabloları (İİY yatak 8 m², AİY mutfak 4 m²)");

// ---- Örnek projeler: kapı ve iç yükseklik maddeleri, madde numarası
for (const [name, p] of [["örnek", SAMPLE_PROGRAM], ["apartman bloğu", blockView(SITE_PROGRAM, 0)], ["villa", VILLA_PROGRAM]] as [string, Program][]) {
  const L = buildLayout(p);
  const pc = permitChecks(p, L);
  ok(pc.items.every((i) => i.ref && i.text), `${name}: her ruhsat maddesinin dayanağı var`);
  ok(!pc.items.some((i) => i.rule === "kapi-genislik" && /Oda kapısı|Islak hacim/.test(i.text)), `${name}: oda ve ıslak hacim kapıları net ≥ 0,90 m (${pc.items.filter((i) => i.rule === "kapi-genislik").map((i) => i.text).join(" | ") || "sorun yok"})`);
  ok(!pc.items.some((i) => i.rule === "ic-yukseklik"), `${name}: iç yükseklik ≥ 2,60 m`);
  const a = projectAudit(p, L);
  ok(a.profile.id === regulationOf(p).id && a.missing === a.items.filter((i) => i.severity === "eksik").length, `${name}: denetim profili ve eksik sayısı`);
}

// ---- EKSİK: imar değeri yoksa uydurulmaz
{
  const p = clone(VILLA_PROGRAM);
  p.zoning = { taks: null, kaks: null, maxFloors: null, hmax: null, frontSetback: null, sideSetback: null, rearSetback: null };
  const pc = permitChecks(p, buildLayout(p));
  const m = pc.items.find((i) => i.rule === "imar-eksik");
  ok(!!m && m.severity === "eksik" && /TAKS/.test(m.text) && /KAKS/.test(m.text), "eksik TAKS/KAKS EKSİK diye işaretleniyor");
  ok(pc.items.some((i) => i.rule === "cekme-eksik" && /varsayılan/.test(i.text)), "girilmeyen çekme mesafesi PAİY varsayılanıyla, EKSİK notuyla");
  const z = zoningCheck(p, buildLayout(p));
  ok(z.checks.filter((c) => /TAKS|KAKS/.test(c.label)).every((c) => c.ok === null), "TAKS/KAKS kontrolü sınır yokken sonuç vermiyor");
}

// ---- Asgari ölçü: profil farkı (İstanbul'da 8,5 m² yatak odası geçer, PAİY'de geçmez)
{
  const L = buildLayout(SAMPLE_PROGRAM);
  const bed = L.floors.flatMap((f) => f.rooms).find((r) => r.type === "yatak" || r.type === "cocuk")!;
  const keep = { ...bed.rect };
  bed.rect.w = 3.0; bed.rect.h = 2.85; // 8,55 m², dar kenar 2,85
  const paiy = permitChecks(koc, L).items.filter((i) => i.rule === "mahal-alan" && i.text.includes(bed.name));
  const istb = permitChecks(ist, L).items.filter((i) => i.rule === "mahal-alan" && i.text.includes(bed.name));
  ok(paiy.length === 1 && /PAİY md\. 29\/1/.test(paiy[0].ref), "PAİY: 8,55 m² yatak odası hata (md. 29/1)");
  ok(istb.length === 0, "İstanbul: 8,55 m² yatak odası geçer (İİY md. 31/1, en az 8 m²)");
  Object.assign(bed.rect, keep);
}

// ---- Kapı: 0,80 m'lik tuvalet kapısı PAİY'de hata, İstanbul'da geçer
{
  const L = buildLayout(SAMPLE_PROGRAM);
  const fl = L.floors.find((f) => f.rooms.some((r) => r.type === "wc" || r.type === "banyo"))!;
  const wet = fl.rooms.find((r) => r.type === "wc" || r.type === "banyo")!;
  const door = fl.openings.find((o) => o.kind === "door" && (o.orient === "h" ? (Math.abs(o.line - wet.rect.y) < 0.05 || Math.abs(o.line - wet.rect.y - wet.rect.h) < 0.05) && o.center > wet.rect.x && o.center < wet.rect.x + wet.rect.w : (Math.abs(o.line - wet.rect.x) < 0.05 || Math.abs(o.line - wet.rect.x - wet.rect.w) < 0.05) && o.center > wet.rect.y && o.center < wet.rect.y + wet.rect.h))!;
  door.width = 0.8;
  ok(permitChecks(koc, L).items.some((i) => i.rule === "kapi-genislik" && /md\. 39/.test(i.ref)), "PAİY: 0,80 m ıslak hacim kapısı hata (md. 39, 2025)");
  ok(!permitChecks(ist, L).items.some((i) => i.rule === "kapi-genislik"), "İstanbul: 0,80 m ıslak hacim kapısı geçer (İİY md. 43)");
}

// ---- İmar zarfı aşımı: m² olarak
{
  const L = buildLayout(SAMPLE_PROGRAM);
  const ov = envelopeOverflow(L, { front: 5, side: 3, rear: 3 }, { front: 9, side: 3, rear: 3 });
  ok(Math.abs(ov.area - 4 * L.W) < 1e-6 && ov.front === 4, `ön bahçe 5 → 9 m: zarf dışı ${ov.area.toFixed(2)} m² (4 m × ${L.W} m)`);
  const p = clone(SAMPLE_PROGRAM); p.zoning = { ...p.zoning, frontSetback: (p.site.depth - L.D) - 0.5 };
  const z = zoningCheck(p, buildLayout(p));
  const c = z.checks.find((q) => q.label === "Ön bahçe mesafesi" || q.label === "Arka bahçe mesafesi");
  ok(z.checks.some((q) => q.ok === false && q.note && /m² zarfın dışında/.test(q.note)), `çekme aşımında zarf dışı alan yazılıyor (${z.checks.find((q) => q.note)?.note ?? c?.value})`);
}

// ---- İmar belgesi okuma sonucunun uygulanması
{
  const r: ZoningRead = ZoningReadSchema.parse({
    isZoningDoc: true, il: "Kocaeli", ilce: "Başiskele", mahalle: "Yeniköy", pafta: "G24", ada: "512", parsel: "9", parcelArea: 600, frontage: 20, depth: null,
    use: "Konut alanı", order: "ayrık", taks: 0.3, kaks: 0.9, maxFloors: 3, hmax: 9.5, frontSetback: 5, sideSetback: 3, rearSetback: 3, roadWidth: 10,
    planNotes: ["Bodrum katlar iskân edilemez"], unreadable: [],
  });
  const p = applyZoningRead(clone(SAMPLE_PROGRAM), r);
  ok(p.site.ada === "512" && p.site.parsel === "9" && p.site.width === 20 && p.site.depth === 30, "künye ve parsel ölçüleri (600 m² / 20 m cephe → 30 m derinlik)");
  ok(p.zoning.taks === 0.3 && p.zoning.kaks === 0.9 && p.zoning.hmax === 9.5 && p.zoning.order === "ayrık" && p.zoning.planNotes?.length === 1, "imar değerleri ve plan notları");
  const keep = applyZoningRead(clone(p), { ...r, taks: null, ada: null });
  ok(keep.zoning.taks === 0.3 && keep.site.ada === "512", "belgede olmayan değer mevcut değeri silmiyor");
}

// ---- Ruhsat seti: sıralı numaralar, antette yer bilgisi
{
  const L = buildLayout(koc);
  const sh = permitSheets(L, koc);
  ok(sh[0].title === "Vaziyet planı" && sh[0].no === "MIM-01" && sh[1].title === "İmar durumu özeti", "MIM-01 vaziyet, MIM-02 imar özeti");
  ok(sh.every((s, i) => s.no === `MIM-${String(i + 1).padStart(2, "0")}` && s.svg.includes(`>${s.no}<`)), `${sh.length} paftanın antedinde kendi numarası`);
  ok(sh.some((s) => s.title === "Doğrama çizelgesi") && sh.some((s) => s.title === "Alan tabloları") && sh[sh.length - 1].title === "Isı yalıtımı özeti", "çizelgeler ve alan tabloları sette");
}

// ---- DXF: EK-4 katmanları
{
  const L = buildLayout(SAMPLE_PROGRAM);
  const t = new TextDecoder().decode(buildDXF(L, SAMPLE_PROGRAM, "cm"));
  ok(t.includes("\r\nMM-DUVA-KES\r\n") && t.includes("\r\nMM-PENC-GENEL\r\n") && !t.includes("\r\nA-DUVAR\r\n"), "DXF varsayılanı EK-4 katman adları");
}

// ---- IFC: taşıyıcı, merdiven, çatı, ruhsat özellik seti
{
  const p = clone(koc); p.site.ada = "1203"; p.site.parsel = "7";
  const t = buildIFC(buildLayout(p), p, "Test");
  for (const e of ["IFCCOLUMN(", "IFCBEAM(", "IFCSTAIR(", "IFCSTAIRFLIGHT(", "IFCROOF(", "'Pset_Ruhsat'", "'Ada 1203 Parsel 7'"]) ok(t.includes(e), `IFC: ${e.replace(/[(']/g, "")}`);
  ok(/IFCSPACE\([^,]+,\$,'Z01'/.test(t), "IFC: mahaller kat sıralı numaralı (Z01 …)");
}

console.log(failures ? `\n${failures} hata` : "\nTümü geçti");
process.exit(failures ? 1 : 0);
