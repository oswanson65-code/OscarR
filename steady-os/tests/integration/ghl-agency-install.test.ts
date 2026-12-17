import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installedLocationIds, locationTokenFromCompany, type TokenResponse } from "@/lib/ghl/oauth";
import { MockGhl } from "../support/mock-ghl";

const ghl = new MockGhl();
const company: TokenResponse = {
  access_token: "agency-access",
  refresh_token: "agency-refresh",
  expires_in: 86399,
  userType: "Company",
  companyId: "comp123",
  isBulkInstallation: true,
};

beforeAll(() => ghl.start());
afterAll(() => ghl.stop());
beforeEach(() => ghl.reset());

describe("GoHighLevel agency installs", () => {
  it("lists the installed sub-accounts with the agency token", async () => {
    ghl.once((r) => (r.path.startsWith("/oauth/installedLocations?") ? { status: 200, body: { locations: [{ _id: "loc1", isInstalled: true }, { _id: "loc2", isInstalled: false }] } } : undefined));
    expect(await installedLocationIds(company)).toEqual(["loc1"]);
    const req = ghl.requests[0];
    expect(req.auth).toBe("Bearer agency-access");
    const q = new URL(req.path, "http://x").searchParams;
    expect(q.get("companyId")).toBe("comp123");
    expect(q.get("appId")).toBe("test");
  });

  it("uses approvedLocations from the install response without an extra call", async () => {
    expect(await installedLocationIds({ ...company, approvedLocations: ["locA"] })).toEqual(["locA"]);
    expect(ghl.requests).toHaveLength(0);
  });

  it("falls back to the newer installed-locations endpoint", async () => {
    ghl.once((r) => (r.path.startsWith("/oauth/installed-locations?") ? { status: 200, body: { items: [{ _id: "loc9" }] } } : undefined));
    expect(await installedLocationIds(company)).toEqual(["loc9"]);
  });

  it("mints a Location token for the sub-account from the agency token", async () => {
    ghl.once((r) => (r.path === "/oauth/locationToken" ? { status: 200, body: { access_token: "loc-access", refresh_token: "loc-refresh", expires_in: 86399, userId: "u1" } } : undefined));
    const t = await locationTokenFromCompany(company, "loc1");
    expect(t).toMatchObject({ access_token: "loc-access", refresh_token: "loc-refresh", locationId: "loc1", companyId: "comp123", userType: "Location" });
    const body = new URLSearchParams(ghl.requests[0].body);
    expect(body.get("companyId")).toBe("comp123");
    expect(body.get("locationId")).toBe("loc1");
    expect(ghl.requests[0].auth).toBe("Bearer agency-access");
  });

  it("falls back to the newer location-token endpoint and fails cleanly without tokens", async () => {
    ghl.once((r) => (r.path === "/oauth/location-token" ? { status: 200, body: { access_token: "a", refresh_token: "r", expires_in: 100, locationId: "loc1" } } : undefined));
    await expect(locationTokenFromCompany(company, "loc1")).resolves.toMatchObject({ access_token: "a", locationId: "loc1" });
    expect(JSON.parse(ghl.requests[1].body)).toEqual({ companyId: "comp123", locationId: "loc1" });

    ghl.reset();
    ghl.once((r) => (r.path === "/oauth/locationToken" ? { status: 422, body: { message: "nope" } } : undefined));
    await expect(locationTokenFromCompany(company, "loc1")).rejects.toThrow("HTTP 422");
  });
});
