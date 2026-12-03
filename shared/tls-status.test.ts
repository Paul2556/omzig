import { describe, expect, test } from "vitest";
import { certificateState, joinOrigin, tlsWarnings, type TlsStatus } from "./tls-status.ts";

const day = 86_400_000;
describe("host TLS indicators", () => {
  test("distinguishes validity, renewal threshold, expiry and future certificates", () => {
    expect(certificateState(0, 90 * day, 1 * day)).toEqual({ state: "valid", daysLeft: 89 });
    expect(certificateState(0, 90 * day, 76 * day)).toEqual({ state: "expiring", daysLeft: 14 });
    expect(certificateState(0, 90 * day, 90 * day)).toEqual({ state: "expired", daysLeft: 0 });
    expect(certificateState(day, 90 * day, 0).state).toBe("not-yet-valid");
  });
  test("QR URL uses the configured origin or actual protocol and LAN address", () => {
    expect(joinOrigin("https://localhost:3000", ["192.168.1.5"])).toEqual({ origin: "https://192.168.1.5:3000", noWifi: false });
    expect(joinOrigin("http://localhost:3000", [], "https://study.example")).toEqual({ origin: "https://study.example", noWifi: false });
    expect(joinOrigin("http://127.0.0.1:3000", [])).toEqual({ origin: "http://127.0.0.1:3000", noWifi: true });
    expect(joinOrigin("https://[::1]", ["192.168.1.5"]).origin).toBe("https://192.168.1.5");
  });
  test("warns separately about unencrypted hosts and join links", () => {
    expect(tlsWarnings("https://localhost", "http://192.168.1.5")).toEqual([expect.stringContaining("Players")]);
    expect(tlsWarnings("http://localhost", "https://192.168.1.5")).toEqual([expect.stringContaining("host connection")]);
  });
  test("never claims a proxy certificate or device trust is verified", () => {
    expect(tlsWarnings("https://study.example", "https://study.example", { mode: "not-configured", certificate: null }, "https://study.example")).toContainEqual(expect.stringContaining("cannot verify"));
  });
  test("warns about an uncovered join address and expiring automatic certificate", () => {
    const status: TlsStatus = { mode: "automatic", certificate: { state: "expiring", daysLeft: 3, validFrom: "", expiresAt: "", hosts: [{ hostname: "192.168.1.5", covered: false }] } };
    const warnings = tlsWarnings("https://localhost", "https://192.168.1.5", status);
    expect(warnings).toContainEqual(expect.stringContaining("within 14 days"));
    expect(warnings).toContainEqual(expect.stringContaining("does not cover"));
    expect(warnings).toContainEqual(expect.stringContaining("rerun nub run setup:https"));
  });
});
