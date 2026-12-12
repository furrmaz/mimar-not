// Tadilat / kentsel dönüşüm karşılaştırması: oda farkları, yıkım-yapım duvarları, hak sahibi eşleştirmesi, istem metni.
import { SAMPLE_PROGRAM } from "../src/sample";
import { SITE_PROGRAM } from "../src/sample-site";
import type { Program } from "../src/shared/schema";
import { allLayouts, compareStats, demolition, demolitionSVG, matchOwners, roomDiff, toCsv, unitList, wallMinus } from "../src/geometry/compare";
import { buildUserContent } from "../src/shared/generate";

const ok = (c: boolean, m: string) => { console.log(c ? "✓" : "✗", "tadilat:", m); if (!c) process.exitCode = 1; };
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

// aynı program: fark yok
const ex: Program = clone(SAMPLE_PROGRAM);
const [B] = allLayouts(ex);
const same = demolition(B.L, allLayouts(clone(ex))[0].L);
ok(same.every((d) => d.removedLen === 0 && d.addedLen === 0), "aynı planda yıkılacak / yeni duvar yok");
ok(roomDiff(B.L, B.L).every((r) => r.change === "aynı"), "aynı planda bütün mekânlar 'aynı'");

// tadilat: üst katta iki çocuk odası birleşir, zemin katta çalışma odası kalkar, depo büyür
const pr: Program = clone(SAMPLE_PROGRAM);
const up = pr.floors.find((f) => f.level === 1)!;
up.rooms = up.rooms.filter((r) => r.name !== "Çocuk Odası 2");
up.rooms.find((r) => r.name === "Çocuk Odası 1")!.name = "Çocuk Odası";
up.rooms.find((r) => r.name === "Çocuk Odası")!.area = 22;
const gf = pr.floors.find((f) => f.level === 0)!;
gf.rooms = gf.rooms.filter((r) => r.name !== "Çalışma Odası");
gf.rooms.find((r) => r.name === "Salon")!.area = 42;
const [A] = allLayouts(pr);
ok(Math.abs(A.L.W - B.L.W) < 0.01 && Math.abs(A.L.D - B.L.D) < 0.01, "tadilatta oturum aynı kalır");
const rd = roomDiff(B.L, A.L);
ok(rd.some((r) => r.name === "Çocuk Odası 2" && r.change === "kaldırıldı"), "kaldırılan oda bulunur");
ok(rd.some((r) => r.name === "Çalışma Odası" && r.change === "kaldırıldı"), "kaldırılan çalışma odası bulunur");
ok(rd.some((r) => /Çocuk Odası 1 → Çocuk Odası/.test(r.name) && r.change === "büyüdü"), "yeniden adlandırılıp büyüyen oda eşleşir");
const dm = demolition(B.L, A.L);
const tot = dm.reduce((s, d) => s + d.removedLen + d.addedLen, 0);
ok(tot > 2, `iç düzen değişince duvar farkı çıkar (${tot.toFixed(1)} m)`);
ok(dm.every((d) => d.removed.every((w) => !w.exterior)), "dış duvarlar yıkılacak olarak işaretlenmez");
const svg = demolitionSVG(B.L, A.L, 1, "Test");
ok(svg.startsWith("<svg") && svg.includes("#d0342c") && svg.includes("Yıkılacak"), "yıkım / yapım paftası çizilir");
ok(wallMinus([{ orient: "h", line: 2, a: 0, b: 5, thickness: 0.1, exterior: false }], [{ orient: "h", line: 2.05, a: 1, b: 3, thickness: 0.1, exterior: false }]).map((w) => `${w.a.toFixed(2)}-${w.b.toFixed(2)}`).join(",") === "0.00-0.80,3.20-5.00", "duvar farkı tolerans içinde doğru kesilir");
const st = compareStats(ex, pr);
ok(st.find((s) => s.key === "bed")!.after === st.find((s) => s.key === "bed")!.before - 1, "özet: yatak odası sayısı 1 azalır");

// kentsel dönüşüm: mevcut 4 katlı, kat başına 2 daire (8 hak sahibi) → site programı
const old: Program = clone(SITE_PROGRAM);
old.blocks = [{ ...clone(SITE_PROGRAM.blocks![0]), name: "Eski Bina", sameAs: "" }];
old.blocks[0].floors = old.blocks[0].floors.filter((f) => f.level >= 0 && f.level <= 3).map((f) => ({ ...f, units: f.level === 0 ? ["2+1 Tip A", "2+1 Tip A"] : ["2+1 Tip A", "3+1 Tip B"] }));
const owners = unitList(old), units = unitList(SITE_PROGRAM);
ok(owners.length === 8, `mevcut binada 8 bağımsız bölüm (${owners.length})`);
const m = matchOwners(owners, units, 10);
ok(m.matches.length === 8 && m.matches.every((x) => x.ok && x.unit!.area >= x.owner.area * 1.1 - 0.05), "her hak sahibine %10 büyük daire");
ok(new Set(m.matches.map((x) => x.unit!.id)).size === 8, "bir daire iki hak sahibine verilmez");
ok(m.contractor.length === units.length - 8 && m.contractorArea > 0, "kalan daireler müteahhit payı");
const tight = matchOwners(owners, units.slice(0, 3), 0);
ok(tight.matches.filter((x) => !x.unit).length === 5, "daire yetmezse eksik hak sahipleri işaretlenir");
ok(toCsv([["a;b", 1.5]]).includes('"a;b";1,5'), "CSV Türkçe Excel biçiminde");

// istem metni
const txt = (b: Parameters<typeof buildUserContent>[0]) => (buildUserContent(b).at(-1) as { text: string }).text;
ok(/MEVCUT DURUM/.test(txt({ task: "existing", notes: "", images: [{ mediaType: "image/png", data: "AAAA" }] })), "mevcut durum görevi istem metninde");
const tq = txt({ task: "tadilat", notes: "mutfağı salona açın", existingProgram: ex });
ok(/TADİLAT/.test(tq) && tq.includes('"projectName"') && /footprint/.test(tq), "tadilat istemi mevcut programı ve korunacakları içerir");
ok(/%15 fazlası/.test(txt({ task: "donusum", notes: "", existingProgram: old, ownerGain: 15 })), "dönüşüm istemi hak sahibi artış oranını içerir");
let threw = false;
try { buildUserContent({ task: "tadilat", notes: "x" }); } catch { threw = true; }
ok(threw, "mevcut durum olmadan öneri istenemez");
