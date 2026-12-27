// İmar durumu belgesi okuma: belgenin fotoğrafı / taraması ya da PDF'i → arsa künyesi ve imar değerleri.
// Masaüstü sunucusu, bulut sunucusu ve sunucusuz sürümler (web paneli, Android) aynı kodu kullanır.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { DEFAULT_MODEL, GenerateError } from "./generate";
import { ZoningReadSchema, type ZoningRead, type ZoningReadRequest } from "./zoningdoc";
export type { ZoningRead, ZoningReadRequest } from "./zoningdoc";


const { $schema: _s, ...JSON_SCHEMA } = z.toJSONSchema(ZoningReadSchema) as Record<string, unknown> & { type: "object" };

const SYSTEM = `Türkiye'deki imar durumu belgelerini (belediyeden alınan "İmar Durumu", "İmar Çapı", plan notları, aplikasyon krokisi) okuyan bir mimari asistansın.
Belgedeki değerleri olduğu gibi aktar; belgede olmayan hiçbir değeri tahmin etme ya da uydurma, null bırak ve "unreadable" listesine yaz.
Emsal (E), KAKS ve TAKS değerlerini sayı olarak ver (E=1.50 → kaks 1.5; TAKS %40 → 0.4). "Hmax=12.50" → hmax 12.5. "Kat adedi: 4" → maxFloors 4.
Bahçe mesafeleri ön / yan / arka olarak; "5 m çekme" gibi tek değer ön bahçe içindir. Plan notlarını Türkçe, kısa ve madde madde yaz; idari ifadeleri at.`;

export async function readZoningDoc(client: Anthropic, req: ZoningReadRequest, opts: { model?: string; signal?: AbortSignal } = {}): Promise<{ result: ZoningRead; usage?: unknown; model?: string }> {
  const files = (Array.isArray(req?.files) ? req.files : []).slice(0, 4).filter((f) => typeof f?.data === "string" && /^(image\/(jpeg|png|webp|gif)|application\/pdf)$/.test(f.mediaType));
  if (!files.length) throw new GenerateError(400, "İmar durumu belgesinin fotoğrafını ya da PDF'ini ekleyin.");
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    ...files.map((f): Anthropic.Beta.BetaContentBlockParam => f.mediaType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data } }
      : { type: "image", source: { type: "base64", media_type: f.mediaType as "image/jpeg", data: f.data } }),
    { type: "text", text: "Bu imar durumu belgesini oku ve imar_durumu aracıyla ver." },
  ];
  try {
    const msg = await client.beta.messages.create({
      model: opts.model ?? DEFAULT_MODEL,
      max_tokens: 4000,
      system: SYSTEM,
      tools: [{ name: "imar_durumu", description: "Belgeden okunan arsa künyesi ve imar değerleri", input_schema: JSON_SCHEMA }],
      tool_choice: { type: "tool", name: "imar_durumu" },
      messages: [{ role: "user", content }],
    }, { signal: opts.signal });
    const tu = msg.content.find((c) => c.type === "tool_use");
    const parsed = ZoningReadSchema.safeParse(tu && "input" in tu ? fill(tu.input) : null);
    if (!parsed.success) throw new GenerateError(502, "Belge okunamadı. Daha net bir fotoğrafla tekrar deneyin.");
    return { result: parsed.data, usage: msg.usage, model: msg.model };
  } catch (err) {
    if (err instanceof GenerateError) throw err;
    if (err instanceof Anthropic.AuthenticationError) throw new GenerateError(401, "Claude API anahtarı geçersiz. Anahtarı kontrol edin.");
    if (err instanceof Anthropic.RateLimitError) throw new GenerateError(429, "API hız sınırına takıldı, biraz sonra tekrar deneyin.");
    if (err instanceof Anthropic.APIConnectionError) throw new GenerateError(503, "Yapay zekâ servisine bağlanılamadı. İnternet bağlantınızı kontrol edin.");
    if (err instanceof Anthropic.APIError) throw new GenerateError(502, `Yapay zekâ servisi hatası (${err.status}): ${err.message}`);
    throw new GenerateError(500, "Hata: " + (err as Error).message);
  }
}

/** Eksik alanları null / boş listeyle tamamlar (araç yanıtı bazen alan atlar) */
function fill(v: unknown): unknown {
  if (!v || typeof v !== "object") return v;
  const o = { ...(v as Record<string, unknown>) };
  for (const k of Object.keys(ZoningReadSchema.shape)) if (!(k in o)) o[k] = k === "planNotes" || k === "unreadable" ? [] : k === "isZoningDoc" ? true : null;
  for (const k of ["taks", "kaks", "maxFloors", "hmax", "frontSetback", "sideSetback", "rearSetback", "parcelArea", "frontage", "depth", "roadWidth", "roadLevel"]) {
    const x = o[k];
    if (typeof x === "string") { const n = Number(x.replace(",", ".").replace(/[^\d.]/g, "")); o[k] = Number.isFinite(n) && x.trim() ? n : null; }
  }
  if (typeof o.taks === "number" && o.taks > 1) o.taks = o.taks / 100;
  return o;
}

