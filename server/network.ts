import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ServerOptions } from "node:https";

export type NetworkEnv = Record<string, string | undefined>;

/** Explicit certificate paths win; generated local TLS is enabled after setup unless disabled. */
export function tlsOptions(env: NetworkEnv, localDir?: string): (ServerOptions & { cert: Buffer; key: Buffer }) | undefined {
  let cert = env.OMZIG_TLS_CERT?.trim();
  let key = env.OMZIG_TLS_KEY?.trim();
  if (!cert && !key && localDir && env.OMZIG_TLS_LOCAL !== "off") {
    const generatedCert = join(localDir, "server.pem");
    const generatedKey = join(localDir, "server-key.pem");
    if (existsSync(generatedCert) || existsSync(generatedKey)) {
      cert = generatedCert;
      key = generatedKey;
    }
  }
  if (!cert && !key) return undefined;
  if (!cert || !key) throw new Error("Set both OMZIG_TLS_CERT and OMZIG_TLS_KEY.");
  return { cert: readFileSync(cert), key: readFileSync(key), minVersion: "TLSv1.2" };
}

/** Optional canonical join origin, especially useful when a reverse proxy terminates TLS. */
export function publicOrigin(env: NetworkEnv): string | undefined {
  const value = env.OMZIG_PUBLIC_ORIGIN?.trim();
  if (!value) return undefined;
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("OMZIG_PUBLIC_ORIGIN must be an HTTP(S) origin without a path or credentials.");
  }
  return url.origin;
}

/** Browsers send Origin; native test clients may omit it. Never trust forwarded headers here. */
export function allowedSocketOrigin(origin: string | undefined, host: string | undefined, configuredOrigin?: string): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol) || url.origin !== origin) return false;
    return url.origin === configuredOrigin || (!!host && url.host === new URL(url.protocol + "//" + host).host);
  } catch {
    return false;
  }
}

/** The client counts down locally. Ignore elapsed time alone, but retain paused time and all visible game changes. */
export function snapshotKey<T extends { endsIn: number | null; paused: boolean }>(view: T): string {
  const { endsIn, ...rest } = view;
  return JSON.stringify({ ...rest, ...(view.paused && { endsIn }) });
}

export const MAX_SOCKET_BACKLOG = 256 * 1024;
export const HEARTBEAT_MS = 25_000;
