// Standart yapım detayları (1/5 – 1/10): denizlik, lento, subasman, teras parapeti, balkon kapısı eşiği, ıslak hacim döşemesi.
// Katman kalınlıkları projeden (duvar, cephe malzemesi) okunur; avan / uygulama projesine başlangıç taslağıdır.
import type { BuildingLayout } from "./layout";
import type { Program } from "../shared/schema";
import { svgDoc, text } from "./svg";

export type DetailId = "denizlik" | "lento" | "subasman" | "parapet" | "esik" | "islak";
export const DETAILS: { id: DetailId; name: string; scale: string; hint: string }[] = [
  { id: "denizlik", name: "Pencere denizlik detayı", scale: "1/5", hint: "Mermer denizlik, damlalık, doğrama, mantolama dönüşü" },
  { id: "lento", name: "Pencere lento detayı", scale: "1/5", hint: "Betonarme lento, yalıtım sürekliliği, doğrama üst kasası" },
  { id: "subasman", name: "Subasman ve temel perdesi", scale: "1/10", hint: "Su yalıtımı, XPS, drenaj, zemin kat döşemesi" },
  { id: "parapet", name: "Teras çatı parapeti", scale: "1/10", hint: "Membran dönüşü, harpuşta, eğim betonu, ters teras" },
  { id: "esik", name: "Balkon kapısı eşiği", scale: "1/5", hint: "Kot farkı, su yalıtımı dönüşü, mermer eşik" },
  { id: "islak", name: "Islak hacim döşemesi", scale: "1/5", hint: "Sürme yalıtım, köşe bandı, eğimli şap, süzgeç" },
];

interface Ctx { wall: number; wallName: string; ins: number; insName: string; cladding: string; flatRoof: boolean }
function ctxOf(program: Program, L?: BuildingLayout): Ctx {
  const stone = program.materials?.wall === "tas" || program.materials?.accent === "tas";
  const brick = program.materials?.wall === "tugla";
  const wall = brick ? 19 : 20;
  return {
    wall, wallName: brick ? `Yatay delikli tuğla ${wall} cm` : `Gazbeton ${wall} cm (G2/04)`,
    ins: 5, insName: "Taş yünü levha 5 cm (mantolama)",
    cladding: stone ? "Doğal taş kaplama 3 cm" : "Dekoratif dış cephe sıvası",
    flatRoof: (L?.roof ?? program.roof) === "duz",
  };
}

// --- çizim yardımcıları (yerel koordinat cm, y yukarı)
const PATTERNS = `<defs>
<pattern id="dt-beton" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" fill="#f1efe9"/><circle cx="3" cy="4" r="0.9" fill="#8a8a8a"/><circle cx="10" cy="9" r="1.2" fill="#8a8a8a"/><path d="M6 12 l2 -1 l1 2z" fill="#9a9a9a"/></pattern>
<pattern id="dt-gaz" width="10" height="10" patternUnits="userSpaceOnUse"><rect width="10" height="10" fill="#f7f4ee"/><circle cx="3" cy="3" r="0.8" fill="#b5b0a6"/><circle cx="8" cy="7" r="0.6" fill="#b5b0a6"/></pattern>
<pattern id="dt-tugla" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#f6ebe3"/><line x1="0" y1="0" x2="0" y2="8" stroke="#b9734f" stroke-width="1"/></pattern>
<pattern id="dt-yalitim" width="12" height="12" patternUnits="userSpaceOnUse"><rect width="12" height="12" fill="#fff6d6"/><path d="M0 6 Q3 0 6 6 T12 6" fill="none" stroke="#c9a227" stroke-width="0.9"/></pattern>
<pattern id="dt-xps" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#e3f0fb"/><path d="M0 8 L8 0" stroke="#7fa9cf" stroke-width="0.7"/></pattern>
<pattern id="dt-toprak" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#efe4d2"/><path d="M0 16 L16 0 M-4 4 L4 -4 M12 20 L20 12" stroke="#a88a62" stroke-width="0.8"/></pattern>
<pattern id="dt-sap" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill="#ecebe8"/><circle cx="2" cy="2" r="0.5" fill="#999"/></pattern>
<pattern id="dt-mermer" width="20" height="6" patternUnits="userSpaceOnUse"><rect width="20" height="6" fill="#f4f1ec"/><path d="M0 4 Q6 1 12 4 T20 3" fill="none" stroke="#c8c1b5" stroke-width="0.6"/></pattern>
</defs>`;

class Draw {
  out: string[] = [];
  labels: { px: number; py: number; t: string; side: "l" | "r" }[] = [];
  /** çizimin cm cinsinden sınırları (etiketler hariç) */
  bb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  constructor(public k: number, public ox: number, public oy: number) {}
  private grow(x: number, y: number) { const b = this.bb; b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); }
  X = (x: number) => this.ox + x * this.k;
  Y = (y: number) => this.oy - y * this.k;
  rect(x: number, y: number, w: number, h: number, fill: string, stroke = "#2b2b2e", sw = 1) {
    this.grow(x, y); this.grow(x + w, y + h);
    this.out.push(`<rect x="${this.X(Math.min(x, x + w)).toFixed(1)}" y="${this.Y(Math.max(y, y + h)).toFixed(1)}" width="${(Math.abs(w) * this.k).toFixed(1)}" height="${(Math.abs(h) * this.k).toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
  }
  poly(pts: [number, number][], fill: string, stroke = "#2b2b2e", sw = 1) {
    for (const [x, y] of pts) this.grow(x, y);
    this.out.push(`<polygon points="${pts.map(([x, y]) => `${this.X(x).toFixed(1)},${this.Y(y).toFixed(1)}`).join(" ")}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
  }
  line(x1: number, y1: number, x2: number, y2: number, stroke = "#2b2b2e", sw = 1, dash = "") {
    this.grow(x1, y1); this.grow(x2, y2);
    this.out.push(`<line x1="${this.X(x1).toFixed(1)}" y1="${this.Y(y1).toFixed(1)}" x2="${this.X(x2).toFixed(1)}" y2="${this.Y(y2).toFixed(1)}" stroke="${stroke}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`);
  }
  /** Su yalıtımı (kalın kesikli koyu çizgi) */
  membrane(pts: [number, number][]) {
    this.out.push(`<polyline points="${pts.map(([x, y]) => `${this.X(x).toFixed(1)},${this.Y(y).toFixed(1)}`).join(" ")}" fill="none" stroke="#1f3b8a" stroke-width="2.6" stroke-dasharray="7 3"/>`);
  }
  label(x: number, y: number, t: string, side: "l" | "r") { this.labels.push({ px: this.X(x), py: this.Y(y), t, side }); }
  /** Etiketleri sol / sağ sütunlarda sırala ve kılavuz çizgisiyle bağla */
  flush(left: number, right: number, top: number, bottom: number) {
    for (const side of ["l", "r"] as const) {
      const list = this.labels.filter((l) => l.side === side).sort((a, b) => a.py - b.py);
      if (!list.length) continue;
      const gap = Math.max(18, Math.min(34, (bottom - top) / list.length));
      let y = Math.max(top, Math.min(list[0].py, bottom - gap * (list.length - 1)));
      for (const l of list) {
        const ty = Math.max(y, l.py - gap * 2);
        y = ty + gap;
        const tx = side === "l" ? left : right;
        const elbow = side === "l" ? left + 8 : right - 8;
        this.out.push(`<polyline points="${l.px.toFixed(1)},${l.py.toFixed(1)} ${elbow},${ty.toFixed(1)} ${tx},${ty.toFixed(1)}" fill="none" stroke="#7a4e2d" stroke-width="0.8"/><circle cx="${l.px.toFixed(1)}" cy="${l.py.toFixed(1)}" r="2" fill="#7a4e2d"/>`);
        this.out.push(text(side === "l" ? tx - 4 : tx + 4, ty + 3.5, l.t, 10.5, { anchor: side === "l" ? "end" : "start" }));
      }
    }
  }
  dim(x1: number, y1: number, x2: number, y2: number, label: string) {
    const horiz = Math.abs(y1 - y2) < 1e-6;
    this.out.push(`<line x1="${this.X(x1)}" y1="${this.Y(y1)}" x2="${this.X(x2)}" y2="${this.Y(y2)}" stroke="#7a4e2d" stroke-width="0.8"/>`);
    for (const [x, y] of [[x1, y1], [x2, y2]]) this.out.push(`<line x1="${this.X(x) - 3}" y1="${this.Y(y) + 3}" x2="${this.X(x) + 3}" y2="${this.Y(y) - 3}" stroke="#7a4e2d" stroke-width="1.1"/>`);
    this.out.push(horiz ? text((this.X(x1) + this.X(x2)) / 2, this.Y(y1) - 4, label, 9.5, { fill: "#7a4e2d" }) : text(this.X(x1) - 4, (this.Y(y1) + this.Y(y2)) / 2, label, 9.5, { fill: "#7a4e2d", rotate: -90 }));
  }
}

function wallFill(c: Ctx) { return c.wall === 19 ? "url(#dt-tugla)" : "url(#dt-gaz)"; }

function drawDetail(id: DetailId, c: Ctx, d: Draw) {
  const t = c.wall, ins = c.ins;
  // dış yüz x = 0 noktasında duvar başlar; mantolama x < 0 tarafında
  const outer = -(ins + 1.5);
  if (id === "denizlik" || id === "lento") {
    const top = id === "denizlik";
    if (top) {
      d.rect(0, -40, t, 40, wallFill(c));
      d.rect(-ins, -40, ins, 40, "url(#dt-yalitim)");
      d.rect(outer, -40, 1.5, 40, "#e9e4da");
      d.rect(t, -40, 2, 40, "#f3f1ec");
      // dış mermer denizlik: eğimli, damlalıklı
      d.poly([[outer - 4, -3], [7, -1], [7, 1.2], [outer - 4, -0.4]], "url(#dt-mermer)");
      d.line(outer - 2.5, -3, outer - 2.5, -2.2, "#2b2b2e", 1.4);
      d.rect(0, -1, 7, 1, "#bfbab0", "#2b2b2e", 0.6);
      // doğrama alt kasası ve cam
      d.rect(5, 1.2, 7, 6, "#ffffff", "#2b2b2e", 1.2);
      d.rect(6, 7.2, 5, 4, "#ffffff", "#2b2b2e", 1);
      d.line(7.8, 11.2, 7.8, 32, "#2f6fb0", 1.2); d.line(9.4, 11.2, 9.4, 32, "#2f6fb0", 1.2);
      // iç denizlik
      d.rect(12, 0, t + 2 - 12 + 3, 2, "url(#dt-mermer)");
      d.rect(12, -1.2, 1, 1.2, "#d9a441", "#2b2b2e", 0.5);
      d.label(outer - 3, -1.8, "Mermer denizlik 3 cm, %5 eğim", "l");
      d.label(outer - 2.5, -2.6, "Damlalık oluğu", "l");
      d.label(outer + 0.7, -20, c.cladding, "l");
      d.label(-ins / 2, -28, c.insName, "l");
      d.label(t / 2, -30, c.wallName, "r");
      d.label(8.6, 24, "Low-E çift cam 4+16+4", "r");
      d.label(8.5, 4, "Isı yalıtımlı PVC / alüminyum doğrama", "r");
      d.label(t + 3, 1, "İç denizlik (mermer) 2 cm", "r");
      d.label(12.5, -0.6, "Poliüretan köpük + silikon", "r");
      d.label(3, -0.5, "Su yalıtım bandı (denizlik altı)", "l");
      d.dim(outer - 4, -46, t + 2, -46, `${(t + 2 - outer + 4).toFixed(0)} cm`);
    } else {
      d.rect(0, 0, t, 22, "url(#dt-beton)");
      d.rect(0, 22, t, 20, wallFill(c));
      d.rect(-ins, -8, ins, 50, "url(#dt-yalitim)");
      d.rect(outer, -8, 1.5, 50, "#e9e4da");
      d.rect(t, 0, 2, 42, "#f3f1ec");
      // pencere üst kasası (lentonun altında)
      d.rect(5, -7, 7, 6, "#ffffff", "#2b2b2e", 1.2);
      d.line(7.8, -7, 7.8, -30, "#2f6fb0", 1.2); d.line(9.4, -7, 9.4, -30, "#2f6fb0", 1.2);
      // dış yalıtım doğrama kasasına döner (ısı köprüsü yok)
      d.rect(-ins, -1, ins + 5, 1, "url(#dt-yalitim)", "#2b2b2e", 0.6);
      d.line(outer, -8, outer - 1.2, -8, "#2b2b2e", 1.4);
      d.label(t / 2, 11, "Betonarme lento 22 cm", "r");
      d.label(t / 2, 32, c.wallName, "r");
      d.label(-ins / 2, 25, "Taş yünü 5 cm, lento önünde kesintisiz", "l");
      d.label(-ins / 2, -0.5, "Yalıtım dönüşü 3 cm (pencere sövesi)", "l");
      d.label(outer - 0.6, -8, "Damlalıklı köşe profili", "l");
      d.label(8.5, -4, "Doğrama üst kasası + köpük", "r");
      d.label(8.6, -22, "Low-E çift cam", "r");
      d.dim(-12, 0, -12, 22, "22");
    }
  } else if (id === "subasman") {
    // ±0.00 bahçe zemini y = 0; temel perdesi x 0..30, döşeme perdenin üstüne oturur
    d.rect(-40, -150, 150, 30, "url(#dt-beton)");
    d.rect(-40, -158, 150, 8, "#d9d6cf");
    d.rect(0, -120, 30, 155, "url(#dt-beton)");
    d.rect(0, 35, 110, 15, "url(#dt-beton)");
    d.rect(30, 50, 80, 5, "url(#dt-xps)");
    d.rect(30, 55, 80, 5, "url(#dt-sap)");
    d.rect(30, 60, 80, 2, "#c9b28d");
    d.rect(5, 50, t, 50, wallFill(c));
    d.rect(5 - ins, 45, ins, 55, "url(#dt-yalitim)");
    d.rect(5 - ins - 1.5, 45, 1.5, 55, "#e9e4da");
    d.line(5 - ins - 2, 45, 5, 45, "#2b2b2e", 1.6);
    // perde dışı: su yalıtımı, XPS, drenaj levhası, toprak, subasman taşı
    d.membrane([[-0.6, -120], [-0.6, 44]]);
    d.membrane([[-40, -120.6], [110, -120.6]]);
    d.rect(-5.5, -120, 4.5, 164, "url(#dt-xps)");
    d.rect(-7, -120, 1.5, 120, "#3a3a3a", "#2b2b2e", 0.4);
    d.poly([[-7, -120], [-60, -120], [-60, 0], [-7, 0]], "url(#dt-toprak)", "#a88a62", 0.6);
    d.rect(-9, 0, 3.5, 45, "url(#dt-mermer)");
    d.poly([[-60, -120], [-25, -120], [-25, -85], [-60, -85]], "#e7e2d6", "#8a8a8a", 0.6);
    d.out.push(`<circle cx="${d.X(-42).toFixed(1)}" cy="${d.Y(-110).toFixed(1)}" r="${(5 * d.k).toFixed(1)}" fill="#fff" stroke="#2b2b2e"/>`);
    d.line(-60, 0, 0, 0, "#3a7d2c", 1.4, "10 4");
    d.out.push(text(d.X(-58), d.Y(0) - 4, "± 0.00 bahçe zemini", 9.5, { anchor: "start", fill: "#3a7d2c" }));
    d.label(-42, -110, "Drenaj borusu Ø10 + filtre keçesi + çakıl", "l");
    d.label(-0.6, -60, "Bitümlü membran su yalıtımı (2 kat)", "l");
    d.label(-3.3, -95, "XPS ısı yalıtımı 5 cm", "l");
    d.label(-6.3, -30, "Kabarcıklı drenaj levhası", "l");
    d.label(-7.3, 25, "Subasman taş kaplaması (+45 cm)", "l");
    d.label(5 - ins / 2, 80, "Mantolama, başlangıç profiliyle", "l");
    d.label(15, -50, "Betonarme temel perdesi 30 cm", "r");
    d.label(60, -135, "Radye temel", "r");
    d.label(70, 42, "Betonarme döşeme 15 cm", "r");
    d.label(70, 52.5, "XPS 5 cm", "r");
    d.label(80, 57.5, "Şap 5 cm", "r");
    d.label(90, 61, "Zemin kaplaması", "r");
    d.label(15, 90, c.wallName, "r");
    d.dim(118, 0, 118, 62, "+62");
  } else if (id === "parapet") {
    // son kat döşemesi ve parapet
    d.rect(0, 0, 120, 15, "url(#dt-beton)");
    d.rect(0, 15, t, 70, wallFill(c));
    d.rect(-ins, -10, ins, 98, "url(#dt-yalitim)");
    d.rect(-ins - 1.5, -10, 1.5, 98, "#e9e4da");
    d.poly([[t, 15], [120, 15], [120, 20], [t, 23]], "url(#dt-sap)");
    d.membrane([[t + 0.5, 50], [t + 0.5, 23.5], [120, 20.5]]);
    d.rect(t, 24, 100 - t + 20, 8, "url(#dt-xps)");
    d.poly([[t, 32], [120, 32], [120, 36], [t, 36]], "url(#dt-sap)");
    d.rect(t + 2, 36, 120 - t - 2, 2, "#c9b28d");
    // harpuşta
    d.poly([[-ins - 4, 85], [t + 4, 88], [t + 4, 90], [-ins - 4, 90]], "#b8c3cc", "#2b2b2e", 1);
    d.line(-ins - 4, 85, -ins - 4, 82, "#2b2b2e", 1.2); d.line(t + 4, 88, t + 4, 85, "#2b2b2e", 1.2);
    d.rect(t, 48, 1.5, 4, "#9aa6b0", "#2b2b2e", 0.5);
    d.label(t / 2, 60, c.wallName + " parapet", "l");
    d.label(-ins / 2, 30, c.insName, "l");
    d.label(10, 89, "Alüminyum / galvaniz harpuşta, iki yana damlalıklı", "l");
    d.label(t + 0.7, 49, "Membran dönüşü ≥ 30 cm + baskı profili", "r");
    d.label(70, 17.5, "Eğim betonu %2", "r");
    d.label(80, 21, "Bitümlü membran (2 kat, çapraz)", "r");
    d.label(90, 28, "XPS 8 cm (ters teras)", "r");
    d.label(100, 34, "Koruma şapı / çakıl", "r");
    d.label(110, 37, "Dış mekân kaplaması (seramik / deck)", "r");
    d.label(60, 7, "Betonarme döşeme 15 cm", "r");
    d.dim(-ins - 12, 38, -ins - 12, 90, "52");
  } else if (id === "esik") {
    // iç döşeme (solda iç, sağda balkon)
    d.rect(-80, -15, 80, 15, "url(#dt-beton)");
    d.rect(0, -17, 70, 15, "url(#dt-beton)");
    d.rect(-80, 0, 80, 5, "url(#dt-sap)");
    d.rect(-80, 5, 80, 1.2, "#c9b28d");
    d.poly([[6, -2], [70, -2], [70, 1], [6, 2]], "url(#dt-sap)");
    d.membrane([[8, 2.4], [70, 1.4]]);
    d.membrane([[6.5, 2.2], [6.5, 4.6]]);
    d.rect(7, 2.6, 63, 1.4, "#e2ded4");
    // eşik ve doğrama
    d.rect(-6, 4, 14, 2.4, "url(#dt-mermer)");
    d.rect(-4, 6.4, 7, 8, "#ffffff", "#2b2b2e", 1.2);
    d.line(-1.2, 14.4, -1.2, 40, "#2f6fb0", 1.2); d.line(0.4, 14.4, 0.4, 40, "#2f6fb0", 1.2);
    d.label(-1, 30, "Balkon kapısı (ısı yalıtımlı, alt kasa eşikli)", "l");
    d.label(1, 5, "Mermer eşik 2 cm, dışa %2 eğim", "l");
    d.label(-40, 5.6, "İç kaplama (parke / seramik)", "l");
    d.label(-40, 2.5, "Şap", "l");
    d.label(-40, -8, "Betonarme döşeme", "l");
    d.label(6.5, 4, "Yalıtım eşik altına 5 cm döner", "r");
    d.label(40, 2, "Sürme su yalıtımı + file", "r");
    d.label(55, 3.3, "Dış mekân seramiği (don dayanımlı)", "r");
    d.label(50, 0, "Eğimli şap %1,5 (dışa)", "r");
    d.label(40, -10, "Balkon döşemesi (2 cm düşük)", "r");
    
  } else if (id === "islak") {
    d.rect(-10, -15, 110, 15, "url(#dt-beton)");
    d.rect(-10, 0, 6, 70, wallFill(c));
    d.poly([[-4, 0], [100, 0], [100, 3], [-4, 6]], "url(#dt-sap)");
    d.membrane([[-3.6, 25], [-3.6, 6.4], [100, 3.4]]);
    d.rect(-4, 7, 104, 0.8, "#cfcac0", "#2b2b2e", 0.4);
    d.rect(-4, 7.8, 104, 1, "#ffffff", "#2b2b2e", 0.8);
    d.rect(-3.2, 9, 0.8, 60, "#ffffff", "#2b2b2e", 0.8);
    // süzgeç
    d.rect(70, -15, 10, 22, "#ffffff", "#2b2b2e", 1);
    d.rect(68, 7.6, 14, 1.4, "#9aa6b0", "#2b2b2e", 0.8);
    d.line(75, -15, 75, -30, "#2b2b2e", 6);
    d.label(-3.6, 18, "Köşe bandı + yalıtım duvara 15 cm (duşta 200 cm)", "l");
    d.label(-3, 40, "Duvar seramiği", "l");
    d.label(-7, 55, c.wallName.split(" ")[0] + " bölme duvar", "l");
    d.label(40, 3.6, "Sürme su yalıtımı (2 kat, çimento esaslı)", "r");
    d.label(30, 1.5, "Eğimli şap %1,5 süzgece", "r");
    d.label(50, 7.4, "Seramik yapıştırıcı (C2TE)", "r");
    d.label(60, 8.4, "Kaymaz seramik (R10)", "r");
    d.label(75, 8.3, "Yalıtım flanşlı yer süzgeci", "r");
    d.label(30, -8, "Betonarme döşeme", "r");
  }
}

export function detailSVG(id: DetailId, program: Program, L?: BuildingLayout): string {
  const meta = DETAILS.find((x) => x.id === id)!;
  const c = ctxOf(program, L);
  const W = 1000, H = 700;
  // önce ölçek 1 ile sınırları bul, sonra istenen ölçeği alana sığdırıp ortala
  const probe = new Draw(1, 0, 0);
  drawDetail(id, c, probe);
  const b = probe.bb, bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  const area = { x0: 300, x1: W - 300, y0: 80, y1: H - 50 };
  const k = Math.min(meta.scale === "1/5" ? 7 : 3.2, (area.x1 - area.x0) / bw, (area.y1 - area.y0) / bh);
  const ox = (area.x0 + area.x1) / 2 - ((b.x0 + b.x1) / 2) * k, oy = (area.y0 + area.y1) / 2 + ((b.y0 + b.y1) / 2) * k;
  const d = new Draw(k, ox, oy);
  drawDetail(id, c, d);
  d.flush(area.x0 - 30, area.x1 + 30, area.y0, area.y1);
  const head = text(20, 30, `${program.projectName} — ${meta.name}`, 18, { anchor: "start", weight: 700 }) +
    text(20, 48, `Ölçek ${meta.scale} · ${meta.hint} · Tip detaydır; uygulamada üretici ve zemin etüdüne göre doğrulanmalıdır`, 11, { anchor: "start", fill: "#6b6b70" });
  const legend = [["url(#dt-beton)", "Betonarme"], [wallFill(c), c.wall === 19 ? "Tuğla" : "Gazbeton"], ["url(#dt-yalitim)", "Taş yünü"], ["url(#dt-xps)", "XPS"], ["url(#dt-sap)", "Şap / harç"], ["url(#dt-mermer)", "Mermer"]]
    .map(([f, l], i) => `<rect x="${20 + i * 110}" y="${H - 22}" width="16" height="12" fill="${f}" stroke="#555"/>` + text(42 + i * 110, H - 12, l, 10, { anchor: "start" })).join("") +
    `<line x1="${20 + 6 * 110}" y1="${H - 16}" x2="${20 + 6 * 110 + 18}" y2="${H - 16}" stroke="#1f3b8a" stroke-width="2.6" stroke-dasharray="7 3"/>` + text(42 + 6 * 110 + 2, H - 12, "Su yalıtımı", 10, { anchor: "start" });
  return svgDoc(W, H, PATTERNS + head + d.out.join("") + legend, { title: meta.name, no: `D-0${DETAILS.indexOf(meta) + 1}`, scale: meta.scale });
}
