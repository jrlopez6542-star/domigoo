import { HttpException } from "@nestjs/common";
import type { AuditRecorder } from "../audit/audit.service.js";
import type { Database } from "../database.js";
import type { AuthenticatedRequest } from "../identity/session.guard.js";
import { formatNitForDisplay, INVALID_NIT_MESSAGE, InvalidNitError, normalizeNit } from "./nit.js";
import { RestaurantRepository } from "./restaurant.repository.js";
import { RestaurantsController } from "./restaurants.controller.js";

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

async function catchHttp(fn: () => Promise<unknown>): Promise<HttpException> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(HttpException);
    return err as HttpException;
  }
  throw new Error("Se esperaba HttpException");
}

function baseSitePayload(nit: unknown): Record<string, unknown> {
  return {
    legalName: "Comidas Ficticias SAS",
    tradeName: "Comidas Ficticias",
    nit,
    email: "comidas-027@example.invalid",
    phoneE164: "+573001110027",
    establishmentName: "Sede Principal",
    branchName: "Centro",
    addressLine: "Calle 8 # 5-27, Tocancipá",
    longitude: -73.9125,
    latitude: 4.9652,
  };
}

describe("ORDEN 027 - Normalización del NIT", () => {
  it("1) normalizeNit convierte formatos con guion, puntos y espacios al mismo valor de solo dígitos conservando el DV", () => {
    expect(normalizeNit("900123456-7")).toBe("9001234567");
    expect(normalizeNit("900.123.456-7")).toBe("9001234567");
    expect(normalizeNit("900 123 456 7")).toBe("9001234567");
    expect(normalizeNit("9001234567")).toBe("9001234567");
    expect(normalizeNit("  900.123.456 - 7 \t")).toBe("9001234567");
    expect(normalizeNit("900000111")).toBe("900000111");
    expect(normalizeNit("12345")).toBe("12345");
    expect(normalizeNit("9".repeat(20))).toBe("9".repeat(20));
  });

  it("2) normalizeNit rechaza vacíos, separadores solos, letras, símbolos no permitidos y longitudes fuera de 5..20", () => {
    const invalidInputs: unknown[] = [
      "",
      "   ",
      "---",
      "...",
      ". - .",
      "900.123.456-K",
      "NIT 900123456-7",
      "900_123_456",
      "900/123/456",
      "1234",
      "9".repeat(21),
      null,
      undefined,
      9001234567,
      {},
    ];
    for (const value of invalidInputs) {
      expect(normalizeNit(value)).toBeNull();
    }
  });

  it("3) formatNitForDisplay muestra legible el último dígito como verificación sin alterar lo guardado", () => {
    expect(formatNitForDisplay("9001234567")).toBe("900123456-7");
    expect(formatNitForDisplay("900.123.456-7")).toBe("900123456-7");
  });

  it("4) RestaurantsController.create normaliza el NIT antes de delegar al repositorio y devuelve 422 en español sin ids internos si es inválido", async () => {
    const capturedNits: string[] = [];
    const ctrl = new RestaurantsController(
      {
        createSite: (input: { nit: string }) => {
          capturedNits.push(input.nit);
          return Promise.resolve({
            id: "11111111-1111-4111-8111-111111111111",
            establishmentId: "22222222-2222-4222-8222-222222222222",
            branchId: "33333333-3333-4333-8333-333333333333",
            longitude: -73.9125,
            latitude: 4.9652,
          });
        },
      } as unknown as RestaurantRepository,
      {} as AuditRecorder,
    );
    const req = { auth: { userId: "user-027", sessionId: "s-027" } } as AuthenticatedRequest;

    await ctrl.create(baseSitePayload("900.123.456-7"), req);
    await ctrl.create(baseSitePayload("900 123 456 7"), req);
    expect(capturedNits).toEqual(["9001234567", "9001234567"]);

    for (const badNit of ["", "   ", "---", "900123456-K", "1234", "9".repeat(21)]) {
      const ex = await catchHttp(() => ctrl.create(baseSitePayload(badNit), req));
      expect(ex.getStatus()).toBe(422);
      const body = ex.getResponse();
      expect(body).toEqual({ message: INVALID_NIT_MESSAGE });
      expect(JSON.stringify(body)).not.toMatch(UUID_REGEX);
    }
    expect(capturedNits).toHaveLength(2);
  });

  it("5) RestaurantRepository.createSite guarda solo dígitos normalizados en SQL y rechaza NIT inválido sin abrir transacción", async () => {
    const insertedParams: unknown[][] = [];
    let connectCount = 0;
    const client = {
      query: (sql: string, params?: unknown[]) => {
        if (sql.includes("INSERT INTO restaurants") && params !== undefined) {
          insertedParams.push(params);
          return Promise.reject(Object.assign(new Error("duplicate"), { code: "23505" }));
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
      release: () => {},
    };
    const repo = new RestaurantRepository({
      pool: {
        connect: () => {
          connectCount += 1;
          return Promise.resolve(client);
        },
      },
    } as unknown as Database);

    await expect(
      repo.createSite({
        ownerId: "user-027",
        legalName: "Comidas Ficticias SAS",
        tradeName: "Comidas Ficticias",
        nit: "900.123.456-7",
        email: "comidas-027@example.invalid",
        phoneE164: "+573001110027",
        establishmentName: "Sede Principal",
        branchName: "Centro",
        addressLine: "Calle 8 # 5-27, Tocancipá",
        longitude: -73.9125,
        latitude: 4.9652,
      }),
    ).resolves.toBe("conflict");

    expect(connectCount).toBe(1);
    expect(insertedParams[0]?.[2]).toBe("9001234567");

    await expect(
      repo.createSite({
        ownerId: "user-027",
        legalName: "Comidas Ficticias SAS",
        tradeName: "Comidas Ficticias",
        nit: "900-ABC",
        email: "comidas-027@example.invalid",
        phoneE164: "+573001110027",
        establishmentName: "Sede Principal",
        branchName: "Centro",
        addressLine: "Calle 8 # 5-27, Tocancipá",
        longitude: -73.9125,
        latitude: 4.9652,
      }),
    ).rejects.toBeInstanceOf(InvalidNitError);
    expect(connectCount).toBe(1);
  });
});
