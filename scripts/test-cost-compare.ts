// Maliyet raporu, akıllı ev işaretleri ve sürüm karşılaştırması: npm run test:cost
import { buildLayout } from "../src/geometry/layout";
import { blockView } from "../src/geometry/blocks";
import { DEFAULT_COST, MINISTRY_2026, costReport, ministryClassFor } from "../src/geometry/costreport";
import { DEFAULT_PRICES, OLD_DEFAULT_PRICES, upgradePrices } from "../src/geometry/takeoff";
import { smartHomePlan, smartMarkers } from "../src/geometry/smarthome";
import { compareVersions, diffSummary } from "../src/geometry/versiondiff";
import { planSVG } from "../src/geometry/svg";
import { zoningCheck } from "../src/geometry/zoning";
import { SAMPLE_PROGRAM } from "../src/sample";
import { SITE_PROGRAM } from "../src/sample-site";
import { VILLA_PROGRAM } from "./fixture-villa-yol-alti";
import type { Program } from "../src/shared/schema";

let failures = 0;
const ok = (c: unknown, m: string) => { if (c) console.log(`  ✓ ${m}`); else { failures++; console.log(`  ✗ ${m}`); } };

console.log("maliyet");
const L = buildLayout(SAMPLE_PROGRAM);
const r = costReport([{ name: "x", L }], DEFAULT_COST);
console.log(`  örnek villa: ${Math.round(r.gross)} m² brüt, ${Math.round(r.perM2).toLocaleString("tr-TR")} ₺/m², ${r.ministry.cls}`);
ok(r.perM2 > 30000 && r.perM2 < 60000, "standart kalitede m² maliyeti 2026 sonu piyasa aralığında (30–60 bin ₺)");
ok(r.total > r.ministry.total, "piyasa tahmini Bakanlık resmî maliyetinin üstünde");
ok(Math.abs(r.total - r.subtotal * 1.1) < 1, "genel gider payı %10 eklenir");
const lux = costReport([{ name: "x", L }], { ...DEFAULT_COST, quality: "luks" });
const eco = costReport([{ name: "x", L }], { ...DEFAULT_COST, quality: "ekonomik" });
ok(lux.total > r.total && eco.total < r.total, "kalite düzeyi ince işleri değiştirir");
ok(lux.groups.find((g) => g.group === "Kaba yapı")!.total === r.groups.find((g) => g.group === "Kaba yapı")!.total, "kaba yapı kaliteden bağımsız");
ok(costReport([{ name: "x", L }], { ...DEFAULT_COST, ministryClass: "IV-B" }).ministry.unit === MINISTRY_2026["IV-B"].unit, "Bakanlık sınıfı elle seçilebilir");
const up = upgradePrices({ ...OLD_DEFAULT_PRICES, kazi: 999 });
ok(up.kazi === 999 && up.betonarme === DEFAULT_PRICES.betonarme, "eski örnek fiyatlar yükseltilir, kullanıcı fiyatı korunur");
const site = blockView(SITE_PROGRAM, 0);
const SL = buildLayout(site);
const blocks = (zoningCheck(site, SL).blocks ?? []).map((b) => ({ name: b.name, L: b.L }));
const sr = costReport(blocks, DEFAULT_COST);
ok(blocks.length > 1 && sr.blocks.length === blocks.length && sr.gross > costReport([blocks[0]], DEFAULT_COST).gross, "site projesinde bütün bloklar toplanır");
ok(["III-A", "III-B", "III-C", "IV-A"].includes(ministryClassFor(SL, 0).cls), `apartman sınıfı yüksekliğe göre (${ministryClassFor(SL, 0).cls})`);
ok(ministryClassFor(L, 150).cls === "III-B" && ministryClassFor(L, 300).cls === "III-C" && ministryClassFor(L, 600).cls === "IV-B", "müstakil konut sınıfı alana göre");

console.log("akıllı ev işaretleri");
for (const [name, p] of [["örnek", SAMPLE_PROGRAM], ["villa", VILLA_PROGRAM], ["site", SITE_PROGRAM]] as [string, Program][]) {
  const LL = buildLayout(blockView(p));
  const plan = smartHomePlan(LL);
  const mk = smartMarkers(LL, plan);
  const total = plan.totals.reduce((t, d) => t + d.count, 0);
  const inside = mk.every((m) => {
    const f = LL.floors.find((x) => x.level === m.level)!;
    const room = f.rooms.find((x) => x.rect.x - 0.3 <= m.x && m.x <= x.rect.x + x.rect.w + 0.3 && x.rect.y - 0.3 <= m.y && m.y <= x.rect.y + x.rect.h + 0.3);
    return !!room && m.h >= 0 && m.h <= LL.H;
  });
  ok(mk.length >= total * 0.95, `${name}: ${mk.length}/${total} cihaz yerleşti`);
  ok(inside, `${name}: işaretler odaların içinde ve kat yüksekliğinde`);
  const svg = planSVG(LL, LL.floors[LL.floors.findIndex((f) => f.level >= 0)], blockView(p), { smart: mk });
  ok(svg.includes("smart-home") && svg.includes("sh-mark"), `${name}: plan SVG'de cihaz simgeleri var`);
}

console.log("sürüm karşılaştırması");
const same = compareVersions(SAMPLE_PROGRAM, structuredClone(SAMPLE_PROGRAM));
ok(same.same && diffSummary(same) === "değişiklik yok", "aynı sürümde fark yok");
const b = structuredClone(SAMPLE_PROGRAM);
const fl = b.floors[0];
fl.rooms = [...fl.rooms, { ...fl.rooms[fl.rooms.length - 1], name: "Kiler", type: "kiler", area: 4 } as typeof fl.rooms[number]];
const top = b.floors[b.floors.length - 1];
const gone = top.rooms.findIndex((x) => ["calisma", "misafir", "cocuk", "wc", "depo"].includes(x.type));
top.rooms = top.rooms.filter((_, i) => i !== gone);
b.roof = b.roof === "duz" ? "kirma" : "duz";
const c = compareVersions(SAMPLE_PROGRAM, b);
console.log(`  ${diffSummary(c)}`);
ok(!c.same, "değişiklik algılanır");
ok(c.rooms.some((x) => x.kind === "eklendi" && x.room.includes("Kiler")), "eklenen mahal bulunur");
ok(c.rooms.some((x) => x.kind === "kaldirildi"), "kaldırılan mahal bulunur");
ok(c.changes.some((x) => x.startsWith("Çatı")), "çatı değişikliği yazılır");
ok(c.marksB.size > 0 && c.marksA.size > 0, "planlar için boyama hazır");
const lv = [...c.marksB.keys()][0];
ok(planSVG(c.Lb, c.Lb.floors.find((f) => f.level === lv)!, c.vb, { diff: c.marksB.get(lv) }).includes('fill-opacity="0.22"'), "plan SVG'de değişen mahal boyanır");
ok(c.metrics.find((m) => m.label === "Yaklaşık maliyet")!.delta !== 0, "maliyet farkı hesaplanır");

console.log(failures ? `\n${failures} kontrol başarısız` : "\nhepsi geçti");
process.exit(failures ? 1 : 0);
