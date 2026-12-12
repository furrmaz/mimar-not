// Müşteriye gösterilebilir yaklaşık maliyet raporu: metraj (takeoff.ts) × birim fiyat, kalite düzeyi,
// öngörülmeyen giderler payı ve Çevre, Şehircilik ve İklim Değişikliği Bakanlığı'nın 2026 yapı yaklaşık birim
// maliyetleriyle karşılaştırma. Çok bloklu sitede bütün bloklar toplanır.
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "./layout";
import { areaTable } from "./roomcheck";
import { DEFAULT_PRICES, PRICE_DATE, takeoff, upgradePrices, type TakeoffItem } from "./takeoff";

export type Quality = "ekonomik" | "standart" | "luks";
export const QUALITY: Record<Quality, { label: string; fine: number; note: string }> = {
  ekonomik: { label: "Ekonomik", fine: 0.8, note: "Yerli seri malzeme, PVC doğrama, laminat zemin" },
  standart: { label: "Standart", fine: 1, note: "Isıcam PVC / alüminyum doğrama, seramik ve parke, orta segment vitrifiye" },
  luks: { label: "Lüks", fine: 1.55, note: "Alüminyum ısı yalıtımlı doğrama, doğal taş ve masif parke, gömme armatür, akıllı ev" },
};
/** Kaliteden etkilenen gruplar (kaba yapı kaliteden bağımsızdır) */
const FINE_GROUPS = new Set(["İnce yapı", "Tesisat"]);

/** Bakanlık 2026 yapı yaklaşık birim maliyetleri (₺/m², KDV hariç; RG 03.02.2026 / 33157, 01.01.2026'dan geçerli) */
export const MINISTRY_2026: Record<string, { unit: number; label: string }> = {
  "II-C": { unit: 15100, label: "Bağ, dağ, köy evleri (200 m² altı), bungalov" },
  "III-A": { unit: 19800, label: "Üç kata kadar (3. kat dahil) apartman tipi konut" },
  "III-B": { unit: 21050, label: "21,50 m altı konut, 200 m² altı müstakil / ikiz konut" },
  "III-C": { unit: 23400, label: "21,50–30,50 m konut, 200–500 m² müstakil / ikiz konut" },
  "IV-A": { unit: 26450, label: "30,50–51,50 m yüksekliğinde konut" },
  "IV-B": { unit: 33900, label: "51,50 m üzeri konut, 500 m² ve üzeri müstakil / ikiz konut" },
  "IV-C": { unit: 40500, label: "Lüks konut ve resmî konutlar" },
};
export const MINISTRY_SOURCE = "Mimarlık ve Mühendislik Hizmet Bedellerinin Hesabında Kullanılacak 2026 Yılı Yapı Yaklaşık Birim Maliyetleri Hakkında Tebliğ (RG 03.02.2026, sayı 33157)";

export interface CostSettings {
  prices: Record<string, number>;
  quality: Quality;
  /** Öngörülmeyen ve şantiye genel giderleri payı (0.10 = %10) */
  contingency: number;
  /** Elle seçilen Bakanlık sınıfı; boşsa yapıdan tahmin edilir */
  ministryClass?: string;
}

export const DEFAULT_COST: CostSettings = { prices: { ...DEFAULT_PRICES }, quality: "standart", contingency: 0.1 };
const PRICES_KEY = "mimar-not.prices";
const OPTS_KEY = "planhane.costopts";

export function loadCostSettings(): CostSettings {
  let prices = { ...DEFAULT_PRICES };
  let o: Partial<CostSettings> = {};
  try { const raw = localStorage.getItem(PRICES_KEY); if (raw) prices = upgradePrices(JSON.parse(raw) as Record<string, number>); } catch { /* yok say */ }
  try { o = JSON.parse(localStorage.getItem(OPTS_KEY) ?? "{}") as Partial<CostSettings>; } catch { /* yok say */ }
  return {
    prices,
    quality: o.quality && o.quality in QUALITY ? o.quality : "standart",
    contingency: typeof o.contingency === "number" && o.contingency >= 0 && o.contingency <= 0.5 ? o.contingency : 0.1,
    ministryClass: o.ministryClass && o.ministryClass in MINISTRY_2026 ? o.ministryClass : undefined,
  };
}
export function saveCostSettings(s: CostSettings) {
  try {
    localStorage.setItem(PRICES_KEY, JSON.stringify(s.prices));
    localStorage.setItem(OPTS_KEY, JSON.stringify({ quality: s.quality, contingency: s.contingency, ministryClass: s.ministryClass }));
  } catch { /* yok say */ }
}

/** Yapı yüksekliği ve konut büyüklüğünden Bakanlık sınıfını tahmin eder (konut). */
export function ministryClassFor(L: BuildingLayout, gross: number): { cls: string; why: string } {
  const above = L.floors.filter((f) => f.z >= 0);
  const height = above.length * L.H;
  const apartment = L.floors.some((f) => (f.units?.length ?? 0) > 0);
  if (!apartment) {
    if (gross >= 500) return { cls: "IV-B", why: `müstakil konut, ${Math.round(gross)} m² (500 m² ve üzeri)` };
    if (gross >= 200) return { cls: "III-C", why: `müstakil konut, ${Math.round(gross)} m² (200–500 m²)` };
    return { cls: "III-B", why: `müstakil konut, ${Math.round(gross)} m² (200 m² altı)` };
  }
  if (above.length <= 3) return { cls: "III-A", why: `${above.length} katlı apartman` };
  if (height <= 21.5) return { cls: "III-B", why: `apartman, yapı yüksekliği ≈ ${height.toFixed(1)} m` };
  if (height <= 30.5) return { cls: "III-C", why: `apartman, yapı yüksekliği ≈ ${height.toFixed(1)} m` };
  if (height <= 51.5) return { cls: "IV-A", why: `apartman, yapı yüksekliği ≈ ${height.toFixed(1)} m` };
  return { cls: "IV-B", why: `apartman, yapı yüksekliği ≈ ${height.toFixed(1)} m` };
}

export interface CostBlock { name: string; L: BuildingLayout }
export interface CostReport {
  quality: Quality;
  items: (TakeoffItem & { amount: number })[];
  groups: { group: string; total: number }[];
  subtotal: number;
  contingency: number;
  contingencyRate: number;
  total: number;
  /** Önerilen aralık (avan proje: -%10 / +%15) */
  low: number;
  high: number;
  gross: number;
  net: number;
  outdoor: number;
  /** Maliyete esas alan: brüt + balkon/teras yarısı */
  costArea: number;
  perM2: number;
  ministry: { cls: string; why: string; unit: number; label: string; total: number; auto: boolean };
  blocks: { name: string; gross: number; total: number }[];
  priceDate: string;
}

/** Bir ya da birden çok blok için maliyet raporu */
export function costReport(blocks: CostBlock[], s: CostSettings = DEFAULT_COST): CostReport {
  const q = QUALITY[s.quality] ?? QUALITY.standart;
  const merged = new Map<string, TakeoffItem & { amount: number }>();
  const perBlock: CostReport["blocks"] = [];
  let gross = 0, net = 0, outdoor = 0;
  for (const b of blocks) {
    const tk = takeoff(b.L, s.prices);
    const a = areaTable(b.L).total;
    gross += a.gross; net += a.net; outdoor += a.outdoor;
    let bt = 0;
    for (const i of tk.items) {
      const price = Math.round(i.price * (FINE_GROUPS.has(i.group) ? q.fine : 1));
      const amount = i.qty * price;
      bt += amount;
      const m = merged.get(i.id);
      if (m) { m.qty = Math.round((m.qty + i.qty) * 10) / 10; m.amount += amount; }
      else merged.set(i.id, { ...i, price, amount });
    }
    perBlock.push({ name: b.name, gross: a.gross, total: bt });
  }
  const items = [...merged.values()];
  const groups = [...new Set(items.map((i) => i.group))].map((g) => ({ group: g, total: items.filter((i) => i.group === g).reduce((t, i) => t + i.amount, 0) }));
  const subtotal = groups.reduce((t, g) => t + g.total, 0);
  const contingency = subtotal * s.contingency;
  const total = subtotal + contingency;
  const costArea = gross + outdoor * 0.5;
  // Bakanlık sınıfı: en yüksek bloğa göre (site projelerinde bloklar genelde aynı sınıftadır)
  const tallest = blocks.reduce((a, b) => (b.L.floors.length > a.L.floors.length ? b : a), blocks[0]);
  const guess = ministryClassFor(tallest.L, blocks.length > 1 ? gross / blocks.length : gross);
  const cls = s.ministryClass && MINISTRY_2026[s.ministryClass] ? s.ministryClass : guess.cls;
  const mc = MINISTRY_2026[cls];
  return {
    quality: s.quality, items, groups, subtotal, contingency, contingencyRate: s.contingency, total,
    low: total * 0.9, high: total * 1.15, gross, net, outdoor, costArea, perM2: costArea > 0 ? total / costArea : 0,
    ministry: { cls, why: cls === guess.cls ? guess.why : "elle seçildi", unit: mc.unit, label: mc.label, total: mc.unit * gross, auto: cls === guess.cls && !s.ministryClass },
    blocks: perBlock, priceDate: PRICE_DATE,
  };
}

/** ₺ biçimi; round: en yakın 10.000'e yuvarla (müşteri raporu) */
export const tlFmt = (v: number, round = false) => (round ? Math.round(v / 10000) * 10000 : Math.round(v)).toLocaleString("tr-TR") + " ₺";

const GROUP_COLORS: Record<string, string> = { "Kaba yapı": "#8f6f4f", "İnce yapı": "#c0843d", Tesisat: "#2f7fd8", "Genel giderler": "#8a8f98" };

/** Gruplara göre yatay çubuk grafik (SVG): rapor ve paylaşım bağlantısında kullanılır */
export function costBarsSVG(r: CostReport, width = 640): string {
  const rows = [...r.groups.map((g) => ({ label: g.group, v: g.total })), ...(r.contingency > 0 ? [{ label: "Genel giderler", v: r.contingency }] : [])];
  const max = Math.max(1, ...rows.map((x) => x.v));
  const rowH = 34, lw = 130, rw = 150, bw = width - lw - rw;
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const body = rows.map((x, i) => {
    const y = i * rowH + 6, w = Math.max(2, (x.v / max) * bw);
    const pct = r.total > 0 ? Math.round((x.v / r.total) * 100) : 0;
    return `<text x="0" y="${y + 17}" font-size="13" fill="#333">${esc(x.label)}</text>`
      + `<rect x="${lw}" y="${y + 4}" width="${w.toFixed(1)}" height="18" rx="4" fill="${GROUP_COLORS[x.label] ?? "#888"}"/>`
      + `<text x="${width}" y="${y + 17}" font-size="13" text-anchor="end" fill="#222" font-weight="600">${tlFmt(x.v, true)} · %${pct}</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${rows.length * rowH + 8}" width="100%" font-family="Inter, Segoe UI, Arial, sans-serif">${body}</svg>`;
}

/** Müşteri raporunda yazılan varsayımlar ve hariç tutulanlar */
export function costNotes(r: CostReport): { included: string[]; excluded: string[] } {
  return {
    included: [
      "Kazı, temel, betonarme karkas, duvarlar ve çatı (kaba yapı)",
      `İnce işler ve tesisat: ${QUALITY[r.quality].label.toLocaleLowerCase("tr")} kalite (${QUALITY[r.quality].note})`,
      `Öngörülmeyen ve şantiye genel giderleri: %${Math.round(r.contingencyRate * 100)}`,
      `Birim fiyatlar ${r.priceDate} piyasa değerleridir (malzeme + işçilik)`,
    ],
    excluded: ["KDV", "Arsa bedeli", "Proje, ruhsat, harç ve yapı denetim bedelleri", "Peyzaj, havuz, çevre düzenlemesi ve altyapı bağlantıları", "Mobilya, beyaz eşya ve dekorasyon"],
  };
}
