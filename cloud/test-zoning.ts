// İmar durumu belgesi okuma API testi: npm run test:cloud
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDB } from "./db";
import { createCloudApp } from "./server";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-imar-"));
const db = openDB(dir);
let lastReq: any = null;
const fake = () => ({
  beta: {
    messages: {
      create: async (req: unknown) => {
        lastReq = req;
        return {
          model: "claude-test", usage: { input_tokens: 1500, output_tokens: 300 }, stop_reason: "tool_use",
          content: [{ type: "tool_use", id: "t1", name: "imar_durumu", input: { isZoningDoc: true, il: "Kocaeli", ilce: "İzmit", ada: "1203", parsel: "7", taks: "%30", kaks: "0,90", hmax: 9.5, frontSetback: 5, planNotes: ["Bodrum iskân edilemez"], unreadable: ["yan bahçe"] } }],
        };
      },
    },
  },
}) as never;
const app = createCloudApp({ db, anthropicKey: "x", adminToken: "admin-secret-123", payment: { bank: "", holder: "", iban: "", email: "", whatsapp: "", company: "", address: "" }, claudeClient: fake });
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const call = async (p: string, o: { body?: unknown; tok?: string } = {}) => {
  const r = await fetch(base + p, { method: o.body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(o.tok ? { Authorization: `Bearer ${o.tok}` } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) as any };
};
const ok = (c: boolean, m: string) => { console.log(c ? "✓" : "✗", "imar belgesi:", m); if (!c) process.exitCode = 1; };

(async () => {
  const tok = (await call("/api/auth/register", { body: { email: "imar@ofis.com", password: "parola1234", acceptTerms: true, office: "Deneme" } })).j.token as string;
  const file = { mediaType: "image/jpeg", data: Buffer.from("sahte-jpeg").toString("base64") };
  ok((await call("/api/read-zoning", { body: { files: [file] } })).s === 401, "girişsiz okunamaz");
  ok((await call("/api/read-zoning", { body: { files: [] }, tok })).s === 400, "dosyasız istek reddedilir");
  ok((await call("/api/read-zoning", { body: { files: [{ mediaType: "text/html", data: "x" }] }, tok })).s === 400, "desteklenmeyen dosya türü reddedilir");
  const r = await call("/api/read-zoning", { body: { files: [file, { mediaType: "application/pdf", data: "JVBERi0=" }] }, tok });
  ok(r.s === 200 && r.j.ada === "1203" && r.j.taks === 0.3 && r.j.kaks === 0.9 && r.j.sideSetback === null, `okunan değerler sayıya çevrildi (TAKS %30 → ${r.j?.taks}, KAKS 0,90 → ${r.j?.kaks})`);
  const types = (lastReq?.messages?.[0]?.content ?? []).map((c: { type: string }) => c.type);
  ok(types.includes("image") && types.includes("document"), "fotoğraf ve PDF modele gidiyor");
  const u = db.prepare("SELECT kind, ok, cost_usd FROM usage WHERE kind='read_zoning'").all() as { ok: number; cost_usd: number }[];
  ok(u.length === 1 && u[0].ok === 1 && u[0].cost_usd > 0, "kullanım ve maliyet kaydı");
  const me = (await call("/api/me", { tok })).j;
  ok(me.used.generate === 0, "proje üretim hakkından düşmez");
  srv.close();
})();
