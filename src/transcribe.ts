// Görüşme kaydını metne çevirme: istemci tarafı. Ses parçasını ortama göre gönderir
// (Planhane hesabı → bulut sunucusu; masaüstü → yerel sunucu; web paneli / Android kendi anahtarıyla → doğrudan Groq)
// ve büyük ses dosyalarını (telefon görüşme kaydı) 16 kHz tek kanallı WAV parçalarına böler.
import { cloudBase, cloudConfigured, requestAccountDialog, signedIn, token } from "./cloud";
import { STANDALONE, loadKeys } from "./platform";
import { STT_MAX_BYTES, transcribeAudio, SttError } from "./shared/stt";

export class TranscribeError extends Error {
  constructor(message: string, public status = 0) { super(message); }
}

const webFetch = (): typeof fetch => {
  const w = window as unknown as { CapacitorWebFetch?: typeof fetch };
  return (w.CapacitorWebFetch ?? window.fetch).bind(window);
};

/** Bu ortamda kayıt → metin kullanılabilir mi (false ise neden) */
export async function transcribeAvailable(): Promise<{ ok: boolean; reason?: string }> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined")
    return { ok: false, reason: "Bu cihaz ya da tarayıcı ses kaydını desteklemiyor." };
  if (signedIn()) return { ok: true };
  if (STANDALONE) {
    if (loadKeys().groq) return { ok: true };
    return cloudConfigured() ? { ok: false, reason: "Görüşmeyi kaydetmek için Planhane hesabınızla giriş yapın." } : { ok: false, reason: "Ses kaydını metne çevirmek için Ayarlar > Gelişmiş'ten Groq anahtarı girin." };
  }
  try {
    const r = await fetch("api/transcribe").then((x) => x.json());
    if (r.available) return { ok: true };
  } catch { /* sunucu yok */ }
  return cloudConfigured() ? { ok: false, reason: "Görüşmeyi kaydetmek için Planhane hesabınızla giriş yapın." } : { ok: false, reason: "Ses kaydını metne çevirmek için Ayarlar > Gelişmiş'ten Groq anahtarı girin." };
}

/** Bir ses parçasını Türkçe metne çevirir. seconds: parçanın süresi (kota için), prev: önceki metnin sonu. */
export async function transcribeChunk(audio: Blob, seconds: number, prev = "", signal?: AbortSignal): Promise<string> {
  const q = `?sec=${Math.max(1, Math.round(seconds))}&prev=${encodeURIComponent(prev.slice(-300))}`;
  const type = audio.type || "audio/webm";
  if (signedIn()) return post(cloudBase() + "/api/transcribe" + q, audio, type, { Authorization: `Bearer ${token()}` }, signal, true);
  if (STANDALONE) {
    const key = loadKeys().groq?.trim();
    if (!key) {
      if (cloudConfigured()) { requestAccountDialog(); throw new TranscribeError("Görüşmeyi kaydetmek için Planhane hesabınızla giriş yapın.", 401); }
      throw new TranscribeError("Ses kaydını metne çevirmek için Ayarlar > Gelişmiş'ten Groq anahtarı girin.", 401);
    }
    try {
      return (await transcribeAudio(audio, { groq: key }, { fetch: webFetch(), prev, seconds, signal })).text;
    } catch (e) {
      if (e instanceof SttError) throw new TranscribeError(e.account ? "Groq anahtarı geçersiz ya da bakiyesi yok (Ayarlar > Gelişmiş)." : e.message, e.status);
      if (e instanceof TypeError) throw new TranscribeError("Konuşma tanıma servisine ulaşılamadı. İnternet bağlantınızı kontrol edin.");
      throw e;
    }
  }
  return post("api/transcribe" + q, audio, type, {}, signal, false);
}

async function post(url: string, body: Blob, type: string, headers: Record<string, string>, signal: AbortSignal | undefined, cloud: boolean): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { method: "POST", headers: { "Content-Type": type, Accept: "application/json", ...headers }, body, signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new TranscribeError(cloud ? "Planhane sunucusuna ulaşılamadı. Kaydınız cihazda duruyor; bağlantı gelince yeniden deneyin." : "Sunucuya ulaşılamadı.");
  }
  const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string; code?: string };
  if (!res.ok) {
    if (cloud && res.status === 401) requestAccountDialog();
    throw new TranscribeError(data.error ?? `Sunucu hatası (${res.status})`, res.status);
  }
  return String(data.text ?? "");
}

/** Ses dosyasının süresi (sn); okunamazsa boyuttan tahmin (≈ 64 kbit/sn) */
export function audioDuration(file: Blob): Promise<number> {
  return new Promise((ok) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (v: number) => { URL.revokeObjectURL(url); ok(Number.isFinite(v) && v > 0 ? v : file.size / 8000); };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(a.duration);
    a.onerror = () => done(0);
    setTimeout(() => done(0), 8000);
    a.src = url;
  });
}

/** Mono Float32 örnekleri 16 bit PCM WAV'a çevirir */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([buf], { type: "audio/wav" });
}

/** Sessiz bir noktaya yakın kesim: hedef örneğin ±8 sn çevresinde en sessiz 0,25 sn'lik pencere */
export function quietCut(x: Float32Array, target: number, rate: number): number {
  const win = Math.round(rate * 0.25), span = rate * 8;
  let best = target, bestE = Infinity;
  for (let s = Math.max(win, target - span); s < Math.min(x.length - win, target + span); s += win >> 1) {
    let e = 0;
    for (let i = s; i < s + win; i += 8) e += x[i] * x[i];
    if (e < bestE) { bestE = e; best = s; }
  }
  return best;
}

const RATE = 16000;
const PART_SEC = 5 * 60;

/**
 * Bir ses dosyasını (telefon görüşme kaydı: m4a, mp3, wav, ogg, webm) metne çevirir.
 * Küçük ve kısa dosyalar olduğu gibi gönderilir; diğerleri 16 kHz mono WAV'a çevrilip ≈ 5 dk'lık parçalara bölünür.
 */
export async function transcribeFile(file: File, cb: { onPart: (text: string) => void; onProgress: (done: number, total: number) => void }, signal?: AbortSignal): Promise<number> {
  const dur = await audioDuration(file);
  if (file.size <= STT_MAX_BYTES && dur <= 12 * 60) {
    cb.onProgress(0, 1);
    cb.onPart(await transcribeChunk(file, dur, "", signal));
    cb.onProgress(1, 1);
    return dur;
  }
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx({ sampleRate: RATE });
  let buf: AudioBuffer;
  try {
    buf = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new TranscribeError("Ses dosyası okunamadı. MP3, M4A, WAV ya da OGG deneyin.");
  } finally {
    void ctx.close();
  }
  // tek kanala indir
  const n = buf.length, mono = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels; }
  const rate = buf.sampleRate;
  const cuts: number[] = [0];
  while (n - cuts[cuts.length - 1] > rate * PART_SEC * 1.2) cuts.push(quietCut(mono, cuts[cuts.length - 1] + rate * PART_SEC, rate));
  cuts.push(n);
  let prev = "";
  for (let i = 0; i < cuts.length - 1; i++) {
    if (signal?.aborted) throw new DOMException("Durduruldu", "AbortError");
    cb.onProgress(i, cuts.length - 1);
    const part = mono.subarray(cuts[i], cuts[i + 1]);
    const text = await transcribeChunk(encodeWav(part, rate), part.length / rate, prev, signal);
    if (text) { cb.onPart(text); prev = text; }
  }
  cb.onProgress(cuts.length - 1, cuts.length - 1);
  return n / rate;
}
