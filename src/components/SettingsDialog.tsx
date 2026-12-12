import { loadLessons, saveLessons, type Lessons } from "../lessons";
import { useEffect, useState } from "react";
import { desktop } from "../desktop";
import { loadOffice, saveOffice, type OfficeInfo } from "../office";
import { STANDALONE, loadKeys, saveKeys, platformName, APP_VERSION } from "../platform";
import { UpdateSettings } from "./UpdateButton";
import { THEMES, loadTheme, saveTheme, type ThemeChoice } from "../theme";
import { cloudBase, cloudBaseOverride, cloudConfigured, setCloudBase } from "../cloud";

/** Bulut sürümünde anahtar ayarları "Gelişmiş" altına katlanır */
function Advanced({ on, children }: { on: boolean; children: React.ReactNode }) {
  const [url, setUrl] = useState(cloudBaseOverride());
  if (!on) return <>{children}</>;
  return (
    <details className="advanced">
      <summary>Gelişmiş (geliştirici ayarları)</summary>
      <p className="muted small">Planhane hesabıyla giriş yaptığınızda bu ayarlara gerek yoktur. Kendi Claude ya da Higgsfield anahtarınızı kullanmak isterseniz hesaptan çıkış yapıp aşağıya girin.</p>
      <label className="field"><span>Sunucu adresi</span>
        <input value={url} placeholder={cloudBase()} onChange={(e) => setUrl(e.target.value)} onBlur={() => setCloudBase(url)} />
      </label>
      {children}
    </details>
  );
}

/** Ayarlar: antet (ofis) bilgileri; masaüstünde ayrıca Claude API anahtarı (Windows'ta şifreli saklanır). */
export function SettingsDialog({ onClose, onOffice }: { onClose: () => void; onOffice?: (o: OfficeInfo) => void }) {
  const [office, setOffice] = useState<OfficeInfo>(loadOffice);
  const setO = (k: keyof OfficeInfo, v: string) => {
    const o = { ...office, [k]: v };
    setOffice(o);
    saveOffice(o);
    onOffice?.(o);
  };
  const [info, setInfo] = useState<{ hasKey: boolean; keyHint: string; hasHiggsfield?: boolean; hfHint?: string; hasGroq?: boolean; outputRoot: string } | null>(null);
  const [groq, setGroq] = useState("");
  const [groqMsg, setGroqMsg] = useState<string | null>(null);
  const [hfId, setHfId] = useState("");
  const [hfSecret, setHfSecret] = useState("");
  const [hfMsg, setHfMsg] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const refresh = async () => {
    if (desktop) setInfo(await desktop.getSettings());
    else if (STANDALONE) {
      const k = loadKeys();
      setInfo({ hasKey: Boolean(k.claude), keyHint: (k.claude ?? "").slice(-4), hasHiggsfield: Boolean(k.hfId && k.hfSecret), hfHint: (k.hfId ?? "").slice(0, 6), hasGroq: Boolean(k.groq), outputRoot: "" });
    }
  };
  useEffect(() => { refresh(); }, []);
  const save = async () => {
    const k = key.trim();
    if (k && !k.startsWith("sk-ant-")) { setMsg("Anahtar 'sk-ant-' ile başlamalı. Konsoldan kopyaladığınız anahtarı yapıştırın."); return; }
    if (desktop) await desktop.setApiKey(k);
    else saveKeys({ ...loadKeys(), claude: k || undefined });
    setMsg(k ? "Anahtar kaydedildi." : "Anahtar silindi.");
    setKey("");
    await refresh();
  };
  const saveHf = async () => {
    const id = hfId.trim(), sec = hfSecret.trim();
    if ((id && !sec) || (!id && sec)) { setHfMsg("Key ID ve Secret ikisi birlikte girilmeli."); return; }
    if (desktop?.setHiggsfield) await desktop.setHiggsfield(id, sec);
    else saveKeys({ ...loadKeys(), hfId: id || undefined, hfSecret: sec || undefined });
    setHfMsg(id ? "Higgsfield anahtarı kaydedildi." : "Higgsfield anahtarı silindi.");
    setHfId(""); setHfSecret("");
    await refresh();
  };
  const saveGroq = async () => {
    const g = groq.trim();
    if (desktop?.setGroq) await desktop.setGroq(g);
    else saveKeys({ ...loadKeys(), groq: g || undefined });
    setGroqMsg(g ? "Ses anahtarı kaydedildi." : "Ses anahtarı silindi.");
    setGroq("");
    await refresh();
  };
  const canKeys = Boolean(desktop || STANDALONE);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="settings-title">
        <h2 id="settings-title">Ayarlar</h2>
        <ThemePicker />
        <h3 className="settings-sub">Pafta anteti</h3>
        <div className="grid-fields">
          <label className="field"><span>Ofis adı</span><input value={office.office} onChange={(e) => setO("office", e.target.value)} placeholder="ör. Atölye Mimarlık" /></label>
          <label className="field"><span>Mimar</span><input value={office.architect} onChange={(e) => setO("architect", e.target.value)} placeholder="Ad Soyad" /></label>
          <label className="field"><span>Oda sicil no</span><input value={office.regNo} onChange={(e) => setO("regNo", e.target.value)} /></label>
          <label className="field"><span>İletişim</span><input value={office.contact} onChange={(e) => setO("contact", e.target.value)} placeholder="telefon / e-posta" /></label>
        </div>
        <p className="muted small">Bu bilgiler tüm paftaların (SVG, PNG, PDF, DXF) antet kutusuna yazılır; değişiklik hemen kaydedilir.</p>
        <LessonsCard />
        <Advanced on={cloudConfigured()}>
        {canKeys && (
          <>
            <h3 className="settings-sub">Claude bağlantısı</h3>
            <label className="field">
              <span>Claude API anahtarı</span>
              <input id="api-key" type="password" autoFocus={Boolean(info && !info.hasKey && !cloudConfigured())} value={key} placeholder={info?.hasKey ? `Kayıtlı (…${info.keyHint}). Değiştirmek için yenisini yapıştırın` : "sk-ant-…"} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
            </label>
            <p className="muted small">
              Anahtarı <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noreferrer">platform.claude.com</a> adresinden alabilirsiniz. {desktop ? "Anahtar yalnızca bu bilgisayarda, Windows kullanıcı hesabınıza bağlı olarak şifreli saklanır ve sadece Claude API'ye gönderilir." : "Anahtar yalnızca bu cihazda (uygulama/tarayıcı deposunda) saklanır ve doğrudan Claude API'ye gönderilir; başka bir sunucuya gitmez. Ortak kullanılan bir bilgisayarda işiniz bitince silin."}
            </p>
            {info?.outputRoot && <p className="muted small">Çıktılar şuraya kaydedilir: {info.outputRoot}</p>}
            {msg && <div className="note-ok">{msg}</div>}
            <div className="row end"><button className="btn primary small" onClick={save} disabled={!key.trim() && !info?.hasKey}>{key.trim() ? "Claude anahtarını kaydet" : "Claude anahtarını sil"}</button></div>
          </>
        )}
        <h3 className="settings-sub">Higgsfield (gerçekçi render)</h3>
        {canKeys ? (
            <>
              <div className="grid-fields">
                <label className="field"><span>Key ID</span><input value={hfId} onChange={(e) => setHfId(e.target.value)} placeholder={info?.hasHiggsfield ? `Kayıtlı (${info.hfHint}…)` : "Key ID"} /></label>
                <label className="field"><span>Secret</span><input type="password" value={hfSecret} onChange={(e) => setHfSecret(e.target.value)} placeholder={info?.hasHiggsfield ? "Kayıtlı" : "Secret"} /></label>
              </div>
              <p className="muted small">3D görünümdeki "Gerçekçi render" için. Anahtarı <a href="https://cloud.higgsfield.ai" target="_blank" rel="noreferrer">Higgsfield</a> hesabınızda API Keys bölümünden oluşturun; render ücreti Higgsfield bakiyenizden düşer.</p>
              {hfMsg && <div className="note-ok">{hfMsg}</div>}
              <div className="row end"><button className="btn primary small" onClick={saveHf} disabled={!hfId.trim() && !hfSecret.trim() && !info?.hasHiggsfield}>{hfId.trim() || hfSecret.trim() ? "Higgsfield anahtarını kaydet" : "Higgsfield anahtarını sil"}</button></div>
            </>
        ) : (
            <p className="muted small">Sunucu sürümünde .env dosyasına HF_API_KEY_ID ve HF_API_KEY_SECRET yazın.</p>
        )}
        {canKeys && (
          <>
            <h3 className="settings-sub">Görüşme kaydı → metin (Groq)</h3>
            <label className="field"><span>Groq API anahtarı</span><input type="password" value={groq} onChange={(e) => setGroq(e.target.value)} placeholder={info?.hasGroq ? "Kayıtlı" : "gsk_…"} /></label>
            <p className="muted small">Kendi anahtarınızla "Görüşmeyi kaydet" için. <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer">console.groq.com</a> → API Keys; ücret saatte ≈ 0,04 $.</p>
            {groqMsg && <div className="note-ok">{groqMsg}</div>}
            <div className="row end"><button className="btn primary small" onClick={saveGroq} disabled={!groq.trim() && !info?.hasGroq}>{groq.trim() ? "Ses anahtarını kaydet" : "Ses anahtarını sil"}</button></div>
          </>
        )}
        </Advanced>
        <UpdateSettings />
        {(desktop || STANDALONE) && <p className="muted small">Sürüm {APP_VERSION || "?"} · {platformName()}</p>}
        <div className="row end">
          <button className="btn ghost" onClick={onClose}>Kapat</button>
        </div>
      </div>
    </div>
  );
}

/** Görünüm: arayüz teması (yalnız bu cihazda saklanır). */
function ThemePicker() {
  const [cur, setCur] = useState<ThemeChoice>(loadTheme);
  const pick = (c: ThemeChoice) => { setCur(c); saveTheme(c); };
  return (
    <>
      <h3 className="settings-sub">Görünüm</h3>
      <div className="theme-list" role="radiogroup" aria-label="Tema">
        {THEMES.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={cur === t.id} className={"theme-opt" + (cur === t.id ? " on" : "")} onClick={() => pick(t.id)}>
            <span className="theme-sw">{t.colors.map((c) => <i key={c} style={{ background: c }} />)}</span>
            <b>{t.name}</b>
            <span className="muted small">{t.note}</span>
          </button>
        ))}
        <button type="button" role="radio" aria-checked={cur === "sistem"} className={"theme-opt" + (cur === "sistem" ? " on" : "")} onClick={() => pick("sistem")}>
          <span className="theme-sw"><i style={{ background: "#f5f4f1" }} /><i style={{ background: "#b5532e" }} /><i style={{ background: "#1d1f22" }} /><i style={{ background: "#e3a04b" }} /></span>
          <b>Sistemle aynı</b>
          <span className="muted small">Açıkta Terrakota, koyuda Gece</span>
        </button>
      </div>
      <p className="muted small">Tema yalnız bu cihazda saklanır. Paftalar, PDF ve DXF çıktıları her zaman standart renklerde kalır.</p>
    </>
  );
}

/** Ofis tercihleri ve düzeltmelerden öğrenme. */
function LessonsCard() {
  const [l, setL] = useState<Lessons>(loadLessons);
  const set = (next: Lessons) => { setL(next); saveLessons(next); };
  return (
    <>
      <h3 className="settings-sub">Ofis tercihleri</h3>
      <label className="field"><span>Planhane her yeni projede dikkate alır</span>
        <textarea rows={3} value={l.prefs} maxLength={2000} onChange={(e) => set({ ...l, prefs: e.target.value })} placeholder={"Ör: ebeveyn banyosu en az 6 m² olsun, mutfak her zaman bahçe tarafında, koridor yerine hol tercih ederiz, modern projede düz çatı."} />
      </label>
      <label className="check"><input type="checkbox" checked={l.enabled} onChange={(e) => set({ ...l, enabled: e.target.checked })} /> Yazdığım düzeltmelerden öğren (sonraki projelerde tercih olarak kullanılır)</label>
      {l.items.length > 0 && (
        <details>
          <summary className="small">Öğrenilen düzeltmeler ({l.items.length})</summary>
          <ul className="lessons">
            {l.items.slice().reverse().map((i) => (
              <li key={i.at + i.text}><span>{i.text}</span><button className="link" title="Bu düzeltmeyi unut" onClick={() => set({ ...l, items: l.items.filter((q) => q !== i) })}>Sil</button></li>
            ))}
          </ul>
          <button className="link" onClick={() => set({ ...l, items: [] })}>Tümünü sil</button>
        </details>
      )}
      <p className="muted small">Tercihler ve düzeltmeler yalnız bu cihazda saklanır; proje üretirken notlarla birlikte yapay zekâya gönderilir. Müşterinin isteği her zaman önce gelir.</p>
    </>
  );
}
