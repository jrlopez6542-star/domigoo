import type { Database } from "../database.js";
import type { AuthenticatedRequest } from "../identity/session.guard.js";
import { PrivacyController } from "./privacy.controller.js";
import { PrivacyRepository } from "./privacy.repository.js";

describe("LEGAL-FINAL-002 B06: revocación propia sin ID", () => {
  it("usa la cuenta de sesión y no duplica la revocación", async () => {
    const repository = new PrivacyRepository({} as Database);
    const calls: [string, string][] = [];
    let consent = "geo-1" as string | null;
    repository.findCurrentConsentId = (userId, purpose) => {
      expect([userId, purpose]).toEqual(["propietario", "GEOLOCATION"]);
      return Promise.resolve(consent);
    };
    repository.revoke = (id, userId) => {
      calls.push([id, userId]);
      consent = null;
      return Promise.resolve(true);
    };
    const controller = new PrivacyController(repository);
    const restored = {
      auth: { userId: "propietario" },
      body: { userId: "otro" },
    } as AuthenticatedRequest;

    await expect(controller.revokeCurrentGeolocation(restored)).resolves.toEqual({ revoked: true });
    await expect(controller.revokeCurrentGeolocation(restored)).resolves.toEqual({ revoked: true });
    expect(calls).toEqual([["geo-1", "propietario"]]);
  });

  it("no confirma revocación si sigue vigente y no acepta identidad sin sesión", async () => {
    const repository = new PrivacyRepository({} as Database);
    repository.findCurrentConsentId = () => Promise.resolve("geo-1");
    let attempts = 0;
    repository.revoke = () => {
      attempts += 1;
      return Promise.resolve(false);
    };
    const controller = new PrivacyController(repository);
    await expect(
      controller.revokeCurrentGeolocation({} as AuthenticatedRequest),
    ).rejects.toMatchObject({ status: 404 });
    expect(attempts).toBe(0);
    await expect(
      controller.revokeCurrentGeolocation({
        auth: { userId: "propietario" },
      } as AuthenticatedRequest),
    ).rejects.toMatchObject({ status: 409 });
    expect(attempts).toBe(3);
  });
});
