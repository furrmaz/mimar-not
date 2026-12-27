// Mahal listesi ve kapı-pencere (doğrama) listesi: yerleşimden tablo, pafta (SVG) ve CSV.
import type { BuildingLayout, FloorLayout, Opening, PlacedRoom } from "./layout";
import type { Program } from "../shared/schema";
import { svgDoc, text } from "./svg";
import { daylight } from "./analysis";

export interface RoomRow {
  code: string; floor: string; name: string; area: number; perimeter: number; height: number;
  floorFinish: string; wallFinish: string; ceiling: string; skirting: string; light: string;
}

const WETS = new Set(["banyo", "wc", "camasir"]);
function finishes(r: PlacedRoom, ground: boolean): Pick<RoomRow, "floorFinish" | "wallFinish" | "ceiling" | "skirting"> {
  const t = r.type;
  if (WETS.has(t)) return { floorFinish: "Kaymaz seramik + sürme su yalıtımı", wallFinish: "Seramik (tavana kadar)", ceiling: "Nem dayanımlı asma tavan", skirting: "—" };
  if (t === "mutfak") return { floorFinish: "Seramik / granit seramik", wallFinish: "Tezgâh arası seramik, diğer yüzler silinebilir boya", ceiling: "Alçı sıva + boya", skirting: "Seramik süpürgelik" };
  if (t === "garaj" || t === "teknik" || t === "depo" || t === "kiler") return { floorFinish: ground ? "Perdahlı beton / epoksi" : "Seramik", wallFinish: "Kireç esaslı sıva + boya", ceiling: "Sıva + boya", skirting: "—" };
  if (t === "antre" || t === "hol" || t === "koridor" || t === "merdiven") return { floorFinish: "Granit seramik / doğal taş", wallFinish: "Saten iç cephe boyası", ceiling: "Alçı sıva + boya", skirting: "Taş süpürgelik" };
  if (t === "balkon" || t === "teras") return { floorFinish: "Dış mekân seramiği (don dayanımlı)", wallFinish: "Dış cephe boyası", ceiling: "—", skirting: "Dış süpürgelik" };
  if (t === "salon" || t === "yemek") return { floorFinish: "Lamine parke / doğal taş", wallFinish: "Saten iç cephe boyası", ceiling: "Alçı sıva + gizli ışık bandı", skirting: "MDF lake süpürgelik" };
  return { floorFinish: "Lamine parke", wallFinish: "Saten iç cephe boyası", ceiling: "Alçı sıva + boya", skirting: "MDF lake süpürgelik" };
}

export function roomSchedule(L: BuildingLayout): RoomRow[] {
  const rows: RoomRow[] = [];
  for (const f of L.floors) {
    const pre = f.z < 0 ? "B" : f.level === 0 || (f.z >= 0 && f === L.floors.find((q) => q.z >= 0)) ? "Z" : String(f.level);
    let n = 0;
    for (const r of f.rooms) {
      if (r.void) continue;
      n++;
      const a = r.rect.w * r.rect.h;
      const d = daylight(L, f, r);
      rows.push({
        code: `${pre}${String(n).padStart(2, "0")}`, floor: f.name, name: r.name, area: a, perimeter: 2 * (r.rect.w + r.rect.h), height: L.H - L.slab,
        ...finishes(r, f.z <= 0.01),
        light: r.type === "merdiven" || r.zone === "sirkulasyon" ? "—" : d > 0 ? `1/${Math.max(1, Math.round(1 / d))}` : "yok",
      });
    }
    for (const o of f.outdoor) {
      n++;
      rows.push({ code: `${pre}${String(n).padStart(2, "0")}`, floor: f.name, name: o.name, area: o.area, perimeter: 2 * (o.rect.w + o.rect.h), height: 0, floorFinish: "Dış mekân seramiği (don dayanımlı)", wallFinish: "—", ceiling: o.carved === "sundurma" ? "Dış cephe boyası" : "—", skirting: "—", light: "—" });
    }
  }
  return rows;
}

export interface OpeningRow { code: string; kind: string; width: number; height: number; sill: number; count: number; floors: string; spec: string }

const KIND: Record<Opening["kind"], { pre: string; name: string }> = {
  entrance: { pre: "D", name: "Dış kapı" }, door: { pre: "K", name: "İç kapı" }, passage: { pre: "G", name: "Kasasız geçiş" },
  window: { pre: "P", name: "Pencere" }, balconyDoor: { pre: "PK", name: "Balkon / cam kapı" },
};
function spec(o: Opening, program?: Program): string {
  const glass = program?.materials?.glazing === "genis" ? "ısı kontrollü Low-E çift cam" : "Low-E çift cam (4+16+4)";
  if (o.kind === "entrance") return o.width > 1.6 ? "Çift kanat çelik / alüminyum kapı, ısı yalıtımlı" : "Çelik kapı, ısı yalıtımlı, 3 nokta kilit";
  if (o.kind === "door") return "Amerikan panel / lake kapı, ahşap kasa, 4 cm kanat";
  if (o.kind === "passage") return "Kasasız geçiş, köşe profili";
  if (o.kind === "balconyDoor") return `Isı yalıtımlı PVC / alüminyum, ${glass}, eşik su yalıtımlı`;
  return `Isı yalıtımlı PVC / alüminyum, ${glass}, mermer denizlik`;
}

export function openingSchedule(L: BuildingLayout, program?: Program): OpeningRow[] {
  const groups = new Map<string, { o: Opening; count: number; floors: Set<string> }>();
  for (const f of L.floors) for (const o of f.openings) {
    const k = `${o.kind}|${o.width.toFixed(2)}|${(o.head - o.sill).toFixed(2)}|${o.sill.toFixed(2)}`;
    const g = groups.get(k) ?? { o, count: 0, floors: new Set<string>() };
    g.count++;
    g.floors.add(f.name);
    groups.set(k, g);
  }
  const order: Opening["kind"][] = ["entrance", "door", "passage", "balconyDoor", "window"];
  const list = [...groups.values()].sort((a, b) => order.indexOf(a.o.kind) - order.indexOf(b.o.kind) || b.o.width - a.o.width);
  const counter: Record<string, number> = {};
  return list.map(({ o, count, floors }) => {
    const pre = KIND[o.kind].pre;
    counter[pre] = (counter[pre] ?? 0) + 1;
    return { code: `${pre}${counter[pre]}`, kind: KIND[o.kind].name, width: o.width, height: o.head - o.sill, sill: o.sill, count, floors: [...floors].join(", "), spec: spec(o, program) };
  });
}

/** Tablodan pafta: başlık, sütunlar, satırlar (sayfa genişliğine göre sütun payları). */
export function tableSVG(title: string, sub: string, cols: { label: string; w: number; align?: "start" | "end" | "middle" }[], rows: string[][], meta: { title: string; no: string }): string {
  const M = 20, TOP = 66, RH = 22, W = 1120;
  const tot = cols.reduce((s, c) => s + c.w, 0);
  const xs: number[] = [];
  let x = M;
  for (const c of cols) { xs.push(x); x += ((W - 2 * M) * c.w) / tot; }
  const p: string[] = [text(M, 30, title, 18, { anchor: "start", weight: 700 }), text(M, 48, sub, 11, { anchor: "start", fill: "#6b6b70" })];
  p.push(`<rect x="${M}" y="${TOP}" width="${W - 2 * M}" height="${RH}" fill="#2b2b2e"/>`);
  cols.forEach((c, i) => {
    const cw = ((W - 2 * M) * c.w) / tot;
    const tx = c.align === "end" ? xs[i] + cw - 6 : c.align === "middle" ? xs[i] + cw / 2 : xs[i] + 6;
    p.push(text(tx, TOP + 15, c.label, 10, { anchor: c.align ?? "start", fill: "#fff", weight: 600 }));
  });
  // uzun metin sözcük sınırından alt satıra geçer (en çok 3 satır); satır yüksekliği buna göre artar
  const wrap = (v: string, max: number) => {
    if (v.length <= max) return [v];
    const out: string[] = [];
    let cur = "";
    for (const w of v.split(" ")) {
      if ((cur ? cur + " " + w : w).length > max && cur) { out.push(cur); cur = w; } else cur = cur ? cur + " " + w : w;
    }
    if (cur) out.push(cur);
    if (out.length > 3) { out.length = 3; out[2] = out[2].slice(0, Math.max(1, max - 1)) + "…"; }
    return out.map((l) => (l.length > max ? l.slice(0, max - 1) + "…" : l));
  };
  let y = TOP + RH;
  rows.forEach((r, k) => {
    const cells = r.map((v, i) => {
      const cw = ((W - 2 * M) * cols[i].w) / tot;
      return wrap(v, Math.floor((cw - 10) / 5.4));
    });
    const lines = Math.max(1, ...cells.map((c) => c.length));
    const h = RH + (lines - 1) * 12;
    if (k % 2) p.push(`<rect x="${M}" y="${y}" width="${W - 2 * M}" height="${h}" fill="#f6f5f2"/>`);
    p.push(`<line x1="${M}" y1="${y + h}" x2="${W - M}" y2="${y + h}" stroke="#e2e0da" stroke-width="0.8"/>`);
    cells.forEach((ls, i) => {
      const c = cols[i];
      const cw = ((W - 2 * M) * c.w) / tot;
      const tx = c.align === "end" ? xs[i] + cw - 6 : c.align === "middle" ? xs[i] + cw / 2 : xs[i] + 6;
      ls.forEach((t, j) => p.push(text(tx, y + 15 + j * 12, t, 10, { anchor: c.align ?? "start", weight: i === 0 ? 700 : 400 })));
    });
    y += h;
  });
  const H = y + 20;
  return svgDoc(W, H, p.join(""), { ...meta, scale: "—" });
}

const n2 = (v: number) => v.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function roomScheduleSVG(L: BuildingLayout, program: Program): string {
  const rows = roomSchedule(L);
  const total = rows.reduce((s, r) => s + (r.height ? r.area : 0), 0);
  return tableSVG(`${program.projectName} — Mahal listesi`, `${rows.length} mahal · iç mekân net alan toplamı ${n2(total)} m² · kaplamalar avan öneridir, uygulama projesinde kesinleşir`,
    [
      { label: "No", w: 0.6 }, { label: "Kat", w: 1.1 }, { label: "Mahal", w: 1.7 }, { label: "Alan m²", w: 0.8, align: "end" }, { label: "Çevre m", w: 0.8, align: "end" }, { label: "Yük. m", w: 0.6, align: "end" },
      { label: "Döşeme", w: 2.2 }, { label: "Duvar", w: 2.2 }, { label: "Tavan", w: 1.8 }, { label: "Süpürgelik", w: 1.4 }, { label: "Işık", w: 0.6, align: "middle" },
    ],
    rows.map((r) => [r.code, r.floor, r.name, n2(r.area), n2(r.perimeter), r.height ? n2(r.height) : "—", r.floorFinish, r.wallFinish, r.ceiling, r.skirting, r.light]),
    { title: "Mahal listesi", no: "L-01" });
}

export function openingScheduleSVG(L: BuildingLayout, program: Program): string {
  const rows = openingSchedule(L, program);
  return tableSVG(`${program.projectName} — Kapı ve pencere listesi`, `${rows.reduce((s, r) => s + r.count, 0)} doğrama, ${rows.length} tip · kapılarda net geçiş genişliği (PAİY md. 39), pencerelerde kaba yapı boşluğu (cm); kapı kasası için duvar boşluğu ≈ 15 cm geniş bırakılır`,
    [
      { label: "Tip", w: 0.6 }, { label: "Cins", w: 1.4 }, { label: "En × Boy (cm)", w: 1.2, align: "middle" }, { label: "Denizlik cm", w: 0.9, align: "end" }, { label: "Adet", w: 0.6, align: "end" },
      { label: "Katlar", w: 2 }, { label: "Malzeme ve özellik", w: 4.2 },
    ],
    rows.map((r) => [r.code, r.kind, `${Math.round(r.width * 100)} × ${Math.round(r.height * 100)}`, r.sill > 0.01 ? String(Math.round(r.sill * 100)) : "—", String(r.count), r.floors, r.spec]),
    { title: "Kapı-pencere listesi", no: "L-02" });
}

const csvCell = (v: string | number) => { const s = String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** Excel (Türkçe) için noktalı virgüllü CSV, UTF-8 BOM ile */
export function toCSV(header: string[], rows: (string | number)[][]): string {
  return "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
}
export function roomScheduleCSV(L: BuildingLayout) {
  return toCSV(["No", "Kat", "Mahal", "Alan m2", "Cevre m", "Yukseklik m", "Doseme", "Duvar", "Tavan", "Supurgelik", "Isik orani"],
    roomSchedule(L).map((r) => [r.code, r.floor, r.name, n2(r.area), n2(r.perimeter), r.height ? n2(r.height) : "", r.floorFinish, r.wallFinish, r.ceiling, r.skirting, r.light]));
}
export function openingScheduleCSV(L: BuildingLayout, program: Program) {
  return toCSV(["Tip", "Cins", "En cm", "Boy cm", "Denizlik cm", "Adet", "Katlar", "Ozellik"],
    openingSchedule(L, program).map((r) => [r.code, r.kind, Math.round(r.width * 100), Math.round(r.height * 100), Math.round(r.sill * 100), r.count, r.floors, r.spec]));
}
export type { FloorLayout };
