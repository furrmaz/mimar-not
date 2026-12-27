import { useEffect, useRef, useState } from "react";
import {
  cachedMe, cancelCardSubscription, changePassword, checkoutStatus, cloudBase, fmtDate, fmtTry, getBilling, getPublicConfig, login, logout, refreshMe, register, remaining, signedIn,
  startCardCheckout, startPackagePurchase, updateCard, type BillingInfo, type Me, type Plan, type PublicConfig,
} from "../cloud";

/** Sitedeki "Ev sahipleri" bağlantısı (?hesap=ev) ile gelindi mi */
export const ownerLink = () => { try { return new URLSearchParams(location.search).get("hesap") === "ev"; } catch { return false; } };

const STATUS: Record<Me["status"], string> = { trial: "Deneme", active: "Abone", frozen: "Donduruldu", expired: "Süresi doldu", disabled: "Kapalı" };

/** Planhane hesabı: giriş / kayıt, abonelik durumu, kalan haklar, kartla (otomatik yenilenen) ya da havale/EFT ile abone olma. */
export function AccountDialog({ onClose, reason }: { onClose: () => void; reason?: string | null }) {
  const [me, setMe] = useState<Me | null>(signedIn() ? cachedMe() : null);
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [mode, setMode] = useState<"login" | "register">("register");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ email: "", password: "", name: "", office: "", phone: "", accept: false, kind: (ownerLink() ? "bireysel" : "mimar") as "mimar" | "bireysel" });
  const [showPlans, setShowPlans] = useState(false);
  const set = (k: keyof typeof f, v: string | boolean) => setF({ ...f, [k]: v });
  const hasPackages = Boolean(cfg?.packages?.length);

  useEffect(() => {
    getPublicConfig().then(setCfg).catch(() => {});
    if (signedIn()) refreshMe().then(setMe).catch(() => {});
  }, []);
  useEffect(() => { if (me && (me.status !== "active" || reason)) setShowPlans(true); }, [me?.status]);

  const submit = async () => {
    setErr(null); setBusy(true);
    try {
      const m = mode === "login" ? await login(f.email, f.password) : await register({ email: f.email, password: f.password, name: f.name, office: f.kind === "bireysel" ? "" : f.office, phone: f.phone, acceptTerms: f.accept, kind: f.kind });
      setMe(m);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const base = cloudBase();
  const trial = cfg?.trial;

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal account-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="acc-title">
        <h2 id="acc-title">Planhane hesabı</h2>
        {reason && <div className="warn-box">{reason}</div>}
        {!me ? (
          <>
            <div className="seg">
              <button className={mode === "register" ? "active" : ""} onClick={() => setMode("register")}>Hesap aç{trial ? ` · ${trial.days} gün ücretsiz` : ""}</button>
              <button className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>Giriş yap</button>
            </div>
            {mode === "register" && hasPackages && (
              <div className="seg" style={{ marginTop: 8 }}>
                <button type="button" className={f.kind === "mimar" ? "active" : ""} onClick={() => set("kind", "mimar")}>Mimarım / ofisim var</button>
                <button type="button" className={f.kind === "bireysel" ? "active" : ""} onClick={() => set("kind", "bireysel")}>Evimi tasarlatmak istiyorum</button>
              </div>
            )}
            {mode === "register" && f.kind === "bireysel" && (
              <p className="muted small">Hayalinizdeki evi anlatın; Planhane planını, 3D modelini ve fotogerçekçi görsellerini hazırlasın. Önce ücretsiz deneyin, beğenirseniz tek seferlik paketle devam edin (abonelik yok).</p>
            )}
            {mode === "register" && trial && (
              <p className="muted small">Deneme: {trial.days} gün içinde {trial.generate} proje üretimi ve {trial.render} gerçekçi render. Kart bilgisi istemiyoruz; API anahtarı gerekmez.</p>
            )}
            <form className="grid-fields" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              {mode === "register" && (
                <>
                  <label className="field"><span>Ad Soyad</span><input value={f.name} onChange={(e) => set("name", e.target.value)} autoComplete="name" /></label>
                  {f.kind === "mimar" && <label className="field"><span>Ofis / firma</span><input value={f.office} onChange={(e) => set("office", e.target.value)} autoComplete="organization" /></label>}
                  <label className="field"><span>Telefon</span><input value={f.phone} onChange={(e) => set("phone", e.target.value)} autoComplete="tel" inputMode="tel" /></label>
                </>
              )}
              <label className="field"><span>E-posta</span><input type="email" required value={f.email} onChange={(e) => set("email", e.target.value)} autoComplete="email" /></label>
              <label className="field"><span>Parola{mode === "register" ? " (en az 8 karakter)" : ""}</span><input type="password" required minLength={mode === "register" ? 8 : 1} value={f.password} onChange={(e) => set("password", e.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} /></label>
              {mode === "register" && (
                <label className="check full">
                  <input type="checkbox" checked={f.accept} onChange={(e) => set("accept", e.target.checked)} />
                  <span><a href={`${base}/kosullar`} target="_blank" rel="noreferrer">Kullanım koşullarını</a> ve <a href={`${base}/kvkk`} target="_blank" rel="noreferrer">KVKK aydınlatma metnini</a> okudum, kabul ediyorum.</span>
                </label>
              )}
              {err && <div className="error full">{err}</div>}
              <div className="row end full">
                <button className="btn ghost" type="button" onClick={onClose}>Kapat</button>
                <button className="btn primary" type="submit" disabled={busy || (mode === "register" && !f.accept)}>{busy ? "Bekleyin…" : mode === "login" ? "Giriş yap" : "Hesabı aç ve denemeye başla"}</button>
              </div>
              {mode === "login" && <p className="muted small full">Parolanızı unuttuysanız {cfg?.payment.email ? <a href={`mailto:${cfg.payment.email}`}>{cfg.payment.email}</a> : "destek hattına"} yazın; parolanızı sıfırlayalım.</p>}
            </form>
          </>
        ) : (
          <>
            <div className="acc-head">
              <div>
                <b>{me.name || me.email}</b>
                <div className="muted small">{me.email}{me.office ? ` · ${me.office}` : ""} · Müşteri no: <b>{me.ref}</b></div>
              </div>
              <span className={`badge ${me.status === "active" ? "ok" : "warn"}`}>{STATUS[me.status]}{me.plan ? ` · ${me.plan.label}` : ""}</span>
            </div>
            {me.status === "active" || me.status === "trial" ? (
              <>
                <Usage label={me.plan?.oneTime ? "Tasarım + revize hakkı" : "Proje üretimi / düzeltme"} used={me.used.generate} limit={me.limits.generate} />
                <Usage label="Gerçekçi render" used={me.used.render} limit={me.limits.render} />
                <p className="muted small">
                  {me.plan?.oneTime ? `${me.plan.label} ${fmtDate(me.until)} tarihine kadar geçerli. Haklar tek seferliktir, aylık yenilenmez.` : me.status === "trial" ? `Deneme ${fmtDate(me.until)} tarihinde bitiyor.` : liveCard(me) ? `Haklar ${fmtDate(me.periodEnd)} tarihinde yenilenir.` : `Abonelik ${fmtDate(me.until)} tarihine kadar geçerli. Haklar ${fmtDate(me.periodEnd)} tarihinde yenilenir.`}
                  {" "}Hata veren ya da durdurulan üretimler haktan düşmez.
                </p>
              </>
            ) : (
              <p>{me.status === "frozen"
                ? `Üyeliğiniz ${me.frozenAt ? fmtDate(me.frozenAt) + " tarihinde " : ""}donduruldu. Kalan ${Math.ceil((me.frozenLeft ?? 0) / 86_400_000)} gününüz korunuyor; üyelik yeniden açıldığında kaldığı yerden devam eder. Bu sürede projelerinizi açıp dışa aktarabilirsiniz, yeni üretim ve render yapılamaz. Açtırmak için bizimle iletişime geçin.`
                : me.status === "expired" ? "Aboneliğiniz ya da deneme süreniz bitti. Projeleriniz bu cihazda duruyor; çizimleri açıp dışa aktarabilirsiniz. Yeni üretim için abone olun." : "Hesabınız kapalı. Bizimle iletişime geçin."}</p>
            )}
            {!showPlans && <button className="link" onClick={() => setShowPlans(true)}>{liveCard(me) ? "Kartlı abonelik ve ödeme →" : me.kind === "bireysel" || me.plan?.oneTime ? "Paketler ve ödeme →" : "Planlar ve aboneliği uzatma →"}</button>}
            {showPlans && cfg && <Subscribe cfg={cfg} me={me} onMe={setMe} />}
            <details className="small" style={{ marginTop: 10 }}>
              <summary>Parola değiştir</summary>
              <PasswordForm />
            </details>
            <div className="row end">
              <button className="btn ghost" onClick={async () => { await logout(); setMe(null); }}>Çıkış yap</button>
              <button className="btn primary" onClick={onClose}>Tamam</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Usage({ label, used, limit }: { label: string; used: number; limit: number }) {
  // kalan hak oranı: dolu çubuk = çok hak var
  const pct = limit ? Math.max(0, Math.min(100, ((limit - used) / limit) * 100)) : 0;
  return (
    <div className="usage">
      <div className="row" style={{ justifyContent: "space-between" }}><span className="small">{label}</span><span className="small"><b>{Math.max(0, limit - used)}</b> / {limit} kaldı</span></div>
      <div className={`bar ${pct <= 15 ? "low" : ""}`}><div style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

const liveCard = (me: Me) => {
  const s = me.billing?.sub;
  return s && (s.status === "active" || s.status === "unpaid" || s.status === "pending") ? s : null;
};
const DAY = 86_400_000;

function Subscribe({ cfg, me, onMe }: { cfg: PublicConfig; me: Me; onMe: (m: Me) => void }) {
  const card = Boolean(me.billing?.card);
  const live = liveCard(me);
  const packages = cfg.packages ?? [];
  // Bireysel hesap önce tek seferlik paketleri, mimar önce aylık planları görür
  const [tab, setTab] = useState<"plans" | "packages">(packages.length && (me.kind === "bireysel" || me.plan?.oneTime) ? "packages" : "plans");
  const list: Plan[] = tab === "packages" ? packages : cfg.plans;
  const [pick, setPick] = useState<string | undefined>(undefined);
  const plan = list.find((p) => p.id === pick) ?? list.find((p) => p.highlight) ?? list[0];
  const [method, setMethod] = useState<"card" | "havale">(card ? "card" : "havale");
  if (live) return <CardSubscription cfg={cfg} me={me} onMe={onMe} />;
  const canceled = me.billing?.sub?.status === "canceled" && me.status === "active";
  const oneTime = tab === "packages";
  return (
    <div className="subscribe">
      <h3 className="settings-sub">{oneTime ? "Tek seferlik paket" : me.status === "active" && !me.plan?.oneTime ? "Aboneliği uzat / plan değiştir" : "Abone ol"}</h3>
      {packages.length > 0 && (
        <div className="seg" style={{ marginBottom: 10 }}>
          <button className={tab === "packages" ? "active" : ""} onClick={() => { setTab("packages"); setPick(undefined); }}>Ev sahipleri · tek ödeme</button>
          <button className={tab === "plans" ? "active" : ""} onClick={() => { setTab("plans"); setPick(undefined); }}>Mimarlar · aylık abonelik</button>
        </div>
      )}
      {oneTime && <p className="muted small">Tek bir ev için: ilk tasarım, revizeler, render ve tanıtım videosu dahil. Abonelik değildir, kartınızdan bir kez çekilir. Planhane bir ön tasarım (konsept) hazırlar; ruhsat projesi için yetkili bir mimar gerekir, çizimleri ona PDF ve DXF olarak verebilirsiniz.</p>}
      {canceled && !oneTime && <p className="muted small">Kartla otomatik yenileme kapalı. Aboneliğiniz {fmtDate(me.until)} tarihine kadar geçerli.</p>}
      {oneTime && me.status === "active" && !me.plan?.oneTime && <div className="warn-box">Aylık aboneliğiniz açık. Paket alırsanız aboneliğinizin yerine geçer.</div>}
      <div className="plans">
        {list.map((p) => (
          <label key={p.id} className={`plan ${plan?.id === p.id ? "on" : ""} ${p.highlight ? "hl" : ""}`}>
            <input type="radio" name="plan" checked={plan?.id === p.id} onChange={() => setPick(p.id)} />
            <b>{p.label}</b>
            <span className="price">{fmtTry(p.priceTry)}<span className="muted small">{oneTime ? " · tek ödeme" : " / ay"}</span></span>
            <ul className="small">{p.features.map((x) => <li key={x}>{x}</li>)}</ul>
          </label>
        ))}
      </div>
      {card && (
        <div className="seg" style={{ margin: "10px 0" }}>
          <button className={method === "card" ? "active" : ""} onClick={() => setMethod("card")}>{oneTime ? "Kartla öde" : "Kartla · her ay otomatik"}</button>
          <button className={method === "havale" ? "active" : ""} onClick={() => setMethod("havale")}>Havale / EFT</button>
        </div>
      )}
      {plan && (method === "card" && card ? <CardCheckout key={plan.id} plan={plan} onMe={onMe} /> : <Havale cfg={cfg} me={me} planLabel={plan.label} price={plan.priceTry} oneTime={oneTime} />)}
    </div>
  );
}


/** Ödeme sayfasını açtıktan sonra sonucu bekler */
function useCheckoutWatch(onDone: (ok: boolean, message: string) => void) {
  const [id, setId] = useState<string | null>(null);
  const cb = useRef(onDone); cb.current = onDone;
  useEffect(() => {
    if (!id) return;
    const started = Date.now();
    const t = setInterval(async () => {
      if (Date.now() - started > 35 * 60_000) { clearInterval(t); setId(null); return; }
      try {
        const r = await checkoutStatus(id);
        if (r.status !== "open") { clearInterval(t); setId(null); cb.current(r.status === "done", r.message); }
      } catch { /* bağlantı kesintisi: sonraki denemede */ }
    }, 4000);
    return () => clearInterval(t);
  }, [id]);
  return { watching: Boolean(id), watch: setId };
}

const EMPTY: BillingInfo = { type: "bireysel", name: "", tckn: "", company: "", vkn: "", taxOffice: "", address: "", city: "", phone: "" };

function CardCheckout({ plan, onMe }: { plan: Plan; onMe: (m: Me) => void }) {
  const oneTime = Boolean(plan.oneTime);
  const [b, setB] = useState<BillingInfo>(EMPTY);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const base = cloudBase();
  const { watching, watch } = useCheckoutWatch(async (ok, message) => {
    setResult({ ok, message }); setUrl(null);
    if (ok) { const m = await refreshMe().catch(() => null); if (m) onMe(m); }
  });
  useEffect(() => { getBilling().then((r) => setB({ ...EMPTY, ...r.billing } as BillingInfo)).catch(() => {}); }, []);
  const set = (k: keyof BillingInfo, v: string) => setB({ ...b, [k]: v });
  const go = async () => {
    setErr(null); setResult(null); setBusy(true);
    try { const r = await (oneTime ? startPackagePurchase : startCardCheckout)(plan.id, b, accept); setUrl(r.url); watch(r.id); window.open(r.url, "_blank", "noopener"); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (result?.ok) return <div className="pay-box"><b>✓ {result.message}</b></div>;
  return (
    <div className="pay-box">
      <b>{oneTime ? `Kartla tek ödeme · ${plan.label} · ${fmtTry(plan.priceTry)}` : `Kartla abonelik · ${plan.label} · ${fmtTry(plan.priceTry)} / ay`}</b>
      {oneTime ? (
        <p className="muted small">Kartınızdan bir kez {fmtTry(plan.priceTry)} çekilir, otomatik yenileme yoktur. Paketiniz ödeme anından itibaren {plan.days ?? 90} gün geçerlidir. Kart bilgileriniz Planhane'ye gelmez, iyzico güvenli ödeme sayfasında 3D Secure ile girilir.</p>
      ) : <p className="muted small">İlk ödeme bugün alınır, sonra her ay aynı gün kartınızdan otomatik çekilir. Dilediğiniz zaman bu ekrandan iptal edebilirsiniz; ödediğiniz dönem sonuna kadar kullanmaya devam edersiniz. Kart bilgileriniz Planhane'ye gelmez, iyzico güvenli ödeme sayfasında 3D Secure ile girilir.</p>}
      {result && !result.ok && <div className="error">{result.message || "Ödeme tamamlanmadı."} Yeniden deneyebilirsiniz.</div>}
      {url ? (
        <div>
          <p className="small">Ödeme sayfası yeni pencerede açıldı. Açılmadıysa:</p>
          <a className="btn primary" href={url} target="_blank" rel="noreferrer">Güvenli ödeme sayfasını aç</a>
          <p className="muted small">{watching ? "Ödemeyi tamamladığınızda bu ekran kendiliğinden güncellenir…" : ""} <button className="link" onClick={() => { setUrl(null); watch(null); }}>Vazgeç</button></p>
        </div>
      ) : (
        <form className="grid-fields" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <div className="seg full">
            <button type="button" className={b.type === "bireysel" ? "active" : ""} onClick={() => set("type", "bireysel")}>Bireysel fatura</button>
            <button type="button" className={b.type === "kurumsal" ? "active" : ""} onClick={() => set("type", "kurumsal")}>Kurumsal fatura</button>
          </div>
          <label className="field"><span>Ad Soyad</span><input required value={b.name} onChange={(e) => set("name", e.target.value)} autoComplete="name" /></label>
          <label className="field"><span>Cep telefonu</span><input required value={b.phone} onChange={(e) => set("phone", e.target.value)} autoComplete="tel" inputMode="tel" placeholder="05xx xxx xx xx" /></label>
          {b.type === "kurumsal" ? (
            <>
              <label className="field full"><span>Firma unvanı</span><input required value={b.company} onChange={(e) => set("company", e.target.value)} autoComplete="organization" /></label>
              <label className="field"><span>Vergi no</span><input required value={b.vkn} onChange={(e) => set("vkn", e.target.value)} inputMode="numeric" maxLength={10} /></label>
              <label className="field"><span>Vergi dairesi</span><input required value={b.taxOffice} onChange={(e) => set("taxOffice", e.target.value)} /></label>
            </>
          ) : (
            <label className="field"><span>TC kimlik no (isteğe bağlı)</span><input value={b.tckn} onChange={(e) => set("tckn", e.target.value)} inputMode="numeric" maxLength={11} /></label>
          )}
          <label className="field"><span>İl</span><input required value={b.city} onChange={(e) => set("city", e.target.value)} autoComplete="address-level1" /></label>
          <label className="field full"><span>Fatura adresi</span><input required value={b.address} onChange={(e) => set("address", e.target.value)} autoComplete="street-address" /></label>
          <label className="check full">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span><a href={`${base}/on-bilgilendirme`} target="_blank" rel="noreferrer">Ön bilgilendirme formunu</a> ve <a href={`${base}/mesafeli-satis`} target="_blank" rel="noreferrer">mesafeli satış sözleşmesini</a> okudum, {oneTime ? "tek seferlik ödemeyi" : "aylık otomatik ödemeyi"} onaylıyorum.</span>
          </label>
          {err && <div className="error full">{err}</div>}
          <div className="row end full">
            <button className="btn primary" type="submit" disabled={busy || !accept}>{busy ? "Hazırlanıyor…" : "Kartla öde"}</button>
          </div>
        </form>
      )}
    </div>
  );
}

function CardSubscription({ cfg, me, onMe }: { cfg: PublicConfig; me: Me; onMe: (m: Me) => void }) {
  const s = liveCard(me)!;
  const plan = cfg.plans.find((p) => p.id === s.plan);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const { watching, watch } = useCheckoutWatch(async (ok, message) => {
    setUrl(null); setMsg(ok ? message : message || "Kart güncellenemedi.");
    const m = await refreshMe().catch(() => null); if (m) onMe(m);
  });
  // Sonraki çekim: son ödenen dönemin sonu (bitişten 3 günlük ek süre çıkarılır)
  const next = me.until - 3 * DAY;
  const card = async () => {
    setBusy(true); setMsg(null);
    try { const r = await updateCard(); setUrl(r.url); watch(r.id); window.open(r.url, "_blank", "noopener"); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  const cancel = async () => {
    if (!confirm(`Otomatik yenileme kapatılsın mı? Aboneliğiniz ${fmtDate(me.until)} tarihine kadar açık kalır, sonra kartınızdan çekim yapılmaz.`)) return;
    setBusy(true); setMsg(null);
    try { await cancelCardSubscription(); const m = await refreshMe().catch(() => null); if (m) onMe(m); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="subscribe">
      <h3 className="settings-sub">Kartla abonelik</h3>
      <div className="pay-box">
        <b>{plan?.label ?? s.plan}{plan ? ` · ${fmtTry(plan.priceTry)} / ay` : ""}</b>
        {s.status === "unpaid" ? (
          <div className="warn-box" style={{ marginTop: 8 }}>Son aylık ödeme kartınızdan alınamadı. Aboneliğiniz {fmtDate(me.until)} tarihine kadar açık; bu sürede kartınızı güncellerseniz kesinti olmaz.</div>
        ) : s.status === "pending" ? (
          <p className="small">Ödemeniz işleniyor. Birkaç dakika içinde burada görünür.</p>
        ) : (
          <p className="small">Her ay otomatik yenilenir. Sonraki ödeme: <b>{fmtDate(next)}</b>. Abone olduğunuz tarih: {fmtDate(s.since)}.</p>
        )}
        {url && <p className="small"><a className="btn small primary" href={url} target="_blank" rel="noreferrer">Kart sayfasını aç</a> {watching && <span className="muted">İşlem bitince bu ekran güncellenir…</span>}</p>}
        <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
          <button className={`btn small ${s.status === "unpaid" ? "primary" : ""}`} disabled={busy} onClick={card}>Kartı değiştir</button>
          <button className="btn small ghost" disabled={busy} onClick={cancel}>Otomatik yenilemeyi iptal et</button>
        </div>
        {msg && <p className="small">{msg}</p>}
        <p className="muted small">Plan değiştirmek için önce otomatik yenilemeyi iptal edin; mevcut dönem bitince ya da hemen yeni planla abone olabilirsiniz. Faturanız ödeme sonrası e-postanıza gönderilir.</p>
      </div>
    </div>
  );
}

function Havale({ cfg, me, planLabel, price, oneTime }: { cfg: PublicConfig; me: Me; planLabel: string; price: number; oneTime?: boolean }) {
  const [m, setMonths] = useState(1);
  const months = oneTime ? 1 : m;
  const [copied, setCopied] = useState(false);
  const pay = cfg.payment;
  const total = price * months;
  const msg = oneTime
    ? `Merhaba, Planhane ${planLabel} için ${fmtTry(total)} ödeme yaptım. Müşteri no: ${me.ref}, e-posta: ${me.email}`
    : `Merhaba, Planhane ${planLabel} planı için ${months} aylık ${fmtTry(total)} ödeme yaptım. Müşteri no: ${me.ref}, e-posta: ${me.email}`;
  const copy = async (t: string) => { try { await navigator.clipboard.writeText(t); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* yoksay */ } };
  return (
    <>
      <div className="row" style={{ gap: 10, flexWrap: "wrap", margin: "8px 0" }}>
        {!oneTime && (
          <label className="small">Süre{" "}
            <select value={months} onChange={(e) => setMonths(Number(e.target.value))}>
              {[1, 3, 6, 12].map((x) => <option key={x} value={x}>{x} ay</option>)}
            </select>
          </label>
        )}
        <span>Toplam: <b>{fmtTry(total)}</b> <span className="muted small">(KDV dahil)</span></span>
      </div>
      <div className="pay-box">
        <b>Havale / EFT ile ödeme</b>
        {pay.iban ? (
          <ol className="small">
            <li>Aşağıdaki hesaba <b>{fmtTry(total)}</b> gönderin. Açıklamaya mutlaka <b>{me.ref}</b> yazın.</li>
            <li>
              <div className="iban">
                <span>{pay.bank}{pay.holder ? ` · ${pay.holder}` : ""}</span>
                <code>{pay.iban}</code>
                <button className="btn small" onClick={() => copy(pay.iban.replace(/\s/g, ""))}>{copied ? "Kopyalandı" : "IBAN'ı kopyala"}</button>
              </div>
            </li>
            <li>Dekontu gönderin; {oneTime ? "paketiniz" : "aboneliğiniz"} aynı gün (genelde 1 saat içinde) açılır ve bu ekranda görünür.
              <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: "wrap" }}>
                {pay.whatsapp && <a className="btn small primary" href={`https://wa.me/${pay.whatsapp.replace(/\D/g, "")}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer">WhatsApp'tan dekont gönder</a>}
                {pay.email && <a className="btn small" href={`mailto:${pay.email}?subject=${encodeURIComponent(`Planhane ödeme ${me.ref}`)}&body=${encodeURIComponent(msg)}`}>E-postayla gönder</a>}
              </div>
            </li>
          </ol>
        ) : (
          <p className="small">Ödeme bilgileri için {pay.email ? <a href={`mailto:${pay.email}`}>{pay.email}</a> : "bizimle"} iletişime geçin. Müşteri numaranız: <b>{me.ref}</b></p>
        )}
        <p className="muted small">{me.kind === "bireysel" ? "Fatura için dekontla birlikte adınızı soyadınızı ve adresinizi iletin." : "Fatura bilgileriniz için dekontla birlikte firma unvanı ve vergi numaranızı iletin."}</p>
      </div>
    </>
  );
}

function PasswordForm() {
  const [a, setA] = useState(""), [b, setB] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <form className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 6 }} onSubmit={async (e) => {
      e.preventDefault();
      try { await changePassword(a, b); setMsg("Parola değişti."); setA(""); setB(""); } catch (er) { setMsg((er as Error).message); }
    }}>
      <input type="password" placeholder="Mevcut parola" value={a} onChange={(e) => setA(e.target.value)} autoComplete="current-password" />
      <input type="password" placeholder="Yeni parola" value={b} onChange={(e) => setB(e.target.value)} minLength={8} autoComplete="new-password" />
      <button className="btn small" disabled={!a || b.length < 8}>Değiştir</button>
      {msg && <span className="small">{msg}</span>}
    </form>
  );
}

/** Üst çubuktaki hesap düğmesi: durum ve kalan üretim hakkı */
export function AccountChip({ me, onClick }: { me: Me | null; onClick: () => void }) {
  if (!me) return <button className="btn small primary" onClick={onClick}>Giriş yap / Ücretsiz dene</button>;
  const left = remaining(me, "generate");
  const warn = me.status === "expired" || me.status === "disabled" || me.status === "frozen" || left === 0;
  return (
    <button className={`badge as-button ${warn ? "warn" : "ok"}`} onClick={onClick} title="Hesap ve abonelik">
      {me.status === "expired" ? "Abonelik bitti · Yenile" : me.status === "disabled" ? "Hesap kapalı" : me.status === "frozen" ? "Üyelik donduruldu" : me.plan?.oneTime ? `${me.plan.label} · ${left} tasarım/revize kaldı` : `${me.status === "trial" ? "Deneme" : me.plan?.label ?? "Abone"} · ${left} üretim kaldı`}
    </button>
  );
}
