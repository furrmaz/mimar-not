// Yerleşim motoru denetimi: npm run test:layout
// Örnek projeler ve rastgele üretilmiş konut programları için bütün plan alternatiflerini kurar ve denetler:
//  - mahaller oturumun içinde, birbirinin üstüne binmiyor, kat alanını dolduruyor
//  - her mahale girişten (üst katlarda merdivenden) kapı / geçiş / açık plan üzerinden ulaşılıyor
//  - ıslak hacme yalnız başka bir ıslak hacimden girilmiyor
//  - istenen alanlardan sapma (bilgi amaçlı özet)
import { buildLayout, VARIANTS, type BuildingLayout, type FloorLayout } from "../src/geometry/layout";
import { blockView } from "../src/geometry/blocks";
import { SAMPLE_PROGRAM } from "../src/sample";
import { SITE_PROGRAM } from "../src/sample-site";
import type { Program, Room, RoomType, Zone } from "../src/shared/schema";
import { MASS_FEATURES } from "../src/geometry/massing";
import { floorProblems } from "../src/geometry/layoutcheck";

let failures = 0;
let checks = 0;
const devs: number[] = [];
const fail = (ctx: string, msg: string) => {
  failures++;
  if (failures <= 40) console.log(`  ✗ ${ctx}: ${msg}`);
};

function checkFloor(L: BuildingLayout, fl: FloorLayout, ctx: string, groundLevel: number) {
  checks++;
  // hata ayıklama: DUMP="r110 C 1. Kat" npm run test:layout
  if (process.env.DUMP && ctx.includes(process.env.DUMP)) {
    console.log(`-- ${ctx} W ${L.W} D ${L.D} stair ${JSON.stringify(L.stair)}`);
    for (const r of fl.rooms) console.log(`   ${r.name} [${r.type}] ${JSON.stringify(r.rect)}`);
    for (const o of fl.openings) console.log(`   · ${o.kind} ${o.orient} ${o.line} c${o.center} w${o.width}`);
  }
  for (const m of floorProblems(L, fl, groundLevel, devs)) fail(ctx, m);
}

function checkProgram(p: Program, name: string) {
  for (const v of VARIANTS) {
    let L: BuildingLayout;
    try {
      L = buildLayout(p, { variant: v.id });
    } catch (e) {
      fail(`${name} ${v.short}`, `hata: ${(e as Error).message}`);
      continue;
    }
    const ground = L.floors.find((f) => f.level >= 0)?.level ?? L.floors[0].level;
    for (const fl of L.floors) checkFloor(L, fl, `${name} ${v.short} ${fl.name}`, ground);
  }
}

// ---- rastgele konut programları
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const R = (name: string, type: RoomType, zone: Zone, area: number): Room => ({ name, type, zone, area: Math.round(area * 10) / 10, note: "" });

function randomHouse(i: number): Program {
  const floorsN = pick([1, 2, 2, 2, 3]);
  const beds = pick([2, 3, 3, 4]);
  const ground: Room[] = [R("Antre", "antre", "sirkulasyon", 4 + rnd() * 4), R("Salon", "salon", "gunduz", 26 + rnd() * 18), R(pick(["Mutfak", "Açık Mutfak"]), "mutfak", "gunduz", 9 + rnd() * 8), R("Misafir WC", "wc", "servis", 2 + rnd() * 1.5), R("Hol", "hol", "sirkulasyon", 6 + rnd() * 6)];
  if (rnd() < 0.5) ground.push(R("Kiler", "kiler", "servis", 2.5 + rnd() * 2));
  if (rnd() < 0.5) ground.push(R("Çalışma Odası", "calisma", "gunduz", 8 + rnd() * 5));
  if (rnd() < 0.3) ground.push(R("Yemek Odası", "yemek", "gunduz", 12 + rnd() * 6));
  const night: Room[] = [R("Ebeveyn Yatak Odası", "ebeveyn", "gece", 14 + rnd() * 6), R("Ebeveyn Banyosu", "banyo", "gece", 4 + rnd() * 2)];
  if (rnd() < 0.6) night.push(R("Giyinme", "giyinme", "gece", 4 + rnd() * 3));
  for (let k = 1; k < beds; k++) night.push(R(`Yatak Odası ${k}`, pick(["yatak", "cocuk"]) as RoomType, "gece", 10 + rnd() * 4));
  night.push(R("Banyo", "banyo", "gece", 4.5 + rnd() * 2));
  if (rnd() < 0.4) night.push(R("Çamaşır Odası", "camasir", "servis", 3 + rnd() * 2));
  night.push(R("Kat Holü", "hol", "sirkulasyon", 6 + rnd() * 6));
  if (rnd() < 0.5) night.push(R("Balkon", "balkon", "dis", 6 + rnd() * 6));
  let floors: Program["floors"];
  if (floorsN === 1) floors = [{ level: 0, name: "Zemin Kat", rooms: [...ground, ...night.filter((r) => r.type !== "hol")] }];
  else if (floorsN === 2) floors = [{ level: 0, name: "Zemin Kat", rooms: ground }, { level: 1, name: "1. Kat", rooms: night }];
  else floors = [{ level: -1, name: "Bodrum Kat", rooms: [R("Garaj", "garaj", "servis", 30 + rnd() * 10), R("Teknik Hacim", "teknik", "servis", 8), R("Depo", "depo", "servis", 10), R("Hol", "hol", "sirkulasyon", 8)] }, { level: 0, name: "Zemin Kat", rooms: ground }, { level: 1, name: "1. Kat", rooms: night }];
  const biggest = Math.max(...floors.map((f) => f.rooms.filter((r) => r.zone !== "dis").reduce((s, r) => s + r.area, 0)));
  const fp = biggest * (1.08 + rnd() * 0.15);
  const ratio = 1.1 + rnd() * 0.6;
  const W = Math.round(Math.sqrt(fp * ratio) * 10) / 10, D = Math.round((fp / W) * 10) / 10;
  return {
    ...SAMPLE_PROGRAM, projectName: `Rastgele ${i}`, floors, footprint: { width: W, depth: D }, floorHeight: pick([2.8, 3.0, 3.2]),
    adjacencies: [{ a: "Salon", b: ground[2].name, relation: "bitisik", reason: "" }, { a: "Ebeveyn Yatak Odası", b: "Ebeveyn Banyosu", relation: "bitisik", reason: "" }],
    design: {},
  } as Program;
}

console.log("Örnek: villa");
checkProgram(SAMPLE_PROGRAM, "villa");
console.log("Örnek: 4 bloklu site (A blok)");
checkProgram(blockView(SITE_PROGRAM, 0), "site-A");
{
  // apartman çekme katı: en üst katı dubleks olmayan blokta denenir
  const b = blockView(SITE_PROGRAM, 0);
  const p = { ...b, floors: b.floors.filter((f) => f.level < 4), massing: { features: ["cekme_kat"], cantilever: 1.5, terraceDepth: 2, notchDepth: 2.6, rationale: "" } } as Program;
  console.log("Örnek: site A blok, çekme kat");
  checkProgram(p, "site-A-cekme");
  if (!buildLayout(p).massing?.features.includes("cekme_kat")) fail("site-A-cekme", "çekme kat uygulanmadı");
}
const N = Number(process.env.N ?? 120);
console.log(`Rastgele ${N} konut programı`);
for (let i = 0; i < N; i++) {
  const p = randomHouse(i);
  if (process.env.SHOW === String(i)) {
    // geliştirici için: bu programın planlarını SVG olarak yaz
    const { planSVG } = await import("../src/geometry/svg");
    const fs = await import("node:fs");
    const L = buildLayout(p, { variant: Number(process.env.V ?? 0) });
    const dir = process.env.OUT ?? ".";
    L.floors.forEach((f, k) => fs.writeFileSync(`${dir}/r${i}-${k}.svg`, planSVG(L, f, p)));
    console.log(JSON.stringify({ W: L.W, D: L.D, floors: p.floors.map((f) => f.rooms.map((r) => `${r.name}:${r.area}`)) }));
  }
  checkProgram(p, `r${i}`);
}

// ---- kütle artikülasyonu: konsol, teras, köşe oyuğu (düz çatı)
const COMBOS = [["on_konsol"], ["arka_konsol"], ["yan_konsol"], ["ust_kat_teras"], ["kose_oyugu"], ["galeri"], ["kaydirilmis_kutu"], ["galeri", "on_konsol", "ust_kat_teras"], ["on_konsol", "ust_kat_teras"], ["kose_oyugu", "on_konsol"], [...MASS_FEATURES]];
const appliedCount = new Map<string, number>();
function baseFails(base: Program, variant: number) {
  const before = failures, c = checks;
  const L = buildLayout({ ...base, roof: "duz" } as Program, { variant });
  const ground = L.floors.find((f) => f.level >= 0)?.level ?? L.floors[0].level;
  const quiet = console.log;
  console.log = () => {};
  for (const fl of L.floors) checkFloor(L, fl, "taban", ground);
  console.log = quiet;
  const bad = failures > before;
  failures = before; checks = c;
  return bad;
}
const M = Number(process.env.M ?? 40);
console.log(`Kütle: ${M} program × ${COMBOS.length} birleşim`);

for (let i = 0; i < M; i++) {
  const base = randomHouse(1000 + i);
  for (const c of COMBOS) {
    const p = { ...base, roof: "duz", massing: { features: c, cantilever: 1.5, terraceDepth: 2.6, notchDepth: 2.6, rationale: "" } } as Program;
    for (const v of VARIANTS) {
      // yerleşim motorunun kütlesiz hâlinde zaten sorunlu olan programlar (ör. tek katlı dar wc) burada sayılmaz
      if (baseFails(base, v.id)) continue;
      const L = buildLayout(p, { variant: v.id });
      for (const f of L.massing?.features ?? []) appliedCount.set(f, (appliedCount.get(f) ?? 0) + 1);
      const ground = L.floors.find((f) => f.level >= 0)?.level ?? L.floors[0].level;
      for (const fl of L.floors) checkFloor(L, fl, `m${i} ${c.join("+")} ${v.short} ${fl.name}`, ground);
    }
  }
}
console.log("Uygulanan kütle özellikleri:", Object.fromEntries(appliedCount));

devs.sort((a, b) => a - b);
const q = (k: number) => devs[Math.floor((devs.length - 1) * k)] * 100;
console.log(`\n${checks} kat denetlendi, ${failures} sorun.`);
console.log(`Alan sapması (çizilen / istenen − 1): medyan ${q(0.5).toFixed(0)}%, %10: ${q(0.1).toFixed(0)}%, %90: ${q(0.9).toFixed(0)}%`);
process.exit(failures ? 1 : 0);
