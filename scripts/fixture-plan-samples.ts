// Plan kalitesi örnek programları (render-plans.ts ve test-plan-quality.ts kullanır).
import type { Program } from "../src/shared/schema";
import { SAMPLE_PROGRAM } from "../src/sample";
import { VILLA_PROGRAM } from "./fixture-villa-yol-alti";

const room = (name: string, type: string, zone: string, area: number, note = "") => ({ name, type, zone, area, note }) as Program["floors"][number]["rooms"][number];
const base = (name: string, w: number, d: number, roof: Program["roof"], floors: Program["floors"]): Program => ({
  projectName: name, clientName: "", buildingType: "Müstakil konut", summary: "", style: "Modern",
  site: { width: w + 8, depth: d + 12, orientation: "" },
  zoning: { taks: null, kaks: null, maxFloors: null, hmax: null, frontSetback: 5, sideSetback: 3, rearSetback: 3 },
  footprint: { width: w, depth: d }, floorHeight: 3, roof,
  materials: { wall: "siva_beyaz", accent: "ahsap", roof: "kiremit", glazing: "genis" },
  floors, adjacencies: [], requirements: [], assumptions: [], openQuestions: [],
} as Program);

/** Tek katlı 3+1 (≈ 130 m²) */
export const TEK_KAT: Program = base("Tek katlı 3+1", 14, 9.5, "kirma", [
  { level: 0, name: "Zemin Kat", rooms: [
    room("Antre", "antre", "sirkulasyon", 5), room("Salon", "salon", "gunduz", 30), room("Mutfak", "mutfak", "gunduz", 13),
    room("Ebeveyn Yatak Odası", "ebeveyn", "gece", 15), room("Ebeveyn Banyosu", "banyo", "gece", 4.5),
    room("Yatak Odası", "yatak", "gece", 12), room("Çocuk Odası", "cocuk", "gece", 11), room("Banyo", "banyo", "gece", 5.5),
    room("Misafir WC", "wc", "servis", 2.2), room("Hol", "hol", "sirkulasyon", 10), room("Balkon", "balkon", "dis", 8)] },
]);

/** Dar ve derin parselde iki katlı ev (bantlar 8 m'yi aşıyor) */
export const DERIN: Program = base("Derin iki katlı", 9, 15, "duz", [
  { level: 0, name: "Zemin Kat", rooms: [
    room("Antre", "antre", "sirkulasyon", 6), room("Salon", "salon", "gunduz", 32), room("Yemek", "yemek", "gunduz", 14), room("Mutfak", "mutfak", "gunduz", 14),
    room("Misafir WC", "wc", "servis", 2.5), room("Kiler", "kiler", "servis", 3), room("Misafir Odası", "misafir", "gunduz", 12), room("Hol", "hol", "sirkulasyon", 10)] },
  { level: 1, name: "1. Kat", rooms: [
    room("Ebeveyn Yatak Odası", "ebeveyn", "gece", 18), room("Giyinme", "giyinme", "gece", 6), room("Ebeveyn Banyosu", "banyo", "gece", 6),
    room("Çocuk Odası 1", "cocuk", "gece", 13), room("Çocuk Odası 2", "cocuk", "gece", 13), room("Banyo", "banyo", "gece", 6),
    room("Çamaşır", "camasir", "servis", 4), room("Kat Holü", "hol", "sirkulasyon", 10), room("Balkon", "balkon", "dis", 8)] },
]);

export const SAMPLES: { key: string; program: Program }[] = [
  { key: "yilmaz", program: SAMPLE_PROGRAM },
  { key: "tekkat", program: TEK_KAT },
  { key: "derin", program: DERIN },
  { key: "villa", program: VILLA_PROGRAM },
];
