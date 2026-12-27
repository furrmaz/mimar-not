// TS 825:2024 ısı yalıtımı ön hesabı: iklim bölgesi (ilden), tavsiye edilen U değerleri ve bunu sağlayan
// asgari yalıtım kalınlıkları. Zorunlu sürüm TS 825 (Ekim 2024), MHGM-2025/1 Tebliği (RG 20.02.2025, 32819), 1 Nisan 2025.
// Avan proje kontrolüdür: kesin hesap (yoğuşma, ısı köprüleri, net enerji ihtiyacı) ısı yalıtım projesinde yapılır.
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "./layout";
import { floorFootprintArea } from "./massing";

/** TS 825:2024 tavsiye edilen U değerleri (W/m²K): dış duvar, tavan / çatı, taban, pencere */
export const U_TARGET: Record<number, { wall: number; roof: number; floor: number; window: number }> = {
  1: { wall: 0.45, roof: 0.35, floor: 0.4, window: 1.8 },
  2: { wall: 0.4, roof: 0.3, floor: 0.35, window: 1.8 },
  3: { wall: 0.4, roof: 0.3, floor: 0.35, window: 1.8 },
  4: { wall: 0.35, roof: 0.25, floor: 0.3, window: 1.8 },
  5: { wall: 0.25, roof: 0.2, floor: 0.25, window: 1.8 },
  6: { wall: 0.25, roof: 0.2, floor: 0.25, window: 1.8 },
};

/** İl merkezinin TS 825:2024 iklim bölgesi; ilçe istisnaları ayrıca (kaynak: üretici / İZODER il özetleri, doğrulayın) */
const IL: Record<string, number> = {
  adana: 1, adiyaman: 2, afyonkarahisar: 4, agri: 6, aksaray: 4, amasya: 4, ankara: 4, antalya: 1, ardahan: 6, artvin: 4, aydin: 2,
  balikesir: 3, bartin: 4, batman: 2, bayburt: 5, bilecik: 4, bingol: 4, bitlis: 5, bolu: 4, burdur: 4, bursa: 3, canakkale: 3,
  cankiri: 4, corum: 4, denizli: 2, diyarbakir: 4, duzce: 4, edirne: 4, elazig: 4, erzincan: 4, erzurum: 6, eskisehir: 4,
  gaziantep: 2, giresun: 3, gumushane: 5, hakkari: 5, hatay: 2, igdir: 4, isparta: 4, istanbul: 3, izmir: 2, kahramanmaras: 2,
  karabuk: 4, karaman: 4, kars: 6, kastamonu: 5, kayseri: 4, kilis: 2, kirikkale: 4, kirklareli: 4, kirsehir: 4, kocaeli: 3,
  konya: 4, kutahya: 4, malatya: 4, manisa: 2, mardin: 2, mersin: 1, mugla: 3, mus: 5, nevsehir: 4, nigde: 4, ordu: 3,
  osmaniye: 2, rize: 3, sakarya: 3, samsun: 3, siirt: 2, sinop: 3, sivas: 5, sanliurfa: 2, sirnak: 4, tekirdag: 3, tokat: 4,
  trabzon: 3, tunceli: 4, usak: 4, van: 6, yalova: 3, yozgat: 5, zonguldak: 3,
};
const ILCE: Record<string, number> = {
  ceyhan: 2, dogubayazit: 5, kizilcahamam: 5, elmali: 4, korkuteli: 4, hopa: 3, kusadasi: 3, edremit: 2, dursunbey: 4, amasra: 3,
  solhan: 5, keles: 5, uludag: 6, cerkes: 5, acipayam: 4, guney: 4, ergani: 2, cermik: 2, ipsala: 3, karakocan: 5, tercan: 5,
  oltu: 5, tortum: 5, ispir: 5, sebinkarahisar: 5, samandag: 1, iskenderun: 1, dortyol: 1, cesme: 3, bergama: 3, dikili: 3,
  selcuk: 3, seferihisar: 3, afsin: 4, elbistan: 4, goksun: 5, inebolu: 3, cide: 3, bozkurt: 3, tosya: 4, pinarbasi: 5,
  sariz: 5, tomarza: 5, mut: 2, datca: 1, marmaris: 1, bodrum: 1, milas: 1, dalaman: 1, koycegiz: 2, yatagan: 2, fethiye: 2,
  ulukisla: 5, boyabat: 4, divrigi: 4, susehri: 4, cizre: 2, malkara: 4, corlu: 4,
};
const key = (s: string) => s.toLocaleLowerCase("tr").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ş/g, "s").replace(/ü/g, "u").replace(/[^a-z]/g, "");

export function climateZone(p: Program): { zone: number | null; source: "elle" | "ilce" | "il" | null } {
  const z = p.site.climateZone;
  if (z != null && z >= 1 && z <= 6) return { zone: Math.round(z), source: "elle" };
  const ic = p.site.ilce ? ILCE[key(p.site.ilce)] : undefined;
  if (ic && p.site.il) return { zone: ic, source: "ilce" };
  const il = p.site.il ? IL[key(p.site.il)] : undefined;
  return il ? { zone: il, source: "il" } : { zone: null, source: null };
}

interface Layer { name: string; d: number; lambda: number }
export interface EnvelopeElement {
  id: "wall" | "roof" | "floor" | "window";
  name: string;
  target: number;
  /** yalıtım malzemesi ve gereken kalınlık (cm, yukarı yuvarlanmış) */
  insulation?: { name: string; lambda: number; cm: number };
  /** önerilen kesitle hesaplanan U */
  u: number;
  layers: string;
  area: number;
}

const R = (ls: Layer[]) => ls.reduce((s, l) => s + l.d / l.lambda, 0);
/** Hedef U'yu sağlayan yalıtım kalınlığı (cm, 1 cm'e yuvarlanmış, en az 3 cm) */
function needCm(target: number, rOther: number, lambda: number) {
  const d = lambda * (1 / target - rOther);
  return Math.max(3, Math.ceil(d * 100 - 1e-6));
}

export interface EnergyResult {
  zone: number | null;
  source: string | null;
  elements: EnvelopeElement[];
  /** ısı kaybeden toplam yüzey (m²) ve ortalama U */
  totalArea: number; meanU: number;
  /** pencere / dış duvar (brüt) oranı */
  glazingRatio: number;
  notes: string[];
}

export function energyCheck(p: Program, L: BuildingLayout): EnergyResult {
  const cz = climateZone(p);
  const zone = cz.zone;
  const T = U_TARGET[zone ?? 3];
  let extWall = 0, glazing = 0;
  for (const f of L.floors) {
    if (f.z < -0.01) continue;
    for (const w of f.wallLines) if (w.exterior) extWall += Math.max(0, w.b - w.a) * L.H;
    for (const o of f.openings) if (o.kind === "window" || o.kind === "balconyDoor" || o.kind === "entrance") glazing += o.width * Math.max(0, o.head - o.sill);
  }
  const above = L.floors.filter((f) => f.z >= -0.01);
  const roofA = above.length ? floorFootprintArea(L, above[above.length - 1]) : L.W * L.D;
  const lowest = L.floors[0];
  const floorA = lowest ? floorFootprintArea(L, lowest) : L.W * L.D;
  const wallA = Math.max(0, extWall - glazing);
  // kesitler: dıştan ısı yalıtımı (mantolama), teras / eğik çatıda tavan üstü, zemine oturan döşemede şap altı
  const RSI_W = 0.13, RSE = 0.04, RSI_R = 0.1, RSI_F = 0.17;
  const wallL: Layer[] = [{ name: "iç sıva 2 cm", d: 0.02, lambda: 0.87 }, { name: "yatay delikli tuğla 19 cm", d: 0.19, lambda: 0.45 }, { name: "ince dış sıva 0,8 cm", d: 0.008, lambda: 0.87 }];
  const roofL: Layer[] = L.roof === "duz"
    ? [{ name: "betonarme döşeme 15 cm", d: 0.15, lambda: 2.5 }, { name: "eğim betonu 5 cm", d: 0.05, lambda: 1.4 }, { name: "koruma betonu 5 cm", d: 0.05, lambda: 1.65 }]
    : [{ name: "betonarme tavan 15 cm", d: 0.15, lambda: 2.5 }, { name: "iç sıva 2 cm", d: 0.02, lambda: 0.87 }];
  const floorL: Layer[] = [{ name: "grobeton 10 cm", d: 0.1, lambda: 1.65 }, { name: "betonarme radye / döşeme 15 cm", d: 0.15, lambda: 2.5 }, { name: "şap 5 cm", d: 0.05, lambda: 1.4 }, { name: "döşeme kaplaması", d: 0.01, lambda: 0.2 }];
  const ins = {
    wall: { name: "EPS / taşyünü mantolama", lambda: 0.035 },
    roof: L.roof === "duz" ? { name: "XPS ısı yalıtım levhası", lambda: 0.035 } : { name: "taşyünü şilte (tavan arası)", lambda: 0.04 },
    floor: { name: "XPS ısı yalıtım levhası", lambda: 0.035 },
  };
  const el = (id: "wall" | "roof" | "floor", name: string, target: number, ls: Layer[], rs: number, area: number): EnvelopeElement => {
    const cm = needCm(target, rs + R(ls), ins[id].lambda);
    const u = 1 / (rs + R(ls) + cm / 100 / ins[id].lambda);
    return { id, name, target, insulation: { ...ins[id], cm }, u, layers: [`${ins[id].name} ${cm} cm (λ ${ins[id].lambda.toFixed(3).replace(".", ",")})`, ...ls.map((l) => l.name)].join(" + "), area };
  };
  const elements: EnvelopeElement[] = [
    el("wall", "Dış duvar", T.wall, wallL, RSI_W + RSE, wallA),
    el("roof", L.roof === "duz" ? "Teras çatı" : "Tavan (çatı arası)", T.roof, roofL, RSI_R + RSE, roofA),
    el("floor", lowest && lowest.z < -0.01 ? "Toprağa temas eden döşeme (bodrum)" : "Zemine oturan döşeme", T.floor, floorL, RSI_F, floorA),
    { id: "window", name: "Pencere ve kapı (PVC / alüminyum ısı yalıtımlı, 4+16+4 low-e, argon)", target: T.window, u: 1.6, layers: "Uw ≤ 1,6 W/m²K doğrama, en az bir kaplamalı cam (TS 825:2024)", area: glazing },
  ];
  const totalArea = elements.reduce((s, e) => s + e.area, 0);
  const meanU = totalArea ? elements.reduce((s, e) => s + e.u * e.area, 0) / totalArea : 0;
  const glazingRatio = extWall ? glazing / extWall : 0;
  const notes: string[] = [];
  if (glazingRatio >= 0.6) notes.push("Isı kaybeden düşey yüzeylerin %60'ı ya da fazlası cam: pencere U ≤ 1,6 ve diğer U değerleri %25 daha küçük olmalı.");
  const gross = L.floors.reduce((s, f) => s + floorFootprintArea(L, f), 0);
  if (gross > 2000) notes.push(`Toplam inşaat alanı ${gross.toFixed(0)} m² (> 2.000 m²): bina en az B sınıfı olmalı ve enerji ihtiyacının en az %10'u yenilenebilir kaynaktan karşılanmalı (Binalarda Enerji Performansı Yönetmeliği, 2025).`);
  else notes.push("Yeni binalarda yapı kullanma izni için Enerji Kimlik Belgesi en az C sınıfı olmalıdır.");
  notes.push("Yalıtım pencere kenarları dahil kesintisiz uygulanmalı; içten yalıtımda yoğuşma tahkiki yapılmalıdır.");
  return { zone, source: cz.source, elements, totalArea, meanU, glazingRatio, notes };
}
