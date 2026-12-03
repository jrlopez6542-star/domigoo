import { Injectable } from "@nestjs/common";
import { Database } from "../database.js";
import {
  DEFAULT_MAX_RADIUS_METERS,
  DEFAULT_NON_MOTOR_OFFER_RADIUS_METERS,
  DEFAULT_RADIUS_GROWTH_METERS,
  DEFAULT_WAVE_INTERVAL_SECONDS,
} from "../orders/wave-search.js";

export type PolicyDraft = {
  name: string;
  offerRadiusMeters: number;
  directOfferTtlSeconds: number;
  openOfferTtlSeconds: number;
  seekingTtlSeconds: number;
  maxOffersPerWave: number;
  locationFreshnessSeconds: number;
  waveIntervalSeconds?: number;
  radiusGrowthMeters?: number;
  maxRadiusMeters?: number;
  nonMotorOfferRadiusMeters?: number;
};

@Injectable()
export class PolicyRepository {
  constructor(private readonly database: Database) {}

  async create(input: PolicyDraft): Promise<string> {
    const waveIntervalSeconds = input.waveIntervalSeconds ?? DEFAULT_WAVE_INTERVAL_SECONDS;
    const radiusGrowthMeters = input.radiusGrowthMeters ?? DEFAULT_RADIUS_GROWTH_METERS;
    const maxRadiusMeters =
      input.maxRadiusMeters ?? Math.max(DEFAULT_MAX_RADIUS_METERS, input.offerRadiusMeters);
    const nonMotorOfferRadiusMeters =
      input.nonMotorOfferRadiusMeters ?? DEFAULT_NON_MOTOR_OFFER_RADIUS_METERS;
    const result = await this.database.pool.query<{ id: string }>(
      `INSERT INTO operations_policies (
         id, name, status, "offerRadiusMeters", "directOfferTtlSeconds", "openOfferTtlSeconds",
         "seekingTtlSeconds", "maxOffersPerWave", "locationFreshnessSeconds",
         "waveIntervalSeconds", "radiusGrowthMeters", "maxRadiusMeters",
         "nonMotorOfferRadiusMeters", "createdAt"
       ) VALUES (gen_random_uuid(), $1, 'DRAFT', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
       RETURNING id`,
      [
        input.name,
        input.offerRadiusMeters,
        input.directOfferTtlSeconds,
        input.openOfferTtlSeconds,
        input.seekingTtlSeconds,
        input.maxOffersPerWave,
        input.locationFreshnessSeconds,
        waveIntervalSeconds,
        radiusGrowthMeters,
        maxRadiusMeters,
        nonMotorOfferRadiusMeters,
      ],
    );
    const id = result.rows[0]?.id;
    if (id === undefined) {
      throw new Error("No se pudo crear la política");
    }
    return id;
  }

  async publish(id: string): Promise<boolean> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE operations_policies SET status = 'RETIRED' WHERE status = 'PUBLISHED'`,
      );
      const updated = await client.query(
        `UPDATE operations_policies SET status = 'PUBLISHED', "publishedAt" = now() WHERE id = $1 AND status = 'DRAFT'`,
        [id],
      );
      if ((updated.rowCount ?? 0) !== 1) {
        await client.query("ROLLBACK");
        return false;
      }
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
