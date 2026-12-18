// 20 gerçekçi mimar görüşme notu (Kocaeli ve çevresi) ve her biri için yapay zekânın çıkarması beklenen bina programı.
// Programlar API yanıtı (ProgramWire) biçimindedir ve Claude'un gerçekte yaptığı küçük hataları da içerir:
// büyük harfli / Türkçe karakterli oda tipleri ("Yatak Odası"), eksik bölge, metin olarak gelen alanlar ("12,5"),
// eksik facade / massing alanları. Test bunları üretim kodunun yolundan (finalizeWire) geçirir.
// Gerçek API ile çalıştırmak için: ANTHROPIC_API_KEY=... npm run test:notes -- --api

/* eslint-disable @typescript-eslint/no-explicit-any */
type Wire = Record<string, any>;

/** "Ad|tip|alan|bölge" → oda. Bölge yazılmazsa boş bırakılır (normalize tipten tamamlar). */
const rooms = (...specs: string[]) =>
  specs.map((s) => {
    const [name, type, area, zone] = s.split("|");
    return { name, type, zone: zone ?? "", area: /^[\d.]+$/.test(area) ? Number(area) : area, note: "" };
  });
const urooms = (...specs: string[]) =>
  specs.map((s) => {
    const up = s.endsWith("|^");
    const r = rooms(up ? s.slice(0, -2) : s)[0];
    return { ...r, upper: up };
  });
const Z = (o: Partial<Record<"taks" | "kaks" | "maxFloors" | "hmax" | "frontSetback" | "sideSetback" | "rearSetback", number | string | null>> = {}) => ({
  taks: null, kaks: null, maxFloors: null, hmax: null, frontSetback: null, sideSetback: null, rearSetback: null, ...o,
});
const base = (o: Wire): Wire => ({
  clientName: "", summary: "", style: "Belirtilmedi", interiorStyle: null,
  floorHeight: 3, roof: "besik",
  materials: { wall: "siva_krem", accent: "tas", roof: "kiremit", glazing: "orta" },
  adjacencies: [], unitTypes: [], blocks: [], blockSpacing: null,
  requirements: [], imageReadings: [], assumptions: [], openQuestions: [],
  ...o,
});
const floor = (level: number, name: string, rs: ReturnType<typeof rooms>) => ({ level, name, rooms: rs });
const bfloor = (level: number, name: string, units: string[], rs: ReturnType<typeof rooms> = []) => ({ level, name, units, rooms: rs });

export interface RealCase {
  id: string;
  title: string;
  notes: string;
  wire: Wire;
  /** Beklenen denetim sonuçları: bu kimlikli yönetmelik maddesi hata/uyarı vermeli (true) ya da vermemeli (false) */
  expect?: Record<string, boolean>;
}

const P21 = urooms("Antre|antre|5", "Salon|salon|26", "Mutfak|mutfak|9", "Hol|hol|5", "Ebeveyn Yatak Odası|ebeveyn|13", "Yatak Odası|yatak|10.5", "Banyo|banyo|5", "Balkon|balkon|6");
const P31 = urooms("Antre|antre|6", "Salon|salon|30", "Mutfak|mutfak|11", "Hol|hol|7", "Ebeveyn Yatak Odası|ebeveyn|14", "Ebeveyn Banyosu|banyo|4", "Yatak Odası 1|yatak|11", "Yatak Odası 2|cocuk|10.5", "Banyo|banyo|5", "Balkon|balkon|8");
const P11 = urooms("Antre|antre|3", "Salon + Açık Mutfak|salon|24", "Yatak Odası|yatak|11", "Banyo|banyo|4.5", "Balkon|balkon|4");

export const CASES: RealCase[] = [
  {
    id: "01-basiskele-emekli",
    title: "Başiskele, emekli çift, tek katlı",
    notes: `Hüseyin bey ve eşi emekli, Başiskele Yeniköy'de 22x30 arsa, deniz manzarası kuzeyde. tek katlı olsun merdiven istemiyorlar dizler kötü. 3+1, salon büyük 35 m2 civarı, mutfak kapalı ama yemek masası sığsın. ebeveyn banyolu. torunlar için bir oda + misafir odası. kiler şart. girişte rampa olsun eşi bastonla yürüyor. kapı genişlikleri geniş. bahçede sebze. araba 1 tane.`,
    wire: base({
      projectName: "Yeniköy Tek Katlı Konut", clientName: "Hüseyin Bey", buildingType: "Müstakil konut",
      summary: "Emekli çift için tek katlı, engelli erişimine uygun 3+1 konut.", style: "Geleneksel, sıcak", interiorStyle: "dogal",
      site: { width: 22, depth: 30, orientation: "Deniz manzarası kuzeyde", slope: 0, lotBelowRoad: 0 },
      zoning: Z({ frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 15.5, depth: 11 }, roof: "kirma",
      floors: [floor(0, "Zemin Kat", rooms("Antre|antre|6", "Salon|salon|35", "Mutfak|mutfak|14", "Kiler|kiler|3.5", "Ebeveyn Yatak Odası|ebeveyn|16", "Ebeveyn Banyosu|banyo|6", "Torun Odası|Çocuk|11", "Misafir Odası|misafir|11", "Banyo|banyo|5", "Hol|hol|10", "Veranda|teras|12", "Otopark|diger|12.5|dis"))],
      requirements: [{ text: "Girişte rampa", source: "not", status: "kismen", how: "Girişe rampa çizilmeli" }, { text: "Tek katlı, merdivensiz", source: "not", status: "karsilandi", how: "Bütün mekânlar zemin katta" }],
    }),
    expect: { "asansor-yok": false, "siginak-yok": false, "otopark": false, "kacis-ust": false },
  },
  {
    id: "02-izmit-dubleks-havuz",
    title: "İzmit, dubleks villa, havuz",
    notes: `Yahyakaptan'da 25 x 40 arsa hafif eğimli arkaya doğru yükseliyor. 4+1 dubleks. aşağıda salon yemek mutfak açık olsun amerikan mutfak + misafir odası + wc. yukarıda 3 yatak odası ebeveyn giyinme odalı banyolu, çocuklar 2 kişi ortak banyo. havuz 4x8. 2 araçlık otopark. modern düz çatı konsollu birşey istiyor. TAKS 0.25 KAKS 0.50 2 kat.`,
    wire: base({
      projectName: "Yahyakaptan Villa", buildingType: "Dubleks villa", style: "Modern, düz çatı, konsollu", interiorStyle: "modern",
      site: { width: 25, depth: 40, orientation: "", slope: 5, lotBelowRoad: 0 },
      zoning: Z({ taks: 0.25, kaks: 0.5, maxFloors: 2 }),
      footprint: { width: 13, depth: 10.5 }, roof: "duz",
      materials: { wall: "siva_beyaz", accent: "ahsap", roof: "acik_gri", glazing: "genis" },
      massing: { features: ["on_konsol"], cantilever: 1.5, terraceDepth: 2.6, notchDepth: 2.6, rationale: "Girişi vurgulamak için" },
      floors: [
        floor(0, "Zemin Kat", rooms("Antre|antre|6", "Salon|salon|38", "Açık Mutfak|mutfak|14", "Yemek|yemek|14", "Misafir Odası|misafir|12", "WC|wc|2.5", "Hol|hol|8", "Havuz|diger|32|dis", "Otopark (2 araç)|diger|25|dis")),
        floor(1, "1. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|18", "Giyinme|giyinme|6", "Ebeveyn Banyosu|banyo|6", "Çocuk Odası 1|cocuk|13", "Çocuk Odası 2|cocuk|13", "Banyo|banyo|6", "Kat Holü|hol|9", "Balkon|balkon|10")),
      ],
    }),
    expect: { "asansor-yok": false, "siginak-yok": false, "otopark": false },
  },
  {
    id: "03-golcuk-apartman-10-daire",
    title: "Gölcük, zemin + 4 kat apartman, 10 daire",
    notes: `Gölcük Değirmendere, kentsel dönüşüm. Müteahhit Selim bey. 20x28 parsel, TAKS 0.40 KAKS 2.00, 5 kat (zemin+4), Hmax 15.50. zeminde 2 dükkan cadde tarafı, arkada 1 daire. Normal katlarda kat başı 2 adet 3+1 (120 brüt). çatı katı yok. asansör olacak, otopark yerinde çözülemezse otopark bedeli. sığınak bodrumda mı olacak sordular.`,
    wire: base({
      projectName: "Değirmendere Konutları", clientName: "Selim Bey", buildingType: "Apartman (konut + ticaret)", roof: "duz",
      site: { width: 20, depth: 28, orientation: "Cadde önde" },
      zoning: Z({ taks: 0.4, kaks: 2, maxFloors: 5, hmax: 15.5, frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 14, depth: 13.5 }, floors: [],
      unitTypes: [{ name: "3+1 Tip A", duplex: false, rooms: P31 }, { name: "2+1 Tip B", duplex: false, rooms: P21 }],
      blocks: [{
        name: "A Blok", sameAs: "", footprint: { width: 14, depth: 13.5 },
        floors: [
          bfloor(0, "Zemin Kat", ["2+1 Tip B"], rooms("Dükkan 1|magaza|45", "Dükkan 2|magaza|40", "Giriş Holü|hol|12")),
          bfloor(1, "1. Kat", ["3+1 Tip A", "3+1 Tip A"]), bfloor(2, "2. Kat", ["3+1 Tip A", "3+1 Tip A"]),
          bfloor(3, "3. Kat", ["3+1 Tip A", "3+1 Tip A"]), bfloor(4, "4. Kat", ["3+1 Tip A", "3+1 Tip A"]),
        ],
      }],
    }),
    // 9 daire + 2 dükkân, toplam alan < 1500 m²: sığınak gerekmez; 5 kat: asansör zorunlu (var); imar sınırı aşılıyor
    expect: { "asansor-yok": false, "siginak-yok": false, "otopark": true, "imar": true },
  },
  {
    id: "04-kartepe-tas-ev",
    title: "Kartepe, taş dağ evi",
    notes: `kartepe maşukiye, 18x26 eğimli arsa (dik, arkaya doğru yükseliyor). taş ev olsun ahşap balkonlu, kırma çatı. şömineli salon. 2 kat. aşağıda salon mutfak wc, yukarıda 2 yatak odası 1 banyo. hafta sonu evi, bütçe sınırlı. kar yağıyor çatı dik olsun.`,
    wire: base({
      projectName: "Maşukiye Dağ Evi", buildingType: "Müstakil konut", style: "Yerel taş ev, ahşap balkon", interiorStyle: "dogal",
      site: { width: 18, depth: 26, orientation: "", slope: 20 },
      zoning: Z(), footprint: { width: 9, depth: 8 }, roof: "kirma",
      materials: { wall: "tas", accent: "ahsap", roof: "kiremit", glazing: "az" },
      floors: [
        floor(0, "Zemin Kat", rooms("Antre|antre|4", "Salon (şömineli)|salon|28", "Mutfak|mutfak|10", "WC|wc|2", "Hol|hol|6")),
        floor(1, "1. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|14", "Yatak Odası|Yatak Odası|11", "Banyo|banyo|5", "Hol|hol|6", "Ahşap Balkon|balkon|8")),
      ],
    }),
  },
  {
    id: "05-darica-24-daire",
    title: "Darıca, 6 katlı 24 daireli apartman",
    notes: `Darıca Bayramoğlu, müteahhit. 30x32 arsa, TAKS 0.35 Emsal 2.10, Hmax 21.50, 7 kat. bodrum otopark. zemin + 5 normal kat, her katta 4 daire 2+1 (90-95 net). yatırımcıya satılacak, 1+1 de olabilir ama 2+1 tercih. sığınak, kapıcı dairesi yok, yönetim odası olsun. otopark daire başı 1 olsun.`,
    wire: base({
      projectName: "Bayramoğlu Apartmanı", buildingType: "Apartman", roof: "duz",
      site: { width: 30, depth: 32, orientation: "" },
      zoning: Z({ taks: "0,35", kaks: 2.1, maxFloors: 7, hmax: 21.5, frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 22, depth: 16 }, floors: [],
      unitTypes: [{ name: "2+1 Tip A", duplex: false, rooms: P21 }],
      blocks: [{
        name: "A Blok", sameAs: "", footprint: { width: 22, depth: 16 },
        floors: [
          bfloor(-1, "Bodrum Kat", [], rooms("Kapalı Otopark|garaj|300", "Sığınak|depo|40", "Teknik Hacim|teknik|15")),
          bfloor(0, "Zemin Kat", ["2+1 Tip A", "2+1 Tip A", "2+1 Tip A"], rooms("Giriş Holü|hol|16", "Yönetim Odası|ofis|10")),
          ...[1, 2, 3, 4, 5].map((k) => bfloor(k, `${k}. Kat`, ["2+1 Tip A", "2+1 Tip A", "2+1 Tip A", "2+1 Tip A"])),
        ],
      }],
    }),
    expect: { "asansor-yok": false, "siginak-yok": false, "siginak-alan": true, "kacis-ust": false },
  },
  {
    id: "06-derince-yuksek",
    title: "Derince, 9 katlı kentsel dönüşüm",
    notes: `Derince merkez, eski 4 katlı bina yıkılacak, yerine 9 kat (zemin+8). 24x26 parsel, Hmax 28.50. kat başı 2 daire 3+1. Zemin katta da 2 daire. hak sahibi 8 kişi, kalanlar müteahhide. asansör 1 tane yeter diyorlar. otopark bodrumda 18 araç.`,
    wire: base({
      projectName: "Derince Dönüşüm", buildingType: "Apartman", roof: "duz",
      site: { width: 24, depth: 26, orientation: "" },
      zoning: Z({ hmax: 28.5, maxFloors: 9, frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 17, depth: 13 }, floors: [],
      unitTypes: [{ name: "3+1", duplex: false, rooms: P31 }],
      blocks: [{
        name: "Blok", sameAs: "", footprint: { width: 17, depth: 13 },
        floors: [
          bfloor(-1, "Bodrum Kat", [], rooms("Kapalı Otopark (18 araç)|garaj|420", "Teknik|teknik|12")),
          ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => bfloor(k, k ? `${k}. Kat` : "Zemin Kat", ["3+1", "3+1"], k ? [] : rooms("Giriş Holü|hol|14"))),
        ],
      }],
    }),
    // 27 m yapı yüksekliği: 21,50 m'yi aşıyor → motor ikinci (korunumlu) kaçış merdivenini çizer; 18 daire → sığınak gerekir
    expect: { "kacis-ust": false, "siginak-yok": true },
  },
  {
    id: "07-gebze-ofis",
    title: "Gebze, 3 katlı ofis binası",
    notes: `gebze OSB yanında firma merkez ofisi. 3 kat. zeminde resepsiyon + toplantı salonu 40 m2 + showroom 80. üst katlarda açık ofis 120 m2, 2 yönetici odası, mutfak, wc'ler kadın erkek ayrı. düz çatı, cam cephe. 25x35 arsa.`,
    wire: base({
      projectName: "Gebze Merkez Ofis", buildingType: "Ofis", roof: "duz", style: "Modern cam cephe",
      site: { width: 25, depth: 35, orientation: "" }, zoning: Z(),
      footprint: { width: 17, depth: 13 },
      materials: { wall: "siva_gri", accent: "beton", roof: "acik_gri", glazing: "genis" },
      floors: [
        floor(0, "Zemin Kat", rooms("Resepsiyon|antre|20", "Showroom|magaza|80", "Toplantı Salonu|ofis|40", "WC Kadın|wc|4", "WC Erkek|wc|4", "Hol|hol|18")),
        floor(1, "1. Kat", rooms("Açık Ofis|ofis|120", "Yönetici Odası 1|ofis|16", "Yönetici Odası 2|ofis|16", "Çay Ocağı|mutfak|8", "WC Kadın|wc|4", "WC Erkek|wc|4", "Koridor|koridor|20")),
        floor(2, "2. Kat", rooms("Açık Ofis|ofis|120", "Yönetici Odası|ofis|20", "Arşiv|depo|12", "Çay Ocağı|mutfak|8", "WC Kadın|wc|4", "WC Erkek|wc|4", "Koridor|koridor|20")),
      ],
    }),
  },
  {
    id: "08-yol-alti-villa",
    title: "Kocaeli, yol kotu altında 3 katlı villa",
    notes: `Arsa yoldan 3 metre aşağıda, 16x40. 3 katlı biri yolun altında. alt katta sinema odası + spor + misafir odası banyolu. girişte salon mutfak, üstte 3 yatak odası. bodrumun önü açık bahçeye çıksın.`,
    wire: base({
      projectName: "Yol Altı Villa", buildingType: "Müstakil konut", roof: "duz", style: "Modern",
      site: { width: 16, depth: 40, orientation: "", lotBelowRoad: 3 },
      zoning: Z({ frontSetback: 5, sideSetback: 3 }), footprint: { width: 10, depth: 13 },
      floors: [
        floor(-1, "Bodrum Kat", rooms("Sinema Odası|diger|20|gunduz", "Spor Salonu|diger|18|gunduz", "Misafir Odası|misafir|12", "Misafir Banyosu|banyo|5", "Teknik|teknik|6", "Hol|hol|8")),
        floor(0, "Zemin Kat", rooms("Antre|antre|6", "Salon|salon|34", "Mutfak|mutfak|14", "Yemek|yemek|12", "WC|wc|2.5", "Hol|hol|8")),
        floor(1, "1. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|16", "Ebeveyn Banyosu|banyo|5", "Yatak Odası 1|yatak|12", "Yatak Odası 2|yatak|12", "Banyo|banyo|5", "Hol|hol|8", "Balkon|balkon|8")),
      ],
    }),
    expect: { "asansor-yok": false, "kacis-ust": false },
  },
  {
    id: "09-kandira-yazlik",
    title: "Kandıra, küçük yazlık",
    notes: `Kerpe'de yazlık. 2+1 yeter, 70-75 m2. salon mutfak bir arada. geniş veranda. 15x25 arsa. düşük bütçe.`,
    wire: base({
      projectName: "Kerpe Yazlık", buildingType: "Müstakil konut",
      site: { width: 15, depth: 25, orientation: "" }, zoning: Z(),
      footprint: { width: 10, depth: 8 }, roof: "besik", interiorStyle: "akdeniz",
      floors: [floor(0, "Zemin Kat", rooms("Salon + Açık Mutfak|salon|30", "Ebeveyn Yatak Odası|ebeveyn|12", "Yatak Odası|yatak|10", "Banyo|banyo|5", "Hol|hol|5", "Veranda|teras|18"))],
    }),
  },
  {
    id: "10-dikte-ev-ofis",
    title: "Sesli dikte, ev + çalışma ofisi",
    notes: `şey müşteri avukat evden çalışıyor müşteri kabul ediyor o yüzden ayrı girişli bir büro odası olsun bekleme ile birlikte yaklaşık 25 metre kare iki kat ev dört artı bir salonda şömine eşi yemek yapmayı seviyor mutfak geniş olsun ada tezgah kiler çocuklar üç tane biri bebek arsa yirmi otuz beş`,
    wire: base({
      projectName: "Avukat Evi", buildingType: "Müstakil konut",
      site: { width: 20, depth: 35, orientation: "" }, zoning: Z(), footprint: { width: 12.5, depth: 10.5 },
      floors: [
        floor(0, "Zemin Kat", rooms("Antre|antre|6", "Büro|calisma|17", "Bekleme|antre|8", "Salon|salon|32", "Mutfak|mutfak|18", "Kiler|kiler|3", "WC|WC|2.5", "Hol|hol|8")),
        floor(1, "1. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|16", "Ebeveyn Banyosu|banyo|5", "Çocuk Odası 1|cocuk|11", "Çocuk Odası 2|cocuk|11", "Bebek Odası|cocuk|9", "Banyo|banyo|5", "Çamaşır|camasir|3", "Hol|hol|9")),
      ],
    }),
  },
  {
    id: "11-kisa-not",
    title: "Çok kısa not",
    notes: `3+1 villa 2 kat havuz olsun`,
    wire: base({
      projectName: "Villa", buildingType: "Müstakil konut",
      site: { width: 24, depth: 36, orientation: "" }, zoning: Z(), footprint: { width: 11, depth: 9.5 },
      floors: [
        floor(0, "Zemin Kat", rooms("Antre|antre|5", "Salon|salon|32", "Mutfak|mutfak|12", "WC|wc|2", "Hol|hol|6", "Havuz|diger|32|dis", "Otopark|diger|12.5|dis")),
        floor(1, "1. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|15", "Ebeveyn Banyosu|banyo|4.5", "Yatak Odası 1|yatak|12", "Yatak Odası 2|yatak|11", "Banyo|banyo|5", "Hol|hol|7")),
      ],
    }),
  },
  {
    id: "12-izmit-8-daire",
    title: "İzmit, zemin + 3 kat, 8 daire",
    notes: `Yenişehir'de 18x24 parsel. 4 kat (zemin+3). her katta iki 2+1. TAKS 0.40, KAKS 1.60. asansör pahalı, koymasak olur mu dedi.`,
    wire: base({
      projectName: "Yenişehir Apartmanı", buildingType: "Apartman", roof: "kirma",
      site: { width: 18, depth: 24, orientation: "" },
      zoning: Z({ taks: 0.4, kaks: 1.6, maxFloors: 4, frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 12, depth: 12 }, floors: [],
      unitTypes: [{ name: "2+1", duplex: false, rooms: P21 }],
      blocks: [{ name: "Blok", sameAs: "", footprint: { width: 12, depth: 12 }, floors: [0, 1, 2, 3].map((k) => bfloor(k, k ? `${k}. Kat` : "Zemin Kat", ["2+1", "2+1"])) }],
    }),
    // 4 kat → asansör zorunlu; 8 daire → sığınak gerekmez
    expect: { "asansor-yok": false, "siginak-yok": false },
  },
  {
    id: "13-imar-asimi",
    title: "Küçük arsada büyük istek (imar aşımı)",
    notes: `Körfez'de 14x20 arsa, TAKS 0.30, KAKS 0.60, 2 kat. müşteri 5+1 istiyor, her odada banyo, salon 45 m2.`,
    wire: base({
      projectName: "Körfez Konut", buildingType: "Müstakil konut",
      site: { width: 14, depth: 20, orientation: "" },
      zoning: Z({ taks: 0.3, kaks: 0.6, maxFloors: 2, frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 11, depth: 12 },
      floors: [
        floor(0, "Zemin Kat", rooms("Antre|antre|5", "Salon|salon|45", "Mutfak|mutfak|14", "Misafir Odası|misafir|12", "Misafir Banyosu|banyo|4", "WC|wc|2", "Hol|hol|8")),
        floor(1, "1. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|15", "Ebeveyn Banyosu|banyo|5", "Yatak Odası 1|yatak|11", "Banyo 1|banyo|4", "Yatak Odası 2|yatak|11", "Banyo 2|banyo|4", "Yatak Odası 3|yatak|10", "Banyo 3|banyo|4", "Hol|hol|10")),
      ],
      openQuestions: ["İstenen alanlar TAKS/KAKS sınırını aşıyor."],
    }),
    expect: { "imar": true },
  },
  {
    id: "14-kalabalik-aile-asansorlu",
    title: "Kalabalık aile, 3 katlı, asansör isteği",
    notes: `Kartepe Uzuntarla. 6+1 büyük aile, babaanne de kalacak (zemin katta odası, banyosu). 3 kat + bodrum. ev içi asansör istiyorlar. bodrumda garaj 2 araç. 30x40.`,
    wire: base({
      projectName: "Uzuntarla Aile Evi", buildingType: "Müstakil konut",
      site: { width: 30, depth: 40, orientation: "" }, zoning: Z(), footprint: { width: 14, depth: 11.5 },
      floors: [
        floor(-1, "Bodrum Kat", rooms("Garaj (2 araç)|garaj|36", "Teknik|teknik|8", "Depo|depo|10", "Çamaşır|camasir|6", "Hol|hol|8")),
        floor(0, "Zemin Kat", rooms("Antre|antre|7", "Salon|salon|40", "Mutfak|mutfak|16", "Yemek|yemek|16", "Babaanne Odası|yatak|14", "Babaanne Banyosu|banyo|5", "WC|wc|2.5", "Hol|hol|10")),
        floor(1, "1. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|18", "Giyinme|giyinme|5", "Ebeveyn Banyosu|banyo|6", "Yatak Odası 1|yatak|12", "Yatak Odası 2|yatak|12", "Banyo|banyo|6", "Hol|hol|10")),
        floor(2, "2. Kat", rooms("Yatak Odası 3|yatak|13", "Yatak Odası 4|yatak|13", "Çalışma|calisma|10", "Banyo|banyo|6", "Hol|hol|8", "Teras|teras|20")),
      ],
      requirements: [{ text: "Ev içi asansör", source: "not", status: "karsilanmadi", how: "Uygulama müstakil konutta asansör çizmiyor" }],
    }),
    // tek bağımsız bölümlü konut: asansör zorunlu değil
    expect: { "asansor-yok": false },
  },
  {
    id: "15-sira-ev-dar-parsel",
    title: "Dar parselde 3 katlı sıra ev",
    notes: `Karamürsel çarşı içi, 7.5 m cepheli 22 m derin parsel, bitişik nizam. 3 kat: zeminde küçük dükkan (kira), üstte 2 kat dubleks ev 3+1.`,
    wire: base({
      projectName: "Karamürsel Sıra Ev", buildingType: "Konut + dükkan",
      site: { width: 7.5, depth: 22, orientation: "" }, zoning: Z({ frontSetback: 0, sideSetback: 0, rearSetback: 3 }),
      footprint: { width: 7.5, depth: 12 }, roof: "besik",
      floors: [
        floor(0, "Zemin Kat", rooms("Dükkan|magaza|50", "Konut Girişi|antre|8", "WC|wc|2")),
        floor(1, "1. Kat", rooms("Salon|salon|30", "Mutfak|mutfak|12", "WC|wc|2", "Hol|hol|6", "Balkon|balkon|5")),
        floor(2, "2. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|14", "Yatak Odası 1|yatak|10", "Yatak Odası 2|yatak|10", "Banyo|banyo|5", "Hol|hol|6")),
      ],
    }),
  },
  {
    id: "16-dubleks-cati",
    title: "Apartman, üst katlar dubleks",
    notes: `İzmit Kuruçeşme, zemin + 4 kat, her katta 2 adet 3+1, en üstte iki dubleks 4+1 çatı teraslı. 20x26 arsa, TAKS 0.35, KAKS 1.75.`,
    wire: base({
      projectName: "Kuruçeşme Konutları", buildingType: "Apartman", roof: "duz",
      site: { width: 20, depth: 26, orientation: "" },
      zoning: Z({ taks: 0.35, kaks: 1.75, maxFloors: 5, frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 14, depth: 12.5 }, floors: [],
      unitTypes: [
        { name: "3+1", duplex: false, rooms: P31 },
        { name: "4+1 Dubleks", duplex: true, rooms: urooms("Antre|antre|6", "Salon|salon|34", "Mutfak|mutfak|13", "Hol|hol|6", "WC|wc|2", "Balkon|balkon|8", "Ebeveyn Yatak Odası|ebeveyn|16|^", "Ebeveyn Banyosu|banyo|5|^", "Yatak Odası 1|yatak|12|^", "Yatak Odası 2|yatak|11|^", "Yatak Odası 3|yatak|10|^", "Banyo|banyo|5|^", "Üst Hol|hol|7|^", "Teras|teras|25|^") },
      ],
      blocks: [{ name: "Blok", sameAs: "", footprint: { width: 14, depth: 12.5 }, floors: [0, 1, 2, 3].map((k) => bfloor(k, k ? `${k}. Kat` : "Zemin Kat", ["3+1", "3+1"])).concat([bfloor(4, "4. Kat", ["4+1 Dubleks", "4+1 Dubleks"])]) }],
    }),
  },
  {
    id: "17-yazim-hatali",
    title: "Yazım hatalı, kısaltmalı not",
    notes: `slon 35 m2 olcak mutfk amerikan, 2 yatk odası + ebv. 1 bnyo 1 wc. tek kat. gney bahçe. 20x30`,
    wire: base({
      projectName: "Tek Katlı Ev", buildingType: "Müstakil konut",
      site: { width: 20, depth: 30, orientation: "Bahçe güneyde" }, zoning: Z(), footprint: { width: 13, depth: 10 },
      floors: [floor(0, "Zemin Kat", rooms("Antre|antre|5", "Salon|Salon|35|Gündüz", "Açık Mutfak|Mutfak|12|Gündüz", "Ebeveyn Yatak Odası|Ebeveyn|14|Gece", "Yatak Odası 1|yatak odası|11|Gece", "Yatak Odası 2|yatak odası|10|Gece", "Banyo|Banyo|5.5", "WC|Tuvalet|2", "Hol|Hol|8", "Otopark|diger|12.5|Dış"))],
    }),
  },
  {
    id: "18-site-iki-blok",
    title: "İki bloklu site, 7 kat",
    notes: `Gebze Mustafapaşa 40x55 parsel. 2 blok, her biri zemin + 6 kat, kat başı 4 daire (2 adet 2+1, 2 adet 1+1). Hmax 21.50. bodrum ortak otopark. bloklar arası 12 m.`,
    wire: base({
      projectName: "Mustafapaşa Sitesi", buildingType: "Çok bloklu konut sitesi", roof: "duz",
      site: { width: 40, depth: 55, orientation: "" },
      zoning: Z({ hmax: 21.5, maxFloors: 7, frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 20, depth: 14 }, floors: [], blockSpacing: 12,
      unitTypes: [{ name: "2+1", duplex: false, rooms: P21 }, { name: "1+1", duplex: false, rooms: P11 }],
      blocks: [
        { name: "A Blok", sameAs: "", footprint: { width: 20, depth: 14 }, floors: [bfloor(-1, "Bodrum Kat", [], rooms("Kapalı Otopark|garaj|260", "Sığınak|depo|60"))].concat([0, 1, 2, 3, 4, 5, 6].map((k) => bfloor(k, k ? `${k}. Kat` : "Zemin Kat", ["2+1", "1+1", "1+1", "2+1"]))) },
        { name: "B Blok", sameAs: "A Blok", footprint: { width: 20, depth: 14 }, floors: [] },
      ],
    }),
    // 24 m: ikinci kaçış merdiveni çizilir
    expect: { "siginak-yok": false, "kacis-ust": false },
  },
  {
    id: "19-ticari-konut",
    title: "Zemin market + 3 kat konut",
    notes: `İzmit Alikahya, cadde üstü 16x30 arsa. zeminde market (150 m2 civarı). üst 3 katta kat başı 2 adet 2+1. çatı kırma.`,
    wire: base({
      projectName: "Alikahya Ticari Konut", buildingType: "Konut + ticaret", roof: "kirma",
      site: { width: 16, depth: 30, orientation: "" }, zoning: Z({ frontSetback: 5, sideSetback: 3, rearSetback: 3 }),
      footprint: { width: 10, depth: 15 }, floors: [],
      unitTypes: [{ name: "2+1", duplex: false, rooms: P21 }],
      blocks: [{ name: "Blok", sameAs: "", footprint: { width: 10, depth: 15 }, floors: [bfloor(0, "Zemin Kat", [], rooms("Market|magaza|120", "Depo|depo|10", "Giriş Holü|hol|8"))].concat([1, 2, 3].map((k) => bfloor(k, `${k}. Kat`, ["2+1", "2+1"]))) }],
    }),
    expect: { "asansor-yok": false },
  },
  {
    id: "20-bahce-katli-japandi",
    title: "Japandi iç mekânlı modern ev",
    notes: `Bahçecik. genç çift, 1 çocuk. 2 kat. iç mekân japon tarzı sade doğal keten ahşap. çalışma odası ikisi de evden çalışıyor (2 masa). arka bahçede pergola. salon çift yükseklikli olsun. 20x32 arsa güneye bakıyor arka bahçe.`,
    wire: base({
      projectName: "Bahçecik Evi", buildingType: "Müstakil konut", roof: "duz", interiorStyle: "japandi", style: "Modern sade",
      site: { width: 20, depth: 32, orientation: "Arka bahçe güneye bakıyor" }, zoning: Z(), footprint: { width: 11.5, depth: 9.5 },
      materials: { wall: "siva_beyaz", accent: "ahsap", roof: "acik_gri", glazing: "genis" },
      facade: { details: ["pergola"] },
      massing: { features: ["galeri"], cantilever: 1.5, terraceDepth: 2.6, notchDepth: 2.6, rationale: "Çift yükseklikli salon isteği" },
      floors: [
        floor(0, "Zemin Kat", rooms("Antre|antre|5", "Salon|salon|34", "Açık Mutfak|mutfak|12", "Çalışma Odası (2 masa)|calisma|12", "WC|wc|2", "Hol|hol|6")),
        floor(1, "1. Kat", rooms("Ebeveyn Yatak Odası|ebeveyn|15", "Ebeveyn Banyosu|banyo|5", "Çocuk Odası|cocuk|12", "Banyo|banyo|5", "Hol|hol|8")),
      ],
    }),
  },
];
