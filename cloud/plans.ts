// Abonelik planları ve kota hesabı. Fiyat ve haklar PLANS_JSON ortam değişkeniyle değiştirilebilir.
import type { DB, UserRow } from "./db";

export interface Plan {
  id: string;
  label: string;
  /** Aylık fiyat (TL, KDV dahil gösterilir) */
  priceTry: number;
  /** Dönem başına Claude üretimi (yeni proje, notlarla güncelleme, düzeltme) */
  generate: number;
  /** Dönem başına gerçekçi render */
  render: number;
  features: string[];
  highlight?: boolean;
  /** Ekipteki en çok kişi (sahip dahil); yoksa planSeats varsayılanı */
  seats?: number;
  /** Tek seferlik paket (bireysel müşteri): aylık yenilenmez, haklar paket süresince bir kez verilir */
  oneTime?: boolean;
  /** Tek seferlik pakette geçerlilik (gün, varsayılan 90) */
  days?: number;
  /** Tek seferlik pakette en çok kaç yeni proje başlatılabilir (gerisi revize; varsayılan 2: bir kez baştan başlama) */
  newProjects?: number;
  /** Render'lı tanıtım videosu bu planda açık (VIDEO_PLANS'a ek) */
  video?: boolean;
}

export const DEFAULT_PLANS: Plan[] = [
  { id: "baslangic", label: "Başlangıç", priceTry: 3500, generate: 25, render: 10, features: ["Ayda 25 proje üretimi / düzeltme", "Ayda 10 gerçekçi render", "Tüm çizimler, DXF, IFC, PDF", "Windows, Android ve web"] },
  { id: "profesyonel", label: "Profesyonel", priceTry: 7500, generate: 80, render: 40, highlight: true, features: ["Ayda 80 proje üretimi / düzeltme", "Ayda 40 gerçekçi render", "Fotogerçekçi (render'lı) tanıtım videosu", "Çok bloklu site projeleri", "3 kişilik ekip, ortak projeler", "Öncelikli destek"], seats: 3 },
  { id: "ofis", label: "Ofis", priceTry: 12000, generate: 250, render: 120, features: ["Ayda 250 proje üretimi / düzeltme", "Ayda 120 gerçekçi render", "Fotogerçekçi (render'lı) tanıtım videosu", "10 kişilik ofis ekibi, sürüm karşılaştırma", "Aynı hesapla birden çok cihaz", "Telefonla destek"], seats: 10 },
];

/**
 * Bireysel (ev sahibi) müşteriye tek seferlik paketler. Maliyet çalışması (Aralık 2026):
 * en kötü durumda ≈8,4 $ (11 üretim × 0,28 $ + 20 render × 0,06 $ + 1 video × 2,7 $, +%20 hatalı deneme payı).
 * Fiyat ve haklar yönetim panelinden (PACKAGES_JSON) değişir.
 */
export const DEFAULT_PACKAGES: Plan[] = [
  {
    id: "bireysel", label: "Ev Tasarım Paketi", priceTry: 4990, generate: 11, render: 20, oneTime: true, days: 90, newProjects: 2, video: true, seats: 1, highlight: true,
    features: ["Evinizin ilk tasarımı + 10 revize hakkı", "Plan, kesit, cephe ve 3D model", "20 fotogerçekçi render (dış ve iç mekân)", "Render'lı tanıtım videosu", "İç mekân ve mobilya yerleşimi, VR gezinti", "Yaklaşık maliyet raporu (2026 fiyatları)", "Mimarınıza vermek için PDF ve DXF (AutoCAD)", "90 gün geçerli, tek ödeme, abonelik yok"],
  },
];

export const TRIAL = { days: 7, generate: 3, render: 2 };

/** Ekip kişi sınırı: plan alanı, yoksa plan kimliğine göre; denemede 3 kişi denenebilir */
const SEAT_DEFAULTS: Record<string, number> = { baslangic: 1, profesyonel: 3, ofis: 10 };
export function planSeats(status: string, plan: Plan | null): number {
  if (status === "trial") return 3;
  if (status !== "active" || !plan) return 1;
  const v = Number(plan.seats);
  return Number.isFinite(v) && v >= 1 ? Math.floor(v) : SEAT_DEFAULTS[plan.id] ?? 1;
}

// Ayarların okunduğu yer: varsayılan ortam değişkenleri; sunucu yönetim paneli ayarlarına bağlar (settings.ts).
let read: (k: string) => string | undefined = (k) => process.env[k];
export function setConfigSource(f: (k: string) => string | undefined) { read = f; }

export function parsePlans(raw: string): Plan[] | null {
  try {
    const list = JSON.parse(raw) as Plan[];
    if (Array.isArray(list) && list.length && list.every((p) => p && typeof p.id === "string" && p.id && typeof p.label === "string" && p.label && Number.isFinite(p.generate) && Number.isFinite(p.render) && Number.isFinite(p.priceTry))) return list;
  } catch { /* yoksay */ }
  return null;
}

export function loadPlans(): Plan[] {
  const raw = read("PLANS_JSON");
  if (!raw) return DEFAULT_PLANS;
  const list = parsePlans(raw);
  if (list) return list;
  console.warn("PLANS_JSON okunamadı, varsayılan planlar kullanılıyor");
  return DEFAULT_PLANS;
}

export function loadPackages(): Plan[] {
  const raw = read("PACKAGES_JSON");
  // Panelden boş liste ("[]") kaydedilirse paket satışı kapanır
  if (raw?.trim() === "[]") return [];
  const list = raw ? parsePlans(raw) : null;
  if (raw && !list) console.warn("PACKAGES_JSON okunamadı, varsayılan paketler kullanılıyor");
  return (list ?? DEFAULT_PACKAGES).map((p) => ({ ...p, oneTime: true }));
}

/** Abonelik planları ve tek seferlik paketler birlikte (kullanıcının planını bulmak için) */
export const loadAllPlans = (): Plan[] => [...loadPlans(), ...loadPackages()];

/** Tek seferlik paketin süresi (ms) */
export const packageMs = (p: Plan) => (Number.isFinite(Number(p.days)) && Number(p.days) >= 1 ? Number(p.days) : 90) * 86_400_000;

export function loadTrial() {
  const n = (k: string, d: number) => { const v = (read(k) ?? "").trim(); const x = Number(v); return v && Number.isFinite(x) && x >= 0 ? x : d; };
  return { days: n("TRIAL_DAYS", TRIAL.days), generate: n("TRIAL_GENERATE", TRIAL.generate), render: n("TRIAL_RENDER", TRIAL.render) };
}

const DAY = 86_400_000;
const PERIOD = 30 * DAY;

export type Status = "trial" | "active" | "frozen" | "expired" | "disabled";

export interface Entitlement {
  status: Status;
  plan: Plan | null;
  /** Kotanın sayıldığı dönemin başı / sonu */
  periodStart: number;
  periodEnd: number;
  /** Abonelik ya da deneme bitişi */
  until: number;
  limits: { generate: number; render: number };
  used: { generate: number; render: number };
  /** Dondurulmuşsa: dondurma anı ve korunan kalan süre (ms) */
  frozenAt?: number;
  frozenLeft?: number;
}

/** Dondurma anında kalan abonelik ya da deneme süresi (ms). Açılınca bu süre geri verilir. */
export function frozenRemaining(u: UserRow): number {
  if (!u.frozen_at) return 0;
  if (u.plan_until) return Math.max(0, u.plan_until - u.frozen_at);
  return Math.max(0, u.trial_until - u.frozen_at);
}

export function entitlement(db: DB, u: UserRow, plans: Plan[], now = Date.now()): Entitlement {
  const trial = loadTrial();
  const plan = u.plan ? plans.find((p) => p.id === u.plan) ?? null : null;
  let status: Status;
  let periodStart: number, periodEnd: number, until: number;
  let limits = { generate: 0, render: 0 };
  let frozen: { frozenAt?: number; frozenLeft?: number } = {};
  if (u.disabled) {
    status = "disabled"; periodStart = now; periodEnd = now; until = now;
  } else if (u.frozen_at) {
    status = "frozen"; periodStart = now; periodEnd = now;
    frozen = { frozenAt: u.frozen_at, frozenLeft: frozenRemaining(u) };
    until = now + frozen.frozenLeft!;
  } else if (plan && u.plan_until && u.plan_until > now) {
    status = "active";
    const start = u.plan_start ?? now;
    if (plan.oneTime) {
      // Tek seferlik paket: tek dönem, haklar yenilenmez
      periodStart = start; periodEnd = u.plan_until; until = u.plan_until;
      limits = { generate: plan.generate, render: plan.render };
    } else {
      let n = Math.max(0, Math.floor((now - start) / PERIOD));
      // Son dönemden artan kısa parça (31 günlük ay, kartla ödemedeki ek süre) ayrı dönem sayılmaz, son döneme katılır
      const full = Math.floor((u.plan_until - start) / PERIOD);
      const tail = u.plan_until - start - full * PERIOD;
      if (full >= 1 && tail > 0 && tail < 7 * DAY && n >= full) n = full - 1;
      periodStart = start + n * PERIOD;
      periodEnd = n === full - 1 && tail < 7 * DAY ? u.plan_until : Math.min(periodStart + PERIOD, u.plan_until);
      until = u.plan_until;
      limits = { generate: plan.generate, render: plan.render };
    }
  } else if (u.trial_until > now && !u.plan_until) {
    status = "trial";
    periodStart = u.created_at; periodEnd = u.trial_until; until = u.trial_until;
    limits = { generate: trial.generate, render: trial.render };
  } else {
    status = "expired"; periodStart = now; periodEnd = now; until = u.plan_until ?? u.trial_until;
  }
  const row = db
    .prepare("SELECT SUM(kind='generate') AS g, SUM(CASE WHEN kind='render' THEN 1 WHEN kind='render_video' THEN MAX(input_tokens,1) ELSE 0 END) AS r FROM usage WHERE user_id=? AND ok=1 AND at>=? AND at<?")
    .get(u.id, periodStart, Math.max(periodEnd, now + 1)) as { g: number | null; r: number | null };
  return { status, plan, periodStart, periodEnd, until, limits, used: { generate: row.g ?? 0, render: row.r ?? 0 }, ...frozen };
}

/** Claude fiyatları (USD / 1M token), maliyet kaydı için. */
const PRICES: [RegExp, number, number][] = [
  [/opus-5-5/, 4, 20],
  [/opus/, 5, 25],
  [/sonnet-5-5|sonnet-5/, 2, 10],
  [/sonnet/, 3, 15],
  [/haiku-5-5/, 0.1, 0.5],
  [/haiku/, 1, 5],
  [/fable|mythos/, 8, 40],
];
export function claudeCost(model: string, usage: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | undefined) {
  if (!usage) return 0;
  const [, pin, pout] = PRICES.find(([re]) => re.test(model)) ?? [null, 5, 25];
  const input = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.1;
  return (input * pin + (usage.output_tokens ?? 0) * pout) / 1e6;
}
