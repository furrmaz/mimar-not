import { useMemo } from "react";
import type { BuildingLayout } from "../geometry/layout";
import type { Program } from "../shared/schema";
import { areaTable } from "../geometry/roomcheck";
import { structurePlan } from "../geometry/structure";
import { mepPlan } from "../geometry/mep";
import { takeoff } from "../geometry/takeoff";
import { projectAudit, type AuditResult } from "../geometry/audit";

const n0 = (v: number) => Math.round(v).toLocaleString("tr-TR");
const tl = (v: number) => (Math.round(v / 10000) * 10000).toLocaleString("tr-TR") + " ₺";

/** 3D görünümün köşesinde proje özeti: alanlar, metraj, taşıyıcı, tesisat, yaklaşık maliyet ve denetim sonucu */
export function ModelSummary({ layout, program, audit, showCost, onClose }: { layout: BuildingLayout; program: Program; audit?: AuditResult | null; showCost: boolean; onClose: () => void }) {
  const d = useMemo(() => {
    const { total } = areaTable(layout);
    let ext = 0, int = 0, win = 0, door = 0;
    for (const f of layout.floors) {
      for (const w of f.wallLines) (w.exterior ? (ext += w.b - w.a) : (int += w.b - w.a));
      for (const o of f.openings) {
        if (o.kind === "window" || o.kind === "balconyDoor") win++;
        else if (o.kind === "door" || o.kind === "entrance") door++;
      }
    }
    const st = structurePlan(layout);
    const mp = mepPlan(layout);
    let prices: Record<string, number> | undefined;
    try { prices = JSON.parse(localStorage.getItem("mimar-not.prices") ?? "null") ?? undefined; } catch { prices = undefined; }
    const tk = takeoff(layout, prices);
    return { total, ext, int, win, door, st, mp, tk };
  }, [layout]);
  const own = useMemo(() => (audit ? null : projectAudit(program, layout)), [audit, program, layout]);
  const rows: [string, string][] = [
    ["Kat", String(layout.floors.length)],
    ["Brüt alan", `${n0(d.total.gross)} m²`],
    ["Net alan", `${n0(d.total.net)} m²`],
    ["Oda", String(d.total.rooms)],
    ["Dış duvar", `${n0(d.ext)} m`],
    ["İç duvar", `${n0(d.int)} m`],
    ["Pencere / kapı", `${d.win} / ${d.door}`],
    ["Kolon (kat başına)", `${d.st.columns.length}`],
    ["Tesisat şaftı", String(d.mp.totals.shafts)],
    ["Pis su borusu", `${n0(d.mp.totals.atik)} m`],
    ["Temiz su borusu", `${n0(d.mp.totals.temiz)} m`],
  ];
  const a = audit ?? own!;
  return (
    <aside className="model-summary">
      <div className="ms-head">
        <b>Planhane tasarladı</b>
        <button className="link small" onClick={onClose} aria-label="Kapat">✕</button>
      </div>
      <div className={`ms-audit ${a.open ? "bad" : "good"}`}>
        <b>{a.open ? `${a.open} açık sorun` : "0 açık sorun"}</b>
        <span>{a.open ? `${a.errors} hata · ${a.warnings} uyarı` : `${a.passed} kontrol geçti`}{a.tips ? ` · ${a.tips} öneri` : ""}</span>
      </div>
      <table>
        <tbody>
          {rows.map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}
          {showCost && <tr className="sum"><td>Yaklaşık maliyet</td><td>{tl(d.tk.total * 0.9)} – {tl(d.tk.total * 1.15)}</td></tr>}
        </tbody>
      </table>
      <p className="muted small">Avan proje değerleridir; taşıyıcı ve tesisat ön şemadır.</p>
    </aside>
  );
}
