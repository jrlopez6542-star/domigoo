import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/proxy/[...path]/route.js";
import {
  getRestaurantInactiveMessage,
  getRestaurantReturnedNotice,
  RESTAURANT_DRAFT_MESSAGE,
} from "./portal-helpers.js";

describe("ORDEN 054 - Aviso de registro devuelto en Mi negocio (web restaurante)", () => {
  it("muestra el aviso exacto solo cuando el restaurante está en DRAFT con reviewNote no vacío", () => {
    expect(
      getRestaurantReturnedNotice({
        status: "DRAFT",
        restaurantStatus: "DRAFT",
        reviewNote: "  Verifica el NIT y completa el horario de la sucursal  ",
      }),
    ).toBe(
      "DOMIGOO devolvió tu registro: Verifica el NIT y completa el horario de la sucursal. Corrige y vuelve a enviarlo.",
    );

    // Si reviewNote es null o vacío, no muestra aviso de devolución y se conserva el texto normal
    expect(
      getRestaurantReturnedNotice({
        status: "DRAFT",
        restaurantStatus: "DRAFT",
        reviewNote: null,
      }),
    ).toBeNull();
    expect(
      getRestaurantReturnedNotice({
        status: "DRAFT",
        restaurantStatus: "DRAFT",
        reviewNote: "   ",
      }),
    ).toBeNull();
    expect(
      getRestaurantInactiveMessage({
        status: "DRAFT",
        restaurantStatus: "DRAFT",
        reviewNote: null,
      }),
    ).toBe(RESTAURANT_DRAFT_MESSAGE);

    // En otros estados nunca muestra el aviso de devolución
    for (const restaurantStatus of ["PENDING_REVIEW", "ACTIVE", "SUSPENDED", "CLOSED"]) {
      expect(
        getRestaurantReturnedNotice({
          status: "ACTIVE",
          restaurantStatus,
          reviewNote: "Motivo anterior",
        }),
      ).toBeNull();
    }
    expect(getRestaurantReturnedNotice(undefined)).toBeNull();
  });

  it("restaurant-portal.tsx renderiza el aviso en Mi negocio usando getRestaurantReturnedNotice", () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/restaurant-portal.tsx"),
      "utf8",
    );
    expect(source).toContain("getRestaurantReturnedNotice(activeBranch)");
    expect(source).toContain('data-testid="restaurant-returned-notice"');
    expect(source).toContain("reviewNote?: string | null;");
  });

  it("el proxy web NO abre rutas de admin/restaurants", async () => {
    const getList = await GET(
      new NextRequest("http://localhost:3000/api/proxy/admin/restaurants", { method: "GET" }),
      { params: Promise.resolve({ path: ["admin", "restaurants"] }) },
    );
    expect(getList.status).toBe(404);

    const postActivate = await POST(
      new NextRequest("http://localhost:3000/api/proxy/admin/restaurants/r1/activate", {
        method: "POST",
      }),
      { params: Promise.resolve({ path: ["admin", "restaurants", "r1", "activate"] }) },
    );
    expect(postActivate.status).toBe(404);

    const postReturn = await POST(
      new NextRequest("http://localhost:3000/api/proxy/admin/restaurants/r1/return", {
        method: "POST",
      }),
      { params: Promise.resolve({ path: ["admin", "restaurants", "r1", "return"] }) },
    );
    expect(postReturn.status).toBe(404);
  });
});
