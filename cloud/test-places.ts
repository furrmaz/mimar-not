// Google Places müşteri bulma testi: anahtar ayardan okunur, sayfalama, il süzgeci, önbellek, yönetici dışına kapalı.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDB } from "./db";
import { createCloudApp } from "./server";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-places-"));
const db = openDB(dir);
let calls = 0; let lastKey = ""; let lastMask = ""; let lastBody: any = null;
const place = (i: number, city: string) => ({ id: `p${i}`, displayName: { text: `Ofis ${i}` }, formattedAddress: `Cad. No:${i}, 41000 İzmit/${city}, Türkiye`, nationalPhoneNumber: "0532 111 22 33", websiteUri: "https://ornek.com", rating: 4.5, userRatingCount: 12, googleMapsUri: `https://maps.google.com/?cid=${i}`, businessStatus: i === 3 ? "CLOSED_PERMANENTLY" : "OPERATIONAL" });
const gFetch: typeof fetch = async (url, init) => {
  const u = String(url);
  if (!u.includes("places:searchText")) return new Response("", { status: 404 });
  calls++;
  const h = init?.headers as Record<string, string>;
  lastKey = h["X-Goog-Api-Key"]; lastMask = h["X-Goog-FieldMask"]; lastBody = JSON.parse(String(init?.body));
  if (lastKey === "bad") return Response.json({ error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } }, { status: 400 });
  if (!lastBody.pageToken) return Response.json({ places: Array.from({ length: 20 }, (_, i) => place(i, i === 5 ? "İstanbul" : "Kocaeli")), nextPageToken: "t2" });
  return Response.json({ places: [place(100, "Kocaeli")] });
};
const app = createCloudApp({ db, anthropicKey: "x", adminToken: "admin-secret-123", payment: { bank: "", holder: "", iban: "", email: "", whatsapp: "", company: "", address: "" }, renderFetch: gFetch, placesApi: "http://g.test/v1" });
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const call = async (p: string, o: { body?: unknown; tok?: string; admin?: boolean } = {}) => {
  const r = await fetch(base + p, { method: o.body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(o.tok ? { Authorization: `Bearer ${o.tok}` } : {}), ...(o.admin ? { "X-Admin-Token": "admin-secret-123" } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) as any };
};
const ok = (c: boolean, m: string) => { console.log(c ? "✓" : "✗", "places:", m); if (!c) process.exitCode = 1; };

(async () => {
  const q = { sector: "Mimarlık ofisi", il: "Kocaeli", ilce: "İzmit", max: 60 };
  ok((await call("/api/admin/places/search", { body: q })).s === 401, "yönetici olmadan arama kapalı");
  const tok = (await call("/api/auth/register", { body: { email: "p@test.com", password: "parola1234", acceptTerms: true } })).j.token as string;
  ok((await call("/api/admin/places/search", { tok, body: q })).s === 401, "abone arama yapamaz");
  const meta = (await call("/api/admin/places/meta", { admin: true })).j;
  ok(meta.iller.length === 81 && meta.hasKey === false, "81 il listesi, anahtar yok");
  const nokey = await call("/api/admin/places/search", { admin: true, body: q });
  ok(nokey.s === 400 && /anahtar/.test(nokey.j.error) && calls === 0, "anahtar yokken Google çağrılmaz");
  ok((await call("/api/admin/settings/test", { admin: true, body: { kind: "places", key: "bad" } })).j.error === "Google Places anahtarı geçersiz.", "geçersiz anahtar Türkçe mesajla döner");
  ok((await call("/api/admin/settings/test", { admin: true, body: { kind: "places", key: "good" } })).j.ok === true && lastMask === "places.id", "deneme yalnız ücretsiz kimlik alanını ister");
  await call("/api/admin/settings", { admin: true, body: { values: { GOOGLE_PLACES_API_KEY: "AIzaTEST123456" } } });
  const set = (await call("/api/admin/settings", { admin: true })).j;
  ok(set.hasPlaces === true && !JSON.stringify(set).includes("AIzaTEST123456"), "anahtar panele maskeli gelir");
  calls = 0;
  const r = await call("/api/admin/places/search", { admin: true, body: q });
  ok(r.s === 200 && calls === 2 && lastKey === "AIzaTEST123456", "iki sayfa çekildi, kayıtlı anahtar kullanıldı");
  ok(lastBody.textQuery === "Mimarlık ofisi İzmit Kocaeli" && lastBody.regionCode === "TR" && lastBody.languageCode === "tr", "sorgu sektör + ilçe + il");
  ok(r.j.leads.length === 19 && r.j.dropped === 2, "kapalı ve başka ildeki işletme elendi");
  ok(r.j.leads[0].phone === "0532 111 22 33" && r.j.leads[0].mapsUrl, "telefon ve harita bağlantısı var");
  const again = await call("/api/admin/places/search", { admin: true, body: q });
  ok(again.j.cached === true && calls === 2, "aynı arama 24 saat önbellekten (ücretsiz)");
  ok(again.j.usage.monthRequests === 2 && again.j.usage.monthSearches === 1, "aylık istek sayısı tutulur");
  const loose = await call("/api/admin/places/search", { admin: true, body: { ...q, strict: false } });
  ok(loose.j.leads.length === 20, "il süzgeci kapatılabilir");
  srv.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true });
})();
