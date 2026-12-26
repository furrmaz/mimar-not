import { useState } from "react";
import { CATEGORIES, type AuditItem, type AuditResult } from "../geometry/audit";

const SEV = { hata: "Hata", uyari: "Uyarı", oneri: "Öneri", eksik: "EKSİK" } as const;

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
          {audit.missing ? ` · ${audit.missing} eksik bilgi` : ""}
          {audit.tips ? ` · ${audit.tips} öneri` : ""}
        </span>
      </div>
      {audit.facts && (
        <section className="card audit-facts">
          <h3>Yönetmelik özeti</h3>
          <dl>
            <dt>Uygulanan yönetmelik</dt><dd>{audit.profile.name}</dd>
            <dt>Bağımsız bölüm</dt><dd>{audit.facts.dwellings} daire</dd>
            <dt>Kat adedi (bodrum dahil)</dt><dd>{audit.facts.floors}</dd>
            <dt>Yapı yüksekliği ≈</dt><dd>{audit.facts.buildingHeight.toFixed(2).replace(".", ",")} m</dd>
            <dt>Otopark (var / gereken)</dt><dd className={audit.facts.parkingHave < audit.facts.parkingNeed ? "bad" : ""}>{audit.facts.parkingHave} / {audit.facts.parkingNeed} araç</dd>
            <dt>Sığınak (var / gereken)</dt><dd className={audit.facts.shelterNeed && audit.facts.shelterHave < audit.facts.shelterNeed ? "bad" : ""}>{audit.facts.shelterNeed ? `${Math.round(audit.facts.shelterHave)} / ${audit.facts.shelterNeed} m²` : "gerekmiyor"}</dd>
          </dl>
        </section>
      )}
      <p className="muted small">
        İmar, yönetmelik (asansör, sığınak, otopark, yangın kaçışı), asgari mahal ölçüleri, kapı genişlikleri, iç yükseklik, korkuluk, gün ışığı (pencere ≥ taban alanının 1/8'i), merdiven, tesisat, iç mekân ergonomisi ve müşteri istekleri birlikte denetlenir.
        Yeri belli maddeye tıklayın: kat planı açılır ve yeri işaretlenir. Her madde yönetmeliğin madde numarasıyla gelir; denetim için gereken bilgi girilmemişse uydurulmaz, "EKSİK" diye işaretlenir. İstanbul, Ankara ve İzmir'de ilin imar yönetmeliği, diğer illerde Planlı Alanlar İmar Yönetmeliği uygulanır (İmar sekmesinden değiştirilebilir); Otopark, Sığınak ve Yangın yönetmeliklerinin Aralık 2026 metinleri esas alınır. Kapı ölçüleri net geçiş genişliğidir. Plan notları ve imar durumu daha ağır kural getirebilir; projenin mevzuata uygunluğundan proje müellifi sorumludur.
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
                  <span>{it.text}{it.ref && <> <span className="ref">{it.ref}</span></>}</span>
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
