import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { formatVerificationLastDecisionReason } from "./contracts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminPortalPath = path.resolve(__dirname, "../components/admin-portal.tsx");

describe("ORDEN 034 (D11a) - Motivo de la última decisión en casos de verificación", () => {
  test("formatVerificationLastDecisionReason omite Motivo cuando lastDecision es null o undefined", () => {
    expect(formatVerificationLastDecisionReason(null)).toBeNull();
    expect(formatVerificationLastDecisionReason(undefined)).toBeNull();
    expect(
      formatVerificationLastDecisionReason({
        decision: "NEEDS_CHANGES",
        reasonCode: "   ",
        comment: "   ",
        decidedAt: "2026-11-30T16:00:00.000Z",
      }),
    ).toBeNull();
  });

  test("formatVerificationLastDecisionReason formatea reasonCode y comment de la última decisión", () => {
    expect(
      formatVerificationLastDecisionReason({
        decision: "NEEDS_CHANGES",
        reasonCode: "SOAT_BORROSO",
        comment: "Sube una foto legible del SOAT vigente",
        decidedAt: "2026-11-30T16:00:00.000Z",
      }),
    ).toBe("Motivo de la última decisión: SOAT_BORROSO - Sube una foto legible del SOAT vigente");
  });

  test("admin-portal.tsx elimina c.reason muerto y renderiza lastDecision solo cuando existe", () => {
    const tsx = readFileSync(adminPortalPath, "utf8");
    expect(tsx).not.toContain("c.reason");
    expect(tsx).not.toContain("reason?:");
    expect(tsx).toContain("lastDecision?: VerificationCaseLastDecision | null;");
    expect(tsx).toContain("formatVerificationLastDecisionReason(c.lastDecision)");
    expect(tsx).toContain("verification-case-reason-");
    expect(tsx).toContain('overflowWrap: "anywhere"');
  });
});
