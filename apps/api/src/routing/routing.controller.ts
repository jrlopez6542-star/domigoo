import { Controller, Get, NotFoundException, Param, Req, Res, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { SessionGuard, type AuthenticatedRequest } from "../identity/session.guard.js";
import { RoutingRepository } from "./routing.repository.js";
import {
  RoutingService,
  type CourierRouteView,
  type EtaView,
  type PublicEtaView,
} from "./routing.service.js";

@ApiTags("rutas")
@Controller("v1")
export class RoutingController {
  constructor(
    private readonly repository: RoutingRepository,
    private readonly routing: RoutingService,
  ) {}

  @Get("orders/:id/route")
  @UseGuards(SessionGuard)
  @ApiOperation({
    summary: "Ruta por calles y tiempo estimado hacia la siguiente parada (OSRM)",
    description:
      "Domiciliario asignado: geometría, distancia y ETA. Restaurante: solo ETA, sin geometría ni posición. Sin ruta por vías: state UNAVAILABLE (nunca una línea recta).",
  })
  async route(
    @Param("id") id: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CourierRouteView | EtaView> {
    response.setHeader("Cache-Control", "no-store, private");
    const userId = request.auth?.userId;
    const context = userId === undefined ? null : await this.repository.forViewer(id, userId);
    if (context === null) throw new NotFoundException();
    return context.viewer === "COURIER"
      ? this.routing.forCourier(context)
      : this.routing.forRestaurant(context);
  }

  @Get("tracking/:token/eta")
  @ApiOperation({
    summary: "Tiempo aproximado de entrega para el enlace público",
    description:
      "Solo en PICKED_UP/AT_DROPOFF y en bloques de 5 minutos. No devuelve destino, geometría ni coordenadas.",
  })
  async publicEta(
    @Param("token") token: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<PublicEtaView> {
    response.setHeader("X-Robots-Tag", "noindex, nofollow");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cache-Control", "no-store, private");
    const context = await this.repository.forPublicToken(token);
    if (context === null) throw new NotFoundException();
    return this.routing.forPublic(context);
  }
}
