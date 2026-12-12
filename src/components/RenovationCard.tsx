import { useMemo } from "react";
import type { Program } from "../shared/schema";
import type { Reno } from "../store";
import { compareStats } from "../geometry/compare";

/**
 * Mevcut plan üzerinden çalışma: 1) rölöveden / eski projeden mevcut durumu çıkar, 2) tadilat ya da kentsel dönüşüm önerisi üret,
 * 3) "Mevcut ↔ Öneri" sekmesinde karşılaştır.
 */
export function RenovationCard(props: {
  existing: Program | null | undefined;
  program: Program | null;
  reno: Reno | undefined;
  hasRefs: boolean;
  busy: boolean;
  onExtract: () => void;
  onUseCurrent: () => void;
  onPropose: (r: Reno) => void;
  onReno: (r: Reno) => void;
  onCompare: () => void;
  onClear: () => void;
}) {
  const { existing, program, busy } = props;
  const reno: Reno = props.reno ?? { mode: "tadilat" };
  const sum = useMemo(() => {
    if (!existing) return null;
    try {
      const s = compareStats(existing, existing);
      const g = (k: string) => s.find((x) => x.key === k)?.before ?? 0;
      return `${g("floors")} kat · ${g("units") > 1 ? `${g("units")} bağımsız bölüm · ` : ""}${Math.round(g("gross"))} m² brüt`;
    } catch { return null; }
  }, [existing]);
  const proposalDiffers = Boolean(existing && program && JSON.stringify(existing) !== JSON.stringify(program));
  return (
    <details className="brief reno" open={Boolean(existing)}>
      <summary>Mevcut plandan tadilat / kentsel dönüşüm{existing ? " ✓" : ""}</summary>
      <div className="muted small">Eski projeyi ya da rölöveyi (PDF, DXF, fotoğraf) yukarıdaki görsellere ekleyin, müşterinin isteklerini notlara yazın. Planhane önce binanın bugünkü halini çıkarır, sonra öneriyi üretir ve ikisini karşılaştırır.</div>
      <ol className="reno-steps">
        <li>
          <b>Mevcut durum</b>{" "}
          {existing ? <span className="muted small">{sum}</span> : <span className="muted small">henüz yok</span>}
          <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 4 }}>
            <button className="btn small" disabled={busy || !props.hasRefs} onClick={props.onExtract} title={props.hasRefs ? "Eklenen plan görsellerinden binanın bugünkü halini çıkar" : "Önce mevcut planı (PDF, DXF ya da fotoğraf) görsel olarak ekleyin"}>
              {existing ? "Yeniden çıkar" : "Mevcut planı oku"}
            </button>
            {program && (!existing || proposalDiffers) && (
              <button className="btn ghost small" disabled={busy} onClick={props.onUseCurrent} title="Ekrandaki projeyi (elle düzelttiyseniz o haliyle) mevcut durum olarak kaydet">
                {existing ? "Ekrandakini mevcut durum yap" : "Ekrandaki projeyi mevcut durum say"}
              </button>
            )}
          </div>
        </li>
        <li>
          <b>Öneri</b>
          <div className="seg" role="radiogroup" style={{ marginTop: 4 }}>
            <button className={`seg-btn ${reno.mode === "tadilat" ? "on" : ""}`} onClick={() => props.onReno({ ...reno, mode: "tadilat" })} title="Dış duvarlar ve kat sayısı korunur; iç düzen yeniden kurulur">Tadilat</button>
            <button className={`seg-btn ${reno.mode === "donusum" ? "on" : ""}`} onClick={() => props.onReno({ ...reno, mode: "donusum" })} title="Bina yıkılıp imar haklarıyla yeniden yapılır; hak sahibi ve müteahhit payı hesaplanır">Kentsel dönüşüm</button>
          </div>
          {reno.mode === "donusum" && (
            <label className="small" style={{ display: "block", marginTop: 4 }}>Hak sahibine asgari alan artışı{" "}
              <input type="number" min={0} max={100} value={reno.ownerGain ?? 0} style={{ width: 56 }} onChange={(e) => props.onReno({ ...reno, ownerGain: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} /> %
            </label>
          )}
          <div className="muted small" style={{ marginTop: 4 }}>
            {reno.mode === "tadilat"
              ? "Oturum, kat sayısı ve merdiven korunur; ıslak hacimler tesisat yerinde kalır. İstekleri notlara yazın (ör. mutfağı salona aç, 3 odayı 2'ye indir)."
              : "İmar değerlerini (TAKS, KAKS, kat adedi) Proje bilgileri formuna ya da notlara yazın. Her mevcut daireye yeni daire ayrılır, kalanlar müteahhit payıdır."}
          </div>
          <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
            <button className="btn primary small" disabled={busy || !existing} onClick={() => props.onPropose(reno)}>{busy ? "Planhane çalışıyor…" : "Öneri üret"}</button>
            {existing && <button className="btn ghost small" onClick={props.onCompare}>Karşılaştır</button>}
            {existing && <button className="link small" onClick={props.onClear} title="Mevcut durum kaydını kaldır (proje değişmez)">Kaldır</button>}
          </div>
        </li>
      </ol>
    </details>
  );
}
