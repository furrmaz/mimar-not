import { useRef, useState } from "react";
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "../geometry/layout";
import { zoningCheck, DEFAULT_SETBACKS } from "../geometry/zoning";
import { sitePlanSVG } from "../geometry/svg";
import { PROFILES, regulationOf, type RegulationId } from "../geometry/permit";
import { callReadZoning } from "../platform";
import { applyZoningRead, type ZoningRead } from "../shared/zoningdoc";
import { SvgSheet } from "./SvgSheet";
import { EDGE_LABEL, polyArea, type EdgeKind } from "../geometry/parcel";
import { kotText } from "../geometry/kot";
import { energyCheck } from "../geometry/energy";

/** TS 825:2024 iklim bölgesi ve önerilen yalıtım kalınlıkları */
function EnergyCard({ program, layout, onChange }: { program: Program; layout: BuildingLayout; onChange: (p: Program) => void }) {
  const e = energyCheck(program, layout);
  const c2 = (v: number) => v.toFixed(2).replace(".", ",");
  return (
    <section className="card">
      <div className="row-between">
        <h3>Isı yalıtımı (TS 825:2024)</h3>
        <label className="field" style={{ minWidth: 220 }}>
          <span>İklim bölgesi{e.zone == null && <span className="sev eksik" style={{ marginLeft: 6 }}>EKSİK</span>}</span>
          <select value={program.site.climateZone ?? ""} onChange={(ev) => onChange({ ...program, site: { ...program.site, climateZone: ev.target.value ? Number(ev.target.value) : null } })}>
            <option value="">{e.zone && e.source !== "elle" ? `İlden (${e.zone}. bölge)` : "İlden bul"}</option>
            {[1, 2, 3, 4, 5, 6].map((z) => <option key={z} value={z}>{z}. bölge</option>)}
          </select>
        </label>
      </div>
      <table className="checks">
        <thead><tr><th>Bileşen</th><th className="num">Hedef U</th><th className="num">Hesap U</th><th>Önerilen yalıtım</th></tr></thead>
        <tbody>{e.elements.map((q) => (
          <tr key={q.id}><td>{q.name}</td><td className="num">≤ {c2(q.target)}</td><td className="num">{c2(q.u)}</td><td className="small">{q.insulation ? `${q.insulation.name} ${q.insulation.cm} cm` : q.layers}</td></tr>
        ))}</tbody>
      </table>
      <div className="muted small">TS 825 (Ekim 2024) 1 Nisan 2025'ten beri zorunludur (MHGM-2025/1). U değerleri standardın tavsiye değerleridir; kalınlıklar tuğla duvar, betonarme döşeme ve λ ≤ 0,035–0,040 yalıtım varsayımıyla hesaplanır. Kesin hesap, yoğuşma tahkiki ve Enerji Kimlik Belgesi ısı yalıtım projesinde yapılır. {e.notes[0]}</div>
    </section>
  );
}

type Edge = { kind: EdgeKind; roadWidth?: number | null };
const RECT_SIDES = ["Ön (sokak)", "Sağ", "Arka", "Sol"];
const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

/** Parsel biçimi ve kenar tipleri: dikdörtgen (4 kenar) ya da köşe noktalarıyla poligon */
function ParcelCard({ program, onChange }: { program: Program; onChange: (p: Program) => void }) {
  const site = program.site;
  const poly = site.polygon ?? null;
  const n = poly?.length ?? 4;
  const edges: Edge[] = Array.from({ length: n }, (_, i) => (site.edges?.[i] as Edge | undefined) ?? { kind: i === 0 ? "yol" : "komsu" });
  const setEdges = (es: Edge[]) => onChange({ ...program, site: { ...site, edges: es } });
  const setEdge = (i: number, e: Partial<Edge>) => setEdges(edges.map((q, k) => (k === i ? { ...q, ...e } : q)));
  // poligon: en küçük x / y sıfıra çekilir, genişlik / derinlik sınır kutusu olur
  const setPoly = (pts: { x: number; y: number }[] | null, es = edges) => {
    if (!pts) { onChange({ ...program, site: { ...site, polygon: null, edges: es.slice(0, 4) } }); return; }
    const mx = Math.min(...pts.map((q) => q.x)), my = Math.min(...pts.map((q) => q.y));
    const q = pts.map((v) => ({ x: Math.round((v.x - mx) * 100) / 100, y: Math.round((v.y - my) * 100) / 100 }));
    const w = Math.max(...q.map((v) => v.x)), d = Math.max(...q.map((v) => v.y));
    const ne = Array.from({ length: q.length }, (_, i) => es[i] ?? { kind: "komsu" as EdgeKind });
    onChange({ ...program, site: { ...site, polygon: q, edges: ne, width: w > 3 ? w : site.width, depth: d > 3 ? d : site.depth } });
  };
  const toPoly = () => setPoly([{ x: 0, y: 0 }, { x: site.width, y: 0 }, { x: site.width, y: site.depth }, { x: 0, y: site.depth }]);
  const kindSel = (i: number) => (
    <select value={edges[i].kind} onChange={(e) => setEdge(i, { kind: e.target.value as EdgeKind })}>
      {(Object.keys(EDGE_LABEL) as EdgeKind[]).map((k) => <option key={k} value={k}>{EDGE_LABEL[k]}</option>)}
    </select>
  );
  const roadIn = (i: number) => edges[i].kind === "yol"
    ? <input type="number" step={0.5} placeholder="yol gen. (m)" value={edges[i].roadWidth ?? ""} onChange={(e) => setEdge(i, { roadWidth: num(e.target.value) })} />
    : <span className="muted small">—</span>;
  return (
    <section className="card">
      <div className="row-between">
        <h3>Parsel ve kenarlar</h3>
        <div className="row">
          <button className={`btn small ${!poly ? "primary-outline" : ""}`} onClick={() => setPoly(null)}>Dikdörtgen</button>
          <button className={`btn small ${poly ? "primary-outline" : ""}`} onClick={() => (poly ? null : toPoly())}>Köşe noktalarıyla</button>
        </div>
      </div>
      {!poly ? (
        <table className="checks parcel-edges">
          <thead><tr><th>Kenar</th><th>Komşusu</th><th>Yol genişliği</th></tr></thead>
          <tbody>{RECT_SIDES.map((lbl, i) => <tr key={i}><td>{lbl} · {(i % 2 ? site.depth : site.width).toFixed(2)} m</td><td>{kindSel(i)}</td><td>{roadIn(i)}</td></tr>)}</tbody>
        </table>
      ) : (
        <table className="checks parcel-edges">
          <thead><tr><th>Nokta</th><th>x (m)</th><th>y (m)</th><th>Sonraki kenar</th><th>Yol genişliği</th><th /></tr></thead>
          <tbody>
            {poly.map((q, i) => (
              <tr key={i}>
                <td>P{i + 1}</td>
                <td><input type="number" step={0.1} value={q.x} onChange={(e) => setPoly(poly.map((v, k) => (k === i ? { ...v, x: num(e.target.value) ?? 0 } : v)))} /></td>
                <td><input type="number" step={0.1} value={q.y} onChange={(e) => setPoly(poly.map((v, k) => (k === i ? { ...v, y: num(e.target.value) ?? 0 } : v)))} /></td>
                <td>P{i + 1}→P{((i + 1) % poly.length) + 1} {kindSel(i)}</td>
                <td>{roadIn(i)}</td>
                <td>{poly.length > 3 && <button className="btn small" title="Noktayı sil" onClick={() => setPoly(poly.filter((_, k) => k !== i), edges.filter((_, k) => k !== i))}>×</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="row" style={{ marginTop: 6 }}>
        {poly && <button className="btn small" onClick={() => { const a = poly[poly.length - 1], b = poly[0]; setPoly([...poly, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }], [...edges, { kind: "komsu" }]); }}>+ Nokta ekle</button>}
        {!poly && <button className="btn small" onClick={() => setEdges(edges.map((e, i) => (i === 3 ? { kind: "yol" } : i === 0 ? e : { kind: e.kind === "yol" ? "komsu" : e.kind })))}>Köşe başı parsel (sol yol)</button>}
        {poly && <span className="muted small">Parsel {polyArea(poly).toFixed(1)} m²</span>}
      </div>
      <div className="muted small">x sokak boyunca sağa, y sokaktan arkaya ölçülür (aplikasyon krokisinden ya da imar durumundaki parsel ölçülerinden). Yol ve park / yeşil alana bakan kenarlarda ön bahçe mesafesi, sokağın karşısındaki komşu kenarda arka, diğerlerinde yan bahçe mesafesi uygulanır (PAİY md. 23). Bitişik nizamda yan komşu kenarlarda, ikiz nizamda sağ kenarda bahçe mesafesi aranmaz.</div>
    </section>
  );
}

/** Kot: yolun mutlak kotu ve hesaplanan kotlandırma */
function KotCard({ program, z, onChange }: { program: Program; z: ReturnType<typeof zoningCheck>; onChange: (p: Program) => void }) {
  const k = z.kot;
  const set = (key: "roadLevel" | "slope" | "lotBelowRoad", v: string) => onChange({ ...program, site: { ...program.site, [key]: num(v) } });
  return (
    <section className="card">
      <h3>Kot ve tabii zemin</h3>
      <div className="grid-fields">
        <label className="field"><span>Yol kotu (kot belgesi){program.site.roadLevel == null && <span className="sev eksik" style={{ marginLeft: 6 }}>EKSİK</span>}</span>
          <input type="number" step={0.01} placeholder="ör. 112.40" value={program.site.roadLevel ?? ""} onChange={(e) => set("roadLevel", e.target.value)} /></label>
        <label className="field"><span>Arsa eğimi (%), arkaya doğru</span>
          <input type="number" step={1} value={program.site.slope ?? ""} placeholder="0" onChange={(e) => set("slope", e.target.value)} /></label>
        <label className="field"><span>Arsa yolun kaç m altında</span>
          <input type="number" step={0.1} value={program.site.lotBelowRoad ?? ""} placeholder="0" onChange={(e) => set("lotBelowRoad", e.target.value)} /></label>
      </div>
      {k && (
        <table className="checks">
          <tbody>
            <tr><td>Kotlandırma</td><td>{k.methodText}</td></tr>
            <tr><td>±0.00</td><td>{k.zeroAbs != null ? k.zeroAbs.toFixed(2) : `yol kotunun ${(-k.road).toFixed(2)} m üstü`}</td></tr>
            <tr><td>Yol / tretuvar</td><td>{kotText(k.road, k)} / {kotText(k.tretuvar, k)}</td></tr>
            <tr><td>Kot alınan nokta</td><td>{kotText(k.kotPoint, k)} · subasman {k.subasman.toFixed(2)} m</td></tr>
            <tr><td>Parsel köşeleri (tabii zemin)</td><td>{k.corners.map((c) => kotText(c.z, k)).join(" · ")}</td></tr>
          </tbody>
        </table>
      )}
      <div className="muted small">Tretuvar yol kotunun 0,18 m üstüdür (md. 11/2). Bina yüksekliği kot alınan noktadan saçağa ölçülür. Kot belgesindeki yol kotunu girerseniz kesit, vaziyet ve DXF'te mutlak kotlar da yazılır.</div>
    </section>
  );
}

type ZKey = "taks" | "kaks" | "maxFloors" | "hmax" | "frontSetback" | "sideSetback" | "rearSetback";
const FIELDS: { key: ZKey; label: string; step: number; placeholder?: string }[] = [
  { key: "taks", label: "TAKS", step: 0.01 },
  { key: "kaks", label: "KAKS / Emsal", step: 0.05 },
  { key: "maxFloors", label: "Azami kat adedi", step: 1 },
  { key: "hmax", label: "Hmax (m)", step: 0.5 },
  { key: "frontSetback", label: "Ön bahçe (m)", step: 0.5, placeholder: String(DEFAULT_SETBACKS.front) },
  { key: "sideSetback", label: "Yan bahçe (m)", step: 0.5, placeholder: String(DEFAULT_SETBACKS.side) },
  { key: "rearSetback", label: "Arka bahçe (m)", step: 0.5, placeholder: String(DEFAULT_SETBACKS.rear) },
];
type SKey = "il" | "ilce" | "mahalle" | "pafta" | "ada" | "parsel" | "projectCode";
const KUNYE: { key: SKey; label: string }[] = [
  { key: "il", label: "İl" }, { key: "ilce", label: "İlçe" }, { key: "mahalle", label: "Mahalle" },
  { key: "pafta", label: "Pafta" }, { key: "ada", label: "Ada" }, { key: "parsel", label: "Parsel" },
  { key: "projectCode", label: "Proje kodu (EK-1)" },
];

/** Fotoğrafı en çok 2000 px'e küçültüp JPEG base64'e çevirir; PDF olduğu gibi gider */
async function fileToPart(f: File): Promise<{ mediaType: string; data: string }> {
  const b64 = (blob: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => no(r.error); r.readAsDataURL(blob); });
  if (f.type === "application/pdf") return { mediaType: f.type, data: await b64(f) };
  const url = URL.createObjectURL(f);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/jpeg", 0.88));
    return { mediaType: "image/jpeg", data: await b64(blob) };
  } finally { URL.revokeObjectURL(url); }
}

export function ZoningPanel({ program, layout, onChange }: { program: Program; layout: BuildingLayout; onChange: (p: Program) => void }) {
  const zoning = program.zoning ?? { taks: null, kaks: null, maxFloors: null, hmax: null, frontSetback: null, sideSetback: null, rearSetback: null };
  const z = zoningCheck(program, layout);
  const prof = regulationOf(program);
  const setZ = (k: ZKey, v: string) => onChange({ ...program, zoning: { ...zoning, [k]: v === "" ? null : Number(v) } });
  const setS = (k: SKey, v: string) => onChange({ ...program, site: { ...program.site, [k]: v.trim() === "" ? null : v } });
  const failing = z.checks.filter((c) => c.ok === false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [read, setRead] = useState<{ r?: ZoningRead; error?: string } | null>(null);

  const readDoc = async (files: FileList | null) => {
    if (!files?.length) return;
    setReading(true); setRead(null);
    try {
      const parts = await Promise.all([...files].slice(0, 4).map(fileToPart));
      const r = await callReadZoning({ files: parts });
      if (!r.isZoningDoc) { setRead({ error: "Bu belge imar durumu belgesine benzemiyor. Belediyeden aldığınız imar durumunu ya da plan notlarını okutun.", r }); return; }
      onChange(applyZoningRead(program, r));
      setRead({ r });
    } catch (e) {
      setRead({ error: (e as Error).message || "Belge okunamadı." });
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="zoning">
      <section className="card">
        <div className="row-between">
          <h3>İmar durumu</h3>
          <button className="btn small primary-outline" disabled={reading} onClick={() => fileRef.current?.click()} title="Belediyeden alınan imar durumu belgesinin fotoğrafını ya da PDF'ini seçin">
            {reading ? "Belge okunuyor…" : "İmar durumu belgesini okut"}
          </button>
          <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => void readDoc(e.target.files)} />
        </div>
        {read?.error && <div className="alert bad small">{read.error}</div>}
        {read?.r && !read.error && (
          <div className="alert good small">
            Belge okundu ve değerler aşağıya yazıldı{read.r.use ? ` (${read.r.use}${read.r.order ? `, ${read.r.order} nizam` : ""})` : ""}. Lütfen belgeyle karşılaştırın.
            {read.r.unreadable.length > 0 && <> Belgede bulunamayan ya da okunamayanlar: <b>{read.r.unreadable.join(", ")}</b>.</>}
          </div>
        )}
        <div className="grid-fields">
          {FIELDS.map((f) => (
            <label className="field" key={f.key}>
              <span>{f.label}{zoning[f.key] == null && !f.placeholder ? <span className="sev eksik" style={{ marginLeft: 6 }}>EKSİK</span> : null}</span>
              <input type="number" step={f.step} value={zoning[f.key] ?? ""} placeholder={f.placeholder ?? "girilmedi"} onChange={(e) => setZ(f.key, e.target.value)} />
            </label>
          ))}
          <label className="field">
            <span>Yapı nizamı</span>
            <input type="text" value={zoning.order ?? ""} placeholder="ayrık / bitişik / blok" onChange={(e) => onChange({ ...program, zoning: { ...zoning, order: e.target.value || null } })} />
          </label>
          <label className="field">
            <span>Uygulanan yönetmelik</span>
            <select value={zoning.regulation ?? ""} onChange={(e) => onChange({ ...program, zoning: { ...zoning, regulation: (e.target.value || null) as RegulationId | null } })}>
              <option value="">İlden seç ({prof.short})</option>
              {Object.values(PROFILES).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        </div>
        <div className="muted small">Boş bırakılan çekme mesafelerinde Planlı Alanlar İmar Yönetmeliği varsayılanları (ön 5 m, yan 3 m, arka 3 m) kullanılır ve Denetim'de "EKSİK" diye işaretlenir. İstanbul, Ankara ve İzmir'de ilin imar yönetmeliği uygulanır. Ön tasarım kontrolüdür; emsal dışı alanlar sadeleştirilmiştir.</div>
        {(zoning.planNotes?.length ?? 0) > 0 && (
          <>
            <h4>Plan notları</h4>
            <ul className="small">{zoning.planNotes!.map((n, i) => <li key={i}>{n}</li>)}</ul>
          </>
        )}
      </section>
      <section className="card">
        <h3>Ruhsat künyesi</h3>
        <div className="grid-fields">
          {KUNYE.map((f) => (
            <label className="field" key={f.key}>
              <span>{f.label}</span>
              <input type="text" value={(program.site?.[f.key] as string | null | undefined) ?? ""} placeholder="girilmedi" onChange={(e) => setS(f.key, e.target.value)} />
            </label>
          ))}
        </div>
        <div className="muted small">Künye ruhsat setinin kapağına ve her paftanın antedine yazılır. Proje kodu Dijital Proje Yönetmeliği'ne (EK-1) göre idareden alınır; DXF ve IFC dosya adlarında kullanılır.</div>
      </section>
      <ParcelCard program={program} onChange={onChange} />
      <KotCard program={program} z={z} onChange={onChange} />
      <EnergyCard program={program} layout={layout} onChange={onChange} />
      <section className={`card ${failing.length ? "bad" : "good"}`}>
        <h3>{failing.length ? `${failing.length} kontrol sınırı aşıyor` : "Girilen sınırlar içinde"}</h3>
        <table className="checks">
          <thead><tr><th>Kontrol</th><th className="num">Proje</th><th className="num">Sınır</th><th /></tr></thead>
          <tbody>
            {z.checks.map((c) => (
              <tr key={c.label + c.ref}>
                <td>{c.label}{c.ref && <div className="muted small">{c.ref}</div>}{c.note && <div className="small bad-text">{c.note}</div>}</td>
                <td className="num">{c.value}</td>
                <td className="num">{c.limit}</td>
                <td>{c.ok == null ? (c.info ? <span className="pill">Bilgi</span> : <span className="sev eksik">EKSİK</span>) : c.ok ? <span className="pill ok">Uygun</span> : <span className="pill no">Aşıyor</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="muted small">{z.parcel?.custom ? "Parsel" : "Arsa"} {z.siteArea.toFixed(0)} m² · taban oturumu {z.footprintArea.toFixed(0)} m² · emsale giren alan {z.grossTotal.toFixed(0)} m²</div>
      </section>
      <SvgSheet svg={sitePlanSVG(layout, program)} name={`${program.projectName}-vaziyet`} />
    </div>
  );
}
