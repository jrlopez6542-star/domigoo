import {
  findPublicLegalDocument,
  listLegalAcceptance,
  recordLegalAcceptance,
} from "./legal-acceptance.js";
import { createHash } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { redactDiff } from "../audit/redact-diff.js";
import { Database } from "../database.js";
import {
  CURRENT_LEGAL_DOCUMENT_ORDER_BY,
  CURRENT_LEGAL_DOCUMENT_WHERE_SQL,
  SELECT_ALL_CURRENT_LEGAL_DOCUMENTS_SQL,
  expectedLegalDocumentKindForPurpose,
  hasLegalDocumentDraftMarkers,
  type LegalDocumentStatus,
} from "./legal-documents.js";

export const GEOLOCATION_REVOKED_IN_SERVICE_AUDIT_ACTION = "courier.geolocation_revoked_in_service";
export const GEOLOCATION_REVOKED_IN_SERVICE_REASON = "geolocation_consent_revoked_in_service";
export const OPERATIONS_GEO_REVOKED_TEMPLATE = "OPERATIONS_COURIER_GEO_REVOKED_IN_SERVICE";

export type LegalDocument = {
  id: string;
  kind: string;
  version: string;
  contentHash: string;
};

export type LegalDocumentLifecycleRecord = LegalDocument & {
  status: LegalDocumentStatus;
  effectiveFrom: string | null;
};

export type InsertDocumentResult = LegalDocumentLifecycleRecord | "conflict" | "has_draft_markers";

export type PublishDraftResult =
  LegalDocumentLifecycleRecord | "missing" | "invalid" | "not_draft" | "has_draft_markers";

export type InsertConsentResult =
  | { id: string; legalDocumentId: string }
  | "missing"
  | "invalid"
  | "wrong_kind"
  | { kind: "outdated"; currentLegalDocumentId: string }
  | { kind: "not_current"; currentLegalDocumentId?: string };

const STRICT_CURRENT_PURPOSES = new Set(["ORDER_CONTACT", "MARKETING"]);

@Injectable()
export class PrivacyRepository {
  constructor(private readonly database: Database) {}

  async insertDocument(input: {
    kind: string;
    version: string;
    content: string;
    status?: "DRAFT" | "PUBLISHED";
    effectiveFrom?: Date;
    actorId?: string;
  }): Promise<InsertDocumentResult> {
    const status: "DRAFT" | "PUBLISHED" = input.status ?? "DRAFT";
    if (status === "PUBLISHED" && hasLegalDocumentDraftMarkers(input.content)) {
      return "has_draft_markers";
    }
    const contentHash = createHash("sha256").update(input.content).digest("hex");
    const effectiveFromParam = status === "PUBLISHED" ? (input.effectiveFrom ?? null) : null;

    const executeInsert = async (
      queryFn: (
        sql: string,
        params?: unknown[],
      ) => Promise<{
        rows: Array<{
          id: string;
          kind: string;
          version: string;
          contentHash: string;
          status?: string;
          effectiveFrom?: Date | string | null;
        }>;
      }>,
    ): Promise<LegalDocumentLifecycleRecord> => {
      const result = await queryFn(
        `INSERT INTO legal_documents (id, kind, version, "contentHash", content, status, "publishedAt", "effectiveFrom")
         VALUES (
           gen_random_uuid(),
           $1::"LegalDocumentKind",
           $2,
           $3,
           $4,
           $5::"LegalDocumentStatus",
           GREATEST(
             clock_timestamp(),
             COALESCE(
               (SELECT MAX("publishedAt") + interval '1 millisecond'
                FROM legal_documents
                WHERE kind = $1::"LegalDocumentKind"),
               clock_timestamp()
             )
           ),
           CASE
             WHEN $5::"LegalDocumentStatus" = 'PUBLISHED'::"LegalDocumentStatus"
               THEN COALESCE($6::timestamptz, now())
             ELSE NULL
           END
         )
         RETURNING id, kind::text AS kind, version, "contentHash", status::text AS status, "effectiveFrom"`,
        [input.kind, input.version, contentHash, input.content, status, effectiveFromParam],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("No se pudo guardar el documento legal");
      }
      const resolvedStatus = (row.status ?? status) as LegalDocumentStatus;
      const resolvedEffective =
        row.effectiveFrom === null || row.effectiveFrom === undefined
          ? null
          : row.effectiveFrom instanceof Date
            ? row.effectiveFrom.toISOString()
            : new Date(row.effectiveFrom).toISOString();

      if (input.actorId !== undefined) {
        const action =
          resolvedStatus === "DRAFT" ? "legal_document.draft_created" : "legal_document.published";
        const diff = redactDiff({
          kind: row.kind,
          version: row.version,
          status: resolvedStatus,
          effectiveFrom: resolvedEffective,
        });
        await queryFn(
          `INSERT INTO audit_logs
            (id, "actorId", "actorKind", action, "entityType", "entityId", diff, "createdAt")
           VALUES (gen_random_uuid(), $1, 'ADMIN', $2, 'legal_document', $3, $4::jsonb, now())`,
          [input.actorId, action, row.id, JSON.stringify(diff)],
        );
      }

      return {
        id: row.id,
        kind: row.kind,
        version: row.version,
        contentHash: row.contentHash,
        status: resolvedStatus,
        effectiveFrom: resolvedEffective,
      };
    };

    try {
      if (typeof this.database.pool.connect === "function" && input.actorId !== undefined) {
        const client = await this.database.pool.connect();
        try {
          await client.query("BEGIN");
          const created = await executeInsert((sql, params) => client.query(sql, params));
          await client.query("COMMIT");
          return created;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      }
      return await executeInsert((sql, params) => this.database.pool.query(sql, params));
    } catch (error) {
      if (pgCode(error) === "23505") {
        return "conflict";
      }
      throw error;
    }
  }

  async publishDraftDocument(input: {
    id: string;
    actorId: string;
    effectiveFrom?: Date;
  }): Promise<PublishDraftResult> {
    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const found = await client.query<{
        id: string;
        kind: string;
        version: string;
        contentHash: string;
        content: string | null;
        status: string;
      }>(
        `SELECT id, kind::text AS kind, version, "contentHash", content, status::text AS status
         FROM legal_documents
         WHERE id = $1
         FOR UPDATE`,
        [input.id],
      );
      const doc = found.rows[0];
      if (doc === undefined) {
        await client.query("ROLLBACK");
        return "missing";
      }
      if (doc.status !== "DRAFT") {
        await client.query("ROLLBACK");
        return "not_draft";
      }
      if (
        doc.content === null ||
        doc.content.trim() === "" ||
        hasLegalDocumentDraftMarkers(doc.content)
      ) {
        await client.query("ROLLBACK");
        return "has_draft_markers";
      }

      const updated = await client.query<{
        id: string;
        kind: string;
        version: string;
        contentHash: string;
        status: string;
        effectiveFrom: Date | string | null;
      }>(
        `UPDATE legal_documents
         SET status = 'PUBLISHED'::"LegalDocumentStatus",
             "publishedAt" = GREATEST(
               clock_timestamp(),
               COALESCE(
                 (SELECT MAX("publishedAt") + interval '1 millisecond'
                  FROM legal_documents
                  WHERE kind = $2::"LegalDocumentKind" AND id <> $1),
                 clock_timestamp()
               )
             ),
             "effectiveFrom" = COALESCE($3::timestamptz, now())
         WHERE id = $1
         RETURNING id, kind::text AS kind, version, "contentHash", status::text AS status, "effectiveFrom"`,
        [doc.id, doc.kind, input.effectiveFrom ?? null],
      );
      const published = updated.rows[0];
      if (published === undefined) {
        throw new Error("No se pudo publicar el borrador del documento legal");
      }
      const effectiveIso =
        published.effectiveFrom === null
          ? null
          : published.effectiveFrom instanceof Date
            ? published.effectiveFrom.toISOString()
            : new Date(published.effectiveFrom).toISOString();

      const diff = redactDiff({
        from: "DRAFT",
        to: "PUBLISHED",
        kind: published.kind,
        version: published.version,
        effectiveFrom: effectiveIso,
      });
      await client.query(
        `INSERT INTO audit_logs
          (id, "actorId", "actorKind", action, "entityType", "entityId", diff, "createdAt")
         VALUES (gen_random_uuid(), $1, 'ADMIN', 'legal_document.published', 'legal_document', $2, $3::jsonb, now())`,
        [input.actorId, published.id, JSON.stringify(diff)],
      );

      await client.query("COMMIT");
      return {
        id: published.id,
        kind: published.kind,
        version: published.version,
        contentHash: published.contentHash,
        status: "PUBLISHED",
        effectiveFrom: effectiveIso,
      };
    } catch (error) {
      await client.query("ROLLBACK");
      if (pgCode(error) === "22P02") {
        return "invalid";
      }
      throw error;
    } finally {
      client.release();
    }
  }

  getPublicDocument(kind: Parameters<typeof findPublicLegalDocument>[1]) {
    return findPublicLegalDocument(this.database.pool, kind);
  }

  getLegalAcceptance(userId: string) {
    return listLegalAcceptance(this.database.pool, userId);
  }

  acceptLegalDocument(input: Parameters<typeof recordLegalAcceptance>[1]) {
    return recordLegalAcceptance(this.database.pool, input);
  }

  async listCurrentDocuments(): Promise<LegalDocument[]> {
    const result = await this.database.pool.query<LegalDocument>(
      SELECT_ALL_CURRENT_LEGAL_DOCUMENTS_SQL,
    );
    return result.rows;
  }

  async insertConsent(input: {
    userId: string;
    legalDocumentId: string;
    purpose: string;
    channel: string;
    ip?: string;
    userAgent?: string;
  }): Promise<InsertConsentResult> {
    const expectedKind = expectedLegalDocumentKindForPurpose(input.purpose);
    if (expectedKind === null) {
      return "invalid";
    }
    const isStrictCurrentPurpose = STRICT_CURRENT_PURPOSES.has(input.purpose);

    try {
      const result = await this.database.pool.query<{
        targetId: string | null;
        targetKind: string | null;
        targetStatus?: string | null;
        targetIsCurrent?: boolean | null;
        currentId: string | null;
        consentId: string | null;
        legalDocumentId: string | null;
      }>(
        `WITH target AS (
           SELECT id, kind, status, "effectiveFrom",
                  (${CURRENT_LEGAL_DOCUMENT_WHERE_SQL}) AS "isCurrent"
           FROM legal_documents
           WHERE id = $2
         ),
         current_doc AS (
           SELECT id
           FROM legal_documents
           WHERE kind = $7::"LegalDocumentKind"
             AND ${CURRENT_LEGAL_DOCUMENT_WHERE_SQL}
           ORDER BY ${CURRENT_LEGAL_DOCUMENT_ORDER_BY}
           LIMIT 1
         ),
         inserted AS (
           INSERT INTO consent_records (
             id, "userId", "legalDocumentId", purpose, channel, "grantedAt", ip, "userAgent"
           )
           SELECT gen_random_uuid(), $1, target.id, $3::"ConsentPurpose", $4::"ConsentChannel", now(), $5, $6
           FROM target
           JOIN current_doc ON current_doc.id = target.id
           WHERE target.kind = $7::"LegalDocumentKind"
             AND target.status = 'PUBLISHED'::"LegalDocumentStatus"
             AND target."effectiveFrom" IS NOT NULL
             AND target."effectiveFrom" <= now()
           RETURNING id, "legalDocumentId"
         )
         SELECT
           (SELECT id FROM target) AS "targetId",
           (SELECT kind::text FROM target) AS "targetKind",
           (SELECT status::text FROM target) AS "targetStatus",
           (SELECT "isCurrent" FROM target) AS "targetIsCurrent",
           (SELECT id FROM current_doc) AS "currentId",
           (SELECT id FROM inserted) AS "consentId",
           (SELECT "legalDocumentId" FROM inserted) AS "legalDocumentId"`,
        [
          input.userId,
          input.legalDocumentId,
          input.purpose,
          input.channel,
          input.ip ?? null,
          input.userAgent ?? null,
          expectedKind,
        ],
      );
      const row = result.rows[0];
      if (row === undefined) {
        throw new Error("No se pudo registrar el consentimiento");
      }
      if (row.consentId !== null && row.legalDocumentId !== null) {
        return { id: row.consentId, legalDocumentId: row.legalDocumentId };
      }

      // P2: ORDER_CONTACT y MARKETING exigen documento del tipo esperado, PUBLISHED y vigente;
      // cualquier incumplimiento (sin vigente, DRAFT, RETIRED, tipo incorrecto o no vigente) -> 422 LEGAL_DOCUMENT_NOT_CURRENT.
      if (isStrictCurrentPurpose) {
        return {
          kind: "not_current",
          ...(row.currentId !== null ? { currentLegalDocumentId: row.currentId } : {}),
        };
      }

      if (row.targetId === null) {
        if (row.currentId === null) {
          return { kind: "not_current" };
        }
        return "missing";
      }
      if (row.targetKind !== expectedKind) {
        return "wrong_kind";
      }
      if (
        (row.targetStatus !== undefined &&
          row.targetStatus !== null &&
          row.targetStatus !== "PUBLISHED") ||
        row.targetIsCurrent === false
      ) {
        return {
          kind: "not_current",
          ...(row.currentId !== null ? { currentLegalDocumentId: row.currentId } : {}),
        };
      }
      if (row.currentId === null) {
        return { kind: "not_current" };
      }
      return { kind: "outdated", currentLegalDocumentId: row.currentId };
    } catch (error) {
      const code = pgCode(error);
      if (code === "22P02") {
        return "invalid";
      }
      if (code === "23503") {
        return "missing";
      }
      throw error;
    }
  }

  async revokeCurrentGeolocation(userId: string): Promise<boolean> {
    // La identidad viene de la sesión. Reutilizar G1 mantiene en una sola transacción
    // la revocación, el turno, las ofertas y el aviso a operaciones, sin tocar el pedido.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const id = await this.findCurrentConsentId(userId, "GEOLOCATION");
      if (id === null) {
        return true; // Reintento idempotente: no genera otro aviso ni otra auditoría.
      }
      await this.revoke(id, userId);
      // Verificar el estado, incluso si otra petición revocó el mismo ID en paralelo.
    }
    return !(await this.isCurrent(userId, "GEOLOCATION"));
  }

  async revoke(id: string, userId: string): Promise<boolean> {
    if (typeof this.database.pool.connect !== "function") {
      try {
        const result = await this.database.pool.query<{ id: string }>(
          `WITH target AS (
             UPDATE consent_records SET "revokedAt" = now()
             WHERE id = $1 AND "userId" = $2 AND "revokedAt" IS NULL
             RETURNING id, purpose::text AS purpose
           ),
           revoke_siblings AS (
             UPDATE consent_records SET "revokedAt" = now()
             WHERE "userId" = $2
               AND purpose = 'GEOLOCATION'
               AND id <> $1
               AND "revokedAt" IS NULL
               AND EXISTS (SELECT 1 FROM target WHERE purpose = 'GEOLOCATION')
           ),
           offline_courier AS (
             UPDATE courier_availabilities
             SET state = 'OFFLINE',
                 location = NULL,
                 "recordedAt" = NULL,
                 "accuracyM" = NULL,
                 "consentId" = NULL,
                 "updatedAt" = now()
             WHERE "courierId" IN (SELECT id FROM couriers WHERE "userId" = $2)
               AND EXISTS (SELECT 1 FROM target WHERE purpose = 'GEOLOCATION')
           )
           SELECT id FROM target`,
          [id, userId],
        );
        return (result.rowCount ?? 0) > 0;
      } catch (error) {
        if (pgCode(error) === "22P02") {
          return false;
        }
        throw error;
      }
    }

    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const target = await client.query<{ id: string; purpose: string }>(
        `UPDATE consent_records SET "revokedAt" = now()
         WHERE id = $1 AND "userId" = $2 AND "revokedAt" IS NULL
         RETURNING id, purpose::text AS purpose`,
        [id, userId],
      );
      const revoked = target.rows[0];
      if (revoked === undefined) {
        await client.query("ROLLBACK");
        return false;
      }

      if (revoked.purpose === "GEOLOCATION") {
        await client.query(
          `UPDATE consent_records SET "revokedAt" = now()
           WHERE "userId" = $1
             AND purpose = 'GEOLOCATION'
             AND id <> $2
             AND "revokedAt" IS NULL`,
          [userId, id],
        );
        await this.handleGeolocationRevocationInTx(client, {
          userId,
          actorUserId: userId,
          actorKind: "COURIER",
          source: "consent_revoke",
          consentId: id,
        });
      }

      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      if (pgCode(error) === "22P02") {
        return false;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async handleGeolocationRevocationInTx(
    client: PoolClient,
    input: {
      userId: string;
      actorUserId: string;
      actorKind: "COURIER" | "ADMIN" | "SYSTEM";
      source: "consent_revoke" | "dsr_revocation";
      consentId?: string;
      dsrId?: string;
    },
  ): Promise<void> {
    // Mismo orden de bloqueo que setAvailability / setCourierSuspension: couriers -> courier_availabilities
    const courierRes = await client.query<{ id: string }>(
      `SELECT id FROM couriers WHERE "userId" = $1 FOR UPDATE`,
      [input.userId],
    );
    const courier = courierRes.rows[0];
    if (courier === undefined) {
      return;
    }

    const availabilityRes = await client.query<{ state: string }>(
      `SELECT state::text AS state
       FROM courier_availabilities
       WHERE "courierId" = $1
       FOR UPDATE`,
      [courier.id],
    );
    const previousAvailabilityState = availabilityRes.rows[0]?.state ?? null;

    const activeOrdersRes = await client.query<{
      id: string;
      referenceCode: string;
      status: string;
    }>(
      `SELECT id, "referenceCode", status::text AS status
       FROM orders
       WHERE "assignedCourierId" = $1
         AND status IN ('ACCEPTED', 'ARRIVING_PICKUP', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF')
       ORDER BY "updatedAt" DESC`,
      [courier.id],
    );

    // Retira ofertas pendientes para que el domiciliario no pueda recibir ni aceptar nuevas asignaciones.
    await client.query(
      `UPDATE dispatch_offers
       SET status = 'CANCELLED', "respondedAt" = now()
       WHERE "courierId" = $1 AND status = 'PENDING'`,
      [courier.id],
    );

    // Pasa a OFFLINE y limpia la ubicación vigente para impedir nuevos emparejamientos o lecturas de posición.
    await client.query(
      `UPDATE courier_availabilities
       SET state = 'OFFLINE',
           location = NULL,
           "recordedAt" = NULL,
           "accuracyM" = NULL,
           "consentId" = NULL,
           "updatedAt" = now()
       WHERE "courierId" = $1`,
      [courier.id],
    );

    const activeOrders = activeOrdersRes.rows;
    const inService = previousAvailabilityState === "ON_SERVICE" || activeOrders.length > 0;
    if (!inService) {
      return;
    }

    const opsAdminsRes = await client.query<{ userId: string }>(
      `SELECT "userId"
       FROM admin_profiles
       WHERE role IN ('OPERATIONS', 'SUPERADMIN')`,
    );

    if (activeOrders.length > 0) {
      for (const order of activeOrders) {
        const auditDiff = redactDiff({
          courierId: courier.id,
          orderId: order.id,
          referenceCode: order.referenceCode,
          orderStatus: order.status,
          previousAvailabilityState,
          source: input.source,
          ...(input.consentId !== undefined ? { consentId: input.consentId } : {}),
          ...(input.dsrId !== undefined ? { dsrId: input.dsrId } : {}),
        });
        await client.query(
          `INSERT INTO audit_logs
            (id, "actorId", "actorKind", action, "entityType", "entityId", reason, diff, "createdAt")
           VALUES (
             gen_random_uuid(), $1, $2::"ActorKind", $3, 'order', $4, $5, $6::jsonb, now()
           )`,
          [
            input.actorUserId,
            input.actorKind,
            GEOLOCATION_REVOKED_IN_SERVICE_AUDIT_ACTION,
            order.id,
            GEOLOCATION_REVOKED_IN_SERVICE_REASON,
            JSON.stringify(auditDiff),
          ],
        );

        const outboxPayload = JSON.stringify({
          courierId: courier.id,
          orderId: order.id,
          referenceCode: order.referenceCode,
          orderStatus: order.status,
          reason: GEOLOCATION_REVOKED_IN_SERVICE_REASON,
        });
        for (const admin of opsAdminsRes.rows) {
          await client.query(
            `INSERT INTO notification_outbox (
               id, "userId", template, payload, status, "attemptCount", "availableAt", "createdAt"
             ) VALUES (gen_random_uuid(), $1, $2, $3::jsonb, 'PENDING', 0, now(), now())`,
            [admin.userId, OPERATIONS_GEO_REVOKED_TEMPLATE, outboxPayload],
          );
        }
      }
      return;
    }

    const fallbackDiff = redactDiff({
      courierId: courier.id,
      orderId: null,
      referenceCode: null,
      orderStatus: null,
      previousAvailabilityState,
      source: input.source,
      ...(input.consentId !== undefined ? { consentId: input.consentId } : {}),
      ...(input.dsrId !== undefined ? { dsrId: input.dsrId } : {}),
    });
    await client.query(
      `INSERT INTO audit_logs
        (id, "actorId", "actorKind", action, "entityType", "entityId", reason, diff, "createdAt")
       VALUES (
         gen_random_uuid(), $1, $2::"ActorKind", $3, 'courier', $4, $5, $6::jsonb, now()
       )`,
      [
        input.actorUserId,
        input.actorKind,
        GEOLOCATION_REVOKED_IN_SERVICE_AUDIT_ACTION,
        courier.id,
        GEOLOCATION_REVOKED_IN_SERVICE_REASON,
        JSON.stringify(fallbackDiff),
      ],
    );
    const fallbackPayload = JSON.stringify({
      courierId: courier.id,
      orderId: null,
      referenceCode: null,
      orderStatus: null,
      reason: GEOLOCATION_REVOKED_IN_SERVICE_REASON,
    });
    for (const admin of opsAdminsRes.rows) {
      await client.query(
        `INSERT INTO notification_outbox (
           id, "userId", template, payload, status, "attemptCount", "availableAt", "createdAt"
         ) VALUES (gen_random_uuid(), $1, $2, $3::jsonb, 'PENDING', 0, now(), now())`,
        [admin.userId, OPERATIONS_GEO_REVOKED_TEMPLATE, fallbackPayload],
      );
    }
  }

  async findCurrentConsentId(userId: string, purpose: string): Promise<string | null> {
    const result = await this.database.pool.query<{ id: string }>(
      `SELECT id FROM consent_records
       WHERE "userId" = $1 AND purpose = $2::"ConsentPurpose" AND "revokedAt" IS NULL
       ORDER BY "grantedAt" DESC
       LIMIT 1`,
      [userId, purpose],
    );
    return result.rows[0]?.id ?? null;
  }

  async isCurrent(userId: string, purpose: string): Promise<boolean> {
    return (await this.findCurrentConsentId(userId, purpose)) !== null;
  }

  async createDataSubjectRequest(input: {
    userId: string;
    type: string;
    note?: string;
  }): Promise<{ id: string; type: string; status: "OPEN" }> {
    const res = await this.database.pool.query<{ id: string; type: string }>(
      `INSERT INTO data_subject_requests (id, "userId", type, status, note, "openedAt")
       VALUES (gen_random_uuid(), $1, $2::"DataSubjectRequestType", 'OPEN', $3, now())
       RETURNING id, type::text AS type`,
      [input.userId, input.type, input.note ?? null],
    );
    const row = res.rows[0];
    if (row === undefined) {
      throw new Error("No se pudo crear la solicitud de habeas data");
    }
    await this.database.pool.query(
      `INSERT INTO audit_logs
        (id, "actorId", "actorKind", action, "entityType", "entityId", diff, "createdAt")
       VALUES (gen_random_uuid(), $1, 'SYSTEM', 'privacy.dsr_created', 'data_subject_request', $2, $3::jsonb, now())`,
      [input.userId, row.id, JSON.stringify({ type: row.type })],
    );
    return { id: row.id, type: row.type, status: "OPEN" };
  }

  async listDataSubjectRequests(): Promise<
    Array<{
      id: string;
      type: string;
      status: string;
      note: string | null;
      openedAt: string;
      closedAt: string | null;
    }>
  > {
    const res = await this.database.pool.query<{
      id: string;
      type: string;
      status: string;
      note: string | null;
      openedAt: Date | string;
      closedAt: Date | string | null;
    }>(
      `SELECT id, type::text AS type, status::text AS status, note, "openedAt", "closedAt"
       FROM data_subject_requests
       ORDER BY (status = 'OPEN') DESC, "openedAt" DESC
       LIMIT 100`,
    );
    return res.rows.map((row) => ({
      id: row.id,
      type: row.type,
      status: row.status,
      note: row.note,
      openedAt: row.openedAt instanceof Date ? row.openedAt.toISOString() : row.openedAt,
      closedAt:
        row.closedAt === null
          ? null
          : row.closedAt instanceof Date
            ? row.closedAt.toISOString()
            : row.closedAt,
    }));
  }

  async processDataSubjectRequest(input: {
    id: string;
    actorUserId: string;
    action: "COMPLETE" | "DENY";
  }): Promise<
    | { id: string; status: string; anonymizedOrders: number }
    | "missing"
    | "forbidden"
    | "already_processed"
  > {
    const adminQ = await this.database.pool.query<{ role: string }>(
      `SELECT role::text AS role FROM admin_profiles WHERE "userId" = $1`,
      [input.actorUserId],
    );
    const role = adminQ.rows[0]?.role;
    const isPrivacyAdmin = role === "SUPERADMIN" || role === "SECURITY";

    const client = await this.database.pool.connect();
    try {
      await client.query("BEGIN");
      const reqQ = await client.query<{
        id: string;
        userId: string;
        type: string;
        status: string;
      }>(
        `SELECT id, "userId", type::text AS type, status::text AS status
         FROM data_subject_requests
         WHERE id = $1 FOR UPDATE`,
        [input.id],
      );
      const dsr = reqQ.rows[0];
      if (dsr === undefined) {
        await client.query("ROLLBACK");
        return "missing";
      }

      const canSelfRevoke = dsr.type === "REVOCATION" && dsr.userId === input.actorUserId;
      if (!isPrivacyAdmin && !canSelfRevoke) {
        await client.query("ROLLBACK");
        return "forbidden";
      }

      if (dsr.status !== "OPEN") {
        await client.query("ROLLBACK");
        return "already_processed";
      }

      const nextStatus = input.action === "COMPLETE" ? "COMPLETED" : "DENIED";
      let anonymizedOrders = 0;

      if (input.action === "COMPLETE") {
        if (dsr.type === "REVOCATION") {
          const revokedGeo = await client.query(
            `UPDATE consent_records
             SET "revokedAt" = now()
             WHERE "userId" = $1 AND purpose = 'GEOLOCATION' AND "revokedAt" IS NULL`,
            [dsr.userId],
          );
          if ((revokedGeo.rowCount ?? 0) > 0) {
            await this.handleGeolocationRevocationInTx(client, {
              userId: dsr.userId,
              actorUserId: input.actorUserId,
              actorKind: isPrivacyAdmin ? "ADMIN" : "SYSTEM",
              source: "dsr_revocation",
              dsrId: dsr.id,
            });
          } else {
            await client.query(
              `UPDATE courier_availabilities
               SET state = 'OFFLINE',
                   location = NULL,
                   "recordedAt" = NULL,
                   "accuracyM" = NULL,
                   "consentId" = NULL,
                   "updatedAt" = now()
               WHERE "courierId" IN (SELECT id FROM couriers WHERE "userId" = $1)
                 AND state <> 'OFFLINE'`,
              [dsr.userId],
            );
          }
        } else if (dsr.type === "DELETION") {
          const anon = await client.query(
            `UPDATE orders
             SET "customerName" = 'ANONIMIZADO',
                 "customerPhoneE164" = NULL,
                 "dropoffAddress" = NULL,
                 "dropoffLocation" = NULL,
                 "updatedAt" = now()
             WHERE "createdById" = $1
               AND status IN (
                 'DELIVERED', 'EXPIRED', 'CANCELLED_RESTAURANT',
                 'CANCELLED_COURIER', 'CANCELLED_ADMIN', 'FAILED'
               )`,
            [dsr.userId],
          );
          anonymizedOrders = anon.rowCount ?? 0;
        }
      }

      await client.query(
        `UPDATE data_subject_requests
         SET status = $2::"DataSubjectRequestStatus", "closedAt" = now()
         WHERE id = $1`,
        [dsr.id, nextStatus],
      );

      await client.query(
        `INSERT INTO audit_logs
          (id, "actorId", "actorKind", action, "entityType", "entityId", diff, "createdAt")
         VALUES (gen_random_uuid(), $1, $2::"ActorKind", 'privacy.dsr_processed', 'data_subject_request', $3, $4::jsonb, now())`,
        [
          input.actorUserId,
          isPrivacyAdmin ? "ADMIN" : "SYSTEM",
          dsr.id,
          JSON.stringify({ type: dsr.type, status: nextStatus, anonymizedOrders }),
        ],
      );

      await client.query("COMMIT");
      return { id: dsr.id, status: nextStatus, anonymizedOrders };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}

function pgCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}
