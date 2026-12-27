import { useState } from "react";
import { DEFAULT_PRICES } from "../geometry/takeoff";
import { MINISTRY_2026, QUALITY, costBarsSVG, costReport, loadCostSettings, saveCostSettings, tlFmt, type CostBlock, type CostSettings, type Quality } from "../geometry/costreport";

const m2 = (v: number) => v.toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Alanlar & Maliyet sekmesi: kalite, genel gider, birim fiyatlar, Bakanlık karşılaştırması ve müşteri raporu. */
export function CostPanel({ blocks, title, onPrint, onChange, onExcel }: { blocks: CostBlock[]; title?: string; onPrint?: () => void; onChange?: (s: CostSettings) => void; onExcel?: (s: CostSettings) => void }) {
  const [s, setS] = useState<CostSettings>(loadCostSettings);
  const [bump, setBump] = useState(10);
  const set = (next: CostSettings) => { setS(next); saveCostSettings(next); onChange?.(next); };
  const r = costReport(blocks, s);
  const q = QUALITY[s.quality];
  const fine = (g: string) => g !== "Kaba yapı" && q.fine !== 1;
  return (
    <>
      <section className="card cost-card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0 }}>Yaklaşık yapım maliyeti{title ? ` · ${title}` : ""}</h3>
          {onExcel && <button className="btn small" onClick={() => onExcel(s)} title="Metraj ve keşif (formüllü), mahal ve doğrama listesi, alan tabloları, ısı yalıtımı: Excel'de birim fiyatları değiştirebilirsiniz">Excel metraj (.xlsx)</button>}
          {onPrint && <button className="btn small primary" onClick={onPrint} title="Müşteriye verilecek maliyet raporu: özet, grafik, iş kalemleri, varsayımlar">Müşteri maliyet raporu (PDF)</button>}
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: 14, marginTop: 10 }}>
          <label className="field" style={{ width: 170 }}>
            <span>Malzeme kalitesi</span>
            <select value={s.quality} onChange={(e) => set({ ...s, quality: e.target.value as Quality })}>
              {(Object.keys(QUALITY) as Quality[]).map((k) => <option key={k} value={k}>{QUALITY[k].label}</option>)}
            </select>
          </label>
          <label className="field" style={{ width: 170 }}>
            <span>Öngörülmeyen + genel gider (%)</span>
            <input type="number" min={0} max={50} step={1} value={Math.round(s.contingency * 100)} onChange={(e) => set({ ...s, contingency: Math.min(0.5, Math.max(0, (Number(e.target.value) || 0) / 100)) })} />
          </label>
          <label className="field" style={{ width: 230 }}>
            <span>Bakanlık yapı sınıfı</span>
            <select value={s.ministryClass ?? ""} onChange={(e) => set({ ...s, ministryClass: e.target.value || undefined })}>
              <option value="">Otomatik ({r.ministry.auto ? r.ministry.cls : "tahmin"})</option>
              {Object.entries(MINISTRY_2026).map(([k, v]) => <option key={k} value={k}>{k} · {v.unit.toLocaleString("tr-TR")} ₺/m²</option>)}
            </select>
          </label>
        </div>
        <div className="muted small" style={{ marginTop: -4 }}>{q.note}.</div>
        <div className="cost-kpis">
          <div className="big"><b>{tlFmt(r.low, true)} – {tlFmt(r.high, true)}</b><span>yaklaşık yapım maliyeti (KDV hariç)</span></div>
          <div><b>{tlFmt(r.perM2, false).replace(" ₺", "")} ₺/m²</b><span>{m2(r.costArea)} m² maliyete esas alan</span></div>
          <div><b>{tlFmt(r.ministry.total, true)}</b><span>Bakanlık 2026 {r.ministry.cls} · {r.ministry.unit.toLocaleString("tr-TR")} ₺/m² (resmî asgari)</span></div>
        </div>
        <div className="cost-bars" dangerouslySetInnerHTML={{ __html: costBarsSVG(r) }} />
        <div className="muted small">Bakanlık değeri hizmet bedeli ve harç hesabında kullanılan resmî birim maliyettir ({r.ministry.why}); Ocak 2026 fiyatıdır ve genelde piyasanın altında kalır. Piyasa tahmini, plandan çıkan metraj × birim fiyattır (± %10–15). Balkon ve teraslar yarım alan sayılır.</div>
      </section>

      <section className="card">
        <h3>Metraj ve keşif özeti{title ? ` · ${title}` : ""}</h3>
        <table className="takeoff">
          <thead><tr><th>İş kalemi</th><th className="num">Miktar</th><th>Birim</th><th className="num">Birim fiyat (₺){q.fine !== 1 ? ` · ${q.label} ×${q.fine.toLocaleString("tr-TR")}` : ""}</th><th className="num">Tutar</th></tr></thead>
          <tbody>
            {r.groups.map((g) => [
              <tr key={g.group} className="group"><td colSpan={4}><b>{g.group}</b></td><td className="num"><b>{tlFmt(g.total)}</b></td></tr>,
              ...r.items.filter((i) => i.group === g.group).map((i) => (
                <tr key={i.id}>
                  <td>{i.name}{i.note && <span className="muted small"> · {i.note}</span>}</td>
                  <td className="num">{i.qty.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}</td><td>{i.unit}</td>
                  <td className="num">
                    <input type="number" step={50} value={s.prices[i.id] ?? DEFAULT_PRICES[i.id] ?? 0} onChange={(e) => set({ ...s, prices: { ...s.prices, [i.id]: Number(e.target.value) || 0 } })} />
                    {fine(g.group) && <div className="muted small">→ {i.price.toLocaleString("tr-TR")}</div>}
                  </td>
                  <td className="num">{tlFmt(i.amount)}</td>
                </tr>
              )),
            ])}
            <tr><td colSpan={4}>Ara toplam</td><td className="num">{tlFmt(r.subtotal)}</td></tr>
            <tr><td colSpan={4}>Öngörülmeyen ve şantiye genel giderleri (%{Math.round(s.contingency * 100)})</td><td className="num">{tlFmt(r.contingency)}</td></tr>
            <tr style={{ fontWeight: 600 }}><td colSpan={4}>Toplam (KDV, proje, harç, arsa ve peyzaj hariç)</td><td className="num">{tlFmt(r.total)}</td></tr>
          </tbody>
        </table>
        <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 8 }}>
          <span className="small">Bütün fiyatları</span>
          <input type="number" style={{ width: 70 }} value={bump} onChange={(e) => setBump(Number(e.target.value) || 0)} />
          <span className="small">%</span>
          <button className="btn small ghost" onClick={() => set({ ...s, prices: Object.fromEntries(Object.entries({ ...DEFAULT_PRICES, ...s.prices }).map(([k, v]) => [k, Math.round((v * (1 + bump / 100)) / 50) * 50])) })}>artır</button>
          <button className="link small" onClick={() => set({ ...s, prices: { ...DEFAULT_PRICES } })}>{r.priceDate} fiyatlarına dön</button>
        </div>
        <div className="muted small">Miktarlar çizilen plandan hesaplanır (avan proje hassasiyeti). Varsayılan birim fiyatlar {r.priceDate} Marmara piyasası, malzeme + işçilik, KDV hariçtir; enflasyon için “artır” düğmesini kullanın (TÜİK inşaat maliyet endeksi yıllık ≈ %32). Fiyatlarınız bu cihazda saklanır.</div>
      </section>
    </>
  );
}
