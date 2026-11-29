// Pazarlama için müşteri bulma: Google Places API (New) metin araması, sektör + il (+ ilçe).
// Yalnız sunucuda çağrılır; anahtar yönetim panelinde (Ayarlar) saklanır, abonelere hiçbir şey gösterilmez.
import type { DB } from "./db";

export const PLACES_API = "https://places.googleapis.com/v1";

export const SECTORS = [
  "Mimarlık ofisi", "İç mimarlık ofisi", "İnşaat şirketi", "Müteahhit", "Kentsel dönüşüm firması",
  "Gayrimenkul geliştirme", "Emlak ofisi", "Yapı denetim firması", "Mühendislik proje ofisi",
  "Peyzaj mimarı", "Dekorasyon firması", "Mutfak ve mobilya tasarım", "Prefabrik ev", "Tadilat firması",
];

export const ILLER = [
  "Adana", "Adıyaman", "Afyonkarahisar", "Ağrı", "Aksaray", "Amasya", "Ankara", "Antalya", "Ardahan", "Artvin",
  "Aydın", "Balıkesir", "Bartın", "Batman", "Bayburt", "Bilecik", "Bingöl", "Bitlis", "Bolu", "Burdur",
  "Bursa", "Çanakkale", "Çankırı", "Çorum", "Denizli", "Diyarbakır", "Düzce", "Edirne", "Elazığ", "Erzincan",
  "Erzurum", "Eskişehir", "Gaziantep", "Giresun", "Gümüşhane", "Hakkâri", "Hatay", "Iğdır", "Isparta", "İstanbul",
  "İzmir", "Kahramanmaraş", "Karabük", "Karaman", "Kars", "Kastamonu", "Kayseri", "Kilis", "Kırıkkale", "Kırklareli",
  "Kırşehir", "Kocaeli", "Konya", "Kütahya", "Malatya", "Manisa", "Mardin", "Mersin", "Muğla", "Muş",
  "Nevşehir", "Niğde", "Ordu", "Osmaniye", "Rize", "Sakarya", "Samsun", "Şanlıurfa", "Siirt", "Sinop",
  "Sivas", "Şırnak", "Tekirdağ", "Tokat", "Trabzon", "Tunceli", "Uşak", "Van", "Yalova", "Yozgat", "Zonguldak",
];

export interface Lead {
  id: string;
  name: string;
  address: string;
  phone: string;
  intlPhone: string;
  website: string;
  rating: number | null;
  ratings: number;
  mapsUrl: string;
  type: string;
  status: string;
}

interface RawPlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  businessStatus?: string;
  primaryTypeDisplayName?: { text?: string };
}

const FIELDS = [
  "id", "displayName", "formattedAddress", "nationalPhoneNumber", "internationalPhoneNumber", "websiteUri",
  "rating", "userRatingCount", "googleMapsUri", "businessStatus", "primaryTypeDisplayName",
].map((f) => `places.${f}`).join(",") + ",nextPageToken";

/** Türkçe büyük/küçük harf ve şapka farkını yok sayan karşılaştırma */
export const norm = (s: string) => s.toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

export class PlacesError extends Error {}

/** Google hata yanıtını yöneticinin anlayacağı Türkçe mesaja çevirir */
function placesError(status: number, body: { error?: { message?: string; status?: string; details?: { reason?: string }[] } }): PlacesError {
  const m = body.error?.message ?? "";
  const reason = body.error?.details?.map((d) => d.reason).filter(Boolean).join(",") ?? "";
  if (/API_KEY_INVALID|API key not valid/i.test(m + reason)) return new PlacesError("Google Places anahtarı geçersiz.");
  if (/SERVICE_DISABLED|has not been used|is disabled/i.test(m + reason)) return new PlacesError("Bu anahtarın projesinde \"Places API (New)\" açık değil. Google Cloud → API'ler ve Hizmetler → Kitaplık'tan etkinleştirin.");
  if (/BILLING|billing/i.test(m + reason)) return new PlacesError("Google Cloud projesinde faturalandırma açık değil.");
  if (/API_KEY_.*_BLOCKED|referer|IP address/i.test(m + reason)) return new PlacesError("Anahtar kısıtlaması bu isteği engelliyor (sunucu IP'sine ya da Places API'ye izin verin).");
  if (status === 429) return new PlacesError("Google kotası doldu, biraz sonra yeniden deneyin.");
  return new PlacesError(`Google yanıtı: ${status}${m ? ` · ${m.slice(0, 200)}` : ""}`);
}

export interface SearchInput { sector: string; il: string; ilce?: string; max?: number; strict?: boolean }

export function buildQuery(i: SearchInput) {
  return [i.sector.trim(), i.ilce?.trim(), i.il.trim()].filter(Boolean).join(" ");
}

export function openPlaces(db: DB, opts: { key: () => string; fetch?: typeof fetch; api?: string }) {
  db.exec("CREATE TABLE IF NOT EXISTS places_log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, query TEXT NOT NULL, requests INTEGER NOT NULL, results INTEGER NOT NULL)");
  const f = () => opts.fetch ?? fetch;
  const api = () => opts.api ?? PLACES_API;
  // Aynı arama 24 saat içinde yeniden ücretlenmesin
  const cache = new Map<string, { at: number; leads: Lead[]; requests: number }>();
  const DAY = 86_400_000;

  async function page(key: string, body: Record<string, unknown>, mask: string) {
    const r = await f()(`${api()}/places:searchText`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": mask },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const j = (await r.json().catch(() => ({}))) as { places?: RawPlace[]; nextPageToken?: string; error?: { message?: string } };
    if (!r.ok) throw placesError(r.status, j);
    return j;
  }

  return {
    /** Anahtarı dener (yalnız kimlik alanı istenir: Google'da ücretsiz SKU) */
    async test(key: string) {
      if (!key) throw new PlacesError("Google Places anahtarı girilmemiş.");
      await page(key, { textQuery: "mimarlık ofisi Kocaeli", languageCode: "tr", regionCode: "TR", pageSize: 1 }, "places.id");
    },

    async search(i: SearchInput) {
      const key = opts.key();
      if (!key) throw new PlacesError("Google Places anahtarı girilmemiş. Ayarlar → Pazarlama bölümünden ekleyin.");
      if (!i.sector.trim() || !i.il.trim()) throw new PlacesError("Sektör ve il seçin.");
      const max = Math.min(60, Math.max(20, Math.round((i.max ?? 60) / 20) * 20));
      const query = buildQuery(i);
      const ck = `${norm(query)}|${max}`;
      const hit = cache.get(ck);
      let leads: Lead[], requests = 0, cached = false;
      if (hit && Date.now() - hit.at < DAY) { leads = hit.leads; cached = true; }
      else {
        leads = [];
        let token: string | undefined;
        do {
          const j = await page(key, { textQuery: query, languageCode: "tr", regionCode: "TR", pageSize: 20, ...(token ? { pageToken: token } : {}) }, FIELDS);
          requests++;
          for (const p of j.places ?? []) {
            if (!p.id) continue;
            leads.push({
              id: p.id, name: p.displayName?.text ?? "", address: p.formattedAddress ?? "",
              phone: p.nationalPhoneNumber ?? "", intlPhone: p.internationalPhoneNumber ?? "", website: p.websiteUri ?? "",
              rating: typeof p.rating === "number" ? p.rating : null, ratings: p.userRatingCount ?? 0,
              mapsUrl: p.googleMapsUri ?? "", type: p.primaryTypeDisplayName?.text ?? "", status: p.businessStatus ?? "",
            });
          }
          token = j.nextPageToken;
        } while (token && leads.length < max && requests < 3);
        cache.set(ck, { at: Date.now(), leads, requests });
        if (cache.size > 500) cache.clear();
        db.prepare("INSERT INTO places_log (at,query,requests,results) VALUES (?,?,?,?)").run(Date.now(), query.slice(0, 200), requests, leads.length);
      }
      // Kapanmış işletmeler ve (istenirse) başka ildeki sonuçlar elenir
      const il = norm(i.il), ilce = i.ilce ? norm(i.ilce) : "";
      const total = leads.length;
      const out = leads.filter((l) => l.status !== "CLOSED_PERMANENTLY" && (!i.strict || (norm(l.address).includes(il) && (!ilce || norm(l.address).includes(ilce)))));
      return { query, leads: out.slice(0, max), total, dropped: total - out.length, requests, cached };
    },

    /** Bu ayki istek sayısı (İstanbul saatiyle ay başı) */
    usage() {
      const tr = new Date(Date.now() + 3 * 3_600_000);
      const ms = Date.UTC(tr.getUTCFullYear(), tr.getUTCMonth(), 1) - 3 * 3_600_000;
      const r = db.prepare("SELECT COALESCE(SUM(requests),0) AS req, COUNT(*) AS searches, COALESCE(SUM(results),0) AS results FROM places_log WHERE at>=?").get(ms) as { req: number; searches: number; results: number };
      const recent = db.prepare("SELECT at,query,requests,results FROM places_log ORDER BY at DESC LIMIT 15").all();
      return { monthRequests: r.req, monthSearches: r.searches, monthResults: r.results, recent };
    },
  };
}
