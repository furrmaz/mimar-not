import { useState } from "react";
import { CATEGORIES, type AuditItem, type AuditResult } from "../geometry/audit";

const SEV = { hata: "Hata", uyari: "Uyarı", oneri: "Öneri" } as const;

/** Proje denetimi: bütün kontroller tek listede; yeri olan maddeye tıklanınca plan o katta açılır ve yer daireyle işaretlenir */
export function AuditPanel({ audit, onLocate }: { audit: AuditResult; onLocate: (it: AuditItem) => void }) {
  const [tips, setTips] = useState(false);
  const shown = audit.items.filter((i) => tips || i.severity !== "oneri");
  return (
    <div className="audit">
      <div className={`audit-badge ${audit.open ? "bad" : "good"}`}>
        <b>{audit.open ? `${audit.open} AÇIK SORUN` : "0 AÇIK SORUN"}</b>
        <span>
          {audit.errors} hata · {audit.warnings} uyarı · {audit.passed} kontrol geçti
          {audit.tips ? ` · ${audit.tips} öneri` : ""}
        </span>
      </div>
      <p className="muted small">
        İmar, asgari mahal ölçüleri, gün ışığı (pencere ≥ taban alanının 1/8'i), merdiven, tesisat, iç mekân ergonomisi ve müşteri istekleri birlikte denetlenir.
        Yeri belli maddeye tıklayın: kat planı açılır ve yeri işaretlenir. Avan proje ön kontrolüdür; kesin değerlendirme ilgili yönetmelik ve plan notlarıyla yapılır.
      </p>
      <label className="check small" style={{ margin: "6px 0 12px", display: "inline-flex", gap: 6 }}>
        <input type="checkbox" checked={tips} onChange={(e) => setTips(e.target.checked)} /> Önerileri de göster ({audit.tips})
      </label>
      {CATEGORIES.map((cat) => {
        const list = shown.filter((i) => i.category === cat);
        if (!list.length) return null;
        return (
          <section key={cat} className="card audit-group">
            <h3>{cat} <span className="muted small">{list.length}</span></h3>
            <ul className="audit-list">
              {list.map((it) => (
                <li key={it.id} className={it.at ? "loc" : ""} onClick={() => it.at && onLocate(it)} title={it.at ? "Planda göster" : undefined}>
                  <span className={`sev ${it.severity}`}>{SEV[it.severity]}</span>
                  <span>{it.text}</span>
                  {it.floor && <span className="where">{it.floor}{it.at ? " ⌖" : ""}</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {!shown.length && <section className="card good"><p>Açık sorun yok. Tüm kontroller geçti.</p></section>}
    </div>
  );
}
