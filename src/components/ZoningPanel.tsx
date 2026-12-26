import { useRef, useState } from "react";
import type { Program } from "../shared/schema";
import type { BuildingLayout } from "../geometry/layout";
import { zoningCheck, DEFAULT_SETBACKS } from "../geometry/zoning";
import { sitePlanSVG } from "../geometry/svg";
import { PROFILES, regulationOf, type RegulationId } from "../geometry/permit";
import { callReadZoning } from "../platform";
import { applyZoningRead, type ZoningRead } from "../shared/zoningdoc";
import { SvgSheet } from "./SvgSheet";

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
      <section className={`card ${failing.length ? "bad" : "good"}`}>
        <h3>{failing.length ? `${failing.length} kontrol sınırı aşıyor` : "Girilen sınırlar içinde"}</h3>
        <table className="checks">
          <thead><tr><th>Kontrol</th><th className="num">Proje</th><th className="num">Sınır</th><th /></tr></thead>
          <tbody>
            {z.checks.map((c) => (
              <tr key={c.label}>
                <td>{c.label}{c.ref && <div className="muted small">{c.ref}</div>}{c.note && <div className="small bad-text">{c.note}</div>}</td>
                <td className="num">{c.value}</td>
                <td className="num">{c.limit}</td>
                <td>{c.ok == null ? <span className="sev eksik">EKSİK</span> : c.ok ? <span className="pill ok">Uygun</span> : <span className="pill no">Aşıyor</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="muted small">Arsa {z.siteArea.toFixed(0)} m² · taban oturumu {z.footprintArea.toFixed(0)} m² · emsale giren alan {z.grossTotal.toFixed(0)} m²</div>
      </section>
      <SvgSheet svg={sitePlanSVG(layout, program)} name={`${program.projectName}-vaziyet`} />
    </div>
  );
}
