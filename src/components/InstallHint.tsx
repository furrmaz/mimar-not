import { useEffect, useState } from "react";
import { canPromptInstall, dismissHint, hintDismissed, isBrowserWeb, isIOSSafari, isIOS, isStandalone, onInstallChange, promptInstall } from "../pwa";

/** Paylaş simgesi (iOS Safari'deki kare + yukarı ok) */
const ShareIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: "-3px" }}>
    <path d="M12 3v12M7 8l5-5 5 5" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
  </svg>
);

/**
 * Tarayıcıdaki web panelinde, uygulamayı ana ekrana eklemeyi öneren alt bant.
 * iPhone/iPad: adım adım "Paylaş → Ana Ekrana Ekle" tarifi. Chrome/Edge: tek tıkla yükle.
 */
export function InstallHint() {
  const [, tick] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => onInstallChange(() => tick((n) => n + 1)), []);
  // Uygulama ilk açılışta hemen bant göstermesin; kullanıcı bir süre kullansın
  useEffect(() => { const t = setTimeout(() => setOpen(true), 20000); return () => clearTimeout(t); }, []);

  if (!open || !isBrowserWeb() || isStandalone() || hintDismissed()) return null;
  const ios = isIOS();
  if (!ios && !canPromptInstall()) return null;

  return (
    <div className="install-hint" role="dialog" aria-label="Planhane'yi ana ekrana ekle">
      <img src="./icons/apple-touch-icon.png" alt="" width={44} height={44} />
      <div className="install-text">
        <b>Planhane'yi ana ekrana ekleyin</b>
        {ios ? (
          isIOSSafari() ? (
            <span>Safari'nin <ShareIcon /> <b>Paylaş</b> düğmesine dokunun, ardından <b>“Ana Ekrana Ekle”</b>yi seçin. Uygulama gibi tam ekran açılır.</span>
          ) : (
            <span>Bu sayfayı <b>Safari</b>'de açın, <ShareIcon /> <b>Paylaş</b> → <b>“Ana Ekrana Ekle”</b>yi seçin.</span>
          )
        ) : (
          <span>Masaüstünüzde veya telefonunuzda ayrı bir uygulama gibi açılır, tek dokunuşla ulaşırsınız.</span>
        )}
        {ios && <span className="muted small">Ana ekrandan ilk açılışta hesabınıza bir kez giriş yapmanız gerekir.</span>}
      </div>
      <div className="install-actions">
        {!ios && <button className="btn primary small" onClick={() => void promptInstall()}>Yükle</button>}
        <button className="btn ghost small" onClick={dismissHint} aria-label="Kapat">{ios ? "Tamam" : "Şimdi değil"}</button>
      </div>
    </div>
  );
}
