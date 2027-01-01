import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { productionBuild } from "./features/production-build.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return {
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      proxy: {
        ...Object.fromEntries(['/api/audience','/api/popular'].map(route=>[route,{
          target:env.KIP_AUDIENCE_API_ORIGIN || 'http://127.0.0.1:5176',changeOrigin:true,
        }])),
        "/episode-markers": {
          target: "https://api.introdb.app", changeOrigin: true,
          rewrite: path => '/segments' + new URL(path, 'http://localhost').search,
        },
        "/api": {
          target: env.MOVIES_API_ORIGIN || "https://movies.go.altare.global",
          changeOrigin: true,
          secure: true,
        },
      },
    },
    build: { sourcemap: false },
    plugins: [react(), tailwindcss(), viteSingleFile(), productionBuild()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
  };
});
