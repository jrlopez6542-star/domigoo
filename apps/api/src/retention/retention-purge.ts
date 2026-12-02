// ORDEN 046 (L4-C): purga de retención SIMULADA por defecto.
//
// - Modo por defecto: "dry-run". Solo ejecuta SELECT count(*) y devuelve conteos por
//   categoría; nunca devuelve filas ni datos personales.
// - Modo "execute": borra o anonimiza SOLO las categorías con `purgeImplemented`, y exige
//   `allowDestructive: true` explícito. El comando de línea (`retention-cli.ts`) además
//   exige una base local (loopback) y confirmar el nombre de la base. Solo las pruebas e2e
//   lo usan, sobre una base temporal.
// - No hay cron, ruta HTTP ni tarea de Vercel que invoque esta purga.
// - Los plazos son los PROPUESTOS en la matriz (no aprobados como plazos legales).
import type { Pool } from "pg";
import {
  RETENTION_MATRIX,
  RETENTION_MATRIX_VERSION,
  type RetentionCategory,
  type RetentionCategoryKey,
  type RetentionMechanism,
} from "./retention-matrix.js";

export type RetentionPurgeMode = "dry-run" | "execute";

export type RetentionPurgeOptions = {
  readonly now?: Date;
  readonly mode?: RetentionPurgeMode;
  readonly allowDestructive?: boolean;
  readonly matrix?: readonly RetentionCategory[];
};

export type RetentionCategoryReport = {
  readonly key: RetentionCategoryKey;
  readonly mechanism: RetentionMechanism;
  readonly proposedPeriodDays: number | null;
  readonly periodStatus: "PROPUESTA";
  readonly purgeImplemented: boolean;
  /** Filas que cumplirían el plazo propuesto; null si la categoría no tiene consulta. */
  readonly eligibleCount: number | null;
  /** Filas borradas o anonimizadas (siempre 0 en simulación). */
  readonly affectedCount: number;
  readonly note: string;
};

export type RetentionPurgeReport = {
  readonly matrixVersion: string;
  readonly mode: RetentionPurgeMode;
  readonly executed: boolean;
  readonly generatedAt: string;
  readonly categories: readonly RetentionCategoryReport[];
};

export const RETENTION_DESTRUCTIVE_NOT_ALLOWED = "RETENTION_DESTRUCTIVE_NOT_ALLOWED";

type Queryable = Pick<Pool, "query">;

type CategorySql = {
  readonly count: string;
  /** Sentencia destructiva; ausente si la categoría solo se cuenta. */
  readonly apply?: string;
};

const TERMINAL_ORDER_STATUSES = `('DELIVERED', 'EXPIRED', 'CANCELLED_RESTAURANT', 'CANCELLED_COURIER', 'CANCELLED_ADMIN', 'FAILED')`;
const OPEN_INCIDENT = `i.status NOT IN ('RESOLVED', 'DISMISSED')`;

// $1 = ahora, $2 = días propuestos.
const CUTOFF = `($1::timestamptz - ($2::int * interval '1 day'))`;

const PING_FILTER = `"recordedAt" < ${CUTOFF}
  AND (
    "orderId" IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM incidents i WHERE i."orderId" = location_pings."orderId" AND ${OPEN_INCIDENT}
    )
  )`;

const ORDER_FILTER = `status IN ${TERMINAL_ORDER_STATUSES}
  AND COALESCE("deliveredAt", "cancelledAt", "updatedAt") < ${CUTOFF}
  AND (
    "customerPhoneE164" IS NOT NULL
    OR "dropoffAddress" IS NOT NULL
    OR "dropoffReference" IS NOT NULL
    OR "dropoffLocation" IS NOT NULL
    OR ("customerName" IS NOT NULL AND "customerName" <> 'ANONIMIZADO')
  )
  AND NOT EXISTS (
    SELECT 1 FROM incidents i WHERE i."orderId" = orders.id AND ${OPEN_INCIDENT}
  )`;

const CATEGORY_SQL: Partial<Record<RetentionCategoryKey, CategorySql>> = {
  location_pings: {
    count: `SELECT count(*)::int AS n FROM location_pings WHERE ${PING_FILTER}`,
    apply: `DELETE FROM location_pings WHERE ${PING_FILTER}`,
  },
  tracking_accesses: {
    count: `SELECT count(*)::int AS n FROM tracking_accesses WHERE "accessedAt" < ${CUTOFF}`,
    apply: `DELETE FROM tracking_accesses WHERE "accessedAt" < ${CUTOFF}`,
  },
  order_customer_data: {
    count: `SELECT count(*)::int AS n FROM orders WHERE ${ORDER_FILTER}`,
    apply: `UPDATE orders
            SET "customerName" = 'ANONIMIZADO',
                "customerPhoneE164" = NULL,
                "dropoffAddress" = NULL,
                "dropoffReference" = NULL,
                "dropoffLocation" = NULL,
                "updatedAt" = now()
            WHERE ${ORDER_FILTER}`,
  },
  // Solo conteo: ARC-001 prohíbe borrar auditoría sin autorización expresa.
  audit_logs: {
    count: `SELECT count(*)::int AS n FROM audit_logs WHERE "createdAt" < ${CUTOFF}`,
  },
  // Solo conteo: solicitudes cerradas que superarían el plazo propuesto.
  data_subject_requests: {
    count: `SELECT count(*)::int AS n FROM data_subject_requests
            WHERE "closedAt" IS NOT NULL AND "closedAt" < ${CUTOFF}`,
  },
};

export async function runRetentionPurge(
  db: Queryable & Partial<Pick<Pool, "connect">>,
  options: RetentionPurgeOptions = {},
): Promise<RetentionPurgeReport> {
  const mode: RetentionPurgeMode = options.mode ?? "dry-run";
  const now = options.now ?? new Date();
  const matrix = options.matrix ?? RETENTION_MATRIX;
  if (mode === "execute" && options.allowDestructive !== true) {
    throw new Error(
      `${RETENTION_DESTRUCTIVE_NOT_ALLOWED}: el modo destructivo exige allowDestructive=true explícito`,
    );
  }

  if (mode === "dry-run") {
    const categories: RetentionCategoryReport[] = [];
    for (const category of matrix) {
      categories.push(await reportCategory(db, category, now, false));
    }
    return report(mode, false, now, categories);
  }

  if (db.connect === undefined) {
    throw new Error("El modo destructivo necesita un Pool con transacción");
  }
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const categories: RetentionCategoryReport[] = [];
    for (const category of matrix) {
      categories.push(await reportCategory(client, category, now, true));
    }
    await client.query("COMMIT");
    return report(mode, true, now, categories);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function reportCategory(
  db: Queryable,
  category: RetentionCategory,
  now: Date,
  execute: boolean,
): Promise<RetentionCategoryReport> {
  const sql = CATEGORY_SQL[category.key];
  const days = category.proposedPeriodDays;
  const base = {
    key: category.key,
    mechanism: category.mechanism,
    proposedPeriodDays: days,
    periodStatus: category.periodStatus,
    purgeImplemented: category.purgeImplemented,
  } as const;
  if (sql === undefined || days === null || days < 1) {
    return {
      ...base,
      eligibleCount: null,
      affectedCount: 0,
      note:
        days === null
          ? "Sin plazo propuesto: pendiente de revisión jurídica"
          : "Sin consulta automática (mecanismo manual o ya cubierto por el cron)",
    };
  }
  const counted = await db.query<{ n: number }>(sql.count, [now, days]);
  const eligibleCount = counted.rows[0]?.n ?? 0;
  if (!execute || !category.purgeImplemented || sql.apply === undefined) {
    return {
      ...base,
      eligibleCount,
      affectedCount: 0,
      note: execute
        ? "Solo conteo: esta categoría no tiene purga destructiva implementada"
        : "Simulación: no se modificó nada",
    };
  }
  const applied = await db.query(sql.apply, [now, days]);
  return {
    ...base,
    eligibleCount,
    affectedCount: applied.rowCount ?? 0,
    note: category.mechanism === "ANONYMIZE" ? "Anonimizado" : "Borrado",
  };
}

function report(
  mode: RetentionPurgeMode,
  executed: boolean,
  now: Date,
  categories: RetentionCategoryReport[],
): RetentionPurgeReport {
  return {
    matrixVersion: RETENTION_MATRIX_VERSION,
    mode,
    executed,
    generatedAt: now.toISOString(),
    categories,
  };
}
