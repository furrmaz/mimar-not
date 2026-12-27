// CAD düzenleyici geometrisi denetimi: npm run test:cad
// Otomatik planı çizime açar; akıllı duvar kesimi, kırp/uzat/birleştir/ötele/döndür/aynala, pafta SVG'si ve DXF'i denetler.
// Çıktı klasörü verilirse (npx tsx scripts/test-cad.ts <klasör>) örnek DXF ve SVG'yi yazar.
import fs from "node:fs";
import { buildLayout } from "../src/geometry/layout";
import { buildDXF } from "../src/geometry/dxf";
import { planSVG } from "../src/geometry/svg";
import { SAMPLE_PROGRAM } from "../src/sample";
import type { CadEnt, Program } from "../src/shared/schema";
import { cadKey, explodeFloor, extend, fillet, floorSig, mirror, offset, rotate, trim, wallPieces, dist, arcFrom3, hitDist } from "../src/geometry/cad";

const dir = process.argv[2];
let failures = 0;
const ok = (c: boolean, msg: string) => { if (!c) { failures++; console.log("  ✗ " + msg); } else console.log("  ✓ " + msg); };
const near = (a: number, b: number, t = 1e-3) => Math.abs(a - b) < t;

const P: Program = structuredClone(SAMPLE_PROGRAM);
const L = buildLayout(P);
const fl = L.floors.find((f) => f.level === 0)!;
const ents = explodeFloor(L, fl);
const walls = ents.filter((e) => e.type === "wall");
const opens = ents.filter((e) => e.type === "open");
console.log("Planı çizime açma");
ok(walls.length === fl.wallLines.length, `duvar sayısı ${walls.length} = ${fl.wallLines.length}`);
ok(opens.length === fl.openings.length, `açıklık sayısı ${opens.length} = ${fl.openings.length}`);
ok(ents.some((e) => e.type === "text" && e.s.includes("m²")), "mahal yazıları alanla");
ok(ents.some((e) => e.layer === "A-MOBILYA"), "mobilya");
ok(ents.filter((e) => e.type === "dim").length === 2, "toplam ölçüler");
// akıllı duvar: açıklıkların kestiği toplam boşluk = otomatik plandaki boşluk
const len = (ps: [number, number][][]) => ps.reduce((s, [a, b]) => s + dist(a, b), 0);
const cadLen = walls.reduce((s, w) => s + len(wallPieces(w as Extract<CadEnt, { type: "wall" }>, opens as Extract<CadEnt, { type: "open" }>[])), 0);
const autoLen = fl.walls.reduce((s, w) => s + (w.b - w.a), 0);
ok(near(cadLen, autoLen, 0.05), `duvar parçaları toplamı ${cadLen.toFixed(2)} ≈ otomatik ${autoLen.toFixed(2)} m`);

console.log("Düzenleme komutları");
const id = (s: string) => s;
const base: CadEnt[] = [
  { id: id("h"), layer: "A-CIZIM", type: "line", a: [0, 0], b: [10, 0] },
  { id: id("v1"), layer: "A-CIZIM", type: "line", a: [3, -2], b: [3, 2] },
  { id: id("v2"), layer: "A-CIZIM", type: "line", a: [6, -2], b: [6, 2] },
];
const tr = trim(base, "h", [4.5, 0])!;
const hs = tr.filter((e) => e.type === "line" && e.a[1] === 0 && e.b[1] === 0) as Extract<CadEnt, { type: "line" }>[];
ok(hs.length === 2 && hs.some((e) => near(e.b[0], 3)) && hs.some((e) => near(e.a[0], 6)), "kırp: iki kesişim arası silindi");
const ex = extend([{ id: "a", layer: "A-CIZIM", type: "line", a: [0, 0], b: [2, 0] }, base[2]], "a", [1.9, 0])!;
ok(near((ex[0] as Extract<CadEnt, { type: "line" }>).b[0], 6), "uzat: sınıra kadar");
const fw: CadEnt[] = [
  { id: "w1", layer: "A-DUVAR", type: "wall", a: [0, 0], b: [4, 0], t: 0.2 },
  { id: "w2", layer: "A-DUVAR", type: "wall", a: [5, 1], b: [5, 4], t: 0.2 },
];
const fr = fillet(fw, "w1", [1, 0], "w2", [5, 3])!;
const w1 = fr[0] as Extract<CadEnt, { type: "wall" }>, w2 = fr[1] as Extract<CadEnt, { type: "wall" }>;
ok(near(w1.b[0], 5.1) && near(w2.a[1], -0.1), `birleştir: duvar köşesi dolu (${w1.b} / ${w2.a})`);
const of = offset(base[0], 0.25, [5, 1])! as Extract<CadEnt, { type: "line" }>;
ok(near(of.a[1], 0.25) && near(of.b[1], 0.25), "ötele: tıklanan tarafa paralel");
const ro = rotate(base[0], [0, 0], 90) as Extract<CadEnt, { type: "line" }>;
ok(near(ro.b[0], 0) && near(ro.b[1], 10), "döndür 90°");
const mi = mirror({ id: "d", layer: "A-KAPI", type: "open", kind: "door", c: [2, 0], w: 0.9, ang: 0, t: 0.1, swing: 1, hand: -1 }, [0, 0], [10, 0]) as Extract<CadEnt, { type: "open" }>;
ok(mi.swing === -1, "aynala: kapı açılışı ters döner");
const arc = arcFrom3([1, 0], [0, 1], [-1, 0])!;
ok(near(arc.r, 1) && near(arc.c[0], 0) && near(arc.c[1], 0) && near(arc.a0, 0) && near(arc.a1, 180), "3 noktalı yay");
ok(hitDist(fw[0], [2, 0.05]) === 0, "duvar içine tıklama seçer");

console.log("Pafta ve DXF");
// çizime açılmış zemin kat: kapı 1 m kaydırılır, yeni duvar eklenir
const moved = ents.map((e) => (e === opens[0] && e.type === "open" ? { ...e, c: [e.c[0] + (e.ang === 0 ? 0.3 : 0), e.c[1] + (e.ang === 0 ? 0 : 0.3)] as [number, number] } : e));
moved.push({ id: "yeni", layer: "A-DUVAR", type: "wall", a: [1, 1], b: [3, 1], t: 0.1 });
const P2: Program = { ...P, design: { ...(P.design ?? {}), cad: { [cadKey(P.blockIndex, 0)]: { exploded: true, sig: floorSig(fl), ents: moved } }, cadLayers: [{ name: "A-PEYZAJ", color: "#22aa55" }] } };
P2.design!.cad![cadKey(P.blockIndex, 1)] = { ents: [{ id: "n1", layer: "A-PEYZAJ", type: "circle", c: [2, 2], r: 0.5 }, { id: "n2", layer: "A-YAZI", type: "text", p: [4, 4], h: 0.2, s: "Not" }] };
const L2 = buildLayout(P2);
const svg0 = planSVG(L2, L2.floors.find((f) => f.level === 0)!, P2);
ok(svg0.includes("polygon") && !svg0.includes("SOKAK CEPHESİ"), "çizime açılan kat paftası çizimden üretilir");
const f1 = L2.floors.find((f) => f.level === 1);
if (f1) {
  const svg1 = planSVG(L2, f1, P2);
  ok(svg1.includes("SOKAK CEPHESİ") && svg1.includes(">Not<"), "eklenen çizim otomatik planın üstünde");
}
const dxf = new TextDecoder().decode(buildDXF(L2, P2, "cm"));
ok(dxf.includes("MM-DUVA-KES") && dxf.includes("A-PEYZAJ") && dxf.includes("MM-GENL-YAZI"), "DXF: CAD katmanları tanımlı");
const layerTable = dxf.split("\r\n");
const declared = new Set<string>();
for (let i = 0; i < layerTable.length - 3; i++) if (layerTable[i] === "  0" && layerTable[i + 1] === "LAYER") { for (let j = i; j < i + 30; j++) if (layerTable[j] === "  2") { declared.add(layerTable[j + 1]); break; } }
const used = new Set<string>();
for (let i = 0; i < layerTable.length - 1; i++) if (layerTable[i] === "  8") used.add(layerTable[i + 1]);
const missing = [...used].filter((l) => !declared.has(l));
ok(missing.length === 0, `DXF: kullanılan tüm katmanlar tanımlı${missing.length ? " (eksik: " + missing.join(", ") + ")" : ""}`);
if (dir) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${dir}/cad-ornek.dxf`, dxf); fs.writeFileSync(`${dir}/cad-zemin.svg`, svg0); }

console.log(failures ? `\n${failures} hata` : "\nTümü geçti");
process.exit(failures ? 1 : 0);
