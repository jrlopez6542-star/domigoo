import type { Database } from "../database.js";
import { VerificationRepository } from "./verification.repository.js";

describe("VerificationRepository.listPending (ORDEN 034, D11a)", () => {
  it("consulta casos pendientes y su última decisión en una sola query parametrizada sin N+1", async () => {
    const queries: Array<{ sql: string; params: unknown[] | undefined }> = [];
    const submittedA = new Date("2026-11-30T14:00:00.000Z");
    const submittedB = new Date("2026-11-30T15:00:00.000Z");
    const decidedB = new Date("2026-11-30T16:30:00.000Z");

    const db = {
      pool: {
        query: (sql: string, params?: unknown[]) => {
          queries.push({ sql, params });
          return Promise.resolve({
            rows: [
              {
                id: "case-sin-decision",
                courierId: "cour-a",
                courierName: "Camila Prueba",
                submittedAt: submittedA,
                lastDecisionOutcome: null,
                lastDecisionReasonCode: null,
                lastDecisionComment: null,
                lastDecisionDecidedAt: null,
              },
              {
                id: "case-con-decision",
                courierId: "cour-b",
                courierName: "Andrés Prueba",
                submittedAt: submittedB,
                lastDecisionOutcome: "NEEDS_CHANGES",
                lastDecisionReasonCode: "SOAT_BORROSO",
                lastDecisionComment: "Adjuntar foto legible del SOAT vigente",
                lastDecisionDecidedAt: decidedB,
              },
            ],
          });
        },
      },
    } as unknown as Database;

    const repo = new VerificationRepository(db);
    const items = await repo.listPending();

    expect(queries).toHaveLength(1);
    expect(queries[0]?.params).toEqual(["PENDING_HUMAN"]);
    expect(queries[0]?.sql).toContain("LEFT JOIN LATERAL");
    expect(queries[0]?.sql).toContain('ORDER BY vd."createdAt" DESC, vd.id DESC');

    expect(items).toEqual([
      {
        id: "case-sin-decision",
        courierId: "cour-a",
        status: "PENDING_HUMAN",
        courierName: "Camila Prueba",
        submittedAt: "2026-11-30T14:00:00.000Z",
        lastDecision: null,
      },
      {
        id: "case-con-decision",
        courierId: "cour-b",
        status: "PENDING_HUMAN",
        courierName: "Andrés Prueba",
        submittedAt: "2026-11-30T15:00:00.000Z",
        lastDecision: {
          decision: "NEEDS_CHANGES",
          reasonCode: "SOAT_BORROSO",
          comment: "Adjuntar foto legible del SOAT vigente",
          decidedAt: "2026-11-30T16:30:00.000Z",
        },
      },
    ]);
  });
});
