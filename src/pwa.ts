// Ana ekran uygulaması (PWA): iPhone/iPad'de Safari → Paylaş → "Ana Ekrana Ekle",
// Android/masaüstü Chrome'da "Uygulamayı yükle". Yalnız tarayıcıdaki web panelinde çalışır;
// Electron masaüstü ve Android APK derlemelerinde hiçbir şey yapmaz.
import { desktop } from "./desktop";
import { isNative } from "./platform";

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const DISMISS = "planhane.installHint.dismissed";

export const isBrowserWeb = () =>
  !desktop && !isNative() && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1");

/** Ana ekrandan (tam ekran) açıldı mı */
export const isStandalone = () =>
  matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

/** iPhone, iPad (iPadOS kendini Mac gibi tanıtır) */
export const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/** iOS'ta "Ana Ekrana Ekle" yalnız Safari'de (iOS 16.4+ diğer tarayıcılarda da paylaş menüsünde) */
export const isIOSSafari = () => isIOS() && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(navigator.userAgent);

let deferred: BIPEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((f) => f());

export function onInstallChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
export const canPromptInstall = () => deferred !== null;

export async function promptInstall(): Promise<boolean> {
  const e = deferred;
  if (!e) return false;
  deferred = null;
  notify();
  await e.prompt();
  return (await e.userChoice).outcome === "accepted";
}

export function hintDismissed(): boolean {
  try {
    const t = Number(localStorage.getItem(DISMISS) || 0);
    return Date.now() - t < 30 * 864e5; // 30 gün sonra bir kez daha hatırlat
  } catch { return false; }
}
export function dismissHint() { try { localStorage.setItem(DISMISS, String(Date.now())); } catch { /* depolama kapalı */ } notify(); }

export function initPWA() {
  if (!isBrowserWeb()) return;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as BIPEvent; notify(); });
  window.addEventListener("appinstalled", () => { deferred = null; dismissHint(); });
  // Geliştirme sunucusunda (vite dev) sw.js yok; yalnız derlenmiş panelde kaydedilir
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => { /* desteklenmiyor / özel mod */ });
    });
  }
}
