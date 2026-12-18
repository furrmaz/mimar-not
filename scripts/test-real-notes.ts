// 20 gerçekçi görüşme notunu baştan sona çalıştırır: npm run test:notes
// Varsayılan: notlardan beklenen program (scripts/real-notes/cases.ts) üretim kodunun yolundan geçer (parseWire → finalizeWire).
// Gerçek API: ANTHROPIC_API_KEY=... npm run test:notes -- --api   (her not ≈ 0,2 $; çıktı /tmp/planhane-notes/*.json)
// Her proje için: tip düzeltme, bütün bloklar × plan alternatifleri, yerleşim denetimi, proje denetimi (yönetmelik dahil),
// DXF, IFC, plan/kesit/cephe/vaziyet SVG'leri, 3D model, tesisat, taşıyıcı sistem, metraj, mobilya ve çizelgeler.
import * as fs from "node:fs";
import { CASES } from "./real-notes/cases";
import { parseWire, finalizeWire, generateWithClaude } from "../src/shared/generate";
import { guessRoomType, type Program } from "../src/shared/schema";
import { buildLayout, VARIANTS, isParking, isPool, type BuildingLayout } from "../src/geometry/layout";
import { blockView, isMultiBlock } from "../src/geometry/blocks";
import { projectAudit } from "../src/geometry/audit";
import { buildDXF } from "../src/geometry/dxf";
import { buildIFC } from "../src/geometry/ifc";
import { planSVG, sectionSVG, elevationSVG, sitePlanSVG } from "../src/geometry/svg";
import { buildModel } from "../src/geometry/model3d";
import { mepPlan } from "../src/geometry/mep";
import { structurePlan } from "../src/geometry/structure";
import { takeoff } from "../src/geometry/takeoff";
import { furnishFloor } from "../src/geometry/furniture";
import { roomSchedule, openingSchedule } from "../src/geometry/schedules";
import { analysisSVG } from "../src/geometry/analysis";
import { floorProblems } from "../src/geometry/layoutcheck";

const useApi = process.argv.includes("--api");
const only = process.env.CASE;
let failures = 0;
const fail = (ctx: string, msg: string) => { failures++; console.log(`  ✗ ${ctx}: ${msg}`); };
const ok = (cond: unknown, ctx: string, msg: string) => { if (!cond) fail(ctx, msg); };

async function programFor(c: (typeof CASES)[number]): Promise<{ program: Program; warnings: string[] } | null> {
  if (!useApi) {
    const r = parseWire(c.wire);
    if ("error" in r) { fail(c.id, `şemaya uymadı: ${r.error}`); return null; }
    return finalizeWire(r.wire);
  }
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const out = await generateWithClaude(new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY }), { notes: c.notes });
  if (!out) return null;
  fs.mkdirSync("/tmp/planhane-notes", { recursive: true });
  fs.writeFileSync(`/tmp/planhane-notes/${c.id}.json`, JSON.stringify(out.program, null, 1));
  return { program: out.program, warnings: out.warnings };
}

const summary: string[] = [];
for (const c of CASES) {
  if (only && !c.id.startsWith(only)) continue;
  console.log(`\n${c.id} — ${c.title}`);
  let res: Awaited<ReturnType<typeof programFor>>;
  try { res = await programFor(c); } catch (e) { fail(c.id, `üretim hatası: ${(e as Error).message}`); continue; }
  if (!res) continue;
  const { program: p, warnings } = res;
  for (const w of warnings) console.log(`   uyarı: ${w}`);

  // Oda tipleri: adı bilinen bir tipi işaret ettiği halde "diger" kalan oda olmamalı
  const allRooms = [...p.floors.flatMap((f) => f.rooms), ...(p.unitTypes ?? []).flatMap((u) => u.rooms), ...(p.blocks ?? []).flatMap((b) => b.floors.flatMap((f) => f.rooms))];
  for (const r of allRooms) {
    const g = guessRoomType(r.name);
    if (r.type === "diger" && g && g !== "diger" && !isParking(r) && !isPool(r)) fail(c.id, `"${r.name}" tipi kayboldu (diger, beklenen ${g})`);
  }

  const views = isMultiBlock(p) ? p.blocks!.map((_, i) => blockView(p, i)) : [p];
  const seenAudit = new Map<string, boolean>();
  for (const [bi, v] of views.entries()) {
    if (bi > 0 && p.blocks![bi].sameAs) continue; // aynı blok: bir kez yeter
    for (const variant of VARIANTS) {
      const ctx = `${c.id}${views.length > 1 ? ` ${p.blocks![bi].name}` : ""} ${variant.short}`;
      let L: BuildingLayout;
      try { L = buildLayout(v, { ...(v.design ?? {}), variant: variant.id }); } catch (e) { fail(ctx, `plan kurulamadı: ${(e as Error).message}`); continue; }
      const ground = L.floors.find((f) => f.level >= 0)?.level ?? L.floors[0].level;
      for (const fl of L.floors) for (const m of floorProblems(L, fl, ground)) fail(`${ctx} ${fl.name}`, m);

      // İstenen her kapalı mekân planda olmalı
      const want = v.floors.flatMap((f) => f.rooms.filter((r) => r.zone !== "dis" && !isParking(r) && !isPool(r) && r.type !== "balkon" && r.type !== "teras").map((r) => `${f.level}|${r.unit ?? ""}|${r.name}`));
      const placed = new Set(L.floors.flatMap((f) => f.rooms.map((r) => `${f.level}|${r.unit ?? ""}|${r.name}`)));
      const missing = want.filter((k) => !placed.has(k));
      ok(!missing.length, ctx, `planda olmayan mekânlar: ${missing.slice(0, 5).join(", ")}`);
      ok(L.floors.length <= 1 || L.stair, ctx, "çok katlı binada merdiven yok");
      // Yangın Yön. md. 48: 21,50 m üstü apartmanda iki kaçış merdiveni, ikincisi yangın kapılı
      if (L.apartment && L.floors.length * L.H > 21.5) {
        ok(L.stair2, ctx, "21,50 m üstü apartmanda ikinci kaçış merdiveni yok");
        for (const fl of L.floors) ok(fl.rooms.some((r) => r.name === "Kaçış Merdiveni") && fl.openings.some((o) => o.id.includes("-yk")), `${ctx} ${fl.name}`, "kaçış merdiveni ya da yangın kapısı eksik");
      }

      const a = projectAudit(v, L);
      for (const it of a.items) if (it.rule) seenAudit.set(it.rule, (seenAudit.get(it.rule) ?? false) || it.severity !== "oneri");
      if (variant.id === 0) {
        const regs = a.items.filter((i) => i.category === "Yönetmelik" && i.severity !== "oneri");
        summary.push(`${c.id.padEnd(28)} ${String(L.floors.length).padStart(2)} kat · ${String(a.errors).padStart(2)} hata ${String(a.warnings).padStart(2)} uyarı ${String(a.passed).padStart(3)} geçti · yönetmelik: ${regs.map((i) => i.rule).join(", ") || "—"}`);
        for (const i of a.items.filter((x) => x.category === "Yönetmelik" || x.category === "İmar")) console.log(`   ${i.severity} [${i.category}${i.rule ? ` ${i.rule}` : ""}] ${i.text}`);
      }

      // Çıktılar: hiçbiri hata vermemeli, NaN / Infinity içermemeli
      const outputs: [string, () => string][] = [
        ["DXF", () => new TextDecoder().decode(buildDXF(L, v, "cm"))],
        ["IFC", () => buildIFC(L, v)],
        ["kesit", () => sectionSVG(L, v)],
        ["cephe", () => (["front", "back", "left", "right"] as const).map((f) => elevationSVG(L, v, f)).join("")],
        ["vaziyet", () => sitePlanSVG(L, v)],
        ["planlar", () => L.floors.map((f) => planSVG(L, f, v, { mep: true })).join("")],
        ["analiz", () => L.floors.map((f) => analysisSVG(L, f, v)).join("")],
        ["tesisat", () => JSON.stringify(mepPlan(L))],
        ["taşıyıcı", () => JSON.stringify(structurePlan(L))],
        ["metraj", () => JSON.stringify(takeoff(L))],
        ["mobilya", () => JSON.stringify(L.floors.map((f) => furnishFloor(f)))],
        ["çizelgeler", () => JSON.stringify([roomSchedule(L), openingSchedule(L, v)])],
        ["3D", () => { const m = buildModel(L, { showRoof: true, maxLevel: null, cutaway: false }); let n = 0, bad = 0; m.traverse((o) => { n++; if (![o.position.x, o.position.y, o.position.z].every(Number.isFinite)) bad++; }); return bad ? `NaN ${bad}/${n}` : `ok ${n}`; }],
      ];
      for (const [name, fn] of outputs) {
        try {
          const s = fn();
          if (/\bNaN\b|Infinity/.test(s)) fail(ctx, `${name} çıktısında NaN/Infinity`);
        } catch (e) { fail(ctx, `${name} hata verdi: ${(e as Error).message}`); }
      }
    }
  }
  for (const [rule, want] of Object.entries(c.expect ?? {})) {
    const got = seenAudit.get(rule) ?? false;
    ok(got === want, c.id, `yönetmelik maddesi "${rule}" ${want ? "uyarmalıydı" : "uyarmamalıydı"}`);
  }
}

console.log(`\nÖzet (A planı):\n${summary.join("\n")}`);
console.log(failures ? `\n${failures} sorun` : "\nHepsi geçti");
process.exit(failures ? 1 : 0);
