import { useEffect, useState } from "react";
import type { Program } from "../shared/schema";
import { buildLayout } from "../geometry/layout";
import { blockView } from "../geometry/blocks";
import { QUALITY, costNotes, costReport, loadCostSettings } from "../geometry/costreport";
import { costBlocksOf } from "./AreasPanel";
import { CloudError, type ShareOpts, createShare, deleteShare, fmtDate, listShares, requestAccountDialog, shareComments, shareUrl, signedIn, type ShareComment, type ShareRow } from "../cloud";

const OPT_KEY = "planhane.share.opts";

/** Müşteriyle paylaş: salt okunur bağlantı oluşturur, yorumları gösterir. */
export function ShareDialog({ program, projectId, onClose }: { program: Program; projectId: string; onClose: () => void }) {
  const [rows, setRows] = useState<ShareRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [comments, setComments] = useState<Record<string, ShareComment[]>>({});
  const mine = rows?.find((r) => r.projectId === projectId) ?? null;
  const [opt, setOpt] = useState<{ cost: boolean; smart: boolean }>(() => { try { return { cost: false, smart: true, ...JSON.parse(localStorage.getItem(OPT_KEY) ?? "{}") }; } catch { return { cost: false, smart: true }; } });
  // var olan bağlantının seçenekleri sunucudakiyle gösterilir
  useEffect(() => {
    if (!mine) return;
    try { const o = mine.opts ? JSON.parse(mine.opts) as { cost?: unknown; smart?: boolean } : {}; setOpt({ cost: !!o.cost, smart: !!o.smart }); } catch { /* yok say */ }
  }, [mine?.token, mine?.opts]); // eslint-disable-line react-hooks/exhaustive-deps
  const shareOpts = (o = opt): ShareOpts => {
    const out: ShareOpts = {};
    if (o.smart) out.smart = true;
    if (o.cost) {
      try {
        const view = blockView(program);
        const L = buildLayout(view);
        const r = costReport(costBlocksOf(view, L), loadCostSettings());
        out.cost = { low: r.low, high: r.high, perM2: r.perM2, gross: r.gross, quality: QUALITY[r.quality].label, priceDate: r.priceDate, groups: [...r.groups, ...(r.contingency > 0 ? [{ group: "Genel giderler", total: r.contingency }] : [])], excluded: costNotes(r).excluded };
      } catch { /* maliyet hesaplanamazsa gönderilmez */ }
    }
    return out;
  };

  const load = async () => {
    try {
      const list = await listShares();
      setRows(list);
      const cur = list.find((r) => r.projectId === projectId);
      if (cur?.comments) setComments((c) => ({ ...c }));
      if (cur) setComments({ [cur.token]: await shareComments(cur.token) });
    } catch (e) { setErr((e as Error).message); setRows([]); }
  };
  useEffect(() => { if (signedIn()) void load(); else setRows([]); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const publish = async () => {
    if (!signedIn()) { requestAccountDialog("Müşteriyle paylaşmak için Planhane hesabınıza giriş yapın."); return; }
    setBusy(true); setErr(null);
    try {
      // görüşme notları, görseller ve geçmiş paylaşılmaz; yalnız bina programı gider
      await createShare(program, projectId, program.projectName, shareOpts());
      await load();
    } catch (e) { setErr(e instanceof CloudError ? e.message : "Bağlantı oluşturulamadı."); }
    finally { setBusy(false); }
  };
  const toggle = async (k: "cost" | "smart", v: boolean) => {
    const next = { ...opt, [k]: v };
    setOpt(next);
    try { localStorage.setItem(OPT_KEY, JSON.stringify(next)); } catch { /* yok say */ }
    if (!mine) return;
    setBusy(true); setErr(null);
    try { await createShare(program, projectId, program.projectName, shareOpts(next)); await load(); }
    catch (e) { setErr(e instanceof CloudError ? e.message : "Bağlantı güncellenemedi."); }
    finally { setBusy(false); }
  };
  const close = async (token: string) => {
    if (!confirm("Bağlantı kapatılsın mı? Müşteriniz artık projeyi açamaz, yorumlar silinir.")) return;
    setBusy(true);
    try { await deleteShare(token); await load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { prompt("Bağlantıyı kopyalayın:", url); }
  };
  const url = mine ? shareUrl(mine.token) : "";
  const wa = mine ? `https://wa.me/?text=${encodeURIComponent(`${program.projectName} ön tasarımı: ${url}`)}` : "";

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal share-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="share-title">
        <h2 id="share-title">Müşteriyle paylaş</h2>
        <p className="muted small" style={{ margin: 0 }}>Müşteriniz bağlantıyı telefonundan ya da bilgisayarından açar; sunum turunu izler (havadan, cepheler, odalar, gün batımı, gece), odaların içinde gezer, planlara ve cephelere bakar, plan üstüne işaretleyerek yorum bırakır. Giriş yapması gerekmez. Görüşme notlarınız ve görselleriniz paylaşılmaz.</p>
        <div className="share-opts">
          <label className="check"><input type="checkbox" checked={opt.cost} disabled={busy} onChange={(e) => void toggle("cost", e.target.checked)} /> Yaklaşık maliyet özetini göster <span className="muted small">(toplam aralık, m² başına, dağılım; birim fiyatlarınız gönderilmez)</span></label>
          <label className="check"><input type="checkbox" checked={opt.smart} disabled={busy} onChange={(e) => void toggle("smart", e.target.checked)} /> Akıllı ev sekmesi ve “Akıllı ev teklifi al” <span className="muted small">(Youvam; teklif talebi referans kodunuzla gelir)</span></label>
        </div>
        {rows === null && <p className="muted">Yükleniyor…</p>}
        {rows !== null && !mine && <button className="btn" disabled={busy} onClick={publish}>{busy ? "Oluşturuluyor…" : "Paylaşım bağlantısı oluştur"}</button>}
        {mine && (
          <>
            <div className="share-link"><input readOnly value={url} onFocus={(e) => e.currentTarget.select()} /><button className="btn small" onClick={() => copy(url)}>{copied ? "Kopyalandı" : "Kopyala"}</button></div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <a className="btn ghost small" href={wa} target="_blank" rel="noreferrer">WhatsApp ile gönder</a>
              <button className="btn ghost small" disabled={busy} onClick={publish} title="Projede yaptığınız son değişiklikleri aynı bağlantıya yansıtır">{busy ? "Güncelleniyor…" : "Bağlantıyı güncelle"}</button>
              <button className="btn ghost small" disabled={busy} onClick={() => close(mine.token)}>Bağlantıyı kapat</button>
            </div>
            <div className="muted small">Son güncelleme {fmtDate(mine.updatedAt)} · {mine.views} görüntülenme. Bağlantı, siz güncelleyene kadar o günkü projeyi gösterir.</div>
            <h3 style={{ margin: "6px 0 0", fontSize: 15 }}>Müşteri yorumları ({comments[mine.token]?.length ?? mine.comments})</h3>
            {(comments[mine.token] ?? []).length === 0 && <p className="muted small" style={{ margin: 0 }}>Henüz yorum yok.</p>}
            <ul className="share-comments">
              {(comments[mine.token] ?? []).slice().reverse().map((c) => (
                <li key={c.id}>{c.pin && <span className="pin-tag">📍 plan</span>}<b>{c.name || "Müşteri"}</b> <span className="muted small">{new Date(c.at).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span><div>{c.text}</div></li>
              ))}
            </ul>
          </>
        )}
        {err && <p className="error" style={{ margin: 0 }}>{err}</p>}
        {rows && rows.filter((r) => r.projectId !== projectId).length > 0 && (
          <details>
            <summary className="small">Diğer projelerin bağlantıları ({rows.filter((r) => r.projectId !== projectId).length})</summary>
            <ul className="share-comments">
              {rows.filter((r) => r.projectId !== projectId).map((r) => (
                <li key={r.token}><b>{r.title}</b> <span className="muted small">{fmtDate(r.updatedAt)} · {r.comments} yorum · {r.views} görüntülenme</span>
                  <div><button className="link" onClick={() => copy(shareUrl(r.token))}>Bağlantıyı kopyala</button> · <button className="link" onClick={() => close(r.token)}>Kapat</button></div></li>
              ))}
            </ul>
          </details>
        )}
        <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn ghost" onClick={onClose}>Kapat</button></div>
      </div>
    </div>
  );
}
