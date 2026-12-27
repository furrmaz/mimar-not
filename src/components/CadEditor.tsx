import { useEffect, useMemo, useRef, useState } from "react";
import type { CadEnt, CadLayer, CadOpenKind, CadSheet, Program, V2 } from "../shared/schema";
import type { BuildingLayout } from "../geometry/layout";
import {
  add, angOf, arcFrom3, bbox, cadKey, cadLayers, cadSVG, dimLine, dirOf, dist, explodeEnt, explodeFloor, extend, fillet, floorSig, grips,
  hitDist, mirror, moveGrip, newId, offset, pointInPoly, polyArea, rotate, scale, segX, segments, snapPoints, sub, translate, trim, type NoId, type SnapKind,
} from "../geometry/cad";

type Tool =
  | "select" | "line" | "pline" | "rect" | "circle" | "arc" | "wall" | "door" | "window" | "text" | "dim" | "hatch"
  | "move" | "copy" | "rotate" | "mirror" | "scale" | "offset" | "trim" | "extend" | "fillet" | "erase" | "explode" | "measure" | "area";

const TOOLS: { id: Tool; label: string; key: string; group: "draw" | "arch" | "edit" | "info"; tip: string }[] = [
  { id: "select", label: "Seç", key: "ESC", group: "draw", tip: "Tıkla ya da çerçeve çiz (soldan sağa: tam içindekiler, sağdan sola: değenler). Shift ile ekle/çıkar." },
  { id: "line", label: "Çizgi", key: "L", group: "draw", tip: "Ardışık noktalar; Enter / sağ tık bitirir" },
  { id: "pline", label: "Çoklu çizgi", key: "PL", group: "draw", tip: "Ardışık noktalar; K yazıp Enter kapatır" },
  { id: "rect", label: "Dikdörtgen", key: "REC", group: "draw", tip: "İki köşe; ölçüyle: @5,4" },
  { id: "circle", label: "Daire", key: "C", group: "draw", tip: "Merkez, sonra yarıçap (nokta ya da sayı)" },
  { id: "arc", label: "Yay", key: "A", group: "draw", tip: "Üç nokta: başlangıç, ara, bitiş" },
  { id: "wall", label: "Duvar", key: "W", group: "arch", tip: "Eksen boyunca ardışık noktalar; kalınlık üst çubukta" },
  { id: "door", label: "Kapı", key: "KP", group: "arch", tip: "Duvarın üstüne tıklayın: duvarı keser; imlecin olduğu tarafa açılır" },
  { id: "window", label: "Pencere", key: "PE", group: "arch", tip: "Duvarın üstüne tıklayın: duvarı keser" },
  { id: "text", label: "Yazı", key: "T", group: "arch", tip: "Konum, sonra yazıyı komut satırına girin" },
  { id: "dim", label: "Ölçü", key: "DIM", group: "arch", tip: "İki nokta, sonra ölçü çizgisinin yeri" },
  { id: "hatch", label: "Tarama", key: "H", group: "arch", tip: "Kapalı çoklu çizginin içine tıklayın ya da sınır noktalarını verin" },
  { id: "move", label: "Taşı", key: "M", group: "edit", tip: "Seçim, baz nokta, hedef nokta" },
  { id: "copy", label: "Kopyala", key: "CO", group: "edit", tip: "Seçim, baz nokta, hedef(ler)" },
  { id: "rotate", label: "Döndür", key: "RO", group: "edit", tip: "Seçim, merkez, açı (nokta ya da derece)" },
  { id: "mirror", label: "Aynala", key: "MI", group: "edit", tip: "Seçim, ayna ekseninin iki noktası" },
  { id: "scale", label: "Ölçekle", key: "SC", group: "edit", tip: "Seçim, baz nokta, oran" },
  { id: "offset", label: "Ötele", key: "O", group: "edit", tip: "Mesafe yazın, nesneyi seçin, tarafı tıklayın" },
  { id: "trim", label: "Kırp", key: "TR", group: "edit", tip: "Çizgi/duvarın silinecek parçasına tıklayın" },
  { id: "extend", label: "Uzat", key: "EX", group: "edit", tip: "Çizgi/duvarın uzatılacak ucuna tıklayın" },
  { id: "fillet", label: "Birleştir", key: "F", group: "edit", tip: "İki çizgi/duvarı köşede birleştirir (kalacak taraflara tıklayın)" },
  { id: "erase", label: "Sil", key: "E", group: "edit", tip: "Seçimi siler (Delete)" },
  { id: "explode", label: "Patlat", key: "X", group: "edit", tip: "Çoklu çizgiyi çizgilere ayırır" },
  { id: "measure", label: "Mesafe", key: "DI", group: "info", tip: "İki nokta arası uzaklık ve açı" },
  { id: "area", label: "Alan", key: "AA", group: "info", tip: "Kapalı şeklin içine tıklayın ya da köşeleri verin, Enter" },
];
const ALIASES: Record<string, Tool> = {
  L: "line", LINE: "line", CIZGI: "line", PL: "pline", PLINE: "pline", REC: "rect", RECTANG: "rect", C: "circle", CIRCLE: "circle", DAIRE: "circle",
  A: "arc", ARC: "arc", YAY: "arc", W: "wall", WALL: "wall", DUVAR: "wall", KP: "door", KAPI: "door", DOOR: "door", PE: "window", PENCERE: "window", WINDOW: "window",
  T: "text", DT: "text", MT: "text", TEXT: "text", YAZI: "text", DIM: "dim", DLI: "dim", DAL: "dim", OLCU: "dim", H: "hatch", HATCH: "hatch", BH: "hatch",
  M: "move", MOVE: "move", TASI: "move", CO: "copy", CP: "copy", COPY: "copy", RO: "rotate", ROTATE: "rotate", MI: "mirror", MIRROR: "mirror",
  SC: "scale", SCALE: "scale", O: "offset", OFFSET: "offset", TR: "trim", TRIM: "trim", EX: "extend", EXTEND: "extend", F: "fillet", FILLET: "fillet",
  E: "erase", ERASE: "erase", DEL: "erase", SIL: "erase", X: "explode", EXPLODE: "explode", DI: "measure", DIST: "measure", AA: "area", AREA: "area",
};
const DEFAULT_LAYER: Partial<Record<Tool, string>> = { wall: "A-DUVAR", door: "A-KAPI", window: "A-PENCERE", text: "A-YAZI", dim: "A-OLCU", hatch: "A-TARAMA" };
const OPEN_KINDS: { id: CadOpenKind; label: string }[] = [
  { id: "door", label: "Kapı" }, { id: "entrance", label: "Giriş kapısı" }, { id: "passage", label: "Kanatsız geçiş" }, { id: "window", label: "Pencere" }, { id: "balconyDoor", label: "Balkon kapısı" },
];
const MODIFY: Tool[] = ["move", "copy", "rotate", "mirror", "scale", "erase", "explode"];
const BG = "#1b1e23";
const f2 = (v: number) => v.toFixed(2);

/** Profesyonel panelin CAD düzenleyicisi: otomatik plan altlık ya da düzenlenebilir çizim, AutoCAD benzeri komutlar. */
export function CadEditor({ L, program, onChange }: { L: BuildingLayout; program: Program; onChange: (p: Program) => void }) {
  const [floorIdx, setFloorIdx] = useState(() => Math.max(0, L.floors.findIndex((f) => f.level === 0)));
  const floor = L.floors[Math.min(floorIdx, L.floors.length - 1)] ?? L.floors[0];
  const key = cadKey(program.blockIndex, floor.level);
  const sheet: CadSheet = program.design?.cad?.[key] ?? { ents: [] };
  const layers = cadLayers(program);
  const layerMap = useMemo(() => new Map(layers.map((l) => [l.name, l])), [layers]);
  const [preview, setPreview] = useState<CadEnt[] | null>(null); // sürükleme sırasında geçici öğeler
  const ents = preview ?? sheet.ents;
  const base = useMemo(() => (sheet.exploded ? [] : explodeFloor(L, floor)), [L, floor, sheet.exploded]);
  const [showBase, setShowBase] = useState(true);
  const stale = sheet.exploded && sheet.sig && sheet.sig !== floorSig(floor);

  // ---------------- görünüm
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 560 });
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [vw, setVw] = useState({ cx: L.W / 2, cy: L.D / 2, s: 40 });
  const fit = (list: CadEnt[] = [...ents, ...(showBase ? base : [])]) => {
    let lo: V2 = [0, 0], hi: V2 = [L.W, L.D];
    if (list.length) {
      const bs = list.map(bbox);
      lo = [Math.min(...bs.map((b) => b[0][0])), Math.min(...bs.map((b) => b[0][1]))];
      hi = [Math.max(...bs.map((b) => b[1][0])), Math.max(...bs.map((b) => b[1][1]))];
    }
    const w = Math.max(1, hi[0] - lo[0]), h = Math.max(1, hi[1] - lo[1]);
    setVw({ cx: (lo[0] + hi[0]) / 2, cy: (lo[1] + hi[1]) / 2, s: Math.min((size.w - 60) / w, (size.h - 60) / h) });
  };
  useEffect(() => { fit(); /* kat değişince ekrana sığdır */ }, [key, size.w > 0 && size.h > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const X = (x: number) => (x - vw.cx) * vw.s + size.w / 2;
  const Y = (y: number) => size.h / 2 - (y - vw.cy) * vw.s;
  const toW = (px: number, py: number): V2 => [(px - size.w / 2) / vw.s + vw.cx, (size.h / 2 - py) / vw.s + vw.cy];

  // ---------------- araç durumu
  const [tool, setToolRaw] = useState<Tool>("select");
  const [pts, setPts] = useState<V2[]>([]);
  const [picked, setPicked] = useState<{ id: string; p: V2 } | null>(null); // birleştir / ötele için ilk nesne
  const [phase, setPhase] = useState<"pick" | "points" | "text">("points");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [lastTool, setLastTool] = useState<Tool>("line");
  const [osnap, setOsnap] = useState(true);
  const [ortho, setOrtho] = useState(false);
  const [grid, setGrid] = useState(true);
  const [gridStep, setGridStep] = useState(0.05);
  const [wallT, setWallT] = useState(0.1);
  const [openW, setOpenW] = useState(0.9);
  const [openKind, setOpenKind] = useState<CadOpenKind>("door");
  const [textH, setTextH] = useState(0.2);
  const [hatchPat, setHatchPat] = useState<"solid" | "ansi31" | "ansi37">("ansi31");
  const [offD, setOffD] = useState(0.1);
  const [curLayer, setCurLayer] = useState<string | null>(null);
  const [cmd, setCmd] = useState("");
  const [log, setLog] = useState<string[]>(["Komut yazın (L, PL, REC, C, W, KP, PE, T, DIM, M, CO, RO, TR, EX, F, O…) ya da soldan araç seçin."]);
  const say = (m: string) => setLog((l) => [...l.slice(-3), m]);
  const cmdRef = useRef<HTMLInputElement>(null);

  // ---------------- geçmiş
  const [past, setPast] = useState<CadEnt[][]>([]);
  const [future, setFuture] = useState<CadEnt[][]>([]);
  useEffect(() => { setPast([]); setFuture([]); setSel(new Set()); setPts([]); }, [key]);
  const writeSheet = (next: CadSheet, extra: Partial<NonNullable<Program["design"]>> = {}) =>
    onChange({ ...program, design: { ...(program.design ?? {}), ...extra, cad: { ...(program.design?.cad ?? {}), [key]: next } } });
  const commit = (next: CadEnt[]) => {
    setPast((p) => [...p.slice(-99), sheet.ents]);
    setFuture([]);
    setPreview(null);
    writeSheet({ ...sheet, ents: next });
  };
  const addEnts = (list: NoId[]) => {
    const made = list.map((e) => ({ id: newId(), ...e }) as CadEnt);
    commit([...sheet.ents, ...made]);
    return made;
  };
  const undo = () => {
    if (!past.length) return say("Geri alınacak işlem yok.");
    setFuture((f) => [sheet.ents, ...f]);
    writeSheet({ ...sheet, ents: past[past.length - 1] });
    setPast(past.slice(0, -1));
    setSel(new Set());
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, sheet.ents]);
    writeSheet({ ...sheet, ents: future[0] });
    setFuture(future.slice(1));
  };
  const setLayers = (next: CadLayer[]) => onChange({ ...program, design: { ...(program.design ?? {}), cadLayers: next } });
  const patchLayer = (name: string, patch: Partial<CadLayer>) => setLayers(layers.map((l) => (l.name === name ? { ...l, ...patch } : l)));
  const layerFor = (t: Tool) => curLayer ?? DEFAULT_LAYER[t] ?? "A-CIZIM";
  const editable = (e: CadEnt) => { const l = layerMap.get(e.layer); return l?.visible !== false && !l?.locked; };

  const setTool = (t: Tool) => {
    setPts([]); setPicked(null); setPreview(null);
    if (t !== "select") setLastTool(t);
    if (t === "erase" && sel.size) { commit(sheet.ents.filter((e) => !sel.has(e.id))); say(`${sel.size} nesne silindi.`); setSel(new Set()); setToolRaw("select"); return; }
    if (t === "explode" && sel.size) {
      commit(sheet.ents.flatMap((e) => (sel.has(e.id) ? explodeEnt(e) : [e]))); say("Patlatıldı."); setSel(new Set()); setToolRaw("select"); return;
    }
    setToolRaw(t);
    setPhase(MODIFY.includes(t) && !sel.size ? "pick" : "points");
    const info = TOOLS.find((q) => q.id === t);
    if (t !== "select" && info) say(`${info.label}: ${MODIFY.includes(t) && !sel.size ? "nesneleri seçin, sonra Enter" : info.tip}`);
    setTimeout(() => cmdRef.current?.focus(), 0);
  };
  const cancel = () => { setPts([]); setPicked(null); setPreview(null); setPhase("points"); if (tool !== "select") { setToolRaw("select"); say("İptal."); } else setSel(new Set()); };

  // ---------------- yakalama
  const [cur, setCur] = useState<V2 | null>(null);
  const [snap, setSnap] = useState<{ p: V2; k: SnapKind } | null>(null);
  const pool = (skip?: Set<string>) => [...sheet.ents.filter((e) => layerMap.get(e.layer)?.visible !== false && !skip?.has(e.id)), ...(showBase ? base : [])];
  const snapAt = (raw: V2, from?: V2, skip?: Set<string>): { p: V2; k?: SnapKind } => {
    const tol = 12 / vw.s;
    if (osnap) {
      const near = pool(skip).filter((e) => { const [lo, hi] = bbox(e); return raw[0] >= lo[0] - tol && raw[0] <= hi[0] + tol && raw[1] >= lo[1] - tol && raw[1] <= hi[1] + tol; });
      let best: { p: V2; k: SnapKind; d: number } | null = null;
      for (const e of near) for (const s of snapPoints(e)) {
        const d = dist(s.p, raw) - (s.k === "uç" ? tol * 0.15 : 0);
        if (d < tol && (!best || d < best.d)) best = { ...s, d };
      }
      if (!best) {
        const segs = near.flatMap(segments).filter(([a, b]) => { const ab = sub(b, a), t = Math.max(0, Math.min(1, ((raw[0] - a[0]) * ab[0] + (raw[1] - a[1]) * ab[1]) / ((ab[0] ** 2 + ab[1] ** 2) || 1))); return dist(add(a, [ab[0] * t, ab[1] * t]), raw) < tol * 2; }).slice(0, 60);
        for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
          const x = segX(segs[i][0], segs[i][1], segs[j][0], segs[j][1]);
          if (x && dist(x.p, raw) < tol && (!best || dist(x.p, raw) < best.d)) best = { p: x.p, k: "kesişim", d: dist(x.p, raw) };
        }
      }
      if (!best && from) {
        // dik: son noktadan bir çizgiye dik iniş
        for (const [a, b] of near.flatMap(segments)) {
          const ab = sub(b, a), L2 = ab[0] ** 2 + ab[1] ** 2;
          if (!L2) continue;
          const t = ((from[0] - a[0]) * ab[0] + (from[1] - a[1]) * ab[1]) / L2;
          if (t < 0 || t > 1) continue;
          const q: V2 = add(a, [ab[0] * t, ab[1] * t]);
          if (dist(q, raw) < tol && dist(q, from) > 1e-3) { best = { p: q, k: "dik", d: dist(q, raw) }; break; }
        }
      }
      if (best) return { p: best.p, k: best.k };
    }
    let p = raw;
    if (ortho && from) p = Math.abs(raw[0] - from[0]) > Math.abs(raw[1] - from[1]) ? [raw[0], from[1]] : [from[0], raw[1]];
    if (grid) {
      const g = gridStep;
      const r = (v: number) => Math.round(v / g) * g;
      p = ortho && from ? (p[1] === from[1] ? [from[0] + r(p[0] - from[0]), p[1]] : [p[0], from[1] + r(p[1] - from[1])]) : [r(p[0]), r(p[1])];
    }
    return { p };
  };

  // ---------------- nesne bulma
  const hit = (p: V2, list = ents): CadEnt | null => {
    const tol = 7 / vw.s;
    let best: CadEnt | null = null, bd = Infinity;
    for (const e of list) {
      if (!editable(e)) continue;
      const d = hitDist(e, p);
      // üst üste binince kapı / pencere / yazı, duvar ve taramadan önce seçilir
      const score = d + (e.type === "wall" || e.type === "hatch" ? tol * 0.6 : 0);
      if (d < tol && score < bd) { bd = score; best = e; }
    }
    return best;
  };
  const nearestWall = (p: V2) => {
    let best: Extract<CadEnt, { type: "wall" }> | null = null, bd = Infinity;
    for (const e of [...ents, ...(showBase ? base : [])]) if (e.type === "wall") { const d = hitDist(e, p); if (d < Math.max(0.4, 14 / vw.s) && d < bd) { bd = d; best = e; } }
    return best;
  };
  const openingAt = (p: V2): NoId | null => {
    const w = nearestWall(p);
    const kind: CadOpenKind = tool === "window" ? (openKind === "balconyDoor" ? "balconyDoor" : "window") : openKind === "window" || openKind === "balconyDoor" ? "door" : openKind;
    const width = tool === "window" && openW < 1 ? 1.2 : openW;
    if (!w) return { layer: layerFor(tool), type: "open", kind, c: p, w: width, ang: 0, t: wallT, swing: 1, hand: -1 };
    const u = sub(w.b, w.a), Lw = dist(w.a, w.b);
    let s = ((p[0] - w.a[0]) * u[0] + (p[1] - w.a[1]) * u[1]) / Lw;
    s = Math.max(width / 2, Math.min(Lw - width / 2, grid ? Math.round(s / gridStep) * gridStep : s));
    const c: V2 = add(w.a, [(u[0] / Lw) * s, (u[1] / Lw) * s]);
    const side = (u[0] * (p[1] - w.a[1]) - u[1] * (p[0] - w.a[0])) >= 0 ? 1 : -1;
    return { layer: layerFor(tool), type: "open", kind, c: [+c[0].toFixed(3), +c[1].toFixed(3)], w: width, ang: angOf(u), t: w.t, swing: side as 1 | -1, hand: -1 };
  };

  /** Tıklanan mahallin iç yüzü (duvar yarı kalınlıkları düşülmüş) */
  const roomPoly = (p: V2): V2[] | null => {
    const r = floor.rooms.find((q) => !q.void && p[0] >= q.rect.x && p[0] <= q.rect.x + q.rect.w && p[1] >= q.rect.y && p[1] <= q.rect.y + q.rect.h);
    if (!r) return null;
    const k = L.intWall / 2, a = r.rect;
    const x0 = a.x + (a.x < 0.01 ? L.extWall / 2 : k), x1 = a.x + a.w - (a.x + a.w > L.W - 0.01 ? L.extWall / 2 : k);
    const y0 = a.y + (a.y < 0.01 ? L.extWall / 2 : k), y1 = a.y + a.h - (a.y + a.h > L.D - 0.01 ? L.extWall / 2 : k);
    const q = (v: number) => +v.toFixed(3);
    return [[q(x0), q(y0)], [q(x1), q(y0)], [q(x1), q(y1)], [q(x0), q(y1)]];
  };
  /** Tek başına taşınan kapı / pencere en yakın duvarın eksenine oturur (duvar boşluğu birlikte kayar) */
  const follow = (e: CadEnt): CadEnt => {
    if (e.type !== "open") return e;
    const w = nearestWall(e.c);
    if (!w) return e;
    const u = sub(w.b, w.a), Lw = dist(w.a, w.b);
    const s = Math.max(e.w / 2, Math.min(Lw - e.w / 2, ((e.c[0] - w.a[0]) * u[0] + (e.c[1] - w.a[1]) * u[1]) / Lw));
    const c: V2 = add(w.a, [(u[0] / Lw) * s, (u[1] / Lw) * s]);
    const a = angOf(u);
    const par = Math.abs(Math.sin(((a - e.ang) * Math.PI) / 180)) < 0.1;
    return { ...e, c: [+c[0].toFixed(3), +c[1].toFixed(3)], ang: par ? e.ang : a, t: w.t };
  };

  // ---------------- nokta / değer girişi
  const lastPt = pts[pts.length - 1];
  const point = (p: V2) => {
    p = [+p[0].toFixed(4), +p[1].toFixed(4)];
    const L0 = layerFor(tool);
    switch (tool) {
      case "line": case "wall": {
        if (lastPt) addEnts([tool === "wall" ? { layer: L0, type: "wall", a: lastPt, b: p, t: wallT } : { layer: L0, type: "line", a: lastPt, b: p }]);
        setPts([...pts, p]);
        return;
      }
      case "pline": case "area": {
        if (pts.length > 2 && dist(p, pts[0]) < 8 / vw.s) return finish(true);
        if (tool === "area" && !pts.length) {
          const host = [...ents, ...base].find((e) => (e.type === "pline" && e.closed) || e.type === "hatch" ? pointInPoly(p, (e as { pts: V2[] }).pts) : false) as { pts: V2[] } | undefined;
          const poly = host?.pts ?? roomPoly(p);
          if (poly) return reportArea(poly);
        }
        setPts([...pts, p]);
        return;
      }
      case "rect":
        if (!lastPt) return setPts([p]);
        addEnts([{ layer: L0, type: "pline", closed: true, pts: [lastPt, [p[0], lastPt[1]], p, [lastPt[0], p[1]]] }]);
        say(`Dikdörtgen ${f2(Math.abs(p[0] - lastPt[0]))} × ${f2(Math.abs(p[1] - lastPt[1]))} m`);
        return setPts([]);
      case "circle":
        if (!lastPt) return setPts([p]);
        addEnts([{ layer: L0, type: "circle", c: lastPt, r: +dist(p, lastPt).toFixed(3) }]);
        return setPts([]);
      case "arc": {
        if (pts.length < 2) return setPts([...pts, p]);
        const a = arcFrom3(pts[0], pts[1], p);
        if (a) addEnts([{ layer: L0, type: "arc", ...a }]);
        return setPts([]);
      }
      case "door": case "window": {
        const o = openingAt(p);
        if (o) addEnts([o]);
        return;
      }
      case "text":
        setPts([p]); setPhase("text"); say("Yazıyı girin ve Enter'a basın (alt satır için \\n)."); cmdRef.current?.focus();
        return;
      case "dim":
        if (pts.length < 2) return setPts([...pts, p]);
        {
          const [a, b] = pts;
          const u = sub(b, a), l = Math.hypot(u[0], u[1]) || 1;
          const off = (u[0] * (p[1] - a[1]) - u[1] * (p[0] - a[0])) / l;
          addEnts([{ layer: L0, type: "dim", a, b, off: +off.toFixed(3) }]);
          say(`Ölçü ${f2(dist(a, b))} m`);
        }
        return setPts([]);
      case "hatch": {
        if (!pts.length) {
          const host = [...ents, ...base].find((e) => e.type === "pline" && e.closed && pointInPoly(p, e.pts)) as Extract<CadEnt, { type: "pline" }> | undefined;
          const poly = host?.pts ?? roomPoly(p);
          if (poly) { addEnts([{ layer: L0, type: "hatch", pts: poly, pat: hatchPat }]); say(`Tarandı · ${f2(Math.abs(polyArea(poly)))} m²`); return; }
        }
        if (pts.length > 2 && dist(p, pts[0]) < 8 / vw.s) return finish(true);
        return setPts([...pts, p]);
      }
      case "measure":
        if (!lastPt) return setPts([p]);
        say(`Mesafe ${f2(dist(lastPt, p))} m · ΔX ${f2(p[0] - lastPt[0])} · ΔY ${f2(p[1] - lastPt[1])} · açı ${angOf(sub(p, lastPt)).toFixed(1)}°`);
        return setPts([]);
      case "move": case "copy": {
        if (phase === "pick") return;
        if (!lastPt) { setPts([p]); say("Hedef noktayı verin."); return; }
        const d = sub(p, lastPt);
        const moved = sheet.ents.filter((e) => sel.has(e.id)).map((e) => translate(e, d));
        if (tool === "move") { commit(sheet.ents.map((e) => (sel.has(e.id) ? translate(e, d) : e))); setToolRaw("select"); setPts([]); say("Taşındı."); }
        else { addEnts(moved.map(({ id: _i, ...r }) => r as NoId)); say("Kopyalandı · başka hedef verin ya da Enter."); }
        return;
      }
      case "rotate": {
        if (phase === "pick") return;
        if (!lastPt) { setPts([p]); say("Açı noktasını verin ya da açıyı yazın (derece)."); return; }
        return applyRotate(angOf(sub(p, lastPt)));
      }
      case "scale": {
        if (phase === "pick") return;
        if (!lastPt) { setPts([p]); say("Oranı yazın (örn. 2 ya da 0.5)."); return; }
        return applyScale(dist(p, lastPt));
      }
      case "mirror": {
        if (phase === "pick") return;
        if (!lastPt) { setPts([p]); say("Ayna ekseninin ikinci noktası."); return; }
        addEnts(sheet.ents.filter((e) => sel.has(e.id)).map((e) => { const { id: _i, ...r } = mirror(e, lastPt, p); return r as NoId; }));
        setPts([]); setToolRaw("select"); say("Aynalandı (asıl nesneler korundu; istemiyorsanız silin).");
        return;
      }
      case "offset": {
        if (!picked) {
          const e = hit(p);
          if (!e) return say("Ötelenecek çizgi, duvar, daire ya da çoklu çizgiyi seçin.");
          setPicked({ id: e.id, p }); say(`Hangi tarafa? (mesafe ${offD} m)`);
          return;
        }
        const e = sheet.ents.find((q) => q.id === picked.id);
        const o = e && offset(e, offD, p);
        if (o) commit([...sheet.ents, o]);
        setPicked(null);
        return;
      }
      case "trim": case "extend": {
        const e = hit(p);
        if (!e) return;
        const next = tool === "trim" ? trim(sheet.ents, e.id, p) : extend(sheet.ents, e.id, p);
        if (next) commit(next); else say(tool === "trim" ? "Kırpılacak kesişim yok (yalnız çizgi ve duvar)." : "Uzatılacak sınır bulunamadı.");
        return;
      }
      case "fillet": {
        const e = hit(p);
        if (!e) return;
        if (!picked) { setPicked({ id: e.id, p }); say("İkinci çizgi / duvar."); return; }
        const next = fillet(sheet.ents, picked.id, picked.p, e.id, p);
        if (next) commit(next); else say("Birleştirilemedi (paralel ya da desteklenmeyen nesne).");
        setPicked(null);
        return;
      }
    }
  };
  const applyRotate = (deg: number) => {
    const c = pts[0];
    commit(sheet.ents.map((e) => (sel.has(e.id) ? rotate(e, c, deg) : e)));
    setPts([]); setToolRaw("select"); say(`${deg.toFixed(1)}° döndürüldü.`);
  };
  const applyScale = (k: number) => {
    if (!(k > 0)) return say("Oran sıfırdan büyük olmalı.");
    const c = pts[0];
    commit(sheet.ents.map((e) => (sel.has(e.id) ? scale(e, c, k) : e)));
    setPts([]); setToolRaw("select"); say(`× ${k} ölçeklendi.`);
  };
  const reportArea = (poly: V2[]) => {
    const per = poly.reduce((s, p, i) => s + dist(p, poly[(i + 1) % poly.length]), 0);
    say(`Alan ${f2(Math.abs(polyArea(poly)))} m² · çevre ${f2(per)} m`);
    setPts([]);
  };
  const finish = (close = false) => {
    const L0 = layerFor(tool);
    if (tool === "pline" && pts.length > 1) addEnts([{ layer: L0, type: "pline", pts, closed: close && pts.length > 2 }]);
    if (tool === "hatch" && pts.length > 2) addEnts([{ layer: L0, type: "hatch", pts, pat: hatchPat }]);
    if (tool === "area" && pts.length > 2) return reportArea(pts);
    if (tool === "wall" && close && pts.length > 2) addEnts([{ layer: L0, type: "wall", a: pts[pts.length - 1], b: pts[0], t: wallT }]);
    if (tool === "line" && close && pts.length > 2) addEnts([{ layer: L0, type: "line", a: pts[pts.length - 1], b: pts[0] }]);
    setPts([]);
    if (tool === "copy" || tool === "move") setToolRaw("select");
  };
  /** Enter: seçim aşamasını bitir, çizimi bitir ya da son komutu yinele */
  const enter = () => {
    if (phase === "pick") {
      if (!sel.size) return say("Önce nesne seçin.");
      if (tool === "erase" || tool === "explode") return setTool(tool);
      setPhase("points");
      return say(tool === "rotate" ? "Dönme merkezini verin." : tool === "mirror" ? "Ayna ekseninin ilk noktası." : "Baz noktayı verin.");
    }
    if (tool === "select") return setTool(lastTool);
    if (pts.length) return finish();
    setToolRaw("select");
  };

  const parsePoint = (s: string): V2 | null => {
    const t = s.replace(/\s/g, "").replace(/;/g, ",");
    const rel = t.startsWith("@");
    const body = rel ? t.slice(1) : t;
    const ref = rel ? lastPt ?? [0, 0] : [0, 0];
    let m = body.match(/^(-?[\d.]+)<(-?[\d.]+)$/);
    if (m) { const d = parseFloat(m[1]), a = parseFloat(m[2]); return add(ref as V2, [d * Math.cos((a * Math.PI) / 180), d * Math.sin((a * Math.PI) / 180)]); }
    m = body.match(/^(-?[\d.]+),(-?[\d.]+)$/);
    if (m) return add(ref as V2, [parseFloat(m[1]), parseFloat(m[2])]);
    return null;
  };
  const submit = (raw: string) => {
    const s = raw.trim();
    setCmd("");
    if (phase === "text") {
      if (s && pts[0]) addEnts([{ layer: layerFor("text"), type: "text", p: pts[0], h: textH, s: s.replace(/\\n/g, "\n") }]);
      setPts([]); setPhase("points");
      return;
    }
    if (!s) return enter();
    const up = s.toLocaleUpperCase("tr").replace(/İ/g, "I").replace(/Ş/g, "S").replace(/Ç/g, "C").replace(/Ö/g, "O").replace(/Ü/g, "U").replace(/Ğ/g, "G");
    if (up === "U" || up === "GERI") return undo();
    if (up === "Z" || up === "ZE" || up === "ZOOM") return fit();
    if ((tool === "pline" || tool === "line" || tool === "wall" || tool === "hatch" || tool === "area") && (up === "K" || up === "C" && tool !== "line") && pts.length > 2) return finish(true);
    if (ALIASES[up] && !(pts.length && up === "C")) return setTool(ALIASES[up]);
    const p = parsePoint(s);
    if (p) return point(p);
    const n = parseFloat(s.replace(",", "."));
    if (!isNaN(n)) {
      if (tool === "offset" && !picked) { setOffD(n); return say(`Öteleme mesafesi ${n} m. Nesneyi seçin.`); }
      if (tool === "circle" && lastPt) { addEnts([{ layer: layerFor("circle"), type: "circle", c: lastPt, r: n }]); return setPts([]); }
      if (tool === "rotate" && lastPt) return applyRotate(n);
      if (tool === "scale" && lastPt) return applyScale(n);
      if (lastPt && cur) {
        // doğrudan mesafe girişi: imleç yönünde n metre
        const target = snapAt(cur, lastPt).p;
        const d = sub(target, lastPt), l = Math.hypot(d[0], d[1]);
        if (l > 1e-6) return point(add(lastPt, [(d[0] / l) * n, (d[1] / l) * n]));
      }
      if (tool === "wall") { setWallT(n); return say(`Duvar kalınlığı ${n} m.`); }
    }
    say(`Bilinmeyen komut: ${s}`);
  };

  // ---------------- fare
  type Drag =
    | { k: "pan"; x: number; y: number; cx: number; cy: number }
    | { k: "box"; a: V2; b: V2; sx: number; sy: number }
    | { k: "grip"; id: string; i: number }
    | { k: "move"; from: V2; ids: Set<string>; moved: boolean };
  const [drag, setDrag] = useState<Drag | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const local = (e: React.PointerEvent | React.WheelEvent) => { const r = svgRef.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as [number, number]; };
  const gripList = useMemo(() => (sel.size > 0 && sel.size <= 30 ? sheet.ents.filter((e) => sel.has(e.id)).flatMap((e) => grips(e).map((p, i) => ({ id: e.id, i, p }))) : []), [sel, sheet.ents]);

  const down = (e: React.PointerEvent) => {
    const [px, py] = local(e);
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (e.button === 1 || (e.button === 0 && e.shiftKey && tool !== "select")) { e.preventDefault(); setDrag({ k: "pan", x: px, y: py, cx: vw.cx, cy: vw.cy }); return; }
    if (e.button === 2) { e.preventDefault(); enter(); return; }
    const raw = toW(px, py);
    if (tool === "select" || phase === "pick") {
      const g = tool === "select" ? gripList.find((q) => Math.hypot(X(q.p[0]) - px, Y(q.p[1]) - py) < 7) : undefined;
      if (g) { setDrag({ k: "grip", id: g.id, i: g.i }); return; }
      const h = hit(raw);
      if (h && sel.has(h.id) && tool === "select" && !e.shiftKey) { setDrag({ k: "move", from: snapAt(raw).p, ids: sel, moved: false }); return; }
      if (h) {
        const n = new Set(e.shiftKey || phase === "pick" ? sel : []);
        if (n.has(h.id) && (e.shiftKey || phase === "pick")) n.delete(h.id); else n.add(h.id);
        setSel(n);
        return;
      }
      setDrag({ k: "box", a: raw, b: raw, sx: px, sy: py });
      return;
    }
    point(snapAt(raw, lastPt).p);
  };
  const move = (e: React.PointerEvent) => {
    const [px, py] = local(e);
    const raw = toW(px, py);
    setCur(raw);
    const skip = drag?.k === "move" ? drag.ids : drag?.k === "grip" ? new Set([drag.id]) : undefined;
    const s = tool === "select" && !drag ? null : snapAt(raw, drag?.k === "move" ? drag.from : lastPt, skip);
    setSnap(s && s.k ? { p: s.p, k: s.k } : null);
    if (!drag) return;
    if (drag.k === "pan") setVw({ ...vw, cx: drag.cx - (px - drag.x) / vw.s, cy: drag.cy + (py - drag.y) / vw.s });
    else if (drag.k === "box") setDrag({ ...drag, b: raw });
    else if (drag.k === "grip") {
      const p = snapAt(raw, undefined, skip).p;
      setPreview(sheet.ents.map((q) => (q.id === drag.id ? follow(moveGrip(q, drag.i, p)) : q)));
    } else if (drag.k === "move") {
      const d = sub(snapAt(raw, drag.from, skip).p, drag.from);
      if (Math.hypot(d[0], d[1]) * vw.s < 3 && !drag.moved) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      const single = drag.ids.size === 1;
      setPreview(sheet.ents.map((q) => (drag.ids.has(q.id) ? (single ? follow(translate(q, d)) : translate(q, d)) : q)));
    }
  };
  const up = (e: React.PointerEvent) => {
    if (!drag) return;
    if (drag.k === "box") {
      const [px, py] = local(e);
      if (Math.hypot(px - drag.sx, py - drag.sy) < 4) { if (!e.shiftKey && phase !== "pick") setSel(new Set()); }
      else {
        const lo: V2 = [Math.min(drag.a[0], drag.b[0]), Math.min(drag.a[1], drag.b[1])], hi: V2 = [Math.max(drag.a[0], drag.b[0]), Math.max(drag.a[1], drag.b[1])];
        const crossing = drag.b[0] < drag.a[0];
        const inside = ents.filter((q) => {
          if (!editable(q)) return false;
          const [a, b] = bbox(q);
          return crossing ? a[0] <= hi[0] && b[0] >= lo[0] && a[1] <= hi[1] && b[1] >= lo[1] : a[0] >= lo[0] && b[0] <= hi[0] && a[1] >= lo[1] && b[1] <= hi[1];
        });
        const n = new Set(e.shiftKey || phase === "pick" ? sel : []);
        inside.forEach((q) => n.add(q.id));
        setSel(n);
        say(`${n.size} nesne seçili${phase === "pick" ? " · Enter ile devam" : ""}.`);
      }
    } else if ((drag.k === "grip" || (drag.k === "move" && drag.moved)) && preview) commit(preview);
    setDrag(null);
    setPreview(null);
  };
  const wheel = (e: React.WheelEvent) => {
    const [px, py] = local(e);
    const w = toW(px, py);
    const k = Math.exp(-e.deltaY * 0.0015);
    const s = Math.max(2, Math.min(2000, vw.s * k));
    setVw({ s, cx: w[0] - (px - size.w / 2) / s, cy: w[1] + (py - size.h / 2) / s });
  };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const stop = (ev: WheelEvent) => ev.preventDefault();
    el.addEventListener("wheel", stop, { passive: false });
    return () => el.removeEventListener("wheel", stop);
  }, []);

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); setCmd(""); return cancel(); }
    if (e.key === "Enter" || (e.key === " " && phase !== "text")) { e.preventDefault(); return submit(cmd); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); return redo(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") { e.preventDefault(); setSel(new Set(ents.filter(editable).map((q) => q.id))); return; }
    if (e.key === "Delete" && !cmd) { e.preventDefault(); return setTool("erase"); }
    if (e.key === "F3") { e.preventDefault(); setOsnap(!osnap); return; }
    if (e.key === "F8") { e.preventDefault(); setOrtho(!ortho); return; }
    if (e.key === "F9" || e.key === "F7") { e.preventDefault(); setGrid(!grid); return; }
  };

  // ---------------- canlı önizleme
  const rubber: CadEnt[] = (() => {
    if (!cur || drag) return [];
    const p = snapAt(cur, lastPt).p;
    const id = "__p";
    const L0 = layerFor(tool);
    const out: CadEnt[] = [];
    const sel0 = sheet.ents.filter((e) => sel.has(e.id));
    if ((tool === "line" || tool === "pline" || tool === "hatch" || tool === "area") && pts.length) {
      if (tool !== "line") for (let i = 0; i < pts.length - 1; i++) out.push({ id: id + i, layer: L0, type: "line", a: pts[i], b: pts[i + 1] });
      out.push({ id, layer: L0, type: "line", a: lastPt!, b: p });
    }
    if (tool === "wall" && lastPt) out.push({ id, layer: L0, type: "wall", a: lastPt, b: p, t: wallT });
    if (tool === "rect" && lastPt) out.push({ id, layer: L0, type: "pline", closed: true, pts: [lastPt, [p[0], lastPt[1]], p, [lastPt[0], p[1]]] });
    if (tool === "circle" && lastPt) out.push({ id, layer: L0, type: "circle", c: lastPt, r: Math.max(0.001, dist(p, lastPt)) });
    if (tool === "arc" && pts.length === 1) out.push({ id, layer: L0, type: "line", a: pts[0], b: p });
    if (tool === "arc" && pts.length === 2) { const a = arcFrom3(pts[0], pts[1], p); if (a) out.push({ id, layer: L0, type: "arc", ...a }); }
    if (tool === "dim" && pts.length === 1) out.push({ id, layer: L0, type: "line", a: pts[0], b: p });
    if (tool === "dim" && pts.length === 2) { const [a, b] = pts; const u = sub(b, a), l = Math.hypot(u[0], u[1]) || 1; out.push({ id, layer: L0, type: "dim", a, b, off: (u[0] * (p[1] - a[1]) - u[1] * (p[0] - a[0])) / l }); }
    if (tool === "measure" && lastPt) out.push({ id, layer: L0, type: "dim", a: lastPt, b: p, off: 0 });
    if (tool === "door" || tool === "window") { const o = openingAt(cur); if (o) out.push({ id, ...o } as CadEnt); }
    if ((tool === "move" || tool === "copy") && lastPt && phase === "points") out.push(...sel0.map((e) => translate(e, sub(p, lastPt))));
    if (tool === "rotate" && lastPt && phase === "points") out.push(...sel0.map((e) => rotate(e, lastPt, angOf(sub(p, lastPt)))));
    if (tool === "mirror" && lastPt && phase === "points") out.push(...sel0.map((e) => mirror(e, lastPt, p)));
    if (tool === "scale" && lastPt && phase === "points") out.push(...sel0.map((e) => scale(e, lastPt, Math.max(0.01, dist(p, lastPt)))));
    if (tool === "offset" && picked) { const e = sheet.ents.find((q) => q.id === picked.id); const o = e && offset(e, offD, cur); if (o) out.push(o); }
    return out;
  })();

  const v = { X, Y, S: vw.s };
  const hoverId = tool !== "select" && ["trim", "extend", "fillet", "offset"].includes(tool) && cur ? hit(cur)?.id ?? null : null;
  const svgBody = useMemo(() => (showBase && base.length ? cadSVG(base, layers, v, { ghost: "#5d6470" }) : "") + cadSVG(ents, layers, v, { sel, hover: hoverId }), // eslint-disable-line react-hooks/exhaustive-deps
    [base, ents, layers, vw, size, sel, showBase, hoverId]);
  const rubberSVG = rubber.length ? cadSVG(rubber, layers, v, { ghost: "#7fb2ff" }) : "";

  // ızgara
  const gridLines = (() => {
    if (!grid) return null;
    let step = gridStep;
    while (step * vw.s < 10) step *= step === gridStep && gridStep === 0.05 ? 2 : 5;
    const [x0, y1] = toW(0, 0), [x1, y0] = toW(size.w, size.h);
    const out: React.ReactElement[] = [];
    const major = step * 10;
    for (let x = Math.ceil(x0 / step) * step; x <= x1 && out.length < 400; x += step) out.push(<line key={`x${x.toFixed(3)}`} x1={X(x)} y1={0} x2={X(x)} y2={size.h} stroke={Math.abs(x / major - Math.round(x / major)) < 1e-6 ? "#2c323a" : "#22272d"} />);
    for (let y = Math.ceil(y0 / step) * step; y <= y1 && out.length < 800; y += step) out.push(<line key={`y${y.toFixed(3)}`} x1={0} y1={Y(y)} x2={size.w} y2={Y(y)} stroke={Math.abs(y / major - Math.round(y / major)) < 1e-6 ? "#2c323a" : "#22272d"} />);
    return out;
  })();

  // ---------------- planı çizime aç / geri dön
  const explodeAll = () => {
    if (!confirm("Otomatik plan düzenlenebilir çizime açılsın mı?\n\nDuvar, kapı, pencere, mahal yazıları, merdiven, mobilya ve ölçüler ayrı ayrı seçilip değiştirilebilir. Bu katın paftası ve DXF'i bundan sonra bu çizimden üretilir; yapay zekâ ile yapılan sonraki değişiklikler bu kata kendiliğinden yansımaz ('Otomatik plana dön' ile geri alınır).")) return;
    setPast((p) => [...p, sheet.ents]);
    writeSheet({ exploded: true, sig: floorSig(floor), ents: [...explodeFloor(L, floor), ...sheet.ents] });
    setShowBase(false);
    say("Plan çizime açıldı: her öğe seçilebilir. Kapıyı duvar boyunca taşıyın, duvarı uzatın, yeni duvar çizin.");
  };
  const backToAuto = () => {
    if (!confirm(sheet.exploded ? "Bu kattaki çizim silinip otomatik plana dönülsün mü?" : "Bu kata eklenen tüm CAD çizimleri silinsin mi?")) return;
    setPast((p) => [...p, sheet.ents]);
    writeSheet({ ents: [] });
    setSel(new Set());
    setShowBase(true);
  };

  // ---------------- özellikler
  const selected = sheet.ents.filter((e) => sel.has(e.id));
  const one = selected.length === 1 ? selected[0] : null;
  const patch = (id: string, f: (e: CadEnt) => CadEnt) => commit(sheet.ents.map((e) => (e.id === id ? f(e) : e)));
  const num = (label: string, value: number, set: (v: number) => void, step = 0.01) => (
    <label className="cad-field">{label}<input type="number" step={step} value={+value.toFixed(3)} onChange={(e) => { const n = parseFloat(e.target.value); if (!isNaN(n)) set(n); }} /></label>
  );
  const promptText = (() => {
    if (phase === "pick") return "Nesneleri seçin, Enter";
    if (phase === "text") return "Yazı:";
    const t = TOOLS.find((q) => q.id === tool);
    if (tool === "select") return "Komut:";
    return `${t?.label}${pts.length ? ` · ${pts.length}. nokta` : ""}:`;
  })();
  const status = cur ? `X ${f2(cur[0])}  Y ${f2(cur[1])}${lastPt ? `  ·  L ${f2(dist(lastPt, snapAt(cur, lastPt).p))}  ∠ ${angOf(sub(snapAt(cur, lastPt).p, lastPt)).toFixed(1)}°` : ""}` : "";

  return (
    <div className="cad">
      <div className="cad-top">
        <div className="subtabs" style={{ margin: 0 }}>
          {L.floors.map((f, i) => (
            <button key={f.level} className={floorIdx === i ? "active" : ""} onClick={() => setFloorIdx(i)}>{f.name}{program.design?.cad?.[cadKey(program.blockIndex, f.level)]?.exploded ? " ✎" : ""}</button>
          ))}
        </div>
        <span className="spacer" />
        {!sheet.exploded && <label className="cad-check"><input type="checkbox" checked={showBase} onChange={(e) => setShowBase(e.target.checked)} /> Otomatik plan (altlık)</label>}
        {!sheet.exploded
          ? <button className="btn small primary" onClick={explodeAll} title="Otomatik planı duvar, kapı, pencere, yazı… olarak tek tek düzenlenebilir çizime çevir">Planı çizime aç</button>
          : <button className="btn small" onClick={backToAuto}>Otomatik plana dön</button>}
        {!sheet.exploded && sheet.ents.length > 0 && <button className="btn small ghost" onClick={backToAuto}>Eklenenleri sil</button>}
        <button className="btn small ghost" onClick={undo} disabled={!past.length} title="Geri al (Ctrl+Z)">↶</button>
        <button className="btn small ghost" onClick={redo} disabled={!future.length} title="Yinele (Ctrl+Y)">↷</button>
        <button className="btn small ghost" onClick={() => fit()} title="Ekrana sığdır (Z)">⤢ Sığdır</button>
      </div>
      {stale && (
        <div className="cad-banner warn">Bu katın programı çizim açıldıktan sonra değişti; çizim eski plana göre. <button className="link" onClick={() => { if (confirm("Çizim silinip güncel otomatik plan yeniden açılsın mı?")) { setPast((p) => [...p, sheet.ents]); writeSheet({ exploded: true, sig: floorSig(floor), ents: explodeFloor(L, floor) }); } }}>Güncel planı yeniden aç</button></div>
      )}
      {!sheet.exploded && (
        <div className="cad-banner">Gri çizim otomatik plandır: üstüne çizdikleriniz paftaya ve DXF'e eklenir. Mevcut duvar ve kapıları değiştirmek için <b>Planı çizime aç</b>.</div>
      )}
      <div className="cad-main">
        <div className="cad-tools">
          {(["draw", "arch", "edit", "info"] as const).map((g) => (
            <div key={g} className="cad-group">
              <div className="cad-group-h">{g === "draw" ? "Çiz" : g === "arch" ? "Mimari" : g === "edit" ? "Düzenle" : "Sorgula"}</div>
              {TOOLS.filter((t) => t.group === g).map((t) => (
                <button key={t.id} className={tool === t.id ? "active" : ""} onClick={() => setTool(t.id)} title={`${t.label} (${t.key}) — ${t.tip}`}>
                  <span>{t.label}</span><kbd>{t.key}</kbd>
                </button>
              ))}
            </div>
          ))}
        </div>
        <div className="cad-canvas-col">
          <div className="cad-opts">
            {(tool === "wall") && num("Duvar kalınlığı (m)", wallT, setWallT)}
            {(tool === "door" || tool === "window") && (
              <>
                {tool === "door" && <label className="cad-field">Tür<select value={openKind} onChange={(e) => setOpenKind(e.target.value as CadOpenKind)}>{OPEN_KINDS.filter((k) => k.id !== "window" && k.id !== "balconyDoor").map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>}
                {tool === "window" && <label className="cad-field">Tür<select value={openKind === "balconyDoor" ? "balconyDoor" : "window"} onChange={(e) => setOpenKind(e.target.value as CadOpenKind)}><option value="window">Pencere</option><option value="balconyDoor">Balkon kapısı</option></select></label>}
                {num("Genişlik (m)", openW, setOpenW)}
              </>
            )}
            {tool === "text" && num("Yazı yüksekliği (m)", textH, setTextH)}
            {tool === "hatch" && <label className="cad-field">Desen<select value={hatchPat} onChange={(e) => setHatchPat(e.target.value as typeof hatchPat)}><option value="ansi31">Eğik (ANSI31)</option><option value="ansi37">Kafes (ANSI37)</option><option value="solid">Dolu</option></select></label>}
            {tool === "offset" && num("Öteleme (m)", offD, setOffD)}
            <label className="cad-field">Katman<select value={curLayer ?? ""} onChange={(e) => setCurLayer(e.target.value || null)}><option value="">Araca göre ({layerFor(tool)})</option>{layers.map((l) => <option key={l.name} value={l.name}>{l.name}</option>)}</select></label>
            <span className="spacer" />
            <span className="muted small">{TOOLS.find((t) => t.id === tool)?.tip}</span>
          </div>
          <div className="cad-canvas" ref={wrap}>
            <svg ref={svgRef} data-view={`${vw.cx},${vw.cy},${vw.s}`} width={size.w} height={size.h} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => setCur(null)} onWheel={wheel} onContextMenu={(e) => e.preventDefault()}
              style={{ cursor: drag?.k === "pan" ? "grabbing" : tool === "select" ? "default" : "crosshair" }}>
              <rect width={size.w} height={size.h} fill={BG} />
              <g>{gridLines}</g>
              <g stroke="#3a4048" strokeWidth={1}><line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(0)} stroke="#c0392b" /><line x1={X(0)} y1={Y(0)} x2={X(0)} y2={Y(1)} stroke="#2e8b57" /></g>
              <g dangerouslySetInnerHTML={{ __html: svgBody + rubberSVG }} />
              {pts.length > 0 && tool !== "text" && pts.map((p, i) => <circle key={i} cx={X(p[0])} cy={Y(p[1])} r={2.5} fill="#7fb2ff" />)}
              {gripList.map((g) => <rect key={`${g.id}-${g.i}`} x={X(g.p[0]) - 4} y={Y(g.p[1]) - 4} width={8} height={8} fill="#3d8bff" stroke="#fff" strokeWidth={1} />)}
              {drag?.k === "box" && (() => {
                const crossing = drag.b[0] < drag.a[0];
                const x = Math.min(X(drag.a[0]), X(drag.b[0])), y = Math.min(Y(drag.a[1]), Y(drag.b[1]));
                return <rect x={x} y={y} width={Math.abs(X(drag.b[0]) - X(drag.a[0]))} height={Math.abs(Y(drag.b[1]) - Y(drag.a[1]))} fill={crossing ? "rgba(76,195,138,0.12)" : "rgba(61,139,255,0.12)"} stroke={crossing ? "#4cc38a" : "#3d8bff"} strokeDasharray={crossing ? "5 3" : undefined} />;
              })()}
              {snap && (
                <g pointerEvents="none">
                  {snap.k === "uç" && <rect x={X(snap.p[0]) - 6} y={Y(snap.p[1]) - 6} width={12} height={12} fill="none" stroke="#ffd166" strokeWidth={2} />}
                  {snap.k === "orta" && <polygon points={`${X(snap.p[0])},${Y(snap.p[1]) - 7} ${X(snap.p[0]) - 7},${Y(snap.p[1]) + 6} ${X(snap.p[0]) + 7},${Y(snap.p[1]) + 6}`} fill="none" stroke="#ffd166" strokeWidth={2} />}
                  {snap.k === "merkez" && <circle cx={X(snap.p[0])} cy={Y(snap.p[1])} r={7} fill="none" stroke="#ffd166" strokeWidth={2} />}
                  {snap.k === "kesişim" && <path d={`M${X(snap.p[0]) - 6} ${Y(snap.p[1]) - 6}L${X(snap.p[0]) + 6} ${Y(snap.p[1]) + 6}M${X(snap.p[0]) - 6} ${Y(snap.p[1]) + 6}L${X(snap.p[0]) + 6} ${Y(snap.p[1]) - 6}`} stroke="#ffd166" strokeWidth={2} />}
                  {snap.k === "dik" && <path d={`M${X(snap.p[0]) - 6} ${Y(snap.p[1]) + 6}H${X(snap.p[0]) + 6}M${X(snap.p[0])} ${Y(snap.p[1]) + 6}V${Y(snap.p[1]) - 6}`} stroke="#ffd166" strokeWidth={2} fill="none" />}
                  <text x={X(snap.p[0]) + 10} y={Y(snap.p[1]) - 10} fill="#ffd166" fontSize={11}>{snap.k}</text>
                </g>
              )}
              {cur && tool !== "select" && !drag && (() => { const p = snapAt(cur, lastPt).p; return <g pointerEvents="none" stroke="#9aa4b2" strokeWidth={0.6}><line x1={X(p[0])} y1={0} x2={X(p[0])} y2={size.h} strokeOpacity={0.35} /><line x1={0} y1={Y(p[1])} x2={size.w} y2={Y(p[1])} strokeOpacity={0.35} /></g>; })()}
            </svg>
          </div>
          <div className="cad-cmd">
            <div className="cad-log">{log.map((l, i) => <div key={i}>{l}</div>)}</div>
            <div className="cad-input">
              <span>{promptText}</span>
              <input ref={cmdRef} value={cmd} onChange={(e) => setCmd(e.target.value)} onKeyDown={onKey} placeholder={phase === "text" ? "Yazı" : "komut, koordinat (3,4  @2,0  @5<90) ya da mesafe"} spellCheck={false} autoComplete="off" />
            </div>
            <div className="cad-status">
              <span className="mono">{status}</span>
              <span className="spacer" />
              <button className={osnap ? "on" : ""} onClick={() => setOsnap(!osnap)} title="Nesne yakalama: uç, orta, merkez, kesişim, dik (F3)">YAKALA</button>
              <button className={grid ? "on" : ""} onClick={() => setGrid(!grid)} title="Izgaraya oturt (F9)">IZGARA</button>
              <select value={gridStep} onChange={(e) => setGridStep(parseFloat(e.target.value))} title="Izgara adımı">
                {[0.01, 0.05, 0.1, 0.25, 0.5, 1].map((g) => <option key={g} value={g}>{g * 100} cm</option>)}
              </select>
              <button className={ortho ? "on" : ""} onClick={() => setOrtho(!ortho)} title="Yalnız yatay / düşey (F8)">ORTHO</button>
            </div>
          </div>
        </div>
        <aside className="cad-side">
          <section>
            <h4>Özellikler</h4>
            {!selected.length && <div className="muted small">Seçim yok. Bir nesneye tıklayın ya da çerçeve çizin. Ctrl+A tümü.</div>}
            {selected.length > 0 && (
              <>
                <div className="small">{selected.length === 1 ? TYPE_NAMES[selected[0].type] + (one?.type === "open" ? ` · ${OPEN_KINDS.find((k) => k.id === one.kind)?.label}` : "") : `${selected.length} nesne`}</div>
                <label className="cad-field">Katman<select value={selected.every((e) => e.layer === selected[0].layer) ? selected[0].layer : ""} onChange={(e) => commit(sheet.ents.map((q) => (sel.has(q.id) ? { ...q, layer: e.target.value } : q)))}>
                  {!selected.every((e) => e.layer === selected[0].layer) && <option value="">(karışık)</option>}
                  {layers.map((l) => <option key={l.name} value={l.name}>{l.name}</option>)}
                </select></label>
                {selected.length > 1 && selected.every((e) => e.type === "wall") && num("Kalınlık (m)", (selected[0] as { t: number }).t, (t) => commit(sheet.ents.map((q) => (sel.has(q.id) && q.type === "wall" ? { ...q, t } : q))))}
                {one && (one.type === "line" || one.type === "wall") && (
                  <>
                    {num("Uzunluk (m)", dist(one.a, one.b), (l) => patch(one.id, (q) => { const e = q as typeof one; const u = sub(e.b, e.a), d = Math.hypot(u[0], u[1]) || 1; return { ...e, b: add(e.a, [(u[0] / d) * l, (u[1] / d) * l]) }; }))}
                    {num("Açı (°)", angOf(sub(one.b, one.a)), (a) => patch(one.id, (q) => { const e = q as typeof one; const l = dist(e.a, e.b); return { ...e, b: add(e.a, [dirOf(a)[0] * l, dirOf(a)[1] * l]) }; }), 1)}
                    {one.type === "wall" && num("Kalınlık (m)", one.t, (t) => patch(one.id, (q) => ({ ...q, t }) as CadEnt))}
                    <div className="muted small">Başlangıç {f2(one.a[0])}, {f2(one.a[1])} · bitiş {f2(one.b[0])}, {f2(one.b[1])}</div>
                  </>
                )}
                {one?.type === "circle" && <>{num("Yarıçap (m)", one.r, (r) => patch(one.id, (q) => ({ ...q, r }) as CadEnt))}<div className="muted small">Alan {f2(Math.PI * one.r * one.r)} m²</div></>}
                {one?.type === "arc" && num("Yarıçap (m)", one.r, (r) => patch(one.id, (q) => ({ ...q, r }) as CadEnt))}
                {one?.type === "text" && (
                  <>
                    <label className="cad-field">Yazı<textarea rows={2} value={one.s} onChange={(e) => patch(one.id, (q) => ({ ...q, s: e.target.value }) as CadEnt)} /></label>
                    {num("Yükseklik (m)", one.h, (h) => patch(one.id, (q) => ({ ...q, h }) as CadEnt))}
                    {num("Açı (°)", one.rot ?? 0, (rot) => patch(one.id, (q) => ({ ...q, rot }) as CadEnt), 1)}
                  </>
                )}
                {one?.type === "open" && (
                  <>
                    <label className="cad-field">Tür<select value={one.kind} onChange={(e) => patch(one.id, (q) => ({ ...q, kind: e.target.value as CadOpenKind, layer: e.target.value === "window" || e.target.value === "balconyDoor" ? "A-PENCERE" : "A-KAPI" }) as CadEnt)}>{OPEN_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
                    {num("Genişlik (m)", one.w, (w) => patch(one.id, (q) => ({ ...q, w }) as CadEnt))}
                    <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                      <button className="btn small" onClick={() => patch(one.id, (q) => ({ ...q, swing: -(q as typeof one).swing }) as CadEnt)}>Açılışı çevir</button>
                      <button className="btn small" onClick={() => patch(one.id, (q) => ({ ...q, hand: -(q as typeof one).hand }) as CadEnt)}>Menteşeyi çevir</button>
                    </div>
                    <div className="muted small">Sürükleyerek duvar boyunca taşıyın; duvar boşluğu kapıyla birlikte kayar.</div>
                  </>
                )}
                {one?.type === "pline" && (
                  <>
                    <label className="cad-check"><input type="checkbox" checked={!!one.closed} onChange={(e) => patch(one.id, (q) => ({ ...q, closed: e.target.checked }) as CadEnt)} /> Kapalı</label>
                    <div className="muted small">{one.pts.length} köşe · uzunluk {f2(segments(one).reduce((s, [a, b]) => s + dist(a, b), 0))} m{one.closed ? ` · alan ${f2(Math.abs(polyArea(one.pts)))} m²` : ""}</div>
                  </>
                )}
                {one?.type === "hatch" && (
                  <>
                    <label className="cad-field">Desen<select value={one.pat} onChange={(e) => patch(one.id, (q) => ({ ...q, pat: e.target.value }) as CadEnt)}><option value="ansi31">Eğik (ANSI31)</option><option value="ansi37">Kafes (ANSI37)</option><option value="solid">Dolu</option></select></label>
                    <div className="muted small">Alan {f2(Math.abs(polyArea(one.pts)))} m²</div>
                  </>
                )}
                {one?.type === "dim" && <div className="muted small">Ölçü {f2(dist(one.a, one.b))} m · çizgiyi ortadaki tutamaktan kaydırın. Uzunluk {f2(dist(...dimLine(one)))}.</div>}
                <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                  <button className="btn small" onClick={() => setTool("move")}>Taşı</button>
                  <button className="btn small" onClick={() => setTool("copy")}>Kopyala</button>
                  <button className="btn small" onClick={() => setTool("rotate")}>Döndür</button>
                  <button className="btn small" onClick={() => setTool("erase")}>Sil</button>
                </div>
              </>
            )}
          </section>
          <section>
            <h4>Katmanlar</h4>
            <div className="cad-layers">
              {layers.map((l) => (
                <div key={l.name} className={`cad-layer ${curLayer === l.name ? "cur" : ""}`}>
                  <button className="eye" title={l.visible === false ? "Göster" : "Gizle"} onClick={() => patchLayer(l.name, { visible: l.visible === false })}>{l.visible === false ? "◌" : "●"}</button>
                  <button className="eye" title={l.locked ? "Kilidi aç" : "Kilitle"} onClick={() => patchLayer(l.name, { locked: !l.locked })}>{l.locked ? "🔒" : "🔓"}</button>
                  <input type="color" value={l.color} onChange={(e) => patchLayer(l.name, { color: e.target.value })} title="Ekran rengi" />
                  <button className="name" onClick={() => setCurLayer(curLayer === l.name ? null : l.name)} title="Geçerli katman yap">{l.name}</button>
                  <span className="muted small">{ents.filter((e) => e.layer === l.name).length || ""}</span>
                </div>
              ))}
            </div>
            <button className="link small" onClick={() => {
              const n = window.prompt("Yeni katman adı (ör. A-PEYZAJ):")?.trim().toLocaleUpperCase("tr");
              if (n && !layers.some((l) => l.name === n)) { setLayers([...layers, { name: n, color: "#7dd3fc" }]); setCurLayer(n); }
            }}>+ Katman ekle</button>
          </section>
          <section className="muted small">
            <h4>Kısayollar</h4>
            <div>Enter / Boşluk / sağ tık: bitir · yinele<br />Esc: iptal · Delete: sil · Ctrl+Z / Ctrl+Y<br />Tekerlek: yakınlaştır · orta tuş ya da Shift+sürükle: kaydır<br />
            Koordinat: <code>3,4</code> mutlak · <code>@2,0</code> göreli · <code>@5&lt;90</code> kutupsal · sayı: imleç yönünde mesafe<br />
            F3 yakalama · F8 ortho · F9 ızgara</div>
          </section>
        </aside>
      </div>
    </div>
  );
}

const TYPE_NAMES: Record<CadEnt["type"], string> = { line: "Çizgi", pline: "Çoklu çizgi", circle: "Daire", arc: "Yay", text: "Yazı", dim: "Ölçü", wall: "Duvar", open: "Açıklık", hatch: "Tarama" };
