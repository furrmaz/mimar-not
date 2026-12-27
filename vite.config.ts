import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
process.env.VITE_APP_VERSION ??= pkg.version;

/**
 * Ana ekran uygulaması (PWA) için service worker: derlenen dosyaların listesiyle sw.js üretir.
 * Sürüm her derlemede değiştiği için eski önbellek yeni sürüm gelince silinir.
 * Yalnız web panelinde kaydedilir (src/pwa.ts); masaüstü ve Android'de dosya durur ama kullanılmaz.
 */
function serviceWorker(): Plugin {
  return {
    name: "planhane-sw",
    apply: "build",
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).filter((f) => /\.(js|css|woff2?|png|svg|webmanifest)$/.test(f) && !f.endsWith(".map"));
      const precache = ["./", ...files.map((f) => `./${f}`), "./manifest.webmanifest", "./icons/icon-192.png", "./icons/apple-touch-icon.png"];
      const tpl = readFileSync(new URL("./scripts/sw-template.js", import.meta.url), "utf8");
      const source = tpl
        .replace("__VERSION__", `${pkg.version}-${Date.now().toString(36)}`)
        .replace("__PRECACHE__", JSON.stringify([...new Set(precache)]));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  base: "./",
  server: { proxy: { "/api": "http://localhost:8787" } },
});
