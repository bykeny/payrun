import { describe, expect, it } from "vitest";
import { clientScopeOf, type AuthUser } from "./auth";

const base: AuthUser = {
  id: "00000000-0000-0000-0000-000000000001",
  email: "someone@payrun.demo",
  name: "Someone",
  role: "ops",
  clientId: null,
};

describe("clientScopeOf", () => {
  it("returns null (all clients) for admin and ops", () => {
    expect(clientScopeOf({ ...base, role: "admin" })).toBeNull();
    expect(clientScopeOf({ ...base, role: "ops" })).toBeNull();
  });

  it("returns the approver's client", () => {
    expect(
      clientScopeOf({ ...base, role: "client_approver", clientId: "c-1" }),
    ).toBe("c-1");
  });

  it("fails closed for an approver without a client instead of returning everything", () => {
    expect(() =>
      clientScopeOf({ ...base, role: "client_approver", clientId: null }),
    ).toThrowError(
      expect.objectContaining({ statusCode: 403, code: "NO_CLIENT_SCOPE" }),
    );
  });
});
