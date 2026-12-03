<img src="assets/icon.png" width="84" height="76" alt="" style="image-rendering: pixelated">

# Omzig

Created in [T3 Code](https://t3.codes).

## Setup

1. `nub install`
2. Connect the AI: run `scripts/setup-deepseek.sh`. It walks you through making a DeepSeek account and key, checks the key, writes it to `.env`, sends one test request and restarts Omzig. To use Ollama instead, see `.env.example`.
3. Optional (recommended for LAN use): stop the server if running and run `node scripts/setup-https.mjs` (or `nub run setup:https`) to generate local HTTPS certificates. Requires Node 22+ and the OpenSSL executable on PATH. Follow the trust instructions below.
4. `nub run dev`, then open the address printed by the server. Phones on the same Wi-Fi use this computer's address.

## Network and HTTPS

HTTP is the default for simple local development and LAN setup. It is **not encrypted**: profile tokens, admin credentials and study data can be observed on an untrusted network. Do not expose the default HTTP service to the Internet.

### Automatic local HTTPS

Run `node scripts/setup-https.mjs` from the repository root. The setup creates a unique local CA and a 90-day server certificate covering localhost, loopback and all current IPv4 LAN addresses. Omzig detects the generated certificate/key on restart; no `.env` edits are needed. Rerun the command while Omzig is stopped if the host IP changes, a leaf file is missing, or the certificate has fewer than 14 days left. Valid existing certificates are reused; the same local CA is retained. Set `OMZIG_TLS_LOCAL=off` to opt out of generated TLS.

Trust the public `certs/local/root-ca.crt` **only on your own trusted devices** after verifying the SHA-256 fingerprint printed by the setup. Install it as a trusted root using the OS/browser certificate settings; on iOS, full trust must also be enabled under Certificate Trust Settings. Never bypass a warning or share either private key (`root-ca.key`, `server-key.pem`). The local CA key can issue certificates, so keep the generated directory private (POSIX key modes are restricted; on Windows use user-only ACLs). This command never installs a CA into any trust store automatically. Remove the CA from trusted devices if you stop using it or suspect key compromise. Do not commit or serve the generated files. Back up recovery codes before switching from HTTP.

### Manual certificates or reverse proxy

For direct HTTPS with your own certificate, obtain a certificate and key trusted by each device (including phones), for the hostname or IP used to join. Explicit `OMZIG_TLS_CERT` and `OMZIG_TLS_KEY` paths take precedence over generated files. Set both `OMZIG_TLS_CERT` and `OMZIG_TLS_KEY` in `.env`, then restart. Open the printed HTTPS address; multiplayer automatically uses WSS. Do not bypass certificate errors. For a local CA, install its root certificate only on your own trusted devices. The certificate must cover the name in the join URL. Never distribute the private key.

Alternatively, run a trusted HTTPS reverse proxy (for example Caddy or nginx) forwarding normal HTTP and WebSocket upgrades to Omzig on loopback. Set `OMZIG_BIND_HOST=127.0.0.1` and `OMZIG_PUBLIC_ORIGIN=https://your-valid-hostname` to generate matching join QR codes. The proxy must preserve the incoming Host or use the configured public origin; configure access restrictions as needed. Omzig's existing IP-based AI limits see the proxy IP in this setup, not the individual client IP. Do not blindly trust forwarded IP headers.

Switching from HTTP to HTTPS changes the browser's storage origin. Existing profiles are still in the server database; use each profile's recovery code to restore it on the new origin. Record those codes before switching.

For normal hosting, run the production build rather than Vite's development server. Fingerprinted production assets are cached for a year, private API data is not cached, and the server reuses connections. Live games suppress unchanged snapshots, detect dead sockets using ping/pong, bound slow-client queues, and reconnect with jitter. These measures do not change the server-authoritative game timer or eliminate ordinary Wi-Fi latency. A reverse proxy can also serve gzip/Brotli and HTTP/2 for static assets.

The live host lobby displays the host and join-link protocols, local TLS setup mode, the loaded Omzig certificate's expiration and warnings. Refresh to check again. The indicator does not inspect a reverse proxy's certificate or verify other devices' certificate trust; use each device's browser security indicator and follow the setup instructions above. No key contents are returned by the LAN status API.
