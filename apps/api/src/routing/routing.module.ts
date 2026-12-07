import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module.js";
import {
  defaultOsrmFetch,
  OSRM_CONFIG,
  OSRM_FETCH,
  OsrmClient,
  readOsrmConfig,
} from "./osrm.client.js";
import { RoutingController } from "./routing.controller.js";
import { RoutingRepository } from "./routing.repository.js";
import { RoutingService } from "./routing.service.js";

@Module({
  imports: [IdentityModule],
  controllers: [RoutingController],
  providers: [
    { provide: OSRM_CONFIG, useFactory: () => readOsrmConfig(process.env) },
    { provide: OSRM_FETCH, useValue: defaultOsrmFetch },
    OsrmClient,
    RoutingRepository,
    RoutingService,
  ],
})
export class RoutingModule {}
