// Render'lı tanıtım videosu: kareler Qwen ile, klipler Kling 3.0 (ilk + son kare) ile üretilir;
// video VIDEO_RENDER_CREDITS kadar render hakkı düşer, yetmezse başlamaz, hesap hatasında aboneye ayar söylenmez.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDB } from "./db";
import { createCloudApp } from "./server";
import { SAMPLE_PROGRAM } from "../src/sample";
import { estimateVideoCost } from "../src/shared/videorender";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mn-video-"));
const db = openDB(dir);
let valid = true;
const posts: { path: string; body: any }[] = [];
let n = 0;
const API = "https://hf.test";
const hfFetch: typeof fetch = async (url, init) => {
  const u = String(url);
  const method = init?.method ?? "GET";
  if (u.endsWith("/files/generate-upload-url")) {
    if (!valid) return Response.json({ detail: "Invalid credentials" }, { status: 401 });
    const id = ++n;
    return Response.json({ public_url: `https://cdn.test/up${id}.jpg`, upload_url: `https://up.test/${id}` });
  }
  if (u.startsWith("https://up.test/")) return new Response("", { status: 200 });
  if (u.startsWith(API) && method === "POST") {
    const body = JSON.parse(String(init?.body ?? "{}"));
    posts.push({ path: u.slice(API.length), body });
    const id = ++n;
    return Response.json({ status: "queued", request_id: `r${id}`, status_url: `${API}/requests/r${id}/status${u.includes("kling") ? "?v=1" : ""}` });
  }
  if (u.includes("/requests/") && u.includes("/status")) {
    const id = u.split("/requests/")[1].split("/")[0];
    return u.includes("?v=1")
      ? Response.json({ status: "completed", video: { url: `https://cdn.test/${id}.mp4` } })
      : Response.json({ status: "completed", images: [{ url: `https://cdn.test/${id}.png` }] });
  }
  if (u.endsWith(".mp4")) return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), { headers: { "content-type": "video/mp4" } });
  return new Response("not found", { status: 404 });
};
const app = createCloudApp({
  db, anthropicKey: "x", adminToken: "admin-secret-123", payment: { bank: "", holder: "", iban: "", email: "", whatsapp: "", company: "", address: "" },
  higgsfield: { keyId: "k", secret: "s" }, renderFetch: hfFetch, higgsfieldApi: API, renderWait: async () => {},
});
const srv = app.listen(0);
const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
const call = async (p: string, o: { body?: unknown; tok?: string; admin?: boolean } = {}) => {
  const r = await fetch(base + p, { method: o.body ? "POST" : "GET", headers: { "Content-Type": "application/json", ...(o.tok ? { Authorization: `Bearer ${o.tok}` } : {}), ...(o.admin ? { "X-Admin-Token": "admin-secret-123" } : {}) }, body: o.body ? JSON.stringify(o.body) : undefined });
  return { s: r.status, j: await r.json().catch(() => null) as any };
};
const ok = (c: boolean, m: string) => { console.log(c ? "✓" : "✗", "render'lı video:", m); if (!c) process.exitCode = 1; };
const wait = async (tok: string, id: string) => { for (;;) { await new Promise((r) => setTimeout(r, 50)); const st = (await call(`/api/jobs/${id}`, { tok })).j; if (st.status !== "running") return st; } };

const img = "data:image/jpeg;base64,AAAA";
const shot = (id: string, inside = false, ambience = "gunduz") => ({ id, dur: id === "giris" ? 5 : 4, inside, ambience, start: img, end: img, room: inside ? { name: "living room", type: "salon", area: 30 } : undefined });

(async () => {
  ok(Math.abs(estimateVideoCost([5, 4, 4, 3.6, 3.6, 4.2, 4.5]) - (14 * 0.04 + 30 * 0.0714)) < 1e-9, "maliyet tahmini: 14 kare + 30 sn klip ≈ 2,7 $");
  await call("/api/admin/settings", { admin: true, body: { values: { TRIAL_RENDER: "12", VIDEO_RENDER_CREDITS: "10" } } });
  const tok = (await call("/api/auth/register", { body: { email: "v@test.com", password: "parola1234", acceptTerms: true } })).j.token as string;
  let info = (await call("/api/render-video", { tok })).j;
  ok(info.planOk === false && /Profesyonel, Ofis ve Ev Tasarım Paketi/.test(info.plans), "denemede kapalı, hangi planlarda olduğu söylenir");
  const denied = await call("/api/jobs/render-video", { tok, body: { program: SAMPLE_PROGRAM, aspect: "9:16", shots: [shot("giris")] } });
  ok(denied.s === 403 && denied.j.code === "plan" && posts.length === 0, "deneme kullanıcısı başlatamaz, ücret doğmaz");
  await call("/api/admin/settings", { admin: true, body: { values: { VIDEO_PLANS: "profesyonel,ofis" } } });
  const uid = (await call("/api/me", { tok })).j.id;
  ok((await call(`/api/admin/users/${uid}/activate`, { admin: true, body: { plan: "baslangic", months: 1 } })).s === 200, "Başlangıç planı");
  ok((await call("/api/render-video", { tok })).j.planOk === false, "Başlangıç planında kapalı");
  await call(`/api/admin/users/${uid}/activate`, { admin: true, body: { plan: "profesyonel", months: 1 } });
  info = (await call("/api/render-video", { tok })).j;
  ok(info.planOk === true && info.available === true && info.credits === 10 && info.left === 40, "Profesyonel: açık, 10 hak, 40 kalan");

  const shots = [shot("giris"), shot("on"), shot("oda-0-r1", true), shot("kapanis", false, "gece")];
  const start = await call("/api/jobs/render-video", { tok, body: { program: SAMPLE_PROGRAM, aspect: "9:16", shots } });
  ok(start.s === 200 && start.j.id, "iş başladı");
  const st = await wait(tok, start.j.id);
  ok(st.status === "done" && st.result.clips.length === 4 && st.result.clips.every((c: any) => c.data.startsWith("data:video/mp4;base64,")), "4 klip MP4 olarak döner");
  const qwen = posts.filter((p) => p.path === "/alibaba/qwen-image-3/edit");
  const kling = posts.filter((p) => p.path === "/kling-video/v3.0/std/image-to-video");
  ok(qwen.length === 8 && kling.length === 4, "her çekim 2 kare + 1 klip");
  ok(qwen.every((p) => p.body.aspect_ratio === "9:16"), "kareler istenen oranda");
  ok(kling.every((p) => p.body.last_image_url && p.body.image_url && p.body.sound === "off" && p.body.duration >= 3 && p.body.duration <= 15), "klip: ilk + son kare, sessiz, 3–15 sn");
  ok(qwen.filter((p) => p.body.image_urls.length === 2).length >= 6, "kareler ana kareye / çekimin ilk karesine bakar (tutarlılık)");
  ok(qwen.some((p) => /blue-hour night/.test(p.body.prompt)) && qwen.some((p) => /interior/.test(p.body.prompt)), "gece ve iç mekân talimatı");
  let me = (await call("/api/me", { tok })).j;
  ok(me.used.render === 10, "video 10 render hakkı düşer");

  const again = await call("/api/jobs/render-video", { tok, body: { program: SAMPLE_PROGRAM, aspect: "9:16", shots } });
  ok(again.s === 200, "hak varken ikinci video başlar");
  await wait(tok, again.j.id);
  await call("/api/admin/settings", { admin: true, body: { values: { VIDEO_RENDER_CREDITS: "25" } } });
  const over = await call("/api/jobs/render-video", { tok, body: { program: SAMPLE_PROGRAM, aspect: "9:16", shots } });
  ok(over.s === 402 && /25 render hakkı/.test(over.j.error) && /20 hakkınız/.test(over.j.error), "hak yetmezse başlamaz, kalan hak söylenir");

  // hesap hatası: aboneye ayar / anahtar söylenmez, hak düşmez
  await call("/api/admin/settings", { admin: true, body: { values: { VIDEO_RENDER_CREDITS: "1" } } });
  valid = false;
  const bad = await call("/api/jobs/render-video", { tok, body: { program: SAMPLE_PROGRAM, aspect: "16:9", shots } });
  const bst = await wait(tok, bad.j.id);
  ok(bst.status === "error" && !/Ayarlar|Key ID|Secret|Higgsfield|anahtar/.test(bst.error) && /hakkınız düşmedi/.test(bst.error), "abone anahtar / servis adı görmez");
  me = (await call("/api/me", { tok })).j;
  ok(me.used.render === 20, "başarısız video haktan düşmez");
  ok((await call("/api/admin/settings", { admin: true })).j.renderAlert, "yönetim panelinde uyarı");
  srv.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true });
})();
