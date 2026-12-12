import { useEffect, useRef, useState } from "react";
import type { BuildingLayout, FloorLayout } from "../geometry/layout";
import { planFrame, planSheetSize } from "../geometry/svg";
import { roomAt } from "../geometry/analysis";
import type { PlanNote } from "../store";

export interface Pin { id: string; n: number; x: number; y: number; w?: number; h?: number; color?: string; done?: boolean; title?: string }
export interface PinPlace { x: number; y: number; w?: number; h?: number }

/**
 * Kat planının üstünde not iğneleri / kutuları. placing açıkken tıklayınca nokta, sürükleyince kutu bırakılır;
 * ardından iğnenin yanında yazı kutusu açılır (onSave).
 */
export function PinOverlay({ L, floor, pins, placing, onSave, onPick, active, placeholder }: {
  L: BuildingLayout; floor: FloorLayout; pins: Pin[]; placing: boolean;
  onSave?: (p: PinPlace, text: string) => void; onPick?: (id: string) => void; active?: string | null; placeholder?: string;
}) {
  const fr = planFrame(L, floor);
  const sheet = planSheetSize(L, floor);
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [draft, setDraft] = useState<PinPlace | null>(null);
  const [text, setText] = useState("");
  useEffect(() => { if (!placing) { setDraft(null); setDrag(null); } }, [placing]);
  useEffect(() => { setDraft(null); }, [floor.level]);

  const toWorld = (e: React.PointerEvent) => {
    const s = svg.current!;
    const pt = s.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(s.getScreenCTM()!.inverse());
    return { x: fr.invX(p.x), y: fr.invY(p.y) };
  };
  const down = (e: React.PointerEvent) => {
    if (!placing || draft) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const w = toWorld(e);
    setDrag({ x0: w.x, y0: w.y, x1: w.x, y1: w.y });
  };
  const move = (e: React.PointerEvent) => { if (drag) { const w = toWorld(e); setDrag({ ...drag, x1: w.x, y1: w.y }); } };
  const up = () => {
    if (!drag) return;
    const w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
    setDraft(w > 0.5 && h > 0.5 ? { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w, h } : { x: drag.x0, y: drag.y0 });
    setDrag(null);
    setText("");
  };
  const save = () => {
    if (!draft || text.trim().length < 2) return;
    onSave?.(draft, text.trim());
    setDraft(null);
    setText("");
  };
  const C = "#d97706";
  const box = (b: { x: number; y: number; w: number; h: number }, color: string, dash: boolean, key?: string) => (
    <rect key={key} x={fr.X(b.x)} y={fr.Y(b.y + b.h)} width={b.w * fr.S} height={b.h * fr.S} fill={color + "22"} stroke={color} strokeWidth={2} strokeDasharray={dash ? "8 5" : undefined} rx={6} />
  );
  // yazı kutusunun yeri: iğnenin sağ altı (paftanın yüzdesi olarak)
  const pop = draft ? { left: (fr.X(draft.x + (draft.w ?? 0)) / sheet.width) * 100, top: (fr.Y(draft.y) / sheet.height) * 100 } : null;
  return (
    <>
      <svg ref={svg} className={`plan-overlay pin-overlay ${placing ? "placing" : ""}`} viewBox={`0 0 ${sheet.width.toFixed(0)} ${sheet.height.toFixed(0)}`}
        style={{ pointerEvents: placing ? "auto" : "none", cursor: placing ? "crosshair" : undefined }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
        {pins.map((p) => {
          const color = p.done ? "#2b8a3e" : p.color ?? C;
          const on = active === p.id;
          const cx = fr.X(p.w ? p.x : p.x), cy = fr.Y(p.h ? p.y + p.h : p.y);
          return (
            <g key={p.id} style={{ cursor: onPick ? "pointer" : undefined, pointerEvents: onPick || placing ? "auto" : "none" }} onPointerDown={(e) => { if (!placing && onPick) { e.stopPropagation(); onPick(p.id); } }} opacity={p.done ? 0.6 : 1}>
              {p.w && p.h ? box({ x: p.x, y: p.y, w: p.w, h: p.h }, color, !on) : null}
              {on && !p.w && <circle cx={cx} cy={cy} r={22} fill={color + "22"} stroke={color} strokeWidth={2} />}
              <circle cx={cx} cy={cy} r={13} fill={color} stroke="#fff" strokeWidth={2.5} />
              <text x={cx} y={cy + 4.5} fontSize={13} fontWeight={700} fill="#fff" textAnchor="middle">{p.done ? "✓" : p.n}</text>
              {p.title && <title>{p.title}</title>}
            </g>
          );
        })}
        {drag && box({ x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) }, C, false)}
        {draft && (draft.w ? box({ x: draft.x, y: draft.y, w: draft.w, h: draft.h! }, C, false) : <circle cx={fr.X(draft.x)} cy={fr.Y(draft.y)} r={13} fill={C} stroke="#fff" strokeWidth={2.5} />)}
      </svg>
      {draft && pop && (
        <div className="pin-pop" style={{ left: `${Math.min(70, pop.left)}%`, top: `${Math.min(80, pop.top)}%` }} onPointerDown={(e) => e.stopPropagation()}>
          <textarea ref={(el) => { if (el && document.activeElement !== el) el.focus({ preventScroll: true }); }} rows={2} value={text} placeholder={placeholder ?? "Ne değişsin? Ör: küvet yerine duş koy"} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === "Escape") setDraft(null); }} />
          <div className="row" style={{ gap: 6 }}>
            <button className="btn small primary" disabled={text.trim().length < 2} onClick={save}>Ekle</button>
            <button className="btn ghost small" onClick={() => setDraft(null)}>Vazgeç</button>
          </div>
        </div>
      )}
    </>
  );
}

/** Notun plandaki yeri: kat adı + oda(lar) */
export function noteWhere(L: BuildingLayout, n: PlanNote): string {
  if (n.level == null) return "Genel";
  const f = L.floors.find((q) => q.level === n.level);
  if (!f) return "Kat bulunamadı";
  if (n.w && n.h) {
    const rooms = f.rooms.filter((r) => !r.void && r.rect.x < n.x + n.w! && r.rect.x + r.rect.w > n.x && r.rect.y < n.y + n.h! && r.rect.y + r.rect.h > n.y).map((r) => r.name);
    return `${f.name} · ${rooms.length ? [...new Set(rooms)].join(", ") : "seçili bölge"}`;
  }
  const r = roomAt(f, n.x, n.y);
  return `${f.name} · ${r ? r.name : f.outdoor.find((o) => n.x > o.rect.x && n.x < o.rect.x + o.rect.w && n.y > o.rect.y && n.y < o.rect.y + o.rect.h)?.name ?? "bina dışı"}`;
}

/** Açık notlardan tek düzeltme talimatı (Planhane sırayla uygular). */
export function notesToRevision(L: BuildingLayout, notes: PlanNote[]): string {
  const lines = notes.map((n, i) => {
    const where = noteWhere(L, n);
    const pos = n.level == null ? "" : n.w ? ` (bölge x ${n.x.toFixed(1)}–${(n.x + n.w!).toFixed(1)} m, y ${n.y.toFixed(1)}–${(n.y + n.h!).toFixed(1)} m)` : ` (nokta x ${n.x.toFixed(1)} m, y ${n.y.toFixed(1)} m)`;
    return `${i + 1}) [${where}${pos}]${n.from ? ` müşteri ${n.from} istiyor:` : ""} ${n.text}`;
  });
  return `Mimar plan üzerine ${notes.length} not bıraktı. Her birini sırayla, notun bulunduğu kat ve odada uygula; birbirini bozmasın. Koordinatlar metre: x sokak cephesi boyunca soldan sağa, y ön cepheden arkaya.\n${lines.join("\n")}`;
}

/** Plan notları kartı: liste, işaretle / sil, hepsini Planhane'ye uygulat, müşteri yorumlarını al. */
export function PlanNotesCard({ L, notes, busy, onChange, onApply, onImport, onLocate, active }: {
  L: BuildingLayout; notes: PlanNote[]; busy: boolean;
  onChange: (n: PlanNote[]) => void; onApply: (open: PlanNote[]) => void; onImport?: () => void; onLocate: (n: PlanNote) => void; active?: string | null;
}) {
  const open = notes.filter((n) => !n.done);
  const [general, setGeneral] = useState("");
  return (
    <section className="card plan-notes">
      <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>Plan notları {notes.length > 0 && <span className="muted small">({open.length} açık / {notes.length})</span>}</h3>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {onImport && <button className="btn ghost small" disabled={busy} onClick={onImport} title="Paylaşım bağlantısından gelen müşteri yorumlarını not olarak ekler">Müşteri yorumlarını al</button>}
          {notes.some((n) => n.done) && <button className="btn ghost small" onClick={() => onChange(notes.filter((n) => !n.done))}>Tamamlananları temizle</button>}
          <button className="btn small primary" disabled={busy || !open.length} onClick={() => onApply(open)}>
            {busy ? "Planhane düzeltiyor…" : `Notları uygula (${open.length})`}
          </button>
        </div>
      </div>
      {!notes.length && <p className="muted small" style={{ margin: "6px 0 0" }}>Plan üzerinde <b>📌 Not bırak</b>'a basın; bir noktaya tıklayın ya da bir bölgeyi sürükleyip çerçeveleyin ve ne değişmesini istediğinizi yazın. Ör: "küvet yerine duş koy", "odalara girişleri ortala". Sonra <b>Notları uygula</b>: Planhane hepsini sırayla düzeltir.</p>}
      <ol className="note-list">
        {notes.map((n, i) => (
          <li key={n.id} className={`${n.done ? "done" : ""} ${active === n.id ? "on" : ""}`}>
            <input type="checkbox" checked={!!n.done} onChange={(e) => onChange(notes.map((q) => (q.id === n.id ? { ...q, done: e.target.checked } : q)))} title="Tamamlandı" />
            <button className="note-n" onClick={() => onLocate(n)} title="Planda göster">{n.done ? "✓" : i + 1}</button>
            <div className="note-body">
              <div className="muted small">{noteWhere(L, n)}{n.from ? ` · müşteri: ${n.from}` : ""}</div>
              <input value={n.text} onChange={(e) => onChange(notes.map((q) => (q.id === n.id ? { ...q, text: e.target.value } : q)))} />
            </div>
            <button className="link danger" onClick={() => onChange(notes.filter((q) => q.id !== n.id))} title="Sil">×</button>
          </li>
        ))}
      </ol>
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <input style={{ flex: 1, minWidth: 0 }} placeholder="Konumsuz genel not ekle (ör. tüm pencereler daha geniş olsun)" value={general} onChange={(e) => setGeneral(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && general.trim().length > 1) { onChange([...notes, { id: newNoteId(), level: null, x: 0, y: 0, text: general.trim(), at: Date.now() }]); setGeneral(""); } }} />
        <button className="btn ghost small" disabled={general.trim().length < 2} onClick={() => { onChange([...notes, { id: newNoteId(), level: null, x: 0, y: 0, text: general.trim(), at: Date.now() }]); setGeneral(""); }}>Ekle</button>
      </div>
    </section>
  );
}

export const newNoteId = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
