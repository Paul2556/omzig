import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { HttpError } from "./http.ts";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) blocked.addSubnet(network, prefix, "ipv4");

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const unsafe = () => new HttpError(400, "unsafe_url", "Website imports must use public HTTP or HTTPS addresses on standard ports. Paste the text from a private or unsupported website instead.");

export function isPublicIpv4(address: string): boolean {
  return isIP(address) === 4 && !blocked.check(address, "ipv4");
}

export function checkArticleUrl(url: URL): void {
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) throw unsafe();
  const host = url.hostname.replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || !host.includes(".")) throw unsafe();
  // IPv6-only sites are intentionally unsupported until a full IPv6 egress policy is available.
  if (host.startsWith("[") || (isIP(host) !== 0 && !isPublicIpv4(host))) throw unsafe();
}

async function resolvePublicAddress(url: URL, signal: AbortSignal): Promise<string> {
  checkArticleUrl(url);
  signal.throwIfAborted();
  if (isPublicIpv4(url.hostname)) return url.hostname;
  // Validate every IPv4 answer and pin the chosen address to the actual connection.
  let abort!: () => void;
  const deadline = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    const addresses = await Promise.race([lookup(url.hostname, { family: 4, all: true }), deadline]);
    if (!addresses.length || addresses.some(({ address }) => !isPublicIpv4(address))) throw unsafe();
    return addresses[0]!.address;
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

type Page = { html: string } | { redirect: string };

function requestPage(url: URL, address: string, signal: AbortSignal): Promise<Page> {
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: "GET",
      agent: false,
      family: 4,
      autoSelectFamily: false,
      // Preserve the URL hostname for Host and TLS verification, but never resolve it twice.
      lookup: (_host, _options, callback) => callback(null, address, 4),
      signal,
      headers: { accept: "text/html,application/xhtml+xml,text/plain", "accept-encoding": "identity" },
    }, (res) => {
      res.on("error", reject);
      const status = res.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        resolve({ redirect: res.headers.location });
        res.destroy();
        return;
      }
      if (status < 200 || status >= 300 || (res.headers["content-encoding"] && res.headers["content-encoding"] !== "identity")) {
        reject(new Error("Unsupported website response"));
        res.destroy();
        return;
      }
      const tooBig = () => new HttpError(413, "page_too_big", "That page is too big to read.");
      if (Number(res.headers["content-length"]) > MAX_BYTES) {
        reject(tooBig());
        res.destroy();
        return;
      }
      let bytes = 0;
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) {
          reject(tooBig());
          res.destroy();
        } else chunks.push(chunk);
      });
      res.on("end", () => resolve({ html: Buffer.concat(chunks).toString("utf8") }));
      res.on("aborted", () => reject(new Error("Website response interrupted")));
    });
    req.on("error", reject);
    req.end();
  });
}

/** Enforce the same egress policy before every redirect and stream within a fixed byte budget. */
export async function fetchPublicHtml(url: URL): Promise<string> {
  const signal = AbortSignal.timeout(20_000);
  let current = url;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const address = await resolvePublicAddress(current, signal);
    const result = await requestPage(current, address, signal);
    if ("html" in result) return result.html;
    current = new URL(result.redirect, current);
  }
  throw new HttpError(400, "too_many_redirects", "That website redirects too many times.");
}
