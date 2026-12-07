import { createHash } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { resetDatabase } from "./reset-db.js";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, type AppEnv } from "../src/config/env.js";
import { testEnv } from "./test-env.js";
import { applyHttpSecurity } from "../src/http.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import { migrateDatabase } from "./migrate.js";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-12";

type HttpServer = Parameters<typeof request>[0];

function httpServer(app: INestApplication): HttpServer {
  return app.getHttpServer() as HttpServer;
}

let currentApp: INestApplication | undefined;

function server(): HttpServer {
  if (currentApp === undefined) {
    throw new Error("La aplicación no arrancó");
  }
  return httpServer(currentApp);
}

async function createApp(env: AppEnv): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(APP_ENV)
    .useValue(env)
    .compile();
  const app = moduleRef.createNestApplication();
  applyHttpSecurity(app);
  setupOpenApi(app, env.appName);
  await app.init();
  return app;
}

async function clearAccounts(): Promise<void> {
  await resetDatabase(databaseUrl);
}

async function storedSecrets(
  userId: string,
): Promise<{ passwordHash: string | null; tokenHash: string | null }> {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const result = await pool.query<{ passwordHash: string | null; tokenHash: string | null }>(
      `SELECT u."passwordHash", s."tokenHash"
       FROM users u
       LEFT JOIN sessions s ON s."userId" = u.id
       WHERE u.id = $1
       LIMIT 1`,
      [userId],
    );
    return result.rows[0] ?? { passwordHash: null, tokenHash: null };
  } finally {
    await pool.end();
  }
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new Error("La respuesta no es un objeto");
  }
  return value as Record<string, unknown>;
}

describe("cuenta y sesión", () => {
  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await clearAccounts();
    currentApp = await createApp(testEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" }));
  });

  afterEach(async () => {
    await currentApp?.close();
    currentApp = undefined;
  });

  it.each([
    ["RESTAURANT", "TERMS_RESTAURANT"],
    ["COURIER", "TERMS_COURIER"],
  ] as const)(
    "registra %s con sus términos vigentes y preserva su versión",
    async (role, termsKind) => {
      const pool = new Pool({ connectionString: databaseUrl });
      try {
        const documents: Record<string, string> = {};
        for (const kind of [termsKind, "DATA_PROCESSING_AUTH"]) {
          const content = `Documento sintético de registro: ${kind}`;
          const { rows } = await pool.query<{ id: string }>(
            `INSERT INTO legal_documents (id, kind, version, "contentHash", content, status, "publishedAt", "effectiveFrom")
           VALUES (gen_random_uuid(), $1::"LegalDocumentKind", 'registro-rol', $2, $3, 'PUBLISHED', now(), now())
           RETURNING id`,
            [kind, createHash("sha256").update(content).digest("hex"), content],
          );
          const entry = rows[0];
          if (!entry) throw new Error("Falta documento sintético");
          documents[kind] = entry.id;
        }
        if (role === "COURIER") {
          const { rows } = await pool.query<{ id: string }>(
            "SELECT id FROM legal_documents WHERE kind = 'DOCUMENT_PROCESSING'",
          );
          const doc = rows[0];
          if (!doc) throw new Error("Falta el documento de verificación");
          documents["DOCUMENT_PROCESSING"] = doc.id;
        }
        const created = await request(server())
          .post("/v1/auth/register")
          .send({
            email: `registro-${role.toLowerCase()}@example.invalid`,
            password,
            client: "WEB",
            role,
            consents: {
              termsAccepted: true,
              privacyAccepted: true,
              internationalTransmissionAccepted: true,
              ...(role === "COURIER" ? { sensitiveDataAccepted: true } : {}),
              documents,
            },
          })
          .expect(201);
        expect(record(created.body)["legalVersion"]).toBe("registro-rol");
        const rows = await pool.query<{ kind: string; version: string }>(
          `SELECT ld.kind, ld.version
           FROM consent_records cr JOIN legal_documents ld ON cr."legalDocumentId" = ld.id
          WHERE cr."userId" = $1 AND cr.purpose = 'TERMS_ACCEPTANCE'`,
          [record(created.body)["id"]],
        );
        expect(rows.rows).toEqual([{ kind: termsKind, version: "registro-rol" }]);
      } finally {
        await pool.end();
      }
    },
  );

  it("registra, entra, consulta y cierra la sesión web", async () => {
    const agent = request.agent(server());
    const created = await agent.post("/v1/auth/register").send({
      email: "cuenta@example.invalid",
      password,
      client: "WEB",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
    });
    expect(created.status).toBe(201);
    const cookie = String(created.headers["set-cookie"]);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(record(created.body)["token"]).toBeUndefined();

    const me = await agent.get("/v1/auth/me").expect(200);
    expect(record(me.body)).toMatchObject({ email: "cuenta@example.invalid", status: "ACTIVE" });

    const secrets = await storedSecrets(String(record(created.body)["id"]));
    expect(secrets.passwordHash).not.toContain(password);
    expect(secrets.passwordHash?.startsWith("$argon2id$")).toBe(true);
    expect(secrets.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(cookie).not.toContain(String(secrets.tokenHash));

    await agent.post("/v1/auth/logout").expect(204);
    await agent.get("/v1/auth/me").expect(401);
  });

  it("entrega el token al móvil y no lo guarda en claro", async () => {
    const created = await request(server())
      .post("/v1/auth/register")
      .send({
        phoneE164: "+573001112233",
        password,
        client: "MOBILE",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
        },
      })
      .expect(201);
    expect(created.headers["set-cookie"]).toBeUndefined();
    const token = String(record(created.body)["token"]);
    const secrets = await storedSecrets(String(record(created.body)["id"]));
    expect(secrets.tokenHash).not.toBe(token);
    expect(secrets.passwordHash).not.toContain(password);

    await request(server()).get("/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(200);
    await request(server())
      .post("/v1/auth/logout")
      .set("Authorization", `Bearer ${token}`)
      .expect(204);
    await request(server()).get("/v1/auth/me").set("Authorization", `Bearer ${token}`).expect(401);
  });

  it("no revela si el correo existe y corta tras varios intentos", async () => {
    await request(server())
      .post("/v1/auth/register")
      .send({
        email: "existe@example.invalid",
        password,
        client: "WEB",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
        },
      })
      .expect(201);

    const known = await request(server()).post("/v1/auth/login").send({
      email: "existe@example.invalid",
      password: "clave-incorrecta-12",
      client: "WEB",
    });
    const unknown = await request(server()).post("/v1/auth/login").send({
      email: "nadie@example.invalid",
      password: "clave-incorrecta-12",
      client: "WEB",
    });
    expect(known.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(known.body).toEqual(unknown.body);
    expect(JSON.stringify(known.body)).not.toContain("existe@example.invalid");
    expect(JSON.stringify(known.body)).not.toContain("clave-incorrecta-12");

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await request(server())
        .post("/v1/auth/login")
        .send({
          email: "nadie@example.invalid",
          password: "clave-incorrecta-12",
          client: "WEB",
        })
        .expect(401);
    }
    await request(server())
      .post("/v1/auth/login")
      .send({
        email: "nadie@example.invalid",
        password: "clave-incorrecta-12",
        client: "WEB",
      })
      .expect(429);
  });

  it("no permite dos cuentas con el mismo correo o teléfono", async () => {
    await request(server())
      .post("/v1/auth/register")
      .send({
        email: "unica@example.invalid",
        phoneE164: "+573009998877",
        password,
        client: "WEB",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
        },
      })
      .expect(201);
    await request(server())
      .post("/v1/auth/register")
      .send({
        email: "unica@example.invalid",
        password,
        client: "WEB",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
        },
      })
      .expect(409);
    await request(server())
      .post("/v1/auth/register")
      .send({
        phoneE164: "+573009998877",
        password,
        client: "MOBILE",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
        },
      })
      .expect(409);
  });

  it("exige las casillas obligatorias según el perfil y guarda evidencia de consentimiento en BD (M45)", async () => {
    // 1. Sin casillas obligatorias rechaza con 422
    await request(server())
      .post("/v1/auth/register")
      .send({ email: "sin-consent@example.invalid", password, client: "WEB" })
      .expect(422);

    await request(server())
      .post("/v1/auth/register")
      .send({
        email: "solo-terminos@example.invalid",
        password,
        client: "WEB",
        consents: { termsAccepted: true, privacyAccepted: false },
      })
      .expect(422);

    // ORDEN 044 (L4-B): sin la casilla separada de transmisión internacional rechaza con 422
    // aunque términos y tratamiento estén aceptados; no se crea el usuario.
    for (const intl of [undefined, false, "true"]) {
      await request(server())
        .post("/v1/auth/register")
        .send({
          email: "sin-transmision@example.invalid",
          password,
          client: "WEB",
          consents: {
            termsAccepted: true,
            privacyAccepted: true,
            ...(intl === undefined ? {} : { internationalTransmissionAccepted: intl }),
          },
        })
        .expect(422);
    }

    // 2. Domiciliario sin autorización de datos sensibles rechaza con 422
    await request(server())
      .post("/v1/auth/register")
      .send({
        email: "courier-sin-sensible@example.invalid",
        password,
        client: "MOBILE",
        role: "COURIER",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
          sensitiveDataAccepted: false,
        },
      })
      .expect(422);

    // 3. Domiciliario con las 3 obligatorias + marketing opcional (con MARKETING_CONSENT vigente publicado) guarda evidencia completa
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      await pool.query(
        `INSERT INTO legal_documents (id, kind, version, "contentHash", content, status, "publishedAt", "effectiveFrom")
         VALUES (gen_random_uuid(), 'MARKETING_CONSENT'::"LegalDocumentKind", '2026-test-1', $1, 'Documento de prueba', 'PUBLISHED'::"LegalDocumentStatus", now(), now())
         ON CONFLICT (kind, version) DO NOTHING`,
        ["m".repeat(64)],
      );

      const res = await request(server())
        .post("/v1/auth/register")
        .set("User-Agent", "domigoo-e2e-agent/1.0")
        .send({
          email: "courier-legal@example.invalid",
          password,
          client: "MOBILE",
          role: "COURIER",
          consents: {
            termsAccepted: true,
            privacyAccepted: true,
            internationalTransmissionAccepted: true,
            sensitiveDataAccepted: true,
            marketingAccepted: true,
            version: "2026-test-1",
          },
        })
        .expect(201);

      const userId = String(record(res.body)["id"]);
      expect(record(res.body)["legalVersion"]).toBe("2026-test-1");
      expect(record(res.body)["consentPurposes"]).toEqual([
        "TERMS_ACCEPTANCE",
        "ACCOUNT",
        "INTERNATIONAL_TRANSMISSION",
        "DOCUMENT_STORAGE",
        "MARKETING",
      ]);

      const rows = await pool.query<{
        purpose: string;
        channel: string;
        version: string;
        grantedAt: Date;
        userAgent: string | null;
      }>(
        `SELECT cr.purpose::text AS purpose,
                cr.channel::text AS channel,
                ld.version,
                cr."grantedAt",
                cr."userAgent"
         FROM consent_records cr
         JOIN legal_documents ld ON ld.id = cr."legalDocumentId"
         WHERE cr."userId" = $1
         ORDER BY cr.purpose::text`,
        [userId],
      );
      expect(rows.rows).toHaveLength(5);
      for (const row of rows.rows) {
        expect(row.version).toBe("2026-test-1");
        expect(row.channel).toBe("MOBILE");
        expect(row.grantedAt).toBeInstanceOf(Date);
        expect(row.userAgent).toBe("domigoo-e2e-agent/1.0");
      }
      expect(rows.rows.map((r) => r.purpose)).toEqual([
        "ACCOUNT",
        "DOCUMENT_STORAGE",
        "INTERNATIONAL_TRANSMISSION",
        "MARKETING",
        "TERMS_ACCEPTANCE",
      ]);
    } finally {
      await pool.end();
    }
  });
});
