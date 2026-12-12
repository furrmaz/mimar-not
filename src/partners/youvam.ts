// Youvam (Youvam × Ninova akıllı ev) yönlendirme bağlantıları. Her bağlantı UTM etiketleri ve mimarın Planhane
// referans kodunu (MN-0001 gibi) taşır; WhatsApp mesajında da kod yazılı olduğu için teklif talebi hangi mimardan
// geldiği bilinerek karşılanır (Youvam iş ortaklığı programı: mimara proje bedelinin %10'u).
import { SMART_PACKAGES, youvamSizeOption, type SmartDevice, type SmartPackage } from "../geometry/smarthome";

export const YOUVAM = {
  name: "Youvam",
  site: "https://www.youvam.com/",
  whatsapp: "905438826620",
  phone: "0543 882 66 20",
} as const;

function utm(content: string, ref?: string) {
  const q = new URLSearchParams({ utm_source: "planhane", utm_medium: "app", utm_campaign: content });
  if (ref) { q.set("utm_content", ref); q.set("ref", ref); }
  return q.toString();
}

/** Teklif formu (ana sayfa #iletisim) */
export const youvamQuoteUrl = (ref?: string) => `${YOUVAM.site}?${utm("akilli-ev-teklif", ref)}#iletisim`;
/** Ürün kataloğu */
export const youvamCatalogUrl = (ref?: string) => `${YOUVAM.site}urunler?${utm("akilli-ev-katalog", ref)}`;
/** Canlı demo */
export const youvamDemoUrl = (ref?: string) => `${YOUVAM.site}demo?${utm("akilli-ev-demo", ref)}`;
/** Mimar iş ortaklığı başvurusu */
export const youvamPartnerUrl = (ref?: string) => `${YOUVAM.site}partnerler?${utm("is-ortakligi", ref)}#basvuru`;

export interface QuoteInfo {
  project: string;
  office?: string;
  architect?: string;
  ref?: string;
  typology: string;
  areaPerHome: number;
  homes: number;
  typologies?: string[];
  packages: Set<SmartPackage>;
  totals: SmartDevice[];
}

/** WhatsApp teklif mesajı: referans kodu, konut bilgisi, seçili paketler ve cihaz listesi */
export function youvamQuoteMessage(q: QuoteInfo): string {
  const lines = [
    "Merhaba, Planhane üzerinden akıllı ev teklifi almak istiyorum.",
    q.ref ? `Mimar referans kodu: ${q.ref}${q.office ? ` (${q.office})` : q.architect ? ` (${q.architect})` : ""}` : "",
    `Proje: ${q.project}`,
    q.homes > 1
      ? `Konut: ${q.homes} daire (${(q.typologies?.length ? q.typologies : [q.typology]).join(", ")}), daire başına ortalama ${q.areaPerHome} m²`
      : `Konut: ${youvamSizeOption(q.typology, q.areaPerHome)}`,
    `Paketler: ${SMART_PACKAGES.filter((p) => q.packages.has(p.id)).map((p) => p.youvam).join(", ") || "-"}`,
    "Ön cihaz listesi (toplam):",
    ...q.totals.filter((d) => q.packages.has(d.pkg)).map((d) => `- ${d.count} × ${d.label}`),
  ].filter(Boolean);
  return lines.join("\n");
}

export const youvamWhatsappUrl = (q: QuoteInfo) => `https://wa.me/${YOUVAM.whatsapp}?text=${encodeURIComponent(youvamQuoteMessage(q))}`;
