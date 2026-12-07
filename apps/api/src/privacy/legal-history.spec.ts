import { GUARDS_METADATA, HEADERS_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { Reflector } from "@nestjs/core";
import type { Database } from "../database.js";
import { AdminGuard } from "../identity/admin.guard.js";
import { ADMIN_ROLES_METADATA_KEY } from "../identity/admin-roles.js";
import { LegalHistoryController } from "./legal-history.controller.js";

describe("Historial de documentos legales", () => {
  it("es una ruta privada de solo metadatos para SUPERADMIN", () => {
    const reflector = new Reflector();
    const handler = Object.getOwnPropertyDescriptor(LegalHistoryController.prototype, "history")
      ?.value as LegalHistoryController["history"];
    expect(reflector.get<string>(PATH_METADATA, LegalHistoryController)).toBe(
      "v1/admin/legal-documents",
    );
    expect(reflector.get<string>(PATH_METADATA, handler)).toBe("history");
    expect(reflector.get<unknown>(GUARDS_METADATA, LegalHistoryController)).toEqual([AdminGuard]);
    expect(reflector.get<unknown>(ADMIN_ROLES_METADATA_KEY, LegalHistoryController)).toEqual([
      "SUPERADMIN",
    ]);
    expect(reflector.get<unknown>(HEADERS_METADATA, handler)).toEqual([
      { name: "Cache-Control", value: "private, no-store" },
    ]);
  });

  it("limita historial y devuelve solo metadatos, sin contenido, id ni hash", async () => {
    const rows = Array.from({ length: 101 }, () => ({
      kind: "TERMS",
      version: "0.1",
      status: "PUBLISHED",
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      current: true,
      content: "contenido no autorizado",
      id: "id no autorizado",
      contentHash: "huella no autorizada",
    }));
    const db = {
      pool: {
        query(sql: string, params: number[]) {
          expect(params).toEqual([101]);
          expect(sql).toMatch(/SELECT DISTINCT ON \(kind\) id/);
          expect(sql).toContain('"effectiveFrom" <= now()');
          expect(sql).not.toMatch(/content|hash/i);
          return Promise.resolve({ rows });
        },
      },
    } as unknown as Database;
    const result = await new LegalHistoryController(db).history();
    expect(result.documents).toHaveLength(100);
    expect(result.truncated).toBe(true);
    expect(result.documents[0]).toEqual({
      kind: "TERMS",
      version: "0.1",
      status: "PUBLISHED",
      effectiveFrom: "2026-01-01T00:00:00.000Z",
      current: true,
    });
    expect(JSON.stringify(result)).not.toContain("no autorizad");
  });
});
