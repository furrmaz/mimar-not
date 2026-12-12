// Ofis ekibi ve ortak projeler: bir hesap ekip kurar, başka Planhane hesaplarını e-postayla davet eder.
// Ekip üyeleri ortak projeleri açar, değiştirip yeni sürüm olarak kaydeder; eski sürümler silinmez, karşılaştırılabilir.
// Çakışma: üye, açtığı sürümden sonra başkası kaydetmişse uyarılır (409); yine de kaydederse kendi sürümü en üste eklenir.
import crypto from "node:crypto";
import type { Express, Request, Response, NextFunction } from "express";
import type { DB, UserRow } from "./db";

export interface TeamOptions {
  db: DB;
  auth: (req: Request, res: Response, next: NextFunction) => void;
  /** Ekip sahibinin planına göre en çok kişi (sahip dahil) */
  seats: (owner: UserRow) => number;
}

const MAX_BYTES = 6 * 1024 * 1024;
const MAX_VERSIONS = 300;
const MAX_PROJECTS = 500;

export function openTeamTables(db: DB) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS teams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS team_members (
      team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'uye',
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (team_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS team_invites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      invited_by INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (team_id, email)
    );
    CREATE TABLE IF NOT EXISTS team_projects (
      id TEXT PRIMARY KEY,
      team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      created_by INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      updated_by INTEGER NOT NULL,
      head INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS team_projects_team ON team_projects(team_id);
    CREATE TABLE IF NOT EXISTS team_versions (
      project_id TEXT NOT NULL REFERENCES team_projects(id) ON DELETE CASCADE,
      n INTEGER NOT NULL,
      author_id INTEGER NOT NULL,
      author_name TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      data TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, n)
    );
  `);
}

type Authed = Request & { user: UserRow };
interface TeamRow { id: number; owner_id: number; name: string; created_at: number }
interface ProjectRow { id: string; team_id: number; title: string; created_by: number; created_at: number; updated_at: number; updated_by: number; head: number }

export function mountTeam(app: Express, o: TeamOptions) {
  const { db } = o;
  openTeamTables(db);
  const userOf = (req: Request) => (req as Authed).user;
  const display = (u: { name: string; email: string }) => u.name || u.email.split("@")[0];
  const teamOf = (userId: number) => db.prepare("SELECT t.*, m.role FROM team_members m JOIN teams t ON t.id = m.team_id WHERE m.user_id=?").get(userId) as (TeamRow & { role: string }) | undefined;
  const members = (teamId: number) => db.prepare("SELECT u.id, u.email, u.name, m.role, m.joined_at AS joinedAt, u.last_seen AS lastSeen FROM team_members m JOIN users u ON u.id = m.user_id WHERE m.team_id=? ORDER BY m.role='sahip' DESC, m.joined_at").all(teamId) as { id: number; email: string; name: string; role: string; joinedAt: number; lastSeen: number | null }[];
  const invites = (teamId: number) => db.prepare("SELECT id, email, created_at AS createdAt FROM team_invites WHERE team_id=? ORDER BY id").all(teamId);
  const owner = (t: TeamRow) => db.prepare("SELECT * FROM users WHERE id=?").get(t.owner_id) as unknown as UserRow;
  const teamView = (t: TeamRow & { role: string }) => {
    const list = members(t.id);
    return { id: t.id, name: t.name, role: t.role, ownerId: t.owner_id, seats: o.seats(owner(t)), members: list, invites: t.role === "sahip" ? invites(t.id) : [] };
  };
  const need = (req: Request, res: Response) => {
    const t = teamOf(userOf(req).id);
    if (!t) { res.status(404).json({ error: "Bir ekipte değilsiniz.", code: "no-team" }); return null; }
    return t;
  };
  const project = (t: TeamRow, id: unknown) => (typeof id === "string" && /^[A-Za-z0-9_-]{6,40}$/.test(id) ? db.prepare("SELECT * FROM team_projects WHERE id=? AND team_id=?").get(id, t.id) as ProjectRow | undefined : undefined);
  const name = (id: number) => { const u = db.prepare("SELECT name, email FROM users WHERE id=?").get(id) as { name: string; email: string } | undefined; return u ? display(u) : "Silinmiş hesap"; };
  const cleanData = (v: unknown): string | null => {
    const d = v as { format?: unknown; program?: unknown } | null;
    if (!d || typeof d !== "object" || d.format !== "mimarnot") return null;
    const s = JSON.stringify(d);
    return s.length <= MAX_BYTES ? s : null;
  };
  const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

  // ---------- ekip ----------
  app.get("/api/team", o.auth, (req, res) => {
    const u = userOf(req);
    const t = teamOf(u.id);
    const pending = db.prepare("SELECT i.id, t.name AS team, u.name AS fromName, u.email AS fromEmail, i.created_at AS createdAt FROM team_invites i JOIN teams t ON t.id=i.team_id JOIN users u ON u.id=i.invited_by WHERE lower(i.email)=lower(?)").all(u.email);
    res.json({ team: t ? teamView(t) : null, pending });
  });

  app.post("/api/team", o.auth, (req, res) => {
    const u = userOf(req);
    if (teamOf(u.id)) { res.status(400).json({ error: "Zaten bir ekiptesiniz." }); return; }
    if (o.seats(u) < 2) { res.status(403).json({ error: "Ekip çalışması Profesyonel ve Ofis planlarında var. Planınızı yükseltin.", code: "plan" }); return; }
    const nm = str((req.body ?? {}).name, 120) || u.office || `${display(u)} ekibi`;
    const now = Date.now();
    const id = Number(db.prepare("INSERT INTO teams (owner_id,name,created_at) VALUES (?,?,?)").run(u.id, nm, now).lastInsertRowid);
    db.prepare("INSERT INTO team_members (team_id,user_id,role,joined_at) VALUES (?,?,?,?)").run(id, u.id, "sahip", now);
    res.json({ team: teamView(teamOf(u.id)!) });
  });

  app.post("/api/team/invite", o.auth, (req, res) => {
    const t = need(req, res); if (!t) return;
    if (t.role !== "sahip") { res.status(403).json({ error: "Yalnız ekip sahibi davet gönderebilir." }); return; }
    const email = str((req.body ?? {}).email, 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { res.status(400).json({ error: "Geçerli bir e-posta yazın." }); return; }
    const used = members(t.id).length + (invites(t.id) as unknown[]).length;
    const seats = o.seats(owner(t));
    if (used >= seats) { res.status(400).json({ error: `Planınızda ekip en çok ${seats} kişi olabilir (bekleyen davetler dahil).`, code: "seats" }); return; }
    const existing = db.prepare("SELECT id FROM users WHERE lower(email)=?").get(email) as { id: number } | undefined;
    if (existing && teamOf(existing.id)) { res.status(400).json({ error: "Bu hesap zaten bir ekipte." }); return; }
    db.prepare("INSERT OR IGNORE INTO team_invites (team_id,email,invited_by,created_at) VALUES (?,?,?,?)").run(t.id, email, userOf(req).id, Date.now());
    res.json({ team: teamView(t), registered: !!existing });
  });

  app.delete("/api/team/invites/:id", o.auth, (req, res) => {
    const u = userOf(req);
    const inv = db.prepare("SELECT i.*, t.owner_id FROM team_invites i JOIN teams t ON t.id=i.team_id WHERE i.id=?").get(Number(req.params.id)) as { id: number; email: string; owner_id: number } | undefined;
    // sahip daveti geri alır, davet edilen reddeder
    if (!inv || (inv.owner_id !== u.id && inv.email.toLowerCase() !== u.email.toLowerCase())) { res.status(404).json({ error: "Davet bulunamadı." }); return; }
    db.prepare("DELETE FROM team_invites WHERE id=?").run(inv.id);
    res.json({ ok: true });
  });

  app.post("/api/team/invites/:id/accept", o.auth, (req, res) => {
    const u = userOf(req);
    const inv = db.prepare("SELECT * FROM team_invites WHERE id=?").get(Number(req.params.id)) as { id: number; team_id: number; email: string } | undefined;
    if (!inv || inv.email.toLowerCase() !== u.email.toLowerCase()) { res.status(404).json({ error: "Davet bulunamadı." }); return; }
    if (teamOf(u.id)) { res.status(400).json({ error: "Önce bulunduğunuz ekipten ayrılın." }); return; }
    db.prepare("INSERT INTO team_members (team_id,user_id,role,joined_at) VALUES (?,?,?,?)").run(inv.team_id, u.id, "uye", Date.now());
    db.prepare("DELETE FROM team_invites WHERE id=?").run(inv.id);
    res.json({ team: teamView(teamOf(u.id)!) });
  });

  /** Üyeyi çıkar (sahip) ya da ekipten ayrıl (üye). Sahip ayrılırsa ekip silinir (ortak projeler dahil). */
  app.delete("/api/team/members/:id", o.auth, (req, res) => {
    const t = need(req, res); if (!t) return;
    const u = userOf(req);
    const target = Number(req.params.id);
    if (target !== u.id && t.role !== "sahip") { res.status(403).json({ error: "Yalnız ekip sahibi üye çıkarabilir." }); return; }
    if (target === t.owner_id) {
      if (u.id !== t.owner_id) { res.status(403).json({ error: "Ekip sahibi çıkarılamaz." }); return; }
      db.prepare("DELETE FROM teams WHERE id=?").run(t.id);
      res.json({ team: null, deleted: true });
      return;
    }
    db.prepare("DELETE FROM team_members WHERE team_id=? AND user_id=?").run(t.id, target);
    const still = teamOf(u.id);
    res.json({ team: still ? teamView(still) : null });
  });

  // ---------- ortak projeler ----------
  app.get("/api/team/projects", o.auth, (req, res) => {
    const t = need(req, res); if (!t) return;
    const rows = db.prepare(`SELECT p.id, p.title, p.head, p.created_at AS createdAt, p.updated_at AS updatedAt, p.created_by AS createdBy, p.updated_by AS updatedBy,
      (SELECT label FROM team_versions v WHERE v.project_id=p.id AND v.n=p.head) AS headLabel
      FROM team_projects p WHERE p.team_id=? ORDER BY p.updated_at DESC`).all(t.id) as { createdBy: number; updatedBy: number }[];
    res.json({ projects: rows.map((r) => ({ ...r, createdByName: name(r.createdBy), updatedByName: name(r.updatedBy) })) });
  });

  app.post("/api/team/projects", o.auth, (req, res) => {
    const t = need(req, res); if (!t) return;
    const u = userOf(req);
    const b = (req.body ?? {}) as { data?: unknown; title?: unknown; label?: unknown; summary?: unknown };
    const data = cleanData(b.data);
    if (!data) { res.status(400).json({ error: "Proje okunamadı ya da çok büyük (en çok 6 MB)." }); return; }
    const n = (db.prepare("SELECT COUNT(*) AS n FROM team_projects WHERE team_id=?").get(t.id) as { n: number }).n;
    if (n >= MAX_PROJECTS) { res.status(400).json({ error: `Ekipte en çok ${MAX_PROJECTS} ortak proje olabilir.` }); return; }
    const id = crypto.randomBytes(9).toString("base64url");
    const now = Date.now();
    const title = str(b.title, 160) || "Proje";
    db.prepare("INSERT INTO team_projects (id,team_id,title,created_by,created_at,updated_at,updated_by,head) VALUES (?,?,?,?,?,?,?,1)").run(id, t.id, title, u.id, now, now, u.id);
    db.prepare("INSERT INTO team_versions (project_id,n,author_id,author_name,label,summary,data,size,created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(id, 1, u.id, display(u), str(b.label, 200) || "İlk sürüm", str(b.summary, 400), data, data.length, now);
    res.json({ id, head: 1 });
  });

  app.get("/api/team/projects/:id", o.auth, (req, res) => {
    const t = need(req, res); if (!t) return;
    const p = project(t, req.params.id);
    if (!p) { res.status(404).json({ error: "Ortak proje bulunamadı." }); return; }
    const versions = db.prepare("SELECT n, author_id AS authorId, author_name AS author, label, summary, size, created_at AS createdAt FROM team_versions WHERE project_id=? ORDER BY n DESC").all(p.id);
    res.json({ id: p.id, title: p.title, head: p.head, updatedAt: p.updated_at, versions });
  });

  app.get("/api/team/projects/:id/versions/:n", o.auth, (req, res) => {
    const t = need(req, res); if (!t) return;
    const p = project(t, req.params.id);
    const v = p ? db.prepare("SELECT n, author_name AS author, label, created_at AS createdAt, data FROM team_versions WHERE project_id=? AND n=?").get(p.id, Number(req.params.n)) as { data: string } | undefined : undefined;
    if (!v) { res.status(404).json({ error: "Sürüm bulunamadı." }); return; }
    res.json({ ...v, data: JSON.parse(v.data) });
  });

  /** Yeni sürüm. base: üyenin açtığı sürüm; o arada başkası kaydettiyse force olmadan 409 döner. */
  app.post("/api/team/projects/:id/versions", o.auth, (req, res) => {
    const t = need(req, res); if (!t) return;
    const u = userOf(req);
    const p = project(t, req.params.id);
    if (!p) { res.status(404).json({ error: "Ortak proje bulunamadı." }); return; }
    const b = (req.body ?? {}) as { data?: unknown; label?: unknown; summary?: unknown; base?: unknown; force?: unknown; title?: unknown };
    const data = cleanData(b.data);
    if (!data) { res.status(400).json({ error: "Proje okunamadı ya da çok büyük (en çok 6 MB)." }); return; }
    if (Number(b.base) !== p.head && b.force !== true) {
      const last = db.prepare("SELECT author_name AS author, label, created_at AS createdAt FROM team_versions WHERE project_id=? AND n=?").get(p.id, p.head) as { author: string; label: string; createdAt: number };
      res.status(409).json({ error: `${last.author} siz açtıktan sonra yeni sürüm kaydetti (s${p.head}: ${last.label || "adsız"}).`, code: "conflict", head: p.head, last });
      return;
    }
    const count = (db.prepare("SELECT COUNT(*) AS n FROM team_versions WHERE project_id=?").get(p.id) as { n: number }).n;
    if (count >= MAX_VERSIONS) {
      // en eski, etiketsiz ara sürümleri sil (ilk sürüm kalır)
      db.prepare("DELETE FROM team_versions WHERE project_id=? AND n IN (SELECT n FROM team_versions WHERE project_id=? AND n>1 ORDER BY n LIMIT 20)").run(p.id, p.id);
    }
    const n = p.head + 1, now = Date.now();
    db.prepare("INSERT INTO team_versions (project_id,n,author_id,author_name,label,summary,data,size,created_at) VALUES (?,?,?,?,?,?,?,?,?)").run(p.id, n, u.id, display(u), str(b.label, 200), str(b.summary, 400), data, data.length, now);
    db.prepare("UPDATE team_projects SET head=?, updated_at=?, updated_by=?, title=? WHERE id=?").run(n, now, u.id, str(b.title, 160) || p.title, p.id);
    res.json({ head: n });
  });

  app.delete("/api/team/projects/:id", o.auth, (req, res) => {
    const t = need(req, res); if (!t) return;
    const u = userOf(req);
    const p = project(t, req.params.id);
    if (!p) { res.status(404).json({ error: "Ortak proje bulunamadı." }); return; }
    if (p.created_by !== u.id && t.role !== "sahip") { res.status(403).json({ error: "Ortak projeyi yalnız oluşturan ya da ekip sahibi silebilir." }); return; }
    db.prepare("DELETE FROM team_projects WHERE id=?").run(p.id);
    res.json({ ok: true });
  });
}
