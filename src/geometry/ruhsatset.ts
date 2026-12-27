// Ruhsat setinin pafta listesi (ekranda yazdırma, PDF/A ve paftaya ayrı PDF için ortak) ve MIM-00 kapak paftası (SVG).
import type { Program } from "../shared/schema";
import { buildLayout, type BuildingLayout } from "./layout";
import { permitSheets, type PermitSheet } from "./permitsheets";
import { analysisSVG } from "./analysis";
import { DETAILS, detailSVG } from "./details";
import { sitePlanSVG, svgDoc, text, withSheetNo } from "./svg";
import { blockTypeKey, blockView, isMultiBlock, unitCounts } from "./blocks";
import { permitInfo } from "./permit";
import type { OfficeInfo } from "../office";

/** Ruhsat sırası: vaziyet, imar özeti, kat planları, çatı, kesit, görünüşler, detaylar, çizelgeler; ekler (analiz). */
export function ruhsatSheetList(program: Program, root: Program, layout: BuildingLayout): { sheets: PermitSheet[]; extras: PermitSheet[] } {
  const analysis = (v: Program, L: BuildingLayout) => L.floors.map((f) => analysisSVG(L, f, v));
  if (!isMultiBlock(root)) {
    const sh = permitSheets(layout, program);
    return { sheets: sh, extras: analysis(program, layout).map((svg, i) => ({ no: `EK-${String(i + 1).padStart(2, "0")}`, title: "Analiz", svg })) };
  }
  // çok bloklu: vaziyet planı + her blok tipi bir kez (aynı bloklar tekrar edilmez)
  const seen = new Set<string>();
  const out: PermitSheet[] = [];
  const extra: PermitSheet[] = [];
  let n = 1;
  const no = () => `MIM-${String(n++).padStart(2, "0")}`;
  { const k = no(); out.push({ no: k, title: "Vaziyet planı", svg: withSheetNo(k, () => sitePlanSVG(layout, program)) }); }
  root.blocks!.forEach((_, i) => {
    const key = blockTypeKey(root, i);
    if (seen.has(key)) return;
    seen.add(key);
    const v = blockView(root, i);
    const same = root.blocks!.filter((_, k) => blockTypeKey(root, k) === key).map((b) => b.name);
    const vv = same.length > 1 ? { ...v, projectName: `${root.projectName} · ${same.join(", ")}` } : v;
    const L = buildLayout(vv);
    for (const s of permitSheets(L, vv).filter((s) => s.title !== "Vaziyet planı" && !DETAILS.some((d) => d.name === s.title))) {
      const k = no();
      out.push({ ...s, no: k, svg: s.svg.replace(/>MIM-\d\d</, `>${k}<`) });
    }
    extra.push(...analysis(vv, L).map((svg) => ({ no: `EK-${String(extra.length + 1).padStart(2, "0")}`, title: "Analiz", svg })));
  });
  for (const d of DETAILS.filter((d) => d.id !== "parapet" || layout.roof === "duz")) { const k = no(); out.push({ no: k, title: d.name, svg: withSheetNo(k, () => detailSVG(d.id, program, layout)) }); }
  return { sheets: out, extras: extra };
}

/** MIM-00 proje kapağı: künye tablosu ve pafta listesi (PDF/A için SVG) */
export function coverSVG(root: Program, office: OfficeInfo, date: string, sheets: PermitSheet[], extras: PermitSheet[]): string {
  const k = permitInfo(root);
  const z = root.zoning;
  const W = 1120, M = 40;
  const p: string[] = [];
  p.push(text(M, 46, "MIM-00 · PROJE KAPAĞI", 11, { anchor: "start", fill: "#6b6b70", weight: 600 }));
  p.push(text(M, 90, root.projectName, 32, { anchor: "start", weight: 700 }));
  p.push(text(M, 116, `Mimari proje · ${root.buildingType}`, 15, { anchor: "start", fill: "#55575c" }));
  const E = (v: string | null | undefined) => (v && v.trim() ? v : "EKSİK");
  const rows: [string, string, string, string][] = [
    ["Yapı sahibi", E(root.clientName), "Proje kodu", k.projectCode || "—"],
    ["İl / İlçe", E([k.il, k.ilce].filter(Boolean).join(" / ")), "Mahalle", E(k.mahalle)],
    ["Pafta", E(k.pafta), "Ada / Parsel", k.ada && k.parsel ? `${k.ada} / ${k.parsel}` : "EKSİK"],
    ["Yapı nizamı", z?.order || "—", "Yönetmelik", k.regulation.name],
    ["TAKS / KAKS", `${z?.taks ?? "EKSİK"} / ${z?.kaks ?? "EKSİK"}`, "Hmax / Kat", `${z?.hmax != null ? `${z.hmax} m` : "—"} / ${z?.maxFloors ?? "—"}`],
    ["Proje müellifi", [office.architect, office.regNo && `Oda sicil no ${office.regNo}`, office.office].filter(Boolean).join(" · ") || "EKSİK (Ayarlar > Ofis bilgileri)", "", ""],
    ["Tarih", date, "", ""],
  ];
  const cw = [150, 360, 150, 380], RH = 30;
  let y = 150;
  rows.forEach((r) => {
    let x = M;
    p.push(`<rect x="${M}" y="${y}" width="${W - 2 * M}" height="${RH}" fill="none" stroke="#c9c6bf" stroke-width="0.8"/>`);
    r.forEach((v, i) => {
      if (i === 1 && !r[2]) { p.push(text(x + 8, y + 20, v, 12, { anchor: "start", fill: v.startsWith("EKSİK") ? "#7a3fb0" : "#1d1d1f", weight: v.startsWith("EKSİK") ? 700 : 400 })); return; }
      if (i >= 2 && !r[2]) return;
      const head = i % 2 === 0;
      if (head) p.push(`<rect x="${x}" y="${y}" width="${cw[i]}" height="${RH}" fill="#f1efea"/>`);
      p.push(text(x + 8, y + 20, v, 12, { anchor: "start", fill: !head && v.startsWith("EKSİK") ? "#7a3fb0" : head ? "#55575c" : "#1d1d1f", weight: head || v.startsWith("EKSİK") ? 600 : 400 }));
      x += cw[i];
    });
    y += RH;
  });
  y += 36;
  const units = isMultiBlock(root) ? unitCounts(root) : [];
  if (units.length) {
    p.push(text(M, y, `Daire listesi (${units.reduce((s, u) => s + u.count, 0)} daire, ${root.blocks!.length} blok)`, 15, { anchor: "start", weight: 700 }));
    y += 22;
    for (const u of units) { p.push(text(M + 10, y, `${u.type}: ${u.count} adet · ${u.area.toFixed(0)} m² net · ${[...u.blocks].join(", ")}`, 12, { anchor: "start" })); y += 18; }
    y += 18;
  }
  p.push(text(M, y, "Pafta listesi", 15, { anchor: "start", weight: 700 }));
  y += 24;
  const list = [{ no: "MIM-00", title: "Proje kapağı" }, ...sheets, ...(extras.length ? [{ no: "EK", title: `Tasarım analizleri (${extras.length} pafta)` }] : [])];
  const per = Math.ceil(list.length / 2);
  list.forEach((s, i) => {
    const col = Math.floor(i / per), row = i % per;
    p.push(text(M + col * 520, y + row * 19, s.no, 12, { anchor: "start", weight: 700 }));
    p.push(text(M + col * 520 + 64, y + row * 19, s.title, 12, { anchor: "start" }));
  });
  y += per * 19 + 24;
  p.push(text(M, y, "Avan / ruhsat projesi taslağıdır: ölçüler program alanlarından otomatik türetilmiştir, yönetmelik denetimi yardımcı bilgidir. Projenin mevzuata uygunluğundan proje müellifi sorumludur.", 10.5, { anchor: "start", fill: "#55575c" }));
  return svgDoc(W, y + 30, p.join(""), { title: "Proje kapağı", no: "MIM-00", scale: "—" });
}
