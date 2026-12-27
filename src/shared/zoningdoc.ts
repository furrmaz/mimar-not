// İmar durumu belgesinden okunan değerlerin şeması ve projeye uygulanması (yapay zekâ SDK'sı içermez; arayüz kullanır).
import { z } from "zod";
import type { Program } from "./schema";

export const ZoningReadSchema = z.object({
  isZoningDoc: z.boolean().describe("Belge gerçekten bir imar durumu belgesi (ya da imar planı / plan notu / aplikasyon krokisi) mi"),
  il: z.string().nullable().describe("İl"),
  ilce: z.string().nullable().describe("İlçe"),
  mahalle: z.string().nullable().describe("Mahalle (\"Mah.\" eki olmadan)"),
  pafta: z.string().nullable().describe("Pafta no"),
  ada: z.string().nullable().describe("Ada no"),
  parsel: z.string().nullable().describe("Parsel no"),
  parcelArea: z.number().nullable().describe("Parsel (tapu) alanı, m²"),
  frontage: z.number().nullable().describe("Parselin yola bakan cephe genişliği (m); belgede ya da krokide yoksa null"),
  depth: z.number().nullable().describe("Parsel derinliği (m); yoksa null"),
  use: z.string().nullable().describe("Plan kullanım kararı, ör. 'Konut alanı', 'Ticaret + konut'"),
  order: z.string().nullable().describe("Yapı nizamı: ayrık, bitişik, blok, ikiz"),
  taks: z.number().nullable().describe("TAKS (taban alanı kat sayısı); yüzde verilmişse orana çevir (%30 → 0.30)"),
  kaks: z.number().nullable().describe("KAKS / emsal"),
  maxFloors: z.number().nullable().describe("Azami kat adedi (bodrum hariç)"),
  hmax: z.number().nullable().describe("Azami bina yüksekliği Hmax (m)"),
  frontSetback: z.number().nullable().describe("Ön bahçe mesafesi (m)"),
  sideSetback: z.number().nullable().describe("Yan bahçe mesafesi (m); iki yan farklıysa büyük olan"),
  rearSetback: z.number().nullable().describe("Arka bahçe mesafesi (m)"),
  roadWidth: z.number().nullable().describe("Cephe aldığı yolun genişliği (m)"),
  roadLevel: z.number().nullable().optional().describe("Kot belgesindeki / imar durumundaki mutlak kot (m, ör. 112.40: kot alınan nokta, tretuvar ya da kırmızı kot); yoksa null"),
  planNotes: z.array(z.string()).describe("Tasarımı etkileyen plan notları ve özel şartlar, kısa maddeler (ör. 'Bodrum katlar iskân edilemez', 'Çatı eğimi en çok %33')"),
  unreadable: z.array(z.string()).describe("Okunamayan ya da belgede bulunmayan, mimarın elle girmesi gereken alanlar"),
});
export type ZoningRead = z.infer<typeof ZoningReadSchema>;

export interface ZoningReadRequest {
  files: { mediaType: string; data: string }[];
}

/** Okunan değerleri projeye uygular (yalnız belgede bulunanlar; mevcut değerlerin üstüne yazar) */
export function applyZoningRead(p: Program, r: ZoningRead): Program {
  const site: Record<string, unknown> & Program["site"] = { ...p.site };
  const zoning: Record<string, unknown> & Program["zoning"] = { ...p.zoning };
  for (const k of ["il", "ilce", "mahalle", "pafta", "ada", "parsel"] as const) if (r[k]) site[k] = String(r[k]).trim();
  if (r.frontage && r.frontage > 3) site.width = r.frontage;
  if (r.depth && r.depth > 3) site.depth = r.depth;
  else if (r.parcelArea && r.frontage && r.frontage > 3) site.depth = Math.round((r.parcelArea / r.frontage) * 100) / 100;
  for (const k of ["taks", "kaks", "maxFloors", "hmax", "frontSetback", "sideSetback", "rearSetback"] as const) if (r[k] != null) zoning[k] = r[k];
  if (r.order) zoning.order = r.order;
  if (r.roadWidth && r.roadWidth > 1) {
    const edges = (p.site.edges?.length ? p.site.edges : [{ kind: "yol" as const }]).map((e) => ({ ...e }));
    edges[0] = { ...edges[0], roadWidth: r.roadWidth };
    site.edges = edges;
  }
  if (r.roadLevel != null && Number.isFinite(r.roadLevel)) site.roadLevel = r.roadLevel;
  if (r.planNotes?.length) zoning.planNotes = r.planNotes.slice(0, 30);
  return { ...p, site, zoning } as Program;
}
