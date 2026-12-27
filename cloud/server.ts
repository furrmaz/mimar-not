// Planhane Bulut sunucusu: hesaplar, abonelik/kota, Claude ve Higgsfield çağrıları (bizim anahtarlarımızla),
// yönetim paneli API'si. Uzun süren işler arka planda çalışır; istemci iş durumunu sorgular
// (barındırma sağlayıcılarının istek zaman aşımına ve mobil bağlantı kopmalarına dayanıklı).
import express, { type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { DB, UserRow } from "./db";
import { claudeCost, entitlement, loadAllPlans, loadPackages, loadPlans, loadTrial, packageMs, parsePlans, planSeats, setConfigSource, type Plan } from "./plans";
import { generateWithClaude, GenerateError, DEFAULT_MODEL, type GenerateRequest } from "../src/shared/generate";
import { renderWithHiggsfield, testHiggsfield, normalizeHiggsfieldKeys, HiggsfieldAccountError, RENDER_MODELS, type RenderRequest } from "../src/shared/render";
import { writeRenderPrompt } from "../src/shared/renderprompt";
import { renderVideoWithHiggsfield, MAX_VIDEO_SHOTS, type VideoRenderRequest } from "../src/shared/videorender";
import { ADMIN_COOKIE, ADMIN_SESSION_MS, adminSessions, checkAdminPassword, hashAdminPassword, readCookie, validAdminHash } from "./adminauth";
import { openSettings } from "./settings";
import { mountOffice } from "./office";
import { mountShare } from "./share";
import { mountTeam } from "./team";
import { openPlaces, SECTORS, ILLER, PlacesError } from "./places";
import { transcribeAudio, SttError, STT_MAX_BYTES } from "../src/shared/stt";
import { readZoningDoc, type ZoningReadRequest } from "../src/shared/zoningread";
import { mountBilling, type Billing } from "./billing";

export interface CloudOptions {
  db: DB;
  anthropicKey: string;
  model?: string;
  higgsfield?: { keyId: string; secret: string };
  /** Eski usul tek parola (X-Admin-Token başlığı ya da giriş formu). Boşsa kapalı. */
  adminToken: string;
  /** Kullanıcı adı + parola girişi (parola scrypt özeti, bkz. adminauth.ts) */
  adminLogin?: { user: string; hash: string };
  /** Havale/EFT bilgileri ve iletişim (abone ol ekranında gösterilir) */
  payment: { bank: string; holder: string; iban: string; email: string; whatsapp: string; company: string; address: string };
  /** Test için Claude istemcisi üretimi */
  claudeClient?: (apiKey: string) => Anthropic;
  renderFetch?: typeof fetch;
  higgsfieldApi?: string;
  /** Yalnız testler: Higgsfield durum sorgusu arasında bekleme */
  renderWait?: (ms: number) => Promise<void>;
  /** Test için Google Places adresi */
  placesApi?: string;
  /** Test için konuşma tanıma adresleri */
  sttApi?: { groq?: string; openai?: string };
  /** Test için iyzico adresi */
  iyzicoApi?: string;
  /** Ofis dosyalarının klasörü (varsayılan: geçici klasör; üretimde DATA_DIR/office-files) */
  filesDir?: string;
}

const DAY = 86_400_000;
const SESSION_TTL = 180 * DAY;

// ---------- parola ve oturum ----------
function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}
function checkPassword(pw: string, stored: string): boolean {
  const [alg, s, h] = stored.split("$");
  if (alg !== "scrypt" || !s || !h) return false;
  const want = Buffer.from(h, "base64");
  const got = crypto.scryptSync(pw, Buffer.from(s, "base64"), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}
const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const safeEq = (a: string, b: string) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return crypto.timingSafeEqual(x, y); };

/** Basit sabit pencere sayaç (giriş denemesi, kayıt) */
function limiter(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; t: number }>();
  return (key: string) => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || now - h.t > windowMs) { hits.set(key, { n: 1, t: now }); return true; }
    h.n++;
    if (hits.size > 10000) hits.clear();
    return h.n <= max;
  };
}

// ---------- işler ----------
interface Job {
  id: string;
  userId: number;
  kind: "generate" | "render" | "render_video";
  status: "running" | "done" | "error";
  stage?: string;
  result?: unknown;
  error?: string;
  errorStatus?: number;
  raw?: unknown;
  ac: AbortController;
  at: number;
}

export function createCloudApp(o: CloudOptions) {
  const { db } = o;
  // Ayarlar: yönetim panelinden (veritabanı), yoksa başlangıç seçenekleri / ortam değişkenleri
  const fallback: Record<string, string | undefined> = {
    ANTHROPIC_API_KEY: o.anthropicKey, CLAUDE_MODEL: o.model,
    HF_API_KEY_ID: o.higgsfield?.keyId, HF_API_KEY_SECRET: o.higgsfield?.secret,
    PAY_BANK: o.payment.bank, PAY_HOLDER: o.payment.holder, PAY_IBAN: o.payment.iban,
    CONTACT_EMAIL: o.payment.email, CONTACT_WHATSAPP: o.payment.whatsapp,
    COMPANY_NAME: o.payment.company, COMPANY_ADDRESS: o.payment.address,
    ADMIN_USER: o.adminLogin?.user, ADMIN_PASSWORD_HASH: o.adminLogin?.hash,
  };
  const settings = openSettings(db, (k) => (k in fallback ? fallback[k] ?? "" : process.env[k] ?? "").trim());
  setConfigSource((k) => settings.get(k));
  const places = openPlaces(db, { key: () => settings.get("GOOGLE_PLACES_API_KEY"), fetch: o.renderFetch, api: o.placesApi });
  /** Son render, servis hesabı yüzünden (anahtar / bakiye) başarısız olduysa: yönetim panelinde gösterilir */
  let renderAlert: { at: number; message: string } | null = null;
  /** Son ses → metin çevirisi servis hesabı yüzünden başarısız olduysa */
  let sttAlert: { at: number; message: string } | null = null;
  const conf = () => {
    const g = (k: string) => settings.get(k);
    // Higgsfield anahtarı "KeyID:Secret" tek parça girildiyse ayır
    return {
      anthropicKey: g("ANTHROPIC_API_KEY"),
      model: g("CLAUDE_MODEL") || DEFAULT_MODEL,
      higgsfield: normalizeHiggsfieldKeys(g("HF_API_KEY_ID"), g("HF_API_KEY_SECRET")),
      payment: {
        bank: g("PAY_BANK"), holder: g("PAY_HOLDER"), iban: g("PAY_IBAN"), email: g("CONTACT_EMAIL"),
        // WhatsApp: 0543… → 90543…
        whatsapp: g("CONTACT_WHATSAPP").replace(/\D/g, "").replace(/^0/, "90"),
        company: g("COMPANY_NAME"), address: g("COMPANY_ADDRESS"),
      },
    };
  };
  const claude = (apiKey: string, maxRetries: number) => o.claudeClient?.(apiKey) ?? new Anthropic({ apiKey, maxRetries });
  /** Abonelik planları ve tek seferlik paketler (kullanıcının planını bulmak için) */
  const plans = (): Plan[] => loadAllPlans();
  const jobs = new Map<string, Job>();
  setInterval(() => { const t = Date.now() - 30 * 60_000; for (const [k, j] of jobs) if (j.status !== "running" && j.at < t) jobs.delete(k); }, 60_000).unref();

  const loginLimit = limiter(8, 15 * 60_000);
  const signupLimit = limiter(5, DAY);

  const app = express();
  app.set("trust proxy", true);
  app.use((req, res, next) => {
    // Uygulamalar farklı adreslerden bağlanır (masaüstü 127.0.0.1, Android, web paneli). Çerez yok, Bearer belirteç var.
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Admin-Token");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Max-Age", "86400");
    if (req.method === "OPTIONS") { res.status(204).end(); return; }
    next();
  });
  app.use("/api", express.json({ limit: "40mb" }));

  const getUser = (id: number) => db.prepare("SELECT * FROM users WHERE id=?").get(id) as UserRow | undefined;
  const ref = (u: UserRow) => `MN-${String(u.id).padStart(4, "0")}`;
  let billing: Billing | null = null;
  const me = (u: UserRow) => {
    const e = entitlement(db, u, plans());
    return {
      id: u.id, email: u.email, name: u.name, office: u.office, phone: u.phone, ref: ref(u),
      kind: u.kind === "bireysel" ? "bireysel" : "mimar",
      status: e.status, plan: e.plan ? { id: e.plan.id, label: e.plan.label, ...(e.plan.oneTime ? { oneTime: true } : {}) } : null,
      until: e.until, periodEnd: e.periodEnd, limits: e.limits, used: e.used,
      ...(e.status === "frozen" ? { frozenAt: e.frozenAt, frozenLeft: e.frozenLeft } : {}),
      ...(billing ? { billing: billing.view(u) } : {}),
    };
  };

  const newSession = (u: UserRow, device: string) => {
    const token = crypto.randomBytes(32).toString("base64url");
    const now = Date.now();
    db.prepare("INSERT INTO sessions (token_hash,user_id,created_at,last_seen,device) VALUES (?,?,?,?,?)").run(sha(token), u.id, now, now, device.slice(0, 120));
    return token;
  };

  type Authed = Request & { user: UserRow };
  const auth = (req: Request, res: Response, next: NextFunction) => {
    const t = /^Bearer (.+)$/.exec(req.get("authorization") ?? "")?.[1];
    if (!t) { res.status(401).json({ error: "Oturum açın.", code: "auth" }); return; }
    const s = db.prepare("SELECT * FROM sessions WHERE token_hash=?").get(sha(t)) as { user_id: number; last_seen: number } | undefined;
    const now = Date.now();
    if (!s || now - s.last_seen > SESSION_TTL) { res.status(401).json({ error: "Oturumunuzun süresi doldu, yeniden giriş yapın.", code: "auth" }); return; }
    const u = getUser(s.user_id);
    if (!u) { res.status(401).json({ error: "Hesap bulunamadı.", code: "auth" }); return; }
    if (now - s.last_seen > 3_600_000) {
      db.prepare("UPDATE sessions SET last_seen=? WHERE token_hash=?").run(now, sha(t));
      db.prepare("UPDATE users SET last_seen=? WHERE id=?").run(now, u.id);
    }
    (req as Authed).user = u;
    next();
  };

  // ---------- herkese açık ----------
  app.get("/api/health", (_req, res) => { const c = conf(); res.json({ ok: true, cloud: true, hasKey: Boolean(c.anthropicKey), model: c.model, hasHiggsfield: Boolean(c.higgsfield) }); });
  app.get("/api/public/config", (_req, res) => {
    res.json({ plans: loadPlans(), packages: loadPackages(), trial: loadTrial(), payment: conf().payment, renderModels: RENDER_MODELS.map((m) => ({ id: m.id, label: m.label, note: m.note })) });
  });

  // ---------- hesap ----------
  const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 160;
  app.post("/api/auth/register", (req, res) => {
    const b = req.body ?? {};
    const email = String(b.email ?? "").trim().toLowerCase();
    const pw = String(b.password ?? "");
    if (!emailOk(email)) { res.status(400).json({ error: "Geçerli bir e-posta adresi girin." }); return; }
    if (pw.length < 8) { res.status(400).json({ error: "Parola en az 8 karakter olmalı." }); return; }
    if (!b.acceptTerms) { res.status(400).json({ error: "Kullanım koşullarını ve KVKK aydınlatma metnini onaylayın." }); return; }
    if (!signupLimit(req.ip ?? "?")) { res.status(429).json({ error: "Bu bağlantıdan bugün çok fazla hesap açıldı. Yarın tekrar deneyin ya da bize yazın." }); return; }
    if (db.prepare("SELECT id FROM users WHERE email=?").get(email)) { res.status(409).json({ error: "Bu e-posta ile zaten bir hesap var. Giriş yapın." }); return; }
    const now = Date.now();
    const trial = loadTrial();
    const kind = b.kind === "bireysel" ? "bireysel" : "mimar";
    const r = db.prepare("INSERT INTO users (email,pass_hash,name,office,phone,created_at,trial_until,signup_ip,kind) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(email, hashPassword(pw), String(b.name ?? "").trim().slice(0, 120), kind === "bireysel" ? "" : String(b.office ?? "").trim().slice(0, 160), String(b.phone ?? "").trim().slice(0, 40), now, now + trial.days * DAY, req.ip ?? "", kind);
    const u = getUser(Number(r.lastInsertRowid))!;
    res.json({ token: newSession(u, String(b.device ?? req.get("user-agent") ?? "")), me: me(u) });
  });

  app.post("/api/auth/login", (req, res) => {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const pw = String(req.body?.password ?? "");
    if (!loginLimit(`${req.ip}|${email}`)) { res.status(429).json({ error: "Çok fazla deneme. 15 dakika sonra tekrar deneyin." }); return; }
    const u = db.prepare("SELECT * FROM users WHERE email=?").get(email) as UserRow | undefined;
    if (!u || !checkPassword(pw, u.pass_hash)) { res.status(401).json({ error: "E-posta ya da parola hatalı." }); return; }
    if (u.disabled) { res.status(403).json({ error: "Hesabınız kapatılmış. Bizimle iletişime geçin." }); return; }
    res.json({ token: newSession(u, String(req.body?.device ?? req.get("user-agent") ?? "")), me: me(u) });
  });

  app.post("/api/auth/logout", auth, (req, res) => {
    const t = /^Bearer (.+)$/.exec(req.get("authorization") ?? "")?.[1] ?? "";
    db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sha(t));
    res.json({ ok: true });
  });

  app.get("/api/me", auth, (req, res) => { res.json(me((req as Authed).user)); });

  app.post("/api/me", auth, (req, res) => {
    const u = (req as Authed).user;
    const b = req.body ?? {};
    db.prepare("UPDATE users SET name=?, office=?, phone=? WHERE id=?").run(String(b.name ?? u.name).slice(0, 120), String(b.office ?? u.office).slice(0, 160), String(b.phone ?? u.phone).slice(0, 40), u.id);
    res.json(me(getUser(u.id)!));
  });

  app.post("/api/me/password", auth, (req, res) => {
    const u = (req as Authed).user;
    const { oldPassword, newPassword } = req.body ?? {};
    if (!checkPassword(String(oldPassword ?? ""), u.pass_hash)) { res.status(400).json({ error: "Mevcut parola hatalı." }); return; }
    if (String(newPassword ?? "").length < 8) { res.status(400).json({ error: "Yeni parola en az 8 karakter olmalı." }); return; }
    db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(hashPassword(String(newPassword)), u.id);
    res.json({ ok: true });
  });

  // ---------- ofis yönetimi (müşteri, iş, tahsilat, gider, dosya) ----------
  const mb = (k: string, d: number) => { const n = Number(settings.get(k)); return (Number.isFinite(n) && n > 0 ? n : d) * 1024 * 1024; };
  mountOffice(app, {
    db, auth,
    filesDir: o.filesDir ?? path.join(os.tmpdir(), "planhane-office-files"),
    // Abonelere OFFICE_QUOTA_MB (1 GB), deneme / süresi dolmuş hesaplara OFFICE_TRIAL_QUOTA_MB (200 MB)
    quotaBytes: (u) => (entitlement(db, u, plans()).status === "active" ? mb("OFFICE_QUOTA_MB", 1024) : mb("OFFICE_TRIAL_QUOTA_MB", 200)),
    maxFileBytes: () => mb("OFFICE_MAX_FILE_MB", 50),
  });

  // ---------- müşteri paylaşım bağlantıları ----------
  mountShare(app, { db, auth });

  // ---------- ofis ekibi ve ortak projeler (sürümler) ----------
  mountTeam(app, { db, auth, seats: (u) => { const e = entitlement(db, u, plans()); return planSeats(e.status, e.plan); } });

  // ---------- işler (üretim ve render) ----------
  const quotaError = (u: UserRow, kind: "generate" | "render", need = 1, newProject = false) => {
    const e = entitlement(db, u, plans());
    const running = [...jobs.values()].filter((j) => j.userId === u.id && j.status === "running");
    if (running.some((j) => j.kind === kind || (kind === "render" && j.kind === "render_video"))) return { status: 409, error: kind === "generate" ? "Zaten devam eden bir üretiminiz var. Bitmesini bekleyin ya da durdurun." : "Zaten devam eden bir render var." };
    if (e.status === "disabled") return { status: 403, error: "Hesabınız kapatılmış. Bizimle iletişime geçin.", code: "disabled" };
    if (e.status === "frozen") return { status: 403, code: "frozen", error: `Üyeliğiniz ${new Date(e.frozenAt!).toLocaleDateString("tr-TR")} tarihinde donduruldu. Kalan ${Math.ceil(e.frozenLeft! / DAY)} gününüz korunuyor; üyelik yeniden açıldığında kaldığı yerden devam eder. Açtırmak için bizimle iletişime geçin.` };
    if (e.status === "expired") return { status: 402, error: e.plan || u.plan_until ? "Aboneliğinizin süresi doldu. Devam etmek için aboneliğinizi yenileyin." : "Deneme süreniz bitti. Devam etmek için abone olun.", code: "expired" };
    if (need > 1 && e.used[kind] + need > e.limits[kind] && e.used[kind] < e.limits[kind])
      return { status: 402, code: "quota", error: `Render'lı tanıtım videosu ${need} render hakkı kullanır; bu dönem ${e.limits[kind] - e.used[kind]} hakkınız kaldı. Render'sız tanıtım videosunu her zaman ücretsiz çekebilirsiniz.` };
    if (e.used[kind] >= e.limits[kind]) {
      const what = kind === "generate" ? "üretim" : "render";
      if (e.plan?.oneTime) return { status: 402, code: "quota", error: `Paketinizdeki ${e.limits[kind]} ${kind === "generate" ? "tasarım / revize" : "render"} hakkını kullandınız. Ek hak için yeni bir paket alabilir ya da bizimle iletişime geçebilirsiniz.` };
      return { status: 402, code: "quota", error: e.status === "trial"
        ? `Deneme sürümündeki ${e.limits[kind]} ${what} hakkınızı kullandınız. Devam etmek için abone olun.`
        : `Bu dönemki ${e.limits[kind]} ${what} hakkınız doldu (${new Date(e.periodEnd).toLocaleDateString("tr-TR")} tarihinde yenilenir). Daha yüksek bir plana geçebilirsiniz.` };
    }
    // Tek seferlik paket tek ev içindir: yeni proje sayısı sınırlı, gerisi aynı projenin revizesi
    if (kind === "generate" && newProject && e.status === "active" && e.plan?.oneTime) {
      const max = Number.isFinite(Number(e.plan.newProjects)) && Number(e.plan.newProjects) >= 1 ? Math.floor(Number(e.plan.newProjects)) : 2;
      const started = (db.prepare("SELECT COUNT(*) AS n FROM usage WHERE user_id=? AND kind='generate' AND ok=1 AND detail='yeni' AND at>=?").get(u.id, e.periodStart) as { n: number }).n;
      if (started >= max) return { status: 402, code: "package_projects", error: `Paketiniz tek ev içindir; ${max} kez yeni proje başlattınız. Kalan ${e.limits.generate - e.used.generate} hakkınızla mevcut projenizi revize edebilirsiniz (projeyi açıp notlarla güncelleyin ya da düzeltme isteyin).` };
    }
    return null;
  };

  const logUsage = (userId: number, kind: string, ok: boolean, d: { model?: string; input?: number; output?: number; cost?: number; detail?: string } = {}) => {
    db.prepare("INSERT INTO usage (user_id,kind,at,ok,model,input_tokens,output_tokens,cost_usd,detail) VALUES (?,?,?,?,?,?,?,?,?)")
      .run(userId, kind, Date.now(), ok ? 1 : 0, d.model ?? "", d.input ?? 0, d.output ?? 0, d.cost ?? 0, (d.detail ?? "").slice(0, 300));
  };

  const startJob = (u: UserRow, kind: Job["kind"], fn: (job: Job) => Promise<unknown>) => {
    const job: Job = { id: crypto.randomBytes(12).toString("base64url"), userId: u.id, kind, status: "running", ac: new AbortController(), at: Date.now() };
    jobs.set(job.id, job);
    fn(job).then(
      (result) => { job.result = result; job.status = "done"; job.at = Date.now(); },
      (err) => {
        job.status = "error"; job.at = Date.now();
        if (job.ac.signal.aborted) { job.error = "Durduruldu"; job.errorStatus = 499; return; }
        job.error = (err as Error)?.message ?? String(err);
        // Sunucu anahtarı geçersizse abone sağlayıcı/anahtar ayrıntısı görmez; yönetici sunucu kaydından görür
        if (err instanceof GenerateError && err.status === 401) { job.error = "Proje üretimi şu an yapılamıyor. Kısa süre içinde düzelecek; sorun sürerse bizimle iletişime geçin."; console.error(`[${kind}] sunucu yapay zekâ anahtarı reddedildi`); }
        job.errorStatus = err instanceof GenerateError ? err.status : 502;
        if (err instanceof GenerateError && err.status === 401) job.errorStatus = 503;
        job.raw = err instanceof GenerateError ? err.raw : undefined;
        if (!(err instanceof GenerateError) || err.status >= 500) console.error(`[${kind}] kullanıcı ${u.id}:`, err);
      },
    );
    return job;
  };

  app.post("/api/jobs/generate", auth, (req, res) => {
    const u = (req as Authed).user;
    const body = (req.body ?? {}) as GenerateRequest;
    const q = quotaError(u, "generate", 1, !body.task && !body.revision && !body.previous);
    if (q) { res.status(q.status).json(q); return; }
    const c = conf();
    if (!c.anthropicKey) { res.status(503).json({ error: "Proje üretimi şu an kapalı. Bizimle iletişime geçin." }); return; }
    const model = c.model;
    const client = claude(c.anthropicKey, 2);
    const job = startJob(u, "generate", async (job) => {
      job.stage = "Planhane programı çıkarıyor…";
      try {
        const out = await generateWithClaude(client, body, { model, signal: job.ac.signal });
        if (!out || job.ac.signal.aborted) throw new DOMException("Durduruldu", "AbortError");
        const usage = out.usage as Parameters<typeof claudeCost>[1];
        logUsage(u.id, "generate", true, { model: out.model ?? model, input: usage?.input_tokens, output: usage?.output_tokens, cost: claudeCost(out.model ?? model, usage), detail: body.task ? body.task : body.revision ? "duzeltme" : body.previous ? "guncelleme" : "yeni" });
        return { program: out.program, warnings: out.warnings, raw: out.raw, model: out.model };
      } catch (e) {
        if (!job.ac.signal.aborted) logUsage(u.id, "generate", false, { model, detail: (e as Error).message });
        throw e;
      }
    });
    res.json({ id: job.id });
  });

  app.post("/api/jobs/render", auth, (req, res) => {
    const u = (req as Authed).user;
    const c = conf();
    if (!c.higgsfield) { res.status(503).json({ error: "Gerçekçi render şu an kapalı." }); return; }
    const model = c.model;
    const q = quotaError(u, "render");
    if (q) { res.status(q.status).json(q); return; }
    const body = (req.body ?? {}) as RenderRequest;
    // Maliyet denetimi: yalnız listedeki modeller
    if (!RENDER_MODELS.some((m) => m.id === body.modelId)) body.modelId = RENDER_MODELS[0].id;
    const keys = c.higgsfield;
    const job = startJob(u, "render", async (job) => {
      try {
        const client = claude(c.anthropicKey, 1);
        const out = await renderWithHiggsfield(body, keys, {
          signal: job.ac.signal, fetch: o.renderFetch, api: o.higgsfieldApi, onStatus: (s) => { job.stage = s; },
          writePrompt: (r, refs) => writeRenderPrompt(c.anthropicKey ? client : null, { view: r.view, refs, program: r.program, camera: r.camera, extra: r.extra, modelId: r.modelId }, { model, signal: job.ac.signal }),
        });
        job.stage = "Görsel indiriliyor…";
        const f = o.renderFetch ?? fetch;
        const img = await f(out.url);
        const buf = Buffer.from(await img.arrayBuffer());
        renderAlert = null;
        const pCost = out.promptModel ? claudeCost(out.promptModel, out.promptUsage as Parameters<typeof claudeCost>[1]) : 0;
        logUsage(u.id, "render", true, { model: out.model, cost: (out.price ?? 0) + pCost, detail: `prompt:${out.promptSource}` });
        return { url: out.url, model: out.model, price: null, prompt: out.prompt, promptSource: out.promptSource, data: `data:${img.headers.get("content-type") ?? "image/png"};base64,${buf.toString("base64")}` };
      } catch (e) {
        if (!job.ac.signal.aborted) logUsage(u.id, "render", false, { detail: (e as Error).message });
        if (e instanceof HiggsfieldAccountError) {
          // servis hesabının sorunu: aboneye ayar / anahtar söylenmez, yönetim panelinde uyarı çıkar
          renderAlert = { at: Date.now(), message: e.message };
          console.error("[render] Higgsfield hesabı:", e.message);
          throw new Error("Gerçekçi render şu an kullanılamıyor. Render hakkınız düşmedi; biraz sonra yeniden deneyin ya da bizimle iletişime geçin.");
        }
        throw e;
      }
    });
    res.json({ id: job.id });
  });

  // ---------- render'lı tanıtım videosu (Kling 3.0 ilk/son kare, Higgsfield) ----------
  const videoCredits = () => { const n = Number(settings.get("VIDEO_RENDER_CREDITS")); return Number.isFinite(n) && n >= 1 ? Math.round(n) : 10; };
  /** Render'lı video yalnız seçili planlarda (denemede kapalı) */
  const videoPlanIds = () => (settings.get("VIDEO_PLANS") || "profesyonel,ofis").split(",").map((x) => x.trim()).filter(Boolean);
  const videoPlanOk = (u: UserRow) => { const e = entitlement(db, u, plans()); return e.status === "active" && !!e.plan && (videoPlanIds().includes(e.plan.id) || Boolean(e.plan.video)); };
  const videoPlanNames = () => {
    const names = [...videoPlanIds().map((id) => plans().find((p) => p.id === id)?.label ?? id), ...loadPackages().filter((p) => p.video && !videoPlanIds().includes(p.id)).map((p) => p.label)];
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} ve ${names[names.length - 1]}` : names.join("");
  };
  app.get("/api/render-video", auth, (req, res) => {
    const u = (req as Authed).user;
    const e = entitlement(db, u, plans());
    res.json({ available: Boolean(conf().higgsfield), planOk: videoPlanOk(u), plans: videoPlanNames(), credits: videoCredits(), left: Math.max(0, e.limits.render - e.used.render), maxShots: MAX_VIDEO_SHOTS });
  });
  app.post("/api/jobs/render-video", auth, (req, res) => {
    const u = (req as Authed).user;
    const c = conf();
    if (!c.higgsfield) { res.status(503).json({ error: "Render'lı video şu an kapalı." }); return; }
    if (!videoPlanOk(u)) { res.status(403).json({ code: "plan", error: `Render'lı tanıtım videosu ${videoPlanNames()} planlarında var. Render'sız tanıtım videosunu her zaman çekebilirsiniz.` }); return; }
    const credits = videoCredits();
    const q = quotaError(u, "render", credits);
    if (q) { res.status(q.status).json(q); return; }
    const body = (req.body ?? {}) as VideoRenderRequest;
    if (!Array.isArray(body.shots) || !body.shots.length || !body.program) { res.status(400).json({ error: "Video çekimleri eksik." }); return; }
    body.shots = body.shots.slice(0, MAX_VIDEO_SHOTS);
    const keys = c.higgsfield;
    const f = o.renderFetch ?? fetch;
    const job = startJob(u, "render_video", async (job) => {
      try {
        const out = await renderVideoWithHiggsfield(body, keys, { signal: job.ac.signal, fetch: o.renderFetch, api: o.higgsfieldApi, wait: o.renderWait, onStatus: (s) => { job.stage = s; } });
        job.stage = "Video indiriliyor…";
        const clips = [];
        for (const cl of out.clips) {
          const r = await f(cl.url);
          if (!r.ok) throw new Error(`Video çekimi indirilemedi (${r.status}).`);
          const buf = Buffer.from(await r.arrayBuffer());
          clips.push({ id: cl.id, dur: cl.dur, data: `data:${r.headers.get("content-type")?.startsWith("video/") ? r.headers.get("content-type") : "video/mp4"};base64,${buf.toString("base64")}` });
        }
        renderAlert = null;
        db.prepare("INSERT INTO usage (user_id,kind,at,ok,model,input_tokens,output_tokens,cost_usd,detail) VALUES (?,?,?,?,?,?,?,?,?)")
          .run(u.id, "render_video", Date.now(), 1, out.model, credits, out.clips.length, out.costUsd, `${out.clips.length} çekim, ${out.clips.reduce((t, x) => t + x.dur, 0)} sn`);
        return { clips, model: out.model };
      } catch (e) {
        if (!job.ac.signal.aborted) logUsage(u.id, "render_video", false, { detail: (e as Error).message });
        if (e instanceof HiggsfieldAccountError) {
          renderAlert = { at: Date.now(), message: e.message };
          console.error("[render-video] Higgsfield hesabı:", e.message);
          throw new Error("Render'lı video şu an üretilemiyor. Render hakkınız düşmedi; biraz sonra yeniden deneyin ya da bizimle iletişime geçin.");
        }
        throw new Error(`${(e as Error).message} Render hakkınız düşmedi.`);
      }
    });
    res.json({ id: job.id });
  });

  // ---------- görüşme kaydı → metin (Groq Whisper, yedek OpenAI) ----------
  // İstemci kaydı 1-5 dk'lık parçalar halinde ham ses olarak gönderir (?sec=süre&prev=önceki metnin sonu).
  // Süre (sn) usage.input_tokens alanında tutulur; aylık sınır STT_MONTHLY_MIN (abone) / STT_TRIAL_MIN (deneme) dakika.
  const sttMinutes = (u: UserRow) => {
    const row = db.prepare("SELECT COALESCE(SUM(input_tokens),0) AS s FROM usage WHERE user_id=? AND kind='transcribe' AND ok=1 AND at>?").get(u.id, Date.now() - 30 * DAY) as { s: number };
    return row.s / 60;
  };
  const sttLimit = (status: string) => {
    const n = Number(settings.get(status === "trial" ? "STT_TRIAL_MIN" : "STT_MONTHLY_MIN"));
    return Number.isFinite(n) && n > 0 ? n : status === "trial" ? 120 : 1200;
  };
  // İmar durumu belgesi okuma (fotoğraf / PDF → künye ve imar değerleri). Kotadan düşmez, kullanım kaydına girer.
  const zoningReads = new Map<number, number[]>();
  app.post("/api/read-zoning", auth, async (req, res) => {
    const u = (req as Authed).user;
    const e = entitlement(db, u, plans());
    if (e.status === "disabled" || e.status === "frozen" || e.status === "expired") {
      res.status(e.status === "expired" ? 402 : 403).json({ code: e.status, error: e.status === "expired" ? "Aboneliğiniz etkin değil. İmar belgesini okutmak için aboneliğinizi yenileyin." : "Hesabınız şu an kullanıma kapalı. Bizimle iletişime geçin." }); return;
    }
    const now = Date.now();
    const recent = (zoningReads.get(u.id) ?? []).filter((t) => now - t < 86400000);
    if (recent.length >= 40) { res.status(429).json({ error: "Bugün çok sayıda belge okuttunuz. Yarın yeniden deneyin ya da değerleri elle girin." }); return; }
    const c = conf();
    if (!c.anthropicKey) { res.status(503).json({ error: "Belge okuma şu an kapalı. Değerleri elle girin." }); return; }
    const ac = new AbortController();
    res.on("close", () => { if (!res.writableEnded) ac.abort(); });
    try {
      const out = await readZoningDoc(claude(c.anthropicKey, 1), (req.body ?? {}) as ZoningReadRequest, { model: c.model, signal: ac.signal });
      zoningReads.set(u.id, [...recent, now]);
      const usage = out.usage as Parameters<typeof claudeCost>[1];
      logUsage(u.id, "read_zoning", true, { model: out.model ?? c.model, input: usage?.input_tokens, output: usage?.output_tokens, cost: claudeCost(out.model ?? c.model, usage), detail: "imar durumu" });
      res.json(out.result);
    } catch (err) {
      if (ac.signal.aborted) return;
      const ge = err instanceof GenerateError ? err : new GenerateError(500, (err as Error).message);
      if (ge.status !== 400) logUsage(u.id, "read_zoning", false, { model: c.model, detail: ge.message });
      if (ge.status === 401) { console.error("[read-zoning] sunucu yapay zekâ anahtarı reddedildi"); res.status(503).json({ error: "Belge şu an okunamıyor. Değerleri elle girin; sorun sürerse bizimle iletişime geçin." }); return; }
      if (ge.status >= 500) console.error("[read-zoning]", err);
      res.status(ge.status).json({ error: ge.message });
    }
  });

  app.get("/api/transcribe", auth, (req, res) => {
    const u = (req as Authed).user;
    const e = entitlement(db, u, plans());
    res.json({ available: Boolean(settings.get("GROQ_API_KEY") || settings.get("OPENAI_API_KEY")), usedMin: Math.round(sttMinutes(u)), limitMin: sttLimit(e.status) });
  });
  app.post("/api/transcribe", auth, express.raw({ type: () => true, limit: STT_MAX_BYTES }), async (req, res) => {
    const u = (req as Authed).user;
    const e = entitlement(db, u, plans());
    if (e.status === "disabled" || e.status === "frozen" || e.status === "expired") {
      res.status(e.status === "expired" ? 402 : 403).json({ code: e.status, error: e.status === "expired" ? "Aboneliğiniz etkin değil. Ses kaydını metne çevirmek için aboneliğinizi yenileyin." : "Hesabınız şu an kullanıma kapalı. Bizimle iletişime geçin." }); return;
    }
    const sec = Math.max(1, Math.min(900, Number(req.query.sec) || 60));
    if (sttMinutes(u) + sec / 60 > sttLimit(e.status)) {
      res.status(402).json({ code: "quota", error: `Son 30 gündeki ${sttLimit(e.status)} dakikalık ses kaydı hakkınız doldu. Notları yazarak devam edebilirsiniz.` }); return;
    }
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || !buf.length) { res.status(400).json({ error: "Ses kaydı boş." }); return; }
    const mime = String(req.get("content-type") ?? "audio/webm").split(";")[0];
    try {
      const out = await transcribeAudio(new Blob([new Uint8Array(buf)], { type: mime }), { groq: settings.get("GROQ_API_KEY"), openai: settings.get("OPENAI_API_KEY") }, {
        fetch: o.renderFetch, api: o.sttApi, seconds: sec, prev: String(req.query.prev ?? "").slice(0, 400),
      });
      sttAlert = null;
      db.prepare("INSERT INTO usage (user_id,kind,at,ok,model,input_tokens,output_tokens,cost_usd,detail) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(u.id, "transcribe", Date.now(), 1, out.model, Math.round(sec), out.text.length, out.costUsd, `${Math.round(sec)} sn`);
      res.json({ text: out.text });
    } catch (err) {
      const se = err instanceof SttError ? err : new SttError((err as Error).message);
      logUsage(u.id, "transcribe", false, { detail: se.message });
      if (se.account || se.status === 503) {
        // servis hesabının sorunu: aboneye anahtar / ayar söylenmez, yönetim panelinde uyarı çıkar
        sttAlert = { at: Date.now(), message: se.message };
        console.error("[transcribe]", se.message);
        res.status(503).json({ error: "Ses kaydı şu an metne çevrilemiyor. Kaydınız cihazınızda duruyor; biraz sonra yeniden deneyin." }); return;
      }
      res.status(se.status >= 400 && se.status < 600 ? se.status : 502).json({ error: se.status === 413 ? "Ses parçası çok büyük." : "Ses metne çevrilemedi, yeniden deneyin." });
    }
  });

  app.get("/api/jobs/:id", auth, (req, res) => {
    const j = jobs.get(String(req.params.id));
    if (!j || j.userId !== (req as Authed).user.id) { res.status(404).json({ error: "İş bulunamadı (sunucu yeniden başlamış olabilir). Tekrar deneyin." }); return; }
    if (j.status === "running") { res.json({ status: "running", stage: j.stage, elapsed: Date.now() - j.at }); return; }
    if (j.status === "error") { res.json({ status: "error", error: j.error, errorStatus: j.errorStatus, raw: j.raw }); return; }
    res.json({ status: "done", result: j.result, me: me(getUser(j.userId)!) });
  });

  app.delete("/api/jobs/:id", auth, (req, res) => {
    const j = jobs.get(String(req.params.id));
    if (j && j.userId === (req as Authed).user.id && j.status === "running") j.ac.abort();
    res.json({ ok: true });
  });

  // ---------- yönetim ----------
  // Giriş bilgileri panelden değiştirilebilir (ayarlar), bu yüzden her istekte okunur
  const adminCreds = () => {
    const user = settings.get("ADMIN_USER"), hash = settings.get("ADMIN_PASSWORD_HASH");
    return user && validAdminHash(hash) ? { user, hash } : undefined;
  };
  const adminToken = () => (settings.get("ADMIN_TOKEN_OFF") === "1" ? "" : o.adminToken);
  const adminSess = () => { const c = adminCreds(); return adminSessions(`${c?.user ?? ""}|${c?.hash ?? ""}|${adminToken()}`); };
  const adminLoginLimit = limiter(10, 15 * 60_000);
  const adminCookie = (req: Request, value: string, maxAgeMs: number) =>
    `${ADMIN_COOKIE}=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}${req.secure ? "; Secure" : ""}`;
  type AdminReq = Request & { adminWho: string };
  const admin = (req: Request, res: Response, next: NextFunction) => {
    const t = req.get("x-admin-token") ?? "", tok = adminToken();
    if (t && tok && safeEq(t, tok)) { (req as AdminReq).adminWho = "token"; next(); return; }
    const c = readCookie(req.get("cookie"), ADMIN_COOKIE);
    const who = c ? adminSess().verify(c) : null;
    if (who !== null) { (req as AdminReq).adminWho = who; next(); return; }
    res.status(401).json({ error: c ? "Oturumun süresi doldu, yeniden giriş yapın." : "Giriş yapın." });
  };

  app.get("/api/admin/login", (_req, res) => {
    res.json({ userLogin: Boolean(adminCreds()), tokenLogin: Boolean(adminToken()) });
  });
  app.post("/api/admin/login", (req, res) => {
    const user = String(req.body?.username ?? "").trim();
    const pw = String(req.body?.password ?? "");
    if (!adminLoginLimit(req.ip ?? "?")) { res.status(429).json({ error: "Çok fazla deneme. 15 dakika sonra tekrar deneyin." }); return; }
    const creds = adminCreds(), tok = adminToken();
    let who: string | null = null;
    if (creds && user && pw && user.toLowerCase() === creds.user.toLowerCase() && checkAdminPassword(pw, creds.hash)) who = creds.user;
    // Kullanıcı adı tanımlanmadıysa eski ADMIN_TOKEN parola alanından girilebilir
    else if (tok && pw && (!creds || !user) && safeEq(pw, tok)) who = "token";
    if (!who) { res.status(401).json({ error: creds ? "Kullanıcı adı ya da parola hatalı." : "Yönetici parolası hatalı." }); return; }
    res.setHeader("Set-Cookie", adminCookie(req, adminSess().issue(who), ADMIN_SESSION_MS));
    res.json({ ok: true, user: who });
  });
  app.post("/api/admin/logout", (req, res) => {
    res.setHeader("Set-Cookie", adminCookie(req, "", 0));
    res.json({ ok: true });
  });

  // Yönetici kullanıcı adı / parolası (panelden). Eski ADMIN_TOKEN bundan sonra kapanır.
  app.post("/api/admin/password", admin, (req, res) => {
    const cur = String(req.body?.current ?? "");
    const user = String(req.body?.username ?? "").trim();
    const pw = String(req.body?.password ?? "");
    const creds = adminCreds(), tok = adminToken();
    const okCur = (creds && checkAdminPassword(cur, creds.hash)) || (!creds && tok && cur && safeEq(cur, tok));
    if (!okCur) { res.status(403).json({ error: "Mevcut parola hatalı." }); return; }
    if (!/^[A-Za-z0-9._@-]{3,64}$/.test(user)) { res.status(400).json({ error: "Kullanıcı adı 3-64 karakter olmalı; harf, rakam ve . _ @ - kullanılabilir." }); return; }
    if (pw.length < 12) { res.status(400).json({ error: "Yeni parola en az 12 karakter olmalı." }); return; }
    settings.set({ ADMIN_USER: user, ADMIN_PASSWORD_HASH: hashAdminPassword(pw), ADMIN_TOKEN_OFF: "1" });
    // Anahtar değişti: diğer oturumlar düşer, bu oturuma yeni çerez
    res.setHeader("Set-Cookie", adminCookie(req, adminSess().issue(user), ADMIN_SESSION_MS));
    res.json({ ok: true, user });
  });

  // ---------- ayarlar (API anahtarları, ödeme bilgileri, deneme, planlar) ----------
  const settingsView = () => {
    const c = conf();
    return { items: settings.view(), plans: loadPlans(), packages: loadPackages(), trial: loadTrial(), model: c.model, hasClaude: Boolean(c.anthropicKey), hasHiggsfield: Boolean(c.higgsfield), hasPlaces: Boolean(settings.get("GOOGLE_PLACES_API_KEY")), hasStt: Boolean(settings.get("GROQ_API_KEY") || settings.get("OPENAI_API_KEY")), sttAlert, renderAlert, adminUser: adminCreds()?.user ?? "", tokenLogin: Boolean(adminToken()),
      card: billing ? { enabled: billing.enabled(), alert: billing.alert(), planRefs: billing.planRefs() } : null };
  };
  app.get("/api/admin/settings", admin, (_req, res) => { res.json(settingsView()); });
  app.post("/api/admin/settings", admin, (req, res) => {
    const vals = (req.body?.values ?? {}) as Record<string, unknown>;
    const patch: Record<string, string | null | undefined> = {};
    const items = new Map(settings.view().map((i) => [i.key, i]));
    for (const [k, v] of Object.entries(vals)) {
      const it = items.get(k);
      if (!it) continue;
      if (v === null) { patch[k] = null; continue; }
      const t = String(v ?? "").trim();
      if (it.secret && !t) continue; // gizli alan boş bırakıldı: değişmez
      patch[k] = t;
    }
    for (const k of ["IYZICO_SANDBOX", "IYZICO_ENABLED"]) {
      const v = patch[k];
      if (typeof v === "string" && v && v !== "0" && v !== "1") { res.status(400).json({ error: "Açık/kapalı değeri 0 ya da 1 olmalı." }); return; }
    }
    if (typeof patch.PUBLIC_URL === "string" && patch.PUBLIC_URL && !/^https:\/\/[^\s/]+$/.test(patch.PUBLIC_URL.replace(/\/+$/, ""))) { res.status(400).json({ error: "Site adresi https://alanadi biçiminde olmalı." }); return; }
    for (const k of ["TRIAL_DAYS", "TRIAL_GENERATE", "TRIAL_RENDER"]) {
      const v = patch[k];
      if (typeof v === "string" && v && !(Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 1000)) { res.status(400).json({ error: "Deneme değerleri 0-1000 arası tam sayı olmalı." }); return; }
    }
    if (typeof patch.PLANS_JSON === "string" && patch.PLANS_JSON && !parsePlans(patch.PLANS_JSON)) { res.status(400).json({ error: "Plan listesi geçersiz: her planın kimliği, adı, fiyatı, üretim ve render hakkı olmalı." }); return; }
    if (typeof patch.PACKAGES_JSON === "string" && patch.PACKAGES_JSON && patch.PACKAGES_JSON !== "[]" && !parsePlans(patch.PACKAGES_JSON)) { res.status(400).json({ error: "Paket listesi geçersiz: her paketin kimliği, adı, fiyatı, üretim ve render hakkı olmalı." }); return; }
    {
      const subIds = (parsePlans(typeof patch.PLANS_JSON === "string" && patch.PLANS_JSON ? patch.PLANS_JSON : "null") ?? loadPlans()).map((p) => p.id);
      const pkgIds = (typeof patch.PACKAGES_JSON === "string" && patch.PACKAGES_JSON ? parsePlans(patch.PACKAGES_JSON) ?? [] : loadPackages()).map((p) => p.id);
      if (pkgIds.some((id) => subIds.includes(id))) { res.status(400).json({ error: "Paket kimliği bir abonelik planıyla aynı olamaz." }); return; }
    }
    if (typeof patch.ANTHROPIC_API_KEY === "string" && patch.ANTHROPIC_API_KEY && !/^sk-ant-/.test(patch.ANTHROPIC_API_KEY)) { res.status(400).json({ error: "Claude API anahtarı \"sk-ant-\" ile başlamalı." }); return; }
    settings.set(patch);
    res.json(settingsView());
  });

  /** Anahtarı dener: girilen değer, yoksa kayıtlı olan. Ücret doğurmaz. */
  app.post("/api/admin/settings/test", admin, async (req, res) => {
    const b = req.body ?? {};
    const c = conf();
    const f = o.renderFetch ?? fetch;
    try {
      if (b.kind === "claude") {
        const key = String(b.key ?? "").trim() || c.anthropicKey;
        const model = String(b.model ?? "").trim() || c.model;
        if (!key) throw new Error("Claude API anahtarı girilmemiş.");
        const r = await f(`https://api.anthropic.com/v1/models/${encodeURIComponent(model)}`, { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" }, signal: AbortSignal.timeout(15_000) });
        if (r.status === 401) throw new Error("Claude API anahtarı geçersiz.");
        if (r.status === 404) throw new Error(`Anahtar geçerli ama "${model}" modeli bulunamadı.`);
        if (!r.ok) throw new Error(`Claude yanıtı: ${r.status}`);
        const j = (await r.json().catch(() => ({}))) as { display_name?: string };
        res.json({ ok: true, message: `Claude anahtarı çalışıyor (${j.display_name ?? model}).` });
      } else if (b.kind === "higgsfield") {
        const id = String(b.keyId ?? "").trim(), sec = String(b.secret ?? "").trim();
        const keys = id ? normalizeHiggsfieldKeys(id, sec || c.higgsfield?.secret) : c.higgsfield;
        if (!keys) throw new Error("Higgsfield anahtarı girilmemiş.");
        await testHiggsfield(keys, f, o.higgsfieldApi);
        if (!id) renderAlert = null;
        res.json({ ok: true, message: "Higgsfield anahtarı çalışıyor." });
      } else if (b.kind === "stt") {
        const groq = String(b.groq ?? "").trim() || settings.get("GROQ_API_KEY");
        const openai = String(b.openai ?? "").trim() || settings.get("OPENAI_API_KEY");
        if (!groq && !openai) throw new Error("Groq ya da OpenAI anahtarı girilmemiş.");
        const msgs: string[] = [];
        const check = async (name: string, url: string, key: string) => {
          const r = await f(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
          if (r.status === 401 || r.status === 403) throw new Error(`${name} anahtarı geçersiz.`);
          if (!r.ok) throw new Error(`${name} yanıtı: ${r.status}`);
          msgs.push(`${name} anahtarı çalışıyor.`);
        };
        if (groq) await check("Groq", (o.sttApi?.groq ?? "https://api.groq.com/openai/v1") + "/models", groq);
        if (openai) await check("OpenAI", (o.sttApi?.openai ?? "https://api.openai.com/v1") + "/models", openai);
        if (!String(b.groq ?? "").trim() && !String(b.openai ?? "").trim()) sttAlert = null;
        res.json({ ok: true, message: msgs.join(" ") });
      } else if (b.kind === "iyzico") {
        const msg = await billing!.test({ apiKey: String(b.apiKey ?? "").trim() || undefined, secretKey: String(b.secretKey ?? "").trim() || undefined, sandbox: b.sandbox == null ? undefined : String(b.sandbox) === "1" });
        res.json({ ok: true, message: msg });
      } else if (b.kind === "places") {
        await places.test(String(b.key ?? "").trim() || settings.get("GOOGLE_PLACES_API_KEY"));
        res.json({ ok: true, message: "Google Places anahtarı çalışıyor." });
      } else res.status(400).json({ error: "Bilinmeyen deneme." });
    } catch (e) {
      res.status(400).json({ error: (e as Error).name === "TimeoutError" ? "Yanıt gelmedi (zaman aşımı)." : (e as Error).message });
    }
  });

  // ---------- pazarlama: Google Places ile müşteri bulma ----------
  app.get("/api/admin/places/meta", admin, (_req, res) => {
    res.json({ sectors: SECTORS, iller: ILLER, hasKey: Boolean(settings.get("GOOGLE_PLACES_API_KEY")), ...places.usage() });
  });
  app.post("/api/admin/places/search", admin, async (req, res) => {
    const b = req.body ?? {};
    try {
      const r = await places.search({ sector: String(b.sector ?? "").slice(0, 120), il: String(b.il ?? "").slice(0, 60), ilce: String(b.ilce ?? "").slice(0, 60), max: Number(b.max) || 60, strict: b.strict !== false });
      res.json({ ...r, usage: places.usage() });
    } catch (e) {
      const msg = e instanceof PlacesError ? e.message : (e as Error).name === "TimeoutError" ? "Google yanıt vermedi (zaman aşımı)." : `Arama yapılamadı: ${(e as Error).message}`;
      res.status(400).json({ error: msg });
    }
  });

  const adminUser = (u: UserRow) => {
    const e = entitlement(db, u, plans());
    const cost = db.prepare("SELECT COALESCE(SUM(cost_usd),0) AS c FROM usage WHERE user_id=? AND at>=?").get(u.id, e.periodStart) as { c: number };
    return { ...me(u), createdAt: u.created_at, lastSeen: u.last_seen, disabled: Boolean(u.disabled), frozenNote: u.frozen_note, note: u.note, kind: u.kind === "bireysel" ? "bireysel" : "mimar", planId: u.plan, planStart: u.plan_start, planUntil: u.plan_until, trialUntil: u.trial_until, periodCostUsd: cost.c };
  };

  app.get("/api/admin/stats", admin, (_req, res) => {
    const now = Date.now();
    // Bu ayın başı, İstanbul saatiyle (UTC+3, yaz saati yok)
    const tr = new Date(now + 3 * 3_600_000);
    const ms = Date.UTC(tr.getUTCFullYear(), tr.getUTCMonth(), 1) - 3 * 3_600_000;
    const n = (sql: string, ...a: (number | string)[]) => (db.prepare(sql).get(...a) as { n: number }).n;
    res.json({
      users: n("SELECT COUNT(*) AS n FROM users"),
      active: n("SELECT COUNT(*) AS n FROM users WHERE plan_until>? AND disabled=0 AND frozen_at IS NULL", now),
      trials: n("SELECT COUNT(*) AS n FROM users WHERE plan_until IS NULL AND trial_until>? AND disabled=0 AND frozen_at IS NULL", now),
      frozen: n("SELECT COUNT(*) AS n FROM users WHERE frozen_at IS NOT NULL AND disabled=0"),
      signups30: n("SELECT COUNT(*) AS n FROM users WHERE created_at>?", now - 30 * DAY),
      monthRevenueTry: n("SELECT COALESCE(SUM(amount_try),0) AS n FROM payments WHERE at>=?", ms),
      monthCostUsd: n("SELECT COALESCE(SUM(cost_usd),0) AS n FROM usage WHERE at>=?", ms),
      monthGenerations: n("SELECT COUNT(*) AS n FROM usage WHERE kind='generate' AND ok=1 AND at>=?", ms),
      monthRenders: n("SELECT COUNT(*) AS n FROM usage WHERE kind IN ('render','render_video') AND ok=1 AND at>=?", ms),
      monthFailures: n("SELECT COUNT(*) AS n FROM usage WHERE ok=0 AND at>=?", ms),
      avgGenerateCostUsd: n("SELECT COALESCE(AVG(cost_usd),0) AS n FROM usage WHERE kind='generate' AND ok=1 AND at>=?", now - 30 * DAY),
      runningJobs: [...jobs.values()].filter((j) => j.status === "running").length,
      ...(billing ? billing.stats() : {}),
      plans: plans(),
    });
  });

  app.get("/api/admin/users", admin, (req, res) => {
    const q = `%${String(req.query.q ?? "").trim().toLowerCase()}%`;
    const rows = db.prepare("SELECT * FROM users WHERE lower(email) LIKE ? OR lower(name) LIKE ? OR lower(office) LIKE ? OR phone LIKE ? OR printf('MN-%04d', id) LIKE upper(?) ORDER BY id DESC LIMIT 300").all(q, q, q, q, q) as unknown as UserRow[];
    res.json(rows.map(adminUser));
  });

  app.get("/api/admin/users/:id", admin, (req, res) => {
    const u = getUser(Number(req.params.id));
    if (!u) { res.status(404).json({ error: "Kullanıcı yok" }); return; }
    res.json({
      user: adminUser(u),
      payments: db.prepare("SELECT * FROM payments WHERE user_id=? ORDER BY at DESC").all(u.id),
      usage: db.prepare("SELECT kind,at,ok,model,input_tokens,output_tokens,cost_usd,detail FROM usage WHERE user_id=? ORDER BY at DESC LIMIT 100").all(u.id),
      sessions: db.prepare("SELECT created_at,last_seen,device FROM sessions WHERE user_id=? ORDER BY last_seen DESC LIMIT 20").all(u.id),
    });
  });

  /** Dondurmayı kaldırır: dondurulduğu süre kadar abonelik (ya da deneme) bitişi ve dönem başı ileri kayar. */
  const unfreeze = (u: UserRow) => {
    if (!u.frozen_at) return;
    const shift = Math.max(0, Date.now() - u.frozen_at);
    if (u.plan_until) {
      if (u.plan_until > u.frozen_at) db.prepare("UPDATE users SET plan_until=plan_until+?, plan_start=COALESCE(plan_start,?)+? WHERE id=?").run(shift, u.frozen_at, shift, u.id);
    } else if (u.trial_until > u.frozen_at) {
      db.prepare("UPDATE users SET trial_until=trial_until+? WHERE id=?").run(shift, u.id);
    }
    db.prepare("UPDATE users SET frozen_at=NULL, frozen_note='' WHERE id=?").run(u.id);
  };

  // ---------- kartla otomatik abonelik ----------
  billing = mountBilling(app, { db, auth, admin, settings, plans, getUser, unfreeze, fetch: o.renderFetch, iyzicoApi: o.iyzicoApi });

  /** Havale/EFT geldikten sonra aboneliği aç ya da uzat */
  app.post("/api/admin/users/:id/activate", admin, (req, res) => {
    const u = getUser(Number(req.params.id));
    const plan = plans().find((p) => p.id === req.body?.plan);
    const months = Math.round(Number(req.body?.months ?? 1));
    if (!u || !plan || !(months >= 1 && months <= 36)) { res.status(400).json({ error: "Kullanıcı, plan ya da ay sayısı geçersiz." }); return; }
    // Ödeme gelince dondurulmuş üyelik de açılır (kalan süre korunarak)
    if (u.frozen_at) { unfreeze(u); Object.assign(u, getUser(u.id)); }
    const now = Date.now();
    if (plan.oneTime) {
      // Tek seferlik paket: bugünden başlar, haklar sıfırdan verilir (önceki paket ya da abonelik yerine geçer)
      const until = now + packageMs(plan);
      db.prepare("UPDATE users SET plan=?, plan_start=?, plan_until=? WHERE id=?").run(plan.id, now, until, u.id);
      const amount = Number(req.body?.amount ?? plan.priceTry);
      db.prepare("INSERT INTO payments (user_id,at,plan,months,amount_try,until,note) VALUES (?,?,?,?,?,?,?)").run(u.id, now, plan.id, 0, Number.isFinite(amount) ? amount : 0, until, String(req.body?.note ?? "").slice(0, 300) || "Tek seferlik paket (havale)");
      res.json(adminUser(getUser(u.id)!));
      return;
    }
    // Süresi bitmemiş abonelik uzatılır; plan değişirse dönem şimdi başlar
    const continuing = u.plan_until && u.plan_until > now;
    const base = continuing ? u.plan_until! : now;
    const until = base + months * 30 * DAY;
    const start = continuing && u.plan === plan.id ? u.plan_start ?? now : now;
    db.prepare("UPDATE users SET plan=?, plan_start=?, plan_until=? WHERE id=?").run(plan.id, start, until, u.id);
    const amount = Number(req.body?.amount ?? plan.priceTry * months);
    db.prepare("INSERT INTO payments (user_id,at,plan,months,amount_try,until,note) VALUES (?,?,?,?,?,?,?)").run(u.id, now, plan.id, months, Number.isFinite(amount) ? amount : 0, until, String(req.body?.note ?? "").slice(0, 300));
    res.json(adminUser(getUser(u.id)!));
  });

  app.post("/api/admin/users/:id/update", admin, (req, res) => {
    const u = getUser(Number(req.params.id));
    if (!u) { res.status(404).json({ error: "Kullanıcı yok" }); return; }
    const b = req.body ?? {};
    if (b.disabled != null) {
      db.prepare("UPDATE users SET disabled=? WHERE id=?").run(b.disabled ? 1 : 0, u.id);
      if (b.disabled) db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
    }
    if (b.note != null) db.prepare("UPDATE users SET note=? WHERE id=?").run(String(b.note).slice(0, 1000), u.id);
    if (b.kind === "bireysel" || b.kind === "mimar") db.prepare("UPDATE users SET kind=? WHERE id=?").run(b.kind, u.id);
    if (b.trialDays != null) db.prepare("UPDATE users SET trial_until=? WHERE id=?").run(Date.now() + Number(b.trialDays) * DAY, u.id);
    if (b.freeze === true && !u.frozen_at) {
      db.prepare("UPDATE users SET frozen_at=?, frozen_note=? WHERE id=?").run(Date.now(), String(b.freezeNote ?? "").slice(0, 300), u.id);
    } else if (b.freeze === false) unfreeze(u);
    if (b.cancelPlan) db.prepare("UPDATE users SET plan_until=?, frozen_at=NULL, frozen_note='' WHERE id=?").run(Date.now(), u.id);
    res.json(adminUser(getUser(u.id)!));
  });

  app.post("/api/admin/users/:id/reset-password", admin, (req, res) => {
    const u = getUser(Number(req.params.id));
    if (!u) { res.status(404).json({ error: "Kullanıcı yok" }); return; }
    const pw = crypto.randomBytes(6).toString("base64url");
    db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(hashPassword(pw), u.id);
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(u.id);
    res.json({ password: pw });
  });

  /** Veritabanı yedeği (tutarlı kopya) */
  app.get("/api/admin/backup", admin, (_req, res) => {
    const file = path.join(os.tmpdir(), `mimarnot-yedek-${Date.now()}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    res.download(file, `mimarnot-yedek-${new Date().toISOString().slice(0, 10)}.db`, () => fs.rm(file, () => {}));
  });

  return app;
}
