import { useMemo, useState } from "react";
import type { Program } from "../shared/schema";
import { DIFF_COLORS, compareVersions, type DiffKind } from "../geometry/versiondiff";
import { planSVG } from "../geometry/svg";

const KIND_LABEL: Record<DiffKind, string> = { eklendi: "Eklendi", kaldirildi: "Kaldırıldı", degisti: "Değişti" };
const fmt = (v: number | string, unit?: string, money = false) =>
  typeof v === "string" ? v : money ? (Math.round(v / 10000) * 10000).toLocaleString("tr-TR") + " ₺" : `${v.toLocaleString("tr-TR")}${unit ? " " + unit : ""}`;

/** İki sürümü yan yana karşılaştırır: özet tablo, mahal değişiklikleri, renklendirilmiş planlar. */
export function CompareView({ a, b, labelA, labelB }: { a: Program; b: Program; labelA: string; labelB: string }) {
  const [block, setBlock] = useState(0);
  const c = useMemo(() => { try { return compareVersions(a, b, block); } catch (e) { return e as Error; } }, [a, b, block]);
  const [lvl, setLvl] = useState<number | null>(null);
  if (c instanceof Error) return <p className="error">Sürümler karşılaştırılamadı: {c.message}</p>;
  const levels = [...new Set([...c.La.floors, ...c.Lb.floors].map((f) => f.level))].sort((x, y) => x - y);
  const level = lvl ?? (levels.find((l) => c.marksA.has(l) || c.marksB.has(l)) ?? levels.find((l) => l >= 0) ?? levels[0]);
  const fa = c.La.floors.find((f) => f.level === level), fb = c.Lb.floors.find((f) => f.level === level);
  const blocks = Math.max(a.blocks?.length ?? 0, b.blocks?.length ?? 0);
  return (
    <div className="compare">
      {blocks > 1 && <div className="subtabs">{Array.from({ length: blocks }, (_, i) => <button key={i} className={block === i ? "active" : ""} onClick={() => setBlock(i)}>{(b.blocks ?? a.blocks)![i]?.name ?? `Blok ${i + 1}`}</button>)}</div>}
      {c.same && <p className="muted">Bu iki sürüm arasında plan ve alan farkı yok.</p>}
      <table className="compare-table">
        <thead><tr><th /><th>{labelA}</th><th>{labelB}</th><th>Fark</th></tr></thead>
        <tbody>
          {c.metrics.map((m) => (
            <tr key={m.label} className={m.delta ? "chg" : ""}>
              <td>{m.label}</td><td className="num">{fmt(m.a, m.unit, m.money)}</td><td className="num">{fmt(m.b, m.unit, m.money)}</td>
              <td className={`num ${m.delta ? (m.delta > 0 ? "up" : "down") : ""}`}>{m.delta ? `${m.delta > 0 ? "+" : ""}${fmt(m.delta, m.unit, m.money)}` : m.a !== m.b ? "değişti" : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {c.changes.length > 0 && <ul className="compare-changes">{c.changes.map((t) => <li key={t}>{t}</li>)}</ul>}
      {c.rooms.length > 0 && (
        <details open={c.rooms.length <= 12}>
          <summary><b>Mahal değişiklikleri ({c.rooms.length})</b></summary>
          <ul className="compare-rooms">
            {c.rooms.map((r, i) => (
              <li key={i}><i style={{ background: DIFF_COLORS[r.kind] }} />{KIND_LABEL[r.kind]}: <b>{r.room}</b> <span className="muted small">({r.floor}{r.kind === "degisti" ? `, ${r.a} → ${r.b} m²${r.note === "yeri değişti" ? ", yeri değişti" : ""}` : r.a != null ? `, ${r.a} m²` : r.b != null ? `, ${r.b} m²` : ""})</span></li>
            ))}
          </ul>
        </details>
      )}
      <div className="subtabs" style={{ marginTop: 10 }}>
        {levels.map((l) => {
          const f = c.Lb.floors.find((x) => x.level === l) ?? c.La.floors.find((x) => x.level === l)!;
          const dot = c.marksA.has(l) || c.marksB.has(l);
          return <button key={l} className={level === l ? "active" : ""} onClick={() => setLvl(l)}>{f.name}{dot ? " •" : ""}</button>;
        })}
        <span className="spacer" />
        <span className="compare-legend">{(Object.keys(DIFF_COLORS) as DiffKind[]).map((k) => <span key={k}><i style={{ background: DIFF_COLORS[k] }} />{KIND_LABEL[k]}</span>)}</span>
      </div>
      <div className="compare-plans">
        <figure>
          <figcaption>{labelA}</figcaption>
          {fa ? <div dangerouslySetInnerHTML={{ __html: planSVG(c.La, fa, c.va, { diff: c.marksA.get(level) }) }} /> : <p className="muted">Bu sürümde bu kat yok.</p>}
        </figure>
        <figure>
          <figcaption>{labelB}</figcaption>
          {fb ? <div dangerouslySetInnerHTML={{ __html: planSVG(c.Lb, fb, c.vb, { diff: c.marksB.get(level) }) }} /> : <p className="muted">Bu sürümde bu kat yok.</p>}
        </figure>
      </div>
    </div>
  );
}
