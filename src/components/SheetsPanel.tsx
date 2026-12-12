import { useState } from "react";
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "../geometry/layout";
import { analysisSVG, dailyRoutes } from "../geometry/analysis";
import { openingScheduleCSV, openingScheduleSVG, roomScheduleCSV, roomScheduleSVG } from "../geometry/schedules";
import { DETAILS, detailSVG, type DetailId } from "../geometry/details";
import { SvgSheet } from "./SvgSheet";
import { saveOutput } from "../store";

type Sub = "analiz" | "mahal" | "dograma" | "detay";

/** Ek paftalar: analiz (ilişki şeması, zon, ışık, rotalar), mahal listesi, kapı-pencere listesi, tip detaylar. */
export function SheetsPanel({ program, layout }: { program: Program; layout: BuildingLayout }) {
  const [sub, setSub] = useState<Sub>("analiz");
  const [fi, setFi] = useState(() => Math.max(0, layout.floors.findIndex((f) => f.z >= 0)));
  const [det, setDet] = useState<DetailId>("denizlik");
  const fl = layout.floors[Math.min(fi, layout.floors.length - 1)];
  const routes = sub === "analiz" ? dailyRoutes(layout) : [];
  const SUBS: [Sub, string, string][] = [
    ["analiz", "Analiz", "İlişki şeması, zonlama, ıslak hacim ve gün ışığı, günlük rotalar"],
    ["mahal", "Mahal listesi", "Mahal no, alan, çevre, döşeme / duvar / tavan kaplaması"],
    ["dograma", "Kapı-pencere listesi", "Doğrama tipleri, ölçüler, adetler"],
    ["detay", "Detaylar", "Denizlik, lento, subasman, parapet, eşik, ıslak hacim tip detayları"],
  ];
  return (
    <div className="sheets-panel">
      <div className="subtabs">
        {SUBS.map(([id, label, title]) => <button key={id} className={sub === id ? "active" : ""} title={title} onClick={() => setSub(id)}>{label}</button>)}
      </div>
      {sub === "analiz" && (
        <>
          <div className="subtabs">
            {layout.floors.map((f, i) => <button key={f.level} className={fi === i ? "active" : ""} onClick={() => setFi(i)}>{f.name}</button>)}
          </div>
          {routes.length > 0 && (
            <div className="route-cards">
              {routes.map((r) => (
                <div key={r.id} className="route-card" style={{ borderColor: r.color }}>
                  <b style={{ color: r.color }}>{r.name}</b>
                  <span className="big">{r.length.toFixed(1)} m</span>
                  <span className="muted small">{r.from} → {r.to} · {r.note}</span>
                </div>
              ))}
            </div>
          )}
          <SvgSheet svg={analysisSVG(layout, fl, program)} name={`${program.projectName}-${fl.name}-analiz`} />
        </>
      )}
      {sub === "mahal" && (
        <SvgSheet svg={roomScheduleSVG(layout, program)} name={`${program.projectName}-mahal-listesi`}
          actions={<button className="btn ghost small" onClick={() => saveOutput(`${program.projectName}-mahal-listesi`, "csv", roomScheduleCSV(layout))} title="Excel'de açılır">Excel (CSV)</button>} />
      )}
      {sub === "dograma" && (
        <SvgSheet svg={openingScheduleSVG(layout, program)} name={`${program.projectName}-kapi-pencere-listesi`}
          actions={<button className="btn ghost small" onClick={() => saveOutput(`${program.projectName}-kapi-pencere-listesi`, "csv", openingScheduleCSV(layout, program))} title="Excel'de açılır">Excel (CSV)</button>} />
      )}
      {sub === "detay" && (
        <>
          <div className="subtabs">
            {DETAILS.map((d) => <button key={d.id} className={det === d.id ? "active" : ""} title={d.hint} onClick={() => setDet(d.id)}>{d.name.replace(" detayı", "")}</button>)}
          </div>
          <SvgSheet svg={detailSVG(det, program, layout)} name={`${program.projectName}-${det}-detayi`} />
        </>
      )}
    </div>
  );
}
