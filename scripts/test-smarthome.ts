// Akıllı ev ön planı ve Youvam bağlantıları: npm run test:smarthome
import { buildLayout } from "../src/geometry/layout";
import { blockView } from "../src/geometry/blocks";
import { smartHomePlan, SMART_PACKAGES, type SmartPackage } from "../src/geometry/smarthome";
import { youvamQuoteMessage, youvamQuoteUrl, youvamWhatsappUrl } from "../src/partners/youvam";
import { SAMPLE_PROGRAM } from "../src/sample";
import { SITE_PROGRAM } from "../src/sample-site";
import { VILLA_PROGRAM } from "./fixture-villa-yol-alti";
import type { Program } from "../src/shared/schema";

let failures = 0;
const ok = (c: unknown, m: string) => { if (c) console.log(`  ✓ ${m}`); else { failures++; console.log(`  ✗ ${m}`); } };
const all = new Set<SmartPackage>(SMART_PACKAGES.map((p) => p.id));
for (const [name, p] of [["örnek", SAMPLE_PROGRAM], ["arsa", SITE_PROGRAM], ["villa", VILLA_PROGRAM]] as [string, Program][]) {
  console.log(`\n${name}`);
  const L = buildLayout(blockView(p), { variant: 0 });
  const plan = smartHomePlan(L);
  const n = (k: string) => plan.totals.find((d) => d.kind === k)?.count ?? 0;
  console.log(`  ${plan.homes} konut, ${plan.typology}, ${plan.areaPerHome} m² · ` + plan.totals.map((d) => `${d.count} ${d.kind}`).join(", "));
  ok(plan.rooms.length > 0, "mahallere cihaz atandı");
  ok(n("panel") === plan.homes && n("gateway") === plan.homes && n("termostat") === plan.homes, "konut başına bir panel, ağ geçidi, termostat");
  ok(n("kilit") === plan.homes && n("interkom") === plan.homes, "konut başına bir kilit ve interkom");
  ok(n("perde") > 0, "pencerelere perde motoru");
  ok(n("su") > 0 && n("duman") > 0, "ıslak hacim ve mutfak sensörleri");
  const msg = youvamQuoteMessage({ project: p.projectName, ref: "MN-0007", office: "Test Mimarlık", typology: plan.typology, areaPerHome: plan.areaPerHome, homes: plan.homes, packages: all, totals: plan.totals });
  ok(msg.includes("MN-0007") && msg.includes("akıllı ev teklifi"), "WhatsApp mesajı referans kodunu taşır");
  const only = new Set<SmartPackage>(["kilit"]);
  const m2 = youvamQuoteMessage({ project: "x", typology: plan.typology, areaPerHome: plan.areaPerHome, homes: 1, packages: only, totals: plan.totals });
  ok(m2.includes("Akıllı kapı kilidi") && !m2.includes("Duman"), "paket süzgeci mesaja uygulanır");
  if (name === "örnek") console.log(msg.split("\n").map((l) => "    " + l).join("\n"));
}
const u = new URL(youvamQuoteUrl("MN-0007"));
ok(u.hostname === "www.youvam.com" && u.searchParams.get("utm_source") === "planhane" && u.searchParams.get("ref") === "MN-0007" && u.hash === "#iletisim", "teklif bağlantısı UTM + ref taşır");
ok(youvamWhatsappUrl({ project: "x", typology: "2+1", areaPerHome: 90, homes: 1, packages: all, totals: [] }).startsWith("https://wa.me/905438826620?text="), "WhatsApp numarası");
console.log(failures ? `\n${failures} hata` : "\nTamam");
process.exit(failures ? 1 : 0);
