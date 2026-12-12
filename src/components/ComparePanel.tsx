import { useMemo, useState } from "react";
import type { Program } from "../shared/schema";
import type { Reno } from "../store";
import { saveOutput } from "../store";
import { planSVG } from "../geometry/svg";
import { allLayouts, compareStats, demolition, demolitionSVG, matchOwners, roomDiff, toCsv, unitList } from "../geometry/compare";
import { SvgSheet } from "./SvgSheet";

const m2 = (v: number | null) => (v == null ? "—" : v.toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const num = (v: number, unit: string) => (unit === "m²" ? m2(v) : String(v));
const diff = (a: number, b: number, unit: string) => {
  const d = b - a;
  if (Math.abs(d) < 0.05) return "—";
  const pct = a ? ` (${d > 0 ? "+" : ""}${Math.round((d / a) * 100)}%)` : "";
  return `${d > 0 ? "+" : ""}${num(Math.round(d * 10) / 10, unit)}${unit === "m²" ? " m²" : ""}${pct}`;
};
const CH: Record<string, string> = { eklendi: "Eklendi", kaldırıldı: "Kaldırıldı", büyüdü: "Büyüdü", küçüldü: "Küçüldü", aynı: "Aynı" };

/** Mevcut durum ↔ öneri: özet, yan yana planlar, yıkım/yapım planı (tadilat), hak sahibi eşleştirmesi (dönüşüm). */
export function ComparePanel({ existing, proposal, reno, onReno }: { existing: Program; proposal: Program; reno: Reno; onReno: (r: Reno) => void }) {
  const same = JSON.stringify(existing) === JSON.stringify(proposal);
  const lb = useMemo(() => allLayouts(existing), [existing]);
  const la = useMemo(() => allLayouts(proposal), [proposal]);
  const stats = useMemo(() => compareStats(existing, proposal), [existing, proposal]);
  const B = lb[0], A = la[0];
  const levels = useMemo(() => [...new Set([...B.L.floors, ...A.L.floors].map((f) => f.level))].sort((a, b) => a - b), [A, B]);
  const [level, setLevel] = useState(0);
  const lv = levels.includes(level) ? level : levels[0];
  const fb = B.L.floors.find((f) => f.level === lv), fa = A.L.floors.find((f) => f.level === lv);
  const sameShell = Math.abs(A.L.W - B.L.W) < 0.3 && Math.abs(A.L.D - B.L.D) < 0.3 && la.length === 1 && lb.length === 1;
  const tadilat = reno.mode === "tadilat";
  const rooms = useMemo(() => (la.length === 1 && lb.length === 1 ? roomDiff(B.L, A.L) : []), [A, B, la.length, lb.length]);
  const demo = useMemo(() => (sameShell ? demolition(B.L, A.L) : []), [A, B, sameShell]);
  const gain = reno.ownerGain ?? 0;
  const owners = useMemo(() => matchOwners(unitList(existing, lb), unitList(proposal, la), gain), [existing, proposal, lb, la, gain]);
  // iki plan aynı ölçekte: genişlik bina boyuna oranlı
  const maxW = Math.max(A.L.W, B.L.W);
  const wpct = (W: number) => `${Math.round((W / maxW) * 100)}%`;
  const name = proposal.projectName.replace(/\s*\((Tadilat|Dönüşüm) önerisi\)\s*$/, "");

  const exportCsv = () => {
    const rows: (string | number | null)[][] = [["Karşılaştırma", "Mevcut", "Öneri"], ...stats.map((s) => [s.label + (s.unit ? ` (${s.unit})` : ""), s.before, s.after])];
    if (rooms.length) rows.push([], ["Kat", "Mekân", "Mevcut m²", "Öneri m²", "Değişiklik"], ...rooms.map((r) => [r.floor, r.name, r.before, r.after, CH[r.change]]));
    if (demo.length) rows.push([], ["Kat", "Yıkılacak duvar (m)", "Yeni duvar (m)"], ...demo.map((d) => [d.name, d.removedLen, d.addedLen]));
    if (!tadilat) rows.push([], ["Hak sahibi (mevcut bölüm)", "Mevcut m²", "Yeni daire", "Yeni m²", "Artış %"], ...owners.matches.map((m) => [m.owner.label + " · " + m.owner.type, m.owner.area, m.unit ? `${m.unit.label} · ${m.unit.type}` : "—", m.unit?.area ?? null, m.gain]),
      [], ["Müteahhit payı", "", "", owners.contractorArea, ""], ...owners.contractor.map((u) => ["", "", `${u.label} · ${u.type}`, u.area, ""]));
    saveOutput(`${name}-karsilastirma`, "csv", toCsv(rows));
  };

  return (
    <div className="compare">
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0 }}>{tadilat ? "Tadilat" : "Kentsel dönüşüm"}: mevcut durum ↔ öneri</h3>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn ghost small" onClick={exportCsv}>Tabloları indir (CSV)</button>
          </div>
        </div>
        {same && <p className="muted small">Öneri henüz üretilmedi: soldaki "Tadilat / dönüşüm" kartından <b>Öneri üret</b>'e basın. Şimdilik iki taraf da mevcut durumu gösteriyor.</p>}
        <table className="cmp">
          <thead><tr><th></th><th>Mevcut</th><th>Öneri</th><th>Fark</th></tr></thead>
          <tbody>
            {stats.map((s) => (
              <tr key={s.key}><td>{s.label}</td><td className="num">{num(s.before, s.unit)}{s.unit && ` ${s.unit}`}</td><td className="num">{num(s.after, s.unit)}{s.unit && ` ${s.unit}`}</td>
                <td className={`num ${s.after > s.before ? "up" : s.after < s.before ? "down" : ""}`}>{diff(s.before, s.after, s.unit)}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <div className="row" style={{ gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>Planlar yan yana</h3>
          <span className="spacer" />
          {levels.map((l) => {
            const f = A.L.floors.find((x) => x.level === l) ?? B.L.floors.find((x) => x.level === l)!;
            return <button key={l} className={`btn small ${l === lv ? "primary" : "ghost"}`} onClick={() => setLevel(l)}>{f.name}</button>;
          })}
        </div>
        {(lb.length > 1 || la.length > 1) && <p className="muted small">Çok bloklu projede ilk blok gösteriliyor ({B.name} ↔ {A.name}).</p>}
        <div className="cmp-plans">
          <figure><figcaption>Mevcut</figcaption>{fb ? <div className="cmp-svg" style={{ width: wpct(B.L.W) }} dangerouslySetInnerHTML={{ __html: planSVG(B.L, fb, B.program, { thumb: true }) }} /> : <div className="muted small cmp-empty">Bu kat mevcut binada yok.</div>}</figure>
          <figure><figcaption>Öneri</figcaption>{fa ? <div className="cmp-svg" style={{ width: wpct(A.L.W) }} dangerouslySetInnerHTML={{ __html: planSVG(A.L, fa, A.program, { thumb: true }) }} /> : <div className="muted small cmp-empty">Bu kat öneride yok (kaldırıldı).</div>}</figure>
        </div>
      </section>

      {sameShell && fa && !same && (
        <section className="card">
          <h3>Yıkım / yapım planı</h3>
          <p className="muted small">Mevcut ve önerilen iç duvarlar üst üste konur: kırmızı kesik çizgiler yıkılacak, siyah çizgiler yeni örülecek duvarlardır. Taşıyıcı olabilecek duvarlarda statik kontrol yaptırın.</p>
          {demo.some((d) => d.ratio > 0.5) && <div className="warn-box small">Bazı katlarda mevcut iç duvarların yarıdan fazlası değişiyor ({demo.filter((d) => d.ratio > 0.5).map((d) => d.name).join(", ")}): öneri bu katları baştan kurguladı. Daha az müdahale istiyorsanız notlara "mevcut odaların yeri değişmesin" yazıp öneriyi yeniden üretin ya da planı sürükleyerek düzeltin.</div>}
          <SvgSheet svg={demolitionSVG(B.L, A.L, fa.level, name)} name={`${name}-yikim-yapim-${fa.name}`} />
          <table className="cmp">
            <thead><tr><th>Kat</th><th>Yıkılacak duvar</th><th>Yeni duvar</th></tr></thead>
            <tbody>{demo.map((d) => <tr key={d.level}><td>{d.name}</td><td className="num">{m2(d.removedLen)} m</td><td className="num">{m2(d.addedLen)} m</td></tr>)}</tbody>
          </table>
        </section>
      )}

      {rooms.length > 0 && !same && (
        <section className="card">
          <h3>Mekân değişiklikleri</h3>
          <table className="cmp">
            <thead><tr><th>Kat</th><th>Mekân</th><th>Mevcut</th><th>Öneri</th><th>Değişiklik</th></tr></thead>
            <tbody>
              {rooms.filter((r) => r.change !== "aynı").concat(rooms.filter((r) => r.change === "aynı")).map((r, i) => (
                <tr key={i} className={`ch-${r.change === "aynı" ? "same" : r.change === "eklendi" || r.change === "büyüdü" ? "up" : "down"}`}>
                  <td>{r.floor}</td><td>{r.name}</td><td className="num">{m2(r.before)}</td><td className="num">{m2(r.after)}</td><td>{CH[r.change]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {!tadilat && (
        <section className="card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <h3 style={{ margin: 0 }}>Hak sahibi eşleştirmesi</h3>
            <label className="small">Hak sahibine asgari alan artışı{" "}
              <input type="number" min={0} max={100} value={gain} style={{ width: 60 }} onChange={(e) => onReno({ ...reno, ownerGain: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })} /> %
            </label>
          </div>
          <p className="muted small">Her mevcut bağımsız bölüm (büyükten küçüğe) eski net alanını{gain ? ` %${gain} fazlasıyla` : ""} karşılayan en küçük yeni daireyle eşleşir. Kalan daireler müteahhit payıdır. Alanlar net m²; kesin paylaşım için sözleşmedeki brüt alanlar esas alınır.</p>
          <table className="cmp">
            <thead><tr><th>Hak sahibi (mevcut)</th><th>Mevcut</th><th>Yeni daire</th><th>Yeni</th><th>Artış</th></tr></thead>
            <tbody>
              {owners.matches.map((m) => (
                <tr key={m.owner.id} className={m.ok ? "" : "ch-down"}>
                  <td>{m.owner.label} <span className="muted small">{m.owner.type}</span></td><td className="num">{m2(m.owner.area)} m²</td>
                  <td>{m.unit ? <>{m.unit.label} <span className="muted small">{m.unit.type}</span></> : "Daire kalmadı"}</td><td className="num">{m.unit ? `${m2(m.unit.area)} m²` : "—"}</td>
                  <td className="num">{m.unit ? `${m.gain > 0 ? "+" : ""}${m.gain}%` : "—"}{!m.ok && " ⚠"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="cmp-share">
            <div><b>{owners.matches.length}</b> hak sahibi · <b>{m2(owners.ownerArea)} m²</b></div>
            <div><b>{owners.contractor.length}</b> müteahhit dairesi · <b>{m2(owners.contractorArea)} m²</b></div>
            <div>Kat karşılığı oranı (hak sahibi / toplam): <b>{owners.ownerArea + owners.contractorArea > 0 ? Math.round((owners.ownerArea / (owners.ownerArea + owners.contractorArea)) * 100) : 0}%</b></div>
          </div>
          {owners.matches.some((m) => !m.ok) && <div className="error small">⚠ İşaretli hak sahiplerine yeterli büyüklükte daire kalmadı. Programda büyük daire sayısını artırın ya da artış oranını düşürün.</div>}
        </section>
      )}
    </div>
  );
}
