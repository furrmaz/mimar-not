import { useState } from "react";
import type { Brief } from "../brief";

/**
 * Ev sahibi (bireysel müşteri) için adım adım istek formu. Mimar notu yazmayı bilmeyen kullanıcının
 * cevaplarından Planhane'nin anlayacağı bir not metni ve proje bilgisi (kat, üslup, arsa) çıkarır.
 */
interface Answers {
  kind: string;
  floors: string;
  bedrooms: string;
  baths: string;
  kitchen: string;
  living: string[];
  outdoor: string[];
  parking: string;
  style: string;
  siteArea: string;
  siteW: string;
  siteD: string;
  people: string;
  budget: string;
  extra: string;
}

const EMPTY: Answers = { kind: "Müstakil ev", floors: "2", bedrooms: "3", baths: "2", kitchen: "Açık mutfak (salonla birleşik)", living: [], outdoor: [], parking: "Açık otopark (1 araç)", style: "Planhane seçsin", siteArea: "", siteW: "", siteD: "", people: "", budget: "", extra: "" };

const KINDS = ["Müstakil ev", "Dubleks villa", "Yazlık", "Köy evi / taş ev", "Mevcut evimi yeniletmek"];
const KITCHENS = ["Açık mutfak (salonla birleşik)", "Kapalı mutfak", "Amerikan mutfak + ayrı kiler", "Ana mutfak + arka (kirli) mutfak"];
const LIVING = ["Ebeveyn banyolu yatak odası", "Giyinme odası", "Çalışma odası", "Misafir odası (zemin katta)", "Çamaşır odası", "Kiler", "Şömine", "Galeri boşluğu (çift yükseklik salon)", "Asansör", "Sinema / oyun odası", "Spor odası", "Yaşlı/engelli dostu zemin kat"];
const OUTDOOR = ["Bahçe", "Teras", "Balkon", "Havuz", "Kış bahçesi", "Barbekü / yazlık mutfak", "Çocuk oyun alanı", "Sebze bahçesi"];
const PARKING = ["Otopark gerekmez", "Açık otopark (1 araç)", "Açık otopark (2 araç)", "Kapalı garaj (1 araç)", "Kapalı garaj (2 araç)"];
const STYLES = ["Planhane seçsin", "Modern", "Minimalist", "Çağdaş yerel (taş + ahşap)", "Akdeniz / Ege", "Klasik", "Endüstriyel", "İskandinav"];

const num = (s: string) => { const n = Number(s.replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : undefined; };

/** Cevaplardan not metni (Planhane bunu görüşme notu gibi okur) */
export function wizardNotes(a: Answers): string {
  const parts: string[] = [];
  parts.push(`${a.kind} istiyoruz${a.floors ? `, ${a.floors} katlı` : ""}.`);
  if (a.people) parts.push(`Evde ${a.people} kişi yaşayacak.`);
  parts.push(`${a.bedrooms} yatak odası, ${a.baths} banyo/WC olsun.`);
  parts.push(`${a.kitchen} istiyoruz.`);
  if (a.living.length) parts.push(`Ayrıca: ${a.living.join(", ").toLocaleLowerCase("tr-TR")}.`);
  if (a.outdoor.length) parts.push(`Dış mekân: ${a.outdoor.join(", ").toLocaleLowerCase("tr-TR")}.`);
  if (a.parking && a.parking !== "Otopark gerekmez") parts.push(`${a.parking} olsun.`);
  if (a.style && a.style !== "Planhane seçsin") parts.push(`Mimari tarz: ${a.style}.`);
  const w = num(a.siteW), d = num(a.siteD), area = num(a.siteArea);
  if (w && d) parts.push(`Arsa yaklaşık ${w} m cephe, ${d} m derinlikte${area ? ` (${area} m²)` : ""}.`);
  else if (area) parts.push(`Arsa yaklaşık ${area} m².`);
  if (a.budget) parts.push(`Bütçemiz yaklaşık ${a.budget}.`);
  if (a.extra.trim()) parts.push(a.extra.trim());
  return parts.join(" ");
}

export function HomeWizard({ brief, onApply, onClose }: { brief: Brief; onApply: (notes: string, brief: Brief) => void; onClose: () => void }) {
  const [a, setA] = useState<Answers>(EMPTY);
  const [step, setStep] = useState(0);
  const set = <K extends keyof Answers>(k: K, v: Answers[K]) => setA({ ...a, [k]: v });
  const toggle = (k: "living" | "outdoor", v: string) => set(k, a[k].includes(v) ? a[k].filter((x) => x !== v) : [...a[k], v]);
  const steps = [
    {
      title: "Nasıl bir ev?",
      body: (
        <>
          <div className="chips">{KINDS.map((k) => <button key={k} type="button" className={`chip ${a.kind === k ? "on" : ""}`} onClick={() => set("kind", k)}>{k}</button>)}</div>
          <div className="grid-fields">
            <label className="field"><span>Kat sayısı</span><select value={a.floors} onChange={(e) => set("floors", e.target.value)}>{["1", "2", "3"].map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="field"><span>Kaç kişi yaşayacak?</span><input value={a.people} onChange={(e) => set("people", e.target.value)} inputMode="numeric" placeholder="ör. 4" /></label>
            <label className="field"><span>Yatak odası</span><select value={a.bedrooms} onChange={(e) => set("bedrooms", e.target.value)}>{["1", "2", "3", "4", "5", "6"].map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="field"><span>Banyo / WC</span><select value={a.baths} onChange={(e) => set("baths", e.target.value)}>{["1", "2", "3", "4", "5"].map((x) => <option key={x}>{x}</option>)}</select></label>
          </div>
        </>
      ),
    },
    {
      title: "İçeride neler olsun?",
      body: (
        <>
          <label className="field"><span>Mutfak</span><select value={a.kitchen} onChange={(e) => set("kitchen", e.target.value)}>{KITCHENS.map((x) => <option key={x}>{x}</option>)}</select></label>
          <div className="chips">{LIVING.map((k) => <button key={k} type="button" className={`chip ${a.living.includes(k) ? "on" : ""}`} onClick={() => toggle("living", k)}>{k}</button>)}</div>
        </>
      ),
    },
    {
      title: "Dışarısı ve arsa",
      body: (
        <>
          <div className="chips">{OUTDOOR.map((k) => <button key={k} type="button" className={`chip ${a.outdoor.includes(k) ? "on" : ""}`} onClick={() => toggle("outdoor", k)}>{k}</button>)}</div>
          <div className="grid-fields">
            <label className="field"><span>Otopark</span><select value={a.parking} onChange={(e) => set("parking", e.target.value)}>{PARKING.map((x) => <option key={x}>{x}</option>)}</select></label>
            <label className="field"><span>Arsa alanı (m², biliyorsanız)</span><input value={a.siteArea} onChange={(e) => set("siteArea", e.target.value)} inputMode="decimal" /></label>
            <label className="field"><span>Arsa cephesi (m)</span><input value={a.siteW} onChange={(e) => set("siteW", e.target.value)} inputMode="decimal" /></label>
            <label className="field"><span>Arsa derinliği (m)</span><input value={a.siteD} onChange={(e) => set("siteD", e.target.value)} inputMode="decimal" /></label>
          </div>
          <p className="muted small">İmar durumu belgeniz ya da tapu krokiniz varsa aşağıdaki "Referans görsel" alanına fotoğrafını ekleyin; Planhane okur.</p>
        </>
      ),
    },
    {
      title: "Tarz ve son sözler",
      body: (
        <>
          <div className="chips">{STYLES.map((k) => <button key={k} type="button" className={`chip ${a.style === k ? "on" : ""}`} onClick={() => set("style", k)}>{k}</button>)}</div>
          <label className="field"><span>Yaklaşık bütçe (isteğe bağlı)</span><input value={a.budget} onChange={(e) => set("budget", e.target.value)} placeholder="ör. 8 milyon TL" /></label>
          <label className="field"><span>Eklemek istedikleriniz</span><textarea rows={3} value={a.extra} onChange={(e) => set("extra", e.target.value)} placeholder="ör. Salon denize baksın, mutfaktan bahçeye çıkılsın, annem bizimle kalacak…" /></label>
        </>
      ),
    },
  ];
  const last = step === steps.length - 1;
  const apply = () => {
    const w = num(a.siteW), d = num(a.siteD);
    onApply(wizardNotes(a), {
      ...brief,
      buildingKind: a.kind === "Dubleks villa" ? "Dubleks villa" : a.kind === "Yazlık" ? "Yazlık" : "Müstakil konut",
      floors: Number(a.floors) || brief.floors,
      ...(a.style !== "Planhane seçsin" ? { style: a.style } : {}),
      ...(w ? { siteWidth: w } : {}), ...(d ? { siteDepth: d } : {}),
    });
  };
  return (
    <div className="home-wizard">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <b>{steps[step].title}</b>
        <span className="muted small">{step + 1} / {steps.length}</span>
      </div>
      {steps[step].body}
      <div className="row end" style={{ gap: 8 }}>
        <button className="btn ghost small" type="button" onClick={step ? () => setStep(step - 1) : onClose}>{step ? "Geri" : "Kendim yazacağım"}</button>
        {last
          ? <button className="btn primary small" type="button" onClick={apply}>Notlara aktar</button>
          : <button className="btn primary small" type="button" onClick={() => setStep(step + 1)}>İleri</button>}
      </div>
    </div>
  );
}
