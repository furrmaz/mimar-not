// Tarayıcıda PDF/A için gömülecek font ve renk profili (yalnızca PDF üretilirken yüklenir).
import regularUrl from "../assets/pdf/Inter_400Regular.ttf?url";
import boldUrl from "../assets/pdf/Inter_700Bold.ttf?url";
import iccUrl from "../assets/pdf/sRGB-v2-micro.icc?url";
import type { PdfAssets } from "./svgpdf";

let cache: Promise<PdfAssets> | null = null;
export function loadPdfAssets(): Promise<PdfAssets> {
  const get = async (u: string) => new Uint8Array(await (await fetch(u)).arrayBuffer());
  cache ??= Promise.all([get(regularUrl), get(boldUrl), get(iccUrl)]).then(([regular, bold, icc]) => ({ regular, bold, icc }));
  cache.catch(() => { cache = null; });
  return cache;
}
