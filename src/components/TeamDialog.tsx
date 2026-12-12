import { useEffect, useState } from "react";
import { acceptInvite, cachedMe, cancelInvite, createTeam, deleteTeamProject, fmtDate, getTeam, getTeamVersion, inviteToTeam, listTeamProjects, removeMember, signedIn, type Team, type TeamInvite, type TeamProject } from "../cloud";

/** Ekip: ofisteki mimarlar, davetler ve ortak projeler. */
export function TeamDialog({ onClose, onAccount, onOpen }: {
  onClose: () => void; onAccount: () => void;
  /** Ortak projenin son sürümünü yerel projeye aç */
  onOpen: (p: { id: string; head: number; title: string; data: unknown }) => void;
}) {
  const [team, setTeam] = useState<Team | null | undefined>(undefined);
  const [pending, setPending] = useState<TeamInvite[]>([]);
  const [projects, setProjects] = useState<TeamProject[] | null>(null);
  const [name, setName] = useState(() => cachedMe()?.office ?? "");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const me = cachedMe();

  const load = async () => {
    try {
      const r = await getTeam();
      setTeam(r.team); setPending(r.pending);
      setProjects(r.team ? await listTeamProjects() : null);
    } catch (e) { setErr((e as Error).message); setTeam(null); }
  };
  useEffect(() => { if (signedIn()) void load(); }, []);
  const run = async (f: () => Promise<unknown>, ok?: string) => {
    setBusy(true); setErr(null); setMsg(null);
    try { await f(); if (ok) setMsg(ok); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (!signedIn()) {
    return (
      <div className="modal-bg" onClick={onClose}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <h2>Ekip</h2>
          <p>Ofisinizdeki mimarlarla aynı projede çalışmak için Planhane hesabınıza giriş yapın.</p>
          <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}><button className="btn" onClick={onAccount}>Giriş yap</button><button className="btn ghost" onClick={onClose}>Kapat</button></div>
        </div>
      </div>
    );
  }
  const owner = team?.role === "sahip";
  const used = team ? team.members.length + team.invites.length : 0;
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal team-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="team-title">
        <h2 id="team-title">{team ? team.name : "Ekip"}</h2>
        {team === undefined && <p className="muted">Yükleniyor…</p>}
        {pending.length > 0 && (
          <section className="card questions">
            <h3>Ekip davetleri</h3>
            {pending.map((p) => (
              <div key={p.id} className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span><b>{p.team}</b> <span className="muted small">· {p.fromName || p.fromEmail} davet etti</span></span>
                <span className="row" style={{ gap: 6 }}>
                  <button className="btn small primary" disabled={busy || !!team} title={team ? "Önce bulunduğunuz ekipten ayrılın" : ""} onClick={() => void run(() => acceptInvite(p.id), "Ekibe katıldınız.")}>Katıl</button>
                  <button className="btn small ghost" disabled={busy} onClick={() => void run(() => cancelInvite(p.id))}>Reddet</button>
                </span>
              </div>
            ))}
          </section>
        )}
        {team === null && (
          <section>
            <p className="muted small" style={{ marginTop: 0 }}>Ekip kurun, ofisinizdeki mimarları e-postalarıyla davet edin. Ortak projeleri herkes açar, değiştirir ve yeni sürüm olarak kaydeder; eski sürümler silinmez, iki sürüm yan yana karşılaştırılır. Her mimar kendi hesabının üretim hakkını kullanır.</p>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input placeholder="Ekip adı, ör. ofisinizin adı" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
              <button className="btn primary" disabled={busy} onClick={() => void run(() => createTeam(name.trim()), "Ekip kuruldu. Şimdi ekip arkadaşlarınızı davet edin.")}>Ekip kur</button>
            </div>
          </section>
        )}
        {team && (
          <>
            <section>
              <h3>Ekip üyeleri <span className="muted small">({used} / {team.seats} kişi)</span></h3>
              <ul className="team-list">
                {team.members.map((m) => (
                  <li key={m.id}>
                    <span><b>{m.name || m.email}</b> <span className="muted small">{m.email}{m.role === "sahip" ? " · ekip sahibi" : ""}{m.id === me?.id ? " · siz" : ""}</span></span>
                    {owner && m.role !== "sahip" && <button className="link small" disabled={busy} onClick={() => confirm(`${m.name || m.email} ekipten çıkarılsın mı?`) && void run(() => removeMember(m.id))}>Çıkar</button>}
                  </li>
                ))}
                {team.invites.map((i) => (
                  <li key={"i" + i.id}><span>{i.email} <span className="muted small">· davet bekliyor</span></span>{owner && <button className="link small" disabled={busy} onClick={() => void run(() => cancelInvite(i.id))}>Geri al</button>}</li>
                ))}
              </ul>
              {owner && (
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <input type="email" placeholder="Mimarın Planhane e-postası" value={email} onChange={(e) => setEmail(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
                  <button className="btn" disabled={busy || !email.includes("@") || used >= team.seats} onClick={() => void run(async () => { const r = await inviteToTeam(email.trim()); setEmail(""); if (!r.registered) setMsg("Davet kaydedildi. Bu e-postayla Planhane'ye kaydolduğunda Ekip penceresinde daveti görür."); }, "Davet gönderildi. Ekip arkadaşınız Ekip penceresinde daveti görür.")}>Davet et</button>
                </div>
              )}
              {owner && used >= team.seats && <p className="muted small">Planınızdaki kişi sınırına ulaştınız. Daha büyük ekip için Ofis planına geçin.</p>}
            </section>
            <section>
              <h3>Ortak projeler ({projects?.length ?? 0})</h3>
              {projects && projects.length === 0 && <p className="muted small">Henüz ortak proje yok. Bir projeyi açıp <b>Sürümler</b> penceresinden “ekiple paylaş”ı seçin.</p>}
              <ul className="team-list">
                {(projects ?? []).map((p) => (
                  <li key={p.id}>
                    <span><b>{p.title}</b> <span className="muted small">s{p.head}{p.headLabel ? ` · ${p.headLabel}` : ""} · {p.updatedByName}, {fmtDate(p.updatedAt)}</span></span>
                    <span className="row" style={{ gap: 6 }}>
                      <button className="btn small" disabled={busy} onClick={() => void run(async () => { const v = await getTeamVersion(p.id, p.head); onOpen({ id: p.id, head: p.head, title: p.title, data: v.data }); onClose(); })}>Aç</button>
                      {(owner || p.createdByName === (me?.name || me?.email?.split("@")[0])) && <button className="link small" disabled={busy} onClick={() => confirm(`"${p.title}" ve bütün sürümleri ekipten silinsin mi? Bilgisayarınızdaki kopyalar kalır.`) && void run(() => deleteTeamProject(p.id))}>Sil</button>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
            <div className="row" style={{ justifyContent: "flex-start" }}>
              <button className="link small" disabled={busy} onClick={() => confirm(owner ? "Ekip kapatılsın mı? Ortak projeler ve sürümleri sunucudan silinir (bilgisayarlardaki kopyalar kalır)." : "Ekipten ayrılmak istiyor musunuz?") && void run(() => removeMember(me!.id))}>{owner ? "Ekibi kapat" : "Ekipten ayrıl"}</button>
            </div>
          </>
        )}
        {msg && <p className="muted small">{msg}</p>}
        {err && <p className="error small">{err}</p>}
        <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn ghost" onClick={onClose}>Kapat</button></div>
      </div>
    </div>
  );
}
