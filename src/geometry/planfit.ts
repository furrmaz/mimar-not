// Kat planı uygunluk cezası: şerit oda, dar yatak odası, istenen alandan büyük sapma, mutfak–yemek kopukluğu.
// Konut yerleşim motoru (houseLayout) birkaç iç ayarı (ön bant derinliği, boydan boya salon, oda bandı) dener
// ve cezası en düşük olanı seçer. Ölçüler: Neufert oda oranları (≈ 1:1 – 1:1.6), NSW ADG 4D/4F
// (yatak odası ≥ 3 m, salon ≥ 3.6 m), PAİY md. 29 asgari ölçüleri.
import type { BuildingLayout, FloorLayout, PlacedRoom } from "./layout";

/** Yaşama mahallerinde uzun / kısa kenar üst sınırı */
export const MAX_RATIO: Partial<Record<string, number>> = {
  ebeveyn: 2.0, yatak: 2.0, cocuk: 2.0, misafir: 2.0, calisma: 2.2, ofis: 2.4, salon: 2.6, yemek: 2.4, mutfak: 2.9, antre: 2.6,
};
/** Dar kenar alt sınırı (yönetmelik asgarisinin üstünde, rahat kullanım) */
export const MIN_SIDE: Partial<Record<string, number>> = {
  ebeveyn: 3.0, yatak: 2.7, cocuk: 2.7, misafir: 2.7, salon: 3.4, yemek: 2.6, calisma: 2.3, mutfak: 2.1, antre: 1.5, banyo: 1.6, wc: 1.0,
};
const SMALL = new Set(["wc", "banyo", "kiler", "depo", "camasir", "teknik", "giyinme"]);
const skip = (r: PlacedRoom) => r.band === "hall" || r.type === "merdiven" || r.type === "koridor" || r.type === "hol" || r.name.startsWith("__") || r.void;

export interface FitIssue { room: string; kind: "serit" | "dar" | "alan" | "kopuk"; cost: number }

/** Büyük "diğer" mekânlar (sinema, oyun, spor, hobi) de yaşama mahali gibi ölçülür. */
function limits(r: PlacedRoom) {
  const area = r.rect.w * r.rect.h;
  if ((r.type === "diger" || r.type === "magaza") && area >= 12) return { ratio: 2.3, side: 2.8 };
  return { ratio: MAX_RATIO[r.type], side: MIN_SIDE[r.type] };
}

const touch = (a: PlacedRoom["rect"], b: PlacedRoom["rect"]) => {
  const vx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const vy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return (vx > 0.9 && Math.abs(vy) < 0.02) || (vy > 0.9 && Math.abs(vx) < 0.02);
};

export function floorFit(fl: FloorLayout): FitIssue[] {
  const out: FitIssue[] = [];
  for (const r of fl.rooms) {
    if (skip(r)) continue;
    const a = Math.max(r.rect.w, r.rect.h), b = Math.min(r.rect.w, r.rect.h);
    const { ratio, side } = limits(r);
    if (ratio && a / b > ratio) out.push({ room: r.name, kind: "serit", cost: 4 + 8 * (a / b - ratio) });
    // sınırın altında da uzun oda (1:1.6'dan uzun) hafif ceza: 3,3 × 6,5 m'lik yatak odası "geçer" sayılmasın
    else if (ratio && a / b > 1.6 && !SMALL.has(r.type)) out.push({ room: r.name, kind: "serit", cost: 3 * (a / b - 1.6) / (ratio - 1.6 || 1) });
    if (SMALL.has(r.type) && a / b > 3.2) out.push({ room: r.name, kind: "serit", cost: 1 + (a / b - 3.2) });
    if (side && b < side - 0.01) out.push({ room: r.name, kind: "dar", cost: 6 + 20 * (side - b) });
    if (r.requestedArea > 0) {
      const dev = (r.rect.w * r.rect.h) / r.requestedArea - 1;
      // küçük hacimlerde (kiler, depo) fazla alan boşa gider; yaşama mahallerinde biraz büyük olması sorun değil
      const over = SMALL.has(r.type) ? 0.5 : 0.35;
      if (dev > over) out.push({ room: r.name, kind: "alan", cost: Math.min(8, (dev - over) * (SMALL.has(r.type) ? 4 : 6)) });
      if (dev < -0.2) out.push({ room: r.name, kind: "alan", cost: (-dev - 0.2) * 12 });
    }
  }
  // mutfak ile yemek alanı komşu olsun (servis holden dolaşmasın)
  const k = fl.rooms.find((r) => r.type === "mutfak");
  const y = fl.rooms.find((r) => r.type === "yemek");
  if (k && y && !touch(k.rect, y.rect)) {
    const s = fl.rooms.find((r) => r.type === "salon" && r.band !== "hall");
    const viaSalon = s && touch(k.rect, s.rect) && touch(y.rect, s.rect);
    out.push({ room: `${k.name}–${y.name}`, kind: "kopuk", cost: viaSalon ? 1.5 : 4 });
  }
  return out;
}

/** Islak hacimler (banyo, WC, çamaşır) alt kattaki bir ıslak hacmin üstüne gelmiyorsa tesisat kolonu kırılır */
const WETS = new Set(["banyo", "wc", "camasir"]);
export function unstackedWet(L: BuildingLayout): string[] {
  const out: string[] = [];
  for (let i = 1; i < L.floors.length; i++) {
    const below = L.floors[i - 1].rooms.filter((r) => WETS.has(r.type) || r.type === "mutfak");
    for (const r of L.floors[i].rooms) {
      if (!WETS.has(r.type)) continue;
      const ok = below.some((q) => Math.min(q.rect.x + q.rect.w, r.rect.x + r.rect.w) - Math.max(q.rect.x, r.rect.x) > 0.5 && Math.min(q.rect.y + q.rect.h, r.rect.y + r.rect.h) - Math.max(q.rect.y, r.rect.y) > 0.5);
      if (!ok && below.length) out.push(`${L.floors[i].name}/${r.name}`);
    }
  }
  return out;
}

export function layoutFit(L: BuildingLayout): number {
  return L.floors.reduce((s, f) => s + floorFit(f).reduce((t, i) => t + i.cost, 0), 0) + unstackedWet(L).length * 3;
}
