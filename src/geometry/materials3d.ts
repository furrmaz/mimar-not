// Gerçekçi görünüm için tarayıcıda (canvas) üretilen dokular ve malzemeler. Dış dosya gerektirmez.
import * as THREE from "three";
import type { Materials } from "../shared/schema";

type Mat = Materials["wall"];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
function canvas(size = 512) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return { c, g: c.getContext("2d")! };
}
function noise(g: CanvasRenderingContext2D, size: number, amount: number, seed: number, mono = true) {
  const img = g.getImageData(0, 0, size, size);
  const r = rng(seed);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * amount;
    img.data[i] += n;
    img.data[i + 1] += mono ? n : (r() - 0.5) * amount;
    img.data[i + 2] += mono ? n : (r() - 0.5) * amount;
  }
  g.putImageData(img, 0, 0);
}
/** Büyük ölçekli leke / ton farkı (dokunun tekrar ettiği belli olmasın): yumuşak, kenardan sarılan daireler. */
function blotches(g: CanvasRenderingContext2D, s: number, seed: number, colors: string[], count: number, rMin: number, rMax: number, alpha: number) {
  const r = rng(seed);
  for (let i = 0; i < count; i++) {
    const x = r() * s, y = r() * s, rad = rMin + r() * (rMax - rMin);
    const col = colors[Math.floor(r() * colors.length)];
    for (const [ox, oy] of [[0, 0], [s, 0], [-s, 0], [0, s], [0, -s]]) {
      const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      grd.addColorStop(0, col); grd.addColorStop(1, "rgba(0,0,0,0)");
      g.globalAlpha = alpha;
      g.fillStyle = grd;
      g.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
  g.globalAlpha = 1;
}
const shade = (hex: string, k: number) => {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, k);
  return `#${c.getHexString()}`;
};

/** Her doku: dünya ölçüsünde `tile` metrelik bir kare. */
interface Tex { map: THREE.Texture; bump: THREE.Texture; roughMap: THREE.Texture; tile: number; rough: number }
const cache = new Map<string, Tex>();

function make(key: string, tile: number, rough: number, draw: (g: CanvasRenderingContext2D, s: number) => void): Tex {
  const hit = cache.get(key);
  if (hit) return hit;
  const S = 512;
  const { c, g } = canvas(S);
  draw(g, S);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  // kabartma: aynı görüntünün gri tonu
  const { c: bc, g: bg } = canvas(S);
  bg.filter = "grayscale(1) contrast(1.4)";
  bg.drawImage(c, 0, 0);
  const bump = new THREE.CanvasTexture(bc);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  // pürüzlülük: 0.78–1.0 arası, dokuyla değişen (lekeler ve derzler biraz farklı yansır)
  const { c: rc, g: rg } = canvas(S);
  rg.fillStyle = "#d8d8d8"; rg.fillRect(0, 0, S, S);
  rg.globalAlpha = 0.3; rg.filter = "grayscale(1) invert(1)"; rg.drawImage(c, 0, 0);
  const roughMap = new THREE.CanvasTexture(rc);
  roughMap.wrapS = roughMap.wrapT = THREE.RepeatWrapping;
  const t = { map, bump, roughMap, tile, rough };
  cache.set(key, t);
  return t;
}

/** Sıva: ince taneli doku + hafif mala izi ve yağmur lekesi (düz renk plastik gibi durmasın) */
function plaster(g: CanvasRenderingContext2D, s: number, base: string, seed: number) {
  g.fillStyle = base; g.fillRect(0, 0, s, s);
  blotches(g, s, seed * 7 + 3, [shade(base, -0.03), shade(base, 0.02), shade(base, -0.02)], 18, s * 0.08, s * 0.25, 0.18);
  const r = rng(seed * 11 + 5);
  g.globalAlpha = 0.025;
  for (let i = 0; i < 40; i++) {
    g.strokeStyle = r() > 0.5 ? "#ffffff" : "#6b6455";
    g.lineWidth = 6 + r() * 14;
    const x = r() * s, y = r() * s, a = r() * Math.PI;
    g.beginPath(); g.arc(x, y, 20 + r() * 60, a, a + 0.8 + r()); g.stroke();
  }
  g.globalAlpha = 1;
  noise(g, s, 12, seed);
}

const TEX: Record<Mat | "tile" | "grass" | "paving" | "wood_floor" | "inner" | "seramik" | "asphalt" | "bark" | "foliage" | "fabric" | "grain" | "rugweave", () => Tex> = {
  siva_beyaz: () => make("siva_beyaz", 3, 0.92, (g, s) => { plaster(g, s, "#f3f1ec", 1); }),
  siva_krem: () => make("siva_krem", 3, 0.92, (g, s) => { plaster(g, s, "#ece2cf", 2); }),
  siva_gri: () => make("siva_gri", 3, 0.9, (g, s) => { plaster(g, s, "#b9b8b4", 3); }),
  inner: () => make("inner", 2, 0.95, (g, s) => { g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, s, s); noise(g, s, 5, 4); }),
  beton: () => make("beton", 2.4, 0.85, (g, s) => {
    g.fillStyle = "#a9a7a2"; g.fillRect(0, 0, s, s); noise(g, s, 22, 5);
    g.strokeStyle = "rgba(60,60,60,.35)"; g.lineWidth = 2;
    g.strokeRect(1, 1, s - 2, s / 2 - 2); g.strokeRect(1, s / 2 + 1, s - 2, s / 2 - 2);
    g.fillStyle = "rgba(70,70,70,.45)";
    for (const y of [s / 4, (3 * s) / 4]) for (const x of [s / 6, s / 2, (5 * s) / 6]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
  }),
  tas: () => make("tas", 1.6, 0.95, (g, s) => {
    const r = rng(6);
    g.fillStyle = "#6f6558"; g.fillRect(0, 0, s, s);
    let y = 0;
    while (y < s) {
      const h = 40 + r() * 34;
      let x = -r() * 60;
      while (x < s) {
        const w = 60 + r() * 90;
        const base = ["#c9b79a", "#b9a586", "#d5c4a6", "#a8957a", "#c2ab8a"][Math.floor(r() * 5)];
        g.fillStyle = base;
        g.fillRect(x + 3, y + 3, w - 6, h - 6);
        g.fillStyle = shade(base, -0.08);
        g.fillRect(x + 3, y + h - 10, w - 6, 7);
        x += w;
      }
      y += h;
    }
    noise(g, s, 26, 7);
  }),
  tugla: () => make("tugla", 1.2, 0.9, (g, s) => {
    const r = rng(8);
    g.fillStyle = "#d8d0c4"; g.fillRect(0, 0, s, s);
    const bh = s / 16, bw = s / 4;
    for (let row = 0; row < 16; row++) for (let i = -1; i < 5; i++) {
      const x = i * bw + (row % 2 ? bw / 2 : 0);
      g.fillStyle = ["#a4523a", "#9a4a33", "#b05c40", "#8e4430"][Math.floor(r() * 4)];
      g.fillRect(x + 2, row * bh + 2, bw - 4, bh - 4);
    }
    noise(g, s, 20, 9);
  }),
  ahsap: () => make("ahsap", 1.2, 0.75, (g, s) => {
    const r = rng(10);
    const n = 8;
    for (let i = 0; i < n; i++) {
      const base = ["#8b5a35", "#9a673f", "#7f5230", "#a06d44"][Math.floor(r() * 4)];
      g.fillStyle = base;
      g.fillRect((i * s) / n, 0, s / n, s);
      g.strokeStyle = shade(base, -0.06); g.lineWidth = 1;
      for (let k = 0; k < 6; k++) { const x = (i * s) / n + r() * (s / n); g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + 6, s / 3, x - 6, (2 * s) / 3, x, s); g.stroke(); }
      g.fillStyle = "rgba(30,20,10,.55)"; g.fillRect(((i + 1) * s) / n - 3, 0, 3, s);
    }
    noise(g, s, 14, 11);
  }),
  tile: () => make("tile", 1.0, 0.8, (g, s) => {
    const r = rng(12);
    g.fillStyle = "#6b3424"; g.fillRect(0, 0, s, s);
    const rows = 8, cols = 6;
    for (let row = 0; row < rows; row++) for (let i = 0; i < cols; i++) {
      const x = (i * s) / cols, y = (row * s) / rows;
      const grd = g.createLinearGradient(x, 0, x + s / cols, 0);
      const base = ["#b5583a", "#a64f34", "#bd6443"][Math.floor(r() * 3)];
      grd.addColorStop(0, shade(base, -0.12)); grd.addColorStop(0.5, shade(base, 0.05)); grd.addColorStop(1, shade(base, -0.12));
      g.fillStyle = grd;
      g.fillRect(x + 1, y + 2, s / cols - 2, s / rows - 3);
    }
    noise(g, s, 18, 13);
  }),
  grass: () => make("grass", 6, 1, (g, s) => {
    g.fillStyle = "#6f8f45"; g.fillRect(0, 0, s, s);
    // çimde kuru / koyu lekeler: geniş alanlarda desen tekrarı göze batmasın
    blotches(g, s, 41, ["#82a050", "#5d7d35", "#8a9f55", "#58773a"], 30, s * 0.06, s * 0.2, 0.22);
    const r = rng(14);
    for (let i = 0; i < 26000; i++) {
      const x = r() * s, y = r() * s, h = 3 + r() * 6;
      g.strokeStyle = ["#5f7f38", "#7c9b4b", "#6d8d40", "#8fae5c", "#4f6d2c", "#a3b86a"][Math.floor(r() * 6)];
      g.lineWidth = 1 + r();
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 3, y - h); g.stroke();
    }
    noise(g, s, 10, 42, false);
  }),
  foliage: () => make("foliage", 1.2, 0.85, (g, s) => {
    // yaprak dokusu: koyu zeminde açık-koyu küçük yaprak lekeleri (ağaç tacı ve çitte)
    g.fillStyle = "#4a5f36"; g.fillRect(0, 0, s, s);
    const r = rng(48);
    for (let i = 0; i < 5200; i++) {
      const x = r() * s, y = r() * s, w = 3 + r() * 6, h = 2 + r() * 4;
      const v = r();
      g.fillStyle = v > 0.8 ? "#a9bf86" : v > 0.55 ? "#879f68" : v > 0.3 ? "#6b8452" : "#33452a";
      g.beginPath(); g.ellipse(x, y, w, h, r() * Math.PI, 0, Math.PI * 2); g.fill();
    }
    noise(g, s, 16, 49);
  }),
  // mobilya ayrıntı dokuları: açık nötr ton (üslup rengi malzeme rengiyle verilir)
  fabric: () => make("fabric", 0.25, 0.95, (g, s) => {
    g.fillStyle = "#e6e6e6"; g.fillRect(0, 0, s, s);
    for (let i = 0; i < s; i += 4) { g.fillStyle = i % 8 ? "rgba(0,0,0,.05)" : "rgba(255,255,255,.08)"; g.fillRect(0, i, s, 2); g.fillRect(i, 0, 2, s); }
    noise(g, s, 22, 50);
  }),
  grain: () => make("grain", 0.9, 0.7, (g, s) => {
    g.fillStyle = "#e8e8e8"; g.fillRect(0, 0, s, s);
    const r = rng(51);
    for (let i = 0; i < 70; i++) {
      const y = r() * s; g.strokeStyle = `rgba(60,40,20,${0.05 + r() * 0.12})`; g.lineWidth = 1 + r() * 3;
      g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= s; x += 32) g.lineTo(x, y + Math.sin(x / 60 + i) * 6 * r()); g.stroke();
    }
    noise(g, s, 10, 52);
  }),
  rugweave: () => make("rugweave", 0.6, 1, (g, s) => {
    g.fillStyle = "#e4e4e4"; g.fillRect(0, 0, s, s);
    const r = rng(53);
    for (let i = 0; i < 30000; i++) { g.fillStyle = r() > 0.5 ? "rgba(255,255,255,.12)" : "rgba(0,0,0,.1)"; g.fillRect(r() * s, r() * s, 2, 2); }
    noise(g, s, 18, 54);
  }),
  asphalt: () => make("asphalt", 4, 0.9, (g, s) => {
    g.fillStyle = "#4a4c4f"; g.fillRect(0, 0, s, s);
    blotches(g, s, 43, ["#3d3f42", "#56585b", "#45474a"], 18, s * 0.06, s * 0.22, 0.4);
    const r = rng(44);
    for (let i = 0; i < 14000; i++) { g.fillStyle = ["#2f3133", "#5d5f62", "#6a6b6d", "#3a3b3d"][Math.floor(r() * 4)]; g.fillRect(r() * s, r() * s, 1 + r() * 2, 1 + r() * 2); }
    noise(g, s, 14, 45);
  }),
  bark: () => make("bark", 0.8, 0.95, (g, s) => {
    g.fillStyle = "#5a4634"; g.fillRect(0, 0, s, s);
    const r = rng(46);
    for (let i = 0; i < 160; i++) { const x = r() * s; g.strokeStyle = ["#3f3024", "#6d5843", "#4c3b2c"][Math.floor(r() * 3)]; g.lineWidth = 2 + r() * 5; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + 8, s / 3, x - 8, (2 * s) / 3, x, s); g.stroke(); }
    noise(g, s, 18, 47);
  }),
  paving: () => make("paving", 1.2, 0.85, (g, s) => {
    const r = rng(15);
    g.fillStyle = "#9b958c"; g.fillRect(0, 0, s, s);
    const n = 4;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = ["#d3cdc2", "#c9c2b6", "#dcd6cb"][Math.floor(r() * 3)];
      g.fillRect((i * s) / n + 3, (j * s) / n + 3, s / n - 6, s / n - 6);
    }
    noise(g, s, 14, 16);
  }),
  wood_floor: () => make("wood_floor", 1.5, 0.6, (g, s) => {
    const r = rng(17);
    const n = 10;
    for (let i = 0; i < n; i++) { g.fillStyle = ["#c79b6d", "#b98c5e", "#d1a678"][Math.floor(r() * 3)]; g.fillRect(0, (i * s) / n, s, s / n - 2); }
    noise(g, s, 12, 18);
  }),
  seramik: () => make("seramik", 1.2, 0.35, (g, s) => {
    const r = rng(19);
    g.fillStyle = "#b9b4ac"; g.fillRect(0, 0, s, s);
    const n = 2;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = ["#e4e0d8", "#dedad1", "#e8e4dc"][Math.floor(r() * 3)];
      g.fillRect((i * s) / n + 2, (j * s) / n + 2, s / n - 4, s / n - 4);
    }
    noise(g, s, 6, 20);
  }),
};

/** Geniş zeminlerde (çim, asfalt) dokunun tekrar ettiği kareler görünmesin: dünya konumuna bağlı düşük frekanslı ton farkı. */
export function macroVariation(m: THREE.MeshStandardMaterial, amount = 0.32, scale = 0.045) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vMacroXZ;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvMacroXZ = (modelMatrix * vec4(transformed, 1.0)).xz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec2 vMacroXZ;
float mvHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mvNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mvHash(i), mvHash(i + vec2(1, 0)), f.x), mix(mvHash(i + vec2(0, 1)), mvHash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace("#include <map_fragment>", `#include <map_fragment>
{ float mv = mvNoise(vMacroXZ * ${scale.toFixed(4)}) * 0.6 + mvNoise(vMacroXZ * ${(scale * 3.7).toFixed(4)}) * 0.4;
  diffuseColor.rgb *= ${(1 - amount / 2).toFixed(3)} + ${amount.toFixed(3)} * mv; }`);
  };
  m.customProgramCacheKey = () => `macro-${amount}-${scale}`;
  return m;
}

const matCache = new Map<string, THREE.MeshStandardMaterial>();
export type TexKind = keyof typeof TEX;
export function textureSet(kind: TexKind) { return TEX[kind](); }
export function texturedMaterial(kind: keyof typeof TEX, opts: { color?: number; side?: THREE.Side } = {}) {
  const key = `${kind}-${opts.side ?? 0}-${opts.color ?? ""}`;
  const hit = matCache.get(key);
  if (hit) return hit;
  const t = TEX[kind]();
    const m = new THREE.MeshStandardMaterial({ map: t.map, bumpMap: t.bump, bumpScale: 0.6, roughnessMap: t.roughMap, roughness: Math.min(1, t.rough * 1.1), color: opts.color ?? 0xffffff, ...(opts.side != null ? { side: opts.side } : {}) });
  m.userData.tile = t.tile;
  if (kind === "grass" || kind === "asphalt") macroVariation(m, kind === "grass" ? 0.34 : 0.2);
  matCache.set(key, m);
  return m;
}

/** Kutu geometrisine dünya ölçüsünde UV yazar (dokunun bir karesi = tile metre). */
export function worldUV(geo: THREE.BufferGeometry, offset: THREE.Vector3, tile: number) {
  const pos = geo.getAttribute("position");
  const nor = geo.getAttribute("normal");
  const uv = geo.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + offset.x, y = pos.getY(i) + offset.y, z = pos.getZ(i) + offset.z;
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i));
    let u: number, v: number;
    if (ny > 0.5) { u = x; v = z; } else if (nx > 0.5) { u = z; v = y; } else { u = x; v = y; }
    uv.setXY(i, u / tile, v / tile);
  }
  uv.needsUpdate = true;
}
