// Yerleşimden Three.js modeli üretir. Plan (x, y) → sahne (x, -?) eşlemesi:
// sahne X = plan x, sahne Y = yükseklik (z), sahne Z = plan y (ön cephe z=0, arka cephe z=D).
import * as THREE from "three";
import type { BuildingLayout, FloorLayout, Opening } from "./layout";
import { ZONE_COLORS, commonStairs, near, siteLevels } from "./layout";
import { furnishFloor } from "./furniture";
import { applyInteriorPalette, furnitureMesh, lightMesh } from "./furniture3d";
import { interiorStyle, lightingPlan, type InteriorPalette } from "./interior";
import { DEFAULT_MATERIALS, normalizeFacade, type Facade, type Materials } from "../shared/schema";
import { macroVariation, textureSet, texturedMaterial, worldUV } from "./materials3d";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { legacyStairInfo, stairGeom, type StairInfo } from "./stair";
import { floorRects, openingFacing, slabCells, unionCells } from "./massing";
import type { Rect } from "./layout";
import { structurePlan } from "./structure";
import { mepPlan } from "./mep";
import { SMART_COLORS, smartMarkers, type SmartMarker } from "./smarthome";

/** 3D katmanları: ayrık görünümde ve katman listesinde tek tek açılıp kapanır */
export type LayerId = "tasiyici" | "doseme" | "duvar" | "mobilya" | "tesisat" | "akilli" | "cati" | "cevre" | "imar";
export const LAYERS: { id: LayerId; label: string; color: string; on: boolean }[] = [
  { id: "cati", label: "Çatı", color: "#7b4a36", on: true },
  { id: "duvar", label: "Duvar ve doğrama", color: "#d9cfbd", on: true },
  { id: "tasiyici", label: "Taşıyıcı (kolon, kiriş)", color: "#8f9bab", on: false },
  { id: "tesisat", label: "Tesisat (şaft, su, elektrik)", color: "#2f7fd8", on: false },
  { id: "akilli", label: "Akıllı ev cihazları (Youvam)", color: "#10b981", on: false },
  { id: "mobilya", label: "Mobilya", color: "#b08a63", on: true },
  { id: "doseme", label: "Döşeme ve merdiven", color: "#bdb7ad", on: true },
  { id: "cevre", label: "Arsa ve peyzaj", color: "#9bbf7a", on: true },
  { id: "imar", label: "İmar zarfı ve parsel sınırı", color: "#c0392b", on: false },
];

/** İmar zarfı: yapı yaklaşma sınırı poligonu Hmax'a kadar yarı saydam prizma; parsel sınırı ve bahçe mesafesi çizgisi.
 *  Koordinatlar binanın yerel eksenindedir (x = arsa x − ox, z = arsa y − oy). top: zarfın üst kotu (±0.00'a göre). */
export function zoningEnvelope3D(parcel: { x: number; y: number }[], envelope: { x: number; y: number }[], ox: number, oy: number, base: number, top: number): THREE.Group {
  const g = new THREE.Group();
  g.name = "İmar zarfı";
  g.userData.layer = "imar";
  const loop = (pts: { x: number; y: number }[], y: number, color: number) => {
    const geo = new THREE.BufferGeometry().setFromPoints([...pts, pts[0]].map((q) => new THREE.Vector3(q.x - ox, y, q.y - oy)));
    const l = new THREE.Line(geo, new THREE.LineBasicMaterial({ color }));
    l.userData.layer = "imar";
    return l;
  };
  if (parcel.length >= 3) g.add(loop(parcel, base + 0.06, 0x222222));
  if (envelope.length >= 3 && top > base) {
    // Shape düzlemi (x, -z): ExtrudeGeometry +z yönünde uzatır, sonra x ekseni etrafında çevrilir
    const shape = new THREE.Shape(envelope.map((q) => new THREE.Vector2(q.x - ox, -(q.y - oy))));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: top - base, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, base, 0);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xc0392b, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }));
    m.name = "Yapı yaklaşma sınırı (Hmax)";
    m.userData.layer = "imar";
    m.renderOrder = 5;
    g.add(m);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xc0392b, transparent: true, opacity: 0.7 }));
    edges.userData.layer = "imar";
    g.add(edges);
  }
  return g;
}
export const defaultLayers = (): Record<LayerId, boolean> => Object.fromEntries(LAYERS.map((l) => [l.id, l.on])) as Record<LayerId, boolean>;

/** Hücreleri dış kenarlarında yarım duvar kalınlığı kadar genişletir (döşeme duvar dış yüzüne kadar). */
function grow(cells: Rect[], e: number): Rect[] {
  const inAny = (x: number, y: number) => cells.some((c) => x > c.x + 1e-6 && x < c.x + c.w - 1e-6 && y > c.y + 1e-6 && y < c.y + c.h - 1e-6);
  return cells.map((c) => {
    const l = inAny(c.x - 0.02, c.y + c.h / 2) ? 0 : e, r = inAny(c.x + c.w + 0.02, c.y + c.h / 2) ? 0 : e;
    const f = inAny(c.x + c.w / 2, c.y - 0.02) ? 0 : e, b = inAny(c.x + c.w / 2, c.y + c.h + 0.02) ? 0 : e;
    return { x: c.x - l, y: c.y - f, w: c.w + l + r, h: c.h + f + b };
  });
}

export interface ModelOptions {
  showRoof: boolean;
  /** Bu kata kadar (dahil) göster; null = hepsi */
  maxLevel: number | null;
  /** Üst katın duvarlarını kesip içini gösterme (maket görünümü) */
  cutaway: boolean;
  /** Dokulu malzemeler, peyzaj (ağaç, yol, yürüme yolu) */
  realistic?: boolean;
  materials?: Materials;
  /** Cephe dili (renkler, vurgu yeri, korkuluk); referans görselden okunur */
  facade?: Facade;
  /** Giriş kapısının arsadaki yerine giden yürüme yolu için */
  entranceX?: number;
  /** Diğer blokların (yerel koordinatta) alanları: ağaç konmaz */
  avoid?: { x: number; y: number; w: number; d: number }[];
  /** Havuz (bina yerel koordinatında) */
  pool?: { x: number; y: number; w: number; h: number } | null;
  /** Açık otopark park yerleri (bina yerel koordinatında); vaziyet planındaki yerleşimle aynı */
  parking?: { x: number; y: number; w: number; h: number; dir: "dik" | "paralel" | "yan" }[];
  /** Tüm görünen katlarda mobilya (iç mekân gezintisi / düzenleme); kesik görünümde her zaman gösterilir */
  furniture?: boolean;
  /** İç mekân üslubu (mobilya, iç duvar ve döşeme renkleri); bkz. INTERIOR_STYLES */
  interiorStyle?: string;
  /** Gezintide tavan armatürleri (aydınlatma planı) */
  lights?: boolean;
  /** Ayrık görünüm: katlar arasına eklenen boşluk (m); 0 / yok = bitişik */
  explode?: number;
  /** Katman görünürlüğü (verilmeyen katman varsayılan değerini alır) */
  layers?: Partial<Record<LayerId, boolean>>;
}

const BASE = {
  wall: new THREE.MeshStandardMaterial({ color: 0xf2ece2, roughness: 0.9 }),
  wallStone: new THREE.MeshStandardMaterial({ color: 0xd9cfbd, roughness: 0.95 }),
  inner: new THREE.MeshStandardMaterial({ color: 0xfbfaf7, roughness: 0.9 }),
  slab: new THREE.MeshStandardMaterial({ color: 0xbdb7ad, roughness: 0.8 }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x9cc3de, roughness: 0.05, transmission: 0.6, transparent: true, opacity: 0.45, metalness: 0.1 }),
  frame: new THREE.MeshStandardMaterial({ color: 0x3c3c40, roughness: 0.6 }),
  door: new THREE.MeshStandardMaterial({ color: 0xa47448, roughness: 0.7 }),
  roof: new THREE.MeshStandardMaterial({ color: 0x7b4a36, roughness: 0.85, side: THREE.DoubleSide }),
  ground: new THREE.MeshStandardMaterial({ color: 0xc9d8b6, roughness: 1 }),
  stair: new THREE.MeshStandardMaterial({ color: 0xd6d1c8, roughness: 0.8 }),
  furn: new THREE.MeshStandardMaterial({ color: 0xb08a63, roughness: 0.8 }),
  rail: new THREE.MeshStandardMaterial({ color: 0x2f3033, roughness: 0.4, metalness: 0.6 }),
};
/** Korkuluk yüksekliği: Planlı Alanlar İmar Yönetmeliği balkon, teras, galeri ve merdiven boşluğu korkulukları için en az 1.10 m */
export const RAIL_H = 1.1;
/** Bitmiş döşeme dış zeminden bu kadar yüksekse düşme tehlikesi var: korkuluk ve taşıyıcı gerekir */
const DROP = 0.6;
/** Katın dışındaki bitmiş zemin (yol altı arsada arsa / teras kotu, düz arsada yol kotu) */
function outsideGround(L: BuildingLayout) {
  return siteLevels(L).grade;
}
let mats: typeof BASE & { gable?: THREE.Material; accent?: THREE.Material } = { ...BASE };
let fac: Facade = normalizeFacade(undefined);
/** İç mekân paleti (iç duvar boyası, parke ve seramik tonu) */
let pal: InteriorPalette = interiorStyle(null).palette;

const REAL_GLASS = new THREE.MeshPhysicalMaterial({ color: 0x8fa6b0, roughness: 0.03, metalness: 0.0, transparent: true, opacity: 0.22, clearcoat: 1, depthWrite: false });
/** Pencere camı: koyu, gökyüzünü yansıtan çift cam. Gece için üç tür (parlak yanan, loş, sönük) — her pencere birine düşer. */
const WINDOW_GLASS = [0, 1, 2].map(() => new THREE.MeshPhysicalMaterial({ color: 0x23323c, roughness: 0.02, metalness: 0.15, transparent: true, opacity: 0.78, ior: 1.52, specularIntensity: 1, envMapIntensity: 1 }));
const GLOW = [{ c: 0xffb662, k: 1 }, { c: 0xffd29a, k: 0.55 }, { c: 0x000000, k: 0 }];
/** Gece görünümü: pencereler içeriden yanan sıcak ışıkla parlar (0 = kapalı). Bahçe lambaları da yanar. */
export function setGlassGlow(v: number) {
  REAL_GLASS.emissive.set(0x000000);
  WINDOW_GLASS.forEach((m, i) => {
    const on = v > 0 && GLOW[i].k > 0;
    m.emissive.set(on ? GLOW[i].c : 0x000000);
    m.emissiveIntensity = v * GLOW[i].k;
    m.opacity = on ? 0.92 : 0.78;
    m.metalness = on ? 0 : 0.15;
  });
  LAMP.emissiveIntensity = v > 0.9 ? 6 : v > 0 ? 1.2 : 0;
}
/** İçeriden bakarken cam saydam (dışarısı görünsün), dışarıdan koyu ve yansıtıcı */
export function setGlassInside(inside: boolean) {
  for (const m of WINDOW_GLASS) if (!m.emissiveIntensity) { m.opacity = inside ? 0.22 : 0.78; m.metalness = inside ? 0 : 0.15; }
}
/** Cam yansıması için gökyüzü haritası (sahnenin genel çevre ışığından bağımsız, daha güçlü) */
export function setGlassEnv(tex: THREE.Texture | null, intensity: number) {
  for (const m of [...WINDOW_GLASS, REAL_GLASS]) { m.envMap = tex; m.envMapIntensity = intensity; m.needsUpdate = true; }
}
/** Bahçe lambalarının başlığı */
const LAMP = new THREE.MeshStandardMaterial({ color: 0xfff1d6, emissive: 0xffc77a, emissiveIntensity: 0, roughness: 0.4 });
const windowGlass = (key: number) => WINDOW_GLASS[[0, 0, 1, 0, 2, 1, 0, 2][Math.abs(Math.round(key * 7.31)) % 8]];
const REAL_FRAME = new THREE.MeshStandardMaterial({ color: 0x2e3033, roughness: 0.45, metalness: 0.5 });
const REAL_SLAB = new THREE.MeshStandardMaterial({ color: 0xd8d4cc, roughness: 0.85 });

const hexNum = (h: string) => parseInt(h.slice(1), 16);
/** Sıva türü malzemelerde beyaz doku cephe rengiyle boyanır; diğerlerinde (taş, tuğla, ahşap, beton) doku rengi korunur, hafifçe tonlanır. */
function facadeMat(kind: Materials["wall"], color: string, side?: THREE.Side) {
  if (kind.startsWith("siva")) return texturedMaterial("siva_beyaz", { color: hexNum(color), side });
  const c = new THREE.Color(color);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  // açık bir ton: dokunun deseni kalır, rengi görsele yaklaşır
  const tint = new THREE.Color().setHSL(hsl.h, Math.min(0.35, hsl.s), Math.max(0.78, hsl.l));
  return texturedMaterial(kind, { color: tint.getHex(), side });
}

function useMaterials(opts: ModelOptions) {
  fac = normalizeFacade(opts.facade, opts.materials ?? DEFAULT_MATERIALS);
  applyInteriorPalette(opts.interiorStyle);
  pal = interiorStyle(opts.interiorStyle).palette;
  const paint = opts.interiorStyle ? pal.wall : null;
  if (!opts.realistic) { mats = { ...BASE, accent: BASE.wallStone, ...(paint != null ? { inner: new THREE.MeshStandardMaterial({ color: paint, roughness: 0.9 }) } : {}) }; return; }
  const m = opts.materials ?? DEFAULT_MATERIALS;
  const roof =
    m.roof === "kiremit" ? texturedMaterial("tile", { side: THREE.DoubleSide, color: opts.facade ? new THREE.Color(fac.roofColor).lerp(new THREE.Color(0xffffff), 0.55).getHex() : undefined })
    : new THREE.MeshStandardMaterial({ color: opts.facade ? hexNum(fac.roofColor) : m.roof === "koyu_metal" ? 0x3a3d40 : 0x9a9d9f, roughness: 0.45, metalness: 0.55, side: THREE.DoubleSide });
  const wall = opts.facade ? facadeMat(m.wall, fac.wallColor) : texturedMaterial(m.wall);
  const accent = opts.facade ? facadeMat(m.accent, fac.accentColor) : texturedMaterial(m.accent);
  const frame = opts.facade ? new THREE.MeshStandardMaterial({ color: hexNum(fac.frameColor), roughness: 0.45, metalness: 0.4 }) : REAL_FRAME;
  mats = {
    ...BASE,
    wall,
    // zemin kat duvarı: vurgu yeri "zemin" ise vurgu malzemesi
    wallStone: fac.accentPlacement === "zemin" ? accent : wall,
    accent,
    inner: texturedMaterial("inner", paint != null && paint !== 0xfbfaf7 ? { color: paint } : {}),
    slab: REAL_SLAB,
    glass: REAL_GLASS,
    frame,
    rail: opts.facade ? frame : BASE.rail,
    door: texturedMaterial("ahsap"),
    roof,
    ground: texturedMaterial("grass"),
    gable: opts.facade ? facadeMat(m.wall, fac.wallColor, THREE.DoubleSide) : texturedMaterial(m.wall, { side: THREE.DoubleSide }),
  };
}

/** Vurgu malzemesinin köşe, dikey şerit ya da pencere çerçevesi olarak eklenmesi; saçak/silme bantları */
function addFacadeAccents(root: THREE.Group, L: BuildingLayout, visible: FloorLayout[]) {
  if (!visible.length) return;
  const acc = mats.accent ?? mats.wallStone;
  const z0 = visible[0].z;
  const top = visible[visible.length - 1].z + L.H;
  const h = top - z0;
  const t = L.extWall;
  const g = new THREE.Group();
  g.name = "Cephe vurguları";
  if (fac.accentPlacement === "kose" && !L.massing) {
    const w = Math.min(1.2, L.W * 0.08);
    for (const [x, z] of [[0, 0], [L.W, 0], [0, L.D], [L.W, L.D]] as const) {
      g.add(box(w, h, 0.06, acc, x + (x === 0 ? w / 2 - t / 2 : -w / 2 + t / 2), z0 + h / 2, z + (z === 0 ? -t / 2 - 0.03 : t / 2 + 0.03)));
      g.add(box(0.06, h, w, acc, x + (x === 0 ? -t / 2 - 0.03 : t / 2 + 0.03), z0 + h / 2, z + (z === 0 ? w / 2 - t / 2 : -w / 2 + t / 2)));
    }
  } else if (fac.accentPlacement === "dikey_serit") {
    // ön cephede giriş aksında (yoksa ortada) tam yükseklik vurgu şeridi
    const ent = L.floors[0]?.openings.find((o) => o.kind === "entrance" && o.orient === "h" && o.line <= 0.01);
    const cx = ent?.center ?? L.W / 2;
    const w = Math.min(2.4, L.W * 0.18);
    g.add(box(w, h + 0.3, 0.12, acc, Math.min(L.W - w / 2, Math.max(w / 2, cx)), z0 + (h + 0.3) / 2, -t / 2 - 0.06));
  }
  if (fac.accentPlacement === "cerceve" || fac.shutters) {
    for (const f of visible)
      for (const o of f.openings) {
        if (!o.exterior || o.kind !== "window") continue;
        const off = o.line <= 0.01 || (o.orient === "v" && o.line <= 0.01) ? -t / 2 - 0.04 : t / 2 + 0.04;
        const hh = o.head - o.sill;
        const zc = f.z + o.sill + hh / 2;
        const put = (len: number, hgt: number, d: number, m: THREE.Material, c: number, z: number, out: number) =>
          o.orient === "h" ? box(len, hgt, d, m, c, z, o.line + out) : box(d, hgt, len, m, o.line + out, z, c);
        if (fac.accentPlacement === "cerceve") {
          const fw = 0.14;
          g.add(put(o.width + 2 * fw, fw, 0.08, acc, o.center, f.z + o.head + fw / 2, off));
          g.add(put(o.width + 2 * fw, fw, 0.1, acc, o.center, f.z + o.sill - fw / 2, off));
          g.add(put(fw, hh, 0.08, acc, o.center - o.width / 2 - fw / 2, zc, off));
          g.add(put(fw, hh, 0.08, acc, o.center + o.width / 2 + fw / 2, zc, off));
        }
        if (fac.shutters && o.width <= 2.2) {
          const sw = o.width / 2;
          const sm = mats.door;
          g.add(put(sw, hh, 0.04, sm, o.center - o.width / 2 - sw / 2 - 0.05, zc, off * 1.3));
          g.add(put(sw, hh, 0.04, sm, o.center + o.width / 2 + sw / 2 + 0.05, zc, off * 1.3));
        }
      }
  }
  if (fac.cornice && !L.massing) {
    for (const f of visible.slice(1)) {
      g.add(box(L.W + t + 0.16, 0.16, 0.12, mats.slab, L.W / 2, f.z - 0.05, -t / 2 - 0.06));
      g.add(box(L.W + t + 0.16, 0.16, 0.12, mats.slab, L.W / 2, f.z - 0.05, L.D + t / 2 + 0.06));
    }
    g.add(box(L.W + t + 0.3, 0.22, L.D + t + 0.3, mats.slab, L.W / 2, top + 0.02, L.D / 2));
  }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  root.add(g);
}

function box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, name?: string) {
  const geo = new THREE.BoxGeometry(Math.max(w, 0.001), Math.max(h, 0.001), Math.max(d, 0.001));
  const tile = (mat as THREE.Material).userData?.tile as number | undefined;
  if (tile) worldUV(geo, new THREE.Vector3(x, y, z), tile);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  if (name) m.name = name;
  return m;
}

/** Cephe ayrıntıları: pergola, güneş kırıcı lameller, giriş çerçevesi, üst kat kutu çerçevesi, çatı feneri. */
function addFacadeDetails(root: THREE.Group, L: BuildingLayout, visible: FloorLayout[], withRoof: boolean) {
  const det = new Set(fac.details ?? []);
  if (!det.size || !visible.length) return;
  const g = new THREE.Group();
  g.name = "Cephe ayrıntıları";
  const wood = mats.door;
  const acc = mats.accent ?? mats.wallStone;
  const above = visible.filter((f) => f.z >= 0);
  const ground = above[0];
  const out = (side: string): [number, number] => (side === "front" ? [0, -1] : side === "back" ? [0, 1] : side === "left" ? [-1, 0] : [1, 0]);

  if (det.has("gunes_kirici")) {
    for (const f of above)
      for (const o of f.openings) {
        if (!o.exterior || o.kind !== "window" || o.width < 1.8 || o.sill > 0.6) continue;
        const side = openingFacing(f, L, o);
        if (!side) continue;
        const [dx, dz] = out(side);
        const h = o.head - o.sill + 0.3, zc = f.z + o.sill + h / 2 - 0.1;
        // pencerenin yarısını örten lamel dizisi (manzara açık kalır)
        const span = o.width * 0.5, start = o.center - o.width / 2;
        for (let u = start + 0.08; u <= start + span; u += 0.22) {
          if (o.orient === "h") g.add(box(0.05, h, 0.16, wood, u, zc, o.line + dz * 0.28));
          else g.add(box(0.16, h, 0.05, wood, o.line + dx * 0.28, zc, u));
        }
      }
  }
  if (det.has("giris_cercevesi") && ground) {
    const e = ground.openings.find((o) => o.kind === "entrance" && o.width < 2);
    const side = e && openingFacing(ground, L, e);
    if (e && side) {
      const [dx, dz] = out(side);
      const d = 0.7, w = e.width + 0.9, h = e.head + 0.35, t = 0.2;
      const put = (len: number, hh: number, c: number, y: number) =>
        e.orient === "h" ? box(len, hh, d, acc, c, y, e.line + dz * (d / 2 + 0.1)) : box(d, hh, len, acc, e.line + dx * (d / 2 + 0.1), y, c);
      g.add(put(t, h, e.center - w / 2, ground.z + h / 2));
      g.add(put(t, h, e.center + w / 2, ground.z + h / 2));
      g.add(put(w + t, t, e.center, ground.z + h));
    }
  }
  if (det.has("kutu_cerceve") && above.length > 1) {
    // en üst katın sokak cephesini saran ince çerçeve
    const f = above[above.length - 1];
    const xs = floorRects(f, L).filter((r) => r.y < 0.02);
    if (xs.length) {
      const x0 = Math.min(...xs.map((r) => r.x)) - L.extWall / 2, x1 = Math.max(...xs.map((r) => r.x + r.w)) + L.extWall / 2;
      const d = 0.45, t = 0.16, zf = -L.extWall / 2 - d / 2, h = L.H + (withRoof && L.roof === "duz" ? L.roofHeight : 0);
      g.add(box(x1 - x0, t, d, mats.slab, (x0 + x1) / 2, f.z + t / 2 - L.slab, zf));
      g.add(box(x1 - x0, t, d, mats.slab, (x0 + x1) / 2, f.z + h - t / 2, zf));
      g.add(box(t, h + L.slab, d, mats.slab, x0 + t / 2, f.z + h / 2 - L.slab / 2, zf));
      g.add(box(t, h + L.slab, d, mats.slab, x1 - t / 2, f.z + h / 2 - L.slab / 2, zf));
    }
  }
  if (det.has("pergola") && ground) {
    // bahçe cephesinde, en büyük yaşam mekânının önünde
    const hosts = ground.rooms.filter((r) => ["salon", "yemek", "mutfak"].includes(r.type)).sort((a, b) => b.rect.y + b.rect.h - (a.rect.y + a.rect.h) || b.rect.w - a.rect.w);
    const host = hosts[0];
    if (host) {
      const y0 = Math.max(host.rect.y + host.rect.h, ...ground.outdoor.filter((o) => o.carved === "sundurma" && o.rect.x < host.rect.x + host.rect.w && o.rect.x + o.rect.w > host.rect.x).map((o) => o.rect.y + o.rect.h)) + L.extWall / 2;
      const w = Math.min(Math.max(3, host.rect.w), 5.5), dp = 3, x0 = Math.min(L.W - w, Math.max(0, host.rect.x + host.rect.w / 2 - w / 2));
      const top = ground.z + 2.5;
      for (const x of [x0 + 0.08, x0 + w - 0.08]) g.add(box(0.14, 2.5 + 0.3, 0.14, wood, x, ground.z + 1.1, y0 + dp - 0.08));
      g.add(box(w, 0.18, 0.1, wood, x0 + w / 2, top, y0 + dp - 0.08));
      g.add(box(w, 0.18, 0.1, wood, x0 + w / 2, top, y0 + 0.06));
      for (let x = x0 + 0.15; x <= x0 + w - 0.1; x += 0.45) g.add(box(0.07, 0.14, dp + 0.4, wood, x, top + 0.16, y0 + dp / 2));
      const gy = outsideGround(L);
      if (ground.z - gy > DROP) {
        // dış zemin aşağıda (yol altı arsa): veranda havada bir teras olur; döşeme, korkuluk ve zemine inen dikmeler
        g.add(box(w, 0.18, dp, mats.slab, x0 + w / 2, ground.z - 0.1, y0 + dp / 2, "Veranda"));
        const ph = RAIL_H - 0.05, z1 = y0 + dp;
        g.add(box(w, ph, 0.03, mats.glass, x0 + w / 2, ground.z + ph / 2, z1));
        g.add(box(w, 0.05, 0.06, mats.rail, x0 + w / 2, ground.z + RAIL_H - 0.025, z1, "Korkuluk"));
        for (const x of [x0, x0 + w]) {
          g.add(box(0.03, ph, dp, mats.glass, x, ground.z + ph / 2, y0 + dp / 2));
          g.add(box(0.06, 0.05, dp, mats.rail, x, ground.z + RAIL_H - 0.025, y0 + dp / 2));
        }
        const ch = ground.z - 0.19 - gy;
        for (const x of [x0 + 0.08, x0 + w - 0.08]) g.add(box(0.25, ch, 0.25, mats.slab, x, gy + ch / 2, z1 - 0.15, "Veranda taşıyıcısı"));
      } else g.add(box(w, 0.06, dp, mats.slab, x0 + w / 2, ground.z - L.slab + 0.03, y0 + dp / 2, "Veranda"));
    }
  }
  if (det.has("cati_feneri") && withRoof && L.roof === "duz" && L.stair) {
    const st = L.stair, top = L.totalHeight;
    const w = Math.min(st.w, 1.8), d = Math.min(st.h, 2.4);
    // döşemede boşluk bırakılır (buildRoof), çevresinde 15 cm su basmanı
    for (const [cw, cd, cx, cz] of [[w + 0.3, 0.15, st.x + st.w / 2, st.y + st.h / 2 - d / 2 - 0.075], [w + 0.3, 0.15, st.x + st.w / 2, st.y + st.h / 2 + d / 2 + 0.075], [0.15, d, st.x + st.w / 2 - w / 2 - 0.075, st.y + st.h / 2], [0.15, d, st.x + st.w / 2 + w / 2 + 0.075, st.y + st.h / 2]] as const)
      g.add(box(cw, 0.15, cd, mats.slab, cx, top + 0.075, cz));
    g.add(box(w, 0.7, d, mats.glass, st.x + st.w / 2, top + 0.35, st.y + st.h / 2, "Çatı feneri"));
    g.add(box(w + 0.1, 0.06, d + 0.1, mats.frame, st.x + st.w / 2, top + 0.73, st.y + st.h / 2));
  }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  root.add(g);
}

export function buildModel(L: BuildingLayout, opts: ModelOptions, site?: { width: number; depth: number; offsetX: number; offsetY: number }): THREE.Group {
  useMaterials(opts);
  const root = new THREE.Group();
  root.name = "Bina";
  const visible = L.floors.filter((f) => opts.maxLevel == null || f.level <= opts.maxLevel);
  const topVisible = visible[visible.length - 1];
  const isTopAll = !topVisible || topVisible.level === L.floors[L.floors.length - 1].level;

  // Arsa zemini
  if (site) {
    const slope = L.siteSlope ?? 0;
    const pg = slope ? new THREE.PlaneGeometry(site.width, site.depth, Math.ceil(site.width / 0.75), Math.ceil(site.depth / 0.75)) : new THREE.PlaneGeometry(site.width, site.depth);
    if (slope) {
      // eğimli arsa: bina ve çevresi düz platform, platformun dışında doğal zemin eğimle sürer (şev / istinat)
      const pos = pg.attributes.position, cx = site.width / 2 - site.offsetX, cz = site.depth / 2 - site.offsetY;
      for (let i = 0; i < pos.count; i++) {
        const wx = cx + pos.getX(i), wy = cz - pos.getY(i);
        const flat = wy <= 0 || (wy < L.D + 1.5 && wx > -1.5 && wx < L.W + 1.5);
        pos.setZ(i, flat ? 0 : slope * wy);
      }
      pg.computeVertexNormals();
    }
    if (opts.realistic) worldUV(pg, new THREE.Vector3(), 6);
    const g = new THREE.Mesh(pg, mats.ground);
    g.rotation.x = -Math.PI / 2;
    g.position.set(site.width / 2 - site.offsetX, siteLevels(L).lot, site.depth / 2 - site.offsetY);
    g.receiveShadow = true;
    g.name = "Arsa";
    root.add(g);
  }

  const layers = { ...defaultLayers(), ...(opts.layers ?? {}) };
  const explode = Math.max(0, opts.explode ?? 0);
  const floorGroups: THREE.Group[] = [];
  let smartList: SmartMarker[] | undefined;
  for (const f of visible) {
    const grp = new THREE.Group();
    grp.name = f.name;
    grp.userData.floorLevel = f.level;
    // ayrık görünümde "içini göster" bütün katlara uygulanır
    const cut = opts.cutaway && (f === topVisible || explode > 0);
    addFloor(grp, L, f, cut, !!opts.furniture, !!(opts.realistic || opts.furniture), !!opts.lights && !cut);
    if (layers.tasiyici) grp.add(structureMesh(L, f));
    if (layers.tesisat) grp.add(mepMesh(L, f));
    if (layers.akilli) grp.add(smartMesh(L, f, smartList ??= smartMarkers(L)));
    root.add(grp);
    floorGroups.push(grp);
  }

  if (opts.realistic && !explode) addFacadeAccents(root, L, visible);
  if (!opts.cutaway && !explode) addFacadeDetails(root, L, visible, isTopAll && opts.showRoof);
  if (site && siteLevels(L).sunken) root.add(sunkenSite(L, site, opts.entranceX, !!opts.realistic));
  if (site && opts.realistic) root.add(landscape(L, site, opts.entranceX, (opts.avoid ?? []).concat(opts.pool ? [{ x: opts.pool.x, y: opts.pool.y, w: opts.pool.w, d: opts.pool.h }] : [], (opts.parking ?? []).map((q) => ({ x: q.x, y: q.y, w: q.w, d: q.h })))));
  if (site && opts.parking?.length) root.add(parkingMesh(L, site, opts.parking, !!opts.realistic));
  if (site && opts.pool) {
    const q = opts.pool, dk = 1.2;
    const dy = groundAt(L, site, q.x + q.w / 2, q.y + q.h / 2) + 0.3;
    const pg = new THREE.Group();
    pg.name = "Havuz";
    const deck = opts.realistic ? texturedMaterial("paving") : mats.slab;
    const gy = dy - 0.3; // havuzun çevresindeki bitmiş zemin
    // havuz başı (deck) çerçeve olarak: ortası boş, su yüzeyi kenar taşının altında (eskiden su deck'in üstünde kalıyordu)
    const cx = q.x + q.w / 2, cz = q.y + q.h / 2;
    for (const [w, d, x, z] of [[q.w + 2 * dk, dk, cx, q.y - dk / 2], [q.w + 2 * dk, dk, cx, q.y + q.h + dk / 2], [dk, q.h, q.x - dk / 2, cz], [dk, q.h, q.x + q.w + dk / 2, cz]] as const)
      pg.add(box(w, 0.08, d, deck, x, gy + 0.04, z, "Veranda"));
    // havuz kenar taşı (30 cm) ve iç yüzeyler
    const rim = 0.3;
    for (const [w, d, x, z] of [[q.w, rim, cx, q.y + rim / 2], [q.w, rim, cx, q.y + q.h - rim / 2], [rim, q.h - 2 * rim, q.x + rim / 2, cz], [rim, q.h - 2 * rim, q.x + q.w - rim / 2, cz]] as const)
      pg.add(box(w, 0.12, d, mats.slab, x, gy + 0.06, z, "Havuz kenarı"));
    pg.add(box(q.w - 2 * rim, 0.02, q.h - 2 * rim, new THREE.MeshPhysicalMaterial({ color: 0x3fa7cf, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.88 }), cx, gy + 0.03, cz, "Su"));
    root.add(pg);
  }

  // Çatı
  const topGroup = new THREE.Group();
  topGroup.name = "Çatı ve tavan";
  topGroup.userData.layer = "cati";
  if (opts.showRoof && isTopAll) topGroup.add(buildRoof(L));
  else if (topVisible && !opts.cutaway) {
    // tavan döşemesi
    const top = topVisible.z + L.H;
    if (L.massing) for (const c of grow(unionCells(floorRects(topVisible, L)), L.extWall / 2)) topGroup.add(box(c.w, L.slab, c.h, mats.slab, c.x + c.w / 2, top - L.slab / 2, c.y + c.h / 2, "Tavan"));
    else topGroup.add(box(L.W + L.extWall, L.slab, L.D + L.extWall, mats.slab, L.W / 2, top - L.slab / 2, L.D / 2, "Tavan"));
  }
  root.add(topGroup);
  // Ayrık görünüm: her kat bir öncekinin üstüne "explode" kadar boşlukla kaldırılır
  if (explode) {
    floorGroups.forEach((g, i) => { g.position.y += i * explode; });
    topGroup.position.y += floorGroups.length * explode;
  }
  applyLayers(root, layers);
  return root;
}

/** Her ağa katmanını yazar ve kapalı katmanları gizler. Kat grubundaki etiketsiz ağlar malzemeye göre sınıflanır. */
function applyLayers(root: THREE.Group, layers: Record<LayerId, boolean>) {
  const walk = (o: THREE.Object3D, inherited: LayerId | null, inFloor: boolean) => {
    let layer = (o.userData.layer as LayerId | undefined) ?? inherited;
    if (o.name === "Mobilya" || o.name === "Aydınlatma") layer = "mobilya";
    const floor = inFloor || o.userData.floorLevel != null;
    if (!layer && (o as THREE.Mesh).isMesh) {
      const m = o as THREE.Mesh;
      if (!floor) layer = "cevre";
      else if (m.material === mats.slab || m.material === mats.stair || m.material === REAL_SLAB || m.geometry instanceof THREE.PlaneGeometry) layer = "doseme";
      else layer = "duvar";
    }
    if (layer) {
      o.userData.layer = layer;
      if (!layers[layer]) { o.visible = false; return; }
    }
    for (const c of o.children) walk(c, layer, floor);
  };
  // kat grupları dışındaki gruplar (arsa, peyzaj, havuz, cephe ayrıntıları) çevre / duvar sayılır
  for (const c of root.children) {
    if (c.userData.floorLevel != null || c.userData.layer) walk(c, null, c.userData.floorLevel != null);
    else if (c.name === "Cephe vurguları" || c.name === "Cephe ayrıntıları") walk(c, "duvar", false);
    else walk(c, "cevre", false);
  }
}

const STRUCT_MAT = new THREE.MeshStandardMaterial({ color: 0x8f9bab, roughness: 0.7 });
/** Taşıyıcı sistem ön önerisi: kolonlar ve tavan kirişleri (yalnızca o katın oturumunda kalanlar) */
function structureMesh(L: BuildingLayout, f: FloorLayout): THREE.Group {
  const g = new THREE.Group();
  g.name = "Taşıyıcı";
  g.userData.layer = "tasiyici";
  const st = structurePlan(L);
  const rects = floorRects(f, L);
  const inside = (x: number, y: number) => rects.some((r) => x > r.x - 0.05 && x < r.x + r.w + 0.05 && y > r.y - 0.05 && y < r.y + r.h + 0.05);
  const ch = L.H - L.slab;
  for (const c of st.columns) {
    if (!inside(c.x, c.y)) continue;
    const horiz = c.x < 0.01 || c.x > L.W - 0.01 ? true : !(c.y < 0.01 || c.y > L.D - 0.01);
    const wx = (horiz ? c.d : c.w) / 100, wz = (horiz ? c.w : c.d) / 100;
    g.add(box(wx, ch, wz, STRUCT_MAT, c.x, f.z + ch / 2, c.y, `Kolon ${c.ax}${c.ay}`));
  }
  const bh = st.beam.h / 100, bw = st.beam.w / 100, top = f.z + ch;
  for (const b of st.beams) {
    const mx = b.orient === "h" ? (b.a + b.b) / 2 : b.line, my = b.orient === "h" ? b.line : (b.a + b.b) / 2;
    if (!inside(mx, my)) continue;
    const len = b.b - b.a;
    g.add(b.orient === "h" ? box(len, bh, bw, STRUCT_MAT, mx, top - bh / 2, my, "Kiriş") : box(bw, bh, len, STRUCT_MAT, mx, top - bh / 2, my, "Kiriş"));
  }
  return g;
}

const MEP_MATS = {
  atik: new THREE.MeshStandardMaterial({ color: 0x8d5b3a, roughness: 0.6 }),
  temiz: new THREE.MeshStandardMaterial({ color: 0x2f7fd8, roughness: 0.5 }),
  shaft: new THREE.MeshStandardMaterial({ color: 0x9aa7b4, roughness: 0.8, transparent: true, opacity: 0.45 }),
  pano: new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.5 }),
  kombi: new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.4 }),
};
/** Tesisat şeması: şaftlar ve içindeki düşey kolonlar, döşemedeki pis su ve temiz su hatları, pano ve kombi */
function mepMesh(L: BuildingLayout, f: FloorLayout): THREE.Group {
  const g = new THREE.Group();
  g.name = "Tesisat";
  g.userData.layer = "tesisat";
  const mp = mepPlan(L);
  const ch = L.H - L.slab;
  for (const s of mp.shafts) {
    if (!s.levels.includes(f.level)) continue;
    const r = s.rect, cx = r.x + r.w / 2, cz = r.y + r.h / 2;
    g.add(box(r.w, ch, r.h, MEP_MATS.shaft, cx, f.z + ch / 2, cz, s.label));
    g.add(box(0.11, L.H, 0.11, MEP_MATS.atik, cx - 0.08, f.z - L.slab + L.H / 2, cz, "Pis su kolonu"));
    g.add(box(0.04, L.H, 0.04, MEP_MATS.temiz, cx + 0.1, f.z - L.slab + L.H / 2, cz + 0.08, "Temiz su kolonu"));
  }
  for (const p of mp.pipes) {
    if (p.level !== f.level) continue;
    const d = p.kind === "atik" ? Math.max(0.05, p.dia / 1000) : 0.03;
    const y = f.z + (p.kind === "atik" ? 0.04 : 0.3);
    const mat = MEP_MATS[p.kind];
    for (let i = 1; i < p.pts.length; i++) {
      const [x0, z0] = p.pts[i - 1], [x1, z1] = p.pts[i];
      const len = Math.abs(x1 - x0) + Math.abs(z1 - z0);
      if (len < 0.01) continue;
      g.add(Math.abs(x1 - x0) > Math.abs(z1 - z0) ? box(len + d, d, d, mat, (x0 + x1) / 2, y, z0) : box(d, d, len + d, mat, x0, y, (z0 + z1) / 2));
    }
  }
  for (const pt of mp.points) {
    if (pt.level !== f.level) continue;
    if (pt.kind === "pano") g.add(box(0.4, 0.6, 0.12, MEP_MATS.pano, pt.x, f.z + 1.6, pt.y, pt.label));
    else g.add(box(0.45, 0.75, 0.35, MEP_MATS.kombi, pt.x, f.z + 1.55, pt.y, pt.label));
  }
  return g;
}

const smartMats = new Map<string, THREE.MeshStandardMaterial>();
const smartMat = (c: string) => {
  let m = smartMats.get(c);
  if (!m) { m = new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.55, roughness: 0.35 }); smartMats.set(c, m); }
  return m;
};
/** Akıllı ev cihazları: duvara takılanlar ince plaka, tavandakiler disk; seçilebilir adlarıyla */
function smartMesh(L: BuildingLayout, f: FloorLayout, markers: SmartMarker[]): THREE.Group {
  const g = new THREE.Group();
  g.name = "Akıllı ev";
  g.userData.layer = "akilli";
  for (const m of markers) {
    if (m.level !== f.level) continue;
    const mat = smartMat(SMART_COLORS[m.pkg]);
    const y = f.z + m.h;
    let mesh: THREE.Mesh;
    if (m.nx === 0 && m.ny === 0) {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 20), mat);
      mesh.position.set(m.x, m.h < 0.5 ? f.z + 0.03 : y - 0.02, m.y);
    } else {
      const big = m.kind === "panel" || m.kind === "interkom";
      const w = big ? 0.28 : m.kind === "perde" ? 0.6 : 0.15, h = big ? 0.2 : m.kind === "perde" ? 0.09 : 0.15;
      const geo = m.nx !== 0 ? new THREE.BoxGeometry(0.04, h, w) : new THREE.BoxGeometry(w, h, 0.04);
      mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(m.x, y, m.y);
    }
    mesh.name = `${m.label} · ${m.room}`;
    g.add(mesh);
  }
  void L;
  return g;
}

function addFloor(grp: THREE.Group, L: BuildingLayout, f: FloorLayout, cut: boolean, furnish = false, texturedFloors = false, lights = false) {
  const z0 = f.z;
  const wallH = cut ? 1.2 : L.H - L.slab;
  // Döşeme
  const lowest = f.level === L.floors[0].level;
  if (L.massing) {
    for (const c of grow(slabCells(L, f, !lowest), L.extWall / 2)) grp.add(box(c.w, L.slab, c.h, mats.slab, c.x + c.w / 2, z0 - L.slab / 2, c.y + c.h / 2, "Döşeme"));
  } else if (L.stair && !lowest) {
    // merdiven boşlukları bırakılmış döşeme
    // yalnız dış kenarlar duvar dış yüzüne uzar; boşluk kenarları olduğu gibi kalır
    const e = L.extWall / 2;
    for (const c of slabCells(L, f, true)) {
      const x0 = near(c.x, 0) ? -e : c.x, x1 = near(c.x + c.w, L.W) ? L.W + e : c.x + c.w;
      const y0 = near(c.y, 0) ? -e : c.y, y1 = near(c.y + c.h, L.D) ? L.D + e : c.y + c.h;
      grp.add(box(x1 - x0, L.slab, y1 - y0, mats.slab, (x0 + x1) / 2, z0 - L.slab / 2, (y0 + y1) / 2, "Döşeme"));
    }
  } else {
    grp.add(box(L.W + L.extWall, L.slab, L.D + L.extWall, mats.slab, L.W / 2, z0 - L.slab / 2, L.D / 2, "Döşeme"));
  }
  // Oda zemin renkleri
  // Galeri boşluğu: döşeme yok; dış duvar halkası döşeme kotunda sürer, hole bakan kenarda cam korkuluk
  for (const r of f.rooms.filter((q) => q.void)) {
    const a = r.rect;
    for (const w of f.wallLines) {
      if (!w.exterior) continue;
      const onEdge = w.orient === "h" ? near(w.line, a.y) || near(w.line, a.y + a.h) : near(w.line, a.x) || near(w.line, a.x + a.w);
      if (!onEdge) continue;
      const lo = Math.max(w.a, (w.orient === "h" ? a.x : a.y) - L.extWall / 2), hi = Math.min(w.b, (w.orient === "h" ? a.x + a.w : a.y + a.h) + L.extWall / 2);
      if (hi - lo < 0.05) continue;
      const mat = f.z <= 0 ? mats.wallStone : mats.wall;
      grp.add(w.orient === "h" ? box(hi - lo, L.slab, w.thickness, mat, (lo + hi) / 2, z0 - L.slab / 2, w.line) : box(w.thickness, L.slab, hi - lo, mat, w.line, z0 - L.slab / 2, (lo + hi) / 2));
    }
  }
  for (const rl of f.rails ?? []) {
    const len = rl.b - rl.a, mid = (rl.a + rl.b) / 2;
    grp.add(rl.orient === "h" ? box(len, RAIL_H - 0.05, 0.03, mats.glass, mid, z0 + (RAIL_H - 0.05) / 2, rl.line) : box(0.03, RAIL_H - 0.05, len, mats.glass, rl.line, z0 + (RAIL_H - 0.05) / 2, mid));
    grp.add(rl.orient === "h" ? box(len, 0.05, 0.06, mats.rail, mid, z0 + RAIL_H - 0.025, rl.line) : box(0.06, 0.05, len, mats.rail, rl.line, z0 + RAIL_H - 0.025, mid));
  }
  for (const r of f.rooms) {
    if (r.void) continue;
    const color = new THREE.Color(r.type === "merdiven" ? "#e6e2db" : ZONE_COLORS[r.zone] ?? "#eeeeee");
    const pg = new THREE.PlaneGeometry(r.rect.w, r.rect.h);
    let fm: THREE.Material = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
    if (texturedFloors) {
      // iç mekân kaplaması: ıslak hacim / servis seramik, yaşam ve yatak mekânları ahşap parke
      const wet = ["banyo", "wc", "camasir", "mutfak", "garaj", "teknik", "kiler", "depo", "merdiven"].includes(r.type);
      const tint = wet ? pal.tile : pal.floor;
      fm = texturedMaterial(wet ? "seramik" : "wood_floor", tint !== 0xffffff ? { color: tint } : {});
      const uv = pg.getAttribute("uv") as THREE.BufferAttribute, pos = pg.getAttribute("position");
      const tile = (fm.userData.tile as number) ?? 1;
      for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + r.rect.x + r.rect.w / 2) / tile, (pos.getY(i) - r.rect.y - r.rect.h / 2) / tile);
    }
    const m = new THREE.Mesh(pg, fm);
    m.rotation.x = -Math.PI / 2;
    m.position.set(r.rect.x + r.rect.w / 2, z0 + 0.005, r.rect.y + r.rect.h / 2);
    m.receiveShadow = true;
    m.name = r.name;
    grp.add(m);
  }
  // Mobilya (kesik görünümde ve iç mekân modunda)
  if (cut || furnish) {
    const fg = new THREE.Group();
    fg.name = "Mobilya";
    fg.userData.level = f.level;
    for (const fu of furnishFloor(f)) fg.add(furnitureMesh(fu, z0 + 0.006));
    grp.add(fg);
  }
  // Tavan armatürleri (aydınlatma ön planı): gezintide
  if (lights) {
    const lg = new THREE.Group();
    lg.name = "Aydınlatma";
    const ceil = z0 + L.H - L.slab;
    for (const pt of lightingPlan(f).points) lg.add(lightMesh(pt, z0, ceil));
    grp.add(lg);
  }
  // Duvarlar
  const outerMat = f.z <= 0 ? mats.wallStone : mats.wall;
  for (const w of f.walls) {
    const len = w.b - w.a;
    const mid = (w.a + w.b) / 2;
    const mat = w.exterior ? outerMat : mats.inner;
    if (w.orient === "h") grp.add(box(len, wallH, w.thickness, mat, mid, z0 + wallH / 2, w.line));
    else grp.add(box(w.thickness, wallH, len, mat, w.line, z0 + wallH / 2, mid));
    // iç mekân modunda dış duvarın oda tarafına sıva yüzü (taş/tuğla doku içeride görünmesin)
    if (furnish && w.exterior) {
      const inRoom = (x: number, y: number) => f.rooms.some((r) => x > r.rect.x && x < r.rect.x + r.rect.w && y > r.rect.y && y < r.rect.y + r.rect.h);
      const off = w.thickness / 2 + 0.006;
      for (const s of [1, -1]) {
        const px = w.orient === "h" ? mid : w.line + s * (off + 0.05), py = w.orient === "h" ? w.line + s * (off + 0.05) : mid;
        if (!inRoom(px, py)) continue;
        if (w.orient === "h") grp.add(box(len, wallH, 0.01, mats.inner, mid, z0 + wallH / 2, w.line + s * off));
        else grp.add(box(0.01, wallH, len, mats.inner, w.line + s * off, z0 + wallH / 2, mid));
      }
    }
  }
  // Açıklıkların denizlik altı / lento üstü + cam / kapı kanadı
  for (const o of f.openings) addOpening(grp, L, f, o, wallH, furnish);
  // Merdiven
  for (const cs of commonStairs(L)) {
    if (f !== L.floors[L.floors.length - 1]) addStair(grp, L, z0, cs.rect, cs.info);
    else addStairRail(grp, z0, cs.rect, cs.info);
  }
  // Balkon
  for (const o of f.outdoor) {
    const r = o.rect;
    if (o.carved === "teras") {
      // alt katın çatısı teras: döşeme zaten var; açık kenarlara korkuluk
      for (const sd of o.rails ?? []) {
        const hz = sd === "front" || sd === "back";
        const at = sd === "front" ? r.y : sd === "back" ? r.y + r.h : sd === "left" ? r.x : r.x + r.w;
        const len = hz ? r.w : r.h, mid = hz ? r.x + r.w / 2 : r.y + r.h / 2;
        const put = (l: number, h: number, d: number, m: THREE.Material, y: number) => (hz ? box(l, h, d, m, mid, y, at) : box(d, h, l, m, at, y, mid));
        if (fac.balconyRail === "dolu") grp.add(put(len, RAIL_H, 0.15, mats.wall, z0 + RAIL_H / 2));
        else {
          grp.add(put(len, RAIL_H - 0.05, 0.03, mats.glass, z0 + (RAIL_H - 0.05) / 2));
          grp.add(put(len, 0.05, 0.06, mats.rail, z0 + RAIL_H - 0.025));
        }
      }
      continue;
    }
    if (o.carved) {
      // sundurma / avlu döşemesi (zemin kaplaması)
      grp.add(box(r.w, 0.04, r.h, mats.slab, r.x + r.w / 2, z0 + 0.02 - L.slab, r.y + r.h / 2, o.name));
      continue;
    }
    // zemin kat balkonu ancak dış zemine oturuyorsa teras döşemesidir; yol altı arsada olduğu gibi zemin
    // aşağıdaysa havada kalan bir balkondur: döşeme + korkuluk + zemine inen taşıyıcılar
    const fall = z0 - outsideGround(L);
    if (f.z <= 0 && fall <= DROP) {
      grp.add(box(r.w, 0.12, r.h, mats.slab, r.x + r.w / 2, z0 - 0.24, r.y + r.h / 2, o.name));
      continue;
    }
    grp.add(box(r.w, 0.18, r.h, mats.slab, r.x + r.w / 2, z0 - 0.09, r.y + r.h / 2, o.name));
    const edge = r.y < 0 ? r.y : r.y + r.h; // dış kenar
    if (f.z <= 0) {
      const gy = outsideGround(L), ch = z0 - 0.18 - gy;
      for (const x of [r.x + 0.15, r.x + r.w - 0.15]) grp.add(box(0.25, ch, 0.25, mats.slab, x, gy + ch / 2, edge - Math.sign(edge - r.y - r.h / 2) * 0.15, "Balkon taşıyıcısı"));
    }
    if (fac.balconyRail === "dolu") {
      // dolu parapet (cephe malzemesi)
      grp.add(box(r.w, RAIL_H, 0.15, mats.wall, r.x + r.w / 2, z0 + RAIL_H / 2, edge, "Korkuluk"));
      grp.add(box(0.15, RAIL_H, r.h, mats.wall, r.x, z0 + RAIL_H / 2, r.y + r.h / 2));
      grp.add(box(0.15, RAIL_H, r.h, mats.wall, r.x + r.w, z0 + RAIL_H / 2, r.y + r.h / 2));
    } else if (fac.balconyRail === "metal") {
      // ince metal dikmeler + küpeşte
      const ph = RAIL_H - 0.05;
      for (let x = r.x + 0.06; x <= r.x + r.w; x += 0.12) grp.add(box(0.018, ph, 0.018, mats.rail, x, z0 + ph / 2, edge));
      for (const sx of [r.x, r.x + r.w]) for (let y = r.y + 0.12; y < r.y + r.h; y += 0.12) grp.add(box(0.018, ph, 0.018, mats.rail, sx, z0 + ph / 2, y));
      grp.add(box(r.w, 0.05, 0.05, mats.rail, r.x + r.w / 2, z0 + RAIL_H - 0.025, edge, "Korkuluk"));
      grp.add(box(0.05, 0.05, r.h, mats.rail, r.x, z0 + RAIL_H - 0.025, r.y + r.h / 2));
      grp.add(box(0.05, 0.05, r.h, mats.rail, r.x + r.w, z0 + RAIL_H - 0.025, r.y + r.h / 2));
    } else {
      // cam korkuluk
      const ph = RAIL_H - 0.05;
      grp.add(box(r.w, ph, 0.03, mats.glass, r.x + r.w / 2, z0 + ph / 2, edge));
      grp.add(box(0.03, ph, r.h, mats.glass, r.x, z0 + ph / 2, r.y + r.h / 2));
      grp.add(box(0.03, ph, r.h, mats.glass, r.x + r.w, z0 + ph / 2, r.y + r.h / 2));
      grp.add(box(r.w, 0.05, 0.06, mats.rail, r.x + r.w / 2, z0 + RAIL_H - 0.025, edge, "Korkuluk"));
    }
  }
}

function addOpening(grp: THREE.Group, L: BuildingLayout, f: FloorLayout, o: Opening, wallH: number, lining = false) {
  const t = o.exterior ? L.extWall : L.intWall;
  const z0 = f.z;
  const mat = o.exterior ? (f.z <= 0 ? mats.wallStone : mats.wall) : mats.inner;
  const place = (len: number, h: number, depth: number, m: THREE.Material, zc: number, offset = 0) =>
    o.orient === "h"
      ? box(len, h, depth, m, o.center, zc, o.line + offset)
      : box(depth, h, len, m, o.line + offset, zc, o.center);
  const head = Math.min(o.head, wallH);
  if (o.sill > 0 && o.sill < wallH) grp.add(place(o.width, o.sill, t, mat, z0 + o.sill / 2));
  if (wallH - head > 0.01) grp.add(place(o.width, wallH - head, t, mat, z0 + head + (wallH - head) / 2));
  if (lining && o.exterior) {
    // iç mekân: denizlik altı ve lento üstünün oda yüzü sıva
    const inRoom = (x: number, y: number) => f.rooms.some((r) => x > r.rect.x && x < r.rect.x + r.rect.w && y > r.rect.y && y < r.rect.y + r.rect.h);
    const off = t / 2 + 0.006;
    for (const s of [1, -1]) {
      const px = o.orient === "h" ? o.center : o.line + s * (off + 0.05), py = o.orient === "h" ? o.line + s * (off + 0.05) : o.center;
      if (!inRoom(px, py)) continue;
      if (o.sill > 0 && o.sill < wallH) grp.add(place(o.width, o.sill, 0.01, mats.inner, z0 + o.sill / 2, s * off));
      if (wallH - head > 0.01) grp.add(place(o.width, wallH - head, 0.01, mats.inner, z0 + head + (wallH - head) / 2, s * off));
    }
  }
  if (o.sill >= wallH) return;
  const h = head - o.sill;
  if (o.kind === "window" || o.kind === "balconyDoor") {
    const real = mats.glass === REAL_GLASS;
    // dış pencerede cam, duvarın dış yüzüne yakın (derin pencere boşluğu gölgesi görünür)
    const inset = o.exterior && real ? -Math.sign(o.orient === "h" ? (o.line < L.D / 2 ? 1 : -1) : o.line < L.W / 2 ? 1 : -1) * t * 0.18 : 0;
    grp.add(place(o.width, h, 0.03, o.exterior && real ? windowGlass(o.center * 3.1 + o.line * 1.7 + f.level * 5) : mats.glass, z0 + o.sill + h / 2, inset));
    // çerçeve (alt, üst, yanlar ve kanat ayrımı)
    const fw = real ? 0.06 : 0.05;
    grp.add(place(o.width, fw, t * 0.6, mats.frame, z0 + o.sill + fw / 2));
    grp.add(place(o.width, fw, t * 0.6, mats.frame, z0 + head - fw / 2));
    if (real) for (const s of [-1, 1]) grp.add(o.orient === "h" ? box(fw, h, t * 0.6, mats.frame, o.center + s * (o.width / 2 - fw / 2), z0 + o.sill + h / 2, o.line) : box(t * 0.6, h, fw, mats.frame, o.line, z0 + o.sill + h / 2, o.center + s * (o.width / 2 - fw / 2)));
    if (o.width > 1.2) grp.add(place(0.05, h, t * 0.6, mats.frame, z0 + o.sill + h / 2));
    if (real && o.width > 2.6) for (const s of [-1, 1]) grp.add(place(0.05, h, t * 0.6, mats.frame, z0 + o.sill + h / 2).translateX(o.orient === "h" ? s * o.width / 4 : 0).translateZ(o.orient === "v" ? s * o.width / 4 : 0));
    // dış denizlik: duvardan 4 cm taşan taş / metal
    if (real && o.exterior && o.kind === "window" && o.sill > 0.2) {
      const out = o.orient === "h" ? (o.line < L.D / 2 ? -1 : 1) : o.line < L.W / 2 ? -1 : 1;
      grp.add(place(o.width + 0.08, 0.04, 0.14, mats.slab, z0 + o.sill - 0.02, out * (t / 2 - 0.03)));
    }
    // alçak denizlikli / yere kadar pencere düşme yüksekliğindeyse önünde 1.10 m cam korkuluk (Fransız balkon)
    if (o.kind === "window" && o.exterior && o.sill < RAIL_H - 0.2 && z0 - outsideGround(L) > DROP) {
      const out = o.orient === "h" ? (o.line < L.D / 2 ? -1 : 1) : o.line < L.W / 2 ? -1 : 1;
      const off = out * (t / 2 + 0.04);
      grp.add(place(o.width, RAIL_H - 0.05, 0.02, mats.glass, z0 + (RAIL_H - 0.05) / 2, off));
      grp.add(place(o.width, 0.05, 0.05, mats.rail, z0 + RAIL_H - 0.025, off));
    }
  } else if (o.kind === "entrance") {
    const m = place(o.width, h, 0.06, o.width > 2 ? mats.frame : mats.door, z0 + h / 2);
    grp.add(m);
  }
}

function addStair(grp: THREE.Group, L: BuildingLayout, z0: number, st: Rect, info: StairInfo) {
  const g = stairGeom(st, info, L.H);
  const T = 0.06;
  for (const f of g.flights) for (const s of f.steps) grp.add(box(s.rect.w, T, s.rect.h, mats.stair, s.rect.x + s.rect.w / 2, z0 + s.top - T / 2, s.rect.y + s.rect.h / 2));
  // sahanlık
  grp.add(box(g.landing.w, 0.15, g.landing.h, mats.stair, g.landing.x + g.landing.w / 2, z0 + g.landingTop - 0.075, g.landing.y + g.landing.h / 2));
  // kollar arası perde
  grp.add(box(Math.max(0.08, g.well.w), L.H * 0.9, Math.max(0.08, g.well.h), mats.inner, g.well.x + g.well.w / 2, z0 + L.H * 0.45, g.well.y + g.well.h / 2));
}

function addStairRail(grp: THREE.Group, z0: number, st: Rect, info: StairInfo) {
  // en üst katta merdiven boşluğunun hole bakan kenarında cam korkuluk
  // yalnız 1. kolun (aşağı inen boşluğun) önünde; 2. koldan kata çıkılır
  const fw = info.flightW;
  if (info.axis === "x") grp.add(box(0.04, RAIL_H, fw, mats.glass, st.x + (info.sign === -1 ? st.w : 0), z0 + RAIL_H / 2, st.y + fw / 2, "Korkuluk"));
  else grp.add(box(fw, RAIL_H, 0.04, mats.glass, st.x + fw / 2, z0 + RAIL_H / 2, info.sign === 1 ? st.y : st.y + st.h, "Korkuluk"));
}

/** Düz çatıda merdiven üstündeki ışıklığın (çatı feneri) döşeme boşluğu */
function skylightHole(L: BuildingLayout): { x: number; y: number; w: number; h: number } | null {
  if (L.roof !== "duz" || !L.stair || !(fac.details ?? []).includes("cati_feneri")) return null;
  const st = L.stair, w = Math.min(st.w, 1.8), d = Math.min(st.h, 2.4);
  return { x: st.x + st.w / 2 - w / 2, y: st.y + st.h / 2 - d / 2, w, h: d };
}
/** Dikdörtgenden boşluğu çıkarır (en çok dört parça) */
function minusRect(c: { x: number; y: number; w: number; h: number }, h: { x: number; y: number; w: number; h: number } | null) {
  if (!h) return [c];
  const x0 = Math.max(c.x, h.x), x1 = Math.min(c.x + c.w, h.x + h.w), y0 = Math.max(c.y, h.y), y1 = Math.min(c.y + c.h, h.y + h.h);
  if (x1 - x0 < 0.01 || y1 - y0 < 0.01) return [c];
  const out = [
    { x: c.x, y: c.y, w: c.w, h: y0 - c.y },
    { x: c.x, y: y1, w: c.w, h: c.y + c.h - y1 },
    { x: c.x, y: y0, w: x0 - c.x, h: y1 - y0 },
    { x: x1, y: y0, w: c.x + c.w - x1, h: y1 - y0 },
  ];
  return out.filter((r) => r.w > 0.01 && r.h > 0.01);
}

function buildRoof(L: BuildingLayout): THREE.Group {
  const g = new THREE.Group();
  g.name = "Çatı";
  const top = L.totalHeight;
  const hole = skylightHole(L);
  if (L.massing && L.roof === "duz") {
    const tf = L.floors[L.floors.length - 1];
    for (const c0 of grow(unionCells(floorRects(tf, L)), L.extWall / 2)) for (const c of minusRect(c0, hole)) g.add(box(c.w, L.slab, c.h, mats.slab, c.x + c.w / 2, top - L.slab / 2, c.y + c.h / 2, "Çatı döşemesi"));
    const ph = L.roofHeight;
    for (const w of tf.wallLines) {
      if (!w.exterior) continue;
      const len = w.b - w.a, mid = (w.a + w.b) / 2;
      g.add(w.orient === "h" ? box(len, ph, w.thickness, mats.wall, mid, top + ph / 2, w.line) : box(w.thickness, ph, len, mats.wall, w.line, top + ph / 2, mid));
    }
    return g;
  }
  for (const c of minusRect({ x: -L.extWall / 2, y: -L.extWall / 2, w: L.W + L.extWall, h: L.D + L.extWall }, hole))
    g.add(box(c.w, L.slab, c.h, mats.slab, c.x + c.w / 2, top - L.slab / 2, c.y + c.h / 2, "Çatı döşemesi"));
  if (L.roof === "duz") {
    const ph = L.roofHeight;
    const t = L.extWall;
    g.add(box(L.W + t, ph, t, mats.wall, L.W / 2, top + ph / 2, 0));
    g.add(box(L.W + t, ph, t, mats.wall, L.W / 2, top + ph / 2, L.D));
    g.add(box(t, ph, L.D, mats.wall, 0, top + ph / 2, L.D / 2));
    g.add(box(t, ph, L.D, mats.wall, L.W, top + ph / 2, L.D / 2));
    return g;
  }
  const oh = 0.6;
  const rise = L.roofHeight;
  const x0 = -oh, x1 = L.W + oh, z0 = -oh, z1 = L.D + oh;
  const zm = L.D / 2;
  const slope = rise / (L.D / 2);
  const y0 = top - oh * slope;
  const yR = top + rise;
  const geo = new THREE.BufferGeometry();
  let verts: number[];
  if (L.roof === "besik") {
    verts = [
      // ön yüz
      x0, y0, z0, x1, y0, z0, x1, yR, zm,
      x0, y0, z0, x1, yR, zm, x0, yR, zm,
      // arka yüz
      x0, y0, z1, x0, yR, zm, x1, yR, zm,
      x0, y0, z1, x1, yR, zm, x1, y0, z1,
    ];
    // alınlık duvarları
    for (const xx of [0, L.W]) {
      const tri = new THREE.BufferGeometry();
      tri.setAttribute("position", new THREE.Float32BufferAttribute([xx, top, 0, xx, top, L.D, xx, yR - 0.2, zm], 3));
      tri.computeVertexNormals();
      if (mats.gable) {
        const uv: number[] = [];
        const pa = tri.getAttribute("position");
        for (let i = 0; i < pa.count; i++) uv.push(pa.getZ(i) / 2, pa.getY(i) / 2);
        tri.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      }
      const m = new THREE.Mesh(tri, mats.gable ?? new THREE.MeshStandardMaterial({ color: 0xf2ece2, side: THREE.DoubleSide }));
      m.castShadow = true;
      g.add(m);
    }
  } else {
    const inset = Math.min(L.W, L.D) / 2 + oh;
    const rx0 = x0 + inset, rx1 = Math.max(rx0, x1 - inset);
    verts = [
      x0, y0, z0, x1, y0, z0, rx1, yR, zm,
      x0, y0, z0, rx1, yR, zm, rx0, yR, zm,
      x0, y0, z1, rx0, yR, zm, rx1, yR, zm,
      x0, y0, z1, rx1, yR, zm, x1, y0, z1,
      x0, y0, z0, rx0, yR, zm, x0, y0, z1,
      x1, y0, z0, x1, y0, z1, rx1, yR, zm,
    ];
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  {
    // çatı dokusu: plan (x, z) üzerinden, eğim yönünde uzatılmış
    const uv: number[] = [];
    const k = Math.sqrt(1 + slope * slope);
    for (let i = 0; i < verts.length; i += 3) uv.push(verts[i] / 1.0, (verts[i + 2] * k) / 1.0);
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  }
  const roof = new THREE.Mesh(geo, mats.roof);
  roof.castShadow = true;
  roof.name = "Çatı örtüsü";
  g.add(roof);
  return g;
}

/** Çukur arsada binanın oturduğu dolgu terasının sınırları (arsa koordinatına kırpılmış). */
function platformRect(L: BuildingLayout, site: { width: number; depth: number; offsetX: number; offsetY: number }) {
  const sx0 = -site.offsetX, sz0 = -site.offsetY, sx1 = sx0 + site.width, sz1 = sz0 + site.depth;
  const x0 = Math.max(sx0 + 0.3, -2.5), x1 = Math.min(sx1 - 0.3, L.W + 2.5);
  const z0 = Math.max(sz0 + 0.3, -4), z1 = Math.min(sz1 - 0.3, L.D + 5);
  return { x0, x1, z0, z1 };
}

/** Açık otopark: her park yerine beton / parke taşı zemin, beyaz şerit çizgileri ve bir otomobil (vaziyet planıyla aynı yerde). */
function parkingMesh(L: BuildingLayout, site: { width: number; depth: number; offsetX: number; offsetY: number }, stalls: NonNullable<ModelOptions["parking"]>, realistic: boolean) {
  const g = new THREE.Group();
  g.name = "Otopark";
  const pave = realistic ? texturedMaterial("paving") : mats.slab;
  const line = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.8 });
  stalls.forEach((q, i) => {
    const cx = q.x + q.w / 2, cz = q.y + q.h / 2;
    const gy = groundAt(L, site, cx, cz);
    g.add(box(q.w, 0.06, q.h, pave, cx, gy + 0.03, cz, "Park yeri"));
    // şerit çizgileri: park yerinin iki uzun kenarı
    const along = q.dir === "paralel" ? "x" : "z";
    for (const sgn of [-1, 1]) {
      if (along === "z") g.add(box(0.1, 0.012, q.h - 0.2, line, cx + sgn * (q.w / 2 - 0.05), gy + 0.066, cz, "Park çizgisi"));
      else g.add(box(q.w - 0.2, 0.012, 0.1, line, cx, gy + 0.066, cz + sgn * (q.h / 2 - 0.05), "Park çizgisi"));
    }
    // otomobil: dik / yan park yerinde burnu binaya, paralel park yerinde yola paralel
    const cw = 1.8, cl = 4.4;
    const car = furnitureMesh(along === "z"
      ? { kind: "car", x: cx - cw / 2, y: cz - cl / 2, w: cw, h: cl, height: 1.45, facing: q.dir === "yan" && i % 2 ? "s" : "n" }
      : { kind: "car", x: cx - cl / 2, y: cz - cw / 2, w: cl, h: cw, height: 1.45, facing: "w" }, gy + 0.06);
    car.name = "Otomobil";
    g.add(car);
  });
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

/** Sahnedeki (x, z) noktasında bitmiş zemin kotu: yol kotunun altındaki arsada teras ya da arsa zemini. */
function groundAt(L: BuildingLayout, site: { width: number; depth: number; offsetX: number; offsetY: number }, x: number, z: number) {
  const lv = siteLevels(L);
  if (!lv.sunken) return lv.road;
  const p = platformRect(L, site);
  return x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1 ? lv.grade : lv.lot;
}

/** Yol kotunun altındaki (çukur / kazılmış) arsa: çevre istinat duvarları, sokaktan girişe köprü,
 *  arsa en alt kattan da aşağıdaysa binanın oturduğu dolgu terası. Bodrum cepheleri böylece açıkta kalır. */
function sunkenSite(L: BuildingLayout, site: { width: number; depth: number; offsetX: number; offsetY: number }, entranceX: number | undefined, realistic: boolean) {
  const lv = siteLevels(L);
  const g = new THREE.Group();
  g.name = "Çukur arsa";
  const sx0 = -site.offsetX, sz0 = -site.offsetY, sx1 = sx0 + site.width, sz1 = sz0 + site.depth;
  const concrete = realistic ? texturedMaterial("beton") : mats.slab;
  const t = 0.35, top = lv.road + 0.03, h = top - lv.lot, yc = (top + lv.lot) / 2;
  // İstinat duvarı yalnız sokak cephesinde ve ön bahçe boyunca iki yanda: yol altı arsa arkaya doğru alçalan
  // bir arazidir; komşular binanın gerisinde arsa kotuna şevle iner (dört yanı duvarla çevrili çukur değil).
  const zw = Math.min(sz1, Math.max(sz0 + 1, 0)); // yan duvarların bittiği yer: bina ön cephesi
  const sideLen = zw - sz0;
  g.add(box(site.width + 2 * t, h, t, concrete, (sx0 + sx1) / 2, yc, sz0 - t / 2, "İstinat duvarı"));
  g.add(box(t, h, sideLen, concrete, sx0 - t / 2, yc, sz0 + sideLen / 2, "İstinat duvarı"));
  g.add(box(t, h, sideLen, concrete, sx1 + t / 2, yc, sz0 + sideLen / 2, "İstinat duvarı"));
  // duvar dibinde drenaj kanalı (ızgaralı) — çukurda yağmur suyu birikmesin
  g.add(box(site.width, 0.04, 0.3, mats.frame, (sx0 + sx1) / 2, lv.lot + 0.02, sz0 + 0.15, "Drenaj kanalı"));
  for (const sx of [sx0 + 0.15, sx1 - 0.15]) g.add(box(0.3, 0.04, sideLen - 0.3, mats.frame, sx, lv.lot + 0.02, sz0 + 0.3 + (sideLen - 0.3) / 2, "Drenaj kanalı"));
  // duvarların üstünde korkuluk (1.10 m): sokak tarafında köprü aralığı dışında, yanlarda ön bahçe boyunca
  const railM = mats.rail ?? mats.frame;
  const ex = entranceX ?? L.W - 1, bw = 1.8;
  const ph = RAIL_H - 0.05;
  for (const [a, b] of [[sx0, ex - bw / 2], [ex + bw / 2, sx1]] as const) {
    if (b - a < 0.2) continue;
    g.add(box(b - a, 0.05, 0.05, railM, (a + b) / 2, top + RAIL_H - 0.025, sz0 - t / 2, "Korkuluk"));
    for (let x = a + 0.05; x <= b; x += 1.5) g.add(box(0.04, ph, 0.04, railM, x, top + ph / 2, sz0 - t / 2));
  }
  for (const x of [sx0 - t / 2, sx1 + t / 2]) {
    g.add(box(0.05, 0.05, sideLen, railM, x, top + RAIL_H - 0.025, sz0 + sideLen / 2, "Korkuluk"));
    for (let z = sz0 + 1.5; z <= zw; z += 1.5) g.add(box(0.04, ph, 0.04, railM, x, top + ph / 2, z));
  }
  // dolgu terası (bina en alt kat kotunda; altında arsa)
  if (lv.grade - lv.lot > 0.05) {
    const p = platformRect(L, site);
    const ph = lv.grade - lv.lot;
    g.add(box(p.x1 - p.x0, ph, p.z1 - p.z0, realistic ? texturedMaterial("tas") : mats.wallStone, (p.x0 + p.x1) / 2, lv.lot + ph / 2 - 0.01, (p.z0 + p.z1) / 2, "Dolgu terası"));
    g.add(box(p.x1 - p.x0, 0.04, p.z1 - p.z0, mats.ground, (p.x0 + p.x1) / 2, lv.grade + 0.01, (p.z0 + p.z1) / 2, "Teras bahçesi"));
    // terastan arsaya basamaklar (bahçe tarafı)
    const steps = Math.ceil(ph / 0.17), run = 0.3, sw = 1.4, sx = (p.x0 + p.x1) / 2;
    if (p.z1 + steps * run < sz1 - 0.3)
      for (let i = 0; i < steps; i++) {
        const sh = ph - i * (ph / steps);
        g.add(box(sw, sh, run, concrete, sx, lv.lot + sh / 2, p.z1 + run * (i + 0.5)));
      }
  }
  // köprü: kaldırımdan zemin kat girişine (yol kotunda)
  const len = Math.max(0.5, -sz0 + 0.3);
  const deckY = lv.road + 0.2;
  g.add(box(bw, 0.25, len, concrete, ex, deckY - 0.125, (sz0 - 0.3) / 2, "Köprü"));
  g.add(box(bw - 0.1, 0.03, len, realistic ? texturedMaterial("paving") : mats.slab, ex, deckY + 0.015, (sz0 - 0.3) / 2));
  for (const sx of [-1, 1]) {
    g.add(box(0.05, 0.05, len, railM, ex + sx * (bw / 2 - 0.03), deckY + 0.03 + RAIL_H - 0.025, (sz0 - 0.3) / 2, "Köprü korkuluğu"));
    g.add(box(0.02, RAIL_H - 0.05, len, mats.glass, ex + sx * (bw / 2 - 0.03), deckY + 0.03 + (RAIL_H - 0.05) / 2, (sz0 - 0.3) / 2));
  }
  // ara ayaklar
  for (let z = sz0 + 3; z < -0.8; z += 3.5) {
    const gy = groundAt(L, site, ex, z);
    g.add(box(0.3, deckY - 0.25 - gy, 0.3, concrete, ex, (deckY - 0.25 + gy) / 2, z, "Köprü ayağı"));
  }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return g;
}

/** Peyzaj: dış zemin, sokak, yürüme yolu, ağaçlar, çit. Deterministik. */
function landscape(L: BuildingLayout, site: { width: number; depth: number; offsetX: number; offsetY: number }, entranceX: number | undefined, avoid: { x: number; y: number; w: number; d: number }[]) {
  const g = new THREE.Group();
  g.name = "Peyzaj";
  const sx0 = -site.offsetX, sz0 = -site.offsetY, sx1 = sx0 + site.width, sz1 = sz0 + site.depth;
  const lv = siteLevels(L);
  // çevre zemin (arsadan biraz koyu); çukur arsada arsanın üstü açık kalır
  const gm = mats.ground as THREE.MeshStandardMaterial;
  const outerMat = macroVariation(new THREE.MeshStandardMaterial({ map: gm.map, bumpMap: gm.bumpMap, bumpScale: gm.bumpScale, color: 0xc4cfb0, roughness: 1 }), 0.4);
  // yol altı arsada: sokak ve ön bahçe hizasında komşular yol kotunda, bina gerisinde arsa kotuna şevle iner
  const zw = Math.min(sz1, Math.max(sz0 + 1, 0)), slopeLen = Math.min(5, Math.max(1.5, (lv.road - lv.lot) * 1.5));
  const outerRects: [number, number, number, number, number][] = lv.sunken
    ? [[sx0 - 350, sz0 - 350, site.width + 700, 350, -0.33], [sx0 - 350, sz0, 350, zw - sz0, -0.33], [sx1, sz0, 350, zw - sz0, -0.33],
      [sx0 - 350, zw + slopeLen, 350, Math.max(0.5, sz1 - zw - slopeLen), lv.lot - 0.03], [sx1, zw + slopeLen, 350, Math.max(0.5, sz1 - zw - slopeLen), lv.lot - 0.03],
      [sx0 - 350, sz1, site.width + 700, 350, lv.lot - 0.03]]
    : [[sx0 - 350, sz0 - 350, site.width + 700, site.depth + 700, -0.33]];
  for (const [x, z, w, d, y] of outerRects) {
    const outer = new THREE.PlaneGeometry(w, d);
    worldUV(outer, new THREE.Vector3(), 6);
    const om = new THREE.Mesh(outer, outerMat);
    om.rotation.x = -Math.PI / 2;
    om.position.set(x + w / 2, y, z + d / 2);
    om.receiveShadow = true;
    g.add(om);
  }
  if (lv.sunken) {
    // yan komşulardaki şev: yan istinat duvarının bittiği yerden arsa kotuna
    for (const [xa, xb] of [[sx0 - 350, sx0], [sx1, sx1 + 350]] as const) {
      const geo = new THREE.BufferGeometry();
      const y0 = -0.33, y1 = lv.lot - 0.03, z0 = zw, z1 = zw + slopeLen;
      geo.setAttribute("position", new THREE.Float32BufferAttribute([xa, y0, z0, xb, y0, z0, xb, y1, z1, xa, y0, z0, xb, y1, z1, xa, y1, z1], 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(new Array(12).fill(0), 2));
      geo.computeVertexNormals();
      worldUV(geo, new THREE.Vector3(), 3);
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: outerMat.map, color: 0xc4cfb0, roughness: 1, side: THREE.DoubleSide }));
      m.name = "Şev";
      m.receiveShadow = true;
      g.add(m);
    }
  }
  // sokak (asfalt, şerit çizgisi) + bordür + kaldırım
  const roadW = site.width + 700, roadZ = sz0 - 6.5;
  const roadGeo = new THREE.PlaneGeometry(roadW, 9);
  worldUV(roadGeo, new THREE.Vector3(), 4);
  const road = new THREE.Mesh(roadGeo, texturedMaterial("asphalt"));
  road.rotation.x = -Math.PI / 2;
  road.position.set((sx0 + sx1) / 2, -0.31, roadZ);
  road.receiveShadow = true;
  g.add(road);
  const lineM = new THREE.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.7 });
  const dash = new THREE.InstancedMesh(new THREE.PlaneGeometry(3, 0.14).rotateX(-Math.PI / 2), lineM, 90);
  for (let i = 0; i < 90; i++) dash.setMatrixAt(i, new THREE.Matrix4().makeTranslation((sx0 + sx1) / 2 + (i - 45) * 6, -0.305, roadZ));
  dash.receiveShadow = true;
  g.add(dash);
  g.add(box(roadW, 0.17, 0.18, REAL_SLAB, (sx0 + sx1) / 2, -0.25, sz0 - 2.05, "Bordür"));
  const walk = box(roadW, 0.15, 2, texturedMaterial("paving"), (sx0 + sx1) / 2, -0.25, sz0 - 1);
  g.add(walk);
  // yürüme yolu: sokaktan girişe
  const ex = entranceX ?? L.W - 1;
  if (!lv.sunken) {
    const path = box(1.6, 0.06, Math.max(0.5, -sz0), texturedMaterial("paving"), ex, -0.27, sz0 / 2);
    g.add(path);
    // bahçe duvarı / çit (ön)
    const wallMat = mats.wallStone;
    g.add(box(Math.max(0, ex - 1.2 - sx0), 0.6, 0.25, wallMat, (sx0 + ex - 1.2) / 2, 0, sz0 + 0.12));
    g.add(box(Math.max(0, sx1 - ex - 1.2), 0.6, 0.25, wallMat, (ex + 1.2 + sx1) / 2, 0, sz0 + 0.12));
    // yürüme yolu boyunca bahçe lambaları (gece yanar)
    for (let z = sz0 + 1.2; z < -1; z += 3.2) g.add(gardenLamp(ex + 1.15, -0.3, z));
  }
  // giriş kapısının iki yanında aplik
  const entOp = L.floors.find((f) => f.z >= 0)?.openings.find((o) => o.kind === "entrance" && o.width < 2);
  if (entOp && entOp.orient === "h" && entOp.line < 0.01) {
    const gz = L.floors.find((f) => f.z >= 0)!.z;
    for (const s of [-1, 1]) g.add(box(0.12, 0.28, 0.1, LAMP, entOp.center + s * (entOp.width / 2 + 0.35), gz + 2.1, -L.extWall / 2 - 0.06, "Aplik"));
  }
  // arsa sınırı boyunca çit (yan ve arka): budanmış şimşir / defne
  const hedgeM = foliageMat(0x46612c);
  const hedgeAt = (x: number, z: number, w: number, d: number) => {
    const h = 1.5, gy = groundAt(L, site, x, z) + 0.3;
    const geo = new THREE.BoxGeometry(w, h, d, Math.max(1, Math.round(w * 2)), 3, Math.max(1, Math.round(d * 2)));
    lumpy(geo, 0.06, Math.round(x * 13 + z * 7));
    const m = new THREE.Mesh(geo, hedgeM);
    m.position.set(x, gy - 0.3 + h / 2, z);
    m.castShadow = m.receiveShadow = true;
    m.name = "Çit";
    g.add(m);
  };
  if (!lv.sunken) {
    hedgeAt(sx0 + 0.35, (sz0 + sz1) / 2 + 0.6, 0.7, site.depth - 1.6);
    hedgeAt(sx1 - 0.35, (sz0 + sz1) / 2 + 0.6, 0.7, site.depth - 1.6);
    hedgeAt((sx0 + sx1) / 2, sz1 - 0.35, site.width - 1.4, 0.7);
  }
  // ağaçlar
  const r = (() => { let s = Math.round(site.width * 131 + site.depth * 17) || 7; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; })();
  const n = Math.min(22, Math.max(5, Math.round((site.width * site.depth) / 70)));
  let placed = 0;
  for (let tries = 0; tries < 400 && placed < n; tries++) {
    const x = sx0 + 1.8 + r() * (site.width - 3.6);
    const z = sz0 + 2 + r() * (site.depth - 3.5);
    if (x > -3 && x < L.W + 3 && z > -3 && z < L.D + 5) continue; // binadan ve terastan uzak
    if (avoid.some((a) => x > a.x - 3 && x < a.x + a.w + 3 && z > a.y - 3.5 && z < a.y + a.d + 3.5)) continue;
    if (Math.abs(x - ex) < 2.2 && z < 0) continue; // yürüme yolu / köprü
    if (lv.sunken && (x < sx0 + 1.2 || x > sx1 - 1.2 || z < sz0 + 1.5 || z > sz1 - 1.2)) continue; // istinat duvarına yapışmasın
    // arka ve yan sınırda selvi, bahçe içinde yayvan yapraklı ağaç
    const edge = x < sx0 + 3 || x > sx1 - 3 || z > sz1 - 3;
    const tree = edge && r() < 0.6 ? cypress(4.5 + r() * 3, r) : leafyTree(3.2 + r() * 3.8, r);
    tree.position.set(x, groundAt(L, site, x, z), z);
    tree.rotation.y = r() * Math.PI * 2;
    g.add(tree);
    placed++;
  }
  // bina önüne çalılar + çiçek
  const flowerM = [0xd9486b, 0xf2f0e6, 0xe6b93a, 0x9b6fd1].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
  for (let x = 0.8; x < L.W - 0.5; x += 1.6) {
    if (Math.abs(x - ex) < 1.6) continue;
    const s = new THREE.Mesh(lumpy(smooth(new THREE.IcosahedronGeometry(0.45, 2)), 0.06, Math.round(x * 31)), foliageMat(0x557a33));
    s.position.set(x, lv.grade + 0.25, -0.8);
    s.scale.set(1.2, 0.8, 1);
    s.castShadow = true;
    s.receiveShadow = true;
    s.name = "Çalı";
    g.add(s);
    const fl = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.05, 0), flowerM[Math.floor(r() * flowerM.length)], 14);
    for (let i = 0; i < 14; i++) fl.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x + 0.8 + (r() - 0.5) * 0.7, lv.grade + 0.1 + r() * 0.15, -0.8 + (r() - 0.5) * 0.6));
    if (x + 0.8 < L.W - 0.3 && Math.abs(x + 0.8 - ex) > 1.2) g.add(fl);
  }
  // ufukta ağaç sırası: zemin ile gökyüzünün birleştiği keskin çizgi yumuşasın (tek çizim çağrısı)
  g.add(treeLine((sx0 + sx1) / 2, (sz0 + sz1) / 2, Math.max(site.width, site.depth) / 2 + 45, r));
  return g;
}

/** Yaprak malzemesi: köşe renkleriyle ton farkı, yumuşak gölgelenme */
const foliageCache = new Map<number, THREE.MeshStandardMaterial>();
function foliageMat(color: number) {
  let m = foliageCache.get(color);
  if (!m) {
    const t = textureSet("foliage");
    // doku açık tonlu: köşe rengi ve malzeme rengiyle çarpılır
    m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(1.9), map: t.map, bumpMap: t.bump, bumpScale: 2, roughness: 0.9, vertexColors: true });
    m.userData.tile = 1.2;
    foliageCache.set(color, m);
  }
  return m;
}
/** Geometrinin köşelerini rastgele oynatır (yumru yaprak kütlesi) ve köşe renklerine aydınlık / koyu ton yazar. */
function lumpy<T extends THREE.BufferGeometry>(geo: T, amt: number, seed: number): T {
  let s = (seed >>> 0) || 9;
  const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const pos = geo.getAttribute("position");
  const key = (i: number) => `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
  const off = new Map<string, [number, number, number, number]>();
  const col: number[] = [];
  let ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < pos.count; i++) { ymin = Math.min(ymin, pos.getY(i)); ymax = Math.max(ymax, pos.getY(i)); }
  for (let i = 0; i < pos.count; i++) {
    const k = key(i);
    if (!off.has(k)) off.set(k, [(r() - 0.5) * amt * 2, (r() - 0.5) * amt * 2, (r() - 0.5) * amt * 2, 0.82 + r() * 0.3]);
    const [dx, dy, dz, b] = off.get(k)!;
    const t = (pos.getY(i) - ymin) / Math.max(1e-6, ymax - ymin);
    const v = b * (0.72 + 0.4 * t); // altı koyu (kendi gölgesi), üstü güneşte açık
    col.push(v, v * (1.02 + (b - 0.97) * 0.2), v * 0.92);
    pos.setXYZ(i, pos.getX(i) + dx, pos.getY(i) + dy, pos.getZ(i) + dz);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  if (!geo.getAttribute("uv")) geo.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(pos.count * 2), 2));
  worldUV(geo, new THREE.Vector3(), 1.2);
  return geo;
}
/** Yayvan yapraklı ağaç: dallanan gövde + birkaç yaprak kümesi (tek ağda birleşik) */
function leafyTree(h: number, r: () => number) {
  const t = new THREE.Group();
  t.name = "Ağaç";
  const bark = texturedMaterial("bark");
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.19, h * 0.55, 8), bark);
  trunk.position.y = h * 0.275;
  t.add(trunk);
  for (let i = 0; i < 2; i++) {
    const br = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.08, h * 0.3, 6), bark);
    br.position.set((i ? 1 : -1) * h * 0.07, h * 0.58, 0);
    br.rotation.z = (i ? -1 : 1) * 0.5;
    t.add(br);
  }
  const tones = [0x587d34, 0x678c3d, 0x4c6e2b, 0x739545, 0x5d7a30];
  const parts: THREE.BufferGeometry[] = [];
  const R = h * 0.3;
  const blobs = 5 + Math.floor(r() * 3);
  for (let i = 0; i < blobs; i++) {
    const a = (i / blobs) * Math.PI * 2 + r();
    const rad = R * (0.55 + r() * 0.35);
    const geo = new THREE.IcosahedronGeometry(rad, 2);
    geo.translate(Math.cos(a) * R * 0.55, h * 0.66 + (r() - 0.3) * R * 0.7, Math.sin(a) * R * 0.55);
    parts.push(geo);
  }
  const top = new THREE.IcosahedronGeometry(R * 0.75, 2);
  top.translate(0, h * 0.82, 0);
  parts.push(top);
  const crown = new THREE.Mesh(lumpy(mergeGeos(parts), R * 0.12, Math.round(h * 1000)), foliageMat(tones[Math.floor(r() * tones.length)]));
  t.add(crown);
  t.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return t;
}
/** Selvi / servi: ince uzun, Akdeniz bahçesinin sınır ağacı */
function cypress(h: number, r: () => number) {
  const t = new THREE.Group();
  t.name = "Ağaç";
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.6, 6), texturedMaterial("bark"));
  trunk.position.y = 0.3;
  t.add(trunk);
  const geo = new THREE.SphereGeometry(0.5, 10, 14);
  geo.scale(0.55 + r() * 0.2, h / 1.0, 0.55 + r() * 0.2);
  geo.translate(0, h / 2 + 0.3, 0);
  const crown = new THREE.Mesh(lumpy(smooth(geo), 0.05, Math.round(h * 777)), foliageMat(0x3d5a27));
  t.add(crown);
  t.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return t;
}
function mergeGeos(list: THREE.BufferGeometry[]) {
  // yalnız konum: düzgün (yumuşak) normaller için köşeler birleştirilir
  const clean = list.map((g) => { const o = new THREE.BufferGeometry(); o.setAttribute("position", g.getAttribute("position")); if (g.index) o.setIndex(g.index); return o; });
  return mergeVertices(mergeGeometries(clean), 1e-4);
}
const smooth = (g: THREE.BufferGeometry) => mergeGeos([g]);
/** Uzak ağaç sırası: arsanın çevresinde halka, tek InstancedMesh (gölge yok, ucuz) */
function treeLine(cx: number, cz: number, radius: number, r: () => number) {
  const geo = lumpy(smooth(new THREE.IcosahedronGeometry(1, 2)), 0.12, 77);
  const m = new THREE.InstancedMesh(geo, foliageMat(0x4e6b36), 140);
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < 140; i++) {
    const a = (i / 140) * Math.PI * 2 + r() * 0.04;
    const d = radius + 60 + r() * 50 + (i % 3) * 18;
    const s = 3.5 + r() * 4;
    p.set(cx + Math.cos(a) * d, s * 0.8 - 0.4, cz + Math.sin(a) * d);
    sc.set(s * (0.9 + r() * 0.5), s * (0.9 + r() * 0.6), s * (0.9 + r() * 0.5));
    mtx.compose(p, q, sc);
    m.setMatrixAt(i, mtx);
    m.setColorAt(i, col.setHSL(0.24 + r() * 0.05, 0.25 + r() * 0.15, 0.55 + r() * 0.25));
  }
  m.name = "Ufuk ağaçları";
  m.frustumCulled = false;
  return m;
}
/** Bahçe lambası (babalık): gece başlığı yanar */
function gardenLamp(x: number, y: number, z: number) {
  const gl = new THREE.Group();
  gl.name = "Bahçe lambası";
  gl.add(box(0.12, 0.7, 0.12, REAL_FRAME, 0, 0.35, 0));
  gl.add(box(0.14, 0.12, 0.14, LAMP, 0, 0.62, 0));
  gl.add(box(0.18, 0.03, 0.18, REAL_FRAME, 0, 0.7, 0));
  gl.position.set(x, y, z);
  return gl;
}

export { near };
