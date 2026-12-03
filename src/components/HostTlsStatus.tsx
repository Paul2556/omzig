import { type TlsStatus, tlsWarnings } from "../../shared/tls-status.ts";
import { Icon } from "./Icon.tsx";

export function HostTlsStatus({ hostOrigin, join, status, configuredOrigin, unavailable, refresh }: {
  hostOrigin: string;
  join: string | null;
  status?: TlsStatus;
  configuredOrigin?: string;
  unavailable: boolean;
  refresh: () => void;
}) {
  const hostHttps = new URL(hostOrigin).protocol === "https:";
  const joinHttps = join ? new URL(join).protocol === "https:" : null;
  const cert = status?.certificate;
  const warnings = tlsWarnings(hostOrigin, join, status, configuredOrigin);
  const mode = status ? {
    automatic: "Automatic local HTTPS",
    manual: "Manual TLS certificate",
    disabled: "Automatic HTTPS disabled",
    "not-configured": "Local HTTPS not configured",
  }[status.mode] : unavailable ? "Setup status unavailable" : "Checking setup…";
  const certificateState = cert ? {
    valid: "Within validity period",
    expiring: "Expires soon",
    expired: "Expired",
    "not-yet-valid": "Not yet valid",
  }[cert.state] : "Not available";
  return (
    <section className="host-tls" aria-labelledby="host-tls-title">
      <div className="host-tls-head">
        <h2 id="host-tls-title"><Icon name="shield" size={20} /> Connection security</h2>
        <button type="button" className="btn btn-quiet btn-sm" onClick={refresh}>Refresh</button>
      </div>
      <dl className="host-tls-facts">
        <div><dt>Host connection</dt><dd className={hostHttps ? "host-tls-ok" : "host-tls-warn"}>{hostHttps ? "HTTPS · encrypted" : "HTTP · unencrypted"}</dd></div>
        <div><dt>Player join link</dt><dd className={joinHttps === true ? "host-tls-ok" : joinHttps === false ? "host-tls-warn" : ""}>{joinHttps === null ? "Checking…" : joinHttps ? "HTTPS / WSS" : "HTTP / WS"}</dd></div>
        <div><dt>Server setup</dt><dd>{mode}</dd></div>
        <div><dt>Omzig certificate</dt><dd className={cert && cert.state !== "valid" ? "host-tls-warn" : ""}>{certificateState}</dd></div>
        {cert && <div><dt>Certificate expires</dt><dd><time dateTime={cert.expiresAt}>{new Date(cert.expiresAt).toLocaleString()}</time>{cert.state !== "expired" && ` · ${cert.daysLeft} days left`}</dd></div>}
      </dl>
      {unavailable && <p className="muted" role="status">Could not refresh server details. Connection protocols shown above come from the browser and join link.</p>}
      {warnings.length > 0 && <ul className="host-tls-warnings">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
      {status?.mode === "automatic" && <p className="host-tls-help">Public CA certificate: <code>certs/local/root-ca.crt</code>. Only share the verified public certificate, never the private keys.</p>}
      <p className="host-tls-help">A protocol indicator is not proof that every device trusts the certificate. Check each browser for certificate warnings.</p>
    </section>
  );
}
