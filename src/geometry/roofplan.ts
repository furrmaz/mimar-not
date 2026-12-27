// Çatı planı paftası: saçak, mahya, kırma çizgileri, eğim okları, yağmur oluğu ve iniş boruları;
// teras çatıda parapet, eğim yönleri, süzgeçler ve merdiven evi / çatı çıkışı. 1/100.
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "./layout";
import { svgDoc, text } from "./svg";

const S = 50;
const INK = "#1d1d1f", THIN = "#55575c", DIM = "#7a4e2d";
const f2 = (v: number) => v.toFixed(2).replace(".", ",");

export interface RoofInfo {
  type: "duz" | "besik" | "kirma";
  /** saçak taşması (m) */
  overhang: number;
  /** eğim (%) */
  pitch: number;
  /** mahya yüksekliği: üst kat tavan döşemesinden (m) */
  ridge: number;
  /** saçak kotu ve mahya kotu (±0.00'a göre) */
  eaveZ: number; ridgeZ: number;
  /** çatı örtüsü alanı (eğik yüzey, m²) ve plan izdüşümü */
  area: number; planArea: number;
  covering: string;
}

const COVER: Record<string, string> = { kiremit: "Kiremit (Marsilya tipi)", koyu_metal: "Koyu renk metal panel (sandviç)", acik_gri: "Açık gri metal / membran" };

export function roofInfo(L: BuildingLayout, p: Program): RoofInfo {
  const type = (L.roof ?? "duz") as RoofInfo["type"];
  const cover = COVER[p.materials?.roof ?? ""] ?? "Kiremit";
  if (type === "duz") {
    const planArea = L.W * L.D;
    return { type, overhang: 0, pitch: 2, ridge: L.roofHeight, eaveZ: L.totalHeight, ridgeZ: L.totalHeight + L.roofHeight, area: planArea, planArea, covering: "Bitümlü membran + ısı yalıtımı + koruma betonu" };
  }
  const oh = 0.6, rise = L.roofHeight;
  const slope = rise / (L.D / 2);
  const W = L.W + 2 * oh, D = L.D + 2 * oh;
  const planArea = W * D;
  const k = Math.sqrt(1 + slope * slope);
  return { type, overhang: oh, pitch: Math.round(slope * 100), ridge: rise, eaveZ: L.totalHeight - oh * slope, ridgeZ: L.totalHeight + rise, area: planArea * k, planArea, covering: cover };
}

function arrow(x1: number, y1: number, x2: number, y2: number, label: string) {
  const a = Math.atan2(y2 - y1, x2 - x1), h = 9;
  const p1 = `${x2 - h * Math.cos(a - 0.4)},${y2 - h * Math.sin(a - 0.4)}`, p2 = `${x2 - h * Math.cos(a + 0.4)},${y2 - h * Math.sin(a + 0.4)}`;
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${INK}" stroke-width="1"/><polygon points="${x2},${y2} ${p1} ${p2}" fill="${INK}"/>`
    + text((x1 + x2) / 2 + (Math.abs(y2 - y1) > Math.abs(x2 - x1) ? 8 : 0), (y1 + y2) / 2 - (Math.abs(y2 - y1) > Math.abs(x2 - x1) ? 0 : 6), label, 10, { anchor: Math.abs(y2 - y1) > Math.abs(x2 - x1) ? "start" : "middle", fill: INK, weight: 600 });
}
function dim(x1: number, y: number, x2: number, label: string) {
  return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${DIM}" stroke-width="0.8"/><line x1="${x1}" y1="${y - 5}" x2="${x1}" y2="${y + 5}" stroke="${DIM}"/><line x1="${x2}" y1="${y - 5}" x2="${x2}" y2="${y + 5}" stroke="${DIM}"/>${text((x1 + x2) / 2, y - 4, label, 10, { fill: DIM })}`;
}
function vdim(x: number, y1: number, y2: number, label: string) {
  return `<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="${DIM}" stroke-width="0.8"/><line x1="${x - 5}" y1="${y1}" x2="${x + 5}" y2="${y1}" stroke="${DIM}"/><line x1="${x - 5}" y1="${y2}" x2="${x + 5}" y2="${y2}" stroke="${DIM}"/>${text(x + 6, (y1 + y2) / 2 + 4, label, 10, { anchor: "start", fill: DIM })}`;
}

export function roofPlanSVG(L: BuildingLayout, p: Program): string {
  const r = roofInfo(L, p);
  const oh = r.overhang, t = L.extWall;
  const M = 2.2, titleH = 56;
  const X = (x: number) => (x + oh + M) * S;
  const Y = (y: number) => titleH + (L.D + oh - y + M) * S; // sokak (ön cephe) altta
  const out: string[] = [];
  out.push(text(16, 26, `${p.projectName} — Çatı Planı`, 18, { anchor: "start", weight: 600 }));
  out.push(text(16, 44, `${r.type === "duz" ? "Teras çatı" : r.type === "besik" ? "Beşik çatı" : "Kırma çatı"} · ${r.covering} · eğim %${r.pitch} · ölçek 1:100`, 11, { anchor: "start", fill: THIN }));
  const rect = (x: number, y: number, w: number, h: number, st: string) => `<rect x="${X(x)}" y="${Y(y + h)}" width="${w * S}" height="${h * S}" ${st}/>`;
  const line = (x1: number, y1: number, x2: number, y2: number, st = `stroke="${INK}" stroke-width="1.6"`) => `<line x1="${X(x1)}" y1="${Y(y1)}" x2="${X(x2)}" y2="${Y(y2)}" ${st}/>`;
  // dış duvar izi (kesikli)
  out.push(rect(-t / 2, -t / 2, L.W + t, L.D + t, `fill="none" stroke="${THIN}" stroke-width="0.8" stroke-dasharray="6 4"`));
  const drains: [number, number][] = [];
  if (r.type === "duz") {
    out.push(rect(-t / 2, -t / 2, L.W + t, L.D + t, `fill="#ecebe7" stroke="${INK}" stroke-width="2"`));
    out.push(rect(t / 2, t / 2, L.W - t, L.D - t, `fill="#f7f6f2" stroke="${INK}" stroke-width="1"`));
    // eğim: ortadan öne ve arkaya %2, süzgeçler parapet dibinde
    const cx = L.W / 2;
    out.push(line(t / 2, L.D / 2, L.W - t / 2, L.D / 2, `stroke="${THIN}" stroke-width="0.8" stroke-dasharray="10 3 2 3"`));
    out.push(arrow(X(cx), Y(L.D / 2) + 6, X(cx), Y(t / 2 + 0.5), "%2"));
    out.push(arrow(X(cx), Y(L.D / 2) - 6, X(cx), Y(L.D - t / 2 - 0.5), "%2"));
    drains.push([t / 2 + 0.4, t / 2 + 0.4], [L.W - t / 2 - 0.4, t / 2 + 0.4], [t / 2 + 0.4, L.D - t / 2 - 0.4], [L.W - t / 2 - 0.4, L.D - t / 2 - 0.4]);
    out.push(text(X(L.W / 2), Y(L.D * 0.25) + 4, `parapet ${f2(L.roofHeight)} m · süzgeç Ø100`, 10, { fill: THIN }));
  } else {
    const x0 = -oh, x1 = L.W + oh, y0 = -oh, y1 = L.D + oh, ym = L.D / 2;
    out.push(rect(x0, y0, x1 - x0, y1 - y0, `fill="#e9d3c6" stroke="${INK}" stroke-width="2"`));
    if (r.type === "besik") {
      out.push(line(x0, ym, x1, ym, `stroke="${INK}" stroke-width="2.2"`));
      out.push(text(X(L.W / 2), Y(ym) - 6, "mahya", 10, { fill: THIN }));
      out.push(arrow(X(L.W * 0.3), Y(ym) + 8, X(L.W * 0.3), Y(y0 + 0.4), `%${r.pitch}`));
      out.push(arrow(X(L.W * 0.3), Y(ym) - 8, X(L.W * 0.3), Y(y1 - 0.4), `%${r.pitch}`));
      // alınlık (kalkan) duvarları
      out.push(line(x0, y0, x0, y1, `stroke="${INK}" stroke-width="3"`), line(x1, y0, x1, y1, `stroke="${INK}" stroke-width="3"`));
    } else {
      const inset = Math.min(L.W, L.D) / 2 + oh;
      const rx0 = x0 + inset, rx1 = Math.max(rx0, x1 - inset);
      out.push(line(rx0, ym, rx1, ym, `stroke="${INK}" stroke-width="2.2"`));
      for (const [ax, ay, bx] of [[x0, y0, rx0], [x0, y1, rx0], [x1, y0, rx1], [x1, y1, rx1]] as const) out.push(line(ax, ay, bx, ym, `stroke="${INK}" stroke-width="1.4"`));
      if (rx1 - rx0 > 0.5) out.push(text(X((rx0 + rx1) / 2), Y(ym) - 6, "mahya", 10, { fill: THIN }));
      out.push(arrow(X(L.W / 2), Y(ym) + 8, X(L.W / 2), Y(y0 + 0.4), `%${r.pitch}`));
      out.push(arrow(X(L.W / 2), Y(ym) - 8, X(L.W / 2), Y(y1 - 0.4), `%${r.pitch}`));
      out.push(arrow(X(rx0) - 8, Y(ym), X(x0 + 0.4), Y(ym), `%${r.pitch}`));
      out.push(arrow(X(rx1) + 8, Y(ym), X(x1 - 0.4), Y(ym), `%${r.pitch}`));
    }
    // yağmur oluğu (saçak boyunca) ve iniş boruları (köşelerde)
    for (const y of [y0 + 0.08, y1 - 0.08]) out.push(line(x0 + 0.1, y, x1 - 0.1, y, `stroke="#3d86a8" stroke-width="1.4"`));
    if (r.type === "kirma") for (const x of [x0 + 0.08, x1 - 0.08]) out.push(line(x, y0 + 0.1, x, y1 - 0.1, `stroke="#3d86a8" stroke-width="1.4"`));
    drains.push([x0 + 0.2, y0 + 0.2], [x1 - 0.2, y0 + 0.2], [x0 + 0.2, y1 - 0.2], [x1 - 0.2, y1 - 0.2]);
    out.push(text(X(x1), Y(y1) - 10, `saçak ${f2(oh)} m · oluk ve iniş borusu Ø100`, 10, { fill: THIN, anchor: "end" }));
  }
  for (const [x, y] of drains) out.push(`<circle cx="${X(x)}" cy="${Y(y)}" r="5" fill="#fff" stroke="#3d86a8" stroke-width="1.4"/><circle cx="${X(x)}" cy="${Y(y)}" r="1.6" fill="#3d86a8"/>`);
  // merdiven evi / çatı çıkışı (teras çatıda)
  if (r.type === "duz" && L.stair) {
    const st = L.stair;
    out.push(rect(st.x, st.y, st.w, st.h, `fill="#d9d3c7" stroke="${INK}" stroke-width="1.4"`));
    out.push(text(X(st.x + st.w / 2), Y(st.y + st.h / 2) + 4, "çatı çıkışı", 10, { weight: 600 }));
  }
  // ölçüler ve kotlar
  const bx0 = r.type === "duz" ? -t / 2 : -oh, bx1 = r.type === "duz" ? L.W + t / 2 : L.W + oh;
  const by0 = r.type === "duz" ? -t / 2 : -oh, by1 = r.type === "duz" ? L.D + t / 2 : L.D + oh;
  out.push(dim(X(bx0), Y(by0) + 28, X(bx1), f2(bx1 - bx0)));
  out.push(vdim(X(bx1) + 28, Y(by1), Y(by0), f2(by1 - by0)));
  const lv = (z: number) => (Math.abs(z) < 0.005 ? "±0,00" : `${z > 0 ? "+" : ""}${f2(z)}`);
  out.push(text(X(bx0), Y(by1) - 10, r.type === "duz" ? `çatı döşemesi ${lv(L.totalHeight)} · parapet üstü ${lv(r.ridgeZ)}` : `saçak ${lv(r.eaveZ)} · mahya ${lv(r.ridgeZ)}`, 10, { anchor: "start", fill: INK }));
  out.push(text(X((bx0 + bx1) / 2), Y(by0) + 50, "ÖN CEPHE (SOKAK)", 10, { fill: THIN, weight: 700 }));
  const w = (L.W + 2 * oh + 2 * M) * S + 60, h = (L.D + 2 * oh + 2 * M) * S + titleH + 40;
  return svgDoc(Math.max(w, 640), h, out.join(""), { title: "Çatı planı", no: "A-400", scale: "1/100" });
}
