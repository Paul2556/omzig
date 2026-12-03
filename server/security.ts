import type { RequestHandler } from "express";
import { HttpError } from "./http.ts";

/** Fixed-window rate limit with bounded memory. Only security-sensitive routes use this. */
export function limitRequests(max: number, windowMs: number, now: () => Date): RequestHandler {
  const windows = new Map<string, { count: number; until: number }>();
  return (req, res, next) => {
    const at = now().getTime();
    const key = req.socket.remoteAddress ?? "unknown";
    let entry = windows.get(key);
    if (!entry || entry.until <= at) {
      if (windows.size >= 2048) {
        for (const [ip, item] of windows) if (item.until <= at) windows.delete(ip);
        if (windows.size >= 2048) {
          res.set("Retry-After", "60");
          return next(new HttpError(429, "rate_limited", "Too many requests. Try again shortly."));
        }
      }
      entry = { count: 0, until: at + windowMs };
      windows.set(key, entry);
    }
    if (entry.count >= max) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((entry.until - at) / 1000))));
      return next(new HttpError(429, "rate_limited", "Too many requests. Try again shortly."));
    }
    entry.count++;
    next();
  };
}

/** Keep private API responses out of shared caches and prevent framing or MIME sniffing. */
export const securityHeaders: RequestHandler = (req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  if (req.path === "/api" || req.path.startsWith("/api/")) res.set("Cache-Control", "no-store");
  next();
};
