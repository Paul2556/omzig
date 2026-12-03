import { expect, test } from "vitest";
import { tlsStatusProvider } from "./tls-status.ts";
import { startApi } from "./test/harness.ts";

test("reports disabled or unconfigured TLS without paths or keys", () => {
  expect(tlsStatusProvider({})(new Date(), [])).toEqual({ mode: "not-configured", certificate: null });
  expect(tlsStatusProvider({ OMZIG_TLS_LOCAL: "off" })(new Date(), [])).toEqual({ mode: "disabled", certificate: null });
});

test("LAN endpoint includes TLS status without removing existing fields", async () => {
  const api = await startApi({ env: { OMZIG_TLS_LOCAL: "off", OMZIG_PUBLIC_ORIGIN: "https://study.example" } });
  const response = await api.call("GET", "/api/lan");
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ addresses: expect.any(Array), publicOrigin: "https://study.example", tls: { mode: "disabled", certificate: null } });
});
