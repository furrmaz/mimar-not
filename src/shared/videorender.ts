// Render'lı (fotogerçekçi) tanıtım videosu: 3D turun her çekiminin ilk ve son karesi görüntü modeliyle
// fotoğrafa çevrilir, sonra Kling 3.0 (Higgsfield) iki kare arasındaki kamera hareketini video olarak üretir.
// Klipler istemcide yazı/kapanışla birleştirilip tek MP4 yapılır (ThreeView).
// Masaüstünde yerel sunucu, bulutta iş kuyruğu, Android'de doğrudan cihaz çağırır.
import { API, HiggsfieldAccountError, RENDER_MODELS, hfJson, renderPrompt, upload, type CameraInfo, type HiggsfieldKeys } from "./render";
import type { Program } from "./schema";

type Fetch = typeof fetch;

export interface VideoModel {
  id: string; label: string; path: string;
  /** Saniye başına ücret (USD, Higgsfield API fiyat sayfası, sessiz) */
  perSec: number;
}
/** Kling 3.0 Standard: ilk + son kare destekli (last_image_url), 3–15 sn, sessiz üretilir. */
export const VIDEO_MODELS: VideoModel[] = [
  { id: "kling3", label: "Kling 3.0", path: "/kling-video/v3.0/std/image-to-video", perSec: 0.0714 },
];
/** Anahtar kareler bu görüntü modeliyle render'lanır (kamera açısını en sadık koruyan) */
const KEY_MODEL = RENDER_MODELS[0];
/** Render'lı videoda en fazla çekim (maliyet sınırı) */
export const MAX_VIDEO_SHOTS = 8;

export interface VideoShotReq {
  id: string;
  /** Çekim süresi (sn); modele 3–15 tam saniye gider */
  dur: number;
  inside: boolean;
  ambience: "gunduz" | "gunbatimi" | "gece";
  /** Çekimin ilk ve son karesi (3D, JPEG data URL) */
  start: string;
  end: string;
  /** İç çekimde oda bilgisi (talimat için) */
  room?: { name: string; type: string; area?: number };
  /** Kamera hareketi tarifi (İngilizce), ör. "slow aerial descent towards the front facade" */
  move?: string;
}
export interface VideoRenderRequest {
  program: Program;
  /** "9:16" | "16:9" | "1:1" */
  aspect: string;
  shots: VideoShotReq[];
  /** Mimarın referans görseli (malzeme/renk), en çok 1 */
  refs?: string[];
  /** İç mekân üslubu (İngilizce) */
  interiorStyle?: string;
  extra?: string;
}
export interface VideoClip { id: string; url: string; dur: number }
export interface VideoRenderResult { clips: VideoClip[]; model: string; costUsd: number }

export const clipSeconds = (dur: number) => Math.max(3, Math.min(15, Math.round(dur)));
/** Tahmini maliyet (USD): her çekim 2 anahtar kare + klip saniyeleri */
export function estimateVideoCost(durs: number[], model = VIDEO_MODELS[0]) {
  return durs.length * 2 * KEY_MODEL.price + durs.reduce((t, d) => t + clipSeconds(d), 0) * model.perSec;
}

const LIGHT: Record<VideoShotReq["ambience"], string> = {
  gunduz: "",
  gunbatimi: "Lighting override: golden-hour sunset, warm low sun from the side, orange-pink sky, long soft shadows, interior lights just switched on behind the windows.",
  gece: "Lighting override: blue-hour night scene, deep blue sky, warm 2700 K interior lights glowing through every window, soft garden and facade uplights, wet-look reflections on paving; no daylight.",
};

function keyCamera(s: VideoShotReq, style: string): CameraInfo | undefined {
  if (!s.inside) return undefined;
  return {
    height: 1.6, distance: 0, pitch: 0, focal: 18, buildingHeight: 3, facades: [], frame: { x0: 0, x1: 1, y0: 0, y1: 1 },
    interior: { room: s.room?.name ?? "room", roomType: s.room?.type ?? "", style, furniture: [], area: s.room?.area },
  };
}

function keyPrompt(req: VideoRenderRequest, s: VideoShotReq, refCount: number, same: boolean) {
  const base = renderPrompt(req.program, [req.extra ?? "", LIGHT[s.ambience]].filter(Boolean).join(" "), refCount, keyCamera(s, req.interiorStyle ?? "contemporary"));
  return same
    ? `${base} This is a later frame of the same continuous video shot as the reference image: use identical materials, colours, vegetation, sky, lighting and furnishing; only the camera has moved.`
    : base;
}

function clipPrompt(s: VideoShotReq) {
  const move = s.move || (s.inside ? "slow gimbal glide through the room" : "slow cinematic drone move around the building");
  return [
    `Photorealistic architectural film shot. Camera motion: ${move}, smoothly travelling from the first frame to the last frame at constant gentle speed.`,
    s.inside
      ? "The room is static: walls, windows, doors and every piece of furniture stay exactly in place and keep their shape; only the camera moves."
      : "The building is static and rigid: no morphing, no new or missing floors, windows or balconies, no warping walls; trees sway very slightly in a light breeze.",
    "No people, no cars driving, no text, no logos, no camera shake, no cuts, no zoom jumps.",
  ].join(" ");
}

async function poll<T>(f: Fetch, keys: HiggsfieldKeys, statusUrl: string, pick: (st: Record<string, unknown>) => T | undefined, o: { signal?: AbortSignal; wait: (ms: number) => Promise<void>; limitMs: number; label: string; api: string }) {
  const t0 = Date.now();
  for (;;) {
    if (o.signal?.aborted) {
      void hfJson(f, keys, statusUrl.replace(/\/status$/, "/cancel"), { method: "PUT" }, o.api).catch(() => {});
      throw new DOMException("İptal", "AbortError");
    }
    await o.wait(Date.now() - t0 < 20000 ? 3000 : 6000);
    const st = await hfJson(f, keys, statusUrl, {}, o.api);
    const s = String(st.status ?? "");
    if (s === "completed") {
      const v = pick(st);
      if (v) return v;
      throw new Error(`${o.label} tamamlandı ama sonuç dönmedi.`);
    }
    if (s === "failed" || s === "nsfw" || s === "canceled" || s === "cancelled")
      throw new Error(s === "nsfw" ? `${o.label} içerik filtresine takıldı.` : `${o.label} başarısız oldu${st.error ? `: ${JSON.stringify(st.error).slice(0, 200)}` : ""}.`);
    if (Date.now() - t0 > o.limitMs) throw new Error(`${o.label} ${Math.round(o.limitMs / 60000)} dakikada tamamlanmadı. Biraz sonra yeniden deneyin.`);
  }
}

/** Sınırlı eşzamanlılıkla sırayla çalıştırır */
async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

/** Render'lı tanıtım videosunun kliplerini üretir. */
export async function renderVideoWithHiggsfield(
  req: VideoRenderRequest,
  keys: HiggsfieldKeys,
  opts: { fetch?: Fetch; signal?: AbortSignal; onStatus?: (s: string) => void; wait?: (ms: number) => Promise<void>; api?: string; concurrency?: number } = {},
): Promise<VideoRenderResult> {
  const f: Fetch = opts.fetch ?? fetch;
  const api = opts.api ?? API;
  const wait = opts.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const conc = opts.concurrency ?? 4;
  if (!keys.keyId || !keys.secret) throw new HiggsfieldAccountError("Higgsfield anahtarı girilmemiş.", "auth");
  const shots = (req.shots ?? []).slice(0, MAX_VIDEO_SHOTS);
  if (!shots.length) throw new Error("Videoda çekim yok.");
  if (!req.program) throw new Error("Proje bilgisi eksik.");
  const model = VIDEO_MODELS[0];
  const aspect = ["9:16", "16:9", "1:1"].includes(req.aspect) ? req.aspect : "16:9";
  const status = opts.onStatus ?? (() => {});
  const ctl = { signal: opts.signal, wait, api };

  // 1) 3D kareleri yükle (anahtar geçersizse burada, ücretli bir şey başlamadan durur)
  status("Kareler yükleniyor…");
  const refUrls: string[] = [];
  for (const r of (req.refs ?? []).slice(0, 1)) refUrls.push(await upload(f, keys, r, api));
  const up = await pool(shots, conc, async (s) => ({ start: await upload(f, keys, s.start, api), end: await upload(f, keys, s.end, api) }));

  let done = 0;
  const total = shots.length * 3;
  const tick = (what: string) => status(`${what} (${++done}/${total})`);
  const keyFrame = async (view: string, refs: string[], prompt: string) => {
    const body = KEY_MODEL.body({ prompt, urls: [view, ...refs].slice(0, KEY_MODEL.maxRefs), aspect, hi: false });
    const sub = (await hfJson(f, keys, KEY_MODEL.path, { method: "POST", body: JSON.stringify(body) }, api)) as { status_url?: string; request_id?: string };
    const url = sub.status_url ?? `${api}/requests/${sub.request_id}/status`;
    return poll(f, keys, url, (st) => (st.images as { url: string }[] | undefined)?.[0]?.url, { ...ctl, limitMs: 6 * 60_000, label: "Kare render'ı" });
  };

  // 2) Ana kare: ilk dış çekimin ilk karesi; diğer dış kareler malzeme/renk için buna bakar
  status("Planhane ana kareyi render'lıyor…");
  const heroIdx = Math.max(0, shots.findIndex((s) => !s.inside));
  const startR: string[] = new Array(shots.length);
  startR[heroIdx] = await keyFrame(up[heroIdx].start, refUrls, keyPrompt(req, shots[heroIdx], refUrls.length, false));
  tick("Kareler render'lanıyor…");
  await pool(shots.map((_, i) => i).filter((i) => i !== heroIdx), conc, async (i) => {
    const s = shots[i];
    const refs = s.inside ? refUrls : [startR[heroIdx]];
    startR[i] = await keyFrame(up[i].start, refs, keyPrompt(req, s, refs.length, false));
    tick("Kareler render'lanıyor…");
  });
  // 3) Son kareler: aynı çekimin ilk karesine bakarak (klip içinde malzeme değişmesin)
  const endR = await pool(shots, conc, async (s, i) => {
    const u = await keyFrame(up[i].end, [startR[i]], keyPrompt(req, s, 1, true));
    tick("Kareler render'lanıyor…");
    return u;
  });

  // 4) Klipler: ilk → son kare arası kamera hareketi
  status(`Video çekimleri üretiliyor… (${done}/${total})`);
  const clips = await pool(shots, conc, async (s, i) => {
    const sec = clipSeconds(s.dur);
    const body = { prompt: clipPrompt(s), image_url: startR[i], last_image_url: endR[i], duration: sec, sound: "off", cfg_scale: 0.6 };
    const sub = (await hfJson(f, keys, model.path, { method: "POST", body: JSON.stringify(body) }, api)) as { status_url?: string; request_id?: string };
    const url = sub.status_url ?? `${api}/requests/${sub.request_id}/status`;
    const v = await poll(f, keys, url, (st) => (st.video as { url?: string } | undefined)?.url ?? (st.videos as { url: string }[] | undefined)?.[0]?.url, { ...ctl, limitMs: 15 * 60_000, label: "Video çekimi" });
    tick("Video çekimleri üretiliyor…");
    return { id: s.id, url: v, dur: sec };
  });
  return { clips, model: `${model.label} + ${KEY_MODEL.label}`, costUsd: estimateVideoCost(shots.map((s) => s.dur), model) };
}
