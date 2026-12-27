// Ruhsat 2. paket: poligon parsel ve kenar tipleri, imar zarfı, kotlandırma, çatı planı, TS 825, Excel metraj,
// ZIP ve pafta PDF/A üretimi.
import { readFileSync } from "fs";
import { buildLayout } from "../src/geometry/layout";
import { zoningCheck, floorsByRoad, parkingFit } from "../src/geometry/zoning";
import { parcelOf, envelopeOf, polyArea, rectOverlapArea, setbackIncrease } from "../src/geometry/parcel";
import { roofInfo, roofPlanSVG } from "../src/geometry/roofplan";
import { climateZone, energyCheck } from "../src/geometry/energy";
import { projectAudit } from "../src/geometry/audit";
import { permitSheets } from "../src/geometry/permitsheets";
import { ruhsatSheetList, coverSVG } from "../src/geometry/ruhsatset";
import { sitePlanSVG, sectionSVG } from "../src/geometry/svg";
import { buildDXF } from "../src/geometry/dxf";
import { metrajWorkbook } from "../src/geometry/metrajxlsx";
import { DEFAULT_COST } from "../src/geometry/costreport";
import { zip, crc32 } from "../src/geometry/zip";
import { sheetsToPdf, sheetFileName, parsePath } from "../src/geometry/svgpdf";
import { zoningEnvelope3D } from "../src/geometry/model3d";
import { applyZoningRead, ZoningReadSchema } from "../src/shared/zoningdoc";
import { SAMPLE_PROGRAM } from "../src/sample";
import { SITE_PROGRAM } from "../src/sample-site";
import { blockView } from "../src/geometry/blocks";
import type { Program } from "../src/shared/schema";

let failures = 0;
const ok = (c: boolean, msg: string) => { if (!c) failures++; console.log(`  ${c ? "✓" : "✗"} ${msg}`); };
const clone = (p: Program) => structuredClone(p);
const near = (a: number, b: number, e = 0.02) => Math.abs(a - b) <= e;

console.log("Poligon parsel ve kenar tipleri");
{
  const p = clone(SAMPLE_PROGRAM);
  // yamuk parsel: sokak 24 m, arka 18 m, derinlik 32 m
  p.site.polygon = [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 21, y: 32 }, { x: 3, y: 32 }];
  p.site.width = 24; p.site.depth = 32;
  const L = buildLayout(p);
  const z = zoningCheck(p, L);
  ok(near(z.siteArea, (24 + 18) / 2 * 32), `yamuk parsel alanı ${z.siteArea.toFixed(1)} m² (672)`);
  ok(z.parcel!.edges.map((e) => e.role).join(",") === "front,side,rear,side", `kenar rolleri: ${z.parcel!.edges.map((e) => e.role).join(",")}`);
  ok((z.envelope?.length ?? 0) >= 4 && polyArea(z.envelope!) < z.siteArea, `imar zarfı poligonu (${polyArea(z.envelope!).toFixed(1)} m²)`);
  const inEnv = rectOverlapArea(z.envelope!, { x: z.building.x, y: z.building.y, w: L.W, h: L.D });
  ok(near(inEnv, L.W * L.D, 0.05) && (z.overflow ?? 0) < 0.05, `bina zarfın içine yerleşti (taşan ${(z.overflow ?? 0).toFixed(2)} m²)`);
  const fr = z.checks.find((c) => c.label === "Ön bahçe mesafesi"), sd = z.checks.find((c) => c.label === "Yan bahçe mesafesi");
  ok(!!fr?.ok && !!sd?.ok, `yamuk parselde ön ${fr?.value}, yan ${sd?.value} uygun`);
  ok(near(Number(fr?.value.replace(" m", "")), 5, 0.15), "bina ön bahçe çizgisine yaslandı");
  const svg = sitePlanSVG(L, p);
  ok(svg.includes("<polygon") && svg.includes("yapı yaklaşma sınırı") && svg.includes("TZ "), "vaziyet: poligon parsel, zarf ve köşe kotları");
  const dxf = new TextDecoder("utf-8").decode(buildDXF(L, p, "cm", undefined, "planhane"));
  ok(/LWPOLYLINE[\s\S]{0,200}A-ARSA|A-ARSA[\s\S]{0,200}LWPOLYLINE/.test(dxf) && dxf.includes("TZ "), "DXF: parsel polyline ve köşe kotları");
  // yerleşim parselin dışına park yeri koymaz
  const pk = parkingFit(p, L, z);
  ok(pk.stalls.every((s) => rectOverlapArea(z.parcel!.poly, s) >= s.w * s.h - 0.06), `park yerleri parsel içinde (${pk.stalls.length})`);
  // küçük parselde taşma uyarısı
  const q = clone(p); q.site.polygon = [{ x: 0, y: 0 }, { x: 16, y: 0 }, { x: 13, y: 18 }, { x: 3, y: 18 }]; q.site.width = 16; q.site.depth = 18;
  const zq = zoningCheck(q, buildLayout(q));
  ok((zq.overflow ?? 0) > 1 && zq.checks.some((c) => c.ok === false && /zarfın dışında/.test(c.note ?? "")), `dar yamukta zarf aşımı m² ile yazılır (${(zq.overflow ?? 0).toFixed(1)} m²)`);
}
{
  // köşe başı: sol kenar da yol → solda da 5 m
  const p = clone(SAMPLE_PROGRAM);
  p.zoning = { ...p.zoning, maxFloors: null };
  p.site.edges = [{ kind: "yol", roadWidth: 10 }, { kind: "komsu" }, { kind: "komsu" }, { kind: "yol", roadWidth: 7 }];
  const L = buildLayout(p);
  const z = zoningCheck(p, L);
  ok(!!z.parcel?.corner && z.checks.some((c) => c.label === "Köşe başı parsel"), "köşe başı parsel tanındı");
  ok(z.building.x >= 5 - 0.01, `köşe başında yol tarafında 5 m çekme (x = ${z.building.x.toFixed(2)})`);
  ok(z.checks.some((c) => c.label === "Kat adedi (yol genişliği)" && c.limit === "≤ 3"), "yol genişliğine göre kat adedi (md. 9: 10 m → 3)");
  ok(floorsByRoad(7) === 2 && floorsByRoad(12) === 4 && floorsByRoad(60) === 18, "md. 9 tablosu");
  // bitişik nizam: yan mesafe aranmaz
  const b = clone(SAMPLE_PROGRAM); b.zoning = { ...b.zoning, order: "bitişik" };
  const pb = parcelOf(b, { front: 5, side: 3, rear: 3 });
  ok(pb.edges.filter((e) => e.role === "side").every((e) => e.setback === 0), "bitişik nizamda yan bahçe 0");
  const ik = clone(SAMPLE_PROGRAM); ik.zoning = { ...ik.zoning, order: "ikiz" };
  const pi = parcelOf(ik, { front: 5, side: 3, rear: 3 });
  ok(pi.edges.filter((e) => e.role === "side").map((e) => e.setback).sort().join(",") === "0,3", "ikiz nizamda bir yanda 0");
  ok(setbackIncrease(4) === 0 && setbackIncrease(7) === 1.5, "md. 23/1-ç: 4 katın üstü her kat +0,50 m");
  // ters sıralı (saat yönü) poligon: kenar tipleri korunur
  const cw = clone(SAMPLE_PROGRAM); cw.site.polygon = [{ x: 0, y: 0 }, { x: 0, y: 30 }, { x: 22, y: 30 }, { x: 22, y: 0 }];
  cw.site.edges = [{ kind: "kamusal" }, { kind: "komsu" }, { kind: "komsu" }, { kind: "yol" }];
  const pc = parcelOf(cw, { front: 5, side: 3, rear: 3 });
  const road = pc.edges.find((e) => e.kind === "yol")!;
  ok(near(road.a.y, 0) && near(road.b.y, 0), "saat yönündeki poligonda yol kenarı yerinde kaldı");
  ok(pc.edges.find((e) => e.kind === "kamusal")?.role === "front", "park / yeşil alana bakan kenarda ön bahçe mesafesi (md. 23/1-a)");
  ok(envelopeOf(pc).length >= 4, "zarf hesaplandı");
}
{
  const site = blockView(SITE_PROGRAM, 0);
  const L = buildLayout(site);
  const z = zoningCheck(site, L);
  const n = L.floors.filter((f) => f.z >= 0).length;
  const side = z.checks.find((c) => c.label === "Yan bahçe mesafesi");
  ok(n <= 4 || (side?.limit.includes(String((3 + (n - 4) * 0.5).toFixed(2))) ?? false), `${n} katlı blokta yan bahçe sınırı ${side?.limit}`);
}

console.log("Kot ve tabii zemin");
{
  const p = clone(SAMPLE_PROGRAM); p.site.roadLevel = 112.4;
  const L = buildLayout(p);
  const z = zoningCheck(p, L);
  ok(z.kot?.method === "yol" && near(z.kot.zeroAbs!, 112.7) && near(z.kot.tretuvar, -0.12), `yoldan kotlandırma, ±0.00 = ${z.kot?.zeroAbs?.toFixed(2)}, tretuvar ${z.kot?.tretuvar.toFixed(2)}`);
  ok(near(z.height, L.totalHeight + 0.12), "bina yüksekliği kot alınan noktadan (tretuvar) ölçülür");
  ok(sectionSVG(L, p).includes("(112.70)"), "kesitte mutlak kotlar");
  const up = clone(SAMPLE_PROGRAM); up.site.slope = 12; up.zoning = { ...up.zoning, frontSetback: 10 }; up.site.depth = 40;
  const Lu = buildLayout(up);
  const zu = zoningCheck(up, Lu);
  ok(zu.kot?.method === "tabii", "eğimli (yukarı) ve ön bahçe ≥ 10 m: tabii zeminden kotlandırma (md. 12)");
  const dn = clone(SAMPLE_PROGRAM); dn.site.lotBelowRoad = 4.2; dn.site.depth = 32;
  const zd = zoningCheck(dn, buildLayout(dn));
  ok(zd.checks.some((c) => c.ref === "PAİY md. 11/7" && c.ok === false), "yoldan 4,2 m aşağıdaki parselde kademelendirme uyarısı (md. 11/7)");
  const a0 = projectAudit(SAMPLE_PROGRAM, buildLayout(SAMPLE_PROGRAM));
  ok(a0.items.some((i) => i.rule === "kot" && i.severity === "eksik"), "yol kotu girilmediyse denetimde EKSİK");
  const r = ZoningReadSchema.parse({ isZoningDoc: true, il: null, ilce: null, mahalle: null, pafta: null, ada: null, parsel: null, parcelArea: null, frontage: null, depth: null, use: null, order: null, taks: null, kaks: null, maxFloors: null, hmax: null, frontSetback: null, sideSetback: null, rearSetback: null, roadWidth: 12, roadLevel: 98.35, planNotes: [], unreadable: [] });
  const ap = applyZoningRead(SAMPLE_PROGRAM, r);
  ok(ap.site.roadLevel === 98.35 && ap.site.edges?.[0]?.roadWidth === 12, "imar belgesinden yol kotu ve yol genişliği");
}

console.log("Çatı planı ve TS 825");
{
  for (const roof of ["duz", "besik", "kirma"] as const) {
    const p = clone(SAMPLE_PROGRAM); p.roof = roof;
    const L = buildLayout(p);
    const svg = roofPlanSVG(L, p);
    const ri = roofInfo(L, p);
    ok(svg.includes("Çatı Planı") && svg.includes("%") && (roof === "duz" ? svg.includes("parapet") : svg.includes("mahya")), `${roof}: çatı planı (eğim %${ri.pitch}, mahya ${ri.ridge.toFixed(2)} m)`);
  }
  const L = buildLayout(SAMPLE_PROGRAM);
  const titles = permitSheets(L, SAMPLE_PROGRAM).map((s) => s.title);
  ok(titles.includes("Çatı planı") && titles.includes("Isı yalıtımı özeti") && titles.indexOf("Çatı planı") < titles.indexOf("A-A kesiti"), "ruhsat setinde çatı planı (kesitten önce) ve ısı yalıtımı paftası");
  const q = (il: string, ilce?: string) => { const p = clone(SAMPLE_PROGRAM); p.site.il = il; p.site.ilce = ilce ?? null; return climateZone(p).zone; };
  ok(q("Kocaeli") === 3 && q("Erzurum") === 6 && q("İzmir") === 2 && q("İzmir", "Çeşme") === 3 && q("Antalya") === 1 && q("ANKARA") === 4, "il / ilçeden TS 825:2024 iklim bölgesi");
  const p6 = clone(SAMPLE_PROGRAM); p6.site.il = "Kars";
  const e6 = energyCheck(p6, L), e1 = energyCheck({ ...p6, site: { ...p6.site, il: "Antalya" } }, L);
  const wall = (e: typeof e6) => e.elements.find((x) => x.id === "wall")!;
  ok(e6.elements.every((x) => x.u <= x.target + 1e-6), "önerilen kesitler hedef U'yu sağlar");
  ok(wall(e6).insulation!.cm > wall(e1).insulation!.cm, `soğuk bölgede daha kalın yalıtım (6. bölge ${wall(e6).insulation!.cm} cm, 1. bölge ${wall(e1).insulation!.cm} cm)`);
  const a = projectAudit(p6, L);
  ok(a.items.some((i) => i.rule === "ts825" && /6\. iklim/.test(i.text)), "denetimde TS 825 maddesi");
  const hi = clone(SAMPLE_PROGRAM); hi.roof = "besik"; hi.site.width = 40;
  ok(!projectAudit(hi, buildLayout(hi)).items.some((i) => i.rule === "cati-mahya") || roofInfo(buildLayout(hi), hi).ridge > 5, "mahya ≤ 5 m kontrolü");
}

console.log("Excel metraj ve ZIP");
{
  const L = buildLayout(SAMPLE_PROGRAM);
  const x = metrajWorkbook(SAMPLE_PROGRAM, L, [{ name: SAMPLE_PROGRAM.projectName, L }], DEFAULT_COST);
  ok(x[0] === 0x50 && x[1] === 0x4b && x.length > 4000, `xlsx üretildi (${(x.length / 1024).toFixed(0)} KB)`);
  const s = new TextDecoder().decode(x);
  ok(s.includes("xl/worksheets/sheet5.xml") && s.includes("Metraj ve keşif") && s.includes("<f>D5*F5</f>"), "5 sayfa ve formüllü tutar sütunu");
  ok(crc32(new TextEncoder().encode("123456789")) === 0xcbf43926, "CRC-32 doğru");
  const z2 = zip([{ name: "a.txt", data: "merhaba" }]);
  ok(new DataView(z2.buffer).getUint32(z2.length - 22, true) === 0x06054b50, "ZIP sonu kaydı");
  if (process.env.XLSX_OUT) (await import("fs")).writeFileSync(process.env.XLSX_OUT, x);
}

console.log("Pafta PDF / PDF-A");
{
  const p = clone(SAMPLE_PROGRAM); p.site.il = "Kocaeli"; p.site.ada = "512"; p.site.parsel = "9";
  const L = buildLayout(p);
  const { sheets, extras } = ruhsatSheetList(p, p, L);
  const cover = coverSVG(p, { office: "Test Mimarlık", architect: "Ayşe Mimar", regNo: "12345", contact: "" }, "27.12.2026", sheets, extras);
  ok(cover.includes("MIM-00") && cover.includes("Pafta listesi") && cover.includes("512 / 9"), "MIM-00 kapak paftası (künye ve pafta listesi)");
  const assets = { regular: readFileSync("src/assets/pdf/Inter_400Regular.ttf"), bold: readFileSync("src/assets/pdf/Inter_700Bold.ttf"), icc: readFileSync("src/assets/pdf/sRGB-v2-micro.icc") };
  const pdf = await sheetsToPdf([{ svg: cover, title: "Kapak" }, ...sheets.slice(0, 3)], assets, { title: "Deneme — ruhsat seti", author: "Test" });
  const t = new TextDecoder("latin1").decode(pdf);
  ok(t.startsWith("%PDF-1.7") && (t.match(/\/Type \/Page\b/g) ?? []).length === 4, "4 sayfalık PDF");
  ok(t.includes("pdfaid:part>2") && t.includes("pdfaid:conformance>B") && t.includes("/OutputIntents") && t.includes("/GTS_PDFA1") && /\/ID \[/.test(t), "PDF/A-2b üst verisi, sRGB çıktı amacı ve belge kimliği");
  ok(t.includes("/FontFile2") && !t.includes("/Encrypt"), "fontlar gömülü, şifresiz");
  ok(sheetFileName("PK-2026-001", "MIM-03", "Zemin Kat planı") === "PK-2026-001_MM-03_ZEMIN-KAT-PLANI.pdf", "pafta dosya adı (proje kodu_MM-03_…)");
  const segs = parsePath("M0 0 H10 V10 Q15 15 20 10 T30 10 A5 5 0 0 1 40 10 z");
  ok(segs.filter((s) => s.k === "C").length >= 3 && segs[segs.length - 1].k === "Z", "SVG yol komutları (H V Q T A Z)");
  if (process.env.PDF_OUT) (await import("fs")).writeFileSync(process.env.PDF_OUT, pdf);
}

console.log("3D imar zarfı");
{
  const p = clone(SAMPLE_PROGRAM); p.zoning = { ...p.zoning, hmax: 9.5 };
  const L = buildLayout(p);
  const z = zoningCheck(p, L);
  const g = zoningEnvelope3D(z.parcel!.poly, z.envelope!, z.building.x, z.building.y, -0.3, 9.5);
  let meshes = 0, lines = 0; let topY = -Infinity;
  g.traverse((o) => { if ((o as { isMesh?: boolean }).isMesh) { meshes++; const pos = (o as unknown as { geometry: { attributes: { position: { count: number; getY(i: number): number } } } }).geometry.attributes.position; for (let i = 0; i < pos.count; i++) topY = Math.max(topY, pos.getY(i)); } if ((o as { isLine?: boolean }).isLine) lines++; });
  ok(meshes === 1 && lines >= 2 && near(topY, 9.5), `zarf prizması Hmax'a kadar (üst ${topY.toFixed(2)} m) ve parsel sınırı`);
  ok(g.userData.layer === "imar", "katman: imar");
}

console.log(failures ? `\n${failures} kontrol başarısız` : "\nTümü geçti");
process.exit(failures ? 1 : 0);
