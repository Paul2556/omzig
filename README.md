<img src="assets/icon.png" width="84" height="76" alt="" style="image-rendering: pixelated">

# Omzig

Created in [T3 Code](https://t3.codes).

## Setup

1. `nub install`
2. Connect the AI: run `scripts/setup-deepseek.sh`. It walks you through making a DeepSeek account and key, checks the key, writes it to `.env`, sends one test request and restarts Omzig. To use Ollama instead, see `.env.example`.
3. `nub run dev`, then open http://localhost:3000. Phones on the same Wi-Fi use this computer's address.

## Security boundaries

Omzig is designed for trusted local networks, not direct exposure to the public Internet. Use encrypted transport and a trusted certificate for remote devices. Keep the database, recovery codes, admin password and AI credentials private.

Website imports accept only public IPv4 HTTP(S) destinations on standard ports. Internal pages, IPv6-only sites, nonstandard ports and compressed responses are not supported; paste the source text instead. The importer checks DNS results and pins the connection to a validated address, revalidates every redirect, and stops at 10 MB or 20 seconds. YouTube uses its existing transcript provider separately.

Recovery and profile creation are rate-limited by the actual peer IP. Imports are limited to five 10 MB files and two active generation requests across the server. External AI calls have a global concurrency ceiling of four, plus a single in-flight request per action and profile or IP for non-admins. These controls do not limit ordinary offline-style quiz practice or impose lives. Shared-IP clients (including clients behind a reverse proxy) may need to retry AI or recovery requests later. These are in-process protections for the single-server architecture, not a distributed security boundary.
