// Müşteri paylaşım bağlantısı: mimar bir projeyi salt okunur bağlantıyla müşterisine gönderir.
// Bağlantıyı bilen herkes projeyi görür (giriş gerekmez) ve yorum bırakabilir; mimar bağlantıyı istediği an kapatır.
// Saklanan veri: bina programı (JSON), ofis adı ve yorumlar. Görüşme notları ve görseller paylaşılmaz.
import crypto from "node:crypto";
import type { Express, Request, Response, NextFunction } from "express";
import type { DB, UserRow } from "./db";

export interface ShareOptions {
  db: DB;
  auth: (req: Request, res: Response, next: NextFunction) => void;
  /** Hesap başına açık bağlantı üst sınırı */
  maxShares?: number;
}

const MAX_BYTES = 1.5 * 1024 * 1024;
const MAX_COMMENTS = 200;

export function mountShare(app: Express, o: ShareOptions) {
  const { db } = o;
  db.exec(`
    CREATE TABLE IF NOT EXISTS shares (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      office TEXT NOT NULL DEFAULT '',
      data TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      views INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS shares_user ON shares(user_id);
    CREATE TABLE IF NOT EXISTS share_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL REFERENCES shares(token) ON DELETE CASCADE,
      name TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      at INTEGER NOT NULL,
      ip TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS share_comments_token ON share_comments(token);
  `);
  // plan üstü yorum konumu (sonradan eklendi)
  const cols = db.prepare("PRAGMA table_info(share_comments)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "pin")) db.exec("ALTER TABLE share_comments ADD COLUMN pin TEXT NOT NULL DEFAULT ''");
  // paylaşım seçenekleri: müşteriye yaklaşık maliyet özeti, akıllı ev (Youvam) sekmesi (sonradan eklendi)
  const scols = db.prepare("PRAGMA table_info(shares)").all() as { name: string }[];
  if (!scols.some((c) => c.name === "opts")) db.exec("ALTER TABLE shares ADD COLUMN opts TEXT NOT NULL DEFAULT ''");
  type Authed = Request & { user: UserRow };
  const userOf = (req: Request) => (req as Authed).user;
  const maxShares = o.maxShares ?? 100;
  const row = (token: string) => db.prepare("SELECT * FROM shares WHERE token=?").get(token) as { token: string; user_id: number; project_id: string; title: string; office: string; data: string; created_at: number; updated_at: number; views: number; opts: string } | undefined;
  const comments = (token: string) => (db.prepare("SELECT id, name, text, at, pin FROM share_comments WHERE token=? ORDER BY id").all(token) as { id: number; name: string; text: string; at: number; pin: string }[])
    .map((c) => { let pin = null; try { pin = c.pin ? JSON.parse(c.pin) : null; } catch { /* bozuk */ } return { ...c, pin }; });
  /** Yorum konumunu doğrula: kat seviyesi ve metre cinsinden makul koordinatlar */
  const cleanPin = (p: unknown): string => {
    const o = p as { level?: unknown; x?: unknown; y?: unknown; block?: unknown } | null;
    if (!o || typeof o !== "object") return "";
    const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && isFinite(v) && v >= lo && v <= hi;
    if (!num(o.level, -5, 60) || !num(o.x, -50, 500) || !num(o.y, -50, 500)) return "";
    const pin: { level: number; x: number; y: number; block?: number } = { level: Math.round(o.level as number), x: Math.round((o.x as number) * 100) / 100, y: Math.round((o.y as number) * 100) / 100 };
    if (num(o.block, 0, 200)) pin.block = Math.round(o.block as number);
    return JSON.stringify(pin);
  };
  /** Paylaşım seçeneklerini doğrula: yalnız bilinen alanlar, sayılar sınırlı */
  const cleanOpts = (v: unknown): string => {
    const o = v as { cost?: unknown; smart?: unknown } | null;
    if (!o || typeof o !== "object") return "";
    const out: { cost?: unknown; smart?: boolean } = {};
    const n = (x: unknown) => (typeof x === "number" && isFinite(x) && x >= 0 && x < 1e13 ? Math.round(x) : 0);
    const str = (x: unknown, max = 60) => String(x ?? "").slice(0, max);
    const c = o.cost as { low?: unknown; high?: unknown; perM2?: unknown; gross?: unknown; quality?: unknown; priceDate?: unknown; groups?: unknown; excluded?: unknown } | undefined;
    if (c && typeof c === "object" && n(c.high) > 0) {
      out.cost = {
        low: n(c.low), high: n(c.high), perM2: n(c.perM2), gross: n(c.gross), quality: str(c.quality), priceDate: str(c.priceDate),
        groups: Array.isArray(c.groups) ? c.groups.slice(0, 8).map((g: { group?: unknown; total?: unknown }) => ({ group: str(g?.group), total: n(g?.total) })) : [],
        excluded: Array.isArray(c.excluded) ? c.excluded.slice(0, 10).map((x: unknown) => str(x, 120)) : [],
      };
    }
    if (o.smart === true) out.smart = true;
    return Object.keys(out).length ? JSON.stringify(out) : "";
  };
  const validToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{16,40}$/.test(t);

  // yorum hız sınırı: IP başına 10 dakikada 10 yorum
  const hits = new Map<string, number[]>();
  const limited = (ip: string) => {
    const now = Date.now();
    const list = (hits.get(ip) ?? []).filter((t) => now - t < 600_000);
    list.push(now);
    hits.set(ip, list);
    if (hits.size > 5000) hits.clear();
    return list.length > 10;
  };

  /** Bağlantı oluştur ya da (aynı proje için varsa) içeriğini güncelle. */
  app.post("/api/share", o.auth, (req, res) => {
    const u = userOf(req);
    if (u.disabled) { res.status(403).json({ error: "Hesabınız kapatılmış.", code: "disabled" }); return; }
    const b = (req.body ?? {}) as { program?: unknown; title?: unknown; projectId?: unknown; opts?: unknown };
    const opts = cleanOpts(b.opts);
    const p = b.program as { floors?: unknown; footprint?: unknown; projectName?: unknown } | undefined;
    if (!p || typeof p !== "object" || !Array.isArray(p.floors) || !p.footprint) { res.status(400).json({ error: "Paylaşılacak proje bulunamadı. Önce projeyi üretin." }); return; }
    const data = JSON.stringify(p);
    if (data.length > MAX_BYTES) { res.status(413).json({ error: "Proje paylaşmak için çok büyük." }); return; }
    const title = String(b.title ?? p.projectName ?? "Proje").trim().slice(0, 160) || "Proje";
    const projectId = String(b.projectId ?? "").slice(0, 80);
    const now = Date.now();
    const old = projectId ? db.prepare("SELECT token FROM shares WHERE user_id=? AND project_id=?").get(u.id, projectId) as { token: string } | undefined : undefined;
    if (old) {
      db.prepare("UPDATE shares SET title=?, office=?, data=?, updated_at=?, opts=? WHERE token=?").run(title, u.office || u.name, data, now, opts, old.token);
      res.json({ token: old.token, updated: true });
      return;
    }
    const n = (db.prepare("SELECT COUNT(*) AS n FROM shares WHERE user_id=?").get(u.id) as { n: number }).n;
    if (n >= maxShares) { res.status(400).json({ error: `En çok ${maxShares} paylaşım bağlantısı açık olabilir. Eskilerini kapatın.` }); return; }
    const token = crypto.randomBytes(15).toString("base64url");
    db.prepare("INSERT INTO shares (token,user_id,project_id,title,office,data,created_at,updated_at,opts) VALUES (?,?,?,?,?,?,?,?,?)").run(token, u.id, projectId, title, u.office || u.name, data, now, now, opts);
    res.json({ token, updated: false });
  });

  app.get("/api/share", o.auth, (req, res) => {
    const u = userOf(req);
    const rows = db.prepare(`SELECT s.token, s.project_id AS projectId, s.title, s.created_at AS createdAt, s.updated_at AS updatedAt, s.views, s.opts,
      (SELECT COUNT(*) FROM share_comments c WHERE c.token = s.token) AS comments,
      (SELECT MAX(at) FROM share_comments c WHERE c.token = s.token) AS lastCommentAt
      FROM shares s WHERE s.user_id=? ORDER BY s.updated_at DESC`).all(u.id);
    res.json({ shares: rows });
  });

  app.get("/api/share/:token/comments", o.auth, (req, res) => {
    const s = validToken(req.params.token) ? row(req.params.token) : undefined;
    if (!s || s.user_id !== userOf(req).id) { res.status(404).json({ error: "Bağlantı bulunamadı." }); return; }
    res.json({ comments: comments(s.token) });
  });

  app.delete("/api/share/:token", o.auth, (req, res) => {
    const s = validToken(req.params.token) ? row(req.params.token) : undefined;
    if (!s || s.user_id !== userOf(req).id) { res.status(404).json({ error: "Bağlantı bulunamadı." }); return; }
    db.prepare("DELETE FROM share_comments WHERE token=?").run(s.token);
    db.prepare("DELETE FROM shares WHERE token=?").run(s.token);
    res.json({ ok: true });
  });

  // ---------- herkese açık (bağlantıyı bilen) ----------
  app.get("/api/public/share/:token", (req, res) => {
    const s = validToken(req.params.token) ? row(req.params.token) : undefined;
    if (!s) { res.status(404).json({ error: "Bu paylaşım bağlantısı kapatılmış ya da hatalı." }); return; }
    db.prepare("UPDATE shares SET views = views + 1 WHERE token=?").run(s.token);
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    let opts: { cost?: unknown; smart?: boolean } = {};
    try { opts = s.opts ? JSON.parse(s.opts) : {}; } catch { /* bozuk */ }
    // akıllı ev teklifinde mimarın Planhane referans kodu (Youvam iş ortaklığı)
    const ref = opts.smart ? `MN-${String(s.user_id).padStart(4, "0")}` : undefined;
    res.json({ title: s.title, office: s.office, updatedAt: s.updated_at, program: JSON.parse(s.data), comments: comments(s.token), cost: opts.cost ?? null, smart: !!opts.smart, ref });
  });

  app.post("/api/public/share/:token/comments", (req, res) => {
    const s = validToken(req.params.token) ? row(req.params.token) : undefined;
    if (!s) { res.status(404).json({ error: "Bu paylaşım bağlantısı kapatılmış ya da hatalı." }); return; }
    const ip = req.ip ?? "";
    if (limited(ip)) { res.status(429).json({ error: "Çok sık yorum gönderdiniz, birkaç dakika sonra deneyin." }); return; }
    const b = (req.body ?? {}) as { name?: unknown; text?: unknown; pin?: unknown };
    const text = String(b.text ?? "").trim().slice(0, 2000);
    const name = String(b.name ?? "").trim().slice(0, 80);
    if (text.length < 2) { res.status(400).json({ error: "Yorum boş olamaz." }); return; }
    const n = (db.prepare("SELECT COUNT(*) AS n FROM share_comments WHERE token=?").get(s.token) as { n: number }).n;
    if (n >= MAX_COMMENTS) { res.status(400).json({ error: "Bu bağlantıda yorum sınırına ulaşıldı. Mimarınızla doğrudan iletişime geçin." }); return; }
    db.prepare("INSERT INTO share_comments (token,name,text,at,ip,pin) VALUES (?,?,?,?,?,?)").run(s.token, name, text, Date.now(), ip, cleanPin(b.pin));
    res.json({ comments: comments(s.token) });
  });
}
