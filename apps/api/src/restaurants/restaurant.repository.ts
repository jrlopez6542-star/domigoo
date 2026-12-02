import { Inject, Injectable, Optional } from "@nestjs/common";
import { APP_ENV, type AppEnv } from "../config/env.js";
import { Database } from "../database.js";
import { InvalidNitError, normalizeNit } from "./nit.js";
import { escapeLikePattern, PUBLIC_PHONE_PUBLICATION_STATEMENT_VERSION } from "./public-phone.js";

/**
 * ORDEN 042: un número se publica solo si la sucursal tiene una autorización activa para ESE número.
 * Los números guardados antes de esta orden se conservan pero no se publican hasta autorizarlos.
 */
const ACTIVE_PUBLIC_PHONE_AUTHORIZATION_SQL = `EXISTS (
  SELECT 1 FROM branch_public_phone_authorizations a
  WHERE a."branchId" = b.id AND a."revokedAt" IS NULL AND a."phoneE164" = b."publicPhone"
)`;

export type VisibleRestaurant = {
  id: string;
  tradeName: string;
};

export type MyBranchHourItem = {
  weekday: number;
  opensMinute: number;
  closesMinute: number;
  closed: boolean;
};

export type MyBranchItem = {
  id: string;
  restaurantId: string;
  restaurantName: string;
  restaurantStatus: string;
  /** ORDEN 054: nota de devolución administrativa visible solo a miembros activos de este restaurante. */
  reviewNote: string | null;
  establishmentName: string;
  name: string;
  addressLine: string;
  publicPhone: string | null;
  /** ORDEN 042: true si el número tiene autorización activa y por tanto se publica. */
  publicPhoneAuthorized: boolean;
  membershipRole: "OWNER" | "MANAGER" | "OPERATOR";
  status: string;
  hours: MyBranchHourItem[];
};

export const ADMIN_RESTAURANT_LIST_STATUSES = ["PENDING_REVIEW", "DRAFT", "ACTIVE"] as const;
export type AdminRestaurantStatusFilter = (typeof ADMIN_RESTAURANT_LIST_STATUSES)[number];

export type AdminRestaurantBranchSummary = {
  id: string;
  name: string;
  addressLine: string;
  hasLocation: boolean;
  hasHours: boolean;
  status: string;
};

export type AdminRestaurantListItem = {
  id: string;
  tradeName: string;
  legalName: string;
  nit: string;
  email: string;
  phoneE164: string;
  status: string;
  createdAt: string;
  branches: AdminRestaurantBranchSummary[];
};

export type AdminRestaurantCursor = {
  createdAt: string;
  id: string;
};

export type AdminRestaurantListPage = {
  items: AdminRestaurantListItem[];
  nextCursor: string | null;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function encodeAdminRestaurantCursor(cursor: AdminRestaurantCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeAdminRestaurantCursor(raw: string): AdminRestaurantCursor | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(trimmed, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const rec = parsed as Record<string, unknown>;
    if (typeof rec["createdAt"] !== "string" || typeof rec["id"] !== "string") {
      return null;
    }
    if (!UUID_PATTERN.test(rec["id"])) {
      return null;
    }
    const date = new Date(rec["createdAt"]);
    if (Number.isNaN(date.getTime())) {
      return null;
    }
    return { createdAt: date.toISOString(), id: rec["id"] };
  } catch {
    return null;
  }
}

export type PublicDirectoryItem = {
  tradeName: string;
  branchName: string;
  neighborhood: string | null;
  whatsapp: string;
};

export type PublicDirectoryPage = {
  items: PublicDirectoryItem[];
  total: number;
  limit: number;
  offset: number;
};

@Injectable()
export class RestaurantRepository {
  constructor(
    private readonly database: Database,
    @Optional() @Inject(APP_ENV) private readonly env?: AppEnv,
  ) {}

  async createSite(input: {
    ownerId: string;
    legalName: string;
    tradeName: string;
    nit: string;
    email: string;
    phoneE164: string;
    establishmentName: string;
    branchName: string;
    addressLine: string;
    longitude: number;
    latitude: number;
  }): Promise<
    | {
        id: string;
        establishmentId: string;
        branchId: string;
        longitude: number;
        latitude: number;
      }
    | "conflict"
  > {
    const normalizedNit = normalizeNit(input.nit);
    if (normalizedNit === null) {
      throw new InvalidNitError();
    }
    const trialDays = this.env?.subscriptionTrialDays ?? 15;
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const restaurant = await client.query<{ id: string }>(
        `INSERT INTO restaurants (id, "legalName", "tradeName", nit, email, "phoneE164", status, "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'DRAFT', now(), now())
         RETURNING id`,
        [input.legalName, input.tradeName, normalizedNit, input.email, input.phoneE164],
      );
      const restaurantId = restaurant.rows[0]?.id;
      if (restaurantId === undefined) {
        throw new Error("No se pudo crear el restaurante");
      }
      const establishment = await client.query<{ id: string }>(
        `INSERT INTO establishments (id, "restaurantId", name, status, "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, 'DRAFT', now(), now())
         RETURNING id`,
        [restaurantId, input.establishmentName],
      );
      const establishmentId = establishment.rows[0]?.id;
      if (establishmentId === undefined) {
        throw new Error("No se pudo crear el establecimiento");
      }
      const branch = await client.query<{ id: string; longitude: number; latitude: number }>(
        `INSERT INTO branches (
           id, "establishmentId", name, "addressLine", location, status, "createdAt", "updatedAt"
         )
         VALUES (
           gen_random_uuid(), $1, $2, $3,
           ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography,
           'DRAFT', now(), now()
         )
         RETURNING id,
           ST_X(location::geometry)::float8 AS longitude,
           ST_Y(location::geometry)::float8 AS latitude`,
        [establishmentId, input.branchName, input.addressLine, input.longitude, input.latitude],
      );
      const created = branch.rows[0];
      if (created === undefined) {
        throw new Error("No se pudo crear la sucursal");
      }
      await client.query(
        `INSERT INTO restaurant_memberships (id, "restaurantId", "userId", role, status, "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, 'OWNER', 'ACTIVE', now(), now())`,
        [restaurantId, input.ownerId],
      );
      const trialPlan = await client.query<{ id: string; trialDays: number }>(
        `INSERT INTO subscription_plans (
           id, code, name, "priceCop", "periodDays", "trialDays", "maxBranches", "maxConcurrentOrders", active, "createdAt"
         ) VALUES (
           gen_random_uuid(), 'TRIAL_15D', 'Prueba gratuita 15 días', 0, 30, $1, 5, 20, true, now()
         )
         ON CONFLICT (code) DO UPDATE
           SET "priceCop" = 0,
               "trialDays" = EXCLUDED."trialDays",
               active = true
         RETURNING id, "trialDays"`,
        [trialDays],
      );
      const trialPlanRow = trialPlan.rows[0];
      if (trialPlanRow !== undefined) {
        const sub = await client.query<{ id: string }>(
          `INSERT INTO restaurant_subscriptions (
             id, "restaurantId", "planId", "priceCop", status, "isCurrent",
             "periodStartsAt", "periodEndsAt", "createdAt", "updatedAt"
           ) VALUES (
             gen_random_uuid(), $1, $2, 0, 'TRIAL', true,
             now(), now() + make_interval(days => $3), now(), now()
           )
           RETURNING id`,
          [restaurantId, trialPlanRow.id, trialPlanRow.trialDays],
        );
        const subId = sub.rows[0]?.id;
        if (subId !== undefined) {
          await client.query(
            `INSERT INTO subscription_events (
               id, "subscriptionId", "fromStatus", "toStatus", "actorId", reason, "createdAt"
             ) VALUES (
               gen_random_uuid(), $1, NULL, 'TRIAL', $2, 'auto_trial_15d', now()
             )`,
            [subId, input.ownerId],
          );
        }
      }
      await client.query("COMMIT");
      return {
        id: restaurantId,
        establishmentId,
        branchId: created.id,
        longitude: created.longitude,
        latitude: created.latitude,
      };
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

  async findSiteForMember(
    restaurantId: string,
    userId: string,
  ): Promise<{
    id: string;
    tradeName: string;
    establishmentId: string;
    branchId: string;
    longitude: number;
    latitude: number;
  } | null> {
    const result = await this.database.pool.query<{
      id: string;
      tradeName: string;
      establishmentId: string;
      branchId: string;
      longitude: number;
      latitude: number;
    }>(
      `SELECT r.id, r."tradeName", e.id AS "establishmentId", b.id AS "branchId",
              ST_X(b.location::geometry)::float8 AS longitude,
              ST_Y(b.location::geometry)::float8 AS latitude
       FROM restaurants r
       JOIN restaurant_memberships m ON m."restaurantId" = r.id
       JOIN establishments e ON e."restaurantId" = r.id
       JOIN branches b ON b."establishmentId" = e.id
       WHERE r.id = $1 AND m."userId" = $2 AND m.status = 'ACTIVE' AND b.location IS NOT NULL
       ORDER BY b."createdAt"
       LIMIT 1`,
      [restaurantId, userId],
    );
    return result.rows[0] ?? null;
  }

  async replaceHours(
    branchId: string,
    userId: string,
    slots: { weekday: number; opensMinute: number; closesMinute: number; closed: boolean }[],
  ): Promise<boolean> {
    const owned = await this.ownsBranch(branchId, userId);
    if (!owned) {
      return false;
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`DELETE FROM branch_hours WHERE "branchId" = $1`, [branchId]);
      for (const slot of slots) {
        await client.query(
          `INSERT INTO branch_hours (id, "branchId", weekday, "opensMinute", "closesMinute", closed)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5)`,
          [branchId, slot.weekday, slot.opensMinute, slot.closesMinute, slot.closed],
        );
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

  async activateBranch(branchId: string, userId: string): Promise<"ok" | "missing" | "unready"> {
    const result = await this.database.pool.query<{ hasPoint: boolean; hours: string }>(
      `SELECT b.location IS NOT NULL AS "hasPoint",
              (SELECT count(*) FROM branch_hours h WHERE h."branchId" = b.id)::text AS hours
       FROM branches b
       JOIN establishments e ON e.id = b."establishmentId"
       JOIN restaurant_memberships m ON m."restaurantId" = e."restaurantId"
       WHERE b.id = $1 AND m."userId" = $2 AND m.role = 'OWNER' AND m.status = 'ACTIVE'`,
      [branchId, userId],
    );
    const row = result.rows[0];
    if (row === undefined) {
      return "missing";
    }
    if (!row.hasPoint || Number(row.hours) < 1) {
      return "unready";
    }
    await this.database.pool.query(
      `UPDATE branches SET status = 'ACTIVE', "updatedAt" = now() WHERE id = $1`,
      [branchId],
    );
    return "ok";
  }

  async submitRestaurant(restaurantId: string, userId: string): Promise<boolean> {
    const result = await this.database.pool.query(
      `UPDATE restaurants r SET status = 'PENDING_REVIEW', "updatedAt" = now()
       FROM restaurant_memberships m
       WHERE r.id = m."restaurantId" AND r.id = $1 AND m."userId" = $2
         AND m.role = 'OWNER' AND m.status = 'ACTIVE' AND r.status = 'DRAFT'`,
      [restaurantId, userId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async activateRestaurant(restaurantId: string): Promise<boolean> {
    if (!UUID_PATTERN.test(restaurantId)) {
      return false;
    }
    const result = await this.database.pool.query(
      `UPDATE restaurants SET status = 'ACTIVE', "reviewNote" = NULL, "updatedAt" = now()
       WHERE id = $1 AND status = 'PENDING_REVIEW'`,
      [restaurantId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async returnRestaurantToDraft(input: {
    restaurantId: string;
    actorId: string;
    reason: string;
  }): Promise<boolean> {
    if (!UUID_PATTERN.test(input.restaurantId)) {
      return false;
    }
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        `UPDATE restaurants
         SET status = 'DRAFT', "reviewNote" = $2, "updatedAt" = now()
         WHERE id = $1 AND status = 'PENDING_REVIEW'`,
        [input.restaurantId, input.reason],
      );
      if ((updated.rowCount ?? 0) === 0) {
        await client.query("ROLLBACK");
        return false;
      }
      await client.query(
        `INSERT INTO audit_logs
          (id, "actorId", "actorKind", action, "entityType", "entityId", reason, diff, "createdAt")
         VALUES (gen_random_uuid(), $1, 'ADMIN'::"ActorKind", 'restaurant.returned_to_draft', 'restaurant', $2, $3, $4::jsonb, now())`,
        [
          input.actorId,
          input.restaurantId,
          input.reason,
          JSON.stringify({ status: { from: "PENDING_REVIEW", to: "DRAFT" } }),
        ],
      );
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listForAdmin(input: {
    status: AdminRestaurantStatusFilter;
    limit: number;
    cursor?: AdminRestaurantCursor;
  }): Promise<AdminRestaurantListPage> {
    const fetchLimit = input.limit + 1;
    const result = await this.database.pool.query<{
      id: string;
      tradeName: string;
      legalName: string;
      nit: string;
      email: string;
      phoneE164: string;
      status: string;
      createdAt: Date | string;
      branches: AdminRestaurantBranchSummary[];
    }>(
      `SELECT
         r.id,
         r."tradeName",
         r."legalName",
         r.nit,
         r.email,
         r."phoneE164",
         r.status::text AS status,
         date_trunc('milliseconds', r."createdAt") AS "createdAt",
         COALESCE(
           (
             SELECT json_agg(
               json_build_object(
                 'id', b.id,
                 'name', b.name,
                 'addressLine', b."addressLine",
                 'hasLocation', (b.location IS NOT NULL),
                 'hasHours', EXISTS (SELECT 1 FROM branch_hours h WHERE h."branchId" = b.id),
                 'status', b.status::text
               )
               ORDER BY b."createdAt" ASC, b.id ASC
             )
             FROM establishments e
             JOIN branches b ON b."establishmentId" = e.id
             WHERE e."restaurantId" = r.id
           ),
           '[]'::json
         ) AS branches
       FROM restaurants r
       WHERE r.status = $1::"RestaurantStatus"
         AND (
           $2::timestamptz IS NULL
           OR (date_trunc('milliseconds', r."createdAt"), r.id) > ($2::timestamptz, $3::uuid)
         )
       ORDER BY date_trunc('milliseconds', r."createdAt") ASC, r.id ASC
       LIMIT $4`,
      [input.status, input.cursor?.createdAt ?? null, input.cursor?.id ?? null, fetchLimit],
    );

    const hasMore = result.rows.length > input.limit;
    const sliced = hasMore ? result.rows.slice(0, input.limit) : result.rows;
    const items: AdminRestaurantListItem[] = sliced.map((row) => ({
      id: row.id,
      tradeName: row.tradeName,
      legalName: row.legalName,
      nit: row.nit,
      email: row.email,
      phoneE164: row.phoneE164,
      status: row.status,
      createdAt:
        row.createdAt instanceof Date
          ? row.createdAt.toISOString()
          : new Date(row.createdAt).toISOString(),
      branches: Array.isArray(row.branches) ? row.branches : [],
    }));
    const last = items[items.length - 1];
    const nextCursor =
      hasMore && last !== undefined
        ? encodeAdminRestaurantCursor({ createdAt: last.createdAt, id: last.id })
        : null;
    return { items, nextCursor };
  }

  private async ownsBranch(branchId: string, userId: string): Promise<boolean> {
    const result = await this.database.pool.query(
      `SELECT 1
       FROM branches b
       JOIN establishments e ON e.id = b."establishmentId"
       JOIN restaurant_memberships m ON m."restaurantId" = e."restaurantId"
       WHERE b.id = $1 AND m."userId" = $2 AND m.role = 'OWNER' AND m.status = 'ACTIVE'`,
      [branchId, userId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async findForMember(
    restaurantId: string,
    userId: string,
    options?: { allowOnboarding?: boolean },
  ): Promise<VisibleRestaurant | null> {
    const allowedStatuses = options?.allowOnboarding
      ? ["ACTIVE", "DRAFT", "PENDING_REVIEW"]
      : ["ACTIVE"];
    const result = await this.database.pool.query<VisibleRestaurant>(
      `SELECT r.id, r."tradeName"
       FROM restaurants r
       JOIN restaurant_memberships m ON m."restaurantId" = r.id
       WHERE r.id = $1 AND m."userId" = $2 AND m.status = 'ACTIVE'
         AND r.status = ANY($3::"RestaurantStatus"[])`,
      [restaurantId, userId, allowedStatuses],
    );
    return result.rows[0] ?? null;
  }

  async changeRole(input: {
    restaurantId: string;
    actorId: string;
    targetUserId: string;
    role: "OWNER" | "MANAGER" | "OPERATOR";
  }): Promise<{ membershipId: string; from: string; to: string } | null> {
    const actor = await this.database.pool.query<{ role: string }>(
      `SELECT role::text AS role FROM restaurant_memberships
       WHERE "restaurantId" = $1 AND "userId" = $2 AND status = 'ACTIVE'`,
      [input.restaurantId, input.actorId],
    );
    if (actor.rows[0]?.role !== "OWNER") {
      return null;
    }
    const current = await this.database.pool.query<{ id: string; role: string }>(
      `SELECT id, role::text AS role FROM restaurant_memberships
       WHERE "restaurantId" = $1 AND "userId" = $2`,
      [input.restaurantId, input.targetUserId],
    );
    const membership = current.rows[0];
    if (membership === undefined) {
      return null;
    }
    await this.database.pool.query(
      `UPDATE restaurant_memberships SET role = $2::"MembershipRole", "updatedAt" = now() WHERE id = $1`,
      [membership.id, input.role],
    );
    return { membershipId: membership.id, from: membership.role, to: input.role };
  }

  async listBranchesForUser(userId: string): Promise<MyBranchItem[] | "forbidden"> {
    const memberCheck = await this.database.pool.query<{ id: string }>(
      `SELECT id FROM restaurant_memberships WHERE "userId" = $1 AND status = 'ACTIVE' LIMIT 1`,
      [userId],
    );
    if (memberCheck.rows.length === 0) {
      return "forbidden";
    }
    const result = await this.database.pool.query<MyBranchItem>(
      `SELECT
         b.id,
         r.id AS "restaurantId",
         r."tradeName" AS "restaurantName",
         r.status::text AS "restaurantStatus",
         r."reviewNote" AS "reviewNote",
         e.name AS "establishmentName",
         b.name,
         b."addressLine",
         b."publicPhone",
         (b."publicPhone" IS NOT NULL AND ${ACTIVE_PUBLIC_PHONE_AUTHORIZATION_SQL}) AS "publicPhoneAuthorized",
         m.role::text AS "membershipRole",
         b.status::text AS status,
         COALESCE(
           (
             SELECT json_agg(
               json_build_object(
                 'weekday', h.weekday,
                 'opensMinute', h."opensMinute",
                 'closesMinute', h."closesMinute",
                 'closed', h.closed
               )
               ORDER BY h.weekday ASC, h."opensMinute" ASC
             )
             FROM branch_hours h
             WHERE h."branchId" = b.id
           ),
           '[]'::json
         ) AS hours
       FROM branches b
       JOIN establishments e ON e.id = b."establishmentId"
       JOIN restaurants r ON r.id = e."restaurantId"
       JOIN restaurant_memberships m ON m."restaurantId" = r.id
       WHERE m."userId" = $1 AND m.status = 'ACTIVE'
       ORDER BY b."createdAt" DESC`,
      [userId],
    );
    return result.rows;
  }

  async updateBranchPublicPhone(input: {
    restaurantId: string;
    branchId: string;
    actorId: string;
    publicPhone: string | null;
    /** ORDEN 042: evidencia de la autorización (solo se usa cuando publicPhone no es null). */
    evidence?: { ip?: string; userAgent?: string };
  }): Promise<{
    branchId: string;
    hadPublicPhone: boolean;
    publicPhone: string | null;
    publicationAuthorized: boolean;
  } | null> {
    try {
      // Una sola sentencia con CTE: actualizar el número, revocar las autorizaciones activas y, si
      // hay número, registrar la nueva autorización. Es atómica y bloquea la fila de la sucursal.
      const result = await this.database.pool.query<{
        branchId: string;
        hadPublicPhone: boolean;
        publicPhone: string | null;
        authorizationId: string | null;
      }>(
        `WITH target AS (
           SELECT b.id, (b."publicPhone" IS NOT NULL) AS "hadPublicPhone"
           FROM branches b
           JOIN establishments e ON e.id = b."establishmentId"
           JOIN restaurant_memberships m ON m."restaurantId" = e."restaurantId"
           WHERE b.id = $1
             AND e."restaurantId" = $2
             AND m."userId" = $3
             AND m.role = 'OWNER'
             AND m.status = 'ACTIVE'
           FOR UPDATE OF b
         ),
         updated AS (
           UPDATE branches b
           SET "publicPhone" = $4, "updatedAt" = now()
           FROM target t
           WHERE b.id = t.id
           RETURNING b.id AS "branchId", t."hadPublicPhone", b."publicPhone"
         ),
         revoked AS (
           UPDATE branch_public_phone_authorizations a
           SET "revokedAt" = now(), "revokedById" = $3
           FROM target t
           WHERE a."branchId" = t.id AND a."revokedAt" IS NULL
           RETURNING a.id
         ),
         granted AS (
           INSERT INTO branch_public_phone_authorizations (
             id, "branchId", "phoneE164", "statementVersion", "grantedById", "grantedAt", ip, "userAgent"
           )
           SELECT gen_random_uuid(), t.id, $4, $5, $3, now(), $6, $7
           FROM target t
           WHERE $4::varchar IS NOT NULL
           RETURNING id
         )
         SELECT u."branchId", u."hadPublicPhone", u."publicPhone",
                (SELECT id FROM granted) AS "authorizationId",
                (SELECT count(*) FROM revoked) AS "revokedCount"
         FROM updated u`,
        [
          input.branchId,
          input.restaurantId,
          input.actorId,
          input.publicPhone,
          PUBLIC_PHONE_PUBLICATION_STATEMENT_VERSION,
          input.evidence?.ip ?? null,
          input.evidence?.userAgent ?? null,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) {
        return null;
      }
      return {
        branchId: row.branchId,
        hadPublicPhone: row.hadPublicPhone,
        publicPhone: row.publicPhone,
        publicationAuthorized: row.publicPhone !== null && row.authorizationId !== null,
      };
    } catch (error) {
      if (pgCode(error) === "22P02") {
        return null;
      }
      throw error;
    }
  }

  async listPublicRestaurants(input: {
    q: string | null;
    limit: number;
    offset: number;
  }): Promise<PublicDirectoryPage> {
    const whereClauses = [
      `r.status = 'ACTIVE'`,
      `b.status = 'ACTIVE'`,
      `b."publicPhone" IS NOT NULL`,
      `b."publicPhone" <> ''`,
      ACTIVE_PUBLIC_PHONE_AUTHORIZATION_SQL,
    ];
    const filterParams: unknown[] = [];
    if (input.q !== null) {
      filterParams.push(`%${escapeLikePattern(input.q)}%`);
      const idx = String(filterParams.length);
      whereClauses.push(
        `(r."tradeName" ILIKE $${idx} ESCAPE '\\' OR b.name ILIKE $${idx} ESCAPE '\\' OR COALESCE(b.neighborhood, '') ILIKE $${idx} ESCAPE '\\')`,
      );
    }
    const whereSql = whereClauses.join(" AND ");

    const countResult = await this.database.pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total
       FROM branches b
       JOIN establishments e ON e.id = b."establishmentId"
       JOIN restaurants r ON r.id = e."restaurantId"
       WHERE ${whereSql}`,
      filterParams,
    );
    const total = countResult.rows[0]?.total ?? 0;

    const limitParam = String(filterParams.length + 1);
    const offsetParam = String(filterParams.length + 2);
    const rowsResult = await this.database.pool.query<PublicDirectoryItem>(
      `SELECT
         r."tradeName" AS "tradeName",
         b.name AS "branchName",
         b.neighborhood AS "neighborhood",
         b."publicPhone" AS "whatsapp"
       FROM branches b
       JOIN establishments e ON e.id = b."establishmentId"
       JOIN restaurants r ON r.id = e."restaurantId"
       WHERE ${whereSql}
       ORDER BY lower(r."tradeName") ASC, lower(b.name) ASC, b.id ASC
       LIMIT $${limitParam} OFFSET $${offsetParam}`,
      [...filterParams, input.limit, input.offset],
    );

    // Lista blanca estricta: nunca se exponen ids internos, NIT, correo, razón social,
    // phoneE164 privado, dirección exacta, coordenadas, horarios ni estados.
    const items: PublicDirectoryItem[] = rowsResult.rows.map((row) => ({
      tradeName: row.tradeName,
      branchName: row.branchName,
      neighborhood: row.neighborhood,
      whatsapp: row.whatsapp,
    }));

    return {
      items,
      total,
      limit: input.limit,
      offset: input.offset,
    };
  }
}

function pgCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}
