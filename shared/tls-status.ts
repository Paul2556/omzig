export type TlsMode = "automatic" | "manual" | "disabled" | "not-configured";
export type CertificateStatus = {
  validFrom: string;
  expiresAt: string;
  state: "valid" | "expiring" | "expired" | "not-yet-valid";
  daysLeft: number;
  hosts: { hostname: string; covered: boolean }[];
};
export type TlsStatus = { mode: TlsMode; certificate: CertificateStatus | null };
export type LanStatus = { addresses: string[]; publicOrigin?: string; tls?: TlsStatus };

export function certificateState(from: number, until: number, now: number): Pick<CertificateStatus, "state" | "daysLeft"> {
  const daysLeft = Math.max(0, Math.ceil((until - now) / 86_400_000));
  const state = now >= until ? "expired" : now < from ? "not-yet-valid" : until - now <= 14 * 86_400_000 ? "expiring" : "valid";
  return { state, daysLeft };
}

/** The same URL drives both the QR code and its transport indicator. */
export function joinOrigin(current: string, addresses: string[], configured?: string): { origin: string; noWifi: boolean } {
  if (configured) return { origin: configured, noWifi: false };
  const url = new URL(current);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!local) return { origin: url.origin, noWifi: false };
  if (!addresses[0]) return { origin: url.origin, noWifi: true };
  url.hostname = addresses[0];
  return { origin: url.origin, noWifi: false };
}

export function tlsWarnings(hostOrigin: string, join: string | null, status?: TlsStatus, configuredOrigin?: string): string[] {
  const warnings: string[] = [];
  if (new URL(hostOrigin).protocol !== "https:") warnings.push("This host connection uses unencrypted HTTP. Do not enter private information on an untrusted network.");
  if (join && new URL(join).protocol !== "https:") warnings.push("Players' join link uses HTTP. Their game traffic is not encrypted.");
  if (!status) return warnings;
  if (status.mode === "not-configured") warnings.push("Local HTTPS has not been set up. Run nub run setup:https on the host computer, then restart Omzig.");
  if (status.mode === "disabled") warnings.push("Automatic local HTTPS is disabled. Check OMZIG_TLS_LOCAL in the host configuration.");
  if (status.mode === "automatic") warnings.push("Each device must trust the local root CA. Verify its fingerprint before installing it; never bypass certificate warnings.");
  const cert = status.certificate;
  if (cert?.state === "expired") warnings.push("Omzig's server certificate has expired.");
  if (cert?.state === "not-yet-valid") warnings.push("Omzig's server certificate is not yet valid. Check the host clock.");
  if (cert?.state === "expiring") warnings.push("Omzig's server certificate expires within 14 days.");
  if (cert && join && !configuredOrigin && new URL(join).protocol === "https:") {
    const hostname = new URL(join).hostname.replace(/^\[|\]$/g, "");
    if (cert.hosts.some((host) => host.hostname === hostname && !host.covered)) warnings.push("Omzig's certificate does not cover the join address.");
  }
  if (cert && status.mode === "automatic" && (cert.state !== "valid" || cert.hosts.some((host) => !host.covered))) warnings.push("Stop Omzig, rerun nub run setup:https, then restart to refresh the local certificate.");
  if (configuredOrigin && new URL(configuredOrigin).protocol === "https:") warnings.push("The configured public origin may use a reverse proxy. Omzig cannot verify that proxy's certificate or the phones' trust settings.");
  else if (!cert && (new URL(hostOrigin).protocol === "https:" || (join && new URL(join).protocol === "https:"))) warnings.push("HTTPS is being provided externally. Certificate expiration and trust are not visible to Omzig.");
  return warnings;
}
