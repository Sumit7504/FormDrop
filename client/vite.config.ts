import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const publicApiUrl = (
    env.VITE_PUBLIC_API_URL ??
    process.env.VITE_PUBLIC_API_URL ??
    ""
  ).trim();

  if (mode === "production") {
    if (!publicApiUrl) {
      throw new Error(
        "Missing VITE_PUBLIC_API_URL for production build. Set it before running npm run build."
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(publicApiUrl);
    } catch {
      throw new Error("VITE_PUBLIC_API_URL must be a valid http or https URL.");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("VITE_PUBLIC_API_URL must use http or https.");
    }
  }

  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        "/api": {
          target: "http://localhost:4000",
          changeOrigin: false,
        },
      },
    },
  };
});
