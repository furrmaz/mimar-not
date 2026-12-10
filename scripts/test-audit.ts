// Proje denetimi + tesisat şeması + 3D katmanlar: npm run test:audit
import * as THREE from "three";
import { buildLayout, VARIANTS } from "../src/geometry/layout";
import { projectAudit } from "../src/geometry/audit";
import { mepPlan } from "../src/geometry/mep";
import { buildModel, LAYERS } from "../src/geometry/model3d";
import { SAMPLE_PROGRAM } from "../src/sample";
import { SITE_PROGRAM } from "../src/sample-site";
import { VILLA_PROGRAM } from "./fixture-villa-yol-alti";
import type { Program } from "../src/shared/schema";
import { blockView } from "../src/geometry/blocks";

let failures = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log(`  ✓ ${msg}`);
  else { failures++; console.log(`  ✗ ${msg}`); }
};
const inside = (L: ReturnType<typeof buildLayout>, x: number, y: number) => x >= -0.5 && x <= L.W + 0.5 && y >= -0.5 && y <= L.D + 0.5;

for (const [name, p] of [["örnek", SAMPLE_PROGRAM], ["arsa (apartman bloğu)", blockView(SITE_PROGRAM, 0)], ["villa", VILLA_PROGRAM]] as [string, Program][]) {
  console.log(`\n${name}`);
  for (const v of VARIANTS) {
    const L = buildLayout(p, { variant: v.id });
    const a = projectAudit(p, L);
    const mp = mepPlan(L);
    if (v.id === VARIANTS[0].id || process.env.V) {
      console.log(`  v${v.id}: ${a.errors} hata, ${a.warnings} uyarı, ${a.tips} öneri, ${a.passed} geçti · ${mp.shafts.length} şaft, ${mp.totals.fixtures} armatür, pis su ${mp.totals.atik} m, temiz su ${mp.totals.temiz} m, ${mp.points.length} pano/kombi`);
      for (const i of a.items.filter((x) => x.severity !== "oneri").slice(0, 8)) console.log(`     ${i.severity} [${i.category}] ${i.floor ?? ""} ${i.text}`);
      for (const n of mp.notes) console.log(`     not: ${n}`);
    }
    ok(a.items.every((i) => !i.at || (Number.isFinite(i.at.x) && inside(L, i.at.x, i.at.y))), `v${v.id} denetim işaretleri bina içinde`);
    const wet = L.floors.reduce((s, f) => s + f.rooms.filter((r) => ["banyo", "wc", "camasir", "mutfak"].includes(r.type)).length, 0);
    ok(wet === 0 || mp.shafts.length > 0, `v${v.id} ıslak hacimler şafta bağlı (${mp.shafts.length} şaft)`);
    ok(mp.shafts.every((s) => s.levels.every((lv) => L.floors.find((f) => f.level === lv)!.rooms.some((r) => s.rect.x >= r.rect.x - 0.01 && s.rect.x + s.rect.w <= r.rect.x + r.rect.w + 0.01 && s.rect.y >= r.rect.y - 0.01 && s.rect.y + s.rect.h <= r.rect.y + r.rect.h + 0.01))), `v${v.id} şaftlar her katta bir ıslak hacmin içinde`);
    ok(mp.points.some((q) => q.kind === "pano"), `v${v.id} elektrik panosu var`);
    ok(Number.isFinite(mp.totals.atik) && mp.totals.atik > 0, `v${v.id} pis su metrajı`);
    // 3D: ayrık görünüm ve katmanlar
    const all = Object.fromEntries(LAYERS.map((l) => [l.id, true]));
    const m = buildModel(L, { showRoof: true, maxLevel: null, cutaway: true, explode: 3, layers: all });
    const ys = m.children.filter((c) => c.userData.floorLevel != null).map((c) => c.position.y);
    ok(ys.every((y, i) => i === 0 || y > ys[i - 1]), `v${v.id} ayrık görünümde katlar yukarı doğru ayrılıyor`);
    let cols = 0, pipes = 0, untagged = 0;
    m.traverse((o) => { if ((o as THREE.Mesh).isMesh) { if (!o.userData.layer) untagged++; if (o.userData.layer === "tasiyici") cols++; if (o.userData.layer === "tesisat") pipes++; } });
    ok(untagged === 0 && cols > 0 && pipes > 0, `v${v.id} katmanlar: ${cols} taşıyıcı, ${pipes} tesisat ağı, etiketsiz ${untagged}`);
    const hidden = buildModel(L, { showRoof: true, maxLevel: null, cutaway: false, layers: { duvar: false } });
    let vis = 0;
    hidden.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.userData.layer === "duvar" && o.visible) { let p: THREE.Object3D | null = o, seen = true; while (p) { if (!p.visible) seen = false; p = p.parent; } if (seen) vis++; } });
    ok(vis === 0, `v${v.id} kapalı katman görünmüyor`);
  }
}
console.log(failures ? `\n${failures} hata` : "\nHepsi geçti");
process.exit(failures ? 1 : 0);
