// Kartla otomatik abonelik testi (sahte iyzico ile): npx tsx cloud/test-billing.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDB } from "./db";
import { createCloudApp } from "./server";
import { iyzicoAuth, iyzicoWebhookSignature } from "./iyzico";
import { validTckn, gsm } from "./billing";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-bill-"));
const db = openDB(dir);
const KEYS = { apiKey: "sandbox-api", secretKey: "sandbox-secret", merchantId: "123456" };
const DAY = 86_400_000;
const now = Date.now();

// ---- sahte iyzico ----
let orders: { referenceCode: string; price: number; startPeriod: number; endPeriod: number; orderStatus: string; paymentAttempts?: unknown[] }[] = [];
let subStatus = "ACTIVE";
let plansCreated: { name: string; price: number }[] = [];
let badAuth = 0;
const calls: string[] = [];
const iyz: typeof fetch = async (url, init) => {
  const u = new URL(String(url));
  const body = (init?.body as string) ?? "";
  const h = init?.headers as Record<string, string>;
  // İmzayı doğrula
  if (h.Authorization !== iyzicoAuth(KEYS, h["x-iyzi-rnd"], u.pathname, body)) { badAuth++; return Response.json({ status: "failure", errorMessage: "auth" }, { status: 401 }); }
  const p = u.pathname, m = init?.method;
  calls.push(`${m} ${p}`);
  const ok = (data: unknown) => Response.json({ status: "success", data, ...(data && typeof data === "object" && "token" in (data as object) ? (data as object) : {}) });
  if (m === "GET" && p === "/v2/subscription/products") return ok({ items: [] });
  if (m === "POST" && p === "/v2/subscription/products") return ok({ referenceCode: "prod-1" });
  if (m === "POST" && p === "/v2/subscription/products/prod-1/pricing-plans") { const b = JSON.parse(body); plansCreated.push(b); return ok({ referenceCode: `pp-${b.price}` }); }
  if (m === "POST" && p === "/v2/subscription/checkoutform/initialize") {
    const b = JSON.parse(body);
    if (!b.customer?.gsmNumber?.startsWith("+905") || !/^pp-\d+$/.test(b.pricingPlanReferenceCode) || !/\/api\/billing\/iyzico\/callback\//.test(b.callbackUrl)) return Response.json({ status: "failure", errorMessage: "bad req " + body });
    return Response.json({ status: "success", token: "tok-1", checkoutFormContent: "<script>/*iyzico-form*/</script>" });
  }
  if (m === "GET" && p === "/v2/subscription/checkoutform/tok-1") return ok({ referenceCode: "sub-1", customerReferenceCode: "cus-1", subscriptionStatus: "ACTIVE", pricingPlanReferenceCode: "pp-7500" });
  if (m === "GET" && p === "/v2/subscription/subscriptions/sub-1") return ok({ items: [{ referenceCode: "sub-1", customerReferenceCode: "cus-1", pricingPlanReferenceCode: "pp-7500", subscriptionStatus: subStatus, orders }] });
  if (m === "POST" && p === "/v2/subscription/subscriptions/sub-1/cancel") { subStatus = "CANCELED"; return ok({}); }
  if (m === "POST" && p === "/v2/subscription/card-update/checkoutform/initialize") return Response.json({ status: "success", token: "tok-card", checkoutFormContent: "<script>/*card*/</script>" });
  return new Response("nf " + p, { status: 404 });
};

const app = createCloudApp({ db, anthropicKey: "x", adminToken: "admin-secret-123", payment: { bank: "B", holder: "H", iban: "TR00", email: "a@b.c", whatsapp: "905", company: "", address: "" }, renderFetch: iyz, iyzicoApi: "https://iyz.test" });
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const call = async (p: string, o: { body?: unknown; tok?: string; admin?: boolean; form?: string; headers?: Record<string, string> } = {}) => {
  const r = await fetch(base + p, {
    method: o.body || o.form ? "POST" : "GET", redirect: "manual",
    headers: { ...(o.form ? { "Content-Type": "application/x-www-form-urlencoded" } : { "Content-Type": "application/json" }), ...(o.tok ? { Authorization: `Bearer ${o.tok}` } : {}), ...(o.admin ? { "X-Admin-Token": "admin-secret-123" } : {}), ...o.headers },
    body: o.form ?? (o.body ? JSON.stringify(o.body) : undefined),
  });
  const text = await r.text();
  let j: any = null; try { j = JSON.parse(text); } catch { /* html */ }
  return { s: r.status, j, text, loc: r.headers.get("location") };
};
const ok = (c: boolean, m: string) => { console.log(c ? "✓" : "✗", m); if (!c) process.exitCode = 1; };
const hook = (ev: Record<string, string>, sig?: string) => call("/api/billing/iyzico/webhook", { body: ev, headers: sig ? { "X-IYZ-SIGNATURE-V3": sig } : {} });

(async () => {
  ok(validTckn("10000000146") && !validTckn("12345678901"), "TCKN denetimi");
  ok(gsm("0532 123 45 67") === "+905321234567" && gsm("+90 532 1234567") === "+905321234567" && gsm("0212 123 45 67") === "", "cep telefonu biçimi");

  let r = await call("/api/auth/register", { body: { email: "kart@ofis.com", password: "parola1234", name: "Ayşe Yılmaz", acceptTerms: true } });
  const tok = r.j.token;
  ok(r.j.me.billing?.card === false, "ayar yokken kartla ödeme kapalı");
  r = await call("/api/billing/checkout", { tok, body: { plan: "profesyonel", accept: true, billing: {} } });
  ok(r.s === 503 && !/anahtar|ayar/i.test(r.j.error), "kapalıyken abone ayar talimatı görmüyor: " + r.j.error);

  r = await call("/api/admin/settings", { admin: true, body: { values: { IYZICO_API_KEY: KEYS.apiKey, IYZICO_SECRET_KEY: KEYS.secretKey, IYZICO_MERCHANT_ID: KEYS.merchantId, IYZICO_SANDBOX: "1" } } });
  ok(r.s === 200 && r.j.card?.enabled === true, "panelden iyzico anahtarları girildi");
  ok(!r.j.items.some((i: any) => i.key === "IYZICO_PLAN_REFS"), "plan eşlemesi panelde gizli");
  r = await call("/api/admin/settings", { admin: true, body: { values: { IYZICO_SANDBOX: "evet" } } });
  ok(r.s === 400, "geçersiz açık/kapalı değeri reddedildi");
  r = await call("/api/admin/settings/test", { admin: true, body: { kind: "iyzico" } });
  ok(r.s === 200 && /deneme ortamı/.test(r.j.message), "iyzico'yu dene: " + (r.j.message ?? r.j.error));
  ok((await call("/api/me", { tok })).j.billing?.card === true, "abone kartla ödemeyi görüyor");

  const goodBilling = { type: "bireysel", name: "Ayşe Yılmaz", phone: "0532 123 45 67", city: "Kocaeli", address: "Yahya Kaptan Mah. 1. Sok. No:5 İzmit" };
  r = await call("/api/billing/checkout", { tok, body: { plan: "profesyonel", accept: true, billing: { ...goodBilling, phone: "123" } } });
  ok(r.s === 400 && /telefon/.test(r.j.error), "geçersiz telefon reddedildi");
  r = await call("/api/billing/checkout", { tok, body: { plan: "profesyonel", accept: false, billing: goodBilling } });
  ok(r.s === 400, "sözleşme onayı zorunlu");
  r = await call("/api/billing/checkout", { tok, body: { plan: "profesyonel", accept: true, billing: { ...goodBilling, type: "kurumsal", company: "Atölye Mimarlık", vkn: "123", taxOffice: "İzmit" } } });
  ok(r.s === 400 && /Vergi/.test(r.j.error), "kurumsal: VKN denetimi");
  r = await call("/api/billing/checkout", { tok, body: { plan: "profesyonel", accept: true, billing: goodBilling } });
  ok(r.s === 200 && /\/odeme\//.test(r.j.url), "ödeme sayfası adresi döndü");
  ok(plansCreated.length === 1 && plansCreated[0].price === 7500, "iyzico'da ürün ve ödeme planı otomatik açıldı");
  const coId = r.j.id;
  const pg = await call(`/odeme/${coId}`);
  ok(pg.s === 200 && pg.text.includes("iyzico-form") && pg.text.includes("iyzipay-checkout-form") && pg.text.includes("7.500"), "ödeme sayfası iyzico formunu içeriyor");
  ok((await call(`/api/billing/checkout/${coId}`, { tok })).j.status === "open", "ödeme bekleniyor");

  // İlk dönem ödemesi (iyzico formda çekti)
  orders = [{ referenceCode: "ord-1", price: 7500, startPeriod: now, endPeriod: now + 30 * DAY, orderStatus: "SUCCESS" }];
  r = await call(`/api/billing/iyzico/callback/${coId}`, { form: "token=baskasinin-tokeni" });
  ok(r.s === 303 && r.loc === `/odeme/${coId}/sonuc`, "iyzico dönüşü sonuç sayfasına yönlendi");
  ok((await call(`/odeme/${coId}/sonuc`)).text.includes("Aboneliğiniz başladı"), "sonuç sayfası: başarılı");
  let me = (await call("/api/me", { tok })).j;
  ok(me.status === "active" && me.plan?.id === "profesyonel" && me.limits.generate === 80, "abonelik açıldı: " + me.status);
  ok(Math.abs(me.until - (now + 33 * DAY)) < 5000, "bitiş = dönem sonu + 3 gün ek süre");
  ok(me.billing.sub?.status === "active", "abone kartlı aboneliği görüyor");
  const uid = me.id;
  let det = (await call(`/api/admin/users/${uid}`, { admin: true })).j;
  ok(det.payments.length === 1 && det.payments[0].provider === "iyzico" && det.payments[0].amount_try === 7500, "ödeme kaydı (iyzico)");
  // aynı dönüş ikinci kez: tekrar işlenmez
  await call(`/api/billing/iyzico/callback/${coId}`, { form: "token=tok-1" });
  ok((await call(`/api/admin/users/${uid}`, { admin: true })).j.payments.length === 1, "tekrarlanan dönüş ikinci ödeme yazmadı");

  // Dönem içinde kota: 31 günlük ayda ek süre ayrı dönem sayılmamalı
  db.prepare("INSERT INTO usage (user_id,kind,at,ok) VALUES (?,?,?,1)").run(uid, "generate", now + 1000);
  r = await call("/api/me", { tok });
  ok(r.j.used.generate === 1 && Math.abs(r.j.periodEnd - me.until) < 5000, "kota dönemi ödeme dönemiyle aynı (ek süre dahil)");

  // Webhook: imza yanlış
  const ev = { iyziEventType: "subscription.order.success", subscriptionReferenceCode: "sub-1", orderReferenceCode: "ord-2", customerReferenceCode: "cus-1", iyziReferenceCode: "x", iyziEventTime: String(Date.now()) };
  r = await hook(ev, "00".repeat(32));
  ok(r.s === 401, "imzası yanlış bildirim reddedildi");
  // İkinci ay ödendi
  orders.push({ referenceCode: "ord-2", price: 7500, startPeriod: now + 30 * DAY, endPeriod: now + 61 * DAY, orderStatus: "SUCCESS" });
  r = await hook(ev, iyzicoWebhookSignature(KEYS, ev));
  ok(r.s === 200, "imzalı bildirim kabul edildi");
  me = (await call("/api/me", { tok })).j;
  ok(Math.abs(me.until - (now + 64 * DAY)) < 5000, "ikinci ay: bitiş uzadı");
  det = (await call(`/api/admin/users/${uid}`, { admin: true })).j;
  ok(det.payments.length === 2, "ikinci ödeme kaydı");
  r = await hook(ev); // imzasız (iyzico'da imza özelliği kapalıysa): yine iyzico'dan okunur, tekrar yazılmaz
  ok(r.s === 200 && (await call(`/api/admin/users/${uid}`, { admin: true })).j.payments.length === 2, "aynı bildirim tekrar: ödeme çiftlenmedi");
  // Sahte bildirim, iyzico'da karşılığı yoksa hiçbir şey değiştirmez
  r = await hook({ ...ev, subscriptionReferenceCode: "yok-1" });
  ok(r.s === 200 && (await call("/api/me", { tok })).j.until === me.until, "bilinmeyen abonelik bildirimi etkisiz");

  // Üçüncü ay kart çekilemedi
  subStatus = "UNPAID";
  orders.push({ referenceCode: "ord-3", price: 7500, startPeriod: now + 61 * DAY, endPeriod: now + 91 * DAY, orderStatus: "FAILED", paymentAttempts: [{ paymentStatus: "FAILED", errorMessage: "Yetersiz bakiye" }] });
  await hook({ ...ev, iyziEventType: "subscription.order.failure", orderReferenceCode: "ord-3" });
  me = (await call("/api/me", { tok })).j;
  ok(me.billing.sub.status === "unpaid" && me.status === "active", "ödeme alınamadı: abonelik ek süre boyunca açık");
  const st = (await call("/api/admin/settings", { admin: true })).j;
  ok(/Kart çekimi başarısız/.test(st.card.alert?.message ?? ""), "yönetim panelinde uyarı");
  r = await call("/api/billing/checkout", { tok, body: { plan: "baslangic", accept: true, billing: goodBilling } });
  ok(r.s === 409 && /kartınızı güncelleyin/i.test(r.j.error), "ödemesi alınamamışken yeni abonelik yerine kart güncelleme");
  r = await call("/api/billing/card", { tok, body: {} });
  ok(r.s === 200 && /\/odeme\//.test(r.j.url), "kart güncelleme sayfası");
  subStatus = "ACTIVE"; orders[2].orderStatus = "SUCCESS";
  r = await call(`/api/billing/iyzico/callback/${r.j.id}`, { form: "token=tok-card" });
  me = (await call("/api/me", { tok })).j;
  ok(me.billing.sub.status === "active" && Math.abs(me.until - (now + 94 * DAY)) < 5000, "kart güncellendi, ödeme alındı, süre uzadı");

  // İptal: dönem sonuna kadar kullanır
  r = await call("/api/billing/cancel", { tok, body: {} });
  ok(r.s === 200, "abone iptal etti");
  me = (await call("/api/me", { tok })).j;
  ok(me.status === "active" && me.billing.sub.status === "canceled", "iptal sonrası dönem sonuna kadar aktif");
  ok(calls.includes("POST /v2/subscription/subscriptions/sub-1/cancel"), "iyzico'da iptal çağrıldı");

  // Fiyat değişince yeni ödeme planı
  const plans = (await call("/api/admin/settings", { admin: true })).j.plans.map((p: any) => (p.id === "profesyonel" ? { ...p, priceTry: 8000 } : p));
  await call("/api/admin/settings", { admin: true, body: { values: { PLANS_JSON: JSON.stringify(plans) } } });
  let r2 = await call("/api/auth/register", { body: { email: "iki@ofis.com", password: "parola1234", acceptTerms: true } });
  await call("/api/billing/checkout", { tok: r2.j.token, body: { plan: "profesyonel", accept: true, billing: goodBilling } });
  ok(plansCreated.length === 2 && plansCreated[1].price === 8000, "fiyat değişince iyzico'da yeni ödeme planı açıldı");

  const s = (await call("/api/admin/stats", { admin: true })).j;
  ok(s.cardEnabled === true && typeof s.cardActive === "number", "istatistikte kartlı abonelik sayıları");
  ok(badAuth === 0, "tüm iyzico istekleri doğru imzalı");
  srv.close();
})().catch((e) => { console.error(e); process.exitCode = 1; srv.close(); });

void crypto;
