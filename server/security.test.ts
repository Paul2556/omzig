import { describe, expect, test } from "vitest";
import { checkArticleUrl, fetchPublicHtml, isPublicIpv4 } from "./safe-fetch.ts";
import { startApi } from "./test/harness.ts";

describe("website import safety", () => {
  test.each(["127.0.0.1", "10.1.2.3", "192.168.1.2", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::ffff:127.0.0.1"])("rejects nonpublic address %s", (address) => {
    expect(isPublicIpv4(address)).toBe(false);
  });
  test("accepts public IPv4 addresses without fetching them", () => {
    expect(isPublicIpv4("8.8.8.8")).toBe(true);
    expect(() => checkArticleUrl(new URL("https://example.org/notes"))).not.toThrow();
  });
  test.each(["http://localhost/", "http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "http://192.168.1.1/", "http://example.org:8080/", "https://user:pass@example.org/", "file:///etc/passwd"])("rejects unsafe URL %s before connecting", async (url) => {
    await expect(fetchPublicHtml(new URL(url))).rejects.toMatchObject({ code: "unsafe_url" });
  });
});

describe("API safeguards", () => {
  test("private API responses are not cached and cannot be framed", async () => {
    const api = await startApi();
    const response = await fetch(api.base + "/api/health");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });
  test("recovery attempts are limited and normal study remains available", async () => {
    let at = new Date("2026-12-02T10:00:00Z");
    const api = await startApi({ now: () => at });
    const token = await api.join("Learner");
    const me = (await api.call("GET", "/api/me", undefined, token)).body;
    for (let i = 0; i < 10; i++) {
      expect((await api.call("POST", "/api/profiles/restore", { code: "0000-0000" })).status).toBe(404);
    }
    expect((await api.call("POST", "/api/profiles/restore", { code: me.recoveryCode })).status).toBe(429);
    expect((await api.call("GET", "/api/home", undefined, token)).status).toBe(200);
    at = new Date(at.getTime() + 61_000);
    expect((await api.call("POST", "/api/profiles/restore", { code: me.recoveryCode })).status).toBe(200);
  });
});
