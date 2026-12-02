import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assertRetentionTargetAllowed, parseRetentionCliArgs } from "./retention-guard.js";
import { currentEnforcedDays, RETENTION_MATRIX } from "./retention-matrix.js";
import { runRetentionPurge, RETENTION_DESTRUCTIVE_NOT_ALLOWED } from "./retention-purge.js";

const LOCAL = "postgresql://u:p@127.0.0.1:5433/domigoo_scratch";

describe("ORDEN 046: matriz de retención (datos, plazos propuestos)", () => {
  it("cubre las seis categorías mínimas de P4", () => {
    const covered = new Set(RETENTION_MATRIX.map((c) => c.p4Category));
    for (const p4 of [
      "evidencias_de_consentimiento",
      "datos_de_pedidos",
      "geolocalizacion",
      "registros_tecnicos_y_mantenimiento",
      "incidentes_y_reclamaciones",
      "respaldos_y_copias",
    ] as const) {
      expect(covered.has(p4)).toBe(true);
    }
  });

  it("cada categoría trae finalidad, responsable, evento, mecanismo y excepciones; todo es PROPUESTA", () => {
    for (const c of RETENTION_MATRIX) {
      expect(c.purpose.length).toBeGreaterThan(3);
      expect(c.responsible).toBe("RESPONSABLE_DEL_TRATAMIENTO");
      expect(c.startEvent.length).toBeGreaterThan(3);
      expect(c.exceptions.length).toBeGreaterThan(3);
      expect(c.periodStatus).toBe("PROPUESTA");
    }
    expect(new Set(RETENTION_MATRIX.map((c) => c.key)).size).toBe(RETENTION_MATRIX.length);
  });

  it("no contiene datos personales reales (correos, teléfonos, cédulas)", () => {
    const text = JSON.stringify(RETENTION_MATRIX);
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]/i);
    expect(text).not.toMatch(/\+57\s?\d/);
    expect(text).not.toMatch(/\b\d{7,10}\b/);
  });

  it("la auditoría y los consentimientos nunca tienen purga destructiva", () => {
    const implemented = RETENTION_MATRIX.filter((c) => c.purgeImplemented).map((c) => c.key);
    expect(implemented.sort()).toEqual(
      ["location_pings", "order_customer_data", "tracking_accesses"].sort(),
    );
  });

  it("el cron vigente aplica 30 días a location_pings (ORDEN 052, t289) y 90 días a tracking_accesses", () => {
    expect(currentEnforcedDays("location_pings")).toBe(30);
    expect(currentEnforcedDays("tracking_accesses")).toBe(90);
    const gps = RETENTION_MATRIX.find((c) => c.key === "location_pings");
    expect(gps?.proposedPeriodDays).toBe(30);
    expect(gps?.currentCodeBehaviour).toContain("30 días");
    const consent = RETENTION_MATRIX.find((c) => c.key === "consent_evidence");
    expect(consent?.proposedPeriodDays).toBe(1095);
    expect(consent?.purgeImplemented).toBe(false);
    const audit = RETENTION_MATRIX.find((c) => c.key === "audit_logs");
    expect(audit?.purgeImplemented).toBe(false);
    expect(audit?.currentEnforcedDays).toBeNull();
    const source = readFileSync(
      fileURLToPath(new URL("../maintenance/maintenance.service.ts", import.meta.url)),
      "utf8",
    );
    expect(source).toContain('currentEnforcedDays("location_pings")');
    expect(source).toContain('currentEnforcedDays("tracking_accesses")');
    expect(source).not.toContain("retention-purge");
  });

  it("nada programa la purga: ni vercel.json ni el cron de mantenimiento la invocan", () => {
    const vercel = readFileSync(
      fileURLToPath(new URL("../../../../vercel.json", import.meta.url)),
      "utf8",
    );
    expect(vercel).not.toMatch(/retention/i);
    const apiVercel = readFileSync(fileURLToPath(new URL("../vercel.ts", import.meta.url)), "utf8");
    expect(apiVercel).not.toMatch(/retention/i);
  });
});

describe("ORDEN 046: modo destructivo bloqueado por defecto", () => {
  it("execute sin allowDestructive se rechaza antes de tocar la base", async () => {
    const calls: string[] = [];
    const query = (sql: string) => {
      calls.push(sql);
      return Promise.resolve({ rows: [{ n: 0 }], rowCount: 0 });
    };
    await expect(runRetentionPurge({ query } as never, { mode: "execute" })).rejects.toThrow(
      RETENTION_DESTRUCTIVE_NOT_ALLOWED,
    );
    expect(calls).toHaveLength(0);
  });

  it("dry-run solo emite SELECT", async () => {
    const calls: string[] = [];
    const query = (sql: string) => {
      calls.push(sql);
      return Promise.resolve({ rows: [{ n: 0 }], rowCount: 1 });
    };
    await runRetentionPurge({ query } as never);
    expect(calls.length).toBeGreaterThan(0);
    for (const sql of calls) {
      expect(sql.trim()).toMatch(/^SELECT count\(\*\)/);
    }
  });
});

describe("ORDEN 046: guard del comando", () => {
  it("por defecto es simulación", () => {
    expect(parseRetentionCliArgs([])).toEqual({ mode: "dry-run", confirmDatabase: null });
    expect(() => parseRetentionCliArgs(["--force"])).toThrow("RETENTION_GUARD");
  });

  it("solo acepta bases locales y nunca entornos de Vercel o producción", () => {
    const dry = parseRetentionCliArgs([]);
    expect(assertRetentionTargetAllowed({ DATABASE_URL: LOCAL }, dry)).toEqual({
      database: "domigoo_scratch",
    });
    for (const env of [
      { DATABASE_URL: LOCAL, VERCEL_ENV: "production" },
      { DATABASE_URL: LOCAL, VERCEL_ENV: "preview" },
      { DATABASE_URL: LOCAL, VERCEL: "1" },
      { DATABASE_URL: LOCAL, NODE_ENV: "production" },
      { DATABASE_URL: "postgresql://u:p@ep-x-1.us-east-2.aws.neon.tech/neondb" },
      { DATABASE_URL: "postgresql://u:p@db.example.invalid:5432/domigoo" },
      { DATABASE_URL: "postgresql://u:p@127.0.0.1:5433/db?host=evil.example.invalid" },
      {},
    ]) {
      expect(() => assertRetentionTargetAllowed(env, dry)).toThrow("RETENTION_GUARD");
    }
  });

  it("el modo destructivo exige confirmar el nombre exacto de la base", () => {
    expect(() =>
      assertRetentionTargetAllowed({ DATABASE_URL: LOCAL }, parseRetentionCliArgs(["--execute"])),
    ).toThrow("RETENTION_GUARD");
    expect(() =>
      assertRetentionTargetAllowed(
        { DATABASE_URL: LOCAL },
        parseRetentionCliArgs(["--execute", "--confirm-database=otra"]),
      ),
    ).toThrow("RETENTION_GUARD");
    expect(
      assertRetentionTargetAllowed(
        { DATABASE_URL: LOCAL },
        parseRetentionCliArgs(["--execute", "--confirm-database=domigoo_scratch"]),
      ),
    ).toEqual({ database: "domigoo_scratch" });
  });

  it("los errores nunca muestran la URL ni la contraseña", () => {
    try {
      assertRetentionTargetAllowed(
        { DATABASE_URL: "postgresql://usuario:secreto@db.example.invalid/x" },
        parseRetentionCliArgs([]),
      );
    } catch (error) {
      expect(String(error)).not.toMatch(/secreto|usuario|example\.invalid/);
    }
  });
});
