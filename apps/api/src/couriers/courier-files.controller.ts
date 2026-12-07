import {
  Body,
  Catch,
  Controller,
  Get,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import type { Response } from "express";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiConsumes, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SessionGuard, type AuthenticatedRequest } from "../identity/session.guard.js";
import { PrivacyRepository } from "../privacy/privacy.repository.js";
import {
  detectDocumentMime,
  MAX_DOCUMENT_BYTES,
  ObjectStorage,
} from "../storage/object-storage.js";
import { isVehicleType, type VehicleType } from "../verification/rules.js";
import { CourierFilesRepository } from "./courier-files.repository.js";
import {
  electricVehicleReview,
  isElectricVehicleCategory,
  type ElectricVehicleCategory,
} from "./vehicle-classification.js";

const DOCUMENT_TYPES = [
  "NATIONAL_ID",
  "DRIVER_LICENSE",
  "SOAT",
  "TECH_INSPECTION",
  "VEHICLE_PHOTO",
  "PROFILE_PHOTO",
] as const;

type UploadedBytes = {
  buffer?: Buffer;
  size?: number;
};

type JsonResponse = {
  status: (code: number) => { json: (body: unknown) => void };
};

@Catch()
class DocumentUploadFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<JsonResponse>();
    if (isFileTooLarge(exception)) {
      response.status(422).json({ message: "El archivo supera 10 MB" });
      return;
    }
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      response
        .status(exception.getStatus())
        .json(typeof body === "string" ? { message: body } : body);
      return;
    }
    response.status(500).json({ message: "No se pudo guardar el archivo" });
  }
}

function isFileTooLarge(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "LIMIT_FILE_SIZE"
  );
}

@ApiTags("domiciliarios")
@Controller("v1/couriers/me")
@UseGuards(SessionGuard)
export class CourierFilesController {
  constructor(
    private readonly files: CourierFilesRepository,
    private readonly storage: ObjectStorage,
    private readonly privacy: PrivacyRepository,
  ) {}

  @Post("vehicle")
  @ApiOperation({
    summary: "Registra el vehículo del domiciliario (motocicleta, bicicleta o eléctrico)",
  })
  async vehicle(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<{
    id: string;
    type: VehicleType;
    plate: string | null;
    status: "ACTIVE";
    vehicleReview?: ReturnType<typeof electricVehicleReview>;
  }> {
    const userId = request.auth?.userId;
    if (userId === undefined) {
      throw new NotFoundException();
    }
    const parsed = readVehicle(body);
    if (!parsed.ok) {
      throw new HttpException({ message: parsed.message }, 422);
    }
    const courierId = await this.files.findCourierId(userId);
    if (courierId === null) {
      throw new NotFoundException();
    }
    const saved = await this.files.saveVehicle({ courierId, ...parsed.value });
    if (saved === "missing") {
      throw new NotFoundException();
    }
    if (saved === "approved-type-locked") {
      throw new HttpException({ message: "Para cambiar de vehículo contacta a DOMIGOO" }, 422);
    }
    if (saved === "conflict") {
      throw new HttpException({ message: "Ya hay un vehículo activo con esa placa" }, 409);
    }
    if (!isVehicleType(saved.type) || saved.status !== "ACTIVE") {
      throw new Error("El vehículo guardado no tiene un tipo permitido ni estado activo");
    }
    return {
      id: saved.id,
      type: saved.type,
      plate: saved.plate,
      status: "ACTIVE",
      ...(saved.type === "ELECTRIC"
        ? { vehicleReview: electricVehicleReview(saved.declaredElectricCategory) }
        : {}),
    };
  }

  @Post("documents")
  @UseFilters(DocumentUploadFilter)
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_DOCUMENT_BYTES } }))
  @ApiConsumes("multipart/form-data")
  @ApiOperation({ summary: "Guarda un documento privado y su SHA-256" })
  async upload(
    @UploadedFile() file: UploadedBytes | undefined,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
  ): Promise<{
    id: string;
    sha256: string;
    mimeType: string;
    byteSize: number;
    type: string;
    status: "UPLOADED";
  }> {
    const userId = request.auth?.userId;
    const type = readDocumentType(body);
    const expires = readOptionalDate(body);
    if (userId === undefined || type === null || expires === null) {
      throw new NotFoundException();
    }
    if (!(await this.privacy.isCurrent(userId, "DOCUMENT_STORAGE"))) {
      throw new HttpException({ message: "Hace falta el consentimiento de documentos" }, 422);
    }
    const bytes = file?.buffer;
    if (bytes === undefined || bytes.length === 0) {
      throw new HttpException({ message: "Falta el archivo" }, 422);
    }
    if (bytes.length > MAX_DOCUMENT_BYTES) {
      throw new HttpException({ message: "El archivo supera 10 MB" }, 422);
    }
    const mimeType = detectDocumentMime(bytes);
    if (mimeType === null) {
      throw new HttpException({ message: "Tipo de archivo no permitido" }, 422);
    }
    const courierId = await this.files.findCourierId(userId);
    if (courierId === null) {
      throw new NotFoundException();
    }
    const stored = await this.storage.put(bytes, { mimeType });
    const saved = await this.files.addDocument({
      courierId,
      type,
      storageKey: stored.key,
      sha256: stored.sha256,
      mimeType,
      byteSize: bytes.length,
      declaredExpiresOn: expires.date,
    });
    if (saved.status !== "UPLOADED") {
      throw new Error("La carga no puede aceptar ni aprobar el documento");
    }
    return {
      id: saved.id,
      sha256: saved.sha256,
      mimeType: saved.mimeType,
      byteSize: saved.byteSize,
      type: saved.type,
      status: "UPLOADED",
    };
  }

  @Get("documents/:id")
  @ApiOperation({ summary: "Lee un documento propio sin publicar una URL" })
  async download(
    @Param("id") id: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const userId = request.auth?.userId;
    if (userId === undefined) {
      throw new NotFoundException();
    }
    const document = await this.files.findOwnedDocument(id, userId);
    if (document === null) {
      throw new NotFoundException();
    }
    const bytes = await this.storage.read(document.storageKey);
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(bytes, { type: document.mimeType, length: bytes.length });
  }
}

type ParsedVehicle =
  | {
      type: "MOTORCYCLE";
      plate: string;
      soatExpiresOn: string;
      techExpiresOn: string;
    }
  | {
      type: "BICYCLE" | "ELECTRIC";
      declaredElectricCategory?: ElectricVehicleCategory;
      plate: null;
      soatExpiresOn: null;
      techExpiresOn: null;
    };

function readVehicle(
  body: unknown,
): { ok: true; value: ParsedVehicle } | { ok: false; message: string } {
  if (typeof body !== "object" || body === null) {
    return { ok: false, message: "Datos de vehículo inválidos" };
  }
  const record = body as Record<string, unknown>;
  const rawType = record["type"] === undefined ? "MOTORCYCLE" : record["type"];
  if (!isVehicleType(rawType)) {
    return {
      ok: false,
      message: "Tipo de vehículo no permitido. Usa MOTORCYCLE, BICYCLE o ELECTRIC",
    };
  }
  const declaredCategory = record["declaredElectricCategory"];
  if (
    declaredCategory !== undefined &&
    (rawType !== "ELECTRIC" || !isElectricVehicleCategory(declaredCategory))
  ) {
    return {
      ok: false,
      message: "La categoría eléctrica declarada no es válida para este vehículo",
    };
  }
  if (rawType === "BICYCLE" || rawType === "ELECTRIC") {
    const hasMotoField =
      (record["plate"] !== undefined && record["plate"] !== null) ||
      (record["soatExpiresOn"] !== undefined && record["soatExpiresOn"] !== null) ||
      (record["techExpiresOn"] !== undefined && record["techExpiresOn"] !== null);
    if (hasMotoField) {
      return {
        ok: false,
        message:
          "Este formulario preliminar no recibe placa, SOAT ni tecnomecánica para bicicleta o eléctrico; no constituye exención legal",
      };
    }
    return {
      ok: true,
      value: {
        type: rawType,
        ...(isElectricVehicleCategory(declaredCategory)
          ? { declaredElectricCategory: declaredCategory }
          : {}),
        plate: null,
        soatExpiresOn: null,
        techExpiresOn: null,
      },
    };
  }
  if (typeof record["plate"] !== "string") {
    return {
      ok: false,
      message: "La motocicleta requiere placa, SOAT y tecnomecánica válidos",
    };
  }
  const plate = normalizePlate(record["plate"]);
  const soatExpiresOn = readDate(record["soatExpiresOn"]);
  const techExpiresOn = readDate(record["techExpiresOn"]);
  if (plate === null || soatExpiresOn === null || techExpiresOn === null) {
    return {
      ok: false,
      message: "La motocicleta requiere placa, SOAT y tecnomecánica válidos",
    };
  }
  return { ok: true, value: { type: "MOTORCYCLE", plate, soatExpiresOn, techExpiresOn } };
}

function normalizePlate(raw: string): string | null {
  const plate = raw.toUpperCase().replaceAll(/[\s-]/g, "");
  if (!/^[A-Z0-9]{5,6}$/.test(plate)) {
    return null;
  }
  return plate;
}

function readDocumentType(body: unknown): (typeof DOCUMENT_TYPES)[number] | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const type = (body as Record<string, unknown>)["type"];
  return isDocumentType(type) ? type : null;
}

function isDocumentType(value: unknown): value is (typeof DOCUMENT_TYPES)[number] {
  return DOCUMENT_TYPES.some((item) => item === value);
}

function readOptionalDate(body: unknown): { date: string | null } | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const value = (body as Record<string, unknown>)["declaredExpiresOn"];
  if (value === undefined || value === null || value === "") {
    return { date: null };
  }
  const date = readDate(value);
  return date === null ? null : { date };
}

function readDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    return null;
  }
  return value;
}
