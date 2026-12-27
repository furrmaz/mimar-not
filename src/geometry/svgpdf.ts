// Pafta SVG'lerinden vektörel PDF / PDF/A-2b üretir (pdf-lib). Planhane'nin kendi ürettiği SVG sözlüğünü kapsar:
// rect, line, polyline, polygon, circle, ellipse, path (M L H V C S Q T A Z), text, g, defs/pattern (tarama), transform,
// opacity, kesikli çizgi. Yazılar gömülü Inter fontuyla yazılır (Türkçe karakterler); her pafta bir sayfa (A3, A2…).
// PDF/A-2b: XMP üst verisi (pdfaid 2B), sRGB çıktı amacı (OutputIntent), gömülü fontlar, belge kimliği (/ID).
import { PDFDocument, PDFName, PDFHexString, PDFString, PDFArray, type PDFFont, type PDFPage, type PDFOperator,
  moveTo, lineTo, appendBezierCurve, closePath, stroke, fill, fillAndStroke, endPath, clip, clipEvenOdd, pushGraphicsState, popGraphicsState,
  setLineWidth, setDashPattern, setLineCap, setLineJoin, setStrokingRgbColor, setFillingRgbColor, setGraphicsState,
  beginText, endText, setFontAndSize, setTextMatrix, showText, setTextRenderingMode, TextRenderingMode, LineCapStyle, LineJoinStyle } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

export interface PdfAssets { regular: Uint8Array; bold: Uint8Array; icc: Uint8Array }
export interface PdfSheet { svg: string; title: string; no?: string }
export interface PdfMeta { title: string; author?: string; subject?: string; keywords?: string[] }

// ---------------------------------------------------------------- küçük XML ayrıştırıcı
interface Node { tag: string; a: Record<string, string>; c: Node[]; text: string }
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unesc = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e] ?? m));
export function parseSVG(src: string): Node {
  const root: Node = { tag: "#root", a: {}, c: [], text: "" };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) { top.text += m[1]; continue; }
    if (m[6] != null) { top.text += unesc(m[6]); continue; }
    if (!m[3]) continue;
    if (m[2] === "/") { if (stack.length > 1) stack.pop(); continue; }
    const a: Record<string, string> = {};
    for (const am of m[4].matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) a[am[1]] = unesc(am[3] ?? am[4] ?? "");
    const n: Node = { tag: m[3], a, c: [], text: "" };
    top.c.push(n);
    if (!m[5]) stack.push(n);
  }
  return root.c.find((n) => n.tag === "svg") ?? root;
}

// ---------------------------------------------------------------- geometri
type M = [number, number, number, number, number, number]; // a b c d e f
const I: M = [1, 0, 0, 1, 0, 0];
const mul = (p: M, q: M): M => [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
const ap = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const inv = (m: M): M => { const d = m[0] * m[3] - m[1] * m[2] || 1e-12; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };
const scaleOf = (m: M) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
const nums = (s: string) => (s.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

function parseTransform(t: string | undefined): M {
  if (!t) return I;
  let m = I;
  for (const f of t.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const v = nums(f[2]);
    let q: M = I;
    if (f[1] === "matrix" && v.length >= 6) q = [v[0], v[1], v[2], v[3], v[4], v[5]];
    else if (f[1] === "translate") q = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0];
    else if (f[1] === "scale") q = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0];
    else if (f[1] === "rotate") {
      const r = ((v[0] ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
      q = [c, s, -s, c, 0, 0];
      if (v.length >= 3) q = mul(mul([1, 0, 0, 1, v[1], v[2]], q), [1, 0, 0, 1, -v[1], -v[2]]);
    } else if (f[1] === "skewX") q = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    else if (f[1] === "skewY") q = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    m = mul(m, q);
  }
  return m;
}

/** Yol: alt yollar, her biri [x, y] ve kübik eğri parçaları */
type Seg = { k: "M" | "L"; p: [number, number] } | { k: "C"; p: [number, number, number, number, number, number] } | { k: "Z" };

function arcToCubic(x1: number, y1: number, rx: number, ry: number, phi: number, fa: number, fs: number, x2: number, y2: number): Seg[] {
  if (rx === 0 || ry === 0) return [{ k: "L", p: [x2, y2] }];
  const s = Math.sin(phi), c = Math.cos(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = c * dx + s * dy, y1p = -s * dx + c * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const co = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, num / (den || 1e-12)));
  const cxp = (co * rx * y1p) / ry, cyp = (-co * ry * x1p) / rx;
  const cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
  const n = Math.ceil(Math.abs(dt) / (Math.PI / 2));
  const out: Seg[] = [];
  const step = dt / n, k = (4 / 3) * Math.tan(step / 4);
  let a = t1;
  const pt = (t: number): [number, number] => [cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c];
  const dpt = (t: number): [number, number] => [-rx * Math.sin(t) * c - ry * Math.cos(t) * s, -rx * Math.sin(t) * s + ry * Math.cos(t) * c];
  for (let i = 0; i < n; i++) {
    const b = a + step;
    const [p0x, p0y] = pt(a), [p3x, p3y] = pt(b), [d0x, d0y] = dpt(a), [d3x, d3y] = dpt(b);
    out.push({ k: "C", p: [p0x + k * d0x, p0y + k * d0y, p3x - k * d3x, p3y - k * d3y, p3x, p3y] });
    a = b;
  }
  return out;
}

export function parsePath(d: string): Seg[] {
  const toks = d.match(/[a-df-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
  const out: Seg[] = [];
  let i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0, lcx = 0, lcy = 0, lqx = 0, lqy = 0, prev = "";
  const n = () => Number(toks[i++]);
  const isNum = () => i < toks.length && !/^[a-z]$/i.test(toks[i]);
  while (i < toks.length) {
    if (/^[a-z]$/i.test(toks[i])) cmd = toks[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === "Z") { out.push({ k: "Z" }); x = sx; y = sy; prev = "Z"; continue; }
    if (!isNum()) { prev = C; continue; }
    if (C === "M") { x = ox + n(); y = oy + n(); sx = x; sy = y; out.push({ k: "M", p: [x, y] }); cmd = rel ? "l" : "L"; prev = "M"; continue; }
    if (C === "L") { x = ox + n(); y = oy + n(); out.push({ k: "L", p: [x, y] }); }
    else if (C === "H") { x = ox + n(); out.push({ k: "L", p: [x, y] }); }
    else if (C === "V") { y = oy + n(); out.push({ k: "L", p: [x, y] }); }
    else if (C === "C") { const a = [ox + n(), oy + n(), ox + n(), oy + n(), ox + n(), oy + n()] as const; out.push({ k: "C", p: [...a] }); lcx = a[2]; lcy = a[3]; x = a[4]; y = a[5]; }
    else if (C === "S") { const r1 = prev === "C" || prev === "S" ? [2 * x - lcx, 2 * y - lcy] : [x, y]; const a = [ox + n(), oy + n(), ox + n(), oy + n()]; out.push({ k: "C", p: [r1[0], r1[1], a[0], a[1], a[2], a[3]] }); lcx = a[0]; lcy = a[1]; x = a[2]; y = a[3]; }
    else if (C === "Q" || C === "T") {
      let qx: number, qy: number;
      if (C === "Q") { qx = ox + n(); qy = oy + n(); } else if (prev === "Q" || prev === "T") { qx = 2 * x - lqx; qy = 2 * y - lqy; } else { qx = x; qy = y; }
      const ex = ox + n(), ey = oy + n();
      out.push({ k: "C", p: [x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey] });
      lqx = qx; lqy = qy; x = ex; y = ey;
    } else if (C === "A") {
      const rx = n(), ry = n(), rot = n(), fa = n(), fs = n(), ex = ox + n(), ey = oy + n();
      out.push(...arcToCubic(x, y, rx, ry, (rot * Math.PI) / 180, fa, fs, ex, ey));
      x = ex; y = ey;
    } else { i++; }
    prev = C;
  }
  return out;
}

const K = 0.5522847498;
function ellipsePath(cx: number, cy: number, rx: number, ry: number): Seg[] {
  return [
    { k: "M", p: [cx + rx, cy] },
    { k: "C", p: [cx + rx, cy + K * ry, cx + K * rx, cy + ry, cx, cy + ry] },
    { k: "C", p: [cx - K * rx, cy + ry, cx - rx, cy + K * ry, cx - rx, cy] },
    { k: "C", p: [cx - rx, cy - K * ry, cx - K * rx, cy - ry, cx, cy - ry] },
    { k: "C", p: [cx + K * rx, cy - ry, cx + rx, cy - K * ry, cx + rx, cy] },
    { k: "Z" },
  ];
}
function rectPath(x: number, y: number, w: number, h: number, rx: number, ry: number): Seg[] {
  if (rx <= 0 && ry <= 0) return [{ k: "M", p: [x, y] }, { k: "L", p: [x + w, y] }, { k: "L", p: [x + w, y + h] }, { k: "L", p: [x, y + h] }, { k: "Z" }];
  rx = Math.min(rx || ry, w / 2); ry = Math.min(ry || rx, h / 2);
  const kx = K * rx, ky = K * ry;
  return [
    { k: "M", p: [x + rx, y] }, { k: "L", p: [x + w - rx, y] }, { k: "C", p: [x + w - rx + kx, y, x + w, y + ry - ky, x + w, y + ry] },
    { k: "L", p: [x + w, y + h - ry] }, { k: "C", p: [x + w, y + h - ry + ky, x + w - rx + kx, y + h, x + w - rx, y + h] },
    { k: "L", p: [x + rx, y + h] }, { k: "C", p: [x + rx - kx, y + h, x, y + h - ry + ky, x, y + h - ry] },
    { k: "L", p: [x, y + ry] }, { k: "C", p: [x, y + ry - ky, x + rx - kx, y, x + rx, y] }, { k: "Z" },
  ];
}

// ---------------------------------------------------------------- renk ve stil
type RGB = [number, number, number];
const NAMED: Record<string, RGB> = { black: [0, 0, 0], white: [1, 1, 1], red: [1, 0, 0], green: [0, 0.5, 0], blue: [0, 0, 1], gray: [0.5, 0.5, 0.5], grey: [0.5, 0.5, 0.5], orange: [1, 0.65, 0], yellow: [1, 1, 0] };
function parseColor(v: string | undefined): { c: RGB; a: number } | null {
  if (!v) return null;
  v = v.trim().toLowerCase();
  if (v === "none" || v === "transparent") return null;
  if (v[0] === "#") {
    const h = v.length === 4 ? v.slice(1).split("").map((q) => q + q).join("") : v.slice(1, 7);
    const n = parseInt(h, 16);
    return Number.isFinite(n) ? { c: [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255], a: 1 } : null;
  }
  const m = v.match(/^rgba?\(([^)]*)\)/);
  if (m) { const q = m[1].split(",").map((s) => parseFloat(s)); return { c: [q[0] / 255, q[1] / 255, q[2] / 255], a: q[3] ?? 1 }; }
  if (NAMED[v]) return { c: NAMED[v], a: 1 };
  return { c: [0, 0, 0], a: 1 };
}

interface Style {
  fill: string; stroke: string; sw: number; dash: number[] | null; op: number; fop: number; sop: number;
  fs: number; fw: number; anchor: string; cap: string; join: string; paintOrder: string; rule: string;
}
const DEF_STYLE: Style = { fill: "#000", stroke: "none", sw: 1, dash: null, op: 1, fop: 1, sop: 1, fs: 16, fw: 400, anchor: "start", cap: "butt", join: "miter", paintOrder: "normal", rule: "nonzero" };
function styleOf(n: Node, parent: Style): Style {
  const a: Record<string, string> = { ...n.a };
  if (a.style) for (const d of a.style.split(";")) { const [k, v] = d.split(":").map((s) => s?.trim()); if (k && v) a[k] = v; }
  const s = { ...parent, op: 1 };
  if (a.fill != null) s.fill = a.fill;
  if (a.stroke != null) s.stroke = a.stroke;
  if (a["stroke-width"] != null) s.sw = parseFloat(a["stroke-width"]) || 0;
  if (a["stroke-dasharray"] != null) s.dash = a["stroke-dasharray"] === "none" ? null : nums(a["stroke-dasharray"]);
  if (a.opacity != null) s.op = parseFloat(a.opacity);
  if (a["fill-opacity"] != null) s.fop = parseFloat(a["fill-opacity"]);
  if (a["stroke-opacity"] != null) s.sop = parseFloat(a["stroke-opacity"]);
  if (a["font-size"] != null) s.fs = parseFloat(a["font-size"]) || s.fs;
  if (a["font-weight"] != null) s.fw = a["font-weight"] === "bold" ? 700 : parseFloat(a["font-weight"]) || 400;
  if (a["text-anchor"] != null) s.anchor = a["text-anchor"];
  if (a["stroke-linecap"] != null) s.cap = a["stroke-linecap"];
  if (a["stroke-linejoin"] != null) s.join = a["stroke-linejoin"];
  if (a["paint-order"] != null) s.paintOrder = a["paint-order"];
  if (a["fill-rule"] != null) s.rule = a["fill-rule"];
  return s;
}

// ---------------------------------------------------------------- çizim
interface Ctx { page: PDFPage; ops: PDFOperator[]; reg: PDFFont; bold: PDFFont; fontKeys: Map<PDFFont, string>; gs: Map<string, string>; patterns: Map<string, Node>; vw: number; vh: number; alpha: number }

function gsKey(ctx: Ctx, fa: number, sa: number) {
  fa = Math.round(fa * 100) / 100; sa = Math.round(sa * 100) / 100;
  const k = `${fa}/${sa}`;
  let name = ctx.gs.get(k);
  if (!name) {
    const ref = ctx.page.doc.context.register(ctx.page.doc.context.obj({ Type: "ExtGState", ca: fa, CA: sa }));
    name = ctx.page.node.newExtGState("GS", ref).asString().replace(/^\//, "");
    ctx.gs.set(k, name);
  }
  return name;
}

function emitPath(ctx: Ctx, segs: Seg[], m: M) {
  for (const s of segs) {
    if (s.k === "Z") ctx.ops.push(closePath());
    else if (s.k === "M") { const [x, y] = ap(m, s.p[0], s.p[1]); ctx.ops.push(moveTo(x, y)); }
    else if (s.k === "L") { const [x, y] = ap(m, s.p[0], s.p[1]); ctx.ops.push(lineTo(x, y)); }
    else { const q = s.p as number[]; const [a, b] = ap(m, q[0], q[1]), [c, d] = ap(m, q[2], q[3]), [e, f] = ap(m, q[4], q[5]); ctx.ops.push(appendBezierCurve(a, b, c, d, e, f)); }
  }
}

function paint(ctx: Ctx, segs: Seg[], m: M, st: Style, closedShape: boolean) {
  if (!segs.length) return;
  const alpha = ctx.alpha * st.op;
  const fc = closedShape ? parseColor(st.fill.startsWith("url(") ? undefined : st.fill) : null;
  const pat = closedShape && st.fill.startsWith("url(") ? ctx.patterns.get(st.fill.slice(4).replace(/[#)'"\s]/g, "")) : undefined;
  const sc = st.sw > 0 ? parseColor(st.stroke) : null;
  const doFill = () => {
    if (pat) { drawPattern(ctx, pat, segs, m, st); return; }
    if (!fc) return;
    const a = fc.a * st.fop * alpha;
    if (a <= 0.001) return;
    ctx.ops.push(pushGraphicsState());
    if (a < 0.999) ctx.ops.push(setGraphicsState(gsKey(ctx, a, 1)));
    ctx.ops.push(setFillingRgbColor(...fc.c));
    emitPath(ctx, segs, m);
    ctx.ops.push(fill());
    ctx.ops.push(popGraphicsState());
  };
  const doStroke = () => {
    if (!sc) return;
    const a = sc.a * st.sop * alpha;
    if (a <= 0.001) return;
    const k = scaleOf(m);
    ctx.ops.push(pushGraphicsState());
    if (a < 0.999) ctx.ops.push(setGraphicsState(gsKey(ctx, 1, a)));
    ctx.ops.push(setStrokingRgbColor(...sc.c), setLineWidth(st.sw * k));
    if (st.dash?.length) ctx.ops.push(setDashPattern(st.dash.map((v) => v * k), 0));
    ctx.ops.push(setLineCap(st.cap === "round" ? LineCapStyle.Round : st.cap === "square" ? LineCapStyle.Projecting : LineCapStyle.Butt));
    ctx.ops.push(setLineJoin(st.join === "round" ? LineJoinStyle.Round : st.join === "bevel" ? LineJoinStyle.Bevel : LineJoinStyle.Miter));
    emitPath(ctx, segs, m);
    ctx.ops.push(stroke());
    ctx.ops.push(popGraphicsState());
  };
  if (st.paintOrder.startsWith("stroke")) { doStroke(); doFill(); } else { doFill(); doStroke(); }
}

function drawPattern(ctx: Ctx, pat: Node, segs: Seg[], m: M, st: Style) {
  const pw = parseFloat(pat.a.width) || 10, ph = parseFloat(pat.a.height) || 10;
  const pm = mul(m, parseTransform(pat.a.patternTransform));
  // şeklin sayfadaki sınır kutusu → desen uzayına
  const pts: [number, number][] = [];
  for (const s of segs) if (s.k !== "Z") for (let i = 0; i < s.p.length; i += 2) pts.push(ap(m, s.p[i], s.p[i + 1]));
  if (!pts.length) return;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const box = [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)], [Math.min(...xs), Math.max(...ys)]];
  const iv = inv(pm);
  const q = box.map(([x, y]) => ap(iv, x, y));
  const i0 = Math.floor(Math.min(...q.map((v) => v[0])) / pw), i1 = Math.ceil(Math.max(...q.map((v) => v[0])) / pw);
  const j0 = Math.floor(Math.min(...q.map((v) => v[1])) / ph), j1 = Math.ceil(Math.max(...q.map((v) => v[1])) / ph);
  if ((i1 - i0) * (j1 - j0) > 6000) return; // aşırı küçük desen: atla
  ctx.ops.push(pushGraphicsState());
  emitPath(ctx, segs, m);
  ctx.ops.push(st.rule === "evenodd" ? clipEvenOdd() : clip(), endPath());
  const base = styleOf(pat, { ...DEF_STYLE });
  for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) {
    const tm = mul(pm, [1, 0, 0, 1, i * pw, j * ph]);
    for (const c of pat.c) drawNode(ctx, c, tm, base);
  }
  ctx.ops.push(popGraphicsState());
}

function fontKey(ctx: Ctx, f: PDFFont) {
  let k = ctx.fontKeys.get(f);
  if (!k) { k = ctx.page.node.newFontDictionary(f.name, f.ref).asString().replace(/^\//, ""); ctx.fontKeys.set(f, k); }
  return k;
}

function drawText(ctx: Ctx, n: Node, m: M, st: Style) {
  const raw = (n.text + n.c.filter((c) => c.tag === "tspan").map((c) => c.text).join("")).replace(/\s+/g, " ").trim();
  if (!raw) return;
  const font = st.fw >= 600 ? ctx.bold : ctx.reg;
  // fontta olmayan karakterler (ör. emoji) atılır
  const str = [...raw].filter((ch) => { try { font.encodeText(ch); return true; } catch { return false; } }).join("");
  if (!str) return;
  const x = parseFloat(n.a.x ?? "0") || 0, y = parseFloat(n.a.y ?? "0") || 0;
  const w = font.widthOfTextAtSize(str, st.fs);
  const dx = st.anchor === "middle" ? -w / 2 : st.anchor === "end" ? -w : 0;
  // metin matrisi: kullanıcı uzayında (x + dx, y) noktası, y ekseni yukarı (glifler için), boy font-size
  const tm = mul(m, [st.fs, 0, 0, -st.fs, x + dx, y]);
  const key = fontKey(ctx, font);
  const alpha = ctx.alpha * st.op;
  const enc = font.encodeText(str);
  const draw = (mode: TextRenderingMode, color: RGB, a: number, lw = 0) => {
    ctx.ops.push(pushGraphicsState());
    if (a < 0.999) ctx.ops.push(setGraphicsState(gsKey(ctx, a, a)));
    if (mode === TextRenderingMode.Outline) ctx.ops.push(setStrokingRgbColor(...color), setLineWidth(lw), setLineJoin(LineJoinStyle.Round));
    else ctx.ops.push(setFillingRgbColor(...color));
    ctx.ops.push(beginText(), setFontAndSize(key, 1), setTextRenderingMode(mode), setTextMatrix(tm[0], tm[1], tm[2], tm[3], tm[4], tm[5]), showText(enc), endText());
    ctx.ops.push(popGraphicsState());
  };
  const fc = parseColor(st.fill), sc = st.sw > 0 ? parseColor(st.stroke) : null;
  // hale (paint-order=stroke): önce kontur, sonra dolgu; kontur kalınlığı metin uzayında (1 birim = font-size)
  if (sc && st.stroke !== "none") draw(TextRenderingMode.Outline, sc.c, sc.a * alpha, st.sw / st.fs);
  if (fc) draw(TextRenderingMode.Fill, fc.c, fc.a * st.fop * alpha);
}

function drawNode(ctx: Ctx, n: Node, parentM: M, parentS: Style) {
  if (n.tag === "defs" || n.tag === "pattern" || n.tag === "title" || n.tag === "desc" || n.tag === "clipPath" || n.tag === "mask") return;
  const st = styleOf(n, parentS);
  if (n.a.display === "none" || n.a.visibility === "hidden") return;
  const m = mul(parentM, parseTransform(n.a.transform));
  const len = (v: string | undefined, ref: number) => (v == null ? 0 : v.endsWith("%") ? (parseFloat(v) / 100) * ref : parseFloat(v) || 0);
  switch (n.tag) {
    case "g": case "svg": case "a": {
      const prev = ctx.alpha;
      ctx.alpha *= st.op;
      const inner = { ...st, op: 1 };
      for (const c of n.c) drawNode(ctx, c, m, inner);
      ctx.alpha = prev;
      return;
    }
    case "rect": {
      const w = len(n.a.width, ctx.vw), h = len(n.a.height, ctx.vh);
      if (w <= 0 || h <= 0) return;
      paint(ctx, rectPath(len(n.a.x, ctx.vw), len(n.a.y, ctx.vh), w, h, parseFloat(n.a.rx ?? "0") || 0, parseFloat(n.a.ry ?? "0") || 0), m, st, true);
      return;
    }
    case "line":
      paint(ctx, [{ k: "M", p: [len(n.a.x1, ctx.vw), len(n.a.y1, ctx.vh)] }, { k: "L", p: [len(n.a.x2, ctx.vw), len(n.a.y2, ctx.vh)] }], m, st, false);
      return;
    case "polyline": case "polygon": {
      const v = nums(n.a.points ?? "");
      if (v.length < 4) return;
      const segs: Seg[] = [];
      for (let i = 0; i + 1 < v.length; i += 2) segs.push({ k: i ? "L" : "M", p: [v[i], v[i + 1]] });
      if (n.tag === "polygon") segs.push({ k: "Z" });
      paint(ctx, segs, m, st, true);
      return;
    }
    case "circle": { const r = parseFloat(n.a.r ?? "0"); if (r > 0) paint(ctx, ellipsePath(parseFloat(n.a.cx ?? "0"), parseFloat(n.a.cy ?? "0"), r, r), m, st, true); return; }
    case "ellipse": { const rx = parseFloat(n.a.rx ?? "0"), ry = parseFloat(n.a.ry ?? "0"); if (rx > 0 && ry > 0) paint(ctx, ellipsePath(parseFloat(n.a.cx ?? "0"), parseFloat(n.a.cy ?? "0"), rx, ry), m, st, true); return; }
    case "path": paint(ctx, parsePath(n.a.d ?? ""), m, st, true); return;
    case "text": drawText(ctx, n, m, st); return;
    default: for (const c of n.c) drawNode(ctx, c, m, st);
  }
}

function collectPatterns(n: Node, out: Map<string, Node>) {
  if (n.tag === "pattern" && n.a.id) out.set(n.a.id, n);
  for (const c of n.c) collectPatterns(c, out);
}

/** ISO 216 kâğıt boyları (pt), yatay: paftaya sığdıran en küçük boy (A3'ten başlar) */
const PAPER: { name: string; w: number; h: number }[] = [
  { name: "A3", w: 1190.55, h: 841.89 }, { name: "A2", w: 1683.78, h: 1190.55 }, { name: "A1", w: 2383.94, h: 1683.78 }, { name: "A0", w: 3370.39, h: 2383.94 },
];
/** px (SVG) → pt: paftalar 50 px = 1 m ve 1/100 ölçekle çizilir → 1 m = 10 mm = 28,35 pt → 1 px = 0,567 pt */
const PX_TO_PT = 28.3465 / 50;

function addSheetPage(doc: PDFDocument, sheet: PdfSheet, fonts: { reg: PDFFont; bold: PDFFont }) {
  const svg = parseSVG(sheet.svg);
  const vb = nums(svg.a.viewBox ?? "");
  const vw = vb[2] ?? (parseFloat(svg.a.width) || 1000), vh = vb[3] ?? (parseFloat(svg.a.height) || 700);
  // ölçekli boyutla kâğıt seç (1/100 korunur); en büyük kâğıda da sığmazsa küçültülür
  const margin = 28;
  const landscape = vw >= vh;
  let paper = PAPER[PAPER.length - 1], k = 0;
  for (const p of PAPER) {
    const pw = landscape ? p.w : p.h, ph = landscape ? p.h : p.w;
    if (vw * PX_TO_PT <= pw - 2 * margin && vh * PX_TO_PT <= ph - 2 * margin) { paper = p; k = PX_TO_PT; break; }
  }
  const PW = landscape ? paper.w : paper.h, PH = landscape ? paper.h : paper.w;
  if (!k) k = Math.min((PW - 2 * margin) / vw, (PH - 2 * margin) / vh);
  // ölçeksiz paftalar (tablolar) kâğıda büyütülür
  if (vw * k < (PW - 2 * margin) * 0.6 && vh * k < (PH - 2 * margin) * 0.6) k = Math.min((PW - 2 * margin) / vw, (PH - 2 * margin) / vh, k * 1.6);
  const page = doc.addPage([PW, PH]);
  const ox = (PW - vw * k) / 2, oy = (PH - vh * k) / 2;
  // SVG (y aşağı) → PDF (y yukarı)
  const m0: M = [k, 0, 0, -k, ox - (vb[0] ?? 0) * k, PH - oy + (vb[1] ?? 0) * k];
  const patterns = new Map<string, Node>();
  collectPatterns(svg, patterns);
  const ctx: Ctx = { page, ops: [], reg: fonts.reg, bold: fonts.bold, fontKeys: new Map(), gs: new Map(), patterns, vw, vh, alpha: 1 };
  for (const c of svg.c) drawNode(ctx, c, m0, styleOf(svg, DEF_STYLE));
  for (let i = 0; i < ctx.ops.length; i += 2000) page.pushOperators(...ctx.ops.slice(i, i + 2000));
  return { page, paper: paper.name };
}

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}Z`;
const xesc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function sha(bytes: Uint8Array) {
  try {
    const h = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
    return [...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    let x = 2166136261;
    for (const b of bytes) x = Math.imul(x ^ b, 16777619) >>> 0;
    return (x.toString(16).padStart(8, "0")).repeat(4);
  }
}

/** PDF/A-2b üst verisi, sRGB çıktı amacı ve belge kimliği */
async function makePdfA(doc: PDFDocument, meta: PdfMeta, icc: Uint8Array) {
  const now = new Date();
  const author = meta.author || "Planhane";
  doc.setTitle(meta.title, { showInWindowTitleBar: true });
  doc.setAuthor(author);
  if (meta.subject) doc.setSubject(meta.subject);
  if (meta.keywords?.length) doc.setKeywords(meta.keywords);
  doc.setProducer("Planhane");
  doc.setCreator("Planhane");
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  doc.setLanguage("tr-TR");
  const ctx = doc.context;
  const xmp = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
   <dc:format>application/pdf</dc:format>
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xesc(meta.title)}</rdf:li></rdf:Alt></dc:title>
   <dc:creator><rdf:Seq><rdf:li>${xesc(author)}</rdf:li></rdf:Seq></dc:creator>${meta.subject ? `
   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">${xesc(meta.subject)}</rdf:li></rdf:Alt></dc:description>` : ""}${meta.keywords?.length ? `
   <pdf:Keywords>${xesc(meta.keywords.join(" "))}</pdf:Keywords>` : ""}
   <xmp:CreateDate>${isoDate(now)}</xmp:CreateDate>
   <xmp:ModifyDate>${isoDate(now)}</xmp:ModifyDate>
   <xmp:MetadataDate>${isoDate(now)}</xmp:MetadataDate>
   <xmp:CreatorTool>Planhane</xmp:CreatorTool>
   <pdf:Producer>Planhane</pdf:Producer>
   <pdfaid:part>2</pdfaid:part>
   <pdfaid:conformance>B</pdfaid:conformance>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const xmpBytes = new TextEncoder().encode(xmp);
  const metaRef = ctx.register(ctx.stream(xmpBytes, { Type: "Metadata", Subtype: "XML", Length: xmpBytes.length }));
  doc.catalog.set(PDFName.of("Metadata"), metaRef);
  const iccRef = ctx.register(ctx.flateStream(icc, { N: 3 }));
  const oi = ctx.obj({ Type: "OutputIntent", S: "GTS_PDFA1", OutputConditionIdentifier: PDFString.of("sRGB IEC61966-2.1"), Info: PDFString.of("sRGB IEC61966-2.1"), DestOutputProfile: iccRef });
  doc.catalog.set(PDFName.of("OutputIntents"), ctx.obj([ctx.register(oi)]) as PDFArray);
  const id = await sha(new TextEncoder().encode(meta.title + isoDate(now) + Math.random()));
  ctx.trailerInfo.ID = ctx.obj([PDFHexString.of(id), PDFHexString.of(id)]);
}

/** Paftalardan tek PDF (her pafta bir sayfa). pdfa: PDF/A-2b üst verisi ve çıktı amacı eklenir. */
export async function sheetsToPdf(sheets: PdfSheet[], assets: PdfAssets, meta: PdfMeta, pdfa = true): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.registerFontkit(fontkit);
  const reg = await doc.embedFont(assets.regular, { subset: false });
  const bold = await doc.embedFont(assets.bold, { subset: false });
  for (const s of sheets) addSheetPage(doc, s, { reg, bold });
  if (pdfa) await makePdfA(doc, meta, assets.icc);
  return doc.save({ useObjectStreams: false });
}

/** Dijital Proje Yönetmeliği'ne uygun dosya adı: {proje kodu}_MM-{pafta no}_{pafta adı}.pdf */
export function sheetFileName(code: string | null | undefined, no: string, title: string) {
  const slug = title.toLocaleUpperCase("tr").replace(/Ç/g, "C").replace(/Ğ/g, "G").replace(/İ/g, "I").replace(/Ö/g, "O").replace(/Ş/g, "S").replace(/Ü/g, "U").replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${code ? `${code}_` : ""}${no.replace(/^MIM/, "MM")}_${slug}.pdf`;
}
