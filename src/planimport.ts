// Mevcut planı içeri alma: PDF sayfalarını ve DXF çizimlerini görsele çevirir; Planhane görselden odaları, ölçüleri ve kat düzenini okur.
// Her şey tarayıcıda olur (dosya sunucuya gitmez, yalnız üretilen görsel Claude'a gider).

const MAX_SIDE = 1800;

/** PDF'in ilk sayfalarını JPEG data URL olarak döndürür (en fazla maxPages). */
export async function pdfToImages(file: File, maxPages = 3): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const page = await doc.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(4, MAX_SIDE / Math.max(v1.width, v1.height));
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, canvasContext: g, viewport: vp }).promise;
    out.push(c.toDataURL("image/jpeg", 0.85));
  }
  await doc.destroy();
  return out;
}

// ---------------------------------------------------------------- DXF

type Pt = [number, number];
type Ent =
  | { t: "line"; a: Pt; b: Pt }
  | { t: "poly"; pts: Pt[]; closed: boolean }
  | { t: "arc"; c: Pt; r: number; a0: number; a1: number }
  | { t: "text"; p: Pt; h: number; s: string; rot: number }
  | { t: "insert"; name: string; p: Pt; sx: number; sy: number; rot: number };

/** Grup kodu / değer çiftleri */
function pairs(text: string): [number, string][] {
  const lines = text.split(/\r?\n/);
  const out: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([parseInt(lines[i].trim(), 10), lines[i + 1].trim()]);
  return out;
}

function readEntities(P: [number, string][], i: number, endTag: string): { ents: Ent[]; i: number } {
  const ents: Ent[] = [];
  let cur: Record<number, string[]> | null = null, type = "";
  let poly: { pts: Pt[]; closed: boolean } | null = null;
  const flush = () => {
    if (!cur) return;
    const g = (k: number, d = 0) => (cur![k]?.[0] != null ? parseFloat(cur![k][0]) : d);
    const all = (k: number) => (cur![k] ?? []).map(parseFloat);
    if (type === "LINE") ents.push({ t: "line", a: [g(10), g(20)], b: [g(11), g(21)] });
    else if (type === "LWPOLYLINE") { const xs = all(10), ys = all(20); ents.push({ t: "poly", pts: xs.map((x, k) => [x, ys[k] ?? 0]), closed: (g(70) & 1) === 1 }); }
    else if (type === "CIRCLE") ents.push({ t: "arc", c: [g(10), g(20)], r: g(40), a0: 0, a1: 360 });
    else if (type === "ARC") ents.push({ t: "arc", c: [g(10), g(20)], r: g(40), a0: g(50), a1: g(51) });
    else if (type === "TEXT" || type === "MTEXT") {
      const s = (cur[1]?.[0] ?? "").replace(/\\P/g, " ").replace(/\\[A-Za-z][^;]*;/g, "").replace(/[{}]/g, "").trim();
      if (s) ents.push({ t: "text", p: [g(10), g(20)], h: g(40, 0.2), s, rot: g(50) });
    } else if (type === "INSERT") ents.push({ t: "insert", name: cur[2]?.[0] ?? "", p: [g(10), g(20)], sx: g(41, 1) || 1, sy: g(42, 1) || 1, rot: g(50) });
    else if (type === "POLYLINE") poly = { pts: [], closed: (g(70) & 1) === 1 };
    else if (type === "VERTEX" && poly) poly.pts.push([g(10), g(20)]);
    else if (type === "SEQEND" && poly) { ents.push({ t: "poly", ...poly }); poly = null; }
    cur = null;
  };
  for (; i < P.length; i++) {
    const [code, val] = P[i];
    if (code === 0) {
      flush();
      if (val === endTag || val === "ENDSEC") return { ents, i };
      type = val;
      cur = {};
      continue;
    }
    if (cur) (cur[code] ??= []).push(val);
  }
  flush();
  return { ents, i };
}

export interface DxfDrawing { ents: Ent[]; blocks: Map<string, { base: Pt; ents: Ent[] }>; unit: number }

/** DXF metnini çöz: ENTITIES ve BLOCKS, birim ($INSUNITS → metre çarpanı) */
export function parseDXF(text: string): DxfDrawing {
  const P = pairs(text);
  const blocks = new Map<string, { base: Pt; ents: Ent[] }>();
  let ents: Ent[] = [];
  let unit = 0;
  for (let i = 0; i < P.length; i++) {
    const [c, v] = P[i];
    if (c === 9 && v === "$INSUNITS") { const u = parseInt(P[i + 1]?.[1] ?? "0", 10); unit = ({ 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1 } as Record<number, number>)[u] ?? 0; }
    if (c === 0 && v === "BLOCK") {
      let name = "", bx = 0, by = 0, j = i + 1;
      for (; j < P.length && P[j][0] !== 0; j++) { if (P[j][0] === 2) name = P[j][1]; if (P[j][0] === 10) bx = parseFloat(P[j][1]); if (P[j][0] === 20) by = parseFloat(P[j][1]); }
      const r = readEntities(P, j, "ENDBLK");
      blocks.set(name, { base: [bx, by], ents: r.ents });
      i = r.i;
    }
    if (c === 2 && v === "ENTITIES") { const r = readEntities(P, i + 1, "ENDSEC"); ents = r.ents; i = r.i; }
  }
  return { ents, blocks, unit };
}

/** Blok eklemelerini açarak düz çizim listesi (en çok 3 seviye; ölçü blokları atlanır) */
function flatten(d: DxfDrawing): Exclude<Ent, { t: "insert" }>[] {
  const out: Exclude<Ent, { t: "insert" }>[] = [];
  const walk = (list: Ent[], tf: (p: Pt) => Pt, sc: number, rot: number, depth: number) => {
    for (const e of list) {
      if (e.t === "insert") {
        if (depth > 3 || e.name.startsWith("*D") || e.name.startsWith("*d")) continue;
        const b = d.blocks.get(e.name);
        if (!b) continue;
        const r = (e.rot * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
        const inner = (p: Pt): Pt => { const x = (p[0] - b.base[0]) * e.sx, y = (p[1] - b.base[1]) * e.sy; return tf([e.p[0] + x * cs - y * sn, e.p[1] + x * sn + y * cs]); };
        walk(b.ents, inner, sc * Math.abs(e.sx), rot + e.rot, depth + 1);
      } else if (e.t === "line") out.push({ t: "line", a: tf(e.a), b: tf(e.b) });
      else if (e.t === "poly") out.push({ t: "poly", pts: e.pts.map(tf), closed: e.closed });
      else if (e.t === "arc") {
        // yayı kısa çizgilere böl (dönüşümde elips olabileceği için)
        let a1 = e.a1;
        if (a1 <= e.a0) a1 += 360;
        const n = Math.max(6, Math.ceil((a1 - e.a0) / 12));
        const pts: Pt[] = [];
        for (let k = 0; k <= n; k++) { const a = ((e.a0 + ((a1 - e.a0) * k) / n) * Math.PI) / 180; pts.push(tf([e.c[0] + e.r * Math.cos(a), e.c[1] + e.r * Math.sin(a)])); }
        out.push({ t: "poly", pts, closed: false });
      } else if (e.t === "text") out.push({ ...e, p: tf(e.p), h: e.h * sc, rot: e.rot + rot });
    }
  };
  walk(d.ents, (p) => p, 1, 0, 0);
  return out;
}

/** DXF'i beyaz zeminde siyah çizgilerle JPEG'e çizer; altına ölçek ve toplam ölçü yazar. */
export function dxfToImage(text: string): { image: string; widthM: number; depthM: number; texts: number } {
  const d = parseDXF(text);
  const ents = flatten(d);
  if (!ents.length) throw new Error("DXF dosyasında çizim bulunamadı.");
  // uç değerleri atarak sınır: koordinatların %1–%99 aralığı
  const xs: number[] = [], ys: number[] = [];
  for (const e of ents) {
    const pts = e.t === "line" ? [e.a, e.b] : e.t === "poly" ? e.pts : e.t === "text" ? [e.p] : [];
    for (const p of pts) if (isFinite(p[0]) && isFinite(p[1])) { xs.push(p[0]); ys.push(p[1]); }
  }
  const q = (a: number[], f: number) => { const s = [...a].sort((m, n) => m - n); return s[Math.min(s.length - 1, Math.max(0, Math.floor(f * (s.length - 1))))]; };
  let x0 = q(xs, 0.01), x1 = q(xs, 0.99), y0 = q(ys, 0.01), y1 = q(ys, 0.99);
  const pad = Math.max(x1 - x0, y1 - y0) * 0.04 || 1;
  x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  const W = x1 - x0, H = y1 - y0;
  // birim yoksa tahmin: konut planı genişliği 5–60 m
  const unit = d.unit || (W > 3000 ? 0.001 : W > 300 ? 0.01 : 1);
  const k = Math.min(MAX_SIDE / W, MAX_SIDE / H);
  const cw = Math.round(W * k), ch = Math.round(H * k) + 56;
  const c = document.createElement("canvas");
  c.width = cw; c.height = ch;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, cw, ch);
  const X = (x: number) => (x - x0) * k, Y = (y: number) => (y1 - y) * k;
  g.strokeStyle = "#111"; g.lineWidth = 1.4; g.lineCap = "round";
  g.beginPath();
  for (const e of ents) {
    if (e.t === "line") { g.moveTo(X(e.a[0]), Y(e.a[1])); g.lineTo(X(e.b[0]), Y(e.b[1])); }
    else if (e.t === "poly" && e.pts.length > 1) {
      g.moveTo(X(e.pts[0][0]), Y(e.pts[0][1]));
      for (const p of e.pts.slice(1)) g.lineTo(X(p[0]), Y(p[1]));
      if (e.closed) g.closePath();
    }
  }
  g.stroke();
  let texts = 0;
  g.fillStyle = "#0b3d91";
  for (const e of ents) {
    if (e.t !== "text") continue;
    const px = Math.max(9, Math.min(40, e.h * k));
    g.save();
    g.translate(X(e.p[0]), Y(e.p[1]));
    g.rotate((-e.rot * Math.PI) / 180);
    g.font = `${px}px Arial, sans-serif`;
    g.fillText(e.s, 0, 0);
    g.restore();
    texts++;
  }
  const wm = (W - 2 * pad) * unit, dm = (H - 2 * pad) * unit;
  g.fillStyle = "#000"; g.font = "bold 22px Arial, sans-serif";
  g.fillText(`DXF planı · çizim sınırı ≈ ${wm.toFixed(2)} m × ${dm.toFixed(2)} m${d.unit ? "" : " (birim tahmini)"}`, 16, ch - 20);
  return { image: c.toDataURL("image/jpeg", 0.88), widthM: wm, depthM: dm, texts };
}
