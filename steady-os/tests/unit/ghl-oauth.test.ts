import { describe, expect, it } from "vitest";
import { appIdFromClientId, buildAuthorizeUrl } from "@/lib/ghl/oauth";

describe("GoHighLevel authorize URL", () => {
  it("takes the app ID from the start of a client ID", () => {
    expect(appIdFromClientId("6b243124e6a73b7f9355d74b-abcd1234")).toBe("6b243124e6a73b7f9355d74b");
    expect(appIdFromClientId("test-client")).toBe("test");
  });

  it("uses the v2 consent page with version_id, like the app's own install link", () => {
    const url = new URL(buildAuthorizeUrl("st4te"));
    expect(url.origin + url.pathname).toBe("https://marketplace.gohighlevel.com/v2/oauth/chooselocation");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("test-client");
    expect(url.searchParams.get("version_id")).toBe("test");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/integrations/crm/callback");
    expect(url.searchParams.get("state")).toBe("st4te");
    expect(url.searchParams.get("scope")).toContain("contacts.readonly");
  });
});

describe("GoHighLevel scopes", () => {
  it("never asks for scopes the developer portal doesn't offer sub-account apps", () => {
    const scope = new URL(buildAuthorizeUrl("s")).searchParams.get("scope")!.split(" ");
    expect(scope.some((s) => s.startsWith("oauth."))).toBe(false);
  });
});
