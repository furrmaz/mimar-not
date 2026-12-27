// Plan, kesit, cephe ve vaziyet planı için SVG üreticileri (saf fonksiyonlar → SVG metni).
import { mepPlan } from "./mep";
import { smartPlanSVG, type SmartMarker, type SmartPackage } from "./smarthome";
import type { BuildingLayout, FloorLayout, Opening, Rect } from "./layout";
import { ZONE_COLORS, commonStairs, near, siteLevels } from "./layout";
import type { Program } from "../shared/schema";
import { entranceWalk, parkingFit, sitePool, zoningCheck } from "./zoning";
import { kotText } from "./kot";
import type { OfficeInfo } from "../office";
import { furnishFloor, furnitureSymbol, type Prim } from "./furniture";
import { legacyStairInfo, stairGeom, type StairInfo } from "./stair";
import { cadPlanSVG } from "./cad";
import { facadeFaces, floorRects, openingDepth, openingOnFacade, slabSpansAtX, spansAtX } from "./massing";

const S = 50; // px / m
const INK = "#1d1d1f";
const THIN = "#55575c";
const DIM = "#7a4e2d";
const FONT = `font-family="Inter, 'Segoe UI', Arial, sans-serif"`;

const f2 = (v: number) => v.toFixed(2);
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------- ANTET
export interface SheetMeta { title: string; no: string; scale: string }
let office: OfficeInfo = { office: "", architect: "", regNo: "", contact: "" };
let antetProject = { name: "", client: "", date: "", parcel: "" };
/** Antet kutusu bilgileri; çizimler üretilmeden önce uygulama çağırır. parcel: "İl / İlçe · Ada 12 Parsel 3" */
export function setAntet(o: OfficeInfo, project: { name: string; client: string; date: string; parcel?: string }) {
  office = o;
  antetProject = { parcel: "", ...project };
}
/** Ruhsat setinde paftalar sırayla numaralanır (MIM-03 …): f içinde üretilen paftanın antedine bu no yazılır */
let noOverride: string | null = null;
export function withSheetNo<T>(no: string, f: () => T): T {
  const prev = noOverride;
  noOverride = no;
  try { return f(); } finally { noOverride = prev; }
}
const ANTET_H = 74;

function antet(w: number, y: number, m: SheetMeta) {
  const x0 = 12, x1 = w - 12, h = ANTET_H - 14;
  const cells: [number, string, string, number][] = [
    // [genişlik payı, etiket, değer, yazı boyu]
    [3.6, office.office || "Mimarlık ofisi", [office.architect, office.regNo && `Sicil ${office.regNo}`].filter(Boolean).join(" · ") || "Mimar", 12],
    [3, "Proje", `${antetProject.name}${antetProject.client ? " · " + antetProject.client : ""}`, 12],
    ...(antetProject.parcel ? [[2.6, "Yer", antetProject.parcel, 11] as [number, string, string, number]] : []),
    [2.4, "Pafta", m.title, 12],
    [1, "Ölçek", m.scale, 11],
    [1.2, "Tarih", antetProject.date, 11],
    [0.9, "Pafta no", noOverride ?? m.no, 13],
  ];
  const tot = cells.reduce((s, c) => s + c[0], 0);
  const out: string[] = [`<g><rect x="${x0}" y="${y}" width="${x1 - x0}" height="${h}" fill="#fff" stroke="${INK}" stroke-width="1"/>`];
  let x = x0;
  cells.forEach(([k, label, value, fs], i) => {
    const cw = ((x1 - x0) * k) / tot;
    if (i > 0) out.push(`<line x1="${x.toFixed(1)}" y1="${y}" x2="${x.toFixed(1)}" y2="${y + h}" stroke="${INK}" stroke-width="0.6"/>`);
    // sığmazsa önce yazıyı küçült (en az 8 px), yine sığmazsa kısalt
    const fit = Math.max(8, Math.min(fs, (cw - 14) / (Math.max(1, value.length) * 0.56)));
    const maxChars = Math.max(6, Math.floor((cw - 14) / (fit * 0.56)));
    const v = value.length > maxChars ? value.slice(0, maxChars - 1) + "…" : value;
    out.push(text(x + 7, y + 15, label.toLocaleUpperCase("tr"), 8, { anchor: "start", fill: THIN, weight: 600 }));
    out.push(text(x + 7, y + 36, v, Math.round(fit * 10) / 10, { anchor: "start", weight: i === 0 || i === cells.length - 1 ? 700 : 500 }));
    if (i === 0 && office.contact) out.push(text(x + 7, y + 51, office.contact.slice(0, maxChars + 8), 8, { anchor: "start", fill: THIN }));
    x += cw;
  });
  out.push("</g>");
  return out.join("");
}

/** Paftalı SVG belgesi (antet kutusu altta). Diğer pafta üreticileri (analiz, listeler, detaylar) de kullanır. */
export function svgDoc(w: number, h: number, body: string, meta?: SheetMeta) {
  if (meta) {
    w = Math.max(w, 760);
    body += antet(w, h + 4, meta);
    h += ANTET_H;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w.toFixed(0)} ${h.toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}" ${FONT}><rect width="100%" height="100%" fill="#ffffff"/>${body}</svg>`;
}

export function text(x: number, y: number, t: string, size = 12, opts: { anchor?: string; weight?: number; fill?: string; rotate?: number; halo?: string } = {}) {
  const halo = opts.halo ? ` stroke="${opts.halo}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"` : "";
  const rot = opts.rotate ? ` transform="rotate(${opts.rotate} ${x.toFixed(1)} ${y.toFixed(1)})"` : "";
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" text-anchor="${opts.anchor ?? "middle"}" font-weight="${opts.weight ?? 400}" fill="${opts.fill ?? INK}"${halo}${rot}>${esc(t)}</text>`;
}

/** Ölçü çizgisi (px koordinatlarında). */
function dimLine(x1: number, y1: number, x2: number, y2: number, label: string, offsetDir: 1 | -1 = 1) {
  const horiz = Math.abs(y1 - y2) < 0.5;
  const tick = (x: number, y: number) => `<line x1="${x - 4}" y1="${y + 4}" x2="${x + 4}" y2="${y - 4}" stroke="${DIM}" stroke-width="1.2"/>`;
  let s = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${DIM}" stroke-width="0.8"/>` + tick(x1, y1) + tick(x2, y2);
  // yazı çizginin üstünde (yatay) / solunda (düşey), çizgiyle çakışmaz; sığmazsa dışa taşar
  const len = horiz ? Math.abs(x2 - x1) : Math.abs(y2 - y1);
  const tw = label.length * 5.6;
  const outside = tw + 6 > len;
  // dar aralıkta yazı çizginin öbür yanına, küçük puntoyla
  if (horiz) s += outside ? text((x1 + x2) / 2, y1 + 12, label, 8, { fill: DIM, halo: "#ffffff" }) : text((x1 + x2) / 2, y1 - 4, label, 10, { fill: DIM, halo: "#ffffff" });
  else s += outside ? text(x1 + 11, (y1 + y2) / 2, label, 8, { fill: DIM, rotate: -90, halo: "#ffffff" }) : text(x1 - 4, (y1 + y2) / 2, label, 10, { fill: DIM, rotate: -90, halo: "#ffffff" });
  void offsetDir;
  return s;
}

// ---------------------------------------------------------------- KAT PLANI

/** Kat planı çizim çerçevesi: dünya (m) ↔ SVG px dönüşümü. Plan düzenleyici de bunu kullanır. */
export function planFrame(L: BuildingLayout, floor: FloorLayout) {
  const M = 2.8; // kenar boşluğu (m)
  const outDepth = floor.outdoor.reduce((s, o) => Math.max(s, o.rect.y + o.rect.h - L.D), 0);
  const outFront = floor.outdoor.reduce((s, o) => Math.max(s, -o.rect.y), 0);
  const Wm = L.W + 2 * M;
  const Dm = L.D + 2 * M + outDepth + outFront;
  const titleH = 56;
  // dünya → px (ön cephe altta)
  const X = (x: number) => (x + M) * S;
  const Y = (y: number) => (L.D + outDepth - y + M) * S + titleH;
  const invX = (px: number) => px / S - M;
  const invY = (py: number) => L.D + outDepth + M - (py - titleH) / S;
  return { M, S, Wm, Dm, titleH, outDepth, outFront, X, Y, invX, invY, width: Wm * S, height: Dm * S + titleH };
}

/** Kat planı paftasının tam boyutu (antet dahil): plan üstü katmanların viewBox'ı bununla aynı olmalı. */
export function planSheetSize(L: BuildingLayout, floor: FloorLayout) {
  const fr = planFrame(L, floor);
  return { width: Math.max(fr.width, 760), height: fr.height + ANTET_H };
}

export interface PlanMark { x: number; y: number; r: number; color?: string; active?: boolean }

export function planSVG(L: BuildingLayout, floor: FloorLayout, program: Program, opts: { flag?: Set<string>; thumb?: boolean; mep?: boolean; marks?: PlanMark[]; smart?: SmartMarker[]; smartPkgs?: Set<SmartPackage>; diff?: Map<string, string> } = {}): string {
  const { Wm, Dm, titleH, X, Y, outDepth, outFront } = planFrame(L, floor);
  const Y0 = Y(-outFront); // ön çıkmaların altı
  const parts: string[] = [];

  parts.push(text(16, 26, `${program.projectName} — ${floor.name}`, 18, { anchor: "start", weight: 600 }));
  parts.push(text(16, 44, `Kat planı · ölçek ≈ 1:${Math.round(100 * (50 / S))} · kot ${floor.z >= 0 ? "+" : ""}${f2(floor.z)}`, 11, { anchor: "start", fill: THIN }));
  // Profesyonel paneldeki CAD çizimi: plan çizime açıldıysa otomatik plan yerine yalnız çizim
  const cad = opts.thumb ? null : cadPlanSVG(program, floor.level, { X, Y, S });
  if (cad?.exploded) {
    parts.push(cad.svg);
    return svgDoc(Wm * S, Dm * S + titleH, parts.join(""), { title: `${floor.name} planı`, no: `A-${100 + floor.level}`, scale: "1/100" });
  }

  // Dış mekânlar
  for (const o of floor.outdoor) {
    const r = o.rect;
    parts.push(`<rect x="${X(r.x)}" y="${Y(r.y + r.h)}" width="${r.w * S}" height="${r.h * S}" fill="${ZONE_COLORS.dis}" stroke="${THIN}" stroke-width="1" stroke-dasharray="6 3"/>`);
    parts.push(`<rect x="${X(r.x) + 3}" y="${Y(r.y + r.h) + 3}" width="${r.w * S - 6}" height="${r.h * S - 6}" fill="none" stroke="${THIN}" stroke-width="0.6"/>`);
    parts.push(text(X(r.x + r.w / 2), Y(r.y + r.h / 2) + 4, `${o.name} · ${o.area.toFixed(1)} m²`, 11));
  }

  // Kütle oyuğundan kalan boşluk (alt katta avlu)
  for (const v of floor.voids ?? []) {
    parts.push(`<rect x="${X(v.x)}" y="${Y(v.y + v.h)}" width="${v.w * S}" height="${v.h * S}" fill="none" stroke="${THIN}" stroke-width="0.8" stroke-dasharray="3 4"/>`);
    parts.push(text(X(v.x + v.w / 2), Y(v.y + v.h / 2) + 4, "Boşluk", 10, { fill: THIN }));
  }

  // Oda zeminleri
  for (const r of floor.rooms) {
    const fill = r.type === "merdiven" ? "#f4f4f4" : ZONE_COLORS[r.zone] ?? "#f5f5f5";
    parts.push(`<rect x="${X(r.rect.x)}" y="${Y(r.rect.y + r.rect.h)}" width="${r.rect.w * S}" height="${r.rect.h * S}" fill="${fill}"/>`);
  }

  // Galeri boşluğu: çapraz çizgi (döşeme yok) ve korkuluk
  for (const r of floor.rooms.filter((q) => q.void)) {
    const a = r.rect;
    parts.push(`<rect x="${X(a.x)}" y="${Y(a.y + a.h)}" width="${a.w * S}" height="${a.h * S}" fill="#fafafa"/>`);
    parts.push(`<path d="M${X(a.x)} ${Y(a.y)} L${X(a.x + a.w)} ${Y(a.y + a.h)} M${X(a.x)} ${Y(a.y + a.h)} L${X(a.x + a.w)} ${Y(a.y)}" stroke="${THIN}" stroke-width="0.7" stroke-dasharray="8 5"/>`);
  }
  for (const rl of floor.rails ?? []) {
    const [x1, y1, x2, y2] = rl.orient === "h" ? [X(rl.a), Y(rl.line), X(rl.b), Y(rl.line)] : [X(rl.line), Y(rl.a), X(rl.line), Y(rl.b)];
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#2f6fb0" stroke-width="3"/>`);
  }

  // Mobilya
  if (!opts.thumb) for (const f of furnishFloor(floor)) parts.push(primsSVG(furnitureSymbol(f), X, Y));

  // Merdiven (U dönüşlü)
  for (const cs of commonStairs(L)) parts.push(stairPlan(cs.rect, cs.info, L.H, X, Y, floor.level === L.floors[L.floors.length - 1].level));
  for (const st of floor.stairs ?? []) parts.push(stairPlan(st, legacyStairInfo(st, L.H), L.H, X, Y, !!floor.units?.some((u) => u.part === "upper")));
  // Asansör kuyusu
  for (const r of floor.rooms.filter((r) => r.name === "Asansör")) {
    const a = r.rect, i = 0.25;
    parts.push(`<path d="M${X(a.x + i)} ${Y(a.y + i)} L${X(a.x + a.w - i)} ${Y(a.y + a.h - i)} M${X(a.x + i)} ${Y(a.y + a.h - i)} L${X(a.x + a.w - i)} ${Y(a.y + i)}" stroke="${THIN}" stroke-width="0.8"/>`);
  }

  // Duvarlar
  for (const w of floor.walls) parts.push(wallRect(w.orient, w.line, w.a, w.b, w.thickness, X, Y, w.exterior ? INK : "#3b3b3e"));

  // Açıklıklar
  for (const o of floor.openings) parts.push(openingPlan(o, L, X, Y));

  // Asgari ölçü uyarısı olan mahaller
  for (const r of floor.rooms) {
    if (!opts.flag?.has(r.id)) continue;
    const i = 0.12;
    parts.push(`<rect x="${X(r.rect.x + i)}" y="${Y(r.rect.y + r.rect.h - i)}" width="${(r.rect.w - 2 * i) * S}" height="${(r.rect.h - 2 * i) * S}" fill="none" stroke="#c0392b" stroke-width="1.6" stroke-dasharray="7 4"/>`);
    const tx = X(r.rect.x + r.rect.w - 0.35), ty = Y(r.rect.y + r.rect.h - 0.35);
    parts.push(`<circle cx="${tx}" cy="${ty}" r="8" fill="#c0392b"/>` + text(tx, ty + 4, "!", 11, { fill: "#fff", weight: 700 }));
  }

  // Tesisat şeması (avan): şaft, pis su / temiz su hatları, pano, kombi
  if (opts.mep) parts.push(mepPlanSVG(L, floor, X, Y));

  // Sürüm karşılaştırması: eklenen / değişen / kaldırılan mahaller renkli taranır
  if (opts.diff) for (const r of floor.rooms) {
    const c = opts.diff.get(r.id);
    if (!c) continue;
    const i = 0.06;
    parts.push(`<rect x="${X(r.rect.x + i)}" y="${Y(r.rect.y + r.rect.h - i)}" width="${(r.rect.w - 2 * i) * S}" height="${(r.rect.h - 2 * i) * S}" fill="${c}" fill-opacity="0.22" stroke="${c}" stroke-width="2.4"/>`);
  }

  // Denetim işaretleri
  for (const m of opts.marks ?? []) {
    const c = m.color ?? "#c0392b";
    parts.push(`<circle cx="${X(m.x).toFixed(1)}" cy="${Y(m.y).toFixed(1)}" r="${(m.r * S).toFixed(1)}" fill="${m.active ? c + "22" : "none"}" stroke="${c}" stroke-width="${m.active ? 3 : 1.6}"${m.active ? "" : ' stroke-dasharray="5 3"'}/>`);
  }

  // Oda etiketleri
  for (const r of floor.rooms) {
    if (r.type === "merdiven") continue;
    const cx = X(r.rect.x + r.rect.w / 2);
    const cy = Y(r.rect.y + r.rect.h / 2);
    const area = r.rect.w * r.rect.h;
    const small = r.rect.w < 2.2 || r.rect.h < 1.6;
    // Ad sığmazsa iki satıra böl; yine sığmazsa küçült
    const avail = r.rect.w * S - 10;
    const fitFs = (t: string) => avail / (Math.max(1, t.length) * 0.56);
    const maxFs = small ? 9 : 12;
    let lines = [r.name];
    if (fitFs(r.name) < 8 && r.name.includes(" ")) {
      const words = r.name.split(" ");
      let best = 1, bestLen = Infinity;
      for (let k = 1; k < words.length; k++) {
        const l = Math.max(words.slice(0, k).join(" ").length, words.slice(k).join(" ").length);
        if (l < bestLen) { bestLen = l; best = k; }
      }
      lines = [words.slice(0, best).join(" "), words.slice(best).join(" ")];
    }
    const fs = Math.max(7, Math.round(Math.min(maxFs, ...lines.map(fitFs)) * 10) / 10);
    const halo = ZONE_COLORS[r.zone] ?? "#f5f5f5";
    const shift = (lines.length - 1) * fs * 1.1;
    lines.forEach((ln, k) => parts.push(text(cx, cy - (small ? 2 : 6) - shift + k * fs * 1.1, ln, fs, { weight: 600, halo })));
    parts.push(text(cx, cy + (small ? 9 : 10), `${area.toFixed(1)} m²`, small ? 8 : 11, { fill: THIN, halo }));
    if (!small) parts.push(text(cx, cy + 24, `${f2(r.rect.w)} × ${f2(r.rect.h)}`, 9, { fill: "#8c8c90", halo }));
  }

  // Akıllı ev cihazları (Youvam ön planı)
  if (opts.smart) parts.push(smartPlanSVG(opts.smart, floor.level, X, Y, opts.smartPkgs));

  // Daireler: sınır ve etiket (kat holünde)
  for (const u of floor.units ?? []) {
    const r = u.rect, i = 0.18;
    parts.push(`<rect x="${X(r.x + i)}" y="${Y(r.y + r.h - i)}" width="${(r.w - 2 * i) * S}" height="${(r.h - 2 * i) * S}" fill="none" stroke="#b5651d" stroke-width="1.2" stroke-dasharray="10 5" opacity="0.7"/>`);
    const front = r.y < L.hallBand.y;
    const ty = front ? Y(L.hallBand.y) - 10 : Y(L.hallBand.y + L.hallBand.h) + 20;
    const label = `${u.label} · ${u.type}${u.part === "upper" ? " (üst kat)" : ""} · ${u.area.toFixed(0)} m²`;
    const tw = label.length * 6.4 + 16;
    const cx = Math.min(X(L.W) - tw / 2 - 4, Math.max(X(L.stair ? L.stair.w + (L.elevator?.w ?? 0) : 0) + tw / 2 + 4, X(r.x + r.w / 2)));
    parts.push(`<rect x="${cx - tw / 2}" y="${ty - 13}" width="${tw}" height="18" rx="9" fill="#b5651d"/>` + text(cx, ty, label, 11, { fill: "#fff", weight: 600 }));
  }

  if (opts.thumb) {
    // küçük önizleme: başlık, ölçü ve kesit hattı yok, yalnız bina
    const x0 = X(0) - 10, y0 = Y(L.D + outDepth) - 10;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${L.W * S + 20} ${(L.D + outDepth + outFront) * S + 20}" ${FONT}>${parts.slice(2).join("")}</svg>`;
  }
  // Ölçüler: her cephede üç zincir — pencere/kapı aralıkları, mekân bölümleri, toplam
  const chain = (pts: number[]) => Array.from(new Set(pts.map((v) => Math.round(v * 100) / 100))).sort((a, b) => a - b);
  const opsOn = (orient: "h" | "v", line: number) =>
    floor.openings.filter((o) => o.exterior && o.orient === orient && near(o.line, line)).flatMap((o) => [o.center - o.width / 2, o.center + o.width / 2]);
  const hChain = (xs: number[], yPx: number) => { for (let i = 0; i < xs.length - 1; i++) if (xs[i + 1] - xs[i] > 0.04) parts.push(dimLine(X(xs[i]), yPx, X(xs[i + 1]), yPx, f2(xs[i + 1] - xs[i]))); };
  const vChain = (ys: number[], xPx: number) => { for (let i = 0; i < ys.length - 1; i++) if (ys[i + 1] - ys[i] > 0.04) parts.push(dimLine(xPx, Y(ys[i]), xPx, Y(ys[i + 1]), f2(ys[i + 1] - ys[i]))); };
  // alt (sokak cephesi)
  const frontOps = opsOn("h", 0);
  if (frontOps.length) hChain(chain([0, L.W, ...frontOps]), Y0 + 0.55 * S);
  const front = floor.rooms.filter((r) => near(r.rect.y, 0)).sort((a, b) => a.rect.x - b.rect.x);
  hChain(chain([0, L.W, ...front.map((r) => r.rect.x + r.rect.w)]), Y0 + 1.1 * S);
  parts.push(dimLine(X(0), Y0 + 1.65 * S, X(L.W), Y0 + 1.65 * S, f2(L.W)));
  // sağ cephe
  const xr = X(L.W);
  const rightOps = opsOn("v", L.W);
  if (rightOps.length) vChain(chain([0, L.D, ...rightOps]), xr + 0.55 * S);
  // döndürülmüş planda hol boyuna uzanır: sağ cephedeki mekân bölümleri
  const rightRooms = floor.rooms.filter((r) => near(r.rect.x + r.rect.w, L.W)).flatMap((r) => [r.rect.y, r.rect.y + r.rect.h]);
  vChain(chain(L.rotated ? [0, L.D, ...rightRooms] : [0, L.D, L.hallBand.y, L.hallBand.y + L.hallBand.h]), xr + 1.1 * S);
  parts.push(dimLine(xr + 1.65 * S, Y(0), xr + 1.65 * S, Y(L.D), f2(L.D)));
  // sol cephe: açıklık zinciri
  const leftOps = opsOn("v", 0);
  if (leftOps.length) vChain(chain([0, L.D, ...leftOps]), X(0) - 0.55 * S);
  // kuzey oku (vaziyet yönünden; arka/bahçe cephesi güneyse kuzey sokak tarafıdır)
  const southGarden = /bahçe[^.]*güney|güney[^.]*bahçe|arka[^.]*güney/i.test(program.site?.orientation ?? "");
  const northGarden = /bahçe[^.]*kuzey|kuzey[^.]*bahçe|arka[^.]*kuzey/i.test(program.site?.orientation ?? "");
  if (southGarden || northGarden) {
    const nx = X(L.W) + 1.5 * S, ny = 70;
    const dir = southGarden ? 1 : -1; // +1: kuzey sayfanın altına (sokak tarafı)
    const tip = ny + dir * 16, tail = ny - dir * 16;
    parts.push(`<g><circle cx="${nx}" cy="${ny}" r="20" fill="none" stroke="${THIN}" stroke-width="0.8"/><polygon points="${nx},${tip} ${nx - 7},${tail} ${nx},${tail + dir * 6} ${nx + 7},${tail}" fill="${INK}"/>${text(nx, dir > 0 ? tip + 13 : tip - 5, "K", 10, { weight: 700 })}</g>`);
  }

  // Kesit hattı A-A
  const ax = X(L.cutX);
  parts.push(`<line x1="${ax}" y1="${Y(L.D + outDepth) - 0.9 * S}" x2="${ax}" y2="${Y0 + 2.15 * S}" stroke="#c0392b" stroke-width="1.2" stroke-dasharray="14 4 2 4"/>`);
  for (const yy of [Y(L.D + outDepth) - 0.9 * S, Y0 + 2.15 * S]) {
    parts.push(`<circle cx="${ax}" cy="${yy}" r="10" fill="#fff" stroke="#c0392b" stroke-width="1.2"/>`);
    parts.push(text(ax, yy + 4, "A", 11, { fill: "#c0392b", weight: 700 }));
  }
  // Sokak / bahçe etiketi
  parts.push(text(X(L.W / 2), Y0 + 2.45 * S, "SOKAK CEPHESİ", 10, { fill: THIN, weight: 600 }));
  if (cad) parts.push(cad.svg);

  return svgDoc(Wm * S, Dm * S + titleH, parts.join(""), { title: `${floor.name} planı`, no: `A-${100 + floor.level}`, scale: "1/100" });
}

function primsSVG(ps: Prim[], X: (x: number) => number, Y: (y: number) => number) {
  const st = `fill="none" stroke="#9a9aa0" stroke-width="0.8"`;
  const b = ps.map((p) =>
    p.t === "rect" ? `<rect x="${X(p.x).toFixed(1)}" y="${Y(p.y + p.h).toFixed(1)}" width="${(p.w * S).toFixed(1)}" height="${(p.h * S).toFixed(1)}"/>`
    : p.t === "line" ? `<line x1="${X(p.x1).toFixed(1)}" y1="${Y(p.y1).toFixed(1)}" x2="${X(p.x2).toFixed(1)}" y2="${Y(p.y2).toFixed(1)}"/>`
    : `<circle cx="${X(p.cx).toFixed(1)}" cy="${Y(p.cy).toFixed(1)}" r="${(p.r * S).toFixed(1)}"/>`);
  return `<g ${st}>${b.join("")}</g>`;
}

function wallRect(orient: "h" | "v", line: number, a: number, b: number, t: number, X: (x: number) => number, Y: (y: number) => number, fill: string) {
  if (orient === "h") {
    return `<rect x="${X(a)}" y="${Y(line + t / 2)}" width="${(b - a) * S}" height="${t * S}" fill="${fill}"/>`;
  }
  return `<rect x="${X(line - t / 2)}" y="${Y(b)}" width="${t * S}" height="${(b - a) * S}" fill="${fill}"/>`;
}

function openingPlan(o: Opening, L: BuildingLayout, X: (x: number) => number, Y: (y: number) => number) {
  const t = o.exterior ? L.extWall : L.intWall;
  const a = o.center - o.width / 2;
  const b = o.center + o.width / 2;
  // dünya koordinatında yardımcı: duvar boyunca u, dik v
  const P = (u: number, v: number) => (o.orient === "h" ? [X(u), Y(v)] : [X(v), Y(u)]);
  const out: string[] = [];
  if (o.kind === "window" || o.kind === "balconyDoor") {
    const [x0, y0] = P(a, o.line - t / 2);
    const [x1, y1] = P(b, o.line + t / 2);
    const rx = Math.min(x0, x1), ry = Math.min(y0, y1), rw = Math.abs(x1 - x0), rh = Math.abs(y1 - y0);
    out.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="#fff" stroke="${INK}" stroke-width="0.8"/>`);
    // cam çizgileri
    for (const k of [-0.15, 0.15]) {
      const [lx0, ly0] = P(a, o.line + k * t);
      const [lx1, ly1] = P(b, o.line + k * t);
      out.push(`<line x1="${lx0}" y1="${ly0}" x2="${lx1}" y2="${ly1}" stroke="#2f6fb0" stroke-width="0.9"/>`);
    }
    if (o.kind === "balconyDoor") {
      const [hx, hy] = P(a, o.line);
      const [ex, ey] = P(a, o.line + o.swing * o.width * 0.5);
      out.push(`<line x1="${hx}" y1="${hy}" x2="${ex}" y2="${ey}" stroke="${THIN}" stroke-width="0.8"/>`);
    }
    return out.join("");
  }
  if (o.kind === "passage") {
    // kanatsız geçiş: yalnız lento çizgisi (kesikli)
    const [x0, y0] = P(a, o.line - t / 2), [x1, y1] = P(b, o.line - t / 2);
    const [x2, y2] = P(a, o.line + t / 2), [x3, y3] = P(b, o.line + t / 2);
    out.push(`<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="${THIN}" stroke-width="0.7" stroke-dasharray="4 3"/>`);
    out.push(`<line x1="${x2}" y1="${y2}" x2="${x3}" y2="${y3}" stroke="${THIN}" stroke-width="0.7" stroke-dasharray="4 3"/>`);
    return out.join("");
  }
  // kapı: kanat + yay
  const w = o.width;
  const hinge = a;
  const s = o.swing;
  const [hx, hy] = P(hinge, o.line);
  const [lx, ly] = P(hinge, o.line + s * w);
  const pts: string[] = [];
  for (let i = 0; i <= 16; i++) {
    const ang = (Math.PI / 2) * (i / 16);
    const [px, py] = P(hinge + Math.cos(ang) * w, o.line + s * Math.sin(ang) * w);
    pts.push(`${px.toFixed(1)},${py.toFixed(1)}`);
  }
  const strong = o.kind === "entrance";
  out.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="${THIN}" stroke-width="0.7" stroke-dasharray="3 2"/>`);
  out.push(`<line x1="${hx}" y1="${hy}" x2="${lx}" y2="${ly}" stroke="${INK}" stroke-width="${strong ? 2.4 : 1.6}"/>`);
  if (strong) {
    // giriş etiketi kapı yayının içinde (sığ antrede ortadaki mahal adıyla çakışmasın)
    const [gx, gy] = P(o.center, o.line + s * (w > 2 ? w + 0.35 : 0.45));
    out.push(text(gx, gy + 4, w > 2 ? "GARAJ" : "GİRİŞ ▲", 10, { weight: 700, fill: "#c0392b" }));
  }
  return out.join("");
}

function stairPlan(st: Rect, info: StairInfo, H: number, X: (x: number) => number, Y: (y: number) => number, isTop: boolean) {
  const g = stairGeom(st, info, H);
  const out: string[] = [];
  const R = (r: Rect, fill: string, stroke = THIN, sw = 0.8) => `<rect x="${X(r.x).toFixed(1)}" y="${Y(r.y + r.h).toFixed(1)}" width="${(r.w * S).toFixed(1)}" height="${(r.h * S).toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
  out.push(R(g.landing, "#fafafa"));
  for (const f of g.flights) {
    out.push(R(f.rect, "#fafafa"));
    for (const [x1, y1, x2, y2] of f.lines) out.push(`<line x1="${X(x1).toFixed(1)}" y1="${Y(y1).toFixed(1)}" x2="${X(x2).toFixed(1)}" y2="${Y(y2).toFixed(1)}" stroke="${THIN}" stroke-width="0.6"/>`);
  }
  out.push(R(g.well, "#c9c9c9", "none", 0));
  // çıkış oku
  const pts = g.path.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`);
  out.push(`<circle cx="${X(g.path[0][0]).toFixed(1)}" cy="${Y(g.path[0][1]).toFixed(1)}" r="2.5" fill="${INK}"/>`);
  out.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="${INK}" stroke-width="1"/>`);
  const [ax, ay] = g.path[g.path.length - 1], [bx, by] = g.path[g.path.length - 2];
  const ang = Math.atan2(Y(ay) - Y(by), X(ax) - X(bx));
  const hx = X(ax), hy = Y(ay);
  const p1 = [hx - 8 * Math.cos(ang - 0.4), hy - 8 * Math.sin(ang - 0.4)], p2 = [hx - 8 * Math.cos(ang + 0.4), hy - 8 * Math.sin(ang + 0.4)];
  out.push(`<polygon points="${hx.toFixed(1)},${hy.toFixed(1)} ${p1[0].toFixed(1)},${p1[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}" fill="${INK}"/>`);
  if (!isTop) {
    const [x1, y1, x2, y2] = g.breakLine;
    out.push(`<line x1="${X(x1).toFixed(1)}" y1="${Y(y1).toFixed(1)}" x2="${X(x2).toFixed(1)}" y2="${Y(y2).toFixed(1)}" stroke="${INK}" stroke-width="1.1"/>`);
  }
  const [lx, ly] = g.labelAt;
  const horiz = g.landing.w > g.landing.h;
  const big = g.info.landing > 1.2;
  if (big) {
    out.push(text(X(lx), Y(ly) - (horiz ? 2 : 0), "Merdiven", 9, { fill: THIN, weight: 600, rotate: horiz ? 0 : -90, halo: "#fafafa" }));
    out.push(text(X(lx) + (horiz ? 0 : 11), Y(ly) + (horiz ? 9 : 0), g.label, 8, { fill: THIN, rotate: horiz ? 0 : -90, halo: "#fafafa" }));
  } else {
    out.push(text(X(lx), Y(ly) + 3, `Merdiven ${g.label}`, 8, { fill: THIN, rotate: horiz ? 0 : -90, halo: "#fafafa" }));
  }
  return out.join("");
}

// ---------------------------------------------------------------- KESİT A-A

export function sectionSVG(L: BuildingLayout, program: Program): string {
  const lv = siteLevels(L);
  const M = 2.4;
  const bottomZ = Math.min(0, lv.lot - 0.6, ...L.floors.map((f) => f.z)) - 1.2;
  const topZ = L.totalHeight + L.roofHeight + 0.6;
  const outMax = Math.max(0, ...L.floors.flatMap((f) => f.outdoor.map((o) => o.rect.y + o.rect.h - L.D)));
  // çukur arsada sokak, istinat duvarı ve köprü için ön bahçe de çizilir
  const FY = lv.sunken ? 6 : 0;
  const outFront = Math.max(FY, ...L.floors.flatMap((f) => f.outdoor.map((o) => -o.rect.y)));
  const widthM = L.D + outMax + outFront + 2 * M + 1.6;
  const heightM = topZ - bottomZ + 1.2;
  const titleH = 56;
  const X = (y: number) => (y + M + outFront) * S;
  const Z = (z: number) => (topZ - z) * S + titleH;
  const p: string[] = [];
  p.push(text(16, 26, `${program.projectName} — A-A Kesiti`, 18, { anchor: "start", weight: 600 }));
  ZERO_ABS = program.site.roadLevel != null && Number.isFinite(program.site.roadLevel) ? program.site.roadLevel - lv.road : null;
  p.push(text(16, 44, `Kesit hattı x = ${f2(L.cutX)} m · ölçek ≈ 1:100 · ±0.00 = ${ZERO_ABS != null ? ZERO_ABS.toFixed(2) : `yol ${f2(-lv.road)} m üstü`} · tretuvar ${f2(lv.road + 0.18)}`, 11, { anchor: "start", fill: THIN }));

  const groundZ = lv.grade;
  // zemin
  p.push(`<defs><pattern id="earth" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="#f3efe7"/><line x1="0" y1="0" x2="0" y2="10" stroke="#cbbfa8" stroke-width="1"/></pattern></defs>`);
  const slope = lv.sunken ? 0 : (L.siteSlope ?? 0);
  if (lv.sunken) {
    // yol kotunun altındaki arsa: sokak + istinat duvarı, arsa zemini, binanın oturduğu teras, sokaktan girişe köprü
    const yW = -FY, yP0 = Math.max(yW + 0.5, -4), yP1 = L.D + 5, xR = widthM * S, bot = Z(bottomZ - 1.2);
    const earth = [`0,${Z(lv.road)}`, `${X(yW)},${Z(lv.road)}`, `${X(yW)},${Z(lv.lot)}`, `${X(yP0)},${Z(lv.lot)}`, `${X(yP0)},${Z(lv.grade)}`, `${X(yP1)},${Z(lv.grade)}`, `${X(yP1)},${Z(lv.lot)}`, `${xR},${Z(lv.lot)}`, `${xR},${bot}`, `0,${bot}`];
    p.push(`<polygon points="${earth.join(" ")}" fill="url(#earth)"/>`);
    p.push(`<polyline points="${earth.slice(0, 8).join(" ")}" fill="none" stroke="${INK}" stroke-width="1.6"/>`);
    p.push(`<rect x="${X(yW - 0.35)}" y="${Z(lv.road + 0.05)}" width="${0.35 * S}" height="${(lv.road + 0.05 - lv.lot + 0.5) * S}" fill="#9a9a9a" stroke="${INK}" stroke-width="1"/>`);
    p.push(`<line x1="${X(yW - 0.18)}" y1="${Z(lv.road)}" x2="${X(yW - 0.18)}" y2="${Z(lv.road + 1.1)}" stroke="${INK}" stroke-width="1.2"/>`);
    // köprü (yol kotundan zemin kat girişine)
    p.push(`<rect x="${X(yW)}" y="${Z(lv.road + 0.2)}" width="${-yW * S}" height="${0.25 * S}" fill="#b5b3ae" stroke="${INK}" stroke-width="1"/>`);
    p.push(`<line x1="${X(yW)}" y1="${Z(lv.road + 1.25)}" x2="${X(0)}" y2="${Z(lv.road + 1.25)}" stroke="${INK}" stroke-width="1"/>`);
    p.push(text(X(yW / 2), Z(lv.road + 1.25) - 5, "köprü", 10, { fill: THIN }));
    p.push(text(X(yW) - 6, Z(lv.road) - 6, "YOL", 10, { anchor: "end", fill: THIN, weight: 700 }));
    p.push(text(X(yW) + 6, Z((lv.road + lv.lot) / 2), "istinat duvarı", 10, { anchor: "start", fill: THIN }));
    p.push(levelMark(X(yW) - 1.6 * S, Z(lv.road), lv.road));
    p.push(levelMark(X((yW + yP0) / 2), Z(lv.lot), lv.lot));
    p.push(text(X(yW) + 6, Z(lv.lot) + 14, `arsa zemini yolun ${f2(L.lotBelowRoad ?? 0)} m altında`, 10, { anchor: "start", fill: THIN }));
  } else p.push(`<rect x="0" y="${Z(groundZ)}" width="${widthM * S}" height="${(groundZ - bottomZ + 1.2) * S}" fill="url(#earth)"/>`);
  if (lv.sunken) { /* zemin yukarıda çizildi */ }
  else if (!slope) p.push(`<line x1="0" y1="${Z(groundZ)}" x2="${widthM * S}" y2="${Z(groundZ)}" stroke="${INK}" stroke-width="1.6"/>`);
  else {
    // eğimli arsa: bina düz bir platforma oturur; arkada doğal zemin eğimle sürer, bina altındaki doğal zemin kesikli çizilir
    const yEnd = widthM - M - outFront, gB = groundZ + slope * L.D, gE = groundZ + slope * yEnd;
    p.push(`<line x1="0" y1="${Z(groundZ)}" x2="${X(L.D)}" y2="${Z(groundZ)}" stroke="${INK}" stroke-width="1.6"/>`);
    if (slope > 0) p.push(`<polygon points="${X(L.D)},${Z(groundZ)} ${X(L.D)},${Z(gB)} ${widthM * S},${Z(gE)} ${widthM * S},${Z(groundZ)}" fill="url(#earth)"/>`);
    else p.push(`<polygon points="${X(L.D)},${Z(groundZ)} ${X(L.D)},${Z(gB)} ${widthM * S},${Z(gE)} ${widthM * S},${Z(groundZ)}" fill="#fff"/>`);
    p.push(`<line x1="${X(L.D)}" y1="${Z(gB)}" x2="${widthM * S}" y2="${Z(gE)}" stroke="${INK}" stroke-width="1.6"/>`);
    p.push(`<line x1="${X(L.D)}" y1="${Z(groundZ)}" x2="${X(L.D)}" y2="${Z(gB)}" stroke="${INK}" stroke-width="3"/>`);
    p.push(`<line x1="${X(0)}" y1="${Z(groundZ)}" x2="${X(L.D)}" y2="${Z(gB)}" stroke="${THIN}" stroke-width="1" stroke-dasharray="6 4"/>`);
    p.push(text(X(L.D * 0.55), Z(groundZ + slope * L.D * 0.55) - 6, `doğal zemin %${f2(Math.abs(slope) * 100).replace(/[.,]00$/, "")} ${slope > 0 ? "yükseliyor" : "alçalıyor"} · arkada ${slope > 0 ? "+" : "−"}${f2(Math.abs(slope * L.D))} m`, 10, { fill: THIN }));
  }

  const t = L.extWall;
  const floorsSorted = [...L.floors].sort((a, b) => a.z - b.z);
  const lowest = floorsSorted[0];
  // temel
  // kesit hattında kapalı hacim aralıkları (girintili kütlede katlar farklı derinlikte)
  const spans = (fs: FloorLayout[]): [number, number][] => (L.massing ? spansAtX(fs.flatMap((q) => floorRects(q, L)), L.cutX) : [[0, L.D]]);
  const footY = L.massing ? spans([lowest]).flatMap(([a, b]) => [a, b]) : [0, L.D];
  for (const yy of footY) {
    p.push(`<rect x="${X(yy - 0.45)}" y="${Z(lowest.z - L.slab)}" width="${0.9 * S}" height="${0.6 * S}" fill="#9a9a9a" stroke="${INK}" stroke-width="0.8"/>`);
  }

  for (const f of floorsSorted) {
    const z0 = f.z;
    const clear = L.H - L.slab;
    // döşeme (kesilen, koyu): bu katın ve altındaki katın hacimleri (konsol altı, teras döşemesi)
    const fi = floorsSorted.indexOf(f);
    for (const [a, b] of L.massing ? slabSpansAtX(L, f, L.cutX) : spans(fi > 0 ? [f, floorsSorted[fi - 1]] : [f]))
      p.push(`<rect x="${X(a - t / 2)}" y="${Z(z0)}" width="${(b - a + t) * S}" height="${L.slab * S}" fill="${INK}"/>`);
    // oyulmuş teras korkulukları
    for (const o of f.outdoor) {
      if (o.carved !== "teras" || L.cutX < o.rect.x || L.cutX > o.rect.x + o.rect.w) continue;
      for (const sd of o.rails ?? []) {
        if (sd !== "front" && sd !== "back") continue;
        const yy = sd === "front" ? o.rect.y : o.rect.y + o.rect.h;
        p.push(`<line x1="${X(yy)}" y1="${Z(z0)}" x2="${X(yy)}" y2="${Z(z0 + 1.1)}" stroke="${INK}" stroke-width="1.4"/>`);
      }
      p.push(text(X(o.rect.y + o.rect.h / 2), Z(z0 + 0.5), o.name, 10, { fill: THIN }));
    }
    // kesilen duvarlar
    for (const w of f.wallLines) {
      if (w.orient !== "h" || L.cutX < w.a || L.cutX > w.b) continue;
      const op = f.openings.find((o) => o.orient === "h" && near(o.line, w.line) && Math.abs(o.center - L.cutX) <= o.width / 2);
      const th = w.thickness;
      const seg = (za: number, zb: number) => `<rect x="${X(w.line - th / 2)}" y="${Z(z0 + zb)}" width="${th * S}" height="${(zb - za) * S}" fill="${INK}"/>`;
      if (!op) p.push(seg(0, clear));
      else {
        if (op.sill > 0) p.push(seg(0, op.sill));
        p.push(seg(op.head, clear));
        if (op.kind === "window" || op.kind === "balconyDoor") {
          p.push(`<line x1="${X(w.line)}" y1="${Z(z0 + op.sill)}" x2="${X(w.line)}" y2="${Z(z0 + op.head)}" stroke="#2f6fb0" stroke-width="2"/>`);
        }
      }
    }
    // görünen arka duvar çizgileri (x yönündeki ilk duvar) — ince
    // oda etiketleri
    for (const r of f.rooms) {
      if (L.cutX < r.rect.x || L.cutX > r.rect.x + r.rect.w) continue;
      const cy = r.rect.y + r.rect.h / 2;
      p.push(text(X(cy), Z(z0 + clear / 2), r.name, r.rect.h < 2 ? 9 : 11, { weight: 600 }));
    }
    // balkon çıkması
    for (const o of f.outdoor) {
      if (o.carved) continue;
      const front = o.rect.y < 0;
      const base = front ? 0 : L.D, ey = front ? o.rect.y : o.rect.y + o.rect.h;
      p.push(`<rect x="${X(Math.min(base, ey))}" y="${Z(z0)}" width="${Math.abs(ey - base) * S}" height="${0.18 * S}" fill="${o.rect.x <= L.cutX && o.rect.x + o.rect.w >= L.cutX ? INK : "#888"}"/>`);
      p.push(`<line x1="${X(ey)}" y1="${Z(z0)}" x2="${X(ey)}" y2="${Z(z0 + 1.1)}" stroke="${INK}" stroke-width="1.4"/>`);
      p.push(`<line x1="${X(base)}" y1="${Z(z0 + 1.1)}" x2="${X(ey)}" y2="${Z(z0 + 1.1)}" stroke="${INK}" stroke-width="1.4"/>`);
    }
    // kot işareti
    p.push(levelMark(X(L.D + outMax) + 1.0 * S, Z(z0), z0));
  }

  // merdiven (kollar hole dik ise kesitte eğimli görünür; kesit hattı koldan geçiyorsa kesilmiş, değilse görünüş)
  if (L.stair && L.stairInfo?.axis === "y") {
    const g = stairGeom(L.stair, L.stairInfo, L.H);
    for (const f of floorsSorted.slice(0, -1)) {
      const z0 = f.z;
      for (const fl of g.flights) {
        const cut = L.cutX >= fl.rect.x && L.cutX <= fl.rect.x + fl.rect.w;
        const style = cut ? `fill="${INK}"` : `fill="#f4f4f4" stroke="${THIN}" stroke-width="0.7"`;
        for (const st of fl.steps) p.push(`<rect x="${X(st.rect.y).toFixed(1)}" y="${Z(z0 + st.top).toFixed(1)}" width="${(st.rect.h * S).toFixed(1)}" height="${(L.H / L.stairInfo.risers * S).toFixed(1)}" ${style}/>`);
        // kol plağı (eğimli alt yüz)
        const ss = fl.steps;
        if (ss.length > 1) {
          const a = ss[0], b = ss[ss.length - 1];
          const ya = a.rect.y + (a.top < b.top ? 0 : a.rect.h), yb = b.rect.y + (a.top < b.top ? b.rect.h : 0);
          p.push(`<line x1="${X(ya).toFixed(1)}" y1="${Z(z0 + a.top - 0.25).toFixed(1)}" x2="${X(yb).toFixed(1)}" y2="${Z(z0 + b.top - 0.25).toFixed(1)}" stroke="${cut ? INK : THIN}" stroke-width="${cut ? 2 : 0.8}"/>`);
        }
      }
      const ld = g.landing;
      const cutL = L.cutX >= ld.x && L.cutX <= ld.x + ld.w;
      p.push(`<rect x="${X(ld.y).toFixed(1)}" y="${Z(z0 + g.landingTop).toFixed(1)}" width="${(ld.h * S).toFixed(1)}" height="${(0.15 * S).toFixed(1)}" ${cutL ? `fill="${INK}"` : `fill="#ddd" stroke="${THIN}" stroke-width="0.7"`}/>`);
    }
  }

  // tavan / çatı döşemesi
  const top = L.totalHeight;
  const topSpans = spans([floorsSorted[floorsSorted.length - 1]]);
  for (const [a, b] of topSpans) p.push(`<rect x="${X(a - t / 2)}" y="${Z(top)}" width="${(b - a + t) * S}" height="${L.slab * S}" fill="${INK}"/>`);
  if (L.roof === "duz") {
    for (const yy of topSpans.flatMap(([a, b]) => [a, b])) p.push(`<rect x="${X(yy - t / 2)}" y="${Z(top + L.roofHeight)}" width="${t * S}" height="${L.roofHeight * S}" fill="${INK}"/>`);
  } else {
    const oh = 0.6;
    const rise = L.roofHeight;
    const slope = rise / (L.D / 2);
    const pts = [
      [X(-oh), Z(top - oh * slope)],
      [X(L.D / 2), Z(top + rise)],
      [X(L.D + oh), Z(top - oh * slope)],
    ];
    const pts2 = pts.map(([x, z]) => `${x.toFixed(1)},${(z - 0.22 * S).toFixed(1)}`).reverse();
    p.push(`<polygon points="${pts.map(([x, z]) => `${x.toFixed(1)},${z.toFixed(1)}`).join(" ")} ${pts2.join(" ")}" fill="#7b4a36" stroke="${INK}" stroke-width="1"/>`);
  }
  p.push(levelMark(X(L.D + outMax) + 1.0 * S, Z(top), top));

  // yükseklik ölçüleri (sol)
  const xl = X(-1.4);
  for (const f of floorsSorted) p.push(dimLine(xl, Z(f.z), xl, Z(f.z + L.H), f2(L.H)));
  p.push(dimLine(X(-2.0), Z(groundZ), X(-2.0), Z(top + (L.roof === "duz" ? L.roofHeight : L.roofHeight)), `H ${f2(top + L.roofHeight - groundZ)}`));
  // derinlik ölçüsü (alt)
  p.push(dimLine(X(0), Z(bottomZ) - 8, X(L.D), Z(bottomZ) - 8, f2(L.D), -1));
  p.push(text(X(0), Z(groundZ) + 16, "ÖN", 10, { fill: THIN, weight: 700 }));
  p.push(text(X(L.D), Z(groundZ) + 16, "ARKA", 10, { fill: THIN, weight: 700 }));

  ZERO_ABS = null;
  return svgDoc(widthM * S, heightM * S + titleH, p.join(""), { title: "A-A kesiti", no: "A-300", scale: "1/100" });
}

/** Mutlak kot (±0.00'ın deniz seviyesine göre kotu); kesit / görünüş çizilirken ayarlanır */
let ZERO_ABS: number | null = null;
function levelMark(x: number, y: number, z: number) {
  const lbl = (Math.abs(z) < 0.005 ? "±0.00" : `${z > 0 ? "+" : ""}${f2(z)}`) + (ZERO_ABS != null ? ` (${(ZERO_ABS + z).toFixed(2)})` : "");
  return `<polygon points="${x - 6},${y - 10} ${x + 6},${y - 10} ${x},${y}" fill="none" stroke="${INK}" stroke-width="1"/><line x1="${x - 14}" y1="${y}" x2="${x + 40}" y2="${y}" stroke="${INK}" stroke-width="0.7"/>${text(x + 12, y - 4, lbl, 10, { anchor: "start" })}`;
}

// ---------------------------------------------------------------- CEPHE

export type Facade = "front" | "back" | "left" | "right";
export const FACADE_NAMES: Record<Facade, string> = { front: "Ön (Sokak) Cephesi", back: "Arka (Bahçe) Cephesi", left: "Sol Yan Cephe", right: "Sağ Yan Cephe" };

export function elevationSVG(L: BuildingLayout, program: Program, facade: Facade): string {
  const len = facade === "front" || facade === "back" ? L.W : L.D;
  const M = 2.4;
  const lv = siteLevels(L);
  const groundZ = lv.grade;
  const top = L.totalHeight;
  const topZ = top + L.roofHeight + 0.8;
  const titleH = 56;
  const widthM = len + 2 * M + 3;
  const heightM = topZ - groundZ + 1.6 + Math.max(0, -(L.siteSlope ?? 0) * L.D);
  const U = (u: number) => (u + M) * S;
  const Z = (z: number) => (topZ - z) * S + titleH;
  // dünya → cephe u koordinatı
  const toU = (x: number, y: number) =>
    facade === "front" ? x : facade === "back" ? L.W - x : facade === "left" ? L.D - y : y;
  const p: string[] = [];
  p.push(text(16, 26, `${program.projectName} — ${FACADE_NAMES[facade]}`, 18, { anchor: "start", weight: 600 }));
  p.push(text(16, 44, `Görünüş · ölçek ≈ 1:100 · ${program.style}`, 11, { anchor: "start", fill: THIN }));

  // zeminin üstünde kalan katlar (yol kotunun altındaki arsada bodrum cephesi de görünür)
  const aboveGround = L.floors.filter((f) => f.z >= 0 || (lv.sunken && f.z + L.H > groundZ + 0.6));
  const wallBottom = Math.max(groundZ, Math.min(...aboveGround.map((f) => f.z), 0) - 0.3);
  p.push(`<defs><pattern id="stone" width="36" height="18" patternUnits="userSpaceOnUse"><rect width="36" height="18" fill="#e3dccf"/><path d="M0 9 H36 M12 0 V9 M30 9 V18" stroke="#c9bfae" stroke-width="1" fill="none"/></pattern><pattern id="wood" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#c9a27a"/><line x1="0" y1="0" x2="0" y2="8" stroke="#a9825a" stroke-width="1"/></pattern></defs>`);
  if (!L.massing) {
    // cephe yüzeyi
    p.push(`<rect x="${U(0)}" y="${Z(top)}" width="${len * S}" height="${(top - wallBottom) * S}" fill="#f4efe6" stroke="${INK}" stroke-width="1.6"/>`);
    // zemin kat taş kaplama bandı
    const bandTop = Math.min((aboveGround[0]?.z ?? 0) + L.H, top) - L.slab;
    p.push(`<rect x="${U(0)}" y="${Z(bandTop)}" width="${len * S}" height="${(bandTop - wallBottom) * S}" fill="url(#stone)" opacity="0.55"/>`);
    // kat döşeme çizgileri
    for (const f of aboveGround) if (f.z > wallBottom + 0.5) p.push(`<rect x="${U(0)}" y="${Z(f.z)}" width="${len * S}" height="${L.slab * S}" fill="#d8d0c2"/>`);
  }

  const drawOpening = (f: FloorLayout, o: Opening) => {
    const u = o.orient === "h" ? toU(o.center, o.line) : toU(o.line, o.center);
    const x0 = U(u - o.width / 2);
    const zt = Z(f.z + o.head), zb = Z(f.z + o.sill);
    const w = o.width * S, h = zb - zt;
    if (o.kind === "entrance") {
      const garage = o.width > 2;
      p.push(`<rect x="${x0}" y="${zt}" width="${w}" height="${h}" fill="${garage ? "#9aa0a6" : "url(#wood)"}" stroke="${INK}" stroke-width="1.4"/>`);
      if (garage) for (let i = 1; i < 6; i++) p.push(`<line x1="${x0}" y1="${zt + (h * i) / 6}" x2="${x0 + w}" y2="${zt + (h * i) / 6}" stroke="#6b7177" stroke-width="0.8"/>`);
      else {
        if (!L.massing) p.push(`<rect x="${x0 - 0.3 * S}" y="${zt - 0.25 * S}" width="${w + 0.6 * S}" height="${0.12 * S}" fill="#5b5b5f"/>`);
        p.push(`<circle cx="${x0 + w - 8}" cy="${zt + h / 2}" r="2.5" fill="${INK}"/>`);
      }
    } else {
      p.push(`<rect x="${x0}" y="${zt}" width="${w}" height="${h}" fill="#bcd3e6" stroke="${INK}" stroke-width="1.3"/>`);
      p.push(`<rect x="${x0 + 3}" y="${zt + 3}" width="${w - 6}" height="${h - 6}" fill="none" stroke="#5b6b78" stroke-width="0.6"/>`);
      if (o.width > 1.2) p.push(`<line x1="${x0 + w / 2}" y1="${zt}" x2="${x0 + w / 2}" y2="${zb}" stroke="${INK}" stroke-width="1"/>`);
      if (o.sill > 0.3) p.push(`<rect x="${x0 - 4}" y="${zb}" width="${w + 8}" height="4" fill="#8d8d90"/>`);
    }
  };

  const groundLevel = aboveGround[0]?.level;
  for (const f of aboveGround) {
    const ops = f.openings.filter((o) => openingOnFacade(L, f, o, facade));
    if (!L.massing) for (const o of ops) drawOpening(f, o);
    else {
      // girintili kütle: katın bu cepheye bakan yüzleri uzaktan yakına; geri çekilen yüzler koyu ve üstü gölgeli
      const zb = f.level === groundLevel ? wallBottom : f.z;
      const zt = f.z + L.H;
      const isTopF = f === aboveGround[aboveGround.length - 1];
      for (const fc of facadeFaces(L, f, facade)) {
        const x = U(fc.u0), w = (fc.u1 - fc.u0) * S;
        const recessed = fc.depth > 0.05;
        p.push(`<rect x="${x}" y="${Z(zt)}" width="${w}" height="${(zt - zb) * S}" fill="${recessed ? "#e2dbcd" : "#f4efe6"}" stroke="${INK}" stroke-width="${recessed ? 1 : 1.6}"/>`);
        if (f.level === groundLevel) p.push(`<rect x="${x}" y="${Z(zt - L.slab)}" width="${w}" height="${(zt - L.slab - zb) * S}" fill="url(#stone)" opacity="${recessed ? 0.4 : 0.55}"/>`);
        if (f.z > 0 || !isTopF) p.push(`<rect x="${x}" y="${Z(zt)}" width="${w}" height="${L.slab * S}" fill="#d8d0c2"/>`);
        if (recessed && !isTopF) p.push(`<rect x="${x}" y="${Z(zt - L.slab)}" width="${w}" height="${Math.min(0.6, fc.depth * 0.4) * S}" fill="rgba(40,35,30,0.16)"/>`);
        for (const o of ops) {
          const u = o.orient === "h" ? toU(o.center, o.line) : toU(o.line, o.center);
          if (Math.abs(openingDepth(L, o, facade) - fc.depth) < 0.05 && u >= fc.u0 - 0.01 && u <= fc.u1 + 0.01) drawOpening(f, o);
        }
      }
      // oyulmuş teras korkulukları
      for (const o of f.outdoor) {
        if (o.carved !== "teras" || !o.rails?.includes(facade)) continue;
        const r = o.rect;
        const ua = facade === "front" || facade === "back" ? toU(r.x, 0) : toU(0, r.y), ub = facade === "front" || facade === "back" ? toU(r.x + r.w, 0) : toU(0, r.y + r.h);
        const u0 = Math.min(ua, ub), u1 = Math.max(ua, ub);
        p.push(`<rect x="${U(u0)}" y="${Z(f.z + 1.1)}" width="${(u1 - u0) * S}" height="${1.1 * S}" fill="rgba(160,190,210,0.35)" stroke="${INK}" stroke-width="1.2"/>`);
      }
    }
    // balkonlar
    for (const o of f.outdoor) {
      if (o.carved) continue;
      if ((facade === "back" && o.rect.y >= 0) || (facade === "front" && o.rect.y < 0)) {
        const ua = toU(o.rect.x + o.rect.w, 0), ub = toU(o.rect.x, 0);
        const u0 = Math.min(ua, ub), u1 = Math.max(ua, ub);
        p.push(`<rect x="${U(u0)}" y="${Z(f.z)}" width="${(u1 - u0) * S}" height="${0.18 * S}" fill="#6d6d70"/>`);
        p.push(`<rect x="${U(u0)}" y="${Z(f.z + 1.1)}" width="${(u1 - u0) * S}" height="${1.1 * S}" fill="rgba(160,190,210,0.35)" stroke="${INK}" stroke-width="1.2"/>`);
      } else if (facade === "left" || facade === "right") {
        const yA = facade === "left" ? L.D - (o.rect.y + o.rect.h) : o.rect.y;
        const dw = o.rect.h;
        p.push(`<rect x="${U(yA)}" y="${Z(f.z)}" width="${dw * S}" height="${0.18 * S}" fill="#6d6d70"/>`);
        p.push(`<rect x="${U(yA)}" y="${Z(f.z + 1.1)}" width="${dw * S}" height="${1.1 * S}" fill="rgba(160,190,210,0.35)" stroke="${INK}" stroke-width="1.2"/>`);
      }
    }
  }

  // çatı
  const rise = L.roofHeight;
  const oh = 0.6;
  const roofFill = "#7b4a36";
  const ridgeAlongFacade = facade === "front" || facade === "back"; // mahya x yönünde
  const zt = top;
  if (L.roof === "duz" && L.massing && aboveGround.length) {
    for (const fc of facadeFaces(L, aboveGround[aboveGround.length - 1], facade)) {
      p.push(`<rect x="${U(fc.u0)}" y="${Z(zt + rise)}" width="${(fc.u1 - fc.u0) * S}" height="${rise * S}" fill="${fc.depth > 0.05 ? "#ded7ca" : "#e9e3d8"}" stroke="${INK}" stroke-width="1.4"/>`);
      p.push(`<rect x="${U(fc.u0 - 0.05)}" y="${Z(zt + rise) - 5}" width="${(fc.u1 - fc.u0 + 0.1) * S}" height="5" fill="#8d8d90"/>`);
    }
  } else if (L.roof === "duz") {
    p.push(`<rect x="${U(-0.05)}" y="${Z(zt + rise)}" width="${(len + 0.1) * S}" height="${rise * S}" fill="#e9e3d8" stroke="${INK}" stroke-width="1.4"/>`);
    p.push(`<rect x="${U(-0.1)}" y="${Z(zt + rise) - 5}" width="${(len + 0.2) * S}" height="5" fill="#8d8d90"/>`);
  } else if (ridgeAlongFacade) {
    const ridgeInset = L.roof === "kirma" ? Math.min(L.D / 2, L.W / 2) : -oh;
    const pts = [
      [U(-oh), Z(zt - 0.1)], [U(len + oh), Z(zt - 0.1)],
      [U(len - ridgeInset), Z(zt + rise)], [U(ridgeInset), Z(zt + rise)],
    ];
    p.push(`<polygon points="${pts.map((q) => q.map((v) => v.toFixed(1)).join(",")).join(" ")}" fill="${roofFill}" stroke="${INK}" stroke-width="1.4"/>`);
    for (let i = 1; i < 5; i++) {
      const zz = zt - 0.1 + ((rise + 0.1) * i) / 5;
      const k = i / 5;
      const ul = -oh + (ridgeInset + oh) * k, ur = len + oh - (ridgeInset + oh) * k;
      p.push(`<line x1="${U(ul)}" y1="${Z(zz)}" x2="${U(ur)}" y2="${Z(zz)}" stroke="#5e3426" stroke-width="0.7"/>`);
    }
  } else {
    // beşik/kırma çatının yan görünüşü: üçgen (beşikte alınlık duvarı)
    if (L.roof === "besik") {
      p.push(`<polygon points="${U(0)},${Z(zt)} ${U(len / 2)},${Z(zt + rise - 0.25)} ${U(len)},${Z(zt)}" fill="#f4efe6" stroke="${INK}" stroke-width="1.2"/>`);
    }
    const slope = rise / (len / 2);
    p.push(`<polygon points="${U(-oh)},${Z(zt - oh * slope)} ${U(len / 2)},${Z(zt + rise)} ${U(len + oh)},${Z(zt - oh * slope)} ${U(len + oh)},${Z(zt - oh * slope) - 10} ${U(len / 2)},${Z(zt + rise) - 12} ${U(-oh)},${Z(zt - oh * slope) - 10}" fill="${roofFill}" stroke="${INK}" stroke-width="1.2"/>`);
    if (L.roof === "kirma") {
      p.push(`<polygon points="${U(-oh)},${Z(zt - 0.1)} ${U(len / 2)},${Z(zt + rise)} ${U(len + oh)},${Z(zt - 0.1)}" fill="${roofFill}" stroke="${INK}" stroke-width="1.2"/>`);
    }
  }

  // zemin çizgisi, insan figürü (ölçek)
  const slope = (L.siteSlope ?? 0);
  // cephe u koordinatında zemin kotu (yan cephelerde eğimli, arka cephede arka kot)
  const gAt = (u: number) => groundZ + slope * (facade === "front" ? 0 : facade === "back" ? L.D : Math.max(0, Math.min(L.D, facade === "left" ? L.D - u : u)));
  if (slope) {
    const uu = [-M, 0, len, widthM - M];
    const pts = uu.map((u) => `${U(u)},${Z(gAt(u))}`).join(" ");
    if (slope < 0) p.push(`<polygon points="${U(0)},${Z(groundZ)} ${U(len)},${Z(groundZ)} ${U(len)},${Z(gAt(len))} ${U(0)},${Z(gAt(0))}" fill="url(#stone)" stroke="${INK}" stroke-width="1"/>`);
    p.push(`<polygon points="${pts} ${widthM * S},${heightM * S + titleH} 0,${heightM * S + titleH}" fill="#f3efe7"/>`);
    p.push(`<polyline points="${pts}" fill="none" stroke="${INK}" stroke-width="2"/>`);
  } else p.push(`<line x1="0" y1="${Z(groundZ)}" x2="${widthM * S}" y2="${Z(groundZ)}" stroke="${INK}" stroke-width="2"/>`);
  if (lv.sunken) {
    p.push(`<line x1="0" y1="${Z(lv.road)}" x2="${widthM * S}" y2="${Z(lv.road)}" stroke="${THIN}" stroke-width="1" stroke-dasharray="8 5"/>`);
    p.push(text(6, Z(lv.road) - 5, `yol kotu (arsa ${f2(L.lotBelowRoad ?? 0)} m aşağıda)`, 10, { anchor: "start", fill: THIN }));
  }
  p.push(person(U(len + 1.0), Z(gAt(len + 1.0))));
  p.push(tree(U(len + 2.9), Z(gAt(len + 2.9))));
  // yükseklik ölçüsü
  p.push(dimLine(U(-1.2), Z(groundZ), U(-1.2), Z(zt + rise), `${f2(zt + rise - groundZ)}`, -1));
  p.push(dimLine(U(0), Z(groundZ) + 0.6 * S, U(len), Z(groundZ) + 0.6 * S, f2(len), -1));
  return svgDoc(widthM * S, heightM * S + titleH, p.join(""), { title: FACADE_NAMES[facade], no: `A-20${(["front", "back", "left", "right"] as Facade[]).indexOf(facade) + 1}`, scale: "1/100" });
}

function person(x: number, yGround: number) {
  const h = 1.75 * S;
  return `<g stroke="${THIN}" stroke-width="1.4" fill="none"><circle cx="${x}" cy="${yGround - h + 6}" r="6"/><line x1="${x}" y1="${yGround - h + 12}" x2="${x}" y2="${yGround - h * 0.45}"/><line x1="${x}" y1="${yGround - h * 0.45}" x2="${x - 8}" y2="${yGround}"/><line x1="${x}" y1="${yGround - h * 0.45}" x2="${x + 8}" y2="${yGround}"/><line x1="${x - 12}" y1="${yGround - h * 0.7}" x2="${x + 12}" y2="${yGround - h * 0.7}"/></g>`;
}
function tree(x: number, yGround: number) {
  return `<g><line x1="${x}" y1="${yGround}" x2="${x}" y2="${yGround - 2.2 * S}" stroke="#7a6a55" stroke-width="3"/><circle cx="${x}" cy="${yGround - 3.0 * S}" r="${1.1 * S}" fill="#cfe0c4" stroke="#7d9b6e" stroke-width="1.2"/></g>`;
}

// ---------------------------------------------------------------- VAZİYET PLANI

const p0 = (bs: { x: number; L: { W: number } }[]) => (Math.min(...bs.map((q) => q.x)) + Math.max(...bs.map((q) => q.x + q.L.W))) / 2;

export function sitePlanSVG(L: BuildingLayout, program: Program): string {
  const z = zoningCheck(program, L);
  const sw = program.site.width, sd = program.site.depth;
  const sc = Math.min(22, 700 / Math.max(sw, sd));
  const M = 40;
  const titleH = 56;
  const X = (x: number) => M + x * sc;
  const Y = (y: number) => titleH + M + (sd - y) * sc; // sokak altta
  const p: string[] = [];
  p.push(text(16, 26, `${z.blocks ? program.projectName.split(" · ")[0] : program.projectName} — Vaziyet Planı`, 18, { anchor: "start", weight: 600 }));
  p.push(text(16, 44, z.parcel?.custom ? `Parsel ${z.siteArea.toFixed(0)} m² · ${z.parcel.poly.length} köşe${z.parcel.corner ? " · köşe başı" : ""}${z.kot ? ` · ${z.kot.methodText}` : ""}` : `Arsa ${f2(sw)} × ${f2(sd)} m = ${(sw * sd).toFixed(0)} m²${z.parcel?.corner ? " · köşe başı" : ""}${z.kot ? ` · ${z.kot.methodText}` : ""}`, 11, { anchor: "start", fill: THIN }));
  const pts = (q: { x: number; y: number }[]) => q.map((v) => `${X(v.x).toFixed(1)},${Y(v.y).toFixed(1)}`).join(" ");
  const pc = z.parcel;
  if (pc) {
    p.push(`<polygon points="${pts(pc.poly)}" fill="#eef4e8" stroke="${INK}" stroke-width="1.6" stroke-dasharray="10 4"/>`);
    // kenar tipleri: yol kenarı kalın, park / yeşil alan yeşil
    for (const e of pc.edges) {
      const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, l = Math.hypot(dx, dy) || 1;
      const nx = dy / l, ny = -dx / l; // dış normal
      if (e.kind === "yol") p.push(`<line x1="${X(e.a.x)}" y1="${Y(e.a.y)}" x2="${X(e.b.x)}" y2="${Y(e.b.y)}" stroke="#6b6b6b" stroke-width="3.2"/>`);
      if (e.kind === "kamusal") p.push(`<line x1="${X(e.a.x)}" y1="${Y(e.a.y)}" x2="${X(e.b.x)}" y2="${Y(e.b.y)}" stroke="#4f7a3a" stroke-width="3"/>`);
      const lab = e.kind === "yol" ? `YOL${e.roadWidth ? ` ${f2(e.roadWidth)} m` : ""}` : e.kind === "kamusal" ? "PARK / YEŞİL ALAN" : "komşu parsel";
      const ang = Math.atan2(-(Y(e.b.y) - Y(e.a.y)), X(e.b.x) - X(e.a.x)) * 180 / Math.PI;
      const rot = ang > 90 || ang < -90 ? -ang + 180 : -ang;
      const onStreet = e.kind === "yol" && Math.max(e.a.y, e.b.y) < 0.5; // alttaki sokak kenarı: SOKAK yazısında
      if ((pc.custom || e.kind !== "yol" || pc.corner) && !onStreet) p.push(text(X(mx + nx * 1.6), Y(my + ny * 1.6) + 4, `${lab} · ${f2(e.len)}`, 9, { fill: e.kind === "komsu" ? THIN : INK, weight: e.kind === "komsu" ? 400 : 700, rotate: Math.round(rot) }));
    }
  } else p.push(`<rect x="${X(0)}" y="${Y(sd)}" width="${sw * sc}" height="${sd * sc}" fill="#eef4e8" stroke="${INK}" stroke-width="1.6" stroke-dasharray="10 4"/>`);
  // çekme hattı (imar zarfı)
  if (z.envelope && z.envelope.length >= 3) {
    p.push(`<polygon points="${pts(z.envelope)}" fill="none" stroke="#c0392b" stroke-width="1" stroke-dasharray="4 3"/>`);
    const top = z.envelope.reduce((a, v) => (v.y > a.y || (Math.abs(v.y - a.y) < 1e-6 && v.x < a.x) ? v : a));
    p.push(text(X(top.x) + 4, Y(top.y) + 12, "yapı yaklaşma sınırı", 9, { anchor: "start", fill: "#c0392b" }));
  } else {
    const { front, side, rear } = z.setbacks;
    p.push(`<rect x="${X(side)}" y="${Y(sd - rear)}" width="${Math.max(0, sw - 2 * side) * sc}" height="${Math.max(0, sd - front - rear) * sc}" fill="none" stroke="#c0392b" stroke-width="1" stroke-dasharray="4 3"/>`);
    p.push(text(X(side) + 4, Y(sd - rear) + 12, "yapı yaklaşma sınırı", 9, { anchor: "start", fill: "#c0392b" }));
  }
  // köşe kotları (tabii zemin) ve kot alınan nokta
  const kt = z.kot;
  if (kt && pc) {
    for (const c of kt.corners) {
      p.push(`<circle cx="${X(c.x)}" cy="${Y(c.y)}" r="2.2" fill="${INK}"/>`);
      p.push(text(X(c.x) + (c.x > sw / 2 ? -5 : 5), Y(c.y) + (c.y > sd / 2 ? -6 : 13), `TZ ${kotText(c.z, kt)}`, 8.5, { anchor: c.x > sw / 2 ? "end" : "start", fill: "#5a4a2a" }));
    }
  }
  // bina
  const b = z.building;
  if (z.blocks) {
    // çok bloklu: tüm bloklar, seçili olan vurgulu
    for (const bl of z.blocks) {
      const sel = bl.index === (program.blockIndex ?? 0);
      for (const f of bl.L.floors) for (const o of f.outdoor)
        p.push(`<rect x="${X(bl.x + o.rect.x)}" y="${Y(bl.y + o.rect.y + o.rect.h)}" width="${o.rect.w * sc}" height="${o.rect.h * sc}" fill="none" stroke="${THIN}" stroke-dasharray="4 2"/>`);
      p.push(`<rect x="${X(bl.x)}" y="${Y(bl.y + bl.L.D)}" width="${bl.L.W * sc}" height="${bl.L.D * sc}" fill="${sel ? "#e8c9a6" : "#d9d3c7"}" stroke="${INK}" stroke-width="2"/>`);
      const nf = bl.L.floors.filter((f) => f.z >= 0).length;
      p.push(text(X(bl.x + bl.L.W / 2), Y(bl.y + bl.L.D / 2) - 2, bl.name, 13, { weight: 700 }));
      p.push(text(X(bl.x + bl.L.W / 2), Y(bl.y + bl.L.D / 2) + 13, `${nf} kat · ${(bl.L.W * bl.L.D).toFixed(0)} m² · ${f2(bl.L.W)}×${f2(bl.L.D)}`, 9, { fill: THIN }));
    }
    const bs = z.blocks;
    const minX = Math.min(...bs.map((q) => q.x)), maxX = Math.max(...bs.map((q) => q.x + q.L.W));
    const minY = Math.min(...bs.map((q) => q.y));
    p.push(dimLine(X((minX + maxX) / 2) + 10, Y(0), X((minX + maxX) / 2) + 10, Y(minY), `ön ${f2(minY)}`, -1));
    p.push(dimLine(X(0), Y(minY + bs[0].L.D / 2), X(minX), Y(minY + bs[0].L.D / 2), `${f2(minX)}`, 1));
    // bloklar arası (ilk iki komşu)
    const a = bs[0], c = bs.find((q) => q !== a && Math.abs(q.y - a.y) < 0.5);
    if (c) p.push(dimLine(X(a.x + a.L.W), Y(a.y + a.L.D / 2), X(c.x), Y(a.y + a.L.D / 2), f2(c.x - a.x - a.L.W), 1));
    const d2 = bs.find((q) => q.y > a.y + a.L.D);
    if (d2) {
      const xx = Math.max(a.x, d2.x) + 2;
      p.push(dimLine(X(xx), Y(a.y + a.L.D), X(xx), Y(d2.y), f2(d2.y - a.y - a.L.D), -1));
      p.push(text(X(p0(bs)), Y((a.y + a.L.D + d2.y) / 2) + 4, "ortak yeşil alan / çocuk parkı", 10, { fill: "#4f7a3a", weight: 600 }));
    }
  } else
  p.push(`<rect x="${X(b.x)}" y="${Y(b.y + L.D)}" width="${L.W * sc}" height="${L.D * sc}" fill="#d9d3c7" stroke="${INK}" stroke-width="2"/>`);
  // havuz + veranda
  const pool = sitePool(program, L, z);
  if (pool) {
    const dk = 1.2;
    p.push(`<rect x="${X(pool.x - dk)}" y="${Y(pool.y + pool.h + dk)}" width="${(pool.w + 2 * dk) * sc}" height="${(pool.h + 2 * dk) * sc}" fill="#e9e2d3" stroke="${THIN}" stroke-width="0.8"/>`);
    p.push(`<rect x="${X(pool.x)}" y="${Y(pool.y + pool.h)}" width="${pool.w * sc}" height="${pool.h * sc}" rx="3" fill="#a9d6ea" stroke="#3d86a8" stroke-width="1.4"/>`);
    p.push(text(X(pool.x + pool.w / 2), Y(pool.y + pool.h / 2) + 4, `${pool.name} · ${f2(pool.w)}×${f2(pool.h)}`, 10, { fill: "#205a75", weight: 600 }));
  }
  // girişe yaya yolu
  const wk = entranceWalk(L, z);
  if (wk) p.push(`<rect x="${X(wk.x)}" y="${Y(wk.y + wk.h)}" width="${wk.w * sc}" height="${wk.h * sc}" fill="#e4ddd0" stroke="${THIN}" stroke-width="0.6"/>`);
  // açık otopark
  const pk = parkingFit(program, L, z);
  for (const st of pk.stalls) {
    p.push(`<rect x="${X(st.x)}" y="${Y(st.y + st.h)}" width="${st.w * sc}" height="${st.h * sc}" fill="#f1f1ef" stroke="${THIN}" stroke-width="1"/>`);
    const [ix, iy] = st.w > st.h ? [0.7, 0.35] : [0.35, 0.7];
    p.push(`<rect x="${X(st.x + ix)}" y="${Y(st.y + st.h - iy)}" width="${(st.w - 2 * ix) * sc}" height="${(st.h - 2 * iy) * sc}" rx="${0.4 * sc}" fill="none" stroke="#9a9aa0" stroke-width="0.8"/>`);
  }
  if (L.parking.length) {
    const st = pk.stalls;
    const cx = st.length ? (Math.min(...st.map((q) => q.x)) + Math.max(...st.map((q) => q.x + q.w))) / 2 : sw / 2;
    const cy = st.length ? Math.min(...st.map((q) => q.y)) : 0.3;
    p.push(text(X(cx), Y(cy) + 12, `Otopark · ${st.length} araç${pk.unplaced ? ` · ${pk.unplaced} araç parsele sığmadı` : ""}`, 9, { fill: pk.unplaced ? "#b3261e" : THIN }));
  }
  if (!z.blocks) for (const f of L.floors) for (const o of f.outdoor) {
    p.push(`<rect x="${X(b.x + o.rect.x)}" y="${Y(b.y + o.rect.y + o.rect.h)}" width="${o.rect.w * sc}" height="${o.rect.h * sc}" fill="none" stroke="${THIN}" stroke-dasharray="4 2"/>`);
  }
  if (!z.blocks) {
    p.push(text(X(b.x + L.W / 2), Y(b.y + L.D / 2) + 4, `${L.floors.filter((f) => f.z >= 0).length} kat · ${(L.W * L.D).toFixed(0)} m²`, 11, { weight: 600 }));
    if (kt) p.push(text(X(b.x + L.W / 2), Y(b.y + L.D / 2) + 18, `±0,00${kt.zeroAbs != null ? ` = ${kt.zeroAbs.toFixed(2).replace(".", ",")}` : ""}`, 9.5, { fill: INK }));
    p.push(dimLine(X(b.x + L.W / 2) + 10, Y(0), X(b.x + L.W / 2) + 10, Y(b.y), `ön ${f2(b.y)}`, -1));
    p.push(dimLine(X(0), Y(b.y + L.D / 2), X(b.x), Y(b.y + L.D / 2), `${f2(b.x)}`, 1));
  } else {
    p.push(text(X(sw) - 6, Y(sd) + 16, `TAKS ${z.taks.toFixed(2)} · KAKS ${z.kaks.toFixed(2)} · ${z.blocks.length} blok`, 10, { anchor: "end", fill: THIN, weight: 600 }));
  }
  // ölçüler
  p.push(dimLine(X(0), Y(0) + 18, X(sw), Y(0) + 18, f2(sw), -1));
  p.push(dimLine(X(sw) + 18, Y(0), X(sw) + 18, Y(sd), f2(sd), -1));
  const rw = z.parcel?.edges.find((e) => e.kind === "yol" && Math.max(e.a.y, e.b.y) < 0.5)?.roadWidth;
  p.push(text(X(sw / 2), Y(0) + 40, kt ? `SOKAK${rw ? ` (${f2(rw)} m)` : ""} · yol ${kotText(kt.road, kt)} · tretuvar ${kotText(kt.tretuvar, kt)}` : "SOKAK", 11, { weight: 700, fill: THIN }));
  // kuzey oku
  const nx = X(sw) + 50, ny = Y(sd) + 20;
  p.push(`<polygon points="${nx},${ny} ${nx - 8},${ny + 26} ${nx},${ny + 20} ${nx + 8},${ny + 26}" fill="${INK}"/>${text(nx, ny - 4, "K", 11, { weight: 700 })}`);
  return svgDoc(Math.max(sw * sc + 2 * M + 80, 760), sd * sc + 2 * M + titleH + 30, p.join(""), { title: "Vaziyet planı", no: "A-001", scale: `1/${Math.round((100 * 50) / sc / 50) * 50}` });
}

/** Tesisat şemasının plan çizimi */
function mepPlanSVG(L: BuildingLayout, floor: FloorLayout, X: (x: number) => number, Y: (y: number) => number): string {
  const mp = mepPlan(L);
  const out: string[] = [];
  for (const p of mp.pipes) {
    if (p.level !== floor.level) continue;
    const d = p.pts.map(([x, y], i) => `${i ? "L" : "M"}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join(" ");
    out.push(p.kind === "atik"
      ? `<path d="${d}" fill="none" stroke="#8d5b3a" stroke-width="${p.dia >= 100 ? 2.6 : 1.8}" stroke-dasharray="7 3"/>`
      : `<path d="${d}" fill="none" stroke="#2f7fd8" stroke-width="1.4"/>`);
  }
  for (const s of mp.shafts) {
    if (!s.levels.includes(floor.level)) continue;
    const r = s.rect;
    out.push(`<rect x="${X(r.x)}" y="${Y(r.y + r.h)}" width="${r.w * S}" height="${r.h * S}" fill="#dfe6ee" stroke="#2c3e50" stroke-width="1.2"/>`);
    out.push(`<path d="M${X(r.x)} ${Y(r.y)} L${X(r.x + r.w)} ${Y(r.y + r.h)} M${X(r.x)} ${Y(r.y + r.h)} L${X(r.x + r.w)} ${Y(r.y)}" stroke="#2c3e50" stroke-width="0.6"/>`);
    out.push(text(X(r.x + r.w / 2), Y(r.y + r.h) - 3, s.id, 8, { weight: 700, fill: "#2c3e50", halo: "#ffffff" }));
  }
  for (const pt of mp.points) {
    if (pt.level !== floor.level) continue;
    const x = X(pt.x), y = Y(pt.y);
    if (pt.kind === "pano") out.push(`<rect x="${(x - 6).toFixed(1)}" y="${(y - 4).toFixed(1)}" width="12" height="8" fill="#f59e0b" stroke="#7c4a03" stroke-width="0.8"/>` + text(x, y - 7, pt.label, 8, { fill: "#7c4a03", halo: "#ffffff" }));
    else out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="#ffffff" stroke="#c0392b" stroke-width="1.2"/>` + text(x, y + 3, "K", 8, { fill: "#c0392b", weight: 700 }) + text(x, y - 9, pt.label, 8, { fill: "#c0392b", halo: "#ffffff" }));
  }
  return `<g class="mep">${out.join("")}</g>`;
}
