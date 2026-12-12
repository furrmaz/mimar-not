import { useEffect, useMemo, useState } from "react";
import type { Program } from "../shared/schema";
import { buildLayout } from "../geometry/layout";
import { blockView, isMultiBlock } from "../geometry/blocks";
import { elevationSVG, FACADE_NAMES, planSVG, sectionSVG, sitePlanSVG, type Facade } from "../geometry/svg";
import { areaTable } from "../geometry/roomcheck";
import { getPublicShare, postShareComment, type PublicShare, type ShareComment } from "../cloud";
import { ThreeView } from "./ThreeView";
import { PinOverlay } from "./PlanNotes";
import { roomAt } from "../geometry/analysis";
import { SMART_PACKAGES, smartHomePlan, smartMarkers } from "../geometry/smarthome";
import { youvamDemoUrl, youvamWhatsappUrl } from "../partners/youvam";
import { SmartLegend } from "./SmartLegend";

type Tab = "3d" | "plan" | "cephe" | "vaziyet" | "maliyet" | "akilli";
const NAME_KEY = "planhane.share.name";

/** Müşteri görünümü: paylaşım bağlantısıyla açılan salt okunur proje (3D, planlar, cepheler, yorum). */
export function ShareViewer({ token }: { token: string }) {
  const [data, setData] = useState<PublicShare | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("3d");
  const [block, setBlock] = useState(0);
  const [floor, setFloor] = useState(0);
  const [facade, setFacade] = useState<Facade | "kesit">("front");
  const [comments, setComments] = useState<ShareComment[]>([]);
  const [name, setName] = useState(() => { try { return localStorage.getItem(NAME_KEY) ?? ""; } catch { return ""; } });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  /** Plan üstüne yorum bırakma */
  const [pinning, setPinning] = useState(false);

  useEffect(() => {
    getPublicShare(token).then((d) => { setData(d); setComments(d.comments); document.title = `${d.title} · Planhane`; }, (e) => setErr((e as Error).message));
  }, [token]);

  const root = data?.program as Program | undefined;
  const multi = root ? isMultiBlock(root) : false;
  const view = useMemo(() => (root ? blockView(root, block) : undefined), [root, block]);
  const layout = useMemo(() => { try { return view ? buildLayout(view) : undefined; } catch { return undefined; } }, [view]);

  if (err) return <div className="share-page"><div className="share-empty"><h1>Planhane</h1><p>{err}</p></div></div>;
  if (!data || !view) return <div className="share-page"><div className="share-empty"><p>Proje yükleniyor…</p></div></div>;
  if (!layout) return <div className="share-page"><div className="share-empty"><p>Proje açılamadı. Mimarınızdan bağlantıyı güncellemesini isteyin.</p></div></div>;

  const fl = layout.floors[Math.min(floor, layout.floors.length - 1)];
  const smart = data.smart ? smartHomePlan(layout) : null;
  const marks = smart ? smartMarkers(layout, smart) : [];
  const allPkgs = new Set(SMART_PACKAGES.map((p) => p.id));
  const quote = smart ? youvamWhatsappUrl({ project: root!.projectName, office: data.office, ref: data.ref, typology: smart.typology, areaPerHome: smart.areaPerHome, homes: smart.homes, typologies: smart.typologies, packages: allPkgs, totals: smart.totals }) : "";
  const tabs: [Tab, string][] = [["3d", "3D model"], ["plan", "Kat planları"], ["cephe", "Kesit ve cepheler"], ["vaziyet", "Vaziyet"], ...(data.cost ? [["maliyet", "Yaklaşık maliyet"] as [Tab, string]] : []), ...(smart ? [["akilli", "Akıllı ev"] as [Tab, string]] : [])];
  const tlr = (v: number) => (Math.round(v / 10000) * 10000).toLocaleString("tr-TR") + " ₺";
  const total = areaTable(layout).total;
  const pinComment = async (p: { x: number; y: number; w?: number; h?: number }, t: string) => {
    setSending(true); setSent(null);
    try {
      const cx = p.w ? p.x + p.w / 2 : p.x, cy = p.h ? p.y + p.h / 2 : p.y;
      const r = roomAt(fl, cx, cy);
      setComments(await postShareComment(token, name.trim(), r ? `${r.name}: ${t}` : t, { level: fl.level, x: cx, y: cy, block: multi ? block : undefined }));
      setSent("Plan üstündeki yorumunuz mimarınıza iletildi.");
      setPinning(false);
    } catch (e) { setSent((e as Error).message); }
    finally { setSending(false); }
  };
  const pins = comments.map((c, i) => ({ c, i })).filter(({ c }) => c.pin && c.pin.level === fl.level && (c.pin.block == null || c.pin.block === block))
    .map(({ c, i }) => ({ id: String(c.id), n: i + 1, x: c.pin!.x, y: c.pin!.y, color: "#7048e8", title: `${c.name || "Yorum"}: ${c.text}` }));
  const send = async () => {
    if (text.trim().length < 2) return;
    setSending(true); setSent(null);
    try {
      setComments(await postShareComment(token, name.trim(), text.trim()));
      try { localStorage.setItem(NAME_KEY, name.trim()); } catch { /* yok say */ }
      setText(""); setSent("Yorumunuz mimarınıza iletildi.");
    } catch (e) { setSent((e as Error).message); }
    finally { setSending(false); }
  };

  return (
    <div className="share-page">
      <header className="share-head">
        <div>
          <h1>{root!.projectName}</h1>
          <div className="muted">{[root!.buildingType, data.office].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="share-stats">
          <div><b>{layout.floors.length}</b><span>kat</span></div>
          <div><b>{Math.round(total.net)} m²</b><span>net alan</span></div>
          <div><b>{Math.round(total.gross)} m²</b><span>brüt alan</span></div>
        </div>
      </header>
      {root!.summary && <p className="share-summary">{root!.summary}</p>}
      {multi && (
        <div className="subtabs">{root!.blocks!.map((b, i) => <button key={i} className={block === i ? "active" : ""} onClick={() => { setBlock(i); setFloor(0); }}>{b.name}</button>)}</div>
      )}
      <nav className="tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>{label}</button>
        ))}
      </nav>
      <div className="share-body">
        {tab === "3d" && <ThreeView layout={layout} program={view} viewer credits={[data.office].filter(Boolean)} />}
        {tab === "3d" && smart && <div className="share-smart-strip"><span>Bu ev akıllı olabilir: ışık, perde, kilit ve güvenlik tek uygulamadan.</span><button className="link" onClick={() => setTab("akilli")}>Cihazları gör ve teklif al →</button></div>}
        {tab === "plan" && (
          <>
            <div className="subtabs">{layout.floors.map((f, i) => <button key={f.level} className={fl === f ? "active" : ""} onClick={() => setFloor(i)}>{f.name}</button>)}</div>
            <div className="share-pin-bar">
              <button className={`btn small ${pinning ? "primary" : "ghost"}`} onClick={() => setPinning(!pinning)}>{pinning ? "İşaretlemeyi bitir" : "📍 Plan üstüne yorum bırak"}</button>
              <span className="muted small">{pinning ? "Değişmesini istediğiniz yere dokunun ve yazın. Mimarınız yorumu plandaki yeriyle görür." : pins.length ? `Bu katta ${pins.length} yorum işaretli.` : "Bir odaya dokunup doğrudan o oda için yorum yazabilirsiniz."}</span>
            </div>
            <div className="share-sheet with-pins">
              <div className="sheet-canvas">
                <div dangerouslySetInnerHTML={{ __html: planSVG(layout, fl, view) }} />
                <PinOverlay L={layout} floor={fl} pins={pins} placing={pinning && !sending} onSave={(p, t) => void pinComment(p, t)} placeholder="Ör: burası daha geniş olsun, mutfak bahçeye açılsın" />
              </div>
            </div>
          </>
        )}
        {tab === "cephe" && (
          <>
            <div className="subtabs">
              {(Object.keys(FACADE_NAMES) as Facade[]).map((f) => <button key={f} className={facade === f ? "active" : ""} onClick={() => setFacade(f)}>{FACADE_NAMES[f]}</button>)}
              <button className={facade === "kesit" ? "active" : ""} onClick={() => setFacade("kesit")}>Kesit</button>
            </div>
            <div className="share-sheet" dangerouslySetInnerHTML={{ __html: facade === "kesit" ? sectionSVG(layout, view) : elevationSVG(layout, view, facade) }} />
          </>
        )}
        {tab === "vaziyet" && <div className="share-sheet" dangerouslySetInnerHTML={{ __html: sitePlanSVG(layout, view) }} />}
        {tab === "maliyet" && data.cost && (
          <section className="card share-cost">
            <div className="cost-kpis">
              <div className="big"><b>{tlr(data.cost.low)} – {tlr(data.cost.high)}</b><span>yaklaşık yapım maliyeti (KDV hariç)</span></div>
              <div><b>{Math.round(data.cost.perM2).toLocaleString("tr-TR")} ₺/m²</b><span>{Math.round(data.cost.gross).toLocaleString("tr-TR")} m² brüt alan</span></div>
              <div><b>{data.cost.quality}</b><span>malzeme kalitesi · {data.cost.priceDate} fiyatları</span></div>
            </div>
            <table className="sunum-table share-cost-table">
              <tbody>{data.cost.groups.map((g) => <tr key={g.group}><td>{g.group}</td><td className="num">{tlr(g.total)}</td></tr>)}</tbody>
            </table>
            <p className="muted small">Dahil değil: {data.cost.excluded.join(", ")}. Ön tasarım çizimlerinden hesaplanan yaklaşık değerdir (± %10–15); kesin maliyet uygulama projesi ve yüklenici teklifleriyle belirlenir.</p>
          </section>
        )}
        {tab === "akilli" && smart && (
          <>
            <section className="card share-smart">
              <div>
                <h3 style={{ margin: "0 0 4px" }}>Bu evi akıllı ev yapın</h3>
                <p className="muted small" style={{ margin: 0 }}>Planınıza göre önerilen cihazlar: ışıklar ve perdeler telefondan, kapı şifreyle açılır, su ve gaz kaçağında uyarı gelir. Kurulumu mimarınızın çözüm ortağı Youvam yapar.</p>
              </div>
              <a className="btn primary" href={quote} target="_blank" rel="noreferrer">Akıllı ev teklifi al</a>
            </section>
            <div className="subtabs">{layout.floors.map((f, i) => <button key={f.level} className={fl === f ? "active" : ""} onClick={() => setFloor(i)}>{f.name}</button>)}</div>
            <SmartLegend markers={marks} level={fl.level} note={false} />
            <div className="share-sheet" dangerouslySetInnerHTML={{ __html: planSVG(layout, fl, view, { smart: marks }) }} />
            <section className="card">
              <h3>Önerilen cihazlar ({smart.totals.reduce((t, d) => t + d.count, 0)} adet)</h3>
              <ul className="sh-totals">{smart.totals.map((d) => <li key={d.kind}><b>{d.count} ×</b> {d.label}</li>)}</ul>
              <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                <a className="btn primary" href={quote} target="_blank" rel="noreferrer">WhatsApp ile teklif iste</a>
                <a className="btn ghost" href={youvamDemoUrl(data.ref)} target="_blank" rel="noreferrer">Canlı demoyu gör</a>
              </div>
              <p className="muted small">Ön listedir; kesin cihaz listesi ve fiyat yerinde keşifle belirlenir. 3D modelde “Katmanlar” menüsünden “Akıllı ev cihazları”nı açarak yerlerini görebilirsiniz.</p>
            </section>
          </>
        )}
      </div>
      <section className="card share-comment-box">
        <h3>Görüşünüzü yazın</h3>
        <input placeholder="Adınız" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <textarea rows={3} maxLength={2000} placeholder="Beğendiğiniz ya da değişmesini istediğiniz yerleri yazın. Ör: salon daha geniş olsun, mutfak bahçeye açılsın." value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row" style={{ gap: 10, alignItems: "center" }}>
          <button className="btn" disabled={sending || text.trim().length < 2} onClick={send}>{sending ? "Gönderiliyor…" : "Gönder"}</button>
          {sent && <span className="muted small">{sent}</span>}
        </div>
        {comments.length > 0 && (
          <ul className="share-comments">
            {comments.slice().reverse().map((c) => (
              <li key={c.id}>{c.pin && <span className="pin-tag">📍 {layout.floors.find((f) => f.level === c.pin!.level)?.name ?? "plan"}</span>}<b>{c.name || "Yorum"}</b> <span className="muted small">{new Date(c.at).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span><div>{c.text}</div></li>
            ))}
          </ul>
        )}
      </section>
      <footer className="share-foot muted small">Bu bir ön tasarım eskizidir; ölçüler ve alanlar uygulama projesinde kesinleşir. Son güncelleme {new Date(data.updatedAt).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" })} · Planhane ile hazırlandı.</footer>
    </div>
  );
}
