import { HttpException } from "@nestjs/common";
import type { Database } from "../database.js";
import { CANDIDATE_SQL } from "../geo/candidate-query.js";
import { GeoRepository } from "../geo/geo.repository.js";
import type { AuthenticatedRequest } from "../identity/session.guard.js";
import type { PrivacyRepository } from "../privacy/privacy.repository.js";
import type { ObjectStorage } from "../storage/object-storage.js";
import { CourierFilesController } from "./courier-files.controller.js";
import { CourierFilesRepository } from "./courier-files.repository.js";

function authReq(userId = "user-1"): AuthenticatedRequest {
  return { auth: { userId } } as unknown as AuthenticatedRequest;
}

describe("ORDEN 061 — API de vehículo (unitarias) y consulta parametrizada de candidatos", () => {
  it("rechaza con 422 si BICYCLE o ELECTRIC incluyen placa, SOAT o tecnomecánica", async () => {
    const repo = {
      findCourierId: () => Promise.resolve("cour-1"),
      saveVehicle: () => {
        throw new Error("no debe llamarse");
      },
    } as unknown as CourierFilesRepository;
    const controller = new CourierFilesController(
      repo,
      {} as ObjectStorage,
      {} as PrivacyRepository,
    );

    const invalidPayloads = [
      { type: "BICYCLE", plate: "ABC12D" },
      { type: "BICYCLE", soatExpiresOn: "2027-01-15" },
      { type: "ELECTRIC", techExpiresOn: "2027-06-01" },
      { type: "ELECTRIC", plate: "" },
      { type: "TRUCK" },
    ];

    for (const payload of invalidPayloads) {
      await expect(controller.vehicle(payload, authReq())).rejects.toMatchObject({
        status: 422,
      });
    }
  });

  it("rechaza con 422 exacto cambiar el tipo de vehículo cuando el domiciliario está APPROVED", async () => {
    const clientQueries: string[] = [];
    const client = {
      query: (sql: string) => {
        clientQueries.push(sql);
        if (sql === "BEGIN" || sql === "ROLLBACK") {
          return Promise.resolve({ rows: [], rowCount: 0 });
        }
        if (sql.includes("FROM couriers")) {
          return Promise.resolve({ rows: [{ status: "APPROVED" }], rowCount: 1 });
        }
        if (sql.includes("FROM vehicles")) {
          return Promise.resolve({ rows: [{ type: "BICYCLE" }], rowCount: 1 });
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
      release: () => undefined,
    };
    const db = {
      pool: {
        connect: () => Promise.resolve(client),
        query: (sql: string) => {
          if (sql.includes("SELECT id FROM couriers")) {
            return Promise.resolve({ rows: [{ id: "cour-approved" }], rowCount: 1 });
          }
          return Promise.resolve({ rows: [], rowCount: 0 });
        },
      },
    } as unknown as Database;

    const repo = new CourierFilesRepository(db);
    const controller = new CourierFilesController(
      repo,
      {} as ObjectStorage,
      {} as PrivacyRepository,
    );

    let thrown: unknown;
    try {
      await controller.vehicle(
        {
          type: "MOTORCYCLE",
          plate: "ABC12D",
          soatExpiresOn: "2027-01-15",
          techExpiresOn: "2027-06-01",
        },
        authReq(),
      );
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(HttpException);
    expect((thrown as HttpException).getStatus()).toBe(422);
    expect((thrown as HttpException).getResponse()).toEqual({
      message: "Para cambiar de vehículo contacta a DOMIGOO",
    });
    expect(clientQueries).toContain("ROLLBACK");
    expect(clientQueries.some((q) => q.includes("INSERT INTO vehicles"))).toBe(false);
  });

  it("permite cambiar de MOTORCYCLE a BICYCLE antes de ser aprobado limpiando placa, SOAT y técnico", async () => {
    const capturedParams: unknown[][] = [];
    const client = {
      query: (sql: string, params?: unknown[]) => {
        if (params !== undefined) {
          capturedParams.push(params);
        }
        if (sql === "BEGIN" || sql === "COMMIT") {
          return Promise.resolve({ rows: [], rowCount: 0 });
        }
        if (sql.includes("FROM couriers")) {
          return Promise.resolve({ rows: [{ status: "REGISTERING" }], rowCount: 1 });
        }
        if (sql.includes("FROM vehicles") && sql.includes("FOR UPDATE")) {
          return Promise.resolve({ rows: [{ type: "MOTORCYCLE" }], rowCount: 1 });
        }
        if (sql.includes("INSERT INTO vehicles")) {
          return Promise.resolve({
            rows: [{ id: "veh-1", type: "BICYCLE", plate: null, status: "ACTIVE" }],
            rowCount: 1,
          });
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
      release: () => undefined,
    };
    const db = {
      pool: {
        connect: () => Promise.resolve(client),
        query: (sql: string) => {
          if (sql.includes("SELECT id FROM couriers")) {
            return Promise.resolve({ rows: [{ id: "cour-reg" }], rowCount: 1 });
          }
          return Promise.resolve({ rows: [], rowCount: 0 });
        },
      },
    } as unknown as Database;

    const repo = new CourierFilesRepository(db);
    const controller = new CourierFilesController(
      repo,
      {} as ObjectStorage,
      {} as PrivacyRepository,
    );

    const saved = await controller.vehicle({ type: "BICYCLE" }, authReq());
    expect(saved).toEqual({
      id: "veh-1",
      type: "BICYCLE",
      plate: null,
      status: "ACTIVE",
    });
    expect(capturedParams).toContainEqual(["cour-reg", "BICYCLE", null, null, null, null]);
  });

  it("CANDIDATE_SQL parametriza ambos radios ($3 moto y $4 no-moto con LEAST) y GeoRepository.isEligible los envía", async () => {
    expect(CANDIDATE_SQL).toContain("v.type = 'MOTORCYCLE'");
    expect(CANDIDATE_SQL).toContain("v.type = 'BICYCLE'");
    expect(CANDIDATE_SQL).toContain("v.type IN ('MOTORCYCLE', 'BICYCLE')");
    expect(CANDIDATE_SQL).toContain("LEAST($3::double precision, $4::double precision)");
    expect(CANDIDATE_SQL).toContain("'NATIONAL_ID', 'PROFILE_PHOTO', 'VEHICLE_PHOTO'");

    const candidateCalls: Array<{ sql: string; params: unknown[] | undefined }> = [];
    const db = {
      pool: {
        query: (sql: string, params?: unknown[]) => {
          if (sql.includes("FROM operations_policies")) {
            return Promise.resolve({
              rows: [{ seconds: 120, nonMotorRadius: 2500 }],
              rowCount: 1,
            });
          }
          candidateCalls.push({ sql, params });
          return Promise.resolve({ rows: [{ id: "cour-bici-1" }], rowCount: 1 });
        },
      },
    } as unknown as Database;

    const geo = new GeoRepository(db);
    const eligible = await geo.isEligible("branch-1", "cour-bici-1", 6000);
    expect(eligible).toBe(true);
    expect(candidateCalls).toHaveLength(1);
    expect(candidateCalls[0]?.params).toEqual(["branch-1", 120, 6000, 2500]);
  });

  it("ORDEN 062c: bloquea cambio de tipo de vehículo con 422 mientras exista caso de verificación abierto", async () => {
    const client = {
      query: (sql: string) => {
        if (sql === "BEGIN" || sql === "ROLLBACK") {
          return Promise.resolve({ rows: [], rowCount: 0 });
        }
        if (sql.includes("FROM couriers")) {
          return Promise.resolve({ rows: [{ status: "PENDING_VERIFICATION" }], rowCount: 1 });
        }
        if (sql.includes("FROM vehicles")) {
          return Promise.resolve({ rows: [{ type: "MOTORCYCLE" }], rowCount: 1 });
        }
        if (sql.includes("FROM verification_cases")) {
          return Promise.resolve({ rows: [{ "?column?": 1 }], rowCount: 1 });
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
      release: () => undefined,
    };
    const db = {
      pool: {
        connect: () => Promise.resolve(client),
        query: () => Promise.resolve({ rows: [{ id: "cour-pending" }], rowCount: 1 }),
      },
    } as unknown as Database;

    const repo = new CourierFilesRepository(db);
    const controller = new CourierFilesController(
      repo,
      {} as ObjectStorage,
      {} as PrivacyRepository,
    );

    await expect(controller.vehicle({ type: "BICYCLE" }, authReq())).rejects.toMatchObject({
      status: 422,
      response: { message: "Para cambiar de vehículo contacta a DOMIGOO" },
    });
  });

  it("ORDEN 062c: AvailabilityController.location incluye códigos estables GEOLOCATION_CONSENT_REQUIRED y AVAILABILITY_NOT_ACTIVE en 422", async () => {
    const {
      AVAILABILITY_NOT_ACTIVE_CODE,
      AvailabilityController,
      GEOLOCATION_CONSENT_REQUIRED_CODE,
    } = await import("./availability.controller.js");

    const consentGeo = {
      recordPing: () => Promise.resolve("needs-consent" as const),
    } as unknown as GeoRepository;
    const consentCtrl = new AvailabilityController(consentGeo);
    await expect(
      consentCtrl.location({ longitude: -73.9132, latitude: 4.9655 }, authReq()),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: GEOLOCATION_CONSENT_REQUIRED_CODE,
        message: "Hace falta el consentimiento de geolocalización",
      },
    });

    const offlineGeo = {
      recordPing: () => Promise.resolve("unavailable" as const),
    } as unknown as GeoRepository;
    const offlineCtrl = new AvailabilityController(offlineGeo);
    await expect(
      offlineCtrl.location({ longitude: -73.9132, latitude: 4.9655 }, authReq()),
    ).rejects.toMatchObject({
      status: 422,
      response: {
        code: AVAILABILITY_NOT_ACTIVE_CODE,
        message: "La disponibilidad no está activa",
      },
    });
  });
});
