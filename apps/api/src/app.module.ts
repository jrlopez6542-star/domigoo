import { Module } from "@nestjs/common";
import { AdminModule } from "./admin/admin.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { ConfigModule } from "./config/config.module.js";
import { DatabaseModule } from "./database.module.js";
import { EmailModule } from "./email/email.module.js";
import { HealthController } from "./health/health.controller.js";
import { ReadinessService } from "./health/readiness.service.js";
import { IdentityModule } from "./identity/identity.module.js";
import { PoliciesModule } from "./policies/policies.module.js";
import { PrivacyModule } from "./privacy/privacy.module.js";
import { TariffsModule } from "./tariffs/tariffs.module.js";
import { RestaurantsModule } from "./restaurants/restaurants.module.js";
import { SubscriptionsModule } from "./subscriptions/subscriptions.module.js";
import { CouriersModule } from "./couriers/couriers.module.js";
import { GeoModule } from "./geo/geo.module.js";
import { IncidentsModule } from "./incidents/incidents.module.js";
import { NotificationsModule } from "./notifications/notifications.module.js";
import { OrdersModule } from "./orders/orders.module.js";
import { TrackingModule } from "./tracking/tracking.module.js";
import { RoutingModule } from "./routing/routing.module.js";
import { VerificationModule } from "./verification/verification.module.js";
import { RateLimitModule } from "./rate-limit/rate-limit.module.js";
import { MaintenanceModule } from "./maintenance/maintenance.module.js";

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    EmailModule,
    RateLimitModule,
    MaintenanceModule,
    AuditModule,
    AdminModule,
    IdentityModule,
    RestaurantsModule,
    PrivacyModule,
    TariffsModule,
    PoliciesModule,
    SubscriptionsModule,
    CouriersModule,
    GeoModule,
    IncidentsModule,
    NotificationsModule,
    OrdersModule,
    TrackingModule,
    RoutingModule,
    VerificationModule,
  ],
  controllers: [HealthController],
  providers: [ReadinessService],
})
export class AppModule {}
