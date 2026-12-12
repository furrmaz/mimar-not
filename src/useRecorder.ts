import { useEffect, useRef, useState } from "react";
import { transcribeChunk } from "./transcribe";

// Görüşme kaydı: mikrofon sesi ≈ 1 dakikalık parçalar halinde (konuşmadaki bir duraklamada kesilerek)
// metne çevrilir ve sırayla nota eklenir. Kayıt sürerken çeviri arka planda ilerler.
// Aynı anda tüm görüşme tek dosya olarak da kaydedilir (mimar isterse indirir).

// Otomatik testlerde parça süresi kısaltılabilir (localStorage mimarnot.test.seg = ms)
const TEST_SEG = (() => { try { return Number(localStorage.getItem("mimarnot.test.seg")) || 0; } catch { return 0; } })();
const MIN_SEG = TEST_SEG || 40_000; // bu süreden sonra ilk sessizlikte kes
const MAX_SEG = TEST_SEG ? TEST_SEG * 1.5 : 90_000; // en geç burada kes
const SILENCE = 0.015; // RMS eşiği
const SILENCE_MS = 450;

export interface Segment { id: number; blob: Blob; sec: number; status: "wait" | "busy" | "done" | "error"; error?: string }

function pickMime(): string {
  const c = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"];
  return c.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) ?? "";
}

export function useRecorder(onText: (text: string, first: boolean) => void) {
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [full, setFull] = useState<{ url: string; ext: string; sec: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cb = useRef(onText);
  cb.current = onText;
  const st = useRef<{
    stream?: MediaStream; ctx?: AudioContext; an?: AnalyserNode; seg?: MediaRecorder; full?: MediaRecorder; fullChunks: Blob[];
    segStart: number; start: number; quietSince: number; timer?: number; on: boolean; mime: string; wake?: { release(): Promise<void> } | null;
    queue: Segment[]; working: boolean; prev: string; nextId: number; firstText: boolean;
  }>({ fullChunks: [], segStart: 0, start: 0, quietSince: 0, on: false, mime: "", queue: [], working: false, prev: "", nextId: 1, firstText: true });

  const patch = (id: number, p: Partial<Segment>) => setSegs((l) => l.map((s) => (s.id === id ? { ...s, ...p } : s)));

  const pump = async () => {
    const s = st.current;
    if (s.working) return;
    s.working = true;
    try {
      for (;;) {
        // sıra korunur: hata veren parça varsa sonrakiler beklemede kalır
        if (s.queue.some((q) => q.status === "error")) break;
        const seg = s.queue.find((q) => q.status === "wait");
        if (!seg) break;
        seg.status = "busy"; patch(seg.id, { status: "busy" });
        try {
          const text = await transcribeChunk(seg.blob, seg.sec, s.prev);
          seg.status = "done"; patch(seg.id, { status: "done", error: undefined });
          if (text.trim()) { cb.current(text.trim(), s.firstText); s.firstText = false; s.prev = text; }
        } catch (e) {
          seg.status = "error"; patch(seg.id, { status: "error", error: (e as Error).message });
          // aynı hata sonraki parçalarda da olur (anahtar, kota, bağlantı): sırayı durdur, mimar "Yeniden dene" der
          break;
        }
      }
    } finally { s.working = false; }
  };

  const enqueue = (blob: Blob, sec: number) => {
    if (blob.size < 2000 || sec < 1.5) return; // boş / çok kısa parça
    const seg: Segment = { id: st.current.nextId++, blob, sec, status: "wait" };
    st.current.queue.push(seg);
    setSegs((l) => [...l, seg]);
    void pump();
  };

  const startSegment = () => {
    const s = st.current;
    if (!s.stream) return;
    const rec = new MediaRecorder(s.stream, { ...(s.mime ? { mimeType: s.mime } : {}), audioBitsPerSecond: 32_000 });
    const chunks: Blob[] = [];
    const t0 = Date.now();
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      enqueue(new Blob(chunks, { type: rec.mimeType || s.mime || "audio/webm" }), (Date.now() - t0) / 1000);
      if (s.on) startSegment();
    };
    rec.start();
    s.seg = rec; s.segStart = t0; s.quietSince = 0;
  };

  const tick = () => {
    const s = st.current;
    if (!s.on || !s.an) return;
    const buf = new Float32Array(s.an.fftSize);
    s.an.getFloatTimeDomainData(buf);
    let e = 0;
    for (let i = 0; i < buf.length; i++) e += buf[i] * buf[i];
    const rms = Math.sqrt(e / buf.length);
    setLevel(Math.min(1, rms * 8));
    const now = Date.now();
    setElapsed(Math.floor((now - s.start) / 1000));
    if (rms < SILENCE) { if (!s.quietSince) s.quietSince = now; } else s.quietSince = 0;
    const age = now - s.segStart;
    if (s.seg?.state === "recording" && (age > MAX_SEG || (age > MIN_SEG && s.quietSince && now - s.quietSince > SILENCE_MS))) s.seg.stop();
  };

  const start = async () => {
    setError(null);
    const s = st.current;
    if (s.on) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      const n = (e as Error).name;
      setError(n === "NotAllowedError" || n === "SecurityError" ? "Mikrofon izni verilmedi. Tarayıcı / telefon ayarlarından Planhane'ye mikrofon izni verin." : n === "NotFoundError" ? "Mikrofon bulunamadı." : "Mikrofon açılamadı: " + (e as Error).message);
      return;
    }
    s.stream = stream; s.mime = pickMime(); s.on = true; s.start = Date.now(); s.fullChunks = []; s.firstText = true; s.prev = "";
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    s.ctx = new Ctx();
    s.an = s.ctx.createAnalyser(); s.an.fftSize = 2048;
    s.ctx.createMediaStreamSource(stream).connect(s.an);
    const fr = new MediaRecorder(stream, { ...(s.mime ? { mimeType: s.mime } : {}), audioBitsPerSecond: 32_000 });
    fr.ondataavailable = (e) => { if (e.data.size) s.fullChunks.push(e.data); };
    fr.start(5000);
    s.full = fr;
    startSegment();
    s.timer = window.setInterval(tick, 100);
    // Telefonda ekran kapanınca kayıt durmasın
    try { s.wake = await (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen") ?? null; } catch { s.wake = null; }
    if (full) URL.revokeObjectURL(full.url);
    setFull(null); setSegs([]); s.queue = [];
    setRecording(true);
  };

  const stop = () => {
    const s = st.current;
    if (!s.on) return;
    s.on = false;
    window.clearInterval(s.timer);
    if (s.seg?.state === "recording") s.seg.stop();
    const sec = (Date.now() - s.start) / 1000;
    if (s.full) {
      const fr = s.full;
      fr.onstop = () => {
        const type = fr.mimeType || s.mime || "audio/webm";
        const blob = new Blob(s.fullChunks, { type });
        setFull({ url: URL.createObjectURL(blob), ext: type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm", sec });
      };
      if (fr.state === "recording") fr.stop();
    }
    s.stream?.getTracks().forEach((t) => t.stop());
    void s.ctx?.close();
    void s.wake?.release().catch(() => {});
    s.stream = undefined; s.an = undefined;
    setRecording(false); setLevel(0);
  };

  /** Hata veren parçaları yeniden sıraya koy */
  const retry = () => {
    for (const q of st.current.queue) if (q.status === "error") { q.status = "wait"; patch(q.id, { status: "wait", error: undefined }); }
    void pump();
  };

  useEffect(() => () => { if (st.current.on) stop(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pending = segs.filter((s) => s.status === "wait" || s.status === "busy").length;
  const failed = segs.filter((s) => s.status === "error");
  return { recording, elapsed, level, segs, pending, failed, full, error, start, stop, retry, setError };
}
