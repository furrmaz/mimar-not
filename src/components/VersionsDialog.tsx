import { useEffect, useMemo, useState } from "react";
import type { Program } from "../shared/schema";
import { toProjectFile, type Project } from "../store";
import { CloudError, createTeamProject, getTeam, getTeamProject, getTeamVersion, requestAccountDialog, saveTeamVersion, signedIn, type Team, type TeamVersion } from "../cloud";
import { compareVersions, diffSummary } from "../geometry/versiondiff";
import { CompareView } from "./CompareView";

/** Ortak projeye gönderilen içerik: geri alma geçmişi gönderilmez (sürümler zaten geçmiştir) */
export function teamPayload(p: Project) {
  return JSON.parse(toProjectFile({ ...p, history: undefined })) as Record<string, unknown>;
}

interface Entry { key: string; label: string; sub: string; load: () => Promise<Program> }
const when = (t: number) => new Date(t).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Sürümler: ekipteki ortak sürümler ve bu cihazdaki geri alma geçmişi; iki sürüm seçilip karşılaştırılır. */
export function VersionsDialog({ project, onApply, onClose }: { project: Project; onApply: (patch: Partial<Project>) => void; onClose: () => void }) {
  const [team, setTeam] = useState<Team | null | undefined>(signedIn() ? undefined : null);
  const [versions, setVersions] = useState<TeamVersion[] | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pick, setPick] = useState<{ a?: string; b?: string }>({});
  const [cmp, setCmp] = useState<{ a: Program; b: Program; la: string; lb: string } | null>(null);
  const link = project.team;

  const loadVersions = async () => {
    if (!link) return;
    try { const r = await getTeamProject(link.id); setVersions(r.versions); }
    catch (e) { setErr((e as Error).message); setVersions([]); }
  };
  useEffect(() => {
    if (!signedIn()) return;
    getTeam().then((r) => setTeam(r.team), () => setTeam(null));
    void loadVersions();
  }, [link?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Şu anki sürüme göre otomatik sürüm notu
  const auto = useMemo(() => {
    const prev = project.history?.[project.history.length - 1]?.program;
    if (!prev || !project.program) return "";
    try { return diffSummary(compareVersions(prev, project.program)); } catch { return ""; }
  }, [project.program, project.history]);

  const entries: Entry[] = [];
  if (project.program) entries.push({ key: "cur", label: "Şu anki çalışma", sub: link ? `s${link.head} üzerine` : "bu cihazda", load: async () => project.program! });
  for (const v of versions ?? []) entries.push({ key: `t${v.n}`, label: `s${v.n} · ${v.label || "adsız sürüm"}`, sub: `${v.author} · ${when(v.createdAt)}`, load: async () => ((await getTeamVersion(link!.id, v.n)).data as { program: Program }).program });
  (project.history ?? []).slice().reverse().forEach((h, i) => entries.push({ key: `h${i}`, label: h.label, sub: `geri alma geçmişi · ${when(h.at)}`, load: async () => h.program }));

  const save = async (force = false) => {
    if (!link || !project.program) return;
    setBusy(true); setErr(null); setMsg(null);
    try {
      const r = await saveTeamVersion(link.id, { data: teamPayload(project), base: link.head, label: label.trim() || auto || "Güncelleme", summary: auto, title: project.title, force });
      onApply({ team: { id: link.id, head: r.head } });
      setLabel(""); setMsg(`s${r.head} olarak kaydedildi. Ekibiniz bu sürümü görür.`);
      await loadVersions();
    } catch (e) {
      if (e instanceof CloudError && e.code === "conflict") {
        if (confirm(`${e.message}\n\nKendi sürümünüzü yine de en üste kaydetmek ister misiniz? Diğer sürüm silinmez; sonra ikisini karşılaştırabilirsiniz.`)) { setBusy(false); return save(true); }
      } else setErr((e as Error).message);
    } finally { setBusy(false); }
  };
  const share = async () => {
    if (!project.program) return;
    setBusy(true); setErr(null);
    try {
      const r = await createTeamProject(teamPayload(project), project.title, label.trim() || "İlk sürüm", auto);
      onApply({ team: { id: r.id, head: r.head } });
      setMsg("Proje ekibinizle paylaşıldı. Ekip arkadaşlarınız Ekip penceresinden açabilir.");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const open = async (v: TeamVersion) => {
    if (!link) return;
    if (!confirm(`s${v.n} (${v.label || "adsız"}) açılsın mı? Şu anki çalışmanız geri alma geçmişine eklenir.`)) return;
    setBusy(true); setErr(null);
    try {
      const d = (await getTeamVersion(link.id, v.n)).data as { program: Program | null; notes?: string; brief?: Project["brief"]; planNotes?: Project["planNotes"]; refImages?: string[] };
      const hist = project.program ? [...(project.history ?? []), { program: project.program, label: `s${v.n} açılmadan önce`, at: Date.now() }].slice(-10) : project.history;
      onApply({ program: d.program, notes: d.notes ?? project.notes, brief: d.brief ?? project.brief, planNotes: d.planNotes ?? project.planNotes, refImages: d.refImages ?? project.refImages, history: hist, team: { id: link.id, head: Math.max(...(versions ?? []).map((x) => x.n), v.n) } });
      setMsg(`s${v.n} açıldı.`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const compare = async () => {
    const ea = entries.find((e) => e.key === pick.a), eb = entries.find((e) => e.key === pick.b);
    if (!ea || !eb) return;
    setBusy(true); setErr(null);
    try { const [a, b] = await Promise.all([ea.load(), eb.load()]); setCmp({ a, b, la: ea.label, lb: eb.label }); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const newest = versions?.[0]?.n ?? 0;

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal versions-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="ver-title">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 id="ver-title" style={{ margin: 0 }}>{cmp ? "Sürüm karşılaştırması" : "Sürümler"}</h2>
          {cmp && <button className="btn ghost small" onClick={() => setCmp(null)}>← Sürüm listesi</button>}
        </div>
        {cmp ? <CompareView a={cmp.a} b={cmp.b} labelA={cmp.la} labelB={cmp.lb} /> : (
          <>
            <section className="ver-team">
              {!signedIn() && <p className="muted small">Ekibinizle ortak çalışmak için <button className="link" onClick={() => requestAccountDialog("Ekip çalışması için Planhane hesabınıza giriş yapın.")}>giriş yapın</button>. Aşağıdaki geri alma geçmişini yine karşılaştırabilirsiniz.</p>}
              {signedIn() && team === undefined && <p className="muted small">Yükleniyor…</p>}
              {signedIn() && team === null && !link && <p className="muted small">Ekip kurmak ya da bir ekibe katılmak için üst menüdeki <b>Ekip</b> düğmesini kullanın.</p>}
              {(link || team) && project.program && (
                <div className="ver-save">
                  <input placeholder={auto ? `Sürüm notu (boş bırakılırsa: ${auto})` : "Sürüm notu, ör. müşteriyle 2. görüşme sonrası"} value={label} maxLength={200} onChange={(e) => setLabel(e.target.value)} />
                  {link
                    ? <button className="btn primary small" disabled={busy} onClick={() => void save()}>{busy ? "Kaydediliyor…" : "Yeni sürüm kaydet"}</button>
                    : <button className="btn primary small" disabled={busy} onClick={() => void share()}>{busy ? "Paylaşılıyor…" : `${team!.name} ekibiyle paylaş`}</button>}
                </div>
              )}
              {link && newest > link.head && <p className="warn-box small" style={{ margin: "6px 0" }}>Ekipte daha yeni bir sürüm var (s{newest}). Açmadan kaydederseniz uyarı alırsınız; önce karşılaştırabilirsiniz.</p>}
              {msg && <p className="muted small">{msg}</p>}
              {err && <p className="error small">{err}</p>}
            </section>
            <table className="ver-table">
              <thead><tr><th>A</th><th>B</th><th>Sürüm</th><th /></tr></thead>
              <tbody>
                {entries.map((e) => {
                  const tv = e.key.startsWith("t") ? versions?.find((v) => `t${v.n}` === e.key) : undefined;
                  return (
                    <tr key={e.key} className={tv && link && tv.n === link.head ? "cur" : ""}>
                      <td><input type="radio" name="vA" checked={pick.a === e.key} onChange={() => setPick({ ...pick, a: e.key })} /></td>
                      <td><input type="radio" name="vB" checked={pick.b === e.key} onChange={() => setPick({ ...pick, b: e.key })} /></td>
                      <td><b>{e.label}</b><div className="muted small">{e.sub}{tv?.summary ? ` · ${tv.summary}` : ""}</div></td>
                      <td>{tv && <button className="btn ghost small" disabled={busy} onClick={() => void open(tv)}>Aç</button>}</td>
                    </tr>
                  );
                })}
                {!entries.length && <tr><td colSpan={4} className="muted">Henüz sürüm yok. Projeyi üretin ya da düzeltme yapın.</td></tr>}
              </tbody>
            </table>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span className="muted small">İki sürüm seçin (A eski, B yeni): alanlar, odalar, maliyet ve planlar yan yana karşılaştırılır.</span>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn" disabled={busy || !pick.a || !pick.b || pick.a === pick.b} onClick={() => void compare()}>Karşılaştır</button>
                <button className="btn ghost" onClick={onClose}>Kapat</button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
