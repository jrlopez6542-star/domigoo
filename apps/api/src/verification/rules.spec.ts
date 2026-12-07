import {
  decideCase,
  evaluateRules,
  requiredDocuments,
  RULE_CODES,
  ruleCodeLabel,
  type RuleFacts,
  type RuleVehicle,
} from "./rules.js";

const today = "2026-11-10";
const vehicle: RuleVehicle = {
  type: "MOTORCYCLE",
  plate: "ABC12D",
  status: "ACTIVE",
  soatExpiresOn: "2027-01-15",
  techExpiresOn: "2027-06-01",
};
const bicycleVehicle: RuleVehicle = {
  type: "BICYCLE",
  plate: null,
  status: "ACTIVE",
  soatExpiresOn: null,
  techExpiresOn: null,
};
const electricVehicle: RuleVehicle = {
  type: "ELECTRIC",
  plate: null,
  status: "ACTIVE",
  soatExpiresOn: null,
  techExpiresOn: null,
};
const types = [
  "NATIONAL_ID",
  "DRIVER_LICENSE",
  "SOAT",
  "TECH_INSPECTION",
  "VEHICLE_PHOTO",
  "PROFILE_PHOTO",
];
const nonMotorTypes = ["NATIONAL_ID", "PROFILE_PHOTO", "VEHICLE_PHOTO"];

function documents(
  mimeType = "application/pdf",
  byteSize = 120,
  docTypes: readonly string[] = types,
): RuleFacts["documents"] {
  return docTypes.map((type) => ({ type, mimeType, byteSize, status: "UPLOADED" }));
}

function facts(overrides: Partial<RuleFacts> = {}): RuleFacts {
  return {
    documents: documents(),
    vehicle,
    otherActivePlate: false,
    otherIdentity: false,
    today,
    ...overrides,
  };
}

describe("reglas automáticas", () => {
  const table: { name: string; facts: RuleFacts; failed: string }[] = [
    {
      name: "falta un documento",
      facts: facts({ documents: documents().filter((item) => item.type !== "PROFILE_PHOTO") }),
      failed: "REQUIRED_DOCUMENTS",
    },
    {
      name: "SOAT vencido",
      facts: facts({ vehicle: { ...vehicle, soatExpiresOn: "2026-11-10" } }),
      failed: "SOAT_VALID",
    },
    {
      name: "placa repetida",
      facts: facts({ otherActivePlate: true }),
      failed: "PLATE_UNIQUE",
    },
    {
      name: "expediente completo",
      facts: facts(),
      failed: "",
    },
  ];

  it.each(table)("$name no termina en APPROVED", (row) => {
    const checks = evaluateRules(row.facts);
    expect(decideCase(checks)).toBe(row.failed === "" ? "PENDING_HUMAN" : "NEEDS_CHANGES");
    expect(checks.map((item) => item.code)).toEqual([
      "REQUIRED_DOCUMENTS",
      "FILE_BOUNDS",
      "VEHICLE_TYPE_ALLOWED",
      "PLATE_UNIQUE",
      "SOAT_VALID",
      "TECH_VALID",
      "IDENTITY_UNIQUE",
    ]);
    const failed = checks.find((item) => item.outcome === "FAIL")?.code ?? "";
    expect(failed).toBe(row.failed);
  });

  it("rechaza un MIME ajeno y un archivo por encima de 10 MB", () => {
    const mime = evaluateRules(facts({ documents: documents("application/x-msdownload") }));
    expect(mime.find((item) => item.code === "FILE_BOUNDS")?.outcome).toBe("FAIL");
    const huge = evaluateRules(
      facts({ documents: documents("application/pdf", 10 * 1024 * 1024 + 1) }),
    );
    expect(huge.find((item) => item.code === "FILE_BOUNDS")?.outcome).toBe("FAIL");
    expect(decideCase(mime)).toBe("NEEDS_CHANGES");
  });

  it("acepta en FILE_BOUNDS los mismos tipos que admite la carga (PDF, JPEG y PNG)", () => {
    for (const mimeType of ["application/pdf", "image/jpeg", "image/png"]) {
      const checks = evaluateRules(facts({ documents: documents(mimeType) }));
      expect(checks.find((item) => item.code === "FILE_BOUNDS")?.outcome).toBe("PASS");
      expect(decideCase(checks)).toBe("PENDING_HUMAN");
    }
    const gif = evaluateRules(facts({ documents: documents("image/gif") }));
    expect(gif.find((item) => item.code === "FILE_BOUNDS")?.outcome).toBe("FAIL");
  });

  it("ORDEN 061: requiredDocuments exige 6 para MOTORCYCLE y 3 para BICYCLE/ELECTRIC", () => {
    expect(requiredDocuments("MOTORCYCLE")).toEqual(types);
    expect(requiredDocuments("BICYCLE")).toEqual(nonMotorTypes);
    expect(requiredDocuments("ELECTRIC")).toEqual(nonMotorTypes);
  });

  it("ORDEN 061: bicicleta pasa; eléctrico declarado no queda habilitado por el expediente preliminar", () => {
    for (const nonMotor of [bicycleVehicle, electricVehicle]) {
      const checks = evaluateRules(
        facts({
          vehicle: nonMotor,
          documents: documents("image/jpeg", 2048, nonMotorTypes),
        }),
      );
      expect(decideCase(checks)).toBe(
        nonMotor.type === "ELECTRIC" ? "NEEDS_CHANGES" : "PENDING_HUMAN",
      );
      expect(checks.find((c) => c.code === "REQUIRED_DOCUMENTS")?.outcome).toBe("PASS");
      expect(checks.find((c) => c.code === "VEHICLE_TYPE_ALLOWED")?.outcome).toBe(
        nonMotor.type === "ELECTRIC" ? "FAIL" : "PASS",
      );
      expect(checks.find((c) => c.code === "PLATE_UNIQUE")?.outcome).toBe("NOT_APPLICABLE");
      expect(checks.find((c) => c.code === "SOAT_VALID")?.outcome).toBe("NOT_APPLICABLE");
      expect(checks.find((c) => c.code === "TECH_VALID")?.outcome).toBe("NOT_APPLICABLE");
      expect(checks.some((c) => c.code === "VEHICLE_MOTORCYCLE")).toBe(false);
    }
  });

  it("ORDEN 061: bicicleta sin foto del vehículo falla REQUIRED_DOCUMENTS", () => {
    const checks = evaluateRules(
      facts({
        vehicle: bicycleVehicle,
        documents: documents(
          "image/jpeg",
          2048,
          nonMotorTypes.filter((item) => item !== "VEHICLE_PHOTO"),
        ),
      }),
    );
    expect(decideCase(checks)).toBe("NEEDS_CHANGES");
    const requiredCheck = checks.find((c) => c.code === "REQUIRED_DOCUMENTS");
    expect(requiredCheck?.outcome).toBe("FAIL");
    expect(requiredCheck?.detail).toEqual({ missing: ["VEHICLE_PHOTO"] });
  });

  it("ORDEN 061: tipo de vehículo desconocido falla VEHICLE_TYPE_ALLOWED", () => {
    const checks = evaluateRules(
      facts({
        vehicle: {
          type: "CAR",
          plate: null,
          status: "ACTIVE",
          soatExpiresOn: null,
          techExpiresOn: null,
        },
        documents: documents(),
      }),
    );
    expect(decideCase(checks)).toBe("NEEDS_CHANGES");
    expect(checks.find((c) => c.code === "VEHICLE_TYPE_ALLOWED")?.outcome).toBe("FAIL");
  });

  it("ORDEN 061: conserva VEHICLE_MOTORCYCLE en RULE_CODES y etiquetas para casos históricos sin emitirlo en nuevos", () => {
    expect(RULE_CODES).toContain("VEHICLE_MOTORCYCLE");
    expect(RULE_CODES).toContain("VEHICLE_TYPE_ALLOWED");
    expect(ruleCodeLabel("VEHICLE_MOTORCYCLE")).toContain("motocicleta");
    expect(ruleCodeLabel("VEHICLE_TYPE_ALLOWED")).toContain("bicicleta");
    const checks = evaluateRules(facts());
    expect(checks.some((c) => c.code === "VEHICLE_MOTORCYCLE")).toBe(false);
  });
});
