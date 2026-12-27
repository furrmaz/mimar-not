import type { Program } from "../shared/schema";
import type { BuildingLayout } from "../geometry/layout";
import { areaTable, roomChecks } from "../geometry/roomcheck";
import { regulationOf } from "../geometry/permit";
import { isMultiBlock, unitCounts } from "../geometry/blocks";
import { zoningCheck } from "../geometry/zoning";
import { CostPanel } from "./CostPanel";
import type { CostBlock } from "../geometry/costreport";
import { structurePlan, structureSVG } from "../geometry/structure";
import { saveOutput } from "../store";

const m2 = (v: number) => v.toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function AreasPanel({ program, layout, onPrintCost }: { program: Program; layout: BuildingLayout; onPrintCost?: () => void }) {
  const st = structurePlan(layout);
  const { rows, total } = areaTable(layout);
  const issues = roomChecks(layout, regulationOf(program));
  const hard = issues.filter((i) => !i.soft);
  const soft = issues.filter((i) => i.soft);
  const multi = isMultiBlock(program);
  const units = multi ? unitCounts(program) : [];
  const site = multi ? (zoningCheck(program, layout).blocks ?? []).map((b) => ({ name: b.name, ...areaTable(b.L).total })) : [];
  const siteTotal = site.reduce((t, b) => ({ gross: t.gross + b.gross, outdoor: t.outdoor + b.outdoor, net: t.net + b.net }), { gross: 0, outdoor: 0, net: 0 });
  const costBlocks = costBlocksOf(program, layout);
  return (
    <div>
      {multi && (
        <section className="card">
          <h3>Daire listesi · {units.reduce((s, u) => s + u.count, 0)} daire</h3>
          <table>
            <thead><tr><th>Daire tipi</th><th className="num">Adet</th><th className="num">Net alan (m²)</th><th className="num">Balkon / teras (m²)</th><th>Bloklar</th></tr></thead>
            <tbody>
              {units.map((u) => (
                <tr key={u.type}><td>{u.type}</td><td className="num">{u.count}</td><td className="num">{m2(u.area)}</td><td className="num">{m2(u.outdoor)}</td><td>{[...u.blocks].join(", ")}</td></tr>
              ))}
            </tbody>
          </table>
          <h3 style={{ marginTop: 16 }}>Site toplamı</h3>
          <table>
            <thead><tr><th>Blok</th><th className="num">Net alan (m²)</th><th className="num">Brüt alan (m²)</th><th className="num">Balkon / teras (m²)</th></tr></thead>
            <tbody>
              {site.map((b) => <tr key={b.name}><td>{b.name}</td><td className="num">{m2(b.net)}</td><td className="num">{m2(b.gross)}</td><td className="num">{m2(b.outdoor)}</td></tr>)}
              <tr style={{ fontWeight: 600 }}><td>Toplam</td><td className="num">{m2(siteTotal.net)}</td><td className="num">{m2(siteTotal.gross)}</td><td className="num">{m2(siteTotal.outdoor)}</td></tr>
            </tbody>
          </table>
          <div className="muted small">Daire net alanı, daire tipindeki odaların program alanlarının toplamıdır. Aşağıdaki kat tablosu seçili bloğa aittir; maliyet tüm siteyi kapsar.</div>
        </section>
      )}
      <section className="card">
        <h3>Alan tablosu{multi ? ` · ${program.blocks![program.blockIndex ?? 0]?.name}` : ""}</h3>
        <table>
          <thead><tr><th>Kat</th><th className="num">Mahal</th><th className="num">Net alan (m²)</th><th className="num">Brüt alan (m²)</th><th className="num">Balkon / teras (m²)</th></tr></thead>
          <tbody>
            {[...rows, total].map((r) => (
              <tr key={r.floor} style={r === total ? { fontWeight: 600 } : undefined}>
                <td>{r.floor}</td><td className="num">{r.rooms}</td><td className="num">{m2(r.net)}</td><td className="num">{m2(r.gross)}</td><td className="num">{m2(r.outdoor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="muted small">Net alan duvar akslarından ölçülen mahal alanlarının toplamıdır (hol ve merdiven dahil). Brüt alan dış duvar dış yüzünden ölçülür. {multi ? "" : "Müşterinin istediği toplam: "}{multi ? "" : m2(program.floors.reduce((s, f) => s + f.rooms.reduce((t, r) => t + r.area, 0), 0)) + " m² net."}</div>
      </section>

      <CostPanel blocks={costBlocks} title={multi ? `${program.blocks!.length} blok, site toplamı` : undefined} onPrint={onPrintCost}
        onExcel={async (s) => { const { metrajWorkbook } = await import("../geometry/metrajxlsx"); await saveOutput(`${program.projectName}-metraj`, "xlsx", metrajWorkbook(program, layout, costBlocks, s)); }} />

      <section className="card">
        <h3>Taşıyıcı sistem ön önerisi</h3>
        <div className="stats" style={{ marginBottom: 10 }}>
          <div><b>{st.xs.length} × {st.ys.length}</b><span>aks</span></div>
          <div><b>{st.columns.length}</b><span>kolon</span></div>
          <div><b>{st.maxSpan.toLocaleString("tr-TR")} m</b><span>en büyük açıklık</span></div>
          <div><b>{st.beam.w}×{st.beam.h} cm</b><span>kiriş</span></div>
          <div><b>{st.slab} cm</b><span>plak döşeme</span></div>
        </div>
        <div className="struct-svg" dangerouslySetInnerHTML={{ __html: structureSVG(layout, st) }} />
        <table>
          <thead><tr><th>Kolon</th><th className="num">Boyut (cm)</th><th className="num">Etki alanı (m²)</th></tr></thead>
          <tbody>
            {Object.entries(st.columns.reduce<Record<string, { names: string[]; trib: number }>>((m, c) => { const k = `${c.w}×${c.d}`; (m[k] ??= { names: [], trib: 0 }).names.push(c.ax + c.ay); m[k].trib = Math.max(m[k].trib, c.trib); return m; }, {})).map(([k, v]) => (
              <tr key={k}><td>{v.names.join(", ")}</td><td className="num">{k}</td><td className="num">≤ {m2(v.trib)}</td></tr>
            ))}
          </tbody>
        </table>
        <ul style={{ margin: "8px 0", paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>{st.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        <div className="muted small">Kırmızı kesikli çizgiler aks, mavi şeritler kiriş, siyah dikdörtgenler kolon; turuncu kesikli çizgi üst katların oturumudur. Akslar DXF çıktısında A-AKS ve A-KOLON katmanlarındadır.</div>
      </section>

      <section className={`card ${hard.length ? "bad" : "good"}`}>
        <h3>{hard.length ? `Asgari ölçü uyarıları (${hard.length})` : "Mahaller asgari ölçüleri sağlıyor"}</h3>
        {hard.length > 0 && <IssueList items={hard} />}
        <div className="muted small">Planlı Alanlar İmar Yönetmeliği'ndeki konut asgari ölçüleri esas alınan ön kontroldür; yerel imar yönetmeliği farklı değer verebilir.</div>
      </section>
      {soft.length > 0 && (
        <section className="card questions">
          <h3>Programdan küçük kalan mahaller ({soft.length})</h3>
          <IssueList items={soft} />
          <div className="muted small">Oturum alanını büyütmek ya da mahal sayısını azaltmak için Program sekmesini kullanın.</div>
        </section>
      )}
    </div>
  );
}

export function IssueList({ items }: { items: { floor: string; room: string; message: string }[] }) {
  return (
    <ul style={{ margin: "0 0 8px", paddingLeft: 18, lineHeight: 1.6, fontSize: 14 }}>
      {items.map((i, k) => <li key={k}><b>{i.room}</b> <span className="muted">({i.floor})</span>: {i.message}</li>)}
    </ul>
  );
}

/** Maliyet raporu blokları: çok bloklu sitede bütün bloklar, yoksa tek bina */
export function costBlocksOf(program: Program, layout: BuildingLayout): CostBlock[] {
  if (!isMultiBlock(program)) return [{ name: program.projectName, L: layout }];
  const list = (zoningCheck(program, layout).blocks ?? []).map((b) => ({ name: b.name, L: b.L }));
  return list.length ? list : [{ name: program.projectName, L: layout }];
}
