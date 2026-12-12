// Akıllı ev ön planı: plandaki mahallere göre önerilen akıllı ev cihazları (aydınlatma anahtarı, perde motoru,
// termostat, sensörler, kapı kilidi, interkom). Youvam (Ninova) paket adlarıyla gruplanır; mimar müşteriyi
// teklif için Youvam'a yönlendirebilir (src/partners/youvam.ts). Kesin keşif değil, ön listedir.
import type { BuildingLayout, FloorLayout, PlacedRoom } from "./layout";

export type SmartPackage = "aydinlatma" | "iklim" | "guvenlik" | "kilit" | "interkom" | "merkez";
export const SMART_PACKAGES: { id: SmartPackage; label: string; youvam: string }[] = [
  { id: "aydinlatma", label: "Aydınlatma ve perde", youvam: "Aydınlatma & Perde" },
  { id: "iklim", label: "İklimlendirme", youvam: "İklimlendirme" },
  { id: "guvenlik", label: "Güvenlik ve sensörler", youvam: "Güvenlik Paketi" },
  { id: "kilit", label: "Akıllı kapı kilidi", youvam: "Akıllı Kapı Kilidi" },
  { id: "interkom", label: "Görüntülü interkom", youvam: "İnterkom" },
  { id: "merkez", label: "Kontrol paneli ve ağ geçidi", youvam: "Full Akıllı Ev Sistemi" },
];

export type SmartDeviceKind =
  | "anahtar" | "perde" | "priz" | "termostat" | "duman" | "gaz" | "su" | "hareket" | "kapiSensor"
  | "kilit" | "interkom" | "panel" | "gateway";

const DEVICE: Record<SmartDeviceKind, { label: string; pkg: SmartPackage }> = {
  anahtar: { label: "Akıllı dokunmatik anahtar", pkg: "aydinlatma" },
  perde: { label: "Akıllı perde / panjur motoru", pkg: "aydinlatma" },
  priz: { label: "Akıllı priz", pkg: "aydinlatma" },
  termostat: { label: "Akıllı termostat", pkg: "iklim" },
  duman: { label: "Duman sensörü", pkg: "guvenlik" },
  gaz: { label: "Gaz kaçak sensörü", pkg: "guvenlik" },
  su: { label: "Su baskın sensörü", pkg: "guvenlik" },
  hareket: { label: "Hareket sensörü", pkg: "guvenlik" },
  kapiSensor: { label: "Kapı / pencere sensörü", pkg: "guvenlik" },
  kilit: { label: "Akıllı kapı kilidi", pkg: "kilit" },
  interkom: { label: "Görüntülü interkom iç ünitesi", pkg: "interkom" },
  panel: { label: "Akıllı ev kontrol paneli (duvar ekranı)", pkg: "merkez" },
  gateway: { label: "Zigbee ağ geçidi", pkg: "merkez" },
};
export const smartDeviceLabel = (k: SmartDeviceKind) => DEVICE[k].label;
export const smartDevicePackage = (k: SmartDeviceKind) => DEVICE[k].pkg;

export interface SmartDevice { kind: SmartDeviceKind; label: string; pkg: SmartPackage; count: number; note?: string }
export interface SmartRoom { level: number; floor: string; roomId: string; room: string; unit?: string; devices: SmartDevice[] }
export interface SmartHomePlan {
  rooms: SmartRoom[];
  /** Bina geneli cihaz toplamları */
  totals: SmartDevice[];
  /** Daire / konut sayısı (apartmanda daire başına bir merkez, kilit, interkom) */
  homes: number;
  /** Konut tipi tahmini: "3+1" gibi (en büyük daireye göre) */
  typology: string;
  /** Konut başına ortalama net alan (m²) */
  areaPerHome: number;
  /** Apartmanda daire tipleri ("2+1", "3+1" …) */
  typologies: string[];
}

const LIVING = new Set(["salon", "yemek"]);
const BED = new Set(["yatak", "ebeveyn", "cocuk", "misafir"]);
const CURTAIN = new Set(["salon", "yemek", "yatak", "ebeveyn", "cocuk", "misafir", "calisma", "ofis"]);
const WET = new Set(["banyo", "wc", "camasir"]);
const CIRC = new Set(["hol", "antre", "koridor", "merdiven"]);
const NO_DEVICE = new Set(["balkon", "teras", "garaj", "magaza"]);

/** Odanın dış duvarındaki pencere / balkon kapısı / giriş açıklıkları */
function roomOpenings(f: FloorLayout, r: PlacedRoom, kinds: string[]) {
  const a = r.rect, t = 0.35;
  return f.openings.filter((o) => o.exterior && kinds.includes(o.kind) && (o.orient === "h"
    ? o.center > a.x && o.center < a.x + a.w && (Math.abs(o.line - a.y) < t || Math.abs(o.line - (a.y + a.h)) < t)
    : o.center > a.y && o.center < a.y + a.h && (Math.abs(o.line - a.x) < t || Math.abs(o.line - (a.x + a.w)) < t)));
}

const roomName = (r: PlacedRoom) => (r.unit ? `${r.unit} · ${r.name}` : r.name);
const dev = (kind: SmartDeviceKind, count: number, note?: string): SmartDevice => ({ kind, label: DEVICE[kind].label, pkg: DEVICE[kind].pkg, count, note });

/** Binanın akıllı ev ön planı. */
export function smartHomePlan(L: BuildingLayout): SmartHomePlan {
  const rooms: SmartRoom[] = [];
  const homes = new Map<string, { area: number; beds: number; living: number; hub?: SmartRoom; entry?: SmartRoom; entryByDoor?: boolean; any?: SmartRoom; entranceDoors: number }>();
  for (const f of L.floors) {
    for (const r of f.rooms) {
      if (r.void || NO_DEVICE.has(r.type)) continue;
      const key = r.unit ?? "";
      const h = homes.get(key) ?? { area: 0, beds: 0, living: 0, entranceDoors: 0 };
      homes.set(key, h);
      h.area += r.rect.w * r.rect.h;
      if (BED.has(r.type)) h.beds++;
      if (r.type === "salon") h.living++;
      const devices: SmartDevice[] = [];
      const area = r.rect.w * r.rect.h;
      if (r.type !== "depo" && r.type !== "kiler" && r.type !== "teknik") {
        // salon ve büyük mekânlarda iki aydınlatma devresi (genel + vurgu/sarkıt)
        devices.push(dev("anahtar", LIVING.has(r.type) && area > 20 ? 2 : 1));
      }
      if (CURTAIN.has(r.type)) {
        const n = roomOpenings(f, r, ["window", "balconyDoor"]).length;
        if (n) devices.push(dev("perde", n, n > 1 ? "Her pencere / balkon kapısı için bir motor" : undefined));
      }
      if (r.type === "salon") devices.push(dev("priz", 2, "TV ünitesi ve klima / ısıtıcı"));
      if (r.type === "mutfak") devices.push(dev("priz", 1, "Su ısıtıcı, kahve makinesi"), dev("duman", 1), dev("gaz", 1, "Ocak / kombi yakınına"), dev("su", 1, "Evye altına"));
      if (WET.has(r.type)) devices.push(dev("su", 1, r.type === "camasir" ? "Çamaşır makinesi arkasına" : "Lavabo / klozet yakınına"));
      if (r.type === "teknik") devices.push(dev("gaz", 1, "Kombi yakınına"), dev("su", 1));
      if (CIRC.has(r.type)) devices.push(dev("hareket", 1, "Gece yolu aydınlatması ve alarm"));
      if (r.type === "hol" || r.type === "koridor") devices.push(dev("duman", 1));
      const balc = roomOpenings(f, r, ["balconyDoor"]).length;
      const ent = roomOpenings(f, r, ["entrance"]).length;
      if (balc + ent) devices.push(dev("kapiSensor", balc + ent, ent ? "Giriş kapısı ve balkon kapıları" : "Balkon / teras kapıları"));
      h.entranceDoors += ent;
      const sr: SmartRoom = { level: f.level, floor: f.name, roomId: r.id, room: roomName(r), unit: r.unit, devices };
      rooms.push(sr);
      h.any ??= sr;
      if (!h.hub && r.type === "salon") h.hub = sr;
      if (ent && !h.entryByDoor) { h.entry = sr; h.entryByDoor = true; }
      else if (!h.entry && (r.type === "antre" || r.type === "hol")) h.entry = sr;
    }
  }
  // konut başına merkez cihazlar (apartmanda ortak alanlar konut sayılmaz)
  if (homes.size > 1) homes.delete("");
  for (const h of homes.values()) {
    const hub = h.hub ?? h.any, entry = h.entry ?? hub;
    if (!hub || !entry) continue;
    hub.devices.push(dev("panel", 1, "Tüm evi tek ekrandan yönetir"), dev("gateway", 1), dev("termostat", 1, "Kombi / klima ile çalışır"));
    entry.devices.push(dev("kilit", 1, "Giriş kapısı (şifre, kart, parmak izi, uygulama)"), dev("interkom", 1, "Giriş kapısı yanına"));
  }
  const tot = new Map<SmartDeviceKind, number>();
  for (const r of rooms) for (const d of r.devices) tot.set(d.kind, (tot.get(d.kind) ?? 0) + d.count);
  const order = Object.keys(DEVICE) as SmartDeviceKind[];
  const totals = order.filter((k) => tot.has(k)).map((k) => dev(k, tot.get(k)!));
  const hs = [...homes.values()];
  const big = hs.reduce((a, b) => (b.beds > a.beds ? b : a), hs[0] ?? { beds: 0, living: 1, area: 0 });
  const n = Math.max(1, hs.length);
  return {
    rooms: rooms.filter((r) => r.devices.length),
    totals,
    homes: n,
    typology: `${Math.max(1, big.beds)}+${Math.max(1, big.living)}`,
    areaPerHome: Math.round(hs.reduce((s, h) => s + h.area, 0) / n),
    typologies: [...new Set(hs.map((h) => `${Math.max(1, h.beds)}+${Math.max(1, h.living)}`))].sort(),
  };
}

/** Seçili paketlere göre süz */
export function filterPackages<T extends { pkg: SmartPackage }>(list: T[], on: Set<SmartPackage>): T[] {
  return list.filter((d) => on.has(d.pkg));
}

/** Youvam iletişim formundaki konut büyüklüğü seçeneği */
export function youvamSizeOption(typology: string, area: number): string {
  const beds = parseInt(typology, 10) || 1;
  if (beds <= 1 && area <= 70) return "1+1 (50-70 m²)";
  if (beds <= 2 && area <= 100) return "2+1 (70-100 m²)";
  if (beds <= 3 && area <= 140) return "3+1 (100-140 m²)";
  if (beds <= 4 && area <= 180) return "4+1 (140-180 m²)";
  return "Villa / 180 m² üzeri";
}

export const floorSmartRooms = (p: SmartHomePlan, level: number) => p.rooms.filter((r) => r.level === level);

// ---------- Plan ve 3D işaretleri ----------

/** Planda ve 3D'de gösterilen cihaz işareti: (x, y) dünya koordinatı (m), h döşemeden yükseklik, n duvar normali (tavan için 0,0). */
export interface SmartMarker { level: number; kind: SmartDeviceKind; pkg: SmartPackage; label: string; room: string; x: number; y: number; h: number; nx: number; ny: number }

/** Planda cihaz simgesindeki kısa harf */
export const SMART_GLYPH: Record<SmartDeviceKind, string> = {
  anahtar: "A", perde: "P", priz: "Pr", termostat: "T", duman: "D", gaz: "G", su: "Su", hareket: "H", kapiSensor: "M",
  kilit: "K", interkom: "İ", panel: "E", gateway: "Z",
};
/** Paket renkleri (plan, 3D, lejant) */
export const SMART_COLORS: Record<SmartPackage, string> = {
  aydinlatma: "#f59e0b", iklim: "#ef4444", guvenlik: "#7c3aed", kilit: "#0f766e", interkom: "#2563eb", merkez: "#10b981",
};

/** Odanın kenarındaki açıklıklar (iç ya da dış), kinds verilmezse hepsi */
function edgeOpenings(f: FloorLayout, r: PlacedRoom, kinds?: string[]) {
  const a = r.rect, t = 0.35;
  return f.openings.filter((o) => (!kinds || kinds.includes(o.kind)) && (o.orient === "h"
    ? o.center > a.x && o.center < a.x + a.w && (Math.abs(o.line - a.y) < t || Math.abs(o.line - (a.y + a.h)) < t)
    : o.center > a.y && o.center < a.y + a.h && (Math.abs(o.line - a.x) < t || Math.abs(o.line - (a.x + a.w)) < t)));
}

/** Akıllı ev ön planındaki her cihaz için plan / 3D konumu */
export function smartMarkers(L: BuildingLayout, plan: SmartHomePlan = smartHomePlan(L)): SmartMarker[] {
  const out: SmartMarker[] = [];
  const ceil = L.H - L.slab - 0.02;
  for (const sr of plan.rooms) {
    const f = L.floors.find((x) => x.level === sr.level);
    const r = f?.rooms.find((x) => x.id === sr.roomId);
    if (!f || !r) continue;
    const a = r.rect, cx = a.x + a.w / 2, cy = a.y + a.h / 2;
    const clampX = (x: number) => Math.min(a.x + a.w - 0.15, Math.max(a.x + 0.15, x));
    const clampY = (y: number) => Math.min(a.y + a.h - 0.15, Math.max(a.y + 0.15, y));
    /** açıklığın oda içindeki noktası: duvar boyunca kaydırma (along) ve içeri (inset) */
    const at = (o: { orient: "h" | "v"; line: number; center: number }, along: number, inset: number) => {
      if (o.orient === "h") { const ny = Math.sign(cy - o.line) || 1; return { x: clampX(o.center + along), y: o.line + ny * inset, nx: 0, ny }; }
      const nx = Math.sign(cx - o.line) || 1; return { x: o.line + nx * inset, y: clampY(o.center + along), nx, ny: 0 };
    };
    const doors = edgeOpenings(f, r, ["door", "entrance"]);
    const door = doors.find((o) => o.kind === "entrance") ?? doors[0];
    // kapı yoksa sol alt köşe duvarı
    const wallRef = door ?? { orient: "v" as const, line: a.x, center: a.y + 0.6, width: 0 };
    const dw = (door?.width ?? 0) / 2;
    const push = (d: SmartDevice, p: { x: number; y: number; nx: number; ny: number }, h: number) =>
      out.push({ level: f.level, kind: d.kind, pkg: d.pkg, label: d.label, room: sr.room, x: p.x, y: p.y, h, nx: p.nx, ny: p.ny });
    const windows = edgeOpenings(f, r, ["window", "balconyDoor"]).filter((o) => o.exterior);
    const doorsOut = edgeOpenings(f, r, ["entrance", "balconyDoor"]).filter((o) => o.exterior);
    let ceilingK = 0;
    for (const d of sr.devices) {
      for (let k = 0; k < d.count; k++) {
        switch (d.kind) {
          case "anahtar": push(d, at(wallRef, dw + 0.25 + k * 0.18, 0.1), 1.1); break;
          case "perde": { const w = windows[k % Math.max(1, windows.length)]; if (w) push(d, at(w, 0, 0.12), Math.min(ceil - 0.05, w.head + 0.1)); break; }
          case "priz": push(d, k % 2 ? { x: a.x + a.w - 0.12, y: cy + 0.4, nx: -1, ny: 0 } : { x: a.x + 0.12, y: cy - 0.4, nx: 1, ny: 0 }, 0.4); break;
          case "termostat": push(d, at(wallRef, -(dw + 0.45), 0.1), 1.5); break;
          case "panel": push(d, at(wallRef, -(dw + 0.9), 0.1), 1.45); break;
          case "gateway": push(d, at(wallRef, -(dw + 0.9), 0.1), 2.0); break;
          case "duman": case "hareket": {
            // oda adı ve alanı merkezde yazılı: tavan cihazları biraz yukarıda / köşelerde
            const up = Math.max(0, Math.min(a.h / 2 - 0.35, 0.95));
            const spots = [[cx, cy + up], [a.x + a.w - 0.4, a.y + a.h - 0.4], [a.x + 0.4, a.y + a.h - 0.4]];
            const [x, y] = spots[ceilingK++ % spots.length];
            push(d, { x, y, nx: 0, ny: 0 }, ceil); break;
          }
          case "gaz": push(d, { x: a.x + 0.25, y: a.y + a.h - 0.25, nx: 0, ny: 0 }, ceil - 0.25); break;
          case "su": push(d, { x: a.x + a.w - 0.25 - k * 0.3, y: a.y + 0.25, nx: 0, ny: 0 }, 0.05); break;
          case "kapiSensor": { const o = doorsOut[k % Math.max(1, doorsOut.length)]; if (o) push(d, at(o, o.width / 2 - 0.1, 0.1), Math.min(ceil - 0.05, o.head)); break; }
          case "kilit": push(d, door ? at(door, dw - 0.12, 0.08) : at(wallRef, 0, 0.08), 1.0); break;
          case "interkom": push(d, at(wallRef, dw + 0.55, 0.1), 1.5); break;
        }
      }
    }
  }
  return out;
}

/** Kat planı üstüne akıllı ev cihaz simgeleri (SVG parçası). X, Y: dünya → px. */
export function smartPlanSVG(markers: SmartMarker[], level: number, X: (x: number) => number, Y: (y: number) => number, pkgs?: Set<SmartPackage>): string {
  const list = markers.filter((m) => m.level === level && (!pkgs || pkgs.has(m.pkg)));
  // aynı noktaya düşenleri hafifçe ayır
  const seen = new Map<string, number>();
  const parts = list.map((m) => {
    const key = `${Math.round(m.x * 4)}:${Math.round(m.y * 4)}`;
    const n = seen.get(key) ?? 0; seen.set(key, n + 1);
    const px = X(m.x) + n * 13, py = Y(m.y);
    const c = SMART_COLORS[m.pkg], g = SMART_GLYPH[m.kind];
    const ceiling = m.nx === 0 && m.ny === 0 && m.h > 1.5;
    const shape = ceiling
      ? `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="7.5" fill="#fff" stroke="${c}" stroke-width="2" stroke-dasharray="3 2"/>`
      : `<rect x="${(px - 7.5).toFixed(1)}" y="${(py - 7.5).toFixed(1)}" width="15" height="15" rx="3.5" fill="${c}"/>`;
    return `<g class="sh-mark"><title>${m.label} · ${m.room}</title>${shape}<text x="${px.toFixed(1)}" y="${(py + 3.4).toFixed(1)}" font-size="${g.length > 1 ? 7.5 : 9.5}" font-weight="700" text-anchor="middle" fill="${ceiling ? c : "#fff"}">${g}</text></g>`;
  });
  return `<g class="smart-home">${parts.join("")}</g>`;
}

/** Plan lejantı için: bu katta görünen cihaz türleri */
export function smartLegend(markers: SmartMarker[], level?: number): { kind: SmartDeviceKind; label: string; glyph: string; color: string; count: number }[] {
  const m = new Map<SmartDeviceKind, number>();
  for (const x of markers) if (level == null || x.level === level) m.set(x.kind, (m.get(x.kind) ?? 0) + 1);
  return (Object.keys(DEVICE) as SmartDeviceKind[]).filter((k) => m.has(k)).map((k) => ({ kind: k, label: DEVICE[k].label, glyph: SMART_GLYPH[k], color: SMART_COLORS[DEVICE[k].pkg], count: m.get(k)! }));
}
