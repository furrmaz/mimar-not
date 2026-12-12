// Örnek programların kat planlarını SVG olarak yazar: OUT=/tmp/plans npx tsx scripts/render-plans.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { buildLayout } from "../src/geometry/layout";
import { planSVG } from "../src/geometry/svg";
import { SAMPLES } from "./fixture-plan-samples";

const out = process.env.OUT ?? "/tmp/plans";
mkdirSync(out, { recursive: true });
for (const { key, program } of SAMPLES) {
  const L = buildLayout(program);
  L.floors.forEach((f) => {
    writeFileSync(`${out}/${key}-${f.level}.svg`, planSVG(L, f, program));
    console.log(key, f.name, f.rooms.map((r) => `${r.name} ${r.rect.w.toFixed(1)}×${r.rect.h.toFixed(1)}`).join(" | "));
  });
}
