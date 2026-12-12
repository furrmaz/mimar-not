// Ses → Türkçe metin (konuşma tanıma). Bulut sunucusu, masaüstü sunucusu ve sunucusuz sürümler aynı kodu kullanır.
// Sağlayıcılar (ikisi de OpenAI uyumlu /audio/transcriptions):
//  - Groq whisper-large-v3-turbo: ≈ 0,04 $/saat (birincil, en ucuz)
//  - OpenAI gpt-4o-mini-transcribe: ≈ 0,003 $/dk = 0,18 $/saat (yedek)
// Kayıt istemcide ≈ 1-5 dakikalık parçalara bölünür; her parça 25 MB sınırının çok altında kalır.

export interface SttKeys { groq?: string; openai?: string }
export interface SttResult { text: string; provider: "groq" | "openai"; model: string; costUsd: number }

export const STT_MAX_BYTES = 24 * 1024 * 1024;
export const STT_PRICE_PER_HOUR: Record<string, number> = { groq: 0.04, openai: 0.18 };

/** Whisper'a verilen sözlük: mimari terimleri doğru yazsın, noktalama kullansın. */
export const STT_PROMPT =
  "Mimar ile müşteri arasında konut projesi görüşmesi. Salon, mutfak, Amerikan mutfak, ebeveyn yatak odası, ebeveyn banyosu, giyinme odası, " +
  "çocuk odası, çalışma odası, antre, hol, kiler, WC, balkon, teras, otopark, bodrum, çatı katı, dubleks, villa, apartman, daire, 3+1, " +
  "TAKS, KAKS, emsal, imar durumu, çekme mesafesi, metrekare, m², kentsel dönüşüm, tadilat, rölöve, ruhsat.";

export class SttError extends Error {
  /** account: servis hesabının sorunu (anahtar, bakiye) — aboneye ayrıntı gösterilmez */
  constructor(message: string, public status = 502, public account = false) { super(message); }
}

const EXT: Record<string, string> = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/m4a": "m4a", "audio/aac": "m4a", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav", "audio/flac": "flac", "video/webm": "webm", "video/mp4": "mp4" };
export const audioExt = (mime: string) => EXT[mime.split(";")[0].trim().toLowerCase()] ?? "webm";

/**
 * Bir ses parçasını metne çevirir. Groq anahtarı varsa önce Groq, olmazsa / hata verirse OpenAI.
 * prev: önceki parçanın son cümleleri (parça sınırında kesilen kelimelerin doğru tamamlanması için).
 */
export async function transcribeAudio(
  audio: Blob,
  keys: SttKeys,
  opts: { fetch?: typeof fetch; prev?: string; seconds?: number; signal?: AbortSignal; api?: { groq?: string; openai?: string } } = {},
): Promise<SttResult> {
  if (!audio.size) throw new SttError("Ses kaydı boş.", 400);
  if (audio.size > STT_MAX_BYTES) throw new SttError("Ses parçası çok büyük (25 MB sınırı).", 413);
  const providers: { id: "groq" | "openai"; key: string; url: string; model: string }[] = [];
  if (keys.groq?.trim()) providers.push({ id: "groq", key: keys.groq.trim(), url: (opts.api?.groq ?? "https://api.groq.com/openai/v1") + "/audio/transcriptions", model: "whisper-large-v3-turbo" });
  if (keys.openai?.trim()) providers.push({ id: "openai", key: keys.openai.trim(), url: (opts.api?.openai ?? "https://api.openai.com/v1") + "/audio/transcriptions", model: "gpt-4o-mini-transcribe" });
  if (!providers.length) throw new SttError("Konuşma tanıma servisi tanımlı değil.", 503, true);
  const f = opts.fetch ?? fetch;
  const prompt = (STT_PROMPT + (opts.prev ? " " + opts.prev.slice(-400) : "")).slice(0, 900);
  let last: SttError | null = null;
  for (const p of providers) {
    const form = new FormData();
    form.append("file", audio, `kayit.${audioExt(audio.type || "audio/webm")}`);
    form.append("model", p.model);
    form.append("language", "tr");
    form.append("response_format", "json");
    form.append("temperature", "0");
    form.append("prompt", prompt);
    let res: Response;
    try {
      res = await f(p.url, { method: "POST", headers: { Authorization: `Bearer ${p.key}` }, body: form, signal: opts.signal });
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      last = new SttError("Konuşma tanıma servisine ulaşılamadı.", 502);
      continue;
    }
    const data = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } | string };
    if (!res.ok) {
      const msg = typeof data.error === "string" ? data.error : data.error?.message ?? `HTTP ${res.status}`;
      const account = res.status === 401 || res.status === 403 || res.status === 402 || /quota|billing|credit|insufficient/i.test(msg);
      last = new SttError(`${p.id === "groq" ? "Groq" : "OpenAI"}: ${msg}`, res.status === 413 ? 413 : account ? 503 : 502, account);
      continue;
    }
    const text = cleanTranscript(String(data.text ?? ""));
    const sec = opts.seconds && opts.seconds > 0 ? opts.seconds : 0;
    return { text, provider: p.id, model: p.model, costUsd: (sec / 3600) * STT_PRICE_PER_HOUR[p.id] };
  }
  throw last ?? new SttError("Ses metne çevrilemedi.");
}

// Whisper sessiz parçalarda bilinen "halüsinasyon" cümleleri üretebilir (altyazı imzaları vb.)
const HALLUCINATIONS = [
  /altyaz[ıi]\s*(m\.?k\.?|by|:).*$/gim,
  /izlediğiniz için teşekkür(ler| ederim)[.!]?/gi,
  /abone olmayı unutmayın[.!]?/gi,
  /bir sonraki videoda görüşmek üzere[.!]?/gi,
  /\[(müzik|alkış|music)\]/gi,
];
export function cleanTranscript(t: string): string {
  let s = t;
  for (const re of HALLUCINATIONS) s = s.replace(re, "");
  // Aynı cümlenin art arda tekrarı (Whisper döngüsü)
  s = s.replace(/(\b[^.!?]{8,}[.!?])(\s*\1){2,}/g, "$1");
  return s.replace(/[ \t]+/g, " ").replace(/\s+([.,!?])/g, "$1").trim();
}
