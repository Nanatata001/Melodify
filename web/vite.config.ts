import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, type Plugin } from "vite";

/** Emits an offline app-shell precache; audio transcription still requires the server. */
function precacheSw(): Plugin {
  return {
    name: "melodify-precache-sw",
    apply: "build",
    generateBundle(_, bundle) {
      const files = ["/", "/index.html", "/manifest.webmanifest", "/icons/icon-180.png", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png"];
      const excluded = new Set(["index.html", "config.json"]);
      for (const name of Object.keys(bundle)) {
        const clean = name.replace(/^\/+/, "");
        if (!excluded.has(clean)) files.push(`/${clean}`);
      }
      const version = createHash("sha256").update(files.sort().join("\n")).digest("hex").slice(0, 12);
      const source = readFileSync(new URL("./src/sw-template.js", import.meta.url), "utf8")
        .replace("__VERSION__", version)
        .replace("__PRECACHE__", JSON.stringify(files));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

/** The hosted app transcribes on the server; keep the 15 MB device model out of dist. */
function omitDeviceModel(): Plugin {
  return {
    name: "melodify-omit-device-model",
    apply: "build",
    closeBundle() {
      rmSync(fileURLToPath(new URL("./dist/models/nmp.onnx", import.meta.url)), { force: true });
    },
  };
}

/** Keep the API host allowlist exact when the frontend and worker are on separate origins. */
function configureApiCsp(apiBase: string): Plugin {
  let apiOrigin = "";
  if (apiBase) {
    const parsed = new URL(apiBase);
    const localHttp = parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if ((parsed.protocol !== "https:" && !localHttp) || parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== "/") {
      throw new Error("VITE_MELODIFY_API_BASE ต้องเป็น HTTPS origin เช่น https://api.example.org");
    }
    apiOrigin = parsed.origin;
  }
  return {
    name: "melodify-api-csp-origin",
    apply: "build",
    closeBundle() {
      const headers = fileURLToPath(new URL("./dist/_headers", import.meta.url));
      const contents = readFileSync(headers, "utf8");
      writeFileSync(headers, contents.replaceAll("__MELODIFY_API_ORIGIN__", apiOrigin), "utf8");
    },
  };
}

// The Python server serves web/dist as static files (docs/PLAN.md Q7).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "");
  return {
    plugins: [precacheSw(), omitDeviceModel(), configureApiCsp(env.VITE_MELODIFY_API_BASE ?? "")],
    build: { outDir: "dist", emptyOutDir: true },
    server: {
      host: "127.0.0.1",
      fs: { allow: [".."] }, // profiles/*.json live at the repo root
      proxy: { "/api": "http://127.0.0.1:8000" },
    },
  };
});
