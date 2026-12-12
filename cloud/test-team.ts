// Ofis ekibi ve ortak proje sürümleri API testi: npm run test:cloud
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDB } from "./db";
import { createCloudApp } from "./server";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-ekip-"));
const db = openDB(dir);
const app = createCloudApp({ db, anthropicKey: "x", adminToken: "admin-secret-123", filesDir: path.join(dir, "files"), payment: { bank: "", holder: "", iban: "", email: "", whatsapp: "", company: "", address: "" } });
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const call = async (p: string, o: { body?: unknown; tok?: string; method?: string } = {}) => {
  const r = await fetch(base + p, { method: o.method ?? (o.body ? "POST" : "GET"), headers: { "Content-Type": "application/json", ...(o.tok ? { Authorization: `Bearer ${o.tok}` } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) as any };
};
const ok = (c: boolean, m: string) => { console.log(c ? "✓" : "✗", "ekip:", m); if (!c) process.exitCode = 1; };
const file = (title: string, rooms: number) => ({ format: "mimarnot", version: 1, title, notes: "", program: { projectName: title, floors: [{ level: 0, rooms: Array.from({ length: rooms }, (_, i) => ({ name: `Oda ${i}` })) }], footprint: { width: 10, depth: 8 } }, savedAt: new Date().toISOString() });

(async () => {
  const reg = async (email: string, name: string) => (await call("/api/auth/register", { body: { email, password: "parola1234", acceptTerms: true, office: "Deneme Mimarlık", name } })).j.token as string;
  const a = await reg("a@ekip.com", "Ayşe");
  const b = await reg("b@ekip.com", "Burak");
  const c = await reg("c@ekip.com", "Cem");
  const d = await reg("d@ekip.com", "Deniz");
  ok((await call("/api/team", { tok: a })).j.team === null, "başta ekip yok");
  ok((await call("/api/team/projects", { tok: a })).s === 404, "ekipsiz ortak proje listesi 404");
  const t = await call("/api/team", { body: { name: "Deneme Mimarlık" }, tok: a });
  ok(t.s === 200 && t.j.team.role === "sahip" && t.j.team.seats === 3, "denemede 3 kişilik ekip kurulur");
  ok((await call("/api/team/invite", { body: { email: "yanlis" }, tok: a })).s === 400, "geçersiz e-posta reddedilir");
  ok((await call("/api/team/invite", { body: { email: "B@ekip.com" }, tok: a })).j.registered === true, "kayıtlı hesap davet edilir");
  ok((await call("/api/team/invite", { body: { email: "c@ekip.com" }, tok: b })).s === 404, "ekipte olmayan davet gönderemez");
  const pend = await call("/api/team", { tok: b });
  ok(pend.j.pending.length === 1 && pend.j.pending[0].team === "Deneme Mimarlık", "davet edilen bekleyen daveti görür");
  ok((await call(`/api/team/invites/${pend.j.pending[0].id}/accept`, { body: {}, tok: c })).s === 404, "başkasının davetini kabul edemez");
  const acc = await call(`/api/team/invites/${pend.j.pending[0].id}/accept`, { body: {}, tok: b });
  ok(acc.s === 200 && acc.j.team.members.length === 2 && acc.j.team.role === "uye", "davet kabul edilir");
  await call("/api/team/invite", { body: { email: "c@ekip.com" }, tok: a });
  ok((await call("/api/team/invite", { body: { email: "d@ekip.com" }, tok: a })).j?.code === "seats", "kişi sınırı (bekleyen davet dahil) aşılamaz");

  // ortak proje ve sürümler
  ok((await call("/api/team/projects", { body: { data: { x: 1 } }, tok: a })).s === 400, "geçersiz proje dosyası reddedilir");
  const p = await call("/api/team/projects", { body: { data: file("Yılmaz Villası", 3), title: "Yılmaz Villası", label: "Avan 1" }, tok: a });
  ok(p.s === 200 && p.j.head === 1, "ortak proje ilk sürümle oluşur");
  const id = p.j.id as string;
  const list = await call("/api/team/projects", { tok: b });
  ok(list.j.projects.length === 1 && list.j.projects[0].createdByName === "Ayşe", "üye ortak projeyi görür");
  const v1 = await call(`/api/team/projects/${id}/versions/1`, { tok: b });
  ok(v1.j.data.program.projectName === "Yılmaz Villası", "üye sürümü indirir");
  const s2 = await call(`/api/team/projects/${id}/versions`, { body: { data: file("Yılmaz Villası", 4), base: 1, label: "Salon büyüdü" }, tok: b });
  ok(s2.s === 200 && s2.j.head === 2, "üye yeni sürüm kaydeder");
  const conflict = await call(`/api/team/projects/${id}/versions`, { body: { data: file("Yılmaz Villası", 5), base: 1, label: "Ayşe'nin değişikliği" }, tok: a });
  ok(conflict.s === 409 && conflict.j.code === "conflict" && conflict.j.last.author === "Burak", "eski sürüm üstüne kayıt çakışma uyarısı verir");
  const forced = await call(`/api/team/projects/${id}/versions`, { body: { data: file("Yılmaz Villası", 5), base: 1, force: true, label: "Ayşe'nin değişikliği" }, tok: a });
  ok(forced.j.head === 3, "çakışmada yine de kaydedilince yeni sürüm eklenir, eskiler kalır");
  const meta = await call(`/api/team/projects/${id}`, { tok: a });
  ok(meta.j.versions.length === 3 && meta.j.versions[0].author === "Ayşe" && meta.j.versions[1].label === "Salon büyüdü" && meta.j.versions[0].data === undefined, "sürüm listesi yazarlarıyla gelir (veri olmadan)");
  ok((await call(`/api/team/projects/${id}`, { tok: d })).s === 404, "ekip dışı proje göremez");
  ok((await call(`/api/team/projects/${id}`, { tok: b, method: "DELETE" })).s === 403, "üye başkasının projesini silemez");

  // üye ayrılır, sahip ekibi kapatır
  const me = (await call("/api/me", { tok: b })).j.id;
  ok((await call(`/api/team/members/${me}`, { tok: b, method: "DELETE" })).j.team === null, "üye ekipten ayrılır");
  ok((await call(`/api/team/projects/${id}`, { tok: b })).s === 404, "ayrılan üye ortak projeyi göremez");
  const aid = (await call("/api/me", { tok: a })).j.id;
  ok((await call(`/api/team/members/${aid}`, { tok: a, method: "DELETE" })).j.deleted === true, "sahip ayrılınca ekip kapanır");
  ok((db.prepare("SELECT COUNT(*) AS n FROM team_versions").get() as { n: number }).n === 0, "ekip kapanınca sürümler silinir");
  srv.close();
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
})();
