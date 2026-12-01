import {
  Body,
  Controller,
  Get,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { AdminRoles } from "../identity/admin-roles.js";
import { PlatformRolesGuard, type AdminRequest } from "../identity/admin.guard.js";
import { VerificationRepository, type PendingVerificationCase } from "./verification.repository.js";

const OUTCOMES = ["APPROVED", "REJECTED", "NEEDS_CHANGES"] as const;

type DecisionOutcome = (typeof OUTCOMES)[number];

@ApiTags("verificacion")
@Controller("v1/admin/verification-cases")
@UseGuards(PlatformRolesGuard)
@AdminRoles("SUPERADMIN", "REVIEWER")
export class VerificationAdminController {
  constructor(private readonly verification: VerificationRepository) {}

  @Get()
  @ApiOperation({ summary: "Lista los casos que esperan a una persona" })
  @ApiOkResponse({
    description: "Casos de verificación pendientes con la última decisión registrada si existe",
    schema: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "courierId", "status", "courierName", "submittedAt", "lastDecision"],
        properties: {
          id: { type: "string", format: "uuid" },
          courierId: { type: "string", format: "uuid" },
          status: { type: "string", enum: ["PENDING_HUMAN"] },
          courierName: { type: "string" },
          submittedAt: { type: "string", format: "date-time" },
          lastDecision: {
            nullable: true,
            type: "object",
            required: ["decision", "reasonCode", "comment", "decidedAt"],
            properties: {
              decision: { type: "string", enum: ["APPROVED", "REJECTED", "NEEDS_CHANGES"] },
              reasonCode: { type: "string" },
              comment: { type: "string" },
              decidedAt: { type: "string", format: "date-time" },
            },
          },
        },
      },
    },
  })
  async list(): Promise<PendingVerificationCase[]> {
    return this.verification.listPending();
  }

  @Post(":id/decision")
  @ApiOperation({ summary: "Escribe la decisión humana y audita al revisor" })
  async decide(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() request: AdminRequest,
  ): Promise<{ decided: true }> {
    const reviewerId = request.auth?.userId;
    if (reviewerId === undefined) {
      throw new NotFoundException();
    }
    const parsed = readDecision(body);
    if (parsed === null) {
      throw new HttpException({ message: "Falta el motivo de la decisión" }, 422);
    }
    const saved = await this.verification.decide({ caseId: id, reviewerId, ...parsed });
    if (!saved) {
      throw new NotFoundException();
    }
    return { decided: true };
  }
}

function readDecision(body: unknown): {
  outcome: DecisionOutcome;
  reasonCode: string;
  comment: string;
} | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const record = body as Record<string, unknown>;
  if (!isOutcome(record["outcome"])) {
    return null;
  }
  if (typeof record["reasonCode"] !== "string" || typeof record["comment"] !== "string") {
    return null;
  }
  const reasonCode = record["reasonCode"].trim();
  const comment = record["comment"].trim();
  if (!/^[A-Z0-9_]{1,64}$/.test(reasonCode) || comment.length === 0 || comment.length > 2000) {
    return null;
  }
  return { outcome: record["outcome"], reasonCode, comment };
}

function isOutcome(value: unknown): value is DecisionOutcome {
  return OUTCOMES.some((item) => item === value);
}
