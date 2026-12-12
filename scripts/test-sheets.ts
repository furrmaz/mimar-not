// Analiz paftası, mahal / kapı-pencere listesi ve detay paftaları: npm run test:sheets
// OUT=klasör verilirse SVG'leri yazar (görsel kontrol için).
import fs from "node:fs";
import path from "node:path";
import { buildLayout, VARIANTS } from "../src/geometry/layout";
import { analysisSVG, dailyRoutes, floorGraph, daylight } from "../src/geometry/analysis";
import { roomSchedule, openingSchedule, roomScheduleSVG, openingScheduleSVG, roomScheduleCSV } from "../src/geometry/schedules";
import { DETAILS, detailSVG } from "../src/geometry/details";
import { SAMPLE_PROGRAM } from "../src/sample";
import { SITE_PROGRAM } from "../src/sample-site";
import { VILLA_PROGRAM } from "./fixture-villa-yol-alti";
import { blockView } from "../src/geometry/blocks";
import type { Program } from "../src/shared/schema";

let failures = 0;
const ok = (c: unknown, m: string) => { if (c) console.log(`  ✓ ${m}`); else { failures++; console.log(`  ✗ ${m}`); } };
const out = process.env.OUT;
if (out) fs.mkdirSync(out, { recursive: true });
const valid = (s: string) => s.startsWith("<svg") && s.endsWith("</svg>") && !/NaN|undefined|Infinity/.test(s);

for (const [name, p] of [["örnek", SAMPLE_PROGRAM], ["apartman bloğu", blockView(SITE_PROGRAM, 0)], ["villa", VILLA_PROGRAM]] as [string, Program][]) {
  console.log(`\n${name}`);
  for (const v of VARIANTS.slice(0, process.env.V ? VARIANTS.length : 2)) {
    const L = buildLayout(p, { variant: v.id });
    const routes = dailyRoutes(L);
    for (const f of L.floors) {
      const g = floorGraph(f);
      const svg = analysisSVG(L, f, p);
      ok(valid(svg), `v${v.id} ${f.name}: analiz paftası geçerli SVG (${g.nodes.length} düğüm, ${g.links.length} bağ)`);
      if (out && v.id === VARIANTS[0].id) fs.writeFileSync(path.join(out, `${name}-analiz-${f.level}.svg`), svg);
    }
    if (!L.apartment) {
      ok(routes.some((r) => r.id === "alisveris"), `v${v.id}: giriş → mutfak rotası bulundu (${routes.map((r) => `${r.name} ${r.length} m`).join(", ")})`);
      ok(routes.every((r) => r.length > 1 && r.length < 80), `v${v.id}: rota uzunlukları makul`);
    }
    const rooms = roomSchedule(L);
    const ops = openingSchedule(L, p);
    ok(rooms.length >= L.floors.reduce((s, f) => s + f.rooms.filter((r) => !r.void).length, 0), `v${v.id}: mahal listesinde tüm odalar (${rooms.length})`);
    ok(ops.reduce((s, o) => s + o.count, 0) === L.floors.reduce((s, f) => s + f.openings.length, 0), `v${v.id}: kapı-pencere listesi tüm açıklıkları sayar (${ops.length} tip)`);
    ok(new Set(ops.map((o) => o.code)).size === ops.length, `v${v.id}: doğrama tip kodları tekil`);
    ok(valid(roomScheduleSVG(L, p)) && valid(openingScheduleSVG(L, p)), `v${v.id}: liste paftaları geçerli SVG`);
    ok(roomScheduleCSV(L).startsWith("﻿No;Kat;Mahal"), `v${v.id}: CSV başlığı`);
    const living = L.floors.flatMap((f) => f.rooms.filter((r) => r.type === "salon").map((r) => daylight(L, f, r)));
    ok(living.every((d) => d > 0), `v${v.id}: salonların penceresi var (ışık oranı ${living.map((d) => d.toFixed(2)).join(", ")})`);
    if (out && v.id === VARIANTS[0].id) {
      fs.writeFileSync(path.join(out, `${name}-mahal.svg`), roomScheduleSVG(L, p));
      fs.writeFileSync(path.join(out, `${name}-dograma.svg`), openingScheduleSVG(L, p));
    }
  }
  for (const d of DETAILS) {
    const s = detailSVG(d.id, p);
    ok(valid(s), `detay ${d.name}`);
    if (out && name === "örnek") fs.writeFileSync(path.join(out, `detay-${d.id}.svg`), s);
  }
}
console.log(failures ? `\n${failures} kontrol başarısız` : "\nTüm kontroller geçti");
process.exit(failures ? 1 : 0);
