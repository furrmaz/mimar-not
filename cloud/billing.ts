// Kartla otomatik yenilenen abonelik (şimdilik iyzico Abonelik). Havale/EFT ile elle açma aynen kalır.
//
// Akış:
//  1. Abone uygulamada plan seçer, fatura bilgisini girer → POST /api/billing/checkout
//  2. Sunucu iyzico ödeme formunu hazırlar, abone /odeme/<id> sayfasında kartını girer (kart bize gelmez)
//  3. iyzico formu /api/billing/iyzico/callback/<id> adresine döndürür → abonelik açılır
//  4. Her ay iyzico kartı kendisi çeker ve /api/billing/iyzico/webhook'a bildirir → süre uzar
//     (bildirim kaçarsa sunucu 6 saatte bir iyzico'dan durumu okur)
// Bildirimlerin içeriğine güvenilmez: her bildirimde abonelik iyzico'dan yeniden okunur.
import express, { type Express, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import crypto from "node:crypto";
import type { DB, UserRow } from "./db";
import { packageMs, type Plan } from "./plans";
import type { Settings } from "./settings";
import { iyzicoClient, iyzicoWebhookSignature, iyziTime, IyzicoError, type IyzicoKeys, type IyzicoSubscription } from "./iyzico";

const DAY = 86_400_000;
/** Ödeme günü kart çekilemezse iyzico'nun yeniden denemesi için tanınan ek süre */
export const GRACE_DAYS = 3;
const CHECKOUT_TTL = 30 * 60_000;

export type CardStatus = "pending" | "active" | "unpaid" | "canceled" | "expired";
export interface CardSubRow {
  id: number;
  user_id: number;
  provider: string;
  plan: string;
  ref: string;
  customer_ref: string;
  status: CardStatus;
  created_at: number;
  updated_at: number;
  canceled_at: number | null;
  last_error: string;
}
export interface BillingInfo {
  type: "bireysel" | "kurumsal";
  name: string;
  tckn: string;
  company: string;
  vkn: string;
  taxOffice: string;
  address: string;
  city: string;
  phone: string;
}

export function openBillingTables(db: DB) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS card_subs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      plan TEXT NOT NULL,
      ref TEXT NOT NULL,
      customer_ref TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      canceled_at INTEGER,
      last_error TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS card_subs_user ON card_subs(user_id);
    CREATE UNIQUE INDEX IF NOT EXISTS card_subs_ref ON card_subs(provider, ref);
    CREATE TABLE IF NOT EXISTS checkouts (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,              -- 'subscribe' | 'card' | 'purchase' (tek seferlik paket)
      plan TEXT NOT NULL DEFAULT '',
      provider_token TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,            -- 'open' | 'done' | 'failed'
      message TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      provider TEXT NOT NULL,
      type TEXT NOT NULL,
      ref TEXT NOT NULL DEFAULT '',
      order_ref TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT ''
    );
  `);
  const ccols = new Set((db.prepare("PRAGMA table_info(checkouts)").all() as { name: string }[]).map((c) => c.name));
  if (!ccols.has("amount_try")) db.exec("ALTER TABLE checkouts ADD COLUMN amount_try REAL NOT NULL DEFAULT 0");
  const pcols = new Set((db.prepare("PRAGMA table_info(payments)").all() as { name: string }[]).map((c) => c.name));
  if (!pcols.has("provider")) db.exec("ALTER TABLE payments ADD COLUMN provider TEXT NOT NULL DEFAULT 'havale'");
  if (!pcols.has("provider_ref")) db.exec("ALTER TABLE payments ADD COLUMN provider_ref TEXT NOT NULL DEFAULT ''");
  const ucols = new Set((db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name));
  if (!ucols.has("billing")) db.exec("ALTER TABLE users ADD COLUMN billing TEXT NOT NULL DEFAULT ''");
}

const STATUS_MAP: Record<string, CardStatus> = { ACTIVE: "active", PENDING: "pending", UNPAID: "unpaid", CANCELED: "canceled", UPGRADED: "canceled", EXPIRED: "expired" };
const LIVE: CardStatus[] = ["pending", "active", "unpaid"];

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const digits = (s: string) => s.replace(/\D/g, "");

/** Türkiye cep telefonu → +905xxxxxxxxx; geçersizse "" */
export function gsm(phone: string): string {
  let d = digits(phone);
  if (d.startsWith("90")) d = d.slice(2);
  if (d.startsWith("0")) d = d.slice(1);
  return /^5\d{9}$/.test(d) ? `+90${d}` : "";
}

/** TC kimlik no algoritma denetimi */
export function validTckn(t: string): boolean {
  if (!/^[1-9]\d{10}$/.test(t)) return false;
  const n = [...t].map(Number);
  const d10 = ((n[0] + n[2] + n[4] + n[6] + n[8]) * 7 - (n[1] + n[3] + n[5] + n[7])) % 10;
  const d11 = n.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return (d10 + 10) % 10 === n[9] && d11 === n[10];
}

export function checkBillingInfo(raw: unknown): { info?: BillingInfo; error?: string } {
  const b = (raw ?? {}) as Record<string, unknown>;
  const s = (k: string, max = 160) => String(b[k] ?? "").trim().slice(0, max);
  const info: BillingInfo = {
    type: b.type === "kurumsal" ? "kurumsal" : "bireysel",
    name: s("name", 120), tckn: digits(s("tckn", 20)), company: s("company", 200), vkn: digits(s("vkn", 20)),
    taxOffice: s("taxOffice", 80), address: s("address", 300), city: s("city", 60), phone: s("phone", 30),
  };
  if (info.name.split(/\s+/).filter(Boolean).length < 2) return { error: "Ad ve soyadınızı yazın." };
  if (!gsm(info.phone)) return { error: "Geçerli bir cep telefonu yazın (05xx xxx xx xx)." };
  if (!info.city) return { error: "İl yazın." };
  if (info.address.length < 10) return { error: "Fatura adresini açık yazın." };
  if (info.tckn && !validTckn(info.tckn)) return { error: "TC kimlik numarası geçersiz." };
  if (info.type === "kurumsal") {
    if (!info.company) return { error: "Firma unvanını yazın." };
    if (!/^\d{10}$/.test(info.vkn)) return { error: "Vergi numarası 10 haneli olmalı." };
    if (!info.taxOffice) return { error: "Vergi dairesini yazın." };
  }
  return { info };
}

interface Deps {
  db: DB;
  auth: RequestHandler;
  admin: RequestHandler;
  settings: Settings;
  plans: () => Plan[];
  getUser: (id: number) => UserRow | undefined;
  /** Dondurulmuş üyeliği açar (ödeme gelince) */
  unfreeze: (u: UserRow) => void;
  fetch?: typeof fetch;
  /** Test için iyzico adresi */
  iyzicoApi?: string;
}

type Authed = Request & { user: UserRow };

export function mountBilling(app: Express, d: Deps) {
  const { db, settings } = d;
  openBillingTables(db);
  /** Son ödeme sistemi hatası: yalnız yönetim panelinde gösterilir */
  let alert: { at: number; message: string } | null = null;
  const fail = (message: string) => { alert = { at: Date.now(), message }; console.error("[ödeme]", message); };

  const keys = (): IyzicoKeys | null => {
    const apiKey = settings.get("IYZICO_API_KEY"), secretKey = settings.get("IYZICO_SECRET_KEY");
    if (!apiKey || !secretKey) return null;
    return { apiKey, secretKey, merchantId: settings.get("IYZICO_MERCHANT_ID") || undefined, sandbox: settings.get("IYZICO_SANDBOX") === "1" };
  };
  const enabled = () => Boolean(keys()) && settings.get("IYZICO_ENABLED") !== "0";
  const client = (k = keys()) => (k ? iyzicoClient(k, d.fetch ?? fetch, d.iyzicoApi) : null);
  const publicUrl = (req: Request) => (settings.get("PUBLIC_URL") || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");

  // ---------- plan eşlemesi (Planhane planı → iyzico ödeme planı) ----------
  // iyzico'da ödeme planının fiyatı sonradan değişmez; fiyat değişince yeni ödeme planı açılır.
  // Mevcut aboneler eski fiyattan devam eder (iyzico'daki planları değişmez).
  interface Refs { sandbox: boolean; product: string; plans: Record<string, { ref: string; price: number }> }
  const readRefs = (): Refs => {
    const sandbox = settings.get("IYZICO_SANDBOX") === "1";
    try {
      const r = JSON.parse(settings.get("IYZICO_PLAN_REFS") || "null") as Refs | null;
      if (r && r.sandbox === sandbox && r.product) return r;
    } catch { /* yoksay */ }
    return { sandbox, product: "", plans: {} };
  };
  const planRef = async (plan: Plan): Promise<string> => {
    const refs = readRefs();
    const have = refs.plans[plan.id];
    if (have && have.price === plan.priceTry) return have.ref;
    const c = client()!;
    if (!refs.product) refs.product = await c.createProduct("Planhane", "Planhane aylık abonelik");
    const ref = await c.createPlan(refs.product, { name: `${plan.label} ${plan.priceTry} TL/ay`, price: plan.priceTry });
    refs.plans[plan.id] = { ref, price: plan.priceTry };
    settings.set({ IYZICO_PLAN_REFS: JSON.stringify(refs) });
    return ref;
  };
  const planByRef = (ref?: string) => {
    if (!ref) return null;
    const refs = readRefs();
    const id = Object.entries(refs.plans).find(([, v]) => v.ref === ref)?.[0];
    return id ? d.plans().find((p) => p.id === id) ?? null : null;
  };

  // ---------- kayıtlar ----------
  const liveSub = (userId: number) =>
    db.prepare(`SELECT * FROM card_subs WHERE user_id=? AND status IN (${LIVE.map(() => "?").join(",")}) ORDER BY id DESC LIMIT 1`).get(userId, ...LIVE) as CardSubRow | undefined;
  const lastSub = (userId: number) => db.prepare("SELECT * FROM card_subs WHERE user_id=? ORDER BY id DESC LIMIT 1").get(userId) as CardSubRow | undefined;
  const subByRef = (ref: string) => db.prepare("SELECT * FROM card_subs WHERE provider='iyzico' AND ref=?").get(ref) as CardSubRow | undefined;
  const logEvent = (type: string, ref: string, orderRef: string, result: string, body: unknown) =>
    db.prepare("INSERT INTO billing_events (at,provider,type,ref,order_ref,result,body) VALUES (?,?,?,?,?,?,?)").run(Date.now(), "iyzico", type, ref, orderRef, result.slice(0, 300), JSON.stringify(body ?? null).slice(0, 4000));

  /**
   * Abonelik durumunu iyzico'dan okuyup veritabanına işler. Her başarılı dönem ödemesi bir kez kaydedilir;
   * abonelik bitişi son ödenen dönemin sonu + ek süre olur, kota dönemi ödeme günüyle başlar.
   */
  const reconcile = async (sub: CardSubRow, remote?: IyzicoSubscription | null) => {
    const c = client();
    if (!c) throw new IyzicoError("Ödeme sistemi ayarlı değil.");
    const s = remote ?? (await c.subscription(sub.ref));
    if (!s) throw new IyzicoError("Abonelik iyzico'da bulunamadı.");
    const now = Date.now();
    const status = STATUS_MAP[s.subscriptionStatus] ?? sub.status;
    const plan = planByRef(s.pricingPlanReferenceCode) ?? d.plans().find((p) => p.id === sub.plan) ?? null;
    let paid = 0;
    const okOrders = (s.orders ?? []).filter((o) => o.orderStatus === "SUCCESS").sort((a, b) => iyziTime(a.startPeriod) - iyziTime(b.startPeriod));
    for (const o of okOrders) {
      const exists = db.prepare("SELECT id FROM payments WHERE provider='iyzico' AND provider_ref=?").get(o.referenceCode);
      if (exists) continue;
      const until = iyziTime(o.endPeriod) + GRACE_DAYS * DAY;
      db.prepare("INSERT INTO payments (user_id,at,plan,months,amount_try,until,note,provider,provider_ref) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(sub.user_id, now, plan?.id ?? sub.plan, 1, Number(o.price) || plan?.priceTry || 0, until, "Kartla otomatik ödeme (iyzico)", "iyzico", o.referenceCode);
      paid++;
    }
    const last = okOrders[okOrders.length - 1];
    if (last) {
      const u = d.getUser(sub.user_id);
      if (u) {
        if (u.frozen_at && paid) { d.unfreeze(u); Object.assign(u, d.getUser(u.id)); }
        const start = iyziTime(last.startPeriod) || now;
        const until = iyziTime(last.endPeriod) + GRACE_DAYS * DAY;
        // Havale ile ödenmiş daha uzun bir süre varsa kısaltılmaz
        const newUntil = Math.max(until, u.plan_until && u.plan === (plan?.id ?? sub.plan) ? u.plan_until : 0);
        if (u.plan !== (plan?.id ?? sub.plan) || u.plan_start !== start || u.plan_until !== newUntil)
          db.prepare("UPDATE users SET plan=?, plan_start=?, plan_until=? WHERE id=?").run(plan?.id ?? sub.plan, start, newUntil, u.id);
      }
    }
    const failed = (s.orders ?? []).find((o) => o.orderStatus === "FAILED");
    const err = status === "unpaid" ? failed?.paymentAttempts?.slice(-1)[0]?.errorMessage ?? "Kart çekimi başarısız" : "";
    db.prepare("UPDATE card_subs SET status=?, plan=?, customer_ref=COALESCE(NULLIF(?,''),customer_ref), updated_at=?, last_error=? WHERE id=?")
      .run(status, plan?.id ?? sub.plan, s.customerReferenceCode ?? "", now, err, sub.id);
    return { status, paid };
  };

  /** Bildirim kaçarsa diye: bitişi yaklaşan ya da ödemesi alınamamış abonelikleri 6 saatte bir yoklar */
  const sweep = async () => {
    if (!enabled()) return;
    const soon = Date.now() + 2 * DAY;
    const rows = db.prepare(`SELECT s.* FROM card_subs s JOIN users u ON u.id=s.user_id WHERE s.status IN ('pending','active','unpaid') AND (u.plan_until IS NULL OR u.plan_until<? OR s.status!='active')`).all(soon) as unknown as CardSubRow[];
    for (const s of rows) await reconcile(s).catch((e) => console.error("[ödeme] yoklama", s.ref, (e as Error).message));
  };
  setInterval(() => { void sweep(); }, 6 * 3_600_000).unref();

  // ---------- abonenin gördüğü durum ----------
  const view = (u: UserRow) => {
    const s = liveSub(u.id) ?? lastSub(u.id);
    return {
      card: enabled(),
      sub: s ? { status: s.status, plan: s.plan, since: s.created_at, canceledAt: s.canceled_at } : null,
    };
  };

  // ---------- ödeme sayfası (iyzico formu bizim alan adımızda açılır) ----------
  const page = (title: string, body: string, tail = "") => `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Planhane</title>
<style>body{margin:0;font:15px/1.5 Inter,"Segoe UI",system-ui,sans-serif;background:#f5f4f1;color:#1d1d1f}main{max-width:620px;margin:0 auto;padding:28px 18px 60px}h1{font-size:20px;margin:0 0 6px}.muted{color:#6b6b70;font-size:13px}.box{background:#fff;border:1px solid #e2e0db;border-radius:12px;padding:18px;margin:14px 0}.ok{color:#2e7d4f}.bad{color:#b3261e}a.btn{display:inline-block;background:#b5532e;color:#fff;text-decoration:none;padding:9px 16px;border-radius:8px;font-weight:600}</style></head>
<body><main><div class="muted">Planhane</div>${body}</main>${tail}</body></html>`;

  app.get("/odeme/:id", (req, res) => {
    const co = db.prepare("SELECT * FROM checkouts WHERE id=?").get(String(req.params.id)) as { kind: string; plan: string; content: string; status: string; created_at: number; message: string } | undefined;
    res.setHeader("Cache-Control", "no-store");
    if (!co) { res.status(404).send(page("Ödeme", `<h1>Ödeme sayfası bulunamadı</h1><p>Uygulamaya dönüp yeniden "Kartla abone ol" deyin.</p>`)); return; }
    if (co.status !== "open") { res.redirect(`/odeme/${encodeURIComponent(String(req.params.id))}/sonuc`); return; }
    if (Date.now() - co.created_at > CHECKOUT_TTL) { res.status(410).send(page("Ödeme", `<h1>Ödeme sayfasının süresi doldu</h1><p>Güvenlik için ödeme sayfası 30 dakika açık kalır. Uygulamaya dönüp yeniden deneyin.</p>`)); return; }
    const plan = d.plans().find((p) => p.id === co.plan);
    const title = co.kind === "card" ? "Kartınızı güncelleyin" : co.kind === "purchase" ? plan?.label ?? "Planhane paketi" : `${plan?.label ?? ""} aboneliği`;
    const intro = co.kind === "card"
      ? `<p class="muted">Yeni kartınız sonraki aylık ödemelerde kullanılır.</p>`
      : co.kind === "purchase"
      ? `<p class="muted">Tek seferlik ödeme: <b>${plan ? plan.priceTry.toLocaleString("tr-TR") : ""} TL</b> (KDV dahil). Abonelik değildir; kartınızdan bir kez çekilir. Paketiniz ödeme anından itibaren ${plan ? Math.round(packageMs(plan) / DAY) : 90} gün geçerlidir.</p>`
      : `<p class="muted">Aylık <b>${plan ? plan.priceTry.toLocaleString("tr-TR") : ""} TL</b> (KDV dahil). Kartınızdan her ay aynı gün otomatik çekilir; dilediğiniz zaman uygulamadaki hesap ekranından iptal edebilirsiniz, dönem sonuna kadar kullanmaya devam edersiniz.</p>`;
    res.send(page(title, `<h1>${esc(title)}</h1>${intro}<div class="box"><div id="iyzipay-checkout-form" class="responsive"></div></div><p class="muted">Kart bilgileriniz Planhane'ye gelmez; ödeme iyzico güvenli ödeme sayfasında, 3D Secure ile alınır.</p>`, co.content));
  });

  app.get("/odeme/:id/sonuc", (req, res) => {
    const co = db.prepare("SELECT * FROM checkouts WHERE id=?").get(String(req.params.id)) as { kind: string; status: string; message: string } | undefined;
    res.setHeader("Cache-Control", "no-store");
    if (!co || co.status === "open") { res.send(page("Ödeme", `<h1>Ödeme sonucu bekleniyor</h1><p>Ödemeyi tamamladıysanız birkaç saniye sonra bu sayfayı yenileyin.</p>`)); return; }
    const ok = co.status === "done";
    res.send(page("Ödeme", ok
      ? `<h1 class="ok">${co.kind === "card" ? "Kartınız güncellendi" : co.kind === "purchase" ? "Paketiniz açıldı" : "Aboneliğiniz başladı"}</h1><p>${esc(co.message)}</p><p>Uygulamaya dönebilirsiniz; hesap ekranı birkaç saniye içinde güncellenir.</p>`
      : `<h1 class="bad">Ödeme tamamlanmadı</h1><p>${esc(co.message || "Kartınızdan çekim yapılamadı.")}</p><p>Uygulamaya dönüp yeniden deneyebilir ya da havale/EFT ile ödeyebilirsiniz.</p>`));
  });

  const newCheckout = (userId: number, kind: "subscribe" | "card" | "purchase", plan = "", amount = 0) => {
    const id = crypto.randomBytes(18).toString("base64url");
    db.prepare("INSERT INTO checkouts (id,user_id,kind,plan,status,created_at,amount_try) VALUES (?,?,?,?,?,?,?)").run(id, userId, kind, plan, "open", Date.now(), amount);
    return id;
  };

  // ---------- abone uçları ----------
  app.get("/api/billing", d.auth, (req, res) => {
    const u = (req as Authed).user;
    let info: Partial<BillingInfo> = {};
    try { info = JSON.parse(u.billing || "{}"); } catch { /* yoksay */ }
    res.json({ ...view(u), billing: { name: u.name, phone: u.phone, ...info } });
  });

  app.post("/api/billing/checkout", d.auth, async (req, res) => {
    const u = (req as Authed).user;
    if (!enabled()) { res.status(503).json({ error: "Kartla ödeme şu an kullanılamıyor. Havale/EFT ile ödeyebilirsiniz." }); return; }
    if (u.disabled) { res.status(403).json({ error: "Hesabınız kapatılmış. Bizimle iletişime geçin." }); return; }
    if (u.frozen_at) { res.status(409).json({ error: "Üyeliğiniz dondurulmuş. Açtırmak için bizimle iletişime geçin." }); return; }
    const live = liveSub(u.id);
    if (live) { res.status(409).json({ error: live.status === "unpaid" ? "Aboneliğinizin son ödemesi alınamadı. Yeni abonelik yerine kartınızı güncelleyin." : "Kartla aboneliğiniz zaten açık. Plan değiştirmek için önce mevcut aboneliği iptal edin ya da bizimle iletişime geçin." }); return; }
    const plan = d.plans().find((p) => p.id === req.body?.plan && !p.oneTime);
    if (!plan) { res.status(400).json({ error: "Plan seçin." }); return; }
    if (!req.body?.accept) { res.status(400).json({ error: "Ön bilgilendirme formunu ve mesafeli satış sözleşmesini onaylayın." }); return; }
    const chk = checkBillingInfo(req.body?.billing);
    if (!chk.info) { res.status(400).json({ error: chk.error }); return; }
    const b = chk.info;
    db.prepare("UPDATE users SET billing=?, phone=CASE WHEN phone='' THEN ? ELSE phone END, name=CASE WHEN name='' THEN ? ELSE name END WHERE id=?").run(JSON.stringify(b), b.phone, b.name, u.id);
    const parts = b.name.split(/\s+/).filter(Boolean);
    const id = newCheckout(u.id, "subscribe", plan.id);
    try {
      const r = await client()!.initCheckout({
        pricingPlanReferenceCode: await planRef(plan),
        callbackUrl: `${publicUrl(req)}/api/billing/iyzico/callback/${id}`,
        conversationId: id,
        customer: {
          name: parts.slice(0, -1).join(" "), surname: parts[parts.length - 1], email: u.email, gsmNumber: gsm(b.phone),
          // TCKN verilmediyse iyzico'nun kabul ettiği varsayılan değer
          identityNumber: b.tckn || "11111111111",
          billingAddress: { contactName: b.type === "kurumsal" ? b.company : b.name, city: b.city, country: "Turkey", address: b.address },
        },
      });
      db.prepare("UPDATE checkouts SET provider_token=?, content=? WHERE id=?").run(r.token, r.checkoutFormContent, id);
      res.json({ url: `${publicUrl(req)}/odeme/${id}`, id });
    } catch (e) {
      db.prepare("UPDATE checkouts SET status='failed', message=? WHERE id=?").run((e as Error).message.slice(0, 300), id);
      fail(`Ödeme formu açılamadı: ${(e as Error).message}`);
      res.status(502).json({ error: "Ödeme sayfası şu an açılamadı. Biraz sonra yeniden deneyin ya da havale/EFT ile ödeyin." });
    }
  });

  /** Tek seferlik paket (bireysel müşteri): kart bir kez çekilir, abonelik açılmaz */
  app.post("/api/billing/purchase", d.auth, async (req, res) => {
    const u = (req as Authed).user;
    if (!enabled()) { res.status(503).json({ error: "Kartla ödeme şu an kullanılamıyor. Havale/EFT ile ödeyebilirsiniz." }); return; }
    if (u.disabled) { res.status(403).json({ error: "Hesabınız kapatılmış. Bizimle iletişime geçin." }); return; }
    if (u.frozen_at) { res.status(409).json({ error: "Üyeliğiniz dondurulmuş. Açtırmak için bizimle iletişime geçin." }); return; }
    if (liveSub(u.id)) { res.status(409).json({ error: "Kartla aylık aboneliğiniz açık. Paket almak için önce otomatik yenilemeyi iptal edin ya da bizimle iletişime geçin." }); return; }
    const plan = d.plans().find((p) => p.id === req.body?.plan && p.oneTime);
    if (!plan) { res.status(400).json({ error: "Paket seçin." }); return; }
    if (!req.body?.accept) { res.status(400).json({ error: "Ön bilgilendirme formunu ve mesafeli satış sözleşmesini onaylayın." }); return; }
    const chk = checkBillingInfo(req.body?.billing);
    if (!chk.info) { res.status(400).json({ error: chk.error }); return; }
    const b = chk.info;
    db.prepare("UPDATE users SET billing=?, phone=CASE WHEN phone='' THEN ? ELSE phone END, name=CASE WHEN name='' THEN ? ELSE name END WHERE id=?").run(JSON.stringify(b), b.phone, b.name, u.id);
    const parts = b.name.split(/\s+/).filter(Boolean);
    const id = newCheckout(u.id, "purchase", plan.id, plan.priceTry);
    try {
      const r = await client()!.initPayment({
        price: plan.priceTry, callbackUrl: `${publicUrl(req)}/api/billing/iyzico/callback/${id}`, conversationId: id, basketId: id,
        item: { id: plan.id, name: `Planhane ${plan.label}` },
        buyer: {
          id: `MN-${String(u.id).padStart(4, "0")}`, ip: req.ip ?? "",
          name: parts.slice(0, -1).join(" "), surname: parts[parts.length - 1], email: u.email, gsmNumber: gsm(b.phone),
          identityNumber: b.tckn || "11111111111",
          billingAddress: { contactName: b.type === "kurumsal" ? b.company : b.name, city: b.city, country: "Turkey", address: b.address },
        },
      });
      // Form içeriği yoksa iyzico'nun ödeme sayfasına yönlendirilir
      const content = r.checkoutFormContent || (r.paymentPageUrl ? `<script>location.href=${JSON.stringify(r.paymentPageUrl)}</script>` : "");
      db.prepare("UPDATE checkouts SET provider_token=?, content=? WHERE id=?").run(r.token, content, id);
      res.json({ url: `${publicUrl(req)}/odeme/${id}`, id });
    } catch (e) {
      db.prepare("UPDATE checkouts SET status='failed', message=? WHERE id=?").run((e as Error).message.slice(0, 300), id);
      fail(`Paket ödeme formu açılamadı: ${(e as Error).message}`);
      res.status(502).json({ error: "Ödeme sayfası şu an açılamadı. Biraz sonra yeniden deneyin ya da havale/EFT ile ödeyin." });
    }
  });

  /** Uygulama ödeme sayfasını açtıktan sonra sonucu sorar */
  app.get("/api/billing/checkout/:id", d.auth, (req, res) => {
    const co = db.prepare("SELECT status,message,user_id FROM checkouts WHERE id=?").get(String(req.params.id)) as { status: string; message: string; user_id: number } | undefined;
    if (!co || co.user_id !== (req as Authed).user.id) { res.status(404).json({ error: "Ödeme bulunamadı." }); return; }
    res.json({ status: co.status, message: co.message });
  });

  app.post("/api/billing/cancel", d.auth, async (req, res) => {
    const u = (req as Authed).user;
    const s = liveSub(u.id);
    if (!s) { res.status(404).json({ error: "Kartla açılmış bir aboneliğiniz yok." }); return; }
    try {
      await client()!.cancel(s.ref);
      db.prepare("UPDATE card_subs SET status='canceled', canceled_at=?, updated_at=? WHERE id=?").run(Date.now(), Date.now(), s.id);
      logEvent("user.cancel", s.ref, "", "ok", { user: u.id });
      const fresh = d.getUser(u.id)!;
      res.json({ ok: true, until: fresh.plan_until });
    } catch (e) {
      fail(`Abonelik iptal edilemedi (${s.ref}): ${(e as Error).message}`);
      res.status(502).json({ error: "İptal şu an yapılamadı. Biraz sonra yeniden deneyin ya da bizimle iletişime geçin." });
    }
  });

  app.post("/api/billing/card", d.auth, async (req, res) => {
    const u = (req as Authed).user;
    const s = liveSub(u.id);
    if (!s || !s.customer_ref) { res.status(404).json({ error: "Kartla açılmış bir aboneliğiniz yok." }); return; }
    const id = newCheckout(u.id, "card", s.plan);
    try {
      const r = await client()!.cardUpdate({ customerReferenceCode: s.customer_ref, subscriptionReferenceCode: s.ref, callbackUrl: `${publicUrl(req)}/api/billing/iyzico/callback/${id}`, conversationId: id });
      db.prepare("UPDATE checkouts SET provider_token=?, content=? WHERE id=?").run(r.token, r.checkoutFormContent, id);
      res.json({ url: `${publicUrl(req)}/odeme/${id}`, id });
    } catch (e) {
      db.prepare("UPDATE checkouts SET status='failed', message=? WHERE id=?").run((e as Error).message.slice(0, 300), id);
      fail(`Kart güncelleme formu açılamadı: ${(e as Error).message}`);
      res.status(502).json({ error: "Kart güncelleme sayfası şu an açılamadı. Biraz sonra yeniden deneyin." });
    }
  });

  // ---------- iyzico dönüşleri ----------
  app.post("/api/billing/iyzico/callback/:id", express.urlencoded({ extended: false, limit: "100kb" }), async (req, res) => {
    const id = String(req.params.id);
    const co = db.prepare("SELECT * FROM checkouts WHERE id=?").get(id) as { id: string; user_id: number; kind: string; plan: string; provider_token: string; status: string; amount_try: number } | undefined;
    const done = () => res.redirect(303, `/odeme/${encodeURIComponent(id)}/sonuc`);
    if (!co) { res.status(404).send("Ödeme bulunamadı"); return; }
    if (co.status !== "open") { done(); return; }
    const finish = (status: "done" | "failed", message: string) => db.prepare("UPDATE checkouts SET status=?, message=?, content='' WHERE id=?").run(status, message, id);
    try {
      if (co.kind === "card") {
        const s = liveSub(co.user_id);
        if (s) await reconcile(s).catch(() => {});
        finish("done", "Sonraki ödemeler yeni kartınızdan alınacak.");
        logEvent("card.update", s?.ref ?? "", "", "ok", null);
        done(); return;
      }
      if (co.kind === "purchase") {
        const r = await client()!.paymentResult(co.provider_token, co.id);
        const paid = Number(r.paidPrice ?? 0);
        if (r.paymentStatus !== "SUCCESS" || r.fraudStatus === -1 || (r.basketId && r.basketId !== co.id) || !r.paymentId) throw new IyzicoError("Ödeme tamamlanmadı.");
        if (paid + 0.01 < co.amount_try) throw new IyzicoError("Ödeme tutarı paket fiyatıyla uyuşmuyor; bizimle iletişime geçin.");
        const plan = d.plans().find((p) => p.id === co.plan);
        const u = d.getUser(co.user_id);
        if (!plan || !u) throw new IyzicoError("Paket bulunamadı; ödemeniz alındıysa bizimle iletişime geçin.");
        if (!db.prepare("SELECT id FROM payments WHERE provider='iyzico' AND provider_ref=?").get(r.paymentId)) {
          const now = Date.now();
          const until = now + packageMs(plan);
          db.prepare("UPDATE users SET plan=?, plan_start=?, plan_until=? WHERE id=?").run(plan.id, now, until, u.id);
          db.prepare("INSERT INTO payments (user_id,at,plan,months,amount_try,until,note,provider,provider_ref) VALUES (?,?,?,?,?,?,?,?,?)")
            .run(u.id, now, plan.id, 0, paid || co.amount_try, until, "Tek seferlik paket, kartla (iyzico)", "iyzico", r.paymentId);
        }
        db.prepare("INSERT INTO billing_events (at,provider,type,ref,order_ref,result,body) VALUES (?,?,?,?,?,?,?)").run(Date.now(), "iyzico", "purchase", "", r.paymentId, "ok", JSON.stringify({ user: co.user_id, plan: co.plan, paid }).slice(0, 4000));
        finish("done", `${plan.label} açıldı. ${Math.round(packageMs(plan) / DAY)} gün içinde ${plan.generate} tasarım / revize ve ${plan.render} render hakkınız var.`);
        done(); return;
      }
      // Gönderilen belirteç yerine kendi sakladığımızı sorarız (başkasının ödemesi bu hesaba bağlanamaz)
      const r = await client()!.checkoutResult(co.provider_token);
      const status = STATUS_MAP[r.subscriptionStatus] ?? "pending";
      if (!r.referenceCode || status === "canceled" || status === "expired") throw new IyzicoError("Abonelik başlatılamadı.");
      let sub = subByRef(r.referenceCode);
      if (!sub) {
        const now = Date.now();
        db.prepare("INSERT INTO card_subs (user_id,provider,plan,ref,customer_ref,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
          .run(co.user_id, "iyzico", co.plan, r.referenceCode, r.customerReferenceCode ?? "", status, now, now);
        sub = subByRef(r.referenceCode)!;
      }
      const rec = await reconcile(sub).catch((e) => { console.error("[ödeme] ilk yoklama", (e as Error).message); return null; });
      // Ödeme kaydı henüz görünmüyorsa (iyzico gecikmeli işler) erişim yine açılır; kayıt sonraki yoklamada düşer
      if (!rec?.paid && status === "active") {
        const u = d.getUser(co.user_id);
        if (u) {
          const until = Math.max(Date.now() + 30 * DAY + GRACE_DAYS * DAY, u.plan === co.plan && u.plan_until ? u.plan_until : 0);
          db.prepare("UPDATE users SET plan=?, plan_start=?, plan_until=? WHERE id=?").run(co.plan, Date.now(), until, u.id);
        }
      }
      logEvent("checkout", r.referenceCode, "", status, r);
      const plan = d.plans().find((p) => p.id === co.plan);
      finish("done", `${plan?.label ?? "Planhane"} aboneliğiniz açıldı. Ödeme her ay aynı gün kartınızdan otomatik alınır.`);
    } catch (e) {
      const msg = e instanceof IyzicoError && e.message ? e.message : "Ödeme alınamadı.";
      finish("failed", msg);
      logEvent("checkout", "", "", `hata: ${msg}`, null);
    }
    done();
  });

  app.post("/api/billing/iyzico/webhook", express.json({ limit: "100kb" }), async (req, res) => {
    const ev = (req.body ?? {}) as { iyziEventType?: string; subscriptionReferenceCode?: string; orderReferenceCode?: string; customerReferenceCode?: string };
    const k = keys();
    const sigHeader = req.get("x-iyz-signature-v3");
    if (k && sigHeader && k.merchantId) {
      const want = iyzicoWebhookSignature(k, ev);
      if (want.length !== sigHeader.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sigHeader.toLowerCase()))) {
        logEvent(ev.iyziEventType ?? "?", ev.subscriptionReferenceCode ?? "", ev.orderReferenceCode ?? "", "imza hatalı", ev);
        res.status(401).json({ error: "imza" }); return;
      }
    }
    const sub = ev.subscriptionReferenceCode ? subByRef(ev.subscriptionReferenceCode) : undefined;
    if (!sub) { logEvent(ev.iyziEventType ?? "?", ev.subscriptionReferenceCode ?? "", ev.orderReferenceCode ?? "", "abonelik bilinmiyor", ev); res.json({ ok: true }); return; }
    try {
      const r = await reconcile(sub);
      logEvent(ev.iyziEventType ?? "?", sub.ref, ev.orderReferenceCode ?? "", `${r.status}, ${r.paid} yeni ödeme`, ev);
      if (r.status === "unpaid") fail(`Kart çekimi başarısız: ${d.getUser(sub.user_id)?.email ?? sub.user_id} (${sub.ref}). iyzico yeniden deneyecek; abone uygulamada kartını güncelleyebilir.`);
      res.json({ ok: true });
    } catch (e) {
      logEvent(ev.iyziEventType ?? "?", sub.ref, ev.orderReferenceCode ?? "", `hata: ${(e as Error).message}`, ev);
      // 2xx dönmezsek iyzico 15 dakika sonra yeniden gönderir
      res.status(500).json({ error: "geçici" });
    }
  });

  // ---------- yönetim ----------
  app.get("/api/admin/billing/:userId", d.admin, (req, res) => {
    const id = Number(req.params.userId);
    res.json({
      subs: db.prepare("SELECT * FROM card_subs WHERE user_id=? ORDER BY id DESC").all(id),
      events: db.prepare("SELECT e.at,e.type,e.result,e.order_ref FROM billing_events e JOIN card_subs s ON s.ref=e.ref WHERE s.user_id=? ORDER BY e.id DESC LIMIT 30").all(id),
      billing: (d.getUser(id)?.billing) || "",
    });
  });
  app.post("/api/admin/billing/:userId/sync", d.admin, async (req, res) => {
    const s = liveSub(Number(req.params.userId)) ?? lastSub(Number(req.params.userId));
    if (!s) { res.status(404).json({ error: "Kartlı abonelik yok." }); return; }
    try { const r = await reconcile(s); res.json({ ok: true, ...r }); } catch (e) { res.status(502).json({ error: (e as Error).message }); }
  });
  app.post("/api/admin/billing/:userId/cancel", d.admin, async (req, res) => {
    const s = liveSub(Number(req.params.userId));
    if (!s) { res.status(404).json({ error: "Açık kartlı abonelik yok." }); return; }
    try {
      await client()!.cancel(s.ref);
      db.prepare("UPDATE card_subs SET status='canceled', canceled_at=?, updated_at=? WHERE id=?").run(Date.now(), Date.now(), s.id);
      logEvent("admin.cancel", s.ref, "", "ok", null);
      res.json({ ok: true });
    } catch (e) { res.status(502).json({ error: (e as Error).message }); }
  });
  app.get("/api/admin/billing-events", d.admin, (_req, res) => {
    res.json(db.prepare("SELECT e.*, s.user_id FROM billing_events e LEFT JOIN card_subs s ON s.ref=e.ref AND e.ref!='' ORDER BY e.id DESC LIMIT 100").all());
  });

  return {
    view,
    enabled,
    alert: () => alert,
    clearAlert: () => { alert = null; },
    stats: () => {
      const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
      return { cardActive: n("SELECT COUNT(*) AS n FROM card_subs WHERE status='active'"), cardUnpaid: n("SELECT COUNT(*) AS n FROM card_subs WHERE status='unpaid'"), cardEnabled: enabled() };
    },
    /** Yönetim panelindeki "iyzico'yu dene" */
    test: async (k: Partial<IyzicoKeys>) => {
      const cur = keys();
      const use: IyzicoKeys = { apiKey: k.apiKey || cur?.apiKey || "", secretKey: k.secretKey || cur?.secretKey || "", sandbox: k.sandbox ?? cur?.sandbox };
      if (!use.apiKey || !use.secretKey) throw new Error("iyzico API anahtarı ve gizli anahtar girilmemiş.");
      try { await iyzicoClient(use, d.fetch ?? fetch, d.iyzicoApi).test(); }
      catch (e) {
        const m = (e as Error).message;
        throw new Error(/abonelik|subscription/i.test(m) || (e as IyzicoError).httpStatus === 404 ? `Anahtar çalışıyor ama abonelik eklentisi açık değil olabilir: ${m}` : `iyzico: ${m}`);
      }
      if (!k.apiKey) alert = null;
      return `iyzico bağlantısı çalışıyor (${use.sandbox ? "deneme ortamı" : "canlı"}).`;
    },
    planRefs: () => readRefs(),
  };
}
export type Billing = ReturnType<typeof mountBilling>;
