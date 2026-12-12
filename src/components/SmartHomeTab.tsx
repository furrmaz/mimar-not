// İç mekân paneli "Akıllı ev" sekmesi: plana göre akıllı ev cihaz ön listesi ve Youvam'dan teklif / ortaklık bağlantıları.
import { useMemo, useState } from "react";
import type { BuildingLayout } from "../geometry/layout";
import { SMART_PACKAGES, filterPackages, floorSmartRooms, smartHomePlan, youvamSizeOption, type SmartPackage } from "../geometry/smarthome";
import { cachedMe, signedIn } from "../cloud";
import { YOUVAM, youvamCatalogUrl, youvamDemoUrl, youvamPartnerUrl, youvamQuoteUrl, youvamWhatsappUrl } from "../partners/youvam";

const PKG_KEY = "mimarnot.smarthome.packages";
function loadPkgs(): Set<SmartPackage> {
  try {
    const v = JSON.parse(localStorage.getItem(PKG_KEY) ?? "null");
    if (Array.isArray(v)) return new Set(v.filter((x) => SMART_PACKAGES.some((p) => p.id === x)));
  } catch { /* yok say */ }
  return new Set(SMART_PACKAGES.map((p) => p.id));
}

export function SmartHomeTab({ layout, level, projectName }: { layout: BuildingLayout; level: number; projectName: string }) {
  const plan = useMemo(() => smartHomePlan(layout), [layout]);
  const [pkgs, setPkgs] = useState<Set<SmartPackage>>(loadPkgs);
  const [all, setAll] = useState(false);
  const me = signedIn() ? cachedMe() : null;
  const ref = me?.ref;
  const toggle = (id: SmartPackage) => {
    const n = new Set(pkgs);
    if (n.has(id)) n.delete(id); else n.add(id);
    setPkgs(n);
    try { localStorage.setItem(PKG_KEY, JSON.stringify([...n])); } catch { /* yok say */ }
  };
  const rooms = (all ? plan.rooms : floorSmartRooms(plan, level))
    .map((r) => ({ ...r, devices: filterPackages(r.devices, pkgs) }))
    .filter((r) => r.devices.length);
  const totals = filterPackages(plan.totals, pkgs);
  const count = totals.reduce((s, d) => s + d.count, 0);
  const wa = youvamWhatsappUrl({
    project: projectName, office: me?.office, architect: me?.name, ref,
    typology: plan.typology, areaPerHome: plan.areaPerHome, homes: plan.homes, typologies: plan.typologies, packages: pkgs, totals: plan.totals,
  });
  return (
    <div className="sh-tab">
      <p className="muted small">
        Plana göre önerilen akıllı ev cihazları ({plan.homes > 1 ? `${plan.homes} daire: ${plan.typologies.join(", ")}` : youvamSizeOption(plan.typology, plan.areaPerHome)}).
        Keşif ve kesin teklif <b>{YOUVAM.name}</b> tarafından yapılır.
      </p>
      <div className="sh-pkgs">
        {SMART_PACKAGES.map((p) => (
          <label key={p.id} className="sh-pkg">
            <input type="checkbox" checked={pkgs.has(p.id)} onChange={() => toggle(p.id)} /> {p.label}
          </label>
        ))}
      </div>
      <div className="sh-scope">
        <label><input type="radio" checked={!all} onChange={() => setAll(false)} /> Bu kat</label>
        <label><input type="radio" checked={all} onChange={() => setAll(true)} /> Tüm bina</label>
      </div>
      {rooms.length ? (
        <table className="ip-table">
          <thead><tr><th>Mahal</th><th>Cihaz</th><th>Adet</th></tr></thead>
          <tbody>
            {rooms.flatMap((r) => r.devices.map((d, i) => (
              <tr key={`${r.roomId}-${d.kind}-${i}`} title={d.note}>
                {i === 0 && <td rowSpan={r.devices.length}>{r.room}{all && <div className="muted tiny">{r.floor}</div>}</td>}
                <td>{d.label}{d.note && <div className="muted tiny">{d.note}</div>}</td>
                <td>{d.count}</td>
              </tr>
            )))}
          </tbody>
        </table>
      ) : <p className="muted small">Seçili paketlerde bu kat için cihaz yok.</p>}
      <table className="ip-table sh-totals">
        <thead><tr><th>Bina geneli toplam</th><th>Adet</th></tr></thead>
        <tbody>{totals.map((d) => <tr key={d.kind}><td>{d.label}</td><td>{d.count}</td></tr>)}</tbody>
        <tfoot><tr><td>Toplam cihaz</td><td>{count}</td></tr></tfoot>
      </table>
      <div className="sh-actions">
        <a className="btn primary small" href={wa} target="_blank" rel="noreferrer" title="Cihaz listesi ve referans kodunuzla WhatsApp mesajı hazırlanır">WhatsApp'tan Youvam teklifi al</a>
        <a className="btn ghost small" href={youvamQuoteUrl(ref)} target="_blank" rel="noreferrer">Teklif formu</a>
        <a className="btn ghost small" href={youvamCatalogUrl(ref)} target="_blank" rel="noreferrer">Ürünler</a>
        <a className="btn ghost small" href={youvamDemoUrl(ref)} target="_blank" rel="noreferrer">Canlı demo</a>
      </div>
      <p className="muted tiny sh-partner">
        {ref ? <>Referans kodunuz <b>{ref}</b> teklif mesajına eklenir. </> : null}
        Projesine akıllı ev ekleyip müşterisini yönlendiren mimarlara Youvam iş ortaklığı programında proje bedelinin %10'u ödenir.{" "}
        <a href={youvamPartnerUrl(ref)} target="_blank" rel="noreferrer">İş ortağı ol</a>
      </p>
    </div>
  );
}
