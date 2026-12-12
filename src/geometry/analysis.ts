// Analiz paftası: ilişki (bubble) şeması, zon planı, ıslak hacim + gün ışığı, sirkülasyon rotaları ve yürüme mesafeleri.
// Hepsi yerleşimden (BuildingLayout) deterministik olarak çıkar; yapay zekâ çağrısı yoktur.
import type { BuildingLayout, FloorLayout, PlacedRoom, Rect } from "./layout";
import { ZONE_COLORS } from "./layout";
import type { Program } from "../shared/schema";
import { svgDoc, text } from "./svg";

export const ZONE_NAMES: Record<string, string> = { gunduz: "Gündüz / yaşam", gece: "Gece / özel", servis: "Servis / ıslak", sirkulasyon: "Sirkülasyon", dis: "Dış mekân" };
const WET = new Set(["banyo", "wc", "mutfak", "camasir"]);
const OUT = "__dis";

export interface GNode { id: string; name: string; type: string; zone: string; area: number; cx: number; cy: number }
export interface GLink { a: string; b: string; kind: "door" | "passage" | "open" | "entrance" | "balcony"; x: number; y: number }

const inRect = (r: Rect, x: number, y: number, pad = 0) => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;
export function roomAt(f: FloorLayout, x: number, y: number): PlacedRoom | null {
  return f.rooms.find((r) => !r.void && inRect(r.rect, x, y)) ?? null;
}

/** Katın mekân grafiği: düğümler odalar (+ dış), bağlar kapı / geçit / açık plan kenarı. */
export function floorGraph(f: FloorLayout): { nodes: GNode[]; links: GLink[] } {
  const nodes: GNode[] = f.rooms.filter((r) => !r.void).map((r) => ({ id: r.id, name: r.name, type: r.type, zone: r.zone, area: r.rect.w * r.rect.h, cx: r.rect.x + r.rect.w / 2, cy: r.rect.y + r.rect.h / 2 }));
  const links: GLink[] = [];
  const seen = new Set<string>();
  const add = (a: string, b: string, kind: GLink["kind"], x: number, y: number) => {
    if (a === b) return;
    const k = [a, b].sort().join("|") + kind + x.toFixed(1) + y.toFixed(1);
    if (seen.has(k)) return;
    seen.add(k);
    links.push({ a, b, kind, x, y });
  };
  const sides = (orient: "h" | "v", line: number, c: number): [[number, number], [number, number]] =>
    orient === "h" ? [[c, line - 0.3], [c, line + 0.3]] : [[line - 0.3, c], [line + 0.3, c]];
  for (const o of f.openings) {
    if (o.kind === "window") continue;
    const [p1, p2] = sides(o.orient, o.line, o.center);
    const r1 = roomAt(f, p1[0], p1[1]), r2 = roomAt(f, p2[0], p2[1]);
    const x = o.orient === "h" ? o.center : o.line, y = o.orient === "h" ? o.line : o.center;
    if (r1 && r2) add(r1.id, r2.id, o.kind === "passage" ? "passage" : "door", x, y);
    else if (r1 || r2) {
      const r = (r1 ?? r2)!;
      const other = r1 ? p2 : p1;
      const out = f.outdoor.find((d) => inRect(d.rect, other[0], other[1], 0.1));
      if (o.kind === "entrance") add(r.id, OUT, "entrance", x, y);
      else if (out) {
        const oid = `__out_${f.outdoor.indexOf(out)}`;
        if (!nodes.some((n) => n.id === oid)) nodes.push({ id: oid, name: out.name, type: "balkon", zone: "dis", area: out.area, cx: out.rect.x + out.rect.w / 2, cy: out.rect.y + out.rect.h / 2 });
        add(r.id, oid, "balcony", x, y);
      } else add(r.id, OUT, o.kind === "balconyDoor" ? "balcony" : "entrance", x, y);
    }
  }
  for (const e of f.openEdges ?? []) {
    const c = (e.a + e.b) / 2;
    const [p1, p2] = sides(e.orient, e.line, c);
    const r1 = roomAt(f, p1[0], p1[1]), r2 = roomAt(f, p2[0], p2[1]);
    if (r1 && r2) add(r1.id, r2.id, "open", e.orient === "h" ? c : e.line, e.orient === "h" ? e.line : c);
  }
  const ext = links.find((l) => (l.a === OUT || l.b === OUT) && l.kind === "entrance") ?? links.find((l) => l.a === OUT || l.b === OUT);
  // dış düğüm: girişin önünde (şemada giriş odasının yanında görünsün)
  if (ext) nodes.push({ id: OUT, name: "Dış / bahçe", type: "dis", zone: "dis", area: 6, cx: ext.x, cy: ext.y < 0.5 ? ext.y - 2 : ext.y + 2 });
  return { nodes, links };
}

// ---------------------------------------------------------------- ROTALAR

export interface RouteLeg { level: number; pts: { x: number; y: number }[] }
export interface Route { id: string; name: string; color: string; from: string; to: string; length: number; legs: RouteLeg[]; note: string }

/** Kat içinde iki nokta arası en kısa yürüme yolu: kapılardan geçen çoklu çizgi (kapı düğümlü Dijkstra). */
function pathOnFloor(f: FloorLayout, from: { x: number; y: number; room: string }, to: { x: number; y: number; room: string }): { pts: { x: number; y: number }[]; length: number } | null {
  const g = floorGraph(f);
  if (from.room === to.room) return { pts: [from, to], length: Math.hypot(to.x - from.x, to.y - from.y) };
  // düğümler: 0 = başlangıç, 1 = hedef, 2.. kapılar
  const pts = [{ x: from.x, y: from.y }, { x: to.x, y: to.y }, ...g.links.map((l) => ({ x: l.x, y: l.y }))];
  const roomsOf = (i: number) => (i === 0 ? [from.room] : i === 1 ? [to.room] : [g.links[i - 2].a, g.links[i - 2].b]);
  const n = pts.length;
  const dist = new Array(n).fill(Infinity), prev = new Array(n).fill(-1), done = new Array(n).fill(false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0 || u === 1) break;
    done[u] = true;
    const ru = roomsOf(u);
    for (let v = 0; v < n; v++) {
      if (done[v] || v === u) continue;
      if (!roomsOf(v).some((r) => ru.includes(r) && r !== OUT)) continue;
      // L biçimli yürüme (odada köşegen değil, dik): Manhattan ile öklid ortalaması
      const dx = Math.abs(pts[v].x - pts[u].x), dy = Math.abs(pts[v].y - pts[u].y);
      const d = (dx + dy + Math.hypot(dx, dy)) / 2;
      if (dist[u] + d < dist[v]) { dist[v] = dist[u] + d; prev[v] = u; }
    }
  }
  if (dist[1] === Infinity) return null;
  const out: { x: number; y: number }[] = [];
  for (let i = 1; i >= 0; i = prev[i]) { out.unshift(pts[i]); if (i === 0) break; }
  return { pts: out, length: dist[1] };
}

const findRoom = (L: BuildingLayout, pred: (r: PlacedRoom) => boolean, preferLevel?: number) => {
  const all = L.floors.flatMap((f) => f.rooms.filter((r) => !r.void && pred(r)).map((r) => ({ f, r })));
  return all.find((x) => x.f.level === preferLevel) ?? all[0] ?? null;
};
const center = (r: PlacedRoom) => ({ x: r.rect.x + r.rect.w / 2, y: r.rect.y + r.rect.h / 2, room: r.id });

/** Merdivenin bu kattaki giriş noktası (hol tarafı) */
function stairPoint(L: BuildingLayout, f: FloorLayout): { x: number; y: number; room: string } | null {
  const st = f.rooms.find((r) => r.type === "merdiven");
  const s = st?.rect ?? L.stair;
  if (!s) return null;
  // merdivenin hemen dışındaki oda (hol) — merdiven çevresinde serbest oda ara
  for (const [x, y] of [[s.x + s.w / 2, s.y - 0.4], [s.x + s.w / 2, s.y + s.h + 0.4], [s.x - 0.4, s.y + s.h / 2], [s.x + s.w + 0.4, s.y + s.h / 2]]) {
    const r = roomAt(f, x, y);
    if (r && r.type !== "merdiven") return { x, y, room: r.id };
  }
  return null;
}

/** Bir odadan diğerine yürüme (katlar farklıysa merdivenden). */
function walk(L: BuildingLayout, a: { f: FloorLayout; p: { x: number; y: number; room: string } }, b: { f: FloorLayout; p: { x: number; y: number; room: string } }): { legs: RouteLeg[]; length: number } | null {
  if (a.f.level === b.f.level) {
    const r = pathOnFloor(a.f, a.p, b.p);
    return r ? { legs: [{ level: a.f.level, pts: r.pts }], length: r.length } : null;
  }
  const s1 = stairPoint(L, a.f), s2 = stairPoint(L, b.f);
  if (!s1 || !s2) return null;
  const r1 = pathOnFloor(a.f, a.p, s1), r2 = pathOnFloor(b.f, s2, b.p);
  if (!r1 || !r2) return null;
  // merdiven: kat başına yaklaşık 2 × kat yüksekliği yürüme
  const flights = Math.abs(a.f.level - b.f.level);
  return { legs: [{ level: a.f.level, pts: r1.pts }, { level: b.f.level, pts: r2.pts }], length: r1.length + r2.length + flights * L.H * 2 };
}

/** Günlük senaryolar: alışveriş dönüşü (giriş → mutfak), misafir (giriş → salon), sabah (ebeveyn → banyo → mutfak). */
export function dailyRoutes(L: BuildingLayout): Route[] {
  const out: Route[] = [];
  const ground = L.floors.find((f) => f.openings.some((o) => o.kind === "entrance")) ?? L.floors.find((f) => f.z >= 0) ?? L.floors[0];
  const ent = ground.openings.find((o) => o.kind === "entrance" && o.width < 2.2) ?? ground.openings.find((o) => o.kind === "entrance");
  let entP: { x: number; y: number; room: string } | null = null;
  if (ent) {
    for (const s of [0.5, -0.5]) {
      const x = ent.orient === "h" ? ent.center : ent.line + s, y = ent.orient === "h" ? ent.line + s : ent.center;
      const r = roomAt(ground, x, y);
      if (r) { entP = { x, y, room: r.id }; break; }
    }
  }
  const kitchen = findRoom(L, (r) => r.type === "mutfak", ground.level);
  const salon = findRoom(L, (r) => r.type === "salon", ground.level);
  const master = findRoom(L, (r) => r.type === "ebeveyn") ?? findRoom(L, (r) => r.type === "yatak");
  const add = (id: string, name: string, color: string, from: string, to: string, w: { legs: RouteLeg[]; length: number } | null, limit: number) => {
    if (!w) return;
    const m = Math.round(w.length * 10) / 10;
    out.push({ id, name, color, from, to, length: m, legs: w.legs, note: m <= limit ? "kısa ve doğrudan" : m <= limit * 1.6 ? "kabul edilebilir" : "uzun, yeniden düşünülebilir" });
  };
  if (entP && kitchen) add("alisveris", "Alışveriş dönüşü", "#d9480f", "Giriş", kitchen.r.name, walk(L, { f: ground, p: entP }, { f: kitchen.f, p: center(kitchen.r) }), 9);
  if (entP && salon) add("misafir", "Misafir", "#1c7ed6", "Giriş", salon.r.name, walk(L, { f: ground, p: entP }, { f: salon.f, p: center(salon.r) }), 8);
  if (master && kitchen) {
    // en yakın banyo: önce aynı katta, ebeveyn banyosu / genel banyo
    const baths = L.floors.flatMap((f) => f.rooms.filter((r) => !r.void && (r.type === "banyo" || r.type === "wc")).map((r) => ({ f, r })));
    let best: { f: FloorLayout; r: PlacedRoom; w: { legs: RouteLeg[]; length: number } } | null = null;
    for (const b of baths) {
      const w = walk(L, { f: master.f, p: center(master.r) }, { f: b.f, p: center(b.r) });
      if (w && (!best || w.length < best.w.length)) best = { ...b, w };
    }
    if (best) {
      const w2 = walk(L, { f: best.f, p: center(best.r) }, { f: kitchen.f, p: center(kitchen.r) });
      if (w2) add("sabah", "Sabah", "#2b8a3e", master.r.name, kitchen.r.name, { legs: [...best.w.legs, ...w2.legs], length: best.w.length + w2.length }, 16);
    }
  }
  return out;
}

// ---------------------------------------------------------------- GÜN IŞIĞI

/** Odanın pencere alanı / döşeme alanı oranı (yönetmelik önerisi ≥ 1/8, yaşam mekânında 1/6 iyi). */
export function daylight(L: BuildingLayout, f: FloorLayout, r: PlacedRoom): number {
  let glass = 0;
  for (const o of f.openings) {
    if (!(o.kind === "window" || o.kind === "balconyDoor") || !o.exterior) continue;
    const x = o.orient === "h" ? o.center : o.line, y = o.orient === "h" ? o.line : o.center;
    if (!inRect(r.rect, x, y, 0.35)) continue;
    glass += o.width * Math.max(0, o.head - o.sill);
  }
  void L;
  return glass / Math.max(0.1, r.rect.w * r.rect.h);
}

// ---------------------------------------------------------------- PAFTA

interface Box { x: number; y: number; w: number; h: number }
/** Panel içine sığdırılmış sade plan dönüşümü */
function fit(L: BuildingLayout, box: Box) {
  const k = Math.min(box.w / L.W, box.h / L.D);
  const ox = box.x + (box.w - L.W * k) / 2, oy = box.y + (box.h - L.D * k) / 2;
  return { k, X: (x: number) => ox + x * k, Y: (y: number) => oy + (L.D - y) * k };
}
function plainPlan(L: BuildingLayout, f: FloorLayout, t: ReturnType<typeof fit>, fill: (r: PlacedRoom) => string, labels = true, label2?: (r: PlacedRoom) => string): string {
  const p: string[] = [];
  for (const r of f.rooms) {
    if (r.void) continue;
    p.push(`<rect x="${t.X(r.rect.x).toFixed(1)}" y="${t.Y(r.rect.y + r.rect.h).toFixed(1)}" width="${(r.rect.w * t.k).toFixed(1)}" height="${(r.rect.h * t.k).toFixed(1)}" fill="${fill(r)}"/>`);
  }
  for (const w of f.walls) {
    const th = Math.max(1.2, w.thickness * t.k);
    p.push(w.orient === "h"
      ? `<rect x="${t.X(w.a).toFixed(1)}" y="${(t.Y(w.line) - th / 2).toFixed(1)}" width="${((w.b - w.a) * t.k).toFixed(1)}" height="${th.toFixed(1)}" fill="#2b2b2e"/>`
      : `<rect x="${(t.X(w.line) - th / 2).toFixed(1)}" y="${t.Y(w.b).toFixed(1)}" width="${th.toFixed(1)}" height="${((w.b - w.a) * t.k).toFixed(1)}" fill="#2b2b2e"/>`);
  }
  if (labels) for (const r of f.rooms) {
    if (r.void || r.type === "merdiven" || r.rect.w * t.k < 34 || r.rect.h * t.k < 20) continue;
    const cx = t.X(r.rect.x + r.rect.w / 2), cy = t.Y(r.rect.y + r.rect.h / 2);
    const fs = Math.max(7, Math.min(10, (r.rect.w * t.k) / (r.name.length * 0.6)));
    p.push(text(cx, cy + (label2 ? -2 : 3), r.name, fs, { weight: 600, halo: fill(r) }));
    if (label2) p.push(text(cx, cy + fs + 1, label2(r), fs - 1, { fill: "#55575c", halo: fill(r) }));
  }
  return p.join("");
}

function panelFrame(b: Box, title: string, sub: string) {
  return `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="#fbfaf7" stroke="#d9d6cf"/>` +
    text(b.x + 16, b.y + 24, title, 14, { anchor: "start", weight: 700 }) + text(b.x + 16, b.y + 40, sub, 10, { anchor: "start", fill: "#6b6b70" });
}

/** İlişki şeması: oda alanıyla orantılı daireler, plan konumundan başlayıp çakışmayacak şekilde itilir. */
export function bubbleLayout(f: FloorLayout, box: Box) {
  const g = floorGraph(f);
  const nodes = g.nodes.filter((n) => n.type !== "merdiven" || true);
  const xs = nodes, W = Math.max(...xs.map((n) => n.cx)) - Math.min(...xs.map((n) => n.cx)) || 1, D = Math.max(...xs.map((n) => n.cy)) - Math.min(...xs.map((n) => n.cy)) || 1;
  const minX = Math.min(...xs.map((n) => n.cx)), minY = Math.min(...xs.map((n) => n.cy));
  const totalA = nodes.reduce((s, n) => s + n.area, 0) || 1;
  const kR = Math.sqrt((box.w * box.h * 0.32) / (Math.PI * totalA));
  const P = nodes.map((n) => {
    const r = Math.max(13, Math.sqrt(n.area) * kR);
    const hx = box.x + 40 + ((n.cx - minX) / W) * (box.w - 80);
    // dış düğüm: ön cephenin altında
    const hy = box.y + 30 + (1 - (n.cy - minY) / D) * (box.h - 70);
    return { n, r, x: hx, y: hy, hx, hy };
  });
  for (let it = 0; it < 160; it++) {
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const a = P[i], b = P[j];
      let dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 0.01, min = a.r + b.r + 6;
      if (d < min) { dx /= d; dy /= d; const m = (min - d) / 2; a.x -= dx * m; a.y -= dy * m; b.x += dx * m; b.y += dy * m; }
    }
    for (const p of P) {
      // yuvaya dönüş ve panel sınırı
      p.x += (p.hx - p.x) * 0.02; p.y += (p.hy - p.y) * 0.02;
      p.x = Math.max(box.x + p.r + 4, Math.min(box.x + box.w - p.r - 4, p.x));
      p.y = Math.max(box.y + p.r + 4, Math.min(box.y + box.h - p.r - 4, p.y));
    }
  }
  return { P, links: g.links };
}

/** Analiz paftası (bir kat): ilişki şeması, zon planı, ıslak hacim + gün ışığı, sirkülasyon rotaları. */
export function analysisSVG(L: BuildingLayout, f: FloorLayout, program: Program): string {
  const PW = 560, PH = 430, G = 18, M = 20, TOP = 60;
  const W = M * 2 + PW * 2 + G, H = TOP + PH * 2 + G + M;
  const parts: string[] = [];
  parts.push(text(M, 30, `${program.projectName} — ${f.name} analiz paftası`, 18, { anchor: "start", weight: 700 }));
  parts.push(text(M, 48, "İlişki şeması · zonlama · ıslak hacim ve gün ışığı · günlük rotalar ve yürüme mesafeleri", 11, { anchor: "start", fill: "#6b6b70" }));
  const boxes: Box[] = [
    { x: M, y: TOP, w: PW, h: PH }, { x: M + PW + G, y: TOP, w: PW, h: PH },
    { x: M, y: TOP + PH + G, w: PW, h: PH }, { x: M + PW + G, y: TOP + PH + G, w: PW, h: PH },
  ];
  const inner = (b: Box, bottom = 40): Box => ({ x: b.x + 14, y: b.y + 50, w: b.w - 28, h: b.h - 50 - bottom });

  // 1) İlişki şeması
  {
    const b = boxes[0];
    parts.push(panelFrame(b, "1 · İlişki şeması", "Daire boyutu alanla orantılı · düz çizgi kapı, kesikli açık geçiş"));
    const { P, links } = bubbleLayout(f, inner(b, 34));
    const pos = new Map(P.map((p) => [p.n.id, p]));
    for (const l of links) {
      const a = pos.get(l.a), c = pos.get(l.b);
      if (!a || !c) continue;
      const dash = l.kind === "open" || l.kind === "passage" ? ' stroke-dasharray="5 4"' : "";
      parts.push(`<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${c.x.toFixed(1)}" y2="${c.y.toFixed(1)}" stroke="#55575c" stroke-width="${l.kind === "entrance" ? 2.2 : 1.3}"${dash}/>`);
    }
    for (const p of P) {
      const col = p.n.id === OUT ? "#e8f3e8" : p.n.type === "merdiven" ? "#ececec" : ZONE_COLORS[p.n.zone] ?? "#eee";
      parts.push(`<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.r.toFixed(1)}" fill="${col}" stroke="#55575c" stroke-width="1"/>`);
      const fs = Math.max(7, Math.min(11, (p.r * 1.8) / (Math.max(4, p.n.name.length) * 0.58)));
      parts.push(text(p.x, p.y + (p.r > 20 ? -1 : 3), p.n.name, fs, { weight: 600 }));
      if (p.r > 20 && p.n.id !== OUT) parts.push(text(p.x, p.y + fs + 1, `${p.n.area.toFixed(0)} m²`, fs - 1, { fill: "#55575c" }));
    }
    let lx = b.x + 16;
    for (const z of ["gunduz", "gece", "servis", "sirkulasyon"]) {
      parts.push(`<rect x="${lx}" y="${b.y + b.h - 24}" width="12" height="12" rx="6" fill="${ZONE_COLORS[z]}" stroke="#888"/>` + text(lx + 17, b.y + b.h - 14, ZONE_NAMES[z], 10, { anchor: "start" }));
      lx += 125;
    }
  }

  // 2) Zon planı
  {
    const b = boxes[1];
    const zA: Record<string, number> = {};
    for (const r of f.rooms) if (!r.void && r.type !== "merdiven") zA[r.zone] = (zA[r.zone] ?? 0) + r.rect.w * r.rect.h;
    const tot = Object.values(zA).reduce((s, v) => s + v, 0) || 1;
    parts.push(panelFrame(b, "2 · Zonlama", "Gündüz, gece, servis ve sirkülasyon alanlarının dağılımı"));
    const t = fit(L, inner(b, 44));
    parts.push(plainPlan(L, f, t, (r) => (r.type === "merdiven" ? "#e4e4e4" : ZONE_COLORS[r.zone] ?? "#eee")));
    let lx = b.x + 16;
    for (const z of ["gunduz", "gece", "servis", "sirkulasyon"]) {
      if (!zA[z]) continue;
      const label = `${ZONE_NAMES[z]} %${Math.round((zA[z] / tot) * 100)}`;
      parts.push(`<rect x="${lx}" y="${b.y + b.h - 28}" width="12" height="12" fill="${ZONE_COLORS[z]}" stroke="#888"/>` + text(lx + 17, b.y + b.h - 18, label, 10, { anchor: "start" }));
      lx += label.length * 5.6 + 34;
    }
  }

  // 3) Islak hacim + gün ışığı
  {
    const b = boxes[2];
    parts.push(panelFrame(b, "3 · Islak hacimler ve gün ışığı", "Mavi: ıslak hacim · yeşil/sarı/kırmızı: pencere alanı ÷ döşeme alanı"));
    const t = fit(L, inner(b, 50));
    const NOLIGHT = new Set(["merdiven", "depo", "kiler", "garaj", "teknik", "giyinme"]);
    const col = (r: PlacedRoom) => {
      if (NOLIGHT.has(r.type) || r.zone === "sirkulasyon") return "#f1f1f1";
      if (WET.has(r.type)) return "#b9dcf5";
      const d = daylight(L, f, r);
      return d >= 1 / 6 ? "#cdebc5" : d >= 1 / 8 ? "#f6e9b0" : "#f5c6bf";
    };
    parts.push(plainPlan(L, f, t, col, true, (r) => (WET.has(r.type) ? "ıslak" : r.zone === "sirkulasyon" || NOLIGHT.has(r.type) ? "" : `ışık 1/${Math.max(1, Math.round(1 / Math.max(0.01, daylight(L, f, r))))}`)));
    const wet = f.rooms.filter((r) => WET.has(r.type));
    // ıslak hacimlerin birbirine uzaklığı (şaft paylaşımı)
    const spread = wet.length > 1 ? Math.max(...wet.map((a) => Math.min(...wet.filter((c) => c !== a).map((c) => Math.hypot(a.rect.x + a.rect.w / 2 - c.rect.x - c.rect.w / 2, a.rect.y + a.rect.h / 2 - c.rect.y - c.rect.h / 2))))) : 0;
    const leg: [string, string][] = [["#b9dcf5", "Islak hacim"], ["#cdebc5", "≥ 1/6 iyi"], ["#f6e9b0", "1/8–1/6 yeterli"], ["#f5c6bf", "< 1/8 yetersiz"]];
    let lx = b.x + 16;
    for (const [c, l] of leg) { parts.push(`<rect x="${lx}" y="${b.y + b.h - 28}" width="12" height="12" fill="${c}" stroke="#888"/>` + text(lx + 17, b.y + b.h - 18, l, 10, { anchor: "start" })); lx += l.length * 5.6 + 34; }
    if (wet.length > 1) parts.push(text(b.x + 16, b.y + b.h - 4, `Islak hacimler arası en çok ${spread.toFixed(1)} m${spread > 6 ? " · ayrı şaft gerekebilir" : " · ortak şaft uygun"}`, 9.5, { anchor: "start", fill: spread > 6 ? "#b45309" : "#2b8a3e" }));
  }

  // 4) Rotalar
  {
    const b = boxes[3];
    const routes = dailyRoutes(L);
    parts.push(panelFrame(b, "4 · Günlük rotalar", "Kapılardan geçen en kısa yürüme yolu · merdiven kat başına ≈ 2 × kat yüksekliği"));
    const t = fit(L, inner(b, 30 + Math.max(1, routes.length) * 20));
    parts.push(plainPlan(L, f, t, (r) => (r.type === "merdiven" ? "#e4e4e4" : "#f4f2ee")));
    routes.forEach((rt, i) => {
      for (const leg of rt.legs.filter((l) => l.level === f.level)) {
        const off = (i - 1) * 2.5;
        const d = leg.pts.map((p, k) => `${k ? "L" : "M"}${(t.X(p.x) + off).toFixed(1)} ${(t.Y(p.y) + off).toFixed(1)}`).join(" ");
        parts.push(`<path d="${d}" fill="none" stroke="${rt.color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" opacity="0.9"/>`);
        const s = leg.pts[0], e = leg.pts[leg.pts.length - 1];
        parts.push(`<circle cx="${(t.X(s.x) + off).toFixed(1)}" cy="${(t.Y(s.y) + off).toFixed(1)}" r="4" fill="#fff" stroke="${rt.color}" stroke-width="2"/>`);
        parts.push(`<circle cx="${(t.X(e.x) + off).toFixed(1)}" cy="${(t.Y(e.y) + off).toFixed(1)}" r="4.5" fill="${rt.color}"/>`);
      }
      const y = b.y + b.h - 16 - (routes.length - 1 - i) * 20;
      const otherFloor = rt.legs.some((l) => l.level !== f.level);
      parts.push(`<rect x="${b.x + 16}" y="${y - 10}" width="14" height="4" fill="${rt.color}"/>`);
      parts.push(text(b.x + 36, y - 3, `${rt.name}: ${rt.from} → ${rt.to}`, 10.5, { anchor: "start", weight: 600 }));
      parts.push(text(b.x + b.w - 16, y - 3, `${rt.length.toFixed(1)} m · ${rt.note}${otherFloor ? " · kat değiştirir" : ""}`, 10.5, { anchor: "end", fill: "#55575c" }));
    });
    if (!routes.length) parts.push(text(b.x + b.w / 2, b.y + b.h - 16, "Bu projede giriş, mutfak ya da salon bulunamadı", 10, { fill: "#6b6b70" }));
  }
  return svgDoc(W, H, parts.join(""), { title: `${f.name} analiz`, no: `AN-${100 + f.level}`, scale: "—" });
}
