import { createServer } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { resolve } from "node:path";
import express from "express";
import { createApp } from "./app.ts";
import { openDb } from "./db.ts";
import { lanAddresses } from "./lan.ts";
import { publicOrigin, tlsOptions } from "./network.ts";
import { tlsStatusProvider } from "./tls-status.ts";

const root = resolve(import.meta.dirname, "..");
const port = Number(process.env.PORT ?? 3000);
const production = process.env.NODE_ENV === "production";
const tls = tlsOptions(process.env, resolve(root, "certs/local"));
const origin = publicOrigin(process.env);
const scheme = tls ? "https" : "http";
const host = process.env.OMZIG_BIND_HOST?.trim() || "0.0.0.0";

const db = openDb(process.env.OMZIG_DB ? resolve(process.env.OMZIG_DB) : resolve(root, "data/omzig.db"));
const app = createApp({ db, env: process.env, now: () => new Date(), tlsStatus: tlsStatusProvider(process.env, tls?.cert) });
const httpServer = tls ? createSecureServer(tls, app) : createServer(app);
// Reuse TCP/TLS connections for successive quiz and deck requests.
httpServer.keepAliveTimeout = 15_000;
httpServer.headersTimeout = 30_000;
app.live.attach(httpServer);

if (production) {
  const dist = resolve(root, "dist");
  // Vite fingerprints production assets. Cache only that directory long-term.
  app.use("/assets", express.static(resolve(dist, "assets"), { immutable: true, maxAge: "1y" }));
  app.use(express.static(dist, { maxAge: 0 }));
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.set("Cache-Control", "no-cache");
    res.sendFile(resolve(dist, "index.html"));
  });
} else {
  const { createServer: createVite } = await import("vite");
  const vite = await createVite({
    root,
    server: { middlewareMode: true, hmr: { server: httpServer } },
    appType: "spa",
  });
  app.use(vite.middlewares);
}

httpServer.listen(port, host, () => {
  console.log(`Omzig is running.`);
  console.log(`  This computer: ${scheme}://localhost:${port}`);
  if (host === "0.0.0.0") for (const ip of lanAddresses()) console.log(`  Same Wi-Fi:     ${scheme}://${ip}:${port}`);
  if (origin) console.log(`  Shared origin: ${origin}`);
  if (!tls) console.warn("  HTTP is unencrypted. Use a trusted LAN, configure TLS, or bind to loopback behind HTTPS.");
});
