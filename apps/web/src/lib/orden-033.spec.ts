import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const restaurantPortalPath = path.resolve(__dirname, "../components/restaurant-portal.tsx");

function extractCancellableStatuses(source: string): string[] {
  const match = source.match(/RESTAURANT_CANCELLABLE_STATUSES\s*=\s*new Set\(\[([^\]]*)\]\)/);
  if (!match?.[1]) {
    throw new Error("No se encontró RESTAURANT_CANCELLABLE_STATUSES en restaurant-portal.tsx");
  }
  return Array.from(match[1].matchAll(/"([A-Z_]+)"/g), (item) => item[1] ?? "");
}

describe("ORDEN 033 (D10a) - Web restaurante: cancelar DRAFT con confirmación y bloquear tras PICKED_UP", () => {
  test("RESTAURANT_CANCELLABLE_STATUSES incluye DRAFT y excluye estados posteriores a recogida y terminales", () => {
    const tsx = readFileSync(restaurantPortalPath, "utf8");
    const statuses = extractCancellableStatuses(tsx);

    expect(statuses).toEqual([
      "DRAFT",
      "SEEKING_COURIER",
      "ACCEPTED",
      "ARRIVING_PICKUP",
      "AT_PICKUP",
    ]);
    for (const forbidden of [
      "PICKED_UP",
      "AT_DROPOFF",
      "DELIVERED",
      "EXPIRED",
      "CANCELLED_RESTAURANT",
      "CANCELLED_COURIER",
      "CANCELLED_ADMIN",
      "FAILED",
    ]) {
      expect(statuses).not.toContain(forbidden);
    }
  });

  test("restaurant-portal.tsx ofrece cancelación con confirmación también para el borrador recién creado", () => {
    const tsx = readFileSync(restaurantPortalPath, "utf8");
    expect(tsx).toContain('data-testid="cancel-draft-btn"');
    expect(tsx).toContain('data-testid="cancel-draft-confirm"');
    expect(tsx).toContain("Cancelar borrador");
    expect(tsx).toContain("Confirmar cancelación");
  });
});
