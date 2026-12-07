import { Injectable } from "@nestjs/common";
import { Database } from "../database.js";
import type { ElectricVehicleCategory } from "./vehicle-classification.js";

export type SavedVehicle = {
  id: string;
  type: string;
  plate: string | null;
  declaredElectricCategory?: ElectricVehicleCategory | null;
  status: string;
};

export type SaveVehicleInput =
  | {
      courierId: string;
      type: "MOTORCYCLE";
      plate: string;
      soatExpiresOn: string;
      techExpiresOn: string;
    }
  | {
      courierId: string;
      type: "BICYCLE" | "ELECTRIC";
      declaredElectricCategory?: ElectricVehicleCategory;
      plate: null;
      soatExpiresOn: null;
      techExpiresOn: null;
    };

export type SavedDocument = {
  id: string;
  sha256: string;
  mimeType: string;
  byteSize: number;
  type: string;
  status: string;
};

export type OwnedDocument = {
  storageKey: string;
  mimeType: string;
  sha256: string;
};

@Injectable()
export class CourierFilesRepository {
  constructor(private readonly database: Database) {}

  async findCourierId(userId: string): Promise<string | null> {
    const result = await this.database.pool.query<{ id: string }>(
      `SELECT id FROM couriers WHERE "userId" = $1`,
      [userId],
    );
    return result.rows[0]?.id ?? null;
  }

  async saveVehicle(
    input: SaveVehicleInput,
  ): Promise<SavedVehicle | "conflict" | "approved-type-locked" | "missing"> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const courier = await client.query<{ status: string }>(
        `SELECT status::text AS status FROM couriers WHERE id = $1 FOR UPDATE`,
        [input.courierId],
      );
      const currentCourier = courier.rows[0];
      if (currentCourier === undefined) {
        await client.query("ROLLBACK");
        return "missing";
      }

      const existingVehicle = await client.query<{
        type: string;
        declaredElectricCategory: string | null;
      }>(
        `SELECT type::text AS type, "declaredElectricCategory" FROM vehicles WHERE "courierId" = $1 FOR UPDATE`,
        [input.courierId],
      );
      const previousType = existingVehicle.rows[0]?.type;
      const previousCategory = existingVehicle.rows[0]?.declaredElectricCategory ?? null;
      const declaredCategory =
        input.type === "ELECTRIC"
          ? (input.declaredElectricCategory ??
            (previousType === "ELECTRIC" ? previousCategory : null))
          : null;
      if (
        previousType !== undefined &&
        (previousType !== input.type || previousCategory !== declaredCategory)
      ) {
        const openCase = await client.query(
          `SELECT 1
           FROM verification_cases
           WHERE "courierId" = $1
             AND status IN ('SUBMITTED', 'AUTO_IN_PROGRESS', 'PENDING_HUMAN')
           LIMIT 1`,
          [input.courierId],
        );
        const typeLocked =
          currentCourier.status === "APPROVED" ||
          currentCourier.status === "PENDING_VERIFICATION" ||
          (openCase.rowCount ?? 0) > 0;
        if (typeLocked) {
          await client.query("ROLLBACK");
          return "approved-type-locked";
        }
      }

      if (input.type === "MOTORCYCLE") {
        const taken = await client.query(
          `SELECT 1 FROM vehicles
           WHERE plate = $1 AND status = 'ACTIVE' AND "courierId" <> $2`,
          [input.plate, input.courierId],
        );
        if ((taken.rowCount ?? 0) > 0) {
          await client.query("ROLLBACK");
          return "conflict";
        }
      }

      const result = await client.query<SavedVehicle>(
        `INSERT INTO vehicles (
           id, "courierId", type, plate, "soatExpiresOn", "techExpiresOn", "declaredElectricCategory", status, "createdAt", "updatedAt"
         ) VALUES (
           gen_random_uuid(), $1, $2::"VehicleType", $3, $4::date, $5::date, $6, 'ACTIVE', now(), now()
         )
         ON CONFLICT ("courierId") DO UPDATE SET
           type = EXCLUDED.type,
           plate = EXCLUDED.plate,
           "soatExpiresOn" = EXCLUDED."soatExpiresOn",
           "techExpiresOn" = EXCLUDED."techExpiresOn",
           "declaredElectricCategory" = EXCLUDED."declaredElectricCategory",
           status = 'ACTIVE',
           "updatedAt" = now()
         RETURNING id, type::text AS type, plate, "declaredElectricCategory", status::text AS status`,
        [
          input.courierId,
          input.type,
          input.plate,
          input.soatExpiresOn,
          input.techExpiresOn,
          declaredCategory,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("No se pudo guardar el vehículo");
      }
      await client.query("COMMIT");
      return row;
    } catch (error) {
      await client.query("ROLLBACK");
      if (pgCode(error) === "23505") {
        return "conflict";
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async addDocument(input: {
    courierId: string;
    type: string;
    storageKey: string;
    sha256: string;
    mimeType: string;
    byteSize: number;
    declaredExpiresOn: string | null;
  }): Promise<SavedDocument> {
    const result = await this.database.pool.query<SavedDocument>(
      `INSERT INTO courier_documents (
         id, "courierId", type, "storageKey", sha256, "mimeType", "byteSize",
         "declaredExpiresOn", status, "createdAt", "updatedAt"
       ) VALUES (
         gen_random_uuid(), $1, $2::"CourierDocumentType", $3, $4, $5, $6,
         $7::date, 'UPLOADED', now(), now()
       )
       RETURNING id, sha256, "mimeType", "byteSize", type::text AS type, status::text AS status`,
      [
        input.courierId,
        input.type,
        input.storageKey,
        input.sha256,
        input.mimeType,
        input.byteSize,
        input.declaredExpiresOn,
      ],
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new Error("No se pudo guardar el documento");
    }
    return row;
  }

  async findOwnedDocument(id: string, userId: string): Promise<OwnedDocument | null> {
    const result = await this.database.pool.query<OwnedDocument>(
      `SELECT d."storageKey", d."mimeType", d.sha256
       FROM courier_documents d
       JOIN couriers c ON c.id = d."courierId"
       WHERE d.id = $1 AND c."userId" = $2`,
      [id, userId],
    );
    return result.rows[0] ?? null;
  }
}

function pgCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}
