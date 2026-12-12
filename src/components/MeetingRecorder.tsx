import { useEffect, useRef, useState } from "react";
import { useRecorder } from "../useRecorder";
import { transcribeAvailable, transcribeFile } from "../transcribe";
import { saveOutput } from "../store";

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const stamp = () => new Date().toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Görüşme kaydı: mikrofonla kayıt (web, masaüstü, Android) ya da telefon görüşme kaydı dosyası yükleme.
 * Ses parça parça Türkçe metne çevrilip görüşme notlarına eklenir.
 * onAppend: nota eklenecek metin (başlık satırı dahil).
 */
export function MeetingRecorder({ onAppend, projectName }: { onAppend: (text: string) => void; projectName: string }) {
  const r = useRecorder((text, first) => onAppend((first ? `\n\n[Görüşme kaydı · ${stamp()}]\n` : " ") + text));
  const [avail, setAvail] = useState<{ ok: boolean; reason?: string } | null>(null);
  const [file, setFile] = useState<{ name: string; done: number; total: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const ac = useRef<AbortController | null>(null);
  useEffect(() => { void transcribeAvailable().then(setAvail); }, []);

  const begin = async () => {
    setMsg(null);
    const a = await transcribeAvailable();
    setAvail(a);
    if (!a.ok) { setMsg(a.reason ?? "Ses kaydı kullanılamıyor."); return; }
    await r.start();
  };
  const upload = async (f: File) => {
    setMsg(null);
    const a = await transcribeAvailable();
    if (!a.ok && !/desteklemiyor/.test(a.reason ?? "")) { setMsg(a.reason ?? null); return; }
    ac.current = new AbortController();
    setFile({ name: f.name, done: 0, total: 1 });
    let first = true;
    try {
      const sec = await transcribeFile(f, {
        onPart: (t) => { if (t.trim()) { onAppend((first ? `\n\n[Ses dosyası · ${f.name} · ${stamp()}]\n` : " ") + t.trim()); first = false; } },
        onProgress: (done, total) => setFile({ name: f.name, done, total }),
      }, ac.current.signal);
      setMsg(first ? "Dosyada konuşma bulunamadı." : `${mmss(sec)} süreli kayıt metne çevrildi ve notlara eklendi.`);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setMsg((e as Error).message);
    } finally { setFile(null); ac.current = null; }
  };

  const err = r.error ?? r.failed[0]?.error ?? null;
  return (
    <div className="recorder">
      <div className="rec-row">
        {!r.recording ? (
          <button className="btn mic" onClick={() => void begin()} disabled={Boolean(file)} title="Görüşmeyi kaydedin; konuşmalar Türkçe metne çevrilip notlara eklenir">
            <span className="dot rec" /> Görüşmeyi kaydet
          </button>
        ) : (
          <button className="btn mic on" onClick={r.stop} title="Kaydı bitir">
            <span className="dot" /> ■ Bitir · {mmss(r.elapsed)}
          </button>
        )}
        {r.recording && <span className="rec-level" aria-hidden><span style={{ width: `${Math.round(r.level * 100)}%` }} /></span>}
        {!r.recording && !file && (
          <button className="btn ghost small" onClick={() => fileRef.current?.click()} title="Telefonla kaydettiğiniz görüşme dosyasını (m4a, mp3, wav, ogg) yükleyin">Ses dosyası yükle</button>
        )}
        <input ref={fileRef} type="file" accept="audio/*,.m4a,.mp3,.wav,.ogg,.opus,.webm,.aac,.amr,video/mp4" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
      </div>
      {(r.recording || r.pending > 0) && (
        <div className="muted small">
          {r.recording ? "Kayıt sürüyor; konuşmalar yaklaşık her dakika notlara eklenir. " : ""}
          {r.pending > 0 ? `${r.pending} parça metne çevriliyor…` : ""}
        </div>
      )}
      {file && (
        <div className="rec-file small">
          <div className="progress"><div style={file.total > 1 ? { width: `${Math.max(4, Math.round((100 * file.done) / file.total))}%`, animation: "none" } : undefined} /></div>
          <span className="muted">{file.name} metne çevriliyor{file.total > 1 ? ` (${file.done}/${file.total} parça)` : "…"}</span>
          <button className="btn small stop" onClick={() => ac.current?.abort()}>■ Durdur</button>
        </div>
      )}
      {err && (
        <div className="error small">
          {err}
          {r.failed.length > 0 && <> <button className="link" onClick={r.retry}>Yeniden dene ({r.failed.length + r.segs.filter((s) => s.status === "wait").length} parça)</button></>}
        </div>
      )}
      {msg && <div className={/çevrildi/.test(msg) ? "note-ok small" : "error small"}>{msg}</div>}
      {r.full && !r.recording && (
        <div className="muted small">
          Kayıt {mmss(r.full.sec)}.{" "}
          <button className="link" onClick={() => void fetch(r.full!.url).then((x) => x.blob()).then((b) => saveOutput(`${projectName || "gorusme"}-kayit`, r.full!.ext, b))}>Ses kaydını indir</button>
          {" "}(cihazınızda kalır, sunucuda saklanmaz)
        </div>
      )}
      {avail && !avail.ok && !r.recording && !msg && /desteklemiyor/.test(avail.reason ?? "") && <div className="muted small">{avail.reason}</div>}
    </div>
  );
}
