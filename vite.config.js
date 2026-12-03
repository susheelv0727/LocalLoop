import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
// Generate a versioned app-shell worker from the actual build assets.
export default defineConfig({
  server: { proxy: { "/api": "http://localhost:3000" } },
  plugins: [
    {
      name: "offline-shell",
      apply: "build",
      generateBundle(_, bundle) {
        const files = [
          "/",
          "/index.html",
          ...Object.keys(bundle)
            .filter((x) => !x.endsWith(".map"))
            .map((x) => "/" + x),
        ];
        const version = Object.keys(bundle).join("|");
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: readFileSync("sw.template", "utf8")
            .replace("__FILES__", JSON.stringify(files))
            .replace("__VERSION__", JSON.stringify("social-" + version)),
        });
      },
    },
  ],
});
