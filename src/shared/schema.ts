import { z } from "zod";

// Claude'un mimarın notlarından çıkardığı "bina programı".
// Çizimler (plan, kesit, cephe, 3D) bu veriden deterministik olarak üretilir.

export const RoomType = z.enum([
  "salon",
  "mutfak",
  "yemek",
  "yatak",
  "ebeveyn",
  "cocuk",
  "banyo",
  "wc",
  "hol",
  "antre",
  "koridor",
  "calisma",
  "misafir",
  "depo",
  "kiler",
  "camasir",
  "giyinme",
  "garaj",
  "teknik",
  "ofis",
  "magaza",
  "balkon",
  "teras",
  "diger",
]);
export type RoomType = z.infer<typeof RoomType>;

export const Zone = z.enum(["gunduz", "gece", "servis", "sirkulasyon", "dis"]);
export type Zone = z.infer<typeof Zone>;

export const Material = z.enum(["siva_beyaz", "siva_krem", "siva_gri", "tas", "tugla", "ahsap", "beton"]);
export type Material = z.infer<typeof Material>;

export const RoomSchema = z.object({
  name: z.string().describe("Odanın Türkçe adı, ör. 'Ebeveyn Yatak Odası'"),
  type: RoomType,
  zone: Zone.describe(
    "gunduz: salon/mutfak/yemek/çalışma; gece: yatak odaları ve onlara ait banyolar; servis: wc, depo, kiler, çamaşır, teknik, garaj; sirkulasyon: hol/koridor/antre; dis: balkon/teras",
  ),
  area: z.number().describe("Net alan, metrekare"),
  note: z.string().describe("Müşterinin bu odayla ilgili isteği; yoksa boş metin"),
});
export type Room = z.infer<typeof RoomSchema> & { /** Apartmanda odanın ait olduğu daire (uygulama doldurur) */ unit?: string };

export const FloorSchema = z.object({
  level: z.number().describe("0 = zemin kat, 1 = birinci kat, -1 = bodrum"),
  name: z.string().describe("ör. 'Zemin Kat'"),
  rooms: z.array(RoomSchema),
});
export type Floor = Omit<z.infer<typeof FloorSchema>, "rooms"> & { rooms: Room[] };

export const UnitTypeSchema = z.object({
  name: z.string().describe("Daire tipinin adı, ör. '2+1 Tip A' ya da '4+1 Dubleks'"),
  duplex: z.boolean().describe("İki katlı (dubleks) daire ise true"),
  rooms: z
    .array(RoomSchema.extend({ upper: z.boolean().describe("Yalnız dubleks dairede, üst kattaki oda ise true; aksi halde false") }))
    .describe("Dairenin odaları: antre/hol, salon, mutfak, yatak odaları, banyo, wc, balkon. Kat holü, merdiven ve asansörü yazma"),
});
export type UnitType = z.infer<typeof UnitTypeSchema>;

export const BlockSchema = z.object({
  name: z.string().describe("Blok adı, ör. 'A Blok'"),
  sameAs: z.string().describe("Bu blok daha önce listelenen bir blokla birebir aynıysa onun adı (o zaman floors boş liste); değilse boş metin"),
  footprint: z.object({
    width: z.number().describe("Blok oturum genişliği, sokak cephesi boyunca (m)"),
    depth: z.number().describe("Blok oturum derinliği (m)"),
  }),
  floors: z.array(
    z.object({
      level: z.number().describe("-1 bodrum, 0 zemin, 1, 2..."),
      name: z.string().describe("ör. 'Normal Kat (1-3)' değil, her kat ayrı: '1. Kat'"),
      units: z.array(z.string()).describe("Bu kattaki her daire için daire tipinin adı (unitTypes.name), daire sayısı kadar; ör. ['2+1 Tip A','2+1 Tip A','3+1 Tip B','3+1 Tip B']. Dubleksin üst katı için ayrıca kat yazma"),
      rooms: z.array(RoomSchema).describe("Kattaki ortak/ticari mekânlar: giriş holü, dükkan, sığınak, kapalı otopark, teknik oda, depolar. Daire odalarını, kat holünü, merdiveni ve asansörü yazma; yoksa boş liste"),
    }),
  ),
});
export type Block = z.infer<typeof BlockSchema>;

const HEX = "#rrggbb biçiminde renk kodu";
export const FacadeSchema = z
  .object({
    wallColor: z.string().describe(`Ana cephe rengi, ${HEX}; referans görsel varsa görseldeki ana duvar rengi`),
    accentColor: z.string().describe(`Vurgu yüzeyi rengi (taş/ahşap/kaplama), ${HEX}`),
    frameColor: z.string().describe(`Pencere doğraması rengi, ${HEX} (antrasit #2e3033, beyaz #f2f2f0, ahşap #8a5a3a gibi)`),
    roofColor: z.string().describe(`Çatı örtüsü ya da parapet rengi, ${HEX}`),
    windowStyle: z.enum(["kare", "dikey", "serit", "boy"]).describe("kare: klasik kare/yatay pencere, dikey: dar uzun pencere, serit: yatay bant pencere, boy: yerden tavana cam"),
    accentPlacement: z.enum(["zemin", "dikey_serit", "kose", "cerceve", "yok"]).describe("Vurgu malzemesinin yeri: zemin kat, dikey şerit (merdiven/giriş aksında), bina köşeleri, pencere çerçeveleri ya da hiç"),
    balconyRail: z.enum(["cam", "metal", "dolu"]).describe("Balkon korkuluğu: cam, ince metal, dolu parapet"),
    shutters: z.boolean().describe("Pencere kepenkleri/panjur var mı (Akdeniz, klasik)"),
    cornice: z.boolean().describe("Saçak/kat silmesi gibi yatay bantlar var mı"),
    details: z
      .array(z.string())
      .describe("Cephe ayrıntıları; yalnız şunlardan seç (yoksa boş liste): pergola (bahçe tarafında ahşap pergola), gunes_kirici (büyük pencerelerin önünde dikey ahşap güneş kırıcı lameller), giris_cercevesi (girişi saran çıkıntılı çerçeve/portal), kutu_cerceve (üst kat kütlesini saran ince çerçeve; konsollu modern evlerde), cati_feneri (düz çatıda merdiven üstünde ışıklık)"),
  })
  .describe("Cephenin görsel dili: referans görsel varsa ondan birebir oku; yoksa üsluptan çıkar. 3D model ve gerçekçi render bunu kullanır");
export type Facade = z.infer<typeof FacadeSchema>;
export const FACADE_DETAILS = ["pergola", "gunes_kirici", "giris_cercevesi", "kutu_cerceve", "cati_feneri"] as const;
export type FacadeDetail = (typeof FACADE_DETAILS)[number];

export const MassingSchema = z
  .object({
    features: z
      .array(z.string())
      .describe(
        "Kütle artikülasyonu; yalnız şunlardan seç (birden çok olabilir, sade kutu için boş liste): on_konsol (zemin kat sokak cephesinde geri çekilir, üst kat konsol olarak taşar, altı giriş sundurması), arka_konsol (zemin kat bahçe tarafında geri çekilir, altı gölgeli kapalı teras), yan_konsol (zemin kat bir yandan geri çekilir, üst kat yana taşar; araç sundurması), ust_kat_teras (en üst kat bahçe tarafında geri çekilir, alt katın çatısı teras olur; düz çatı ister), kose_oyugu (bahçe köşesi bütün katlarda oyulur, L kütle + avlu; düz çatı ister), kaydirilmis_kutu (üst kat alt kata göre yana kayar: bir yanda konsol, öbür yanda teras), galeri (salonun üstünde döşeme açılır, çift yükseklikli salon), cekme_kat (yalnız apartmanda: en üst kat ön ve arkadan geri çekilir, teraslı çekme kat)",
      ),
    cantilever: z.number().describe("Konsol / kapalı çıkma derinliği (m); yönetmelik sınırı 1.5, tipik 1.2-1.5; arsa izin veriyorsa ve zemin kat geri çekiliyorsa 2.4'e kadar"),
    terraceDepth: z.number().describe("Kademeli teras derinliği (m), tipik 2.4-3.0"),
    notchDepth: z.number().describe("Köşe oyuğu derinliği (m), tipik 2.4-3.5"),
    rationale: z.string().describe("Kütle kararının 1 cümlelik gerekçesi (üslup, manzara, güneş, giriş, imar)"),
  })
  .describe("Binanın kütle biçimi: modern/çağdaş üslupta girintili-çıkıntılı kütle; geleneksel/klasik üslupta ya da müşteri sade kutu istiyorsa boş liste. Uygulama planı, kesiti, cepheyi ve 3D'yi buna göre oyar");
export type Massing = z.infer<typeof MassingSchema>;

/** İç mekân üslupları (ayrıntılar geometry/interior.ts INTERIOR_STYLES) */
export const INTERIOR_STYLE_IDS = ["dogal", "modern", "japandi", "iskandinav", "klasik", "endustriyel", "akdeniz", "turk"] as const;

export const ProgramSchema = z.object({
  projectName: z.string(),
  clientName: z.string().describe("Müşteri adı; notlarda yoksa boş metin"),
  buildingType: z.string().describe("ör. 'Müstakil konut', 'Dubleks villa', 'Ofis'"),
  summary: z.string().describe("Müşteri isteklerinin 2-4 cümlelik Türkçe özeti"),
  style: z.string().describe("Mimari üslup / malzeme tercihi; yoksa 'Belirtilmedi'"),
  interiorStyle: z
    .enum(INTERIOR_STYLE_IDS)
    .nullable()
    .optional()
    .describe("İç mekân üslubu (mobilya, renk ve malzeme paleti): dogal = sıcak doğal ahşap, modern = modern minimal, japandi, iskandinav, klasik = çağdaş klasik / neoklasik, endustriyel, akdeniz = Akdeniz / Ege, turk = çağdaş Türk (ceviz, kilim, bakır, çini). Notlarda dekorasyon / iç mekân tercihi yoksa dış üsluba en uygun olanı seç"),
  site: z.object({
    width: z.number().describe("Arsa cephe genişliği (m)"),
    depth: z.number().describe("Arsa derinliği (m)"),
    orientation: z.string().describe("Cephe yönü / manzara, ör. 'Güney cephe bahçeye bakıyor'"),
    slope: z.number().nullable().optional().describe("Arsa eğimi (%), sokaktan arkaya doğru: arka taraf yükseliyorsa artı, alçalıyorsa eksi; düz ya da bilinmiyorsa 0"),
    lotBelowRoad: z.number().nullable().optional().describe("Arsa zemini yol (sokak) kotunun kaç metre altında: arsa yoldan aşağıdaysa / çukurdaysa / kazılıp boşaltılmışsa artı (ör. 'arsa yolun 5 m altında' → 5); yolla aynı kottaysa ya da bilinmiyorsa 0"),
    il: z.string().nullable().optional().describe("Arsanın ili (ör. 'Kocaeli'); notlarda ya da imar belgesinde yoksa null"),
    ilce: z.string().nullable().optional().describe("Arsanın ilçesi; yoksa null"),
    mahalle: z.string().nullable().optional().describe("Mahalle; yoksa null"),
    pafta: z.string().nullable().optional().describe("Tapu / imar paftası no; yoksa null"),
    ada: z.string().nullable().optional().describe("Ada no; yoksa null"),
    parsel: z.string().nullable().optional().describe("Parsel no; yoksa null"),
    projectCode: z.string().nullable().optional().describe("İdarenin verdiği proje kodu (Dijital Proje Yönetmeliği EK-1); bilinmiyorsa null"),
    polygon: z.array(z.object({ x: z.number(), y: z.number() })).nullable().optional().describe("Parsel köşe noktaları (m; x sokak boyunca, y sokaktan arkaya, ilk kenar sokak). Dikdörtgen parselde ya da bilinmiyorsa null"),
    edges: z.array(z.object({ kind: z.enum(["yol", "komsu", "kamusal"]), roadWidth: z.number().nullable().optional() })).nullable().optional().describe("Parsel kenarlarının tipi (polygon sırasıyla; dikdörtgende ön, sağ, arka, sol): yol, komşu parsel ya da park/yeşil alan. Bilinmiyorsa null"),
    roadLevel: z.number().nullable().optional().describe("Kot alınan yolun mutlak kotu (m, ör. 112.40; imar durumu / kot belgesinden). Bilinmiyorsa null"),
    climateZone: z.number().nullable().optional().describe("TS 825 iklim bölgesi (1–6); bilinmiyorsa null (ilden bulunur)"),
  }),
  zoning: z.object({
    taks: z.number().nullable().describe("İmar durumundaki TAKS (taban alanı katsayısı); notlarda yoksa null"),
    kaks: z.number().nullable().describe("KAKS / emsal; notlarda yoksa null"),
    maxFloors: z.number().nullable().describe("İzin verilen azami kat adedi; yoksa null"),
    hmax: z.number().nullable().describe("Azami bina yüksekliği (m); yoksa null"),
    frontSetback: z.number().nullable().describe("Ön bahçe çekme mesafesi (m); yoksa null"),
    sideSetback: z.number().nullable().describe("Yan bahçe çekme mesafesi (m); yoksa null"),
    rearSetback: z.number().nullable().describe("Arka bahçe çekme mesafesi (m); yoksa null"),
    regulation: z.enum(["paiy", "istanbul", "ankara", "izmir"]).nullable().optional().describe("Uygulanacak imar yönetmeliği: İstanbul, Ankara ve İzmir'de ilin kendi imar yönetmeliği (istanbul / ankara / izmir), diğer illerde Planlı Alanlar İmar Yönetmeliği (paiy); il bilinmiyorsa null"),
    order: z.string().nullable().optional().describe("Yapı nizamı (ayrık, bitişik, blok); imar belgesinde yoksa null"),
    planNotes: z.array(z.string()).nullable().optional().describe("İmar durumu belgesindeki tasarımı etkileyen plan notları (kısa maddeler); yoksa null"),
  }),
  footprint: z.object({
    width: z.number().describe("Bina oturum genişliği, sokak cephesi boyunca (m)"),
    depth: z.number().describe("Bina oturum derinliği (m)"),
  }),
  floorHeight: z.number().describe("Döşemeden döşemeye kat yüksekliği (m), tipik 3.0"),
  roof: z.enum(["duz", "besik", "kirma"]).describe("duz: düz çatı/teras, besik: beşik çatı, kırma: kırma çatı"),
  materials: z
    .object({
      wall: Material.describe("Ana cephe malzemesi"),
      accent: Material.describe("İkinci cephe malzemesi: zemin kat, vurgu duvarı ya da baca"),
      roof: z.enum(["kiremit", "koyu_metal", "acik_gri"]).describe("Çatı örtüsü (düz çatıda parapet/teras rengi)"),
      glazing: z.enum(["az", "orta", "genis"]).describe("Cephede cam oranı: modern/minimal üslupta genis, geleneksel taş evde az"),
    })
    .describe("Üsluptan (ve varsa referans görsellerden) çıkarılan cephe malzemeleri; 3D ve cephe çizimleri bunu kullanır"),
  facade: FacadeSchema,
  massing: MassingSchema,
  floors: z.array(FloorSchema),
  adjacencies: z
    .array(
      z.object({
        a: z.string().describe("Birinci odanın adı (floors içindeki name ile birebir aynı)"),
        b: z.string().describe("İkinci odanın adı (aynı katta)"),
        relation: z.enum(["bitisik", "uzak"]).describe("bitisik: duvar komşusu olsun; uzak: yan yana gelmesin"),
        reason: z.string().describe("Kısa gerekçe, ör. 'Mutfaktan kilere doğrudan geçiş'"),
      }),
    )
    .describe("Notlardan çıkan ya da işlev gereği önemli oda komşulukları (aynı kattaki odalar arasında)"),
  unitTypes: z.array(UnitTypeSchema).describe("Apartman, site ya da çok bloklu projede daire tipleri. Müstakil konut/villa/ofiste boş liste"),
  blocks: z
    .array(BlockSchema)
    .describe("Apartman ya da çok bloklu projede bloklar (tek apartman da bir bloktur). Müstakil konutta boş liste. Bloklar varsa üstteki floors boş liste olur, footprint ilk bloğun oturumudur"),
  blockSpacing: z.number().nullable().describe("Bloklar arası istenen asgari mesafe (m); notlarda yoksa null"),
  requirements: z
    .array(
      z.object({
        text: z.string().describe("Müşterinin ya da mimarın tek bir isteği, kısa (ör. 'Mutfak salona açık olsun', 'Her dairede ebeveyn banyosu'), ya da yönetmelik gereği olması gereken bir şey"),
        source: z.enum(["not", "form", "gorsel", "yonetmelik"]).describe("not: notlarda geçiyor, form: mimarın formu, gorsel: ekteki görselden, yonetmelik: yönetmelik/işlev gereği zorunlu"),
        status: z.enum(["karsilandi", "kismen", "karsilanmadi"]).describe("Programda karşılandı mı"),
        how: z.string().describe("Programda nasıl karşılandığı ya da neden karşılanamadığı, 1 cümle"),
      }),
    )
    .describe("Notlardaki, formdaki ve görsellerdeki TÜM istekler tek tek (hiçbirini atlama) + yönetmelik/işlev gereği olması gerekenler; her biri için programda karşılanma durumu"),
  imageReadings: z.array(z.string()).describe("Ekteki her görsel için sırayla: görselin ne olduğu (cephe referansı, plan eskizi, el yazısı not, imar durumu, kroki vb.) ve ondan programa ne aldığın, 1-2 cümle. Görsel yoksa boş liste"),
  assumptions: z.array(z.string()).describe("Notlarda olmayan, senin yaptığın varsayımlar"),
  openQuestions: z.array(z.string()).describe("Mimarın müşteriye sorması gereken netleşmemiş konular"),
});
/** Mimarın uygulamada yaptığı yerleşim tercihleri (Claude üretmez, proje dosyasında saklanır). */
export interface DesignOptions {
  /** 0: gündüz sokak tarafında, 1: gündüz bahçe tarafında, 2: oda sırası ters */
  variant?: number;
  /** Ön bant derinliği (m), sürükleyerek ayarlanır */
  frontDepth?: number;
  /** "<kat>-<bant>" → sütun sınırlarının x koordinatları */
  cols?: Record<string, number[]>;
  /** Plan aramasının seçtiği iç ayarlar (tek bant, döndürme, oda taşımaları...): mimar sütun / bant düzenlediğinde
   *  aynı plan üzerinden devam edilsin diye saklanır */
  planKnobs?: { single?: boolean; rotate?: boolean; noEnd?: boolean; shareBias?: number; moves?: Record<number, string[]>; flipBands?: Record<number, ("front" | "back")[]> };
  /** Mimarın seçtiği kütle biçimi (programdakini geçersiz kılar) */
  massing?: Massing;
  /** Arsa eğimi (%), sokaktan arkaya: artı yükselir, eksi alçalır (programdakini geçersiz kılar) */
  slope?: number;
  /** Arsa zemini yol kotunun kaç metre altında (programdakini geçersiz kılar) */
  lotBelowRoad?: number;
  /** Bahçeye havuz ekle (programda havuz yoksa bile) */
  pool?: boolean;
  /** Son uygulanan üslup paketi */
  stylePack?: string;
  /** Mimarın seçtiği iç mekân üslubu (programdakini geçersiz kılar) */
  interiorStyle?: string;
  /** Güneş ayarı: bahçe (arka) cephesinin baktığı yön, ay (1-12), saat */
  sun?: { facing?: "G" | "K" | "D" | "B"; month?: number; hour?: number };
  /** İç mekân: "<blok>:<kat>" → elle düzenlenmiş mobilya listesi (sig: oda düzeninin imzası; odalar değişince geçersiz) */
  furniture?: Record<string, { sig: string; items: { id?: string; kind: string; x: number; y: number; w: number; h: number; height: number; facing: "n" | "s" | "e" | "w" }[] }>;
  /** Profesyonel paneldeki CAD çizimi: "<blok>:<kat>" → çizim öğeleri. exploded: otomatik plan çizime açıldı
   *  (paftada ve DXF'te otomatik plan yerine bu çizim kullanılır); değilse öğeler otomatik planın üstüne eklenir. */
  cad?: Record<string, CadSheet>;
  /** CAD katmanları (ad, renk, açık/kapalı, kilit) */
  cadLayers?: CadLayer[];
}

export type V2 = [number, number];
interface CadBase { id: string; layer: string }
export type CadOpenKind = "door" | "window" | "balconyDoor" | "passage" | "entrance";
/** CAD öğeleri dünya koordinatında (m): x sağa, y bahçeye (plan yukarı). Açılar derece, saat yönü tersine. */
export type CadEnt = CadBase & (
  | { type: "line"; a: V2; b: V2 }
  | { type: "pline"; pts: V2[]; closed?: boolean }
  | { type: "circle"; c: V2; r: number }
  | { type: "arc"; c: V2; r: number; a0: number; a1: number }
  | { type: "text"; p: V2; h: number; s: string; rot?: number }
  /** Hizalı ölçü: off, a→b yönünün soluna doğru ölçü çizgisi uzaklığı */
  | { type: "dim"; a: V2; b: V2; off: number }
  /** Duvar: eksen a→b, kalınlık t; üstündeki kapı/pencere duvarı otomatik keser */
  | { type: "wall"; a: V2; b: V2; t: number }
  /** Kapı / pencere: merkez c, genişlik w, duvar yönü ang, duvar kalınlığı t; swing açılma yönü (duvarın solu +1), hand menteşe tarafı (-1 başta, +1 sonda) */
  | { type: "open"; kind: CadOpenKind; c: V2; w: number; ang: number; t: number; swing: 1 | -1; hand: 1 | -1 }
  | { type: "hatch"; pts: V2[]; pat: "solid" | "ansi31" | "ansi37" }
);
export interface CadSheet { exploded?: boolean; sig?: string; ents: CadEnt[] }
export interface CadLayer { name: string; color: string; visible?: boolean; locked?: boolean }
export type Requirement = z.infer<typeof ProgramSchema>["requirements"][number];
export type Program = Omit<z.infer<typeof ProgramSchema>, "floors" | "unitTypes" | "blocks" | "blockSpacing" | "facade" | "requirements" | "imageReadings" | "massing"> & {
  /** Eski proje dosyalarında yoktur (sade kutu) */
  massing?: Massing;
  /** Eski proje dosyalarında yoktur */
  facade?: Facade;
  requirements?: Requirement[];
  imageReadings?: string[];
  blockSpacing?: number | null;
  floors: Floor[];
  /** Eski proje dosyalarında yoktur */
  unitTypes?: UnitType[];
  blocks?: Block[];
  design?: DesignOptions;
  /** Çok bloklu projede bu görünümün ait olduğu blok (uygulama doldurur) */
  blockIndex?: number;
};
export type Materials = z.infer<typeof ProgramSchema>["materials"];
export const DEFAULT_MATERIALS: Materials = { wall: "siva_krem", accent: "tas", roof: "kiremit", glazing: "orta" };
export type Adjacency = z.infer<typeof ProgramSchema>["adjacencies"][number];

// ---------------------------------------------------------------- API ŞEMASI
// Yapılandırılmış çıktı grameri büyük enum'larla (oda tipi × 3 oda listesi) API sınırını aşıyor.
// Claude'a giden şemada oda tipi ve bölgesi serbest metindir; yanıt normalizeProgram ile doğrulanır.
const ROOM_TYPE_TEXT = `Oda tipi; yalnız şunlardan biri: ${RoomType.options.join(", ")}`;
const ZONE_TEXT = "Bölge; yalnız şunlardan biri: gunduz (salon/mutfak/yemek/çalışma), gece (yatak odaları ve banyoları), servis (wc, depo, kiler, çamaşır, teknik, garaj), sirkulasyon (hol/koridor/antre), dis (balkon/teras)";
const RoomWire = RoomSchema.extend({ type: z.string().describe(ROOM_TYPE_TEXT), zone: z.string().describe(ZONE_TEXT) });
const blockFloor = BlockSchema.shape.floors.element;
export const ProgramWireSchema = ProgramSchema.extend({
  floors: z.array(FloorSchema.extend({ rooms: z.array(RoomWire) })),
  unitTypes: z.array(UnitTypeSchema.extend({ rooms: z.array(RoomWire.extend({ upper: z.boolean().describe("Dubleks dairede üst kattaki oda ise true; aksi halde false") })) })).describe(ProgramSchema.shape.unitTypes.description ?? ""),
  blocks: z.array(BlockSchema.extend({ floors: z.array(blockFloor.extend({ rooms: z.array(RoomWire).describe(blockFloor.shape.rooms.description ?? "") })) })).describe(ProgramSchema.shape.blocks.description ?? ""),
});
export type ProgramWire = z.infer<typeof ProgramWireSchema>;

const TYPE_ZONE: Partial<Record<RoomType, Zone>> = {
  salon: "gunduz", mutfak: "gunduz", yemek: "gunduz", calisma: "gunduz", ofis: "gunduz", magaza: "gunduz",
  yatak: "gece", ebeveyn: "gece", cocuk: "gece", misafir: "gece", banyo: "gece", giyinme: "gece",
  wc: "servis", depo: "servis", kiler: "servis", camasir: "servis", garaj: "servis", teknik: "servis", diger: "servis",
  hol: "sirkulasyon", antre: "sirkulasyon", koridor: "sirkulasyon", balkon: "dis", teras: "dis",
};
const asciiTr = (v: unknown) => String(v ?? "").toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/ç/g, "c").replace(/ş/g, "s").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ö/g, "o").replace(/â/g, "a").trim();
/** Serbest metinden oda tipi tahmini (ör. "Yatak Odası", "Tuvalet", "Amerikan mutfak"); sıra önemlidir. */
const TYPE_HINTS: [RegExp, RoomType][] = [
  [/spor salonu|fitness|sinema|hobi|oyun odasi|toplanti salonu|dugun salonu|sergi salonu|siginak/, "diger"],
  [/ebeveyn|master/, "ebeveyn"], [/giyinme|vestiyer odasi|walk.?in/, "giyinme"], [/cocuk|bebek|genc odasi/, "cocuk"], [/misafir odasi|misafir yatak/, "misafir"],
  [/yatak|uyku/, "yatak"], [/banyo|dus\b|dus odasi/, "banyo"], [/\bwc\b|tuvalet|lavabo/, "wc"], [/mutfak|kitchen/, "mutfak"], [/yemek/, "yemek"],
  [/salon|oturma|yasam alani|living/, "salon"], [/calisma|kutuphane|study/, "calisma"], [/kiler/, "kiler"], [/camasir/, "camasir"],
  [/garaj|kapali otopark/, "garaj"], [/teknik|kazan|jenerator|hidrofor/, "teknik"], [/depo|ardiye/, "depo"], [/antre|giris holu|giris|vestiyer/, "antre"],
  [/koridor/, "koridor"], [/\bhol\b|hole|sahanlik/, "hol"], [/balkon/, "balkon"], [/teras|veranda/, "teras"], [/ofis|buro|toplanti|yonetici/, "ofis"],
  [/dukkan|magaza|market|showroom|isyeri/, "magaza"],
];
export function guessRoomType(text: string): RoomType | null {
  const t = asciiTr(text);
  for (const [re, type] of TYPE_HINTS) if (re.test(t)) return type;
  return null;
}
function fixRoom<T extends { name: string; type: string; zone: string }>(r: T): T & { type: RoomType; zone: Zone } {
  const t = asciiTr(r.type);
  // Bilinmeyen tip: önce tip metninden, sonra oda adından tahmin et (ör. type "Yatak Odası" → yatak)
  const type = (RoomType.options as string[]).includes(t) ? (t as RoomType) : guessRoomType(t) ?? guessRoomType(r.name) ?? "diger";
  const z = asciiTr(r.zone).replace(/[\s-]+/g, "_");
  const zone = (Zone.options as string[]).includes(z) ? (z as Zone) : z === "dis_mekan" ? "dis" : TYPE_ZONE[type] ?? "servis";
  return { ...r, type, zone };
}
/** Claude'un serbest metin oda tiplerini şemadaki değerlere çevirir. */
const hex = (c: string | undefined, d: string) => {
  const m = /#?([0-9a-f]{6}|[0-9a-f]{3})\b/i.exec(String(c ?? ""));
  if (!m) return d;
  const h = m[1].length === 3 ? m[1].split("").map((x) => x + x).join("") : m[1];
  return `#${h.toLowerCase()}`;
};
/** Cephe renklerini doğrular; eksikse malzemeden varsayılan üretir. */
export function normalizeFacade(f: Partial<Facade> | undefined, m: Materials = DEFAULT_MATERIALS): Facade {
  const WALL: Record<string, string> = { siva_beyaz: "#f3f1ec", siva_krem: "#efe6d6", siva_gri: "#c9c7c2", tas: "#cbbfa8", tugla: "#a65e42", ahsap: "#9a6a43", beton: "#b5b3ae" };
  return {
    wallColor: hex(f?.wallColor, WALL[m.wall] ?? "#efe6d6"),
    accentColor: hex(f?.accentColor, WALL[m.accent] ?? "#cbbfa8"),
    frameColor: hex(f?.frameColor, "#2e3033"),
    roofColor: hex(f?.roofColor, m.roof === "kiremit" ? "#9a4f35" : m.roof === "koyu_metal" ? "#3a3d40" : "#9a9d9f"),
    windowStyle: (["kare", "dikey", "serit", "boy"] as const).includes(f?.windowStyle as "kare") ? f!.windowStyle! : m.glazing === "genis" ? "boy" : "kare",
    accentPlacement: (["zemin", "dikey_serit", "kose", "cerceve", "yok"] as const).includes(f?.accentPlacement as "zemin") ? f!.accentPlacement! : "zemin",
    balconyRail: (["cam", "metal", "dolu"] as const).includes(f?.balconyRail as "cam") ? f!.balconyRail! : "metal",
    shutters: Boolean(f?.shutters),
    cornice: Boolean(f?.cornice),
    details: Array.from(new Set((Array.isArray(f?.details) ? f!.details! : []).map((d) => String(d).toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ö/g, "o").replace(/[\s-]+/g, "_").trim()).filter((d) => FACADE_DETAILS.includes(d as FacadeDetail)))),
  };
}
const MASS_KEYS = ["on_konsol", "arka_konsol", "yan_konsol", "kaydirilmis_kutu", "ust_kat_teras", "kose_oyugu", "galeri", "cekme_kat"];
/** Kütle özelliklerini doğrular (bilinmeyenleri atar). */
export function normalizeMassing(m: Partial<Massing> | undefined): Massing {
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : d);
  const norm = (t: string) => String(t).toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ğ/g, "g").replace(/ç/g, "c").replace(/[\s-]+/g, "_").trim();
  return {
    features: Array.from(new Set((Array.isArray(m?.features) ? m!.features : []).map(norm).filter((f) => MASS_KEYS.includes(f)))),
    cantilever: Math.min(3, num(m?.cantilever, 1.5)),
    terraceDepth: Math.min(4.5, num(m?.terraceDepth, 2.6)),
    notchDepth: Math.min(4.5, num(m?.notchDepth, 2.6)),
    rationale: String(m?.rationale ?? ""),
  };
}
export function normalizeProgram(w: ProgramWire): Program {
  return {
    ...w,
    massing: normalizeMassing(w.massing),
    facade: normalizeFacade(w.facade, w.materials),
    floors: w.floors.map((f) => ({ ...f, rooms: f.rooms.map(fixRoom) })),
    unitTypes: w.unitTypes.map((u) => ({ ...u, rooms: u.rooms.map(fixRoom) })),
    blocks: w.blocks.map((b) => ({ ...b, floors: b.floors.map((f) => ({ ...f, rooms: f.rooms.map(fixRoom) })) })),
  };
}

/** Geçerli arsa eğimi (oran; 0,10 = %10). Sokaktan arkaya doğru artı yükselir. */
export function siteSlope(p: { site?: { slope?: number | null }; design?: { slope?: number } | null }): number {
  const v = Number(p.design?.slope ?? p.site?.slope ?? 0);
  return Number.isFinite(v) ? Math.max(-30, Math.min(30, v)) / 100 : 0;
}

/** Arsa zemininin yol kotundan aşağıda kalan yüksekliği (m, 0-15). 0: arsa yolla aynı kotta. */
export function lotBelowRoad(p: { site?: { lotBelowRoad?: number | null }; design?: { lotBelowRoad?: number } | null }): number {
  const v = Number(p.design?.lotBelowRoad ?? p.site?.lotBelowRoad ?? 0);
  return Number.isFinite(v) ? Math.round(Math.max(0, Math.min(15, v)) * 100) / 100 : 0;
}
