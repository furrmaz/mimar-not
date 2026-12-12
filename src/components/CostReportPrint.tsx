import { useMemo } from "react";
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "../geometry/layout";
import { elevationSVG } from "../geometry/svg";
import { MINISTRY_SOURCE, QUALITY, costBarsSVG, costNotes, costReport, loadCostSettings, tlFmt } from "../geometry/costreport";
import { todayTR, type OfficeInfo } from "../office";
import { costBlocksOf } from "./AreasPanel";

/** Müşteriye verilen yaklaşık maliyet raporu (yalnız yazdırırken görünür). */
export function CostReportPrint({ view, root, layout, office }: { view: Program; root: Program; layout: BuildingLayout; office: OfficeInfo }) {
  const r = useMemo(() => costReport(costBlocksOf(view, layout), loadCostSettings()), [view, layout]);
  const notes = costNotes(r);
  const m2 = (v: number) => Math.round(v).toLocaleString("tr-TR");
  const by = [office.office, office.architect, office.regNo && `Sicil ${office.regNo}`, office.contact].filter(Boolean).join(" · ");
  return (
    <div className="print-set sunum cost-report">
      <div className="sunum-page">
        <div className="sunum-office">{office.office || office.architect || "Mimarlık Ofisi"}</div>
        <h1 className="cr-title">Yaklaşık Maliyet Raporu</h1>
        <p className="sunum-sub">{root.projectName}{root.clientName ? ` · ${root.clientName}` : ""} · {todayTR()}</p>
        <div className="cr-grid">
          <div>
            <div className="cr-total">
              <span>Yaklaşık yapım maliyeti</span>
              <b>{tlFmt(r.low, true)} – {tlFmt(r.high, true)}</b>
              <small>KDV hariç · {QUALITY[r.quality].label} kalite · {r.priceDate} fiyatlarıyla</small>
            </div>
            <div className="sunum-stats">
              <div><b>{m2(r.gross)} m²</b><span>brüt inşaat alanı</span></div>
              <div><b>{m2(r.net)} m²</b><span>net kullanım alanı</span></div>
              <div><b>{Math.round(r.perM2).toLocaleString("tr-TR")} ₺</b><span>brüt m² başına</span></div>
            </div>
          </div>
          <div className="cr-elev" dangerouslySetInnerHTML={{ __html: elevationSVG(layout, view, "front") }} />
        </div>
        <h2>Maliyetin dağılımı</h2>
        <div className="cr-bars" dangerouslySetInnerHTML={{ __html: costBarsSVG(r, 700) }} />
        {r.blocks.length > 1 && (
          <table className="sunum-table">
            <tbody>
              {r.blocks.map((b) => <tr key={b.name}><td>{b.name} · {m2(b.gross)} m²</td><td>{tlFmt(b.total * (1 + r.contingencyRate), true)}</td></tr>)}
            </tbody>
          </table>
        )}
        <div className="cr-cols">
          <div>
            <h3>Fiyata dahil olanlar</h3>
            <ul className="sunum-list">{notes.included.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
          <div>
            <h3>Dahil olmayanlar</h3>
            <ul className="sunum-list">{notes.excluded.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        </div>
        <p className="small">Resmî karşılaştırma: Çevre, Şehircilik ve İklim Değişikliği Bakanlığı 2026 yapı yaklaşık birim maliyetine göre bu yapı {r.ministry.cls} sınıfındadır ({r.ministry.label.toLocaleLowerCase("tr")}); {r.ministry.unit.toLocaleString("tr-TR")} ₺/m² ile resmî yaklaşık maliyet {tlFmt(r.ministry.total, true)} olur. Bu değer proje hizmet bedeli ve harçlarda kullanılır, yıl başı fiyatıdır ve piyasa maliyetinin altında kalır.</p>
      </div>
      <div className="sunum-page">
        <h2>İş kalemleri ve metraj</h2>
        <table className="cr-table">
          <thead><tr><th>İş kalemi</th><th>Miktar</th><th>Birim</th><th>Tutar</th></tr></thead>
          <tbody>
            {r.groups.map((g) => [
              <tr key={g.group} className="grp"><td colSpan={3}>{g.group}</td><td>{tlFmt(g.total, true)}</td></tr>,
              ...r.items.filter((i) => i.group === g.group).map((i) => (
                <tr key={i.id}><td>{i.name}</td><td>{i.qty.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}</td><td>{i.unit}</td><td>{tlFmt(i.amount, true)}</td></tr>
              )),
            ])}
            {r.contingency > 0 && <tr className="grp"><td colSpan={3}>Öngörülmeyen ve şantiye genel giderleri (%{Math.round(r.contingencyRate * 100)})</td><td>{tlFmt(r.contingency, true)}</td></tr>}
            <tr className="sum"><td colSpan={3}>Toplam</td><td>{tlFmt(r.total, true)}</td></tr>
          </tbody>
        </table>
        <p className="small">Miktarlar ön tasarım çizimlerinden otomatik hesaplanmıştır (± %10–15). Kesin maliyet; zemin etüdü, statik ve tesisat projeleri, uygulama detayları ve güncel yüklenici teklifleriyle belirlenir. Bakanlık dayanağı: {MINISTRY_SOURCE}.</p>
        {by && <p className="sunum-contact">{by}</p>}
      </div>
    </div>
  );
}
