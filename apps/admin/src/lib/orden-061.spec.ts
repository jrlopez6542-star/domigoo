import { VERIFICATION_RULE_LABELS, verificationRuleLabel } from "./contracts";

describe("ORDEN 061 — etiquetas de reglas de verificación en admin", () => {
  it("expone etiqueta legible para VEHICLE_TYPE_ALLOWED y conserva VEHICLE_MOTORCYCLE para historial", () => {
    expect(VERIFICATION_RULE_LABELS["VEHICLE_TYPE_ALLOWED"]).toContain("bicicleta");
    expect(verificationRuleLabel("VEHICLE_TYPE_ALLOWED")).toBe(
      VERIFICATION_RULE_LABELS["VEHICLE_TYPE_ALLOWED"],
    );
    expect(VERIFICATION_RULE_LABELS["VEHICLE_MOTORCYCLE"]).toContain("motocicleta");
    expect(verificationRuleLabel("VEHICLE_MOTORCYCLE")).toBe(
      VERIFICATION_RULE_LABELS["VEHICLE_MOTORCYCLE"],
    );
    expect(verificationRuleLabel("UNKNOWN_CODE")).toBe("UNKNOWN_CODE");
  });
});
