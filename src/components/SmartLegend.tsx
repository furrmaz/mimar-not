import { smartLegend, type SmartMarker } from "../geometry/smarthome";

/** Plan üstündeki akıllı ev simgelerinin açıklaması */
export function SmartLegend({ markers, level, note = true }: { markers: SmartMarker[]; level?: number; note?: boolean }) {
  const items = smartLegend(markers, level);
  if (!items.length) return <div className="muted small" style={{ marginBottom: 8 }}>Bu katta akıllı ev cihazı yok.</div>;
  return (
    <div className="mep-legend smart-legend">
      {items.map((i) => (
        <span key={i.kind} title={i.label}><b className="sh-glyph" style={{ background: i.color }}>{i.glyph}</b>{i.label} · {i.count}</span>
      ))}
      {note && <span>Kesikli daireler tavana takılır. Ön listedir; kesin keşfi Youvam yapar.</span>}
    </div>
  );
}
