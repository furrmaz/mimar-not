// Bireysel müşteriye tek seferlik paket testi (sahte Claude ve sahte iyzico ile): npx tsx cloud/test-package.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDB } from "./db";
import { createCloudApp } from "./server";
import { iyzicoAuth } from "./iyzico";
import { SAMPLE_PROGRAM } from "../src/sample";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-pkg-"));
const db = openDB(dir);
const DAY = 86_400_000;
const KEYS = { apiKey: "sandbox-api", secretKey: "sandbox-secret", merchantId: "123456" };

const fake = () => ({
  beta: { messages: { stream: () => ({ finalMessage: async () => ({ stop_reason: "end_turn", parsed_output: { ...structuredClone(SAMPLE_PROGRAM), facade: { wallColor: "#fff", accentColor: "#ccc", frameColor: "#333", roofColor: "#a33", windowStyle: "kare", accentPlacement: "zemin", balconyRail: "metal", shutters: false, cornice: false }, unitTypes: [], blocks: [], blockSpacing: 0, requirements: [], imageReadings: [] }, content: [], usage: { input_tokens: 9000, output_tokens: 15000 }, model: "claude-opus-5-5" }) }) } },
}) as never;

// ---- sahte iyzico (tek seferlik ödeme formu) ----
let payStatus = "SUCCESS";
let paidPrice = 4990;
let lastInit: any = null;
const iyz: typeof fetch = async (url, init) => {
  const u = new URL(String(url));
  const body = (init?.body as string) ?? "";
  const h = init?.headers as Record<string, string>;
  if (h.Authorization !== iyzicoAuth(KEYS, h["x-iyzi-rnd"], u.pathname, body)) return Response.json({ status: "failure", errorMessage: "auth" }, { status: 401 });
  if (u.pathname === "/payment/iyzipos/checkoutform/initialize/auth/ecom") {
    lastInit = JSON.parse(body);
    return Response.json({ status: "success", token: `pay-${lastInit.conversationId}`, checkoutFormContent: "<script>/*iyzico-odeme*/</script>" });
  }
  if (u.pathname === "/payment/iyzipos/checkoutform/auth/ecom/detail") {
    const b = JSON.parse(body);
    const conv = String(b.token).replace(/^pay-/, "");
    return Response.json({ status: "success", paymentStatus: payStatus, paymentId: `p-${conv.slice(0, 6)}`, paidPrice, price: paidPrice, basketId: conv, fraudStatus: 1, conversationId: conv });
  }
  if (u.pathname === "/v2/subscription/products") return Response.json({ status: "success", data: { items: [] } });
  return new Response("nf " + u.pathname, { status: 404 });
};

const app = createCloudApp({ db, anthropicKey: "x", adminToken: "admin-secret-123", payment: { bank: "B", holder: "H", iban: "TR00", email: "a@b.c", whatsapp: "905", company: "", address: "" }, claudeClient: fake, renderFetch: iyz, iyzicoApi: "https://iyz.test" });
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const call = async (p: string, o: { body?: unknown; tok?: string; admin?: boolean; form?: string } = {}) => {
  const r = await fetch(base + p, {
    method: o.body || o.form ? "POST" : "GET", redirect: "manual",
    headers: { ...(o.form ? { "Content-Type": "application/x-www-form-urlencoded" } : { "Content-Type": "application/json" }), ...(o.tok ? { Authorization: `Bearer ${o.tok}` } : {}), ...(o.admin ? { "X-Admin-Token": "admin-secret-123" } : {}) },
    body: o.form ?? (o.body ? JSON.stringify(o.body) : undefined),
  });
  const text = await r.text();
  let j: any = null; try { j = JSON.parse(text); } catch { /* html */ }
  return { s: r.status, j, text };
};
const ok = (c: boolean, m: string) => { console.log(c ? "✓" : "✗", m); if (!c) process.exitCode = 1; };
const wait = async (tok: string, id: string) => { for (;;) { await new Promise((r) => setTimeout(r, 50)); const r = await call(`/api/jobs/${id}`, { tok }); if (r.j.status !== "running") return r; } };
const gen = async (tok: string, body: Record<string, unknown>) => {
  const r = await call("/api/jobs/generate", { tok, body: { notes: "2 katlı ev, 3 yatak odası", ...body } });
  return r.s === 200 ? wait(tok, r.j.id) : r;
};
const BILL = { type: "bireysel", name: "Mehmet Ev Sahibi", phone: "0532 111 22 33", city: "Kocaeli", address: "Örnek Mah. 1. Sok. No 5 İzmit" };

(async () => {
  // yapılandırma: abonelik planları ve paketler ayrı
  let r = await call("/api/public/config");
  ok(r.j.plans.every((p: any) => !p.oneTime) && r.j.packages.length === 1 && r.j.packages[0].oneTime && r.j.packages[0].priceTry === 4990, "paketler planlardan ayrı listeleniyor");

  r = await call("/api/auth/register", { body: { email: "ev@sahibi.com", password: "parola1234", name: "Mehmet", office: "yok sayılır", kind: "bireysel", acceptTerms: true } });
  ok(r.s === 200 && r.j.me.kind === "bireysel" && r.j.me.office === "" && r.j.me.status === "trial", "bireysel hesap açıldı (deneme)");
  const tok = r.j.token;

  // abonelik uç noktası paketi kabul etmez, paket uç noktası planı kabul etmez
  await call("/api/admin/settings", { admin: true, body: { values: { IYZICO_API_KEY: KEYS.apiKey, IYZICO_SECRET_KEY: KEYS.secretKey, IYZICO_MERCHANT_ID: KEYS.merchantId, IYZICO_SANDBOX: "1" } } });
  r = await call("/api/billing/checkout", { tok, body: { plan: "bireysel", accept: true, billing: BILL } });
  ok(r.s === 400, "aylık abonelik formu paketi kabul etmiyor");
  r = await call("/api/billing/purchase", { tok, body: { plan: "profesyonel", accept: true, billing: BILL } });
  ok(r.s === 400, "paket formu aylık planı kabul etmiyor");
  r = await call("/api/billing/purchase", { tok, body: { plan: "bireysel", accept: false, billing: BILL } });
  ok(r.s === 400, "sözleşme onayı zorunlu");

  // başarısız ödeme
  payStatus = "FAILURE";
  r = await call("/api/billing/purchase", { tok, body: { plan: "bireysel", accept: true, billing: BILL } });
  ok(r.s === 200 && /\/odeme\//.test(r.j.url), "ödeme sayfası hazır");
  let id = r.j.id;
  let page = await call(`/odeme/${id}`);
  ok(/Tek seferlik ödeme/.test(page.text) && /4\.990 TL/.test(page.text) && /iyzico-odeme/.test(page.text), "ödeme sayfası tek seferlik tutarı gösteriyor");
  ok(lastInit.price === "4990.00" && lastInit.basketItems[0].itemType === "VIRTUAL" && lastInit.buyer.gsmNumber === "+905321112233" && lastInit.basketId === id, "iyzico'ya doğru istek gitti");
  await call(`/api/billing/iyzico/callback/${id}`, { form: `token=sahte` });
  r = await call(`/api/billing/checkout/${id}`, { tok });
  ok(r.j.status === "failed", "başarısız ödemede paket açılmadı");
  ok((await call("/api/me", { tok })).j.status === "trial", "hesap hâlâ deneme");

  // eksik tutar
  payStatus = "SUCCESS"; paidPrice = 10;
  r = await call("/api/billing/purchase", { tok, body: { plan: "bireysel", accept: true, billing: BILL } });
  await call(`/api/billing/iyzico/callback/${r.j.id}`, { form: `token=x` });
  ok((await call(`/api/billing/checkout/${r.j.id}`, { tok })).j.status === "failed", "eksik tutarlı ödeme reddedildi");

  // başarılı ödeme
  paidPrice = 4990;
  r = await call("/api/billing/purchase", { tok, body: { plan: "bireysel", accept: true, billing: BILL } });
  id = r.j.id;
  const cb = await call(`/api/billing/iyzico/callback/${id}`, { form: `token=baskasinin-belirteci` });
  ok(cb.s === 303, "dönüş sonuç sayfasına yönlendiriyor");
  r = await call(`/api/billing/checkout/${id}`, { tok });
  ok(r.j.status === "done" && /11 tasarım/.test(r.j.message), "paket açıldı: " + r.j.message);
  // aynı dönüş ikinci kez gelirse çift kayıt olmaz
  await call(`/api/billing/iyzico/callback/${id}`, { form: `token=x` });
  let me = (await call("/api/me", { tok })).j;
  ok(me.status === "active" && me.plan.id === "bireysel" && me.plan.oneTime && me.limits.generate === 11 && me.limits.render === 20, "haklar: 11 tasarım/revize, 20 render");
  ok(Math.abs(me.until - Date.now() - 90 * DAY) < 60_000 && me.periodEnd === me.until, "90 gün geçerli, tek dönem");
  const pays = db.prepare("SELECT * FROM payments WHERE user_id=?").all(me.id) as any[];
  ok(pays.length === 1 && pays[0].amount_try === 4990 && pays[0].provider === "iyzico", "tek ödeme kaydı");

  // yeni proje sınırı: 2 yeni proje, sonrası yalnız revize
  let w = await gen(tok, {});
  ok(w.j.status === "done", "ilk tasarım");
  w = await gen(tok, { previous: SAMPLE_PROGRAM });
  ok(w.j.status === "done", "notlarla güncelleme (revize)");
  w = await gen(tok, {});
  ok(w.j.status === "done", "bir kez baştan başlama");
  r = await call("/api/jobs/generate", { tok, body: { notes: "başka bir arsa, apartman" } });
  ok(r.s === 402 && r.j.code === "package_projects", "üçüncü yeni proje reddedildi: " + r.j.error);
  w = await gen(tok, { revision: "salonu büyüt", previous: SAMPLE_PROGRAM });
  ok(w.j.status === "done" && w.j.me.used.generate === 4, "düzeltme hâlâ yapılabiliyor");

  // render'lı video pakette açık
  r = await call("/api/render-video", { tok });
  ok(r.s === 200 && r.j.planOk === true, "render'lı video pakette açık");

  // haklar bitince paket mesajı
  db.prepare("INSERT INTO usage (user_id,kind,at,ok) VALUES (?,?,?,1),(?,?,?,1),(?,?,?,1),(?,?,?,1),(?,?,?,1),(?,?,?,1),(?,?,?,1)").run(...Array.from({ length: 7 }, () => [me.id, "generate", Date.now()]).flat());
  r = await call("/api/jobs/generate", { tok, body: { revision: "x", previous: SAMPLE_PROGRAM, notes: "x" } });
  ok(r.s === 402 && /Paketinizdeki 11/.test(r.j.error), "haklar bitti: " + r.j.error);

  // yönetici: havale ile paket açma
  r = await call("/api/auth/register", { body: { email: "ev2@sahibi.com", password: "parola1234", kind: "bireysel", acceptTerms: true } });
  const tok2 = r.j.token, id2 = r.j.me.id;
  r = await call(`/api/admin/users/${id2}/activate`, { admin: true, body: { plan: "bireysel", months: 1 } });
  ok(r.s === 200 && r.j.planId === "bireysel" && r.j.kind === "bireysel" && r.j.limits.generate === 11, "havale ile paket açıldı");
  const p2 = db.prepare("SELECT * FROM payments WHERE user_id=?").get(id2) as any;
  ok(p2.amount_try === 4990 && p2.months === 0, "havale ödemesi paket fiyatıyla kaydedildi");
  me = (await call("/api/me", { tok: tok2 })).j;
  ok(me.plan.oneTime === true, "abone paketini görüyor");

  // panelden paket fiyatı değişir; plan kimliğiyle çakışma reddedilir
  const pk = (await call("/api/admin/settings", { admin: true })).j.packages;
  r = await call("/api/admin/settings", { admin: true, body: { values: { PACKAGES_JSON: JSON.stringify([{ ...pk[0], id: "profesyonel" }]) } } });
  ok(r.s === 400, "paket kimliği plan kimliğiyle çakışamaz");
  r = await call("/api/admin/settings", { admin: true, body: { values: { PACKAGES_JSON: JSON.stringify([{ ...pk[0], priceTry: 5990, generate: 16 }]) } } });
  ok(r.s === 200 && r.j.packages[0].priceTry === 5990, "panelden paket fiyatı değişti");
  ok((await call("/api/me", { tok: tok2 })).j.limits.generate === 16, "hak değişikliği mevcut pakete yansıdı");
  r = await call("/api/admin/settings", { admin: true, body: { values: { PACKAGES_JSON: "[]" } } });
  ok((await call("/api/public/config")).j.packages.length === 0, "boş liste: paket satışı kapalı");

  srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
})();
