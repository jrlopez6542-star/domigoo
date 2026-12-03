import { Controller, Get, NotFoundException, Param, Query, Req, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { SessionGuard, type AuthenticatedRequest } from "../identity/session.guard.js";
import { GeoRepository, type RestaurantCourierCandidate } from "./geo.repository.js";

@ApiTags("sucursales")
@Controller("v1/branches")
@UseGuards(SessionGuard)
export class BranchCandidatesController {
  constructor(private readonly geo: GeoRepository) {}

  @Get(":id/couriers")
  @ApiOperation({ summary: "Lista domiciliarios disponibles dentro del radio" })
  async list(
    @Param("id") branchId: string,
    @Query("radiusMeters") radiusRaw: string | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<RestaurantCourierCandidate[]> {
    const userId = request.auth?.userId;
    const radius = readRadius(radiusRaw);
    if (userId === undefined || radius === null) {
      throw new NotFoundException();
    }
    const found = await this.geo.candidates(branchId, userId, radius);
    if (found === "hidden") {
      throw new NotFoundException();
    }
    return found;
  }
}

function readRadius(raw: string | undefined): number | null | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const radius = Number(raw);
  if (radius < 1 || radius > 50000) {
    return null;
  }
  return radius;
}
