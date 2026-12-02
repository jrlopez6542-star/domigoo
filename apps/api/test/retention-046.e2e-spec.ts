// ORDEN 046 (L4-C): purga de retención simulada por defecto. El modo destructivo solo se
// ejercita aquí, contra la base temporal de pruebas, con allowDestructive explícito.
// Todos los datos son ficticios.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  runRetentionPurge,
  RETENTION_DESTRUCTIVE_NOT_ALLOWED,
} from "../src/retention/retention-purge.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

type Seeded = {
  oldPing: string;
  recentPing: string;
  incidentPing: string;
  oldOrder: string;
  recentOrder: string;
  incidentOrder: string;
  activeOrder: string;
};

async function seed(pool: Pool): Promise<Seeded> {
  const user = await pool.query<{ id: string }>(
    `INSERT INTO users (id, email, "updatedAt") VALUES (gen_random_uuid(), 'retencion-046@example.invalid', now()) RETURNING id`,
  );
  const userId = user.rows[0]?.id ?? "";
  const courierId = randomUUID();
  await pool.query(
    `INSERT INTO couriers (id, "userId", "documentType", "documentNumber", "firstName", "lastName", status, "registrationSource", "updatedAt")
     VALUES ($1, $2, 'CC', '9000004601', 'Ficticio', 'Retencion', 'APPROVED', 'OPEN', now())`,
    [courierId, userId],
  );
  const restaurant = await pool.query<{ id: string }>(
    `INSERT INTO restaurants (id, "legalName", "tradeName", nit, email, "phoneE164", "updatedAt")
     VALUES (gen_random_uuid(), 'Ficticio 046 SAS', 'Ficticio 046', '900046001', 'r046@example.invalid', '+573000000046', now())
     RETURNING id`,
  );
  const restaurantId = restaurant.rows[0]?.id ?? "";
  const est = await pool.query<{ id: string }>(
    `INSERT INTO establishments (id, "restaurantId", name, "updatedAt") VALUES (gen_random_uuid(), $1, 'Est 046', now()) RETURNING id`,
    [restaurantId],
  );
  const branch = await pool.query<{ id: string }>(
    `INSERT INTO branches (id, "establishmentId", name, "addressLine", "updatedAt")
     VALUES (gen_random_uuid(), $1, 'Sede 046', 'Calle Ficticia 46', now()) RETURNING id`,
    [est.rows[0]?.id],
  );
  const branchId = branch.rows[0]?.id ?? "";

  async function order(
    code: string,
    status: string,
    closedDaysAgo: number | null,
  ): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO orders (id, "referenceCode", "restaurantId", "branchId", "createdById", status,
                           "customerName", "customerPhoneE164", "dropoffAddress", "dropoffReference",
                           "dropoffLocation", "deliveredAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6::"OrderStatus", 'Cliente Ficticio', '+573000000000', 'Calle Falsa 123',
               'Casa ficticia', ST_GeogFromText('SRID=4326;POINT(-73.91 4.96)'),
               CASE WHEN $7::int IS NULL THEN NULL ELSE now() - ($7::int * interval '1 day') END,
               now() - (COALESCE($7::int, 0) * interval '1 day'))`,
      [id, code, restaurantId, branchId, userId, status, closedDaysAgo],
    );
    return id;
  }
  const oldOrder = await order("R046OLD1", "DELIVERED", 181);
  const recentOrder = await order("R046NEW1", "DELIVERED", 10);
  const incidentOrder = await order("R046INC1", "DELIVERED", 200);
  const activeOrder = await order("R046ACT1", "ACCEPTED", null);
  await pool.query(
    `INSERT INTO incidents (id, "orderId", "reporterId", type, severity, status, summary, "updatedAt")
     VALUES (gen_random_uuid(), $1, $2, 'CUSTOMER_ABSENT', 'LOW', 'OPEN', 'Incidente ficticio abierto', now())`,
    [incidentOrder, userId],
  );

  const [oldPing, recentPing, incidentPing] = [randomUUID(), randomUUID(), randomUUID()];
  await pool.query(
    `INSERT INTO location_pings (id, "courierId", "orderId", purpose, location, "recordedAt")
     VALUES
       ($1, $4, NULL, 'AVAILABILITY', ST_GeogFromText('SRID=4326;POINT(-73.91 4.96)'), now() - interval '31 days'),
       ($2, $4, NULL, 'AVAILABILITY', ST_GeogFromText('SRID=4326;POINT(-73.91 4.96)'), now() - interval '29 days'),
       ($3, $4, $5, 'AVAILABILITY', ST_GeogFromText('SRID=4326;POINT(-73.91 4.96)'), now() - interval '60 days')`,
    [oldPing, recentPing, incidentPing, courierId, incidentOrder],
  );
  await pool.query(
    `INSERT INTO audit_logs (id, "actorId", "actorKind", action, "entityType", "entityId", ip, "createdAt")
     VALUES (gen_random_uuid(), $1, 'ADMIN', 'retencion.prueba', 'order', $2, '203.0.113.7', now() - interval '1200 days')`,
    [userId, oldOrder],
  );
  return { oldPing, recentPing, incidentPing, oldOrder, recentOrder, incidentOrder, activeOrder };
}

async function snapshot(pool: Pool): Promise<{ pings: number; audit: number; orders: string }> {
  const pings = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM location_pings`);
  const audit = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs`);
  const orders = await pool.query<{ s: string }>(
    `SELECT string_agg("referenceCode" || ':' || COALESCE("customerName", '-') || ':' || COALESCE("customerPhoneE164", '-'), ',' ORDER BY "referenceCode") AS s FROM orders`,
  );
  return {
    pings: pings.rows[0]?.n ?? -1,
    audit: audit.rows[0]?.n ?? -1,
    orders: orders.rows[0]?.s ?? "",
  };
}

function count(report: Awaited<ReturnType<typeof runRetentionPurge>>, key: string) {
  const found = report.categories.find((c) => c.key === key);
  if (found === undefined) throw new Error(`falta la categoría ${key}`);
  return found;
}

describe("ORDEN 046: purga de retención (simulación por defecto)", () => {
  let pool: Pool;

  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    await resetDatabase(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
  });

  afterEach(async () => {
    await pool.end();
  });

  it("por defecto solo cuenta: no borra ni anonimiza nada", async () => {
    await seed(pool);
    const before = await snapshot(pool);
    const report = await runRetentionPurge(pool);
    expect(report.mode).toBe("dry-run");
    expect(report.executed).toBe(false);
    expect(count(report, "location_pings").eligibleCount).toBe(1);
    expect(count(report, "order_customer_data").eligibleCount).toBe(1);
    expect(count(report, "audit_logs").eligibleCount).toBe(1);
    for (const c of report.categories) {
      expect(c.affectedCount).toBe(0);
      expect(c.periodStatus).toBe("PROPUESTA");
    }
    expect(await snapshot(pool)).toEqual(before);
    // El informe no lleva datos personales.
    expect(JSON.stringify(report)).not.toMatch(/Cliente Ficticio|\+57300|Calle Falsa|203\.0\.113/);
  });

  it("rechaza el modo destructivo sin allowDestructive explícito", async () => {
    await seed(pool);
    const before = await snapshot(pool);
    await expect(runRetentionPurge(pool, { mode: "execute" })).rejects.toThrow(
      RETENTION_DESTRUCTIVE_NOT_ALLOWED,
    );
    expect(await snapshot(pool)).toEqual(before);
  });

  it("en la base temporal, con bandera explícita, aplica solo las categorías implementadas", async () => {
    const ids = await seed(pool);
    const report = await runRetentionPurge(pool, { mode: "execute", allowDestructive: true });
    expect(report.executed).toBe(true);
    expect(count(report, "location_pings").affectedCount).toBe(1);
    expect(count(report, "order_customer_data").affectedCount).toBe(1);
    expect(count(report, "audit_logs").affectedCount).toBe(0);

    const pings = await pool.query<{ id: string }>(`SELECT id FROM location_pings ORDER BY id`);
    expect(pings.rows.map((r) => r.id).sort()).toEqual([ids.recentPing, ids.incidentPing].sort());

    const orders = await pool.query<{
      id: string;
      customerName: string | null;
      customerPhoneE164: string | null;
      dropoffAddress: string | null;
      dropoffReference: string | null;
      hasLocation: boolean;
      restaurantId: string;
    }>(
      `SELECT id, "customerName", "customerPhoneE164", "dropoffAddress", "dropoffReference",
              "dropoffLocation" IS NOT NULL AS "hasLocation", "restaurantId" FROM orders`,
    );
    const byId = new Map(orders.rows.map((r) => [r.id, r]));
    expect(byId.get(ids.oldOrder)).toMatchObject({
      customerName: "ANONIMIZADO",
      customerPhoneE164: null,
      dropoffAddress: null,
      dropoffReference: null,
      hasLocation: false,
    });
    expect(byId.get(ids.oldOrder)?.restaurantId).toBeTruthy();
    for (const kept of [ids.recentOrder, ids.incidentOrder, ids.activeOrder]) {
      expect(byId.get(kept)?.customerPhoneE164).toBe("+573000000000");
    }
    // La auditoría nunca se borra (ARC-001).
    const audit = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs`);
    expect(audit.rows[0]?.n).toBe(1);

    // Idempotente.
    const second = await runRetentionPurge(pool, { mode: "execute", allowDestructive: true });
    expect(count(second, "location_pings").affectedCount).toBe(0);
    expect(count(second, "order_customer_data").affectedCount).toBe(0);
  });

  it("el comando solo simula y se niega a correr fuera de una base local o sin confirmación", async () => {
    await seed(pool);
    const before = await snapshot(pool);
    const run = (args: string[], env: Record<string, string>) =>
      spawnSync("pnpm", ["exec", "tsx", "src/retention/retention-cli.ts", ...args], {
        cwd: apiRoot,
        env: { PATH: process.env["PATH"] ?? "", HOME: process.env["HOME"] ?? "", ...env },
        encoding: "utf8",
      });

    const dry = run([], { DATABASE_URL: databaseUrl });
    expect(dry.status).toBe(0);
    const parsed = JSON.parse(dry.stdout) as { mode: string; executed: boolean };
    expect(parsed).toMatchObject({ mode: "dry-run", executed: false });

    const vercel = run([], { DATABASE_URL: databaseUrl, VERCEL_ENV: "production" });
    expect(vercel.status).toBe(1);
    expect(vercel.stderr).toContain("RETENTION_GUARD");

    const remote = run([], {
      DATABASE_URL: "postgresql://u:p@ep-ficticio-123.us-east-2.aws.neon.tech/neondb",
    });
    expect(remote.status).toBe(1);
    expect(remote.stderr).toContain("loopback");
    expect(remote.stderr).not.toContain("neon.tech");

    const unconfirmed = run(["--execute"], { DATABASE_URL: databaseUrl });
    expect(unconfirmed.status).toBe(1);
    const wrongName = run(["--execute", "--confirm-database=otra_base"], {
      DATABASE_URL: databaseUrl,
    });
    expect(wrongName.status).toBe(1);

    expect(await snapshot(pool)).toEqual(before);
  });

  it("ORDEN 052: el mantenimiento vigente purga pings de más de 30 días y conserva los recientes y los de incidentes abiertos", async () => {
    const ids = await seed(pool);
    const { MaintenanceService } = await import("../src/maintenance/maintenance.service.js");
    const maintenance = new MaintenanceService({ pool } as never);

    const summary = await maintenance.runMaintenance();
    expect(summary.purgedLocationPings).toBe(1);

    const pings = await pool.query<{ id: string }>(`SELECT id FROM location_pings ORDER BY id`);
    expect(pings.rows.map((r) => r.id).sort()).toEqual([ids.recentPing, ids.incidentPing].sort());

    // La auditoría permanece intacta (ARC-001).
    const audit = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs`);
    expect(audit.rows[0]?.n).toBe(1);
  });
});
