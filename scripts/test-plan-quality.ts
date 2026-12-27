// Plan kalitesi ölçümü (mimari oranlar): npm run test:plan
// Şerit oda (uzun/kısa kenar oranı), dar yatak odası, şerit antre, boydan boya koridor gibi salon sayılır.
// Kaynaklar: NSW Apartment Design Guide 4D/4F (yaşama mahali derinliği ≤ 2.5 × tavan yüksekliği, yatak odası ≥ 3 m,
// salon ≥ 3.6–4 m), Neufert oda oranları (≈ 1:1 – 1:1.6), Planlı Alanlar İmar Yönetmeliği asgari ölçüleri.
import { buildLayout, VARIANTS, type BuildingLayout } from "../src/geometry/layout";
import { autoFurnish } from "../src/geometry/furniture";
import type { Program, Room, RoomType, Zone } from "../src/shared/schema";
import { SAMPLES } from "./fixture-plan-samples";
import { unstackedWet } from "../src/geometry/planfit";
import { mepPlan } from "../src/geometry/mep";

const HAB: Partial<Record<string, number>> = { ebeveyn: 2.0, yatak: 2.0, cocuk: 2.0, misafir: 2.0, calisma: 2.2, salon: 2.6, yemek: 2.4 };
const BED = ["ebeveyn", "yatak", "cocuk", "misafir"];
const SMALL = ["wc", "banyo", "kiler", "depo", "camasir", "teknik", "giyinme"];

export interface Quality { strips: string[]; narrowBeds: string[]; antre: string[]; smallStrips: string[]; noTable: string[]; rooms: number }
export function planQuality(L: BuildingLayout): Quality {
  const q: Quality = { strips: [], narrowBeds: [], antre: [], smallStrips: [], noTable: [], rooms: 0 };
  for (const f of L.floors) {
    const fur = autoFurnish(f);
    for (const r of f.rooms) {
      const a = Math.max(r.rect.w, r.rect.h), b = Math.min(r.rect.w, r.rect.h);
      const tag = `${f.name}/${r.name} ${r.rect.w.toFixed(1)}×${r.rect.h.toFixed(1)}`;
      q.rooms++;
      const lim = HAB[r.type];
      if (lim && a / b > lim) q.strips.push(tag);
      if (BED.includes(r.type) && b < 2.7) q.narrowBeds.push(tag);
      if (r.type === "antre" && (a / b > 2.6 || b < 1.5)) q.antre.push(tag);
      if (SMALL.includes(r.type) && a / b > 3.2) q.smallStrips.push(tag);
      const inside = (x: { x: number; y: number }) => x.x >= r.rect.x - 0.01 && x.y >= r.rect.y - 0.01 && x.x <= r.rect.x + r.rect.w && x.y <= r.rect.y + r.rect.h;
      if (r.type === "yemek" && !fur.some((g) => g.kind === "table" && inside(g))) q.noTable.push(tag);
    }
  }
  return q;
}

let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const R = (name: string, type: RoomType, zone: Zone, area: number): Room => ({ name, type, zone, area: Math.round(area * 10) / 10, note: "" });
/** Dar-derin ve geniş-sığ oturumlar dahil rastgele konut */
export function randomHouse(i: number): Program {
  seed = 11 + i * 7919;
  const two = rnd() < 0.75;
  const beds = pick([2, 3, 3, 4]);
  const ground: Room[] = [R("Antre", "antre", "sirkulasyon", 4 + rnd() * 4), R("Salon", "salon", "gunduz", 26 + rnd() * 14), R("Mutfak", "mutfak", "gunduz", 10 + rnd() * 6), R("Misafir WC", "wc", "servis", 2 + rnd() * 1.5), R("Hol", "hol", "sirkulasyon", 8)];
  if (rnd() < 0.5) ground.push(R("Kiler", "kiler", "servis", 3));
  if (rnd() < 0.5) ground.push(R("Yemek", "yemek", "gunduz", 12 + rnd() * 5));
  if (rnd() < 0.4) ground.push(R("Çalışma Odası", "calisma", "gunduz", 9 + rnd() * 4));
  const night: Room[] = [R("Ebeveyn Yatak Odası", "ebeveyn", "gece", 14 + rnd() * 5), R("Ebeveyn Banyosu", "banyo", "gece", 4.5)];
  if (rnd() < 0.5) night.push(R("Giyinme", "giyinme", "gece", 5));
  for (let k = 1; k < beds; k++) night.push(R(`Yatak Odası ${k}`, pick(["yatak", "cocuk"]) as RoomType, "gece", 10 + rnd() * 4));
  night.push(R("Banyo", "banyo", "gece", 5 + rnd()));
  night.push(R("Kat Holü", "hol", "sirkulasyon", 8));
  const floors: Program["floors"] = two
    ? [{ level: 0, name: "Zemin Kat", rooms: ground }, { level: 1, name: "1. Kat", rooms: night }]
    : [{ level: 0, name: "Zemin Kat", rooms: [...ground, ...night.filter((r) => r.type !== "hol")] }];
  const biggest = Math.max(...floors.map((f) => f.rooms.reduce((s, r) => s + r.area, 0)));
  const fp = biggest * (1.1 + rnd() * 0.25);
  const ratio = pick([0.55, 0.7, 0.9, 1.2, 1.5, 1.8]); // W / D
  const W = Math.round(Math.sqrt(fp * ratio) * 10) / 10, D = Math.round((fp / W) * 10) / 10;
  return { ...SAMPLES[2].program, projectName: `R${i}`, floors, footprint: { width: W, depth: D }, roof: "kirma", design: {} } as Program;
}

const isMain = process.argv[1]?.includes("test-plan-quality");
if (isMain) {
  let failures = 0;
  const ok = (c: unknown, m: string) => { if (c) console.log(`  ✓ ${m}`); else { failures++; console.log(`  ✗ ${m}`); } };
  const tot = { strips: 0, narrowBeds: 0, antre: 0, smallStrips: 0, noTable: 0, rooms: 0 };
  const add = (q: Quality) => { for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] += k === "rooms" ? q.rooms : (q[k] as string[]).length; };
  console.log("Örnekler");
  for (const s of SAMPLES) {
    const q = planQuality(buildLayout(s.program));
    add(q);
    const bad = [...q.strips, ...q.narrowBeds, ...q.antre, ...q.smallStrips, ...q.noTable];
    console.log(`  ${s.key}: ${bad.length ? bad.join(" · ") : "temiz"}`);
  }
  const N = Number(process.env.N ?? 80);
  let wetUp = 0, unstacked = 0, wcs = 0, farWc = 0;
  // oturum sınıfları: sığ (D < 8 m), dar (W < 6.5 m), derin (D > 14 m)
  const cls: Record<string, { rooms: number; bad: number }> = { sig: { rooms: 0, bad: 0 }, dar: { rooms: 0, bad: 0 }, derin: { rooms: 0, bad: 0 } };
  let entOk = 0, rotated = 0, single = 0;
  for (let i = 0; i < N; i++) for (const v of VARIANTS) {
    const L = buildLayout(randomHouse(i), { variant: v.id });
    const q = planQuality(L);
    add(q);
    const k = L.D < 8 ? "sig" : L.W < 6.5 ? "dar" : L.D > 14 ? "derin" : null;
    if (k) { cls[k].rooms += q.rooms; cls[k].bad += new Set([...q.strips, ...q.narrowBeds]).size; }
    if (L.knobs?.rotate) rotated++;
    if (L.knobs?.single) single++;
    if (L.knobs?.rotate || L.knobs?.single) {
      const g = L.floors.find((f) => f.level === 0)!;
      if (g.openings.some((o) => o.kind === "entrance" && o.orient === "h" && Math.abs(o.line) < 0.01)) entOk++;
    }
    wetUp += L.floors.slice(1).reduce((s, f) => s + f.rooms.filter((r) => ["banyo", "wc", "camasir"].includes(r.type)).length, 0);
    unstacked += unstackedWet(L).length;
    for (const p of mepPlan(L).pipes) if (p.kind === "atik" && p.dia >= 100) { wcs++; if (p.pts.slice(1).reduce((s, q, k) => s + Math.abs(q[0] - p.pts[k][0]) + Math.abs(q[1] - p.pts[k][1]), 0) > 3.5) farWc++; }
  }
  const pct = (n: number) => `${n} (${((n / tot.rooms) * 100).toFixed(1)}%)`;
  console.log(`\n${tot.rooms} mahal: şerit yaşama mahali ${pct(tot.strips)}, dar yatak odası ${pct(tot.narrowBeds)}, şerit antre ${pct(tot.antre)}, şerit ıslak/servis ${pct(tot.smallStrips)}, masasız yemek ${tot.noTable}`);
  console.log(`üst katta alttaki ıslak hacmin üstüne gelmeyen ıslak hacim ${unstacked}/${wetUp} (${((unstacked / wetUp) * 100).toFixed(1)}%), kolona 3,5 m'den uzak klozet ${farWc}/${wcs}`);
  const cp = (k: string) => `${cls[k].bad}/${cls[k].rooms} (${((cls[k].bad / Math.max(1, cls[k].rooms)) * 100).toFixed(1)}%)`;
  console.log(`şerit / dar oda — sığ oturum ${cp("sig")}, dar oturum ${cp("dar")}, derin oturum ${cp("derin")}; tek bant ${single}, döndürülmüş ${rotated} plan`);
  if (!process.env.NOASSERT) {
    ok(cls.sig.bad / cls.sig.rooms < 0.08, `Sığ oturumda (D < 8 m) şerit / dar oda < %8 (önce %11.4) (${cp("sig")})`);
    ok(cls.derin.bad / cls.derin.rooms < 0.03, `Derin oturumda (D > 14 m) şerit / dar oda < %3 (önce %11.0) (${cp("derin")})`);
    ok(cls.dar.bad / Math.max(1, cls.dar.rooms) < 0.05, `Dar oturumda (W < 6.5 m) şerit / dar oda < %5 (${cp("dar")})`);
    {
      // mimar sütun sınırını sürükleyince plan aramasının seçtiği düzen (tek bant / döndürme / taşımalar) korunur
      const p = randomHouse(25), L0 = buildLayout(p);
      const c = L0.floors[0].cols.find((x) => x.xs.length);
      const L1 = c ? buildLayout(p, { cols: { [c.key]: c.xs.map((x, k) => (k === 0 ? x + 0.2 : x)) }, planKnobs: L0.knobs }) : L0;
      ok(!!L0.knobs?.single && JSON.stringify(L1.knobs) === JSON.stringify(L0.knobs) && L1.floors[0].rooms.length === L0.floors[0].rooms.length, "Elle düzenlemede seçilen plan düzeni korunuyor");
    }
    ok(entOk === rotated + single, `Tek bant / döndürülmüş planlarda giriş sokak cephesinde (${entOk}/${rotated + single})`);
    const villa = planQuality(buildLayout(SAMPLES[3].program));
    ok(!villa.strips.some((s) => s.includes("1. Kat")), "Villa 1. kat: çocuk odaları şerit değil");
    ok(!villa.antre.length, "Villa: antre şerit değil");
    ok(!SAMPLES.some((s) => planQuality(buildLayout(s.program)).noTable.length), "Örneklerde yemek alanında masa var");
    ok(tot.strips / tot.rooms < 0.04, `Şerit yaşama mahali oranı < %4 (önce %10.4, sonra %6.0) (${pct(tot.strips)})`);
    ok(tot.narrowBeds / tot.rooms < 0.03, `Dar yatak odası < %3 (önce %3.8) (${pct(tot.narrowBeds)})`);
    ok(unstacked / wetUp < 0.45, `Üst üste gelmeyen ıslak hacim < %45 (önce %66.7) (${unstacked}/${wetUp})`);
    ok(farWc / wcs < 0.05, `Kolona uzak klozet < %5 (önce %40.6) (${farWc}/${wcs})`);
    ok(tot.smallStrips / tot.rooms < 0.01, `Şerit ıslak / servis hacmi < %1 (önce %2.9) (${pct(tot.smallStrips)})`);
    ok(tot.antre / tot.rooms < 0.015, `Şerit antre oranı < %1.5 (önce %2.2) (${pct(tot.antre)})`);
    console.log(failures ? `\n${failures} sorun` : "\nTümü geçti");
    process.exit(failures ? 1 : 0);
  }
}
