// Görüşme kaydı → metin testi: Groq'a doğru istek, OpenAI yedeği, kota, abone hata mesajı, yönetim uyarısı.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { openDB } from "./db";
import { createCloudApp } from "./server";
import { cleanTranscript } from "../src/shared/stt";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-stt-"));
const db = openDB(dir);
let groqOk = true;
const seen: { path: string; auth: string; body: string }[] = [];
// sahte Groq / OpenAI sunucusu
const fake = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const body = Buffer.concat(chunks).toString("latin1");
    seen.push({ path: req.url ?? "", auth: String(req.headers.authorization ?? ""), body });
    res.setHeader("Content-Type", "application/json");
    if (req.url?.startsWith("/groq") && !groqOk) { res.statusCode = 401; res.end(JSON.stringify({ error: { message: "Invalid API Key" } })); return; }
    if (req.url?.endsWith("/models")) { res.end(JSON.stringify({ data: [] })); return; }
    res.end(JSON.stringify({ text: req.url?.startsWith("/openai") ? "Yedek servis metni." : "Üç yatak odalı, bahçeye bakan salon istiyoruz. Altyazı M.K." }));
  });
}).listen(0);
const fport = (fake.address() as { port: number }).port;
process.env.GROQ_API_KEY = "gsk_test";
const app = createCloudApp({
  db, anthropicKey: "x", adminToken: "admin-secret-123",
  payment: { bank: "", holder: "", iban: "", email: "", whatsapp: "", company: "", address: "" },
  sttApi: { groq: `http://127.0.0.1:${fport}/groq`, openai: `http://127.0.0.1:${fport}/openai` },
});
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const call = async (p: string, o: { body?: unknown; tok?: string; admin?: boolean } = {}) => {
  const r = await fetch(base + p, { method: o.body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(o.tok ? { Authorization: `Bearer ${o.tok}` } : {}), ...(o.admin ? { "X-Admin-Token": "admin-secret-123" } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) as any };
};
const audio = async (tok: string | undefined, sec = 60, size = 5000) => {
  const r = await fetch(`${base}/api/transcribe?sec=${sec}&prev=${encodeURIComponent("önceki cümle")}`, { method: "POST", headers: { "Content-Type": "audio/webm;codecs=opus", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: new Uint8Array(size).fill(7) });
  return { s: r.status, j: await r.json().catch(() => null) as any };
};
const ok = (c: boolean, m: string) => { console.log(c ? "✓" : "✗", "ses:", m); if (!c) process.exitCode = 1; };

(async () => {
  ok(cleanTranscript("Salon geniş olsun. Altyazı M.K.") === "Salon geniş olsun.", "Whisper altyazı imzası temizlenir");
  ok(cleanTranscript("Bir. Mutfak açık olsun. Mutfak açık olsun. Mutfak açık olsun.") === "Bir. Mutfak açık olsun.", "tekrar eden cümle tekilleşir");
  ok((await audio(undefined)).s === 401, "girişsiz kayıt gönderilemez");
  const tok = (await call("/api/auth/register", { body: { email: "s@test.com", password: "parola1234", acceptTerms: true } })).j.token as string;
  const info = (await call("/api/transcribe", { tok })).j;
  ok(info.available === true && info.limitMin === 120, "deneme hesabında 120 dk ses hakkı");
  const a = await audio(tok);
  ok(a.s === 200 && a.j.text === "Üç yatak odalı, bahçeye bakan salon istiyoruz.", "Groq metni döner, temizlenir");
  const g = seen.find((x) => x.path === "/groq/audio/transcriptions")!;
  ok(Boolean(g) && g.auth === "Bearer gsk_test", "Groq'a sunucu anahtarıyla gider");
  ok(/whisper-large-v3-turbo/.test(g.body) && /name="language"\r\n\r\ntr/.test(g.body) && /kayit\.webm/.test(g.body), "model, dil=tr ve dosya adı doğru");
  ok(/önceki cümle/.test(Buffer.from(g.body, "latin1").toString("utf8")), "önceki metin bağlam olarak gider");
  const me = (await call("/api/me", { tok })).j;
  ok(me.used.generate === 0, "ses çevirisi üretim hakkından düşmez");
  ok((await call("/api/transcribe", { tok })).j.usedMin === 1, "kullanılan dakika sayılır");
  // kota
  for (let i = 0; i < 7; i++) await audio(tok, 900);
  const q = await audio(tok, 900);
  ok(q.s === 402 && /ses kaydı hakkınız doldu/.test(q.j.error), "aylık dakika sınırı aşılınca durur");
  // Groq anahtarı reddedilirse: OpenAI yoksa aboneye ayrıntı gösterilmez, yönetim panelinde uyarı
  db.prepare("DELETE FROM usage").run();
  groqOk = false;
  const bad = await audio(tok);
  ok(bad.s === 503 && !/Groq|anahtar|API|Ayarlar/i.test(bad.j.error) && /cihazınızda/.test(bad.j.error), "abone servis / anahtar ayrıntısı görmez");
  const set = (await call("/api/admin/settings", { admin: true })).j;
  ok(set.sttAlert && /Groq/.test(set.sttAlert.message) && set.hasStt === true, "yönetim panelinde ses uyarısı görünür");
  ok(set.items.some((i: any) => i.key === "GROQ_API_KEY" && i.secret), "Groq anahtarı panelde maskeli ayar");
  // OpenAI yedeği
  await call("/api/admin/settings", { admin: true, body: { values: { OPENAI_API_KEY: "sk-test" } } });
  const fb = await audio(tok);
  ok(fb.s === 200 && fb.j.text === "Yedek servis metni.", "Groq çalışmazsa OpenAI yedeği kullanılır");
  ok(seen.some((x) => x.path === "/openai/audio/transcriptions" && /gpt-4o-mini-transcribe/.test(x.body)), "yedek model gpt-4o-mini-transcribe");
  groqOk = true;
  const t = await call("/api/admin/settings/test", { admin: true, body: { kind: "stt" } });
  ok(t.j?.ok === true && (await call("/api/admin/settings", { admin: true })).j.sttAlert === null, "deneme geçince uyarı kalkar");
  srv.close(); fake.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true });
})();
