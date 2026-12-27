// Kotlandırma (PAİY md. 9–12, 18): yol / tretuvar kotu, kot alınan nokta, ±0.00, tabii zemin ve köşe kotları.
// Kotlar ±0.00'a göre (göreli) tutulur; yolun mutlak kotu girilmişse mutlak değerler de verilir.
import type { Program } from "../shared/schema";
import { siteLevels, type BuildingLayout } from "./layout";
import type { Parcel } from "./parcel";

export interface KotCheck { label: string; value: string; limit: string; ok: boolean | null; ref: string; note?: string }
export interface KotInfo {
  /** Kot alınan yolun mutlak kotu (girilmişse) */
  roadAbs: number | null;
  /** Yol, tretuvar ve parsel zemini (±0.00'a göre) */
  road: number; tretuvar: number; lot: number;
  method: "yol" | "tabii";
  methodText: string;
  /** Kot alınan nokta (±0.00'a göre) */
  kotPoint: number;
  /** ±0.00'ın mutlak kotu */
  zeroAbs: number | null;
  /** ±0.00 ile kot alınan nokta arasındaki fark (subasman) */
  subasman: number;
  /** Arsa eğimi (oran, sokaktan arkaya) */
  slope: number;
  /** Tabii zemin (±0.00'a göre) arsa koordinatında */
  ground: (y: number) => number;
  corners: { x: number; y: number; z: number }[];
  buildingCorners: { x: number; y: number; z: number }[];
  checks: KotCheck[];
}

const f2 = (v: number) => (v >= 0 ? "+" : "") + v.toFixed(2).replace(".", ",");
export const kotText = (rel: number, k: Pick<KotInfo, "zeroAbs">) =>
  (Math.abs(rel) < 0.005 ? "±0,00" : f2(rel)) + (k.zeroAbs != null ? ` (${(k.zeroAbs + rel).toFixed(2).replace(".", ",")})` : "");

export function kotInfo(p: Program, L: BuildingLayout, building: { x: number; y: number }, parcel: Parcel, frontSetback: number): KotInfo {
  const lv = siteLevels(L);
  const road = lv.road, tretuvar = road + 0.18; // md. 11/2: tretuvar = yol + 0,18
  const slope = L.siteSlope ?? 0;
  const drop = Math.max(0, L.lotBelowRoad ?? 0);
  const lot = lv.lot;
  const ground = (y: number) => lot + slope * y;
  const corners = parcel.poly.map((q) => ({ x: q.x, y: q.y, z: ground(q.y) }));
  const bc = [[0, 0], [L.W, 0], [L.W, L.D], [0, L.D]].map(([dx, dy]) => ({ x: building.x + dx, y: building.y + dy, z: ground(building.y + dy) }));
  // md. 12/1: tabii zemin yoldan yüksek ve ön bahçe ≥ 10 m, ya da yoldan aşağıda ve ön bahçe ≥ 12 m ise tabii zeminden kot verilir
  const up = slope > 0.005, down = slope < -0.005 || drop > 0.3;
  const tabii = (up && frontSetback >= 10) || (down && frontSetback >= 12);
  const avg = bc.reduce((s, c) => s + c.z, 0) / bc.length;
  const kotPoint = tabii ? avg : tretuvar;
  const roadAbs = p.site.roadLevel ?? null;
  const zeroAbs = roadAbs != null ? roadAbs - road : null;
  const subasman = 0 - kotPoint;
  const checks: KotCheck[] = [];
  checks.push({
    label: "Subasman (±0.00 – kot alınan nokta)",
    value: `${subasman.toFixed(2)} m`, limit: "≤ 1.20 m", ok: subasman <= 1.2 + 1e-6, ref: "PAİY md. 9/1-c",
    note: tabii ? "Tabii zeminden kotlandırma: kot, bina köşe kotlarının aritmetik ortalamasıdır (md. 12/4)." : "Yoldan kotlandırma: kot, tretuvar seviyesinden (yol + 0,18 m) verilir (md. 11).",
  });
  // md. 11/7: yoldan kot alan ve yoldan düşük parselde arka köşelerin yol kotundan farkı > 3,50 m ise derinlik boyunca kademelendirme
  if (!tabii) {
    const backLow = Math.min(...corners.filter((c) => c.y > parcel.bbox.maxY - 0.5).map((c) => c.z));
    const diff = road - backLow;
    if (diff > 0.3) checks.push({
      label: "Arka köşe – yol kot farkı", value: `${diff.toFixed(2)} m`, limit: "≤ 3.50 m", ok: diff <= 3.5 + 1e-6, ref: "PAİY md. 11/7",
      note: diff > 3.5 ? "Bina derinliği boyunca kademelendirme gerekir (her kademe ≥ 4,50 m, kademe yüksekliği ≤ 3,50 m)." : undefined,
    });
  }
  // md. 12/2: köşe kotları ortalaması yoldan 3,00 m'den yüksekse tabii zemin kotunu idare belirler
  if (tabii && avg - road > 3) checks.push({ label: "Köşe kotları ortalaması – yol", value: `${(avg - road).toFixed(2)} m`, limit: "≤ 3.00 m", ok: null, ref: "PAİY md. 12/2", note: "Tabii zemin kotu, yapı adası etüt edilerek idarece belirlenir." });
  // md. 18/1: ±0.00 üstündeki arka bahçe zemini bu kota kadar kazılır
  const rearZ = Math.max(...corners.filter((c) => c.y > parcel.bbox.maxY - 0.5).map((c) => c.z));
  if (rearZ > 0.3) checks.push({ label: "Arka bahçe tesviyesi", value: `tabii zemin ${f2(rearZ)}`, limit: "±0.00'a kazı", ok: null, ref: "PAİY md. 18/1", note: rearZ > 2 ? "Arka sınırda tabii zemin +2,00'nin üstünde: bina arkasında 3,00 m'lik şeridin tesviyesi yeterlidir." : "Arka bahçe ±0.00 kotuna kadar kazılır." });
  if (roadAbs == null) checks.push({ label: "Yol (kot belgesi) kotu", value: "girilmedi", limit: "—", ok: null, ref: "PAİY md. 11/3", note: "Mutlak kotlar için kot belgesindeki yol / tretuvar kotunu İmar sekmesine girin." });
  return {
    roadAbs, road, tretuvar, lot, method: tabii ? "tabii" : "yol",
    methodText: tabii ? "Tabii zeminden kotlandırma (PAİY md. 12)" : "Yoldan kotlandırma (PAİY md. 11)",
    kotPoint, zeroAbs, subasman, slope, ground, corners, buildingCorners: bc, checks,
  };
}
