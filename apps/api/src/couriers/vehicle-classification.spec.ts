import type { ObjectStorage } from "../storage/object-storage.js";
import type { PrivacyRepository } from "../privacy/privacy.repository.js";
import type { AuthenticatedRequest } from "../identity/session.guard.js";
import { evaluateRules } from "../verification/rules.js";
import { CourierFilesController } from "./courier-files.controller.js";
import type { CourierFilesRepository } from "./courier-files.repository.js";
import { electricVehicleReview, type ElectricVehicleCategory } from "./vehicle-classification.js";

const request = { auth: { userId: "synthetic" } } as AuthenticatedRequest;

describe("LEGAL-FINAL-002 B05 (categoría declarada informativa)", () => {
  const categories = [
    ["ELECTRIC_BICYCLE", "PEDAL_ASSIST"],
    ["ELECTRIC_KICKSCOOTER", "PERSONAL_MICROMOBILITY"],
    ["ELECTRIC_MOPED", "MOTOR_VEHICLE_OR_EXCEPTION"],
    ["OTHER_ELECTRIC", "UNKNOWN"],
    [undefined, "UNKNOWN"],
  ] as const;

  it.each(categories)(
    "clasifica %s para revisión %s sin emitir aprobación",
    async (category, regimeToReview) => {
      const files = {
        findCourierId: () => Promise.resolve("cour-synthetic"),
        saveVehicle: (input: { declaredElectricCategory?: ElectricVehicleCategory }) =>
          Promise.resolve({
            id: "vehicle-synthetic",
            type: "ELECTRIC",
            plate: null,
            status: "ACTIVE",
            declaredElectricCategory: input.declaredElectricCategory ?? null,
          }),
      } as unknown as CourierFilesRepository;
      const controller = new CourierFilesController(
        files,
        {} as ObjectStorage,
        {} as PrivacyRepository,
      );
      const submitted = await controller.vehicle(
        {
          type: "ELECTRIC",
          ...(category ? { declaredElectricCategory: category } : {}),
          commerciallyEligible: true,
        },
        request,
      );
      expect(submitted.vehicleReview).toEqual({
        code: "ELECTRIC_VEHICLE_REVIEW_REQUIRED",
        declaredCategory: category ?? null,
        regimeToReview,
      });
      const check = evaluateRules({
        documents: [],
        vehicle: {
          type: "ELECTRIC",
          declaredElectricCategory: category ?? null,
          status: "ACTIVE",
          plate: null,
          soatExpiresOn: null,
          techExpiresOn: null,
        },
        otherActivePlate: false,
        otherIdentity: false,
        today: "2026-12-04",
      }).find((rule) => rule.code === "VEHICLE_TYPE_ALLOWED");
      // ORDEN 061 aprobada: el eléctrico sigue habilitado; la categoría declarada solo informa
      // la revisión humana. Bloquear eléctricos (LEGAL-FINAL-002 B05) queda como decisión del propietario.
      expect(check).toMatchObject({ outcome: "PASS", detail: electricVehicleReview(category) });
    },
  );

  it.each([
    { type: "BICYCLE", declaredElectricCategory: "ELECTRIC_BICYCLE" },
    { type: "ELECTRIC", declaredElectricCategory: "EXEMPT" },
    { type: "ELECTRIC", declaredElectricCategory: null },
  ])("no permite categorías inconsistentes o un supuesto estado exento: %j", async (body) => {
    const controller = new CourierFilesController(
      {} as CourierFilesRepository,
      {} as ObjectStorage,
      {} as PrivacyRepository,
    );
    await expect(controller.vehicle(body, request)).rejects.toMatchObject({ status: 422 });
  });
});
