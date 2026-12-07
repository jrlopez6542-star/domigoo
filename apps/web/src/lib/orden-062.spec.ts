import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/proxy/[...path]/route";
import { ProxyError } from "./api-client";
import {
  canSubmitVerification,
  COURIER_VEHICLE_LOCKED_MESSAGE,
  countUploadedRequiredDocuments,
  courierDocumentStatusLabel,
  describeVerificationSubmitOutcome,
  isMissingDocumentStorageConsentError,
  isVehicleLockedApiError,
  mapCourierOnboardingApiError,
  MAX_COURIER_DOCUMENT_BYTES,
  normalizeMotorcyclePlate,
  requiredDocumentsForVehicle,
  validateCourierDocumentFile,
  validateVehicleForm,
  VERIFICATION_PENDING_MESSAGE,
  type CourierDocumentType,
  type UploadedCourierDocument,
} from "./courier-onboarding";

function makeUploaded(
  type: CourierDocumentType,
  status: UploadedCourierDocument["status"] = "UPLOADED",
): UploadedCourierDocument {
  return {
    id: `doc-${type}`,
    type,
    status,
    mimeType: "image/jpeg",
    byteSize: 2048,
  };
}

describe("ORDEN 062 — lógica de vehículo, documentos y envío a verificación", () => {
  it("devuelve los documentos requeridos según tipo de vehículo (6 para moto, 3 para bici/eléctrico)", () => {
    const moto = requiredDocumentsForVehicle("MOTORCYCLE");
    expect(moto.map((d) => d.type)).toEqual([
      "NATIONAL_ID",
      "DRIVER_LICENSE",
      "SOAT",
      "TECH_INSPECTION",
      "VEHICLE_PHOTO",
      "PROFILE_PHOTO",
    ]);
    expect(moto.filter((d) => d.usesDeclaredExpiry).map((d) => d.type)).toEqual([
      "DRIVER_LICENSE",
      "SOAT",
      "TECH_INSPECTION",
    ]);

    for (const nonMotor of ["BICYCLE", "ELECTRIC"] as const) {
      const docs = requiredDocumentsForVehicle(nonMotor);
      expect(docs.map((d) => d.type)).toEqual(["NATIONAL_ID", "PROFILE_PHOTO", "VEHICLE_PHOTO"]);
      expect(docs.some((d) => d.usesDeclaredExpiry)).toBe(false);
    }
  });

  it("solo las fotos usan capture; los documentos permiten elegir un PDF o imagen guardados", () => {
    for (const vehicleType of ["MOTORCYCLE", "BICYCLE", "ELECTRIC"] as const) {
      for (const spec of requiredDocumentsForVehicle(vehicleType)) {
        if (spec.type === "PROFILE_PHOTO") {
          expect(spec.capture).toBe("user");
        } else if (spec.type === "VEHICLE_PHOTO") {
          expect(spec.capture).toBe("environment");
        } else {
          expect(spec.capture).toBeUndefined();
        }
      }
    }
  });

  it("valida y normaliza el formulario de vehículo para moto y omite campos de moto en bici/eléctrico", () => {
    expect(normalizeMotorcyclePlate("abc-12d")).toBe("ABC12D");
    expect(normalizeMotorcyclePlate("AB 12")).toBeNull();

    const motoOk = validateVehicleForm({
      type: "MOTORCYCLE",
      plate: "abc-12d",
      soatExpiresOn: "2027-06-15",
      techExpiresOn: "2027-07-01",
    });
    expect(motoOk).toEqual({
      ok: true,
      payload: {
        type: "MOTORCYCLE",
        plate: "ABC12D",
        soatExpiresOn: "2027-06-15",
        techExpiresOn: "2027-07-01",
      },
    });

    const motoBadDate = validateVehicleForm({
      type: "MOTORCYCLE",
      plate: "ABC12D",
      soatExpiresOn: "2027-02-30",
      techExpiresOn: "2027-07-01",
    });
    expect(motoBadDate.ok).toBe(false);

    const bikeOk = validateVehicleForm({
      type: "BICYCLE",
      plate: "IGNORADA",
      soatExpiresOn: "",
      techExpiresOn: "",
    });
    expect(bikeOk).toEqual({ ok: true, payload: { type: "BICYCLE" } });

    const elecOk = validateVehicleForm({
      type: "ELECTRIC",
      declaredElectricCategory: "ELECTRIC_MOPED",
      plate: "",
      soatExpiresOn: "",
      techExpiresOn: "",
    });
    expect(elecOk).toEqual({
      ok: true,
      payload: { type: "ELECTRIC", declaredElectricCategory: "ELECTRIC_MOPED" },
    });
    expect(
      validateVehicleForm({ type: "ELECTRIC", plate: "", soatExpiresOn: "", techExpiresOn: "" }).ok,
    ).toBe(false);
  });

  it("valida tamaño (<= 10 MB) y tipo de archivo (JPEG, PNG, PDF) en el cliente", () => {
    expect(
      validateCourierDocumentFile({ name: "cedula.jpg", type: "image/jpeg", size: 512_000 }),
    ).toEqual({ ok: true, mimeType: "image/jpeg" });

    expect(
      validateCourierDocumentFile({ name: "foto.png", type: "image/png", size: 1024 }),
    ).toEqual({ ok: true, mimeType: "image/png" });

    expect(validateCourierDocumentFile({ name: "soat.pdf", type: "", size: 4096 })).toEqual({
      ok: true,
      mimeType: "application/pdf",
    });

    expect(
      validateCourierDocumentFile({
        name: "grande.pdf",
        type: "application/pdf",
        size: MAX_COURIER_DOCUMENT_BYTES + 1,
      }),
    ).toEqual({ ok: false, message: "El archivo supera 10 MB" });

    expect(
      validateCourierDocumentFile({
        name: "programa.exe",
        type: "application/x-msdownload",
        size: 1200,
      }),
    ).toEqual({ ok: false, message: "Tipo de archivo no permitido" });

    expect(validateCourierDocumentFile({ name: "vacio.jpg", type: "image/jpeg", size: 0 }).ok).toBe(
      false,
    );
  });

  it("mapea errores de la API en español claro sin filtrar códigos técnicos", () => {
    expect(
      mapCourierOnboardingApiError(new ProxyError("Tipo de archivo no permitido", 422), "Fallback"),
    ).toBe("Tipo de archivo no permitido");
    expect(mapCourierOnboardingApiError(new ProxyError("Payload Too Large", 413), "Fallback")).toBe(
      "El archivo supera 10 MB",
    );
    expect(
      mapCourierOnboardingApiError(new ProxyError(COURIER_VEHICLE_LOCKED_MESSAGE, 422), "Fallback"),
    ).toBe(COURIER_VEHICLE_LOCKED_MESSAGE);
    expect(
      mapCourierOnboardingApiError(new ProxyError("Internal Server Error", 500), "Error amigable"),
    ).toBe("Error amigable");

    expect(
      isMissingDocumentStorageConsentError(
        new ProxyError("Hace falta el consentimiento de documentos", 422),
      ),
    ).toBe(true);
    expect(isMissingDocumentStorageConsentError(new ProxyError("Otro error", 422))).toBe(false);

    expect(
      isVehicleLockedApiError(new ProxyError("Para cambiar de vehículo contacta a DOMIGOO", 422)),
    ).toBe(true);
    expect(isVehicleLockedApiError(new ProxyError("Placa repetida", 409))).toBe(false);
  });

  it("habilita el botón de envío a verificación solo cuando perfil, vehículo y todos los documentos requeridos están subidos", () => {
    const partialBike: Partial<Record<CourierDocumentType, UploadedCourierDocument>> = {
      NATIONAL_ID: makeUploaded("NATIONAL_ID"),
      PROFILE_PHOTO: makeUploaded("PROFILE_PHOTO"),
    };
    expect(
      canSubmitVerification({
        courierId: "cour-1",
        vehicleSaved: true,
        vehicleType: "BICYCLE",
        documents: partialBike,
      }),
    ).toBe(false);
    expect(countUploadedRequiredDocuments("BICYCLE", partialBike)).toMatchObject({
      uploaded: 2,
      total: 3,
    });

    const completeBike: Partial<Record<CourierDocumentType, UploadedCourierDocument>> = {
      ...partialBike,
      VEHICLE_PHOTO: makeUploaded("VEHICLE_PHOTO"),
    };
    expect(
      canSubmitVerification({
        courierId: "cour-1",
        vehicleSaved: false,
        vehicleType: "BICYCLE",
        documents: completeBike,
      }),
    ).toBe(false);
    expect(
      canSubmitVerification({
        courierId: "cour-1",
        vehicleSaved: true,
        vehicleType: "BICYCLE",
        documents: completeBike,
      }),
    ).toBe(true);
    // Los mismos 3 documentos NO alcanzan para moto
    expect(
      canSubmitVerification({
        courierId: "cour-1",
        vehicleSaved: true,
        vehicleType: "MOTORCYCLE",
        documents: completeBike,
      }),
    ).toBe(false);
    // Si un documento está REJECTED no cuenta como listo
    expect(
      canSubmitVerification({
        courierId: "cour-1",
        vehicleSaved: true,
        vehicleType: "BICYCLE",
        documents: {
          ...completeBike,
          VEHICLE_PHOTO: makeUploaded("VEHICLE_PHOTO", "REJECTED"),
        },
      }),
    ).toBe(false);

    expect(courierDocumentStatusLabel("MISSING")).toBe("Falta");
    expect(courierDocumentStatusLabel("UPLOADED")).toBe("Subido");
    expect(courierDocumentStatusLabel("ACCEPTED")).toBe("Aceptado");
    expect(courierDocumentStatusLabel("REJECTED")).toBe("Rechazado");
    expect(courierDocumentStatusLabel("OTRO")).toBe("Subido");
  });

  it("describe los resultados PENDING_HUMAN y NEEDS_CHANGES en español comprensible", () => {
    const pending = describeVerificationSubmitOutcome(
      { id: "c-1", status: "PENDING_HUMAN" },
      "BICYCLE",
    );
    expect(pending).toEqual({
      kind: "pending",
      message: VERIFICATION_PENDING_MESSAGE,
      observations: [],
    });

    const needsChanges = describeVerificationSubmitOutcome(
      {
        id: "c-2",
        status: "NEEDS_CHANGES",
        missing: ["VEHICLE_PHOTO"],
        failedRules: ["SOAT_VALID"],
      },
      "MOTORCYCLE",
    );
    expect(needsChanges.kind).toBe("needs_changes");
    expect(needsChanges.observations).toEqual([
      "Falta subir: Foto del vehículo.",
      "La fecha de vencimiento del SOAT debe ser posterior a hoy.",
    ]);
  });
});

describe("ORDEN 062 — proxy web: multipart a couriers/me/documents, binario y rutas bloqueadas", () => {
  const previousApi = process.env["API_BASE_URL"];

  beforeAll(() => {
    process.env["API_BASE_URL"] = "http://127.0.0.1:3999";
  });

  afterAll(() => {
    if (previousApi === undefined) {
      delete process.env["API_BASE_URL"];
    } else {
      process.env["API_BASE_URL"] = previousApi;
    }
  });

  it("reenvía multipart/form-data con bytes binarios intactos hacia couriers/me/documents", async () => {
    const boundary = "----DomigooBoundary062";
    const jpegMagic = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
    const prefix = new TextEncoder().encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\nVEHICLE_PHOTO\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="foto.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
    );
    const suffix = new TextEncoder().encode(`\r\n--${boundary}--\r\n`);
    const multipartBytes = new Uint8Array(prefix.length + jpegMagic.length + suffix.length);
    multipartBytes.set(prefix, 0);
    multipartBytes.set(jpegMagic, prefix.length);
    multipartBytes.set(suffix, prefix.length + jpegMagic.length);

    let capturedUrl = "";
    let capturedContentType = "";
    const capturedBodies: Uint8Array[] = [];

    const previousFetch = globalThis.fetch;
    globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const hdrs = new Headers(init?.headers);
      capturedContentType = hdrs.get("content-type") ?? "";
      if (init?.body instanceof ArrayBuffer) {
        capturedBodies.push(new Uint8Array(init.body));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: "doc-062",
            type: "VEHICLE_PHOTO",
            status: "UPLOADED",
            mimeType: "image/jpeg",
            byteSize: jpegMagic.length,
          }),
          { status: 201, headers: { "content-type": "application/json" } },
        ),
      );
    };

    try {
      const req = new NextRequest("http://127.0.0.1/api/proxy/couriers/me/documents", {
        method: "POST",
        headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
        body: multipartBytes,
      });
      const res = await POST(req, {
        params: Promise.resolve({ path: ["couriers", "me", "documents"] }),
      });
      expect(res.status).toBe(201);
      expect(capturedUrl).toBe("http://127.0.0.1:3999/v1/couriers/me/documents");
      expect(capturedContentType).toBe(`multipart/form-data; boundary=${boundary}`);
      expect(capturedBodies).toHaveLength(1);
      expect(Array.from(capturedBodies[0] ?? [])).toEqual(Array.from(multipartBytes));
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("reenvía bytes binarios intactos al descargar GET couriers/me/documents/:id y conserva nosniff", async () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
    const previousFetch = globalThis.fetch;
    globalThis.fetch = () =>
      Promise.resolve(
        new Response(jpegBytes, {
          status: 200,
          headers: {
            "content-type": "image/jpeg",
            "x-content-type-options": "nosniff",
          },
        }),
      );

    try {
      const req = new NextRequest("http://127.0.0.1/api/proxy/couriers/me/documents/doc-062", {
        method: "GET",
      });
      const res = await GET(req, {
        params: Promise.resolve({ path: ["couriers", "me", "documents", "doc-062"] }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/jpeg");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("no-store");
      const returnedBytes = new Uint8Array(await res.arrayBuffer());
      expect(Array.from(returnedBytes)).toEqual(Array.from(jpegBytes));
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  it("sigue bloqueando rutas no permitidas y traversal con 404 sin llamar a fetch", async () => {
    let fetchCalls = 0;
    const previousFetch = globalThis.fetch;
    globalThis.fetch = () => {
      fetchCalls += 1;
      return Promise.resolve(new Response("{}", { status: 200 }));
    };

    try {
      for (const blocked of [
        ["admin", "verification-cases"],
        ["couriers", "..", "admin", "stats"],
        ["legal-documents"],
      ]) {
        const req = new NextRequest(`http://127.0.0.1/api/proxy/${blocked.join("/")}`, {
          method: "POST",
        });
        const res = await POST(req, { params: Promise.resolve({ path: blocked }) });
        expect(res.status).toBe(404);
      }
      expect(fetchCalls).toBe(0);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
});
