import { X509Certificate } from "node:crypto";
import { isIP } from "node:net";
import { certificateState, type TlsMode, type TlsStatus } from "../shared/tls-status.ts";
import type { NetworkEnv } from "./network.ts";

/** Read the certificate actually loaded at startup, not a possibly newer file on disk. */
export function tlsStatusProvider(env: NetworkEnv, cert?: Buffer): (now: Date, hosts: string[]) => TlsStatus {
  const mode: TlsMode = cert
    ? (env.OMZIG_TLS_CERT?.trim() || env.OMZIG_TLS_KEY?.trim() ? "manual" : "automatic")
    : env.OMZIG_TLS_LOCAL === "off" ? "disabled" : "not-configured";
  const leaf = cert ? new X509Certificate(cert) : null;
  const from = leaf ? Date.parse(leaf.validFrom) : 0;
  const until = leaf ? Date.parse(leaf.validTo) : 0;
  return (now, hosts) => ({
    mode,
    certificate: leaf ? {
      validFrom: new Date(from).toISOString(),
      expiresAt: new Date(until).toISOString(),
      ...certificateState(from, until, now.getTime()),
      hosts: [...new Set(hosts.map((host) => host.replace(/^\[|\]$/g, "")))].filter(Boolean).map((hostname) => ({
        hostname,
        covered: !!(isIP(hostname) ? leaf.checkIP(hostname) : leaf.checkHost(hostname, { subject: "never" })),
      })),
    } : null,
  });
}
