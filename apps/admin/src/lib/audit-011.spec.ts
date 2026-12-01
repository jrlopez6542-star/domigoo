import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminPortalPath = path.resolve(__dirname, "../components/admin-portal.tsx");
describe("ORDEN 011 + ORDEN 034 (D11a) - Admin lastDecision y ordersByStatus", () => {
  test("admin-portal.tsx usa lastDecision (sin c.reason muerto) y muestra ordersByStatus en estadisticas", () => {
    const tsx = readFileSync(adminPortalPath, "utf8");
    expect(tsx).not.toContain("c.reason");
    expect(tsx).toContain("c.lastDecision");
    expect(tsx).toContain("formatVerificationLastDecisionReason");
    expect(tsx).toContain('data-testid="admin-stats-by-status"');
    expect(tsx).toContain("Object.entries(stats.ordersByStatus)");
  });
});
