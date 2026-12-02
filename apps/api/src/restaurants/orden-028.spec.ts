import { HttpException, NotFoundException } from "@nestjs/common";
import type { AuditEntry, AuditRecorder } from "../audit/audit.service.js";
import type { Database } from "../database.js";
import type { AuthenticatedRequest } from "../identity/session.guard.js";
import {
  INVALID_PUBLIC_PHONE_MESSAGE,
  PUBLIC_DIRECTORY_DEFAULT_LIMIT,
  PUBLIC_DIRECTORY_MAX_LIMIT,
  escapeLikePattern,
  parsePublicDirectoryQuery,
  parsePublicPhoneInput,
} from "./public-phone.js";
import { PublicRestaurantsController } from "./public-restaurants.controller.js";
import { RestaurantRepository } from "./restaurant.repository.js";
import { RestaurantsController } from "./restaurants.controller.js";

describe("ORDEN 028 — Directorio público de restaurantes y teléfono público WhatsApp (unit)", () => {
  describe("parsePublicPhoneInput", () => {
    it("acepta formato E.164 Colombia con o sin espacios y lo normaliza", () => {
      expect(parsePublicPhoneInput({ publicPhone: "+573001234567" })).toEqual({
        ok: true,
        value: "+573001234567",
      });
      expect(parsePublicPhoneInput({ publicPhone: "+57 300 123 4567" })).toEqual({
        ok: true,
        value: "+573001234567",
      });
      expect(parsePublicPhoneInput({ publicPhone: "  +57\t315 987 6543  " })).toEqual({
        ok: true,
        value: "+573159876543",
      });
    });

    it("permite limpiar el teléfono con null, cadena vacía o solo espacios", () => {
      expect(parsePublicPhoneInput({ publicPhone: null })).toEqual({ ok: true, value: null });
      expect(parsePublicPhoneInput({ publicPhone: "" })).toEqual({ ok: true, value: null });
      expect(parsePublicPhoneInput({ publicPhone: "   " })).toEqual({ ok: true, value: null });
    });

    it("rechaza teléfonos inválidos o payloads mal formados con mensaje en español", () => {
      const invalidInputs: unknown[] = [
        null,
        undefined,
        "texto",
        {},
        { publicPhone: "3001234567" },
        { publicPhone: "+12025550123" },
        { publicPhone: "+57300123456" },
        { publicPhone: "+5730012345678" },
        { publicPhone: "+57-300-123-4567" },
        { publicPhone: "+57300123456A" },
        { publicPhone: 573001234567 },
        { publicPhone: true },
      ];
      for (const input of invalidInputs) {
        expect(parsePublicPhoneInput(input)).toEqual({
          ok: false,
          message: INVALID_PUBLIC_PHONE_MESSAGE,
        });
      }
    });
  });

  describe("escapeLikePattern y parsePublicDirectoryQuery", () => {
    it("escapa %, _ y barra invertida para evitar comodines en ILIKE", () => {
      expect(escapeLikePattern("Café 100% Puro")).toBe("Café 100\\% Puro");
      expect(escapeLikePattern("El_Fogón\\Sur")).toBe("El\\_Fogón\\\\Sur");
      expect(escapeLikePattern("Asados Tocancipá")).toBe("Asados Tocancipá");
    });

    it("aplica valores por defecto, tope máximo de limit y límites seguros de offset", () => {
      expect(parsePublicDirectoryQuery({})).toEqual({
        q: null,
        limit: PUBLIC_DIRECTORY_DEFAULT_LIMIT,
        offset: 0,
      });
      expect(parsePublicDirectoryQuery({ q: "  asados  ", limit: "999", offset: "15" })).toEqual({
        q: "asados",
        limit: PUBLIC_DIRECTORY_MAX_LIMIT,
        offset: 15,
      });
      expect(parsePublicDirectoryQuery({ q: "   ", limit: "0", offset: "-5" })).toEqual({
        q: null,
        limit: PUBLIC_DIRECTORY_DEFAULT_LIMIT,
        offset: 0,
      });
      expect(parsePublicDirectoryQuery({ limit: "abc", offset: "99999999999" })).toEqual({
        q: null,
        limit: PUBLIC_DIRECTORY_DEFAULT_LIMIT,
        offset: 100000,
      });
    });
  });

  describe("RestaurantsController.updatePublicPhone", () => {
    it("responde 422 en español sin llamar repositorio ni auditoría si el teléfono es inválido", async () => {
      let repoCalled = false;
      let auditCalled = false;
      const controller = new RestaurantsController(
        {
          updateBranchPublicPhone: () => {
            repoCalled = true;
            return Promise.resolve(null);
          },
        } as unknown as RestaurantRepository,
        {
          record: () => {
            auditCalled = true;
            return Promise.resolve();
          },
        } as unknown as AuditRecorder,
      );
      const req = { auth: { userId: "owner-1", sessionId: "s-1" } } as AuthenticatedRequest;

      try {
        await controller.updatePublicPhone(
          "rest-1",
          "branch-1",
          { publicPhone: "3001234567" },
          req,
        );
        throw new Error("Debió lanzar 422");
      } catch (err) {
        expect(err).toBeInstanceOf(HttpException);
        expect((err as HttpException).getStatus()).toBe(422);
        expect((err as HttpException).getResponse()).toEqual({
          message: INVALID_PUBLIC_PHONE_MESSAGE,
        });
      }
      expect(repoCalled).toBe(false);
      expect(auditCalled).toBe(false);
    });

    it("responde 404 sin auditar si el usuario no es OWNER activo del restaurante o la sucursal no corresponde", async () => {
      let auditCalled = false;
      const controller = new RestaurantsController(
        {
          updateBranchPublicPhone: () => Promise.resolve(null),
        } as unknown as RestaurantRepository,
        {
          record: () => {
            auditCalled = true;
            return Promise.resolve();
          },
        } as unknown as AuditRecorder,
      );
      const req = { auth: { userId: "manager-1", sessionId: "s-1" } } as AuthenticatedRequest;

      await expect(
        controller.updatePublicPhone(
          "rest-1",
          "branch-1",
          { publicPhone: "+573001234567", publicationConsent: true },
          req,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(auditCalled).toBe(false);
    });

    it("guarda teléfono normalizado y registra auditoría sin PII del número", async () => {
      const recorded: AuditEntry[] = [];
      const calls: Array<Record<string, unknown>> = [];
      const controller = new RestaurantsController(
        {
          updateBranchPublicPhone: (input: Record<string, unknown>) => {
            calls.push(input);
            return Promise.resolve({
              branchId: "branch-1",
              hadPublicPhone: false,
              publicPhone: "+573001234567",
              publicationAuthorized: true,
            });
          },
        } as unknown as RestaurantRepository,
        {
          record: (entry: AuditEntry) => {
            recorded.push(entry);
            return Promise.resolve();
          },
        } as unknown as AuditRecorder,
      );
      const req = { auth: { userId: "owner-1", sessionId: "s-1" } } as AuthenticatedRequest;

      const res = await controller.updatePublicPhone(
        "rest-1",
        "branch-1",
        { publicPhone: "+57 300 123 4567", publicationConsent: true },
        req,
      );

      // ORDEN 042 (L4-B): la respuesta indica si quedó autorizada la publicación y el repositorio
      // recibe la evidencia (sin IP ni User-Agent en esta request de prueba).
      expect(res).toEqual({ publicPhone: "+573001234567", publicationAuthorized: true });
      expect(calls).toEqual([
        {
          restaurantId: "rest-1",
          branchId: "branch-1",
          actorId: "owner-1",
          publicPhone: "+573001234567",
          evidence: {},
        },
      ]);
      expect(recorded).toHaveLength(1);
      expect(recorded[0]).toEqual({
        actorId: "owner-1",
        actorKind: "RESTAURANT",
        action: "branch.public_phone_updated",
        entityType: "branch",
        entityId: "branch-1",
        diff: {
          publicPhone: {
            from: null,
            to: "configured",
          },
          publicationAuthorization: "granted",
        },
      });
      expect(JSON.stringify(recorded[0])).not.toContain("+573001234567");
    });
  });

  describe("RestaurantRepository y PublicRestaurantsController", () => {
    it("updateBranchPublicPhone convierte error PG 22P02 en null", async () => {
      const repo = new RestaurantRepository({
        pool: {
          query: () => Promise.reject(Object.assign(new Error("invalid uuid"), { code: "22P02" })),
        },
      } as unknown as Database);

      await expect(
        repo.updateBranchPublicPhone({
          restaurantId: "no-es-uuid",
          branchId: "tampoco",
          actorId: "owner-1",
          publicPhone: "+573001234567",
        }),
      ).resolves.toBeNull();
    });

    it("listPublicRestaurants aplica filtro ACTIVE/ACTIVE sin e.status, escapa ILIKE y usa lista blanca estricta", async () => {
      const queries: Array<{ sql: string; params: unknown[] }> = [];
      let call = 0;
      const repo = new RestaurantRepository({
        pool: {
          query: (sql: string, params: unknown[]) => {
            queries.push({ sql, params });
            call += 1;
            if (call === 1) {
              return Promise.resolve({ rows: [{ total: 1 }], rowCount: 1 });
            }
            return Promise.resolve({
              rows: [
                {
                  tradeName: "Asados 100% Puro",
                  branchName: "Centro",
                  neighborhood: "Parque Principal",
                  whatsapp: "+573001112233",
                  id: "no-debe-salir",
                  nit: "9001234567",
                  email: "privado@example.invalid",
                  phoneE164: "+573110000000",
                },
              ],
              rowCount: 1,
            });
          },
        },
      } as unknown as Database);

      const controller = new PublicRestaurantsController(repo);
      const page = await controller.list("100%_puro", "99", "0");

      expect(queries).toHaveLength(2);
      expect(queries[0]?.sql).toContain(`r.status = 'ACTIVE'`);
      expect(queries[0]?.sql).toContain(`b.status = 'ACTIVE'`);
      expect(queries[0]?.sql).toContain(`b."publicPhone" IS NOT NULL`);
      expect(queries[0]?.sql).not.toContain(`e.status`);
      expect(queries[0]?.sql).toContain(`ESCAPE '\\'`);
      expect(queries[0]?.params).toEqual(["%100\\%\\_puro%"]);

      expect(queries[1]?.sql).toContain(
        `ORDER BY lower(r."tradeName") ASC, lower(b.name) ASC, b.id ASC`,
      );
      expect(queries[1]?.params).toEqual(["%100\\%\\_puro%", 50, 0]);

      expect(page).toEqual({
        items: [
          {
            tradeName: "Asados 100% Puro",
            branchName: "Centro",
            neighborhood: "Parque Principal",
            whatsapp: "+573001112233",
          },
        ],
        total: 1,
        limit: 50,
        offset: 0,
      });
      expect(Object.keys(page.items[0] ?? {}).sort()).toEqual([
        "branchName",
        "neighborhood",
        "tradeName",
        "whatsapp",
      ]);
    });
  });
});
