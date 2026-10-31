import type { NextConfig } from "next";
import withPWAInit from "@ducanh2912/next-pwa";
import path from "path";
import { readFileSync } from "fs";

const withPWA = withPWAInit({
  dest: "public",
  // Retiro del Service Worker (2026-10-31): el precache de workbox guardaba el
  // HTML y los chunks con hash de un build; tras cada deploy Safari/iOS podía
  // quedar con un SW activo desactualizado y recusros estáticos inválidos,
  // produciendo el «Application error» al cargar. public/sw.js se reemplazó por
  // un script que se desregistra a sí mismo y limpia los caches de un navegador
  // que aún tenga el SW anterior registrado.
  disable: true,
  navigateFallbackDenylist: [/^\/preview-static/, /^\/preview-app/],
  extendDefaultRuntimeCaching: true,
  workboxOptions: {
    runtimeCaching: [
      {
        // Private chat/history and auth must never enter the PWA runtime cache.
        urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith("/api/"),
        handler: "NetworkOnly",
      },
      {
        // Preview proxy paths — never cache, always hit the gateway proxy
        urlPattern: ({ url }: { url: URL }) =>
          /^\/(preview-static|preview-app)(\/.*)?$/.test(url.pathname),
        handler: "NetworkOnly",
      },
    ],
  },
});

const isDev = process.env.NODE_ENV === "development";

/** Monorepo root (…/bit-office) — same `version` as shipped gateway bundles this `out/` */
const repoRoot = path.resolve(__dirname, "../..");
let appVersion = "0.0.0";
try {
  const raw = readFileSync(path.join(repoRoot, "package.json"), "utf8");
  appVersion = (JSON.parse(raw) as { version?: string }).version ?? appVersion;
} catch {
  /* keep default */
}

const nextConfig: NextConfig = {
  turbopack: {
    root: repoRoot,
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
    NEXT_PUBLIC_APP_BUILD_TIME: new Date().toISOString(),
  },
  devIndicators: false,
  reactStrictMode: true,
  transpilePackages: ["@office/shared"],
  output: isDev ? undefined : "export",
  ...(isDev && {
    headers: async () => [
      {
        source: "/(.*)",
        headers: [
          { key: "Cache-Control", value: "no-store, must-revalidate" },
        ],
      },
    ],
  }),
};

export default withPWA(nextConfig);
