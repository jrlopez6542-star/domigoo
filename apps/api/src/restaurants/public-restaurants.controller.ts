import { Controller, Get, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { parsePublicDirectoryQuery } from "./public-phone.js";
import { RestaurantRepository, type PublicDirectoryPage } from "./restaurant.repository.js";

@ApiTags("directorio-publico")
@Controller("v1/public/restaurants")
export class PublicRestaurantsController {
  constructor(private readonly restaurants: RestaurantRepository) {}

  @Get()
  @ApiOperation({
    summary: "Directorio público de restaurantes activos con WhatsApp (sin autenticación)",
  })
  async list(
    @Query("q") q?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ): Promise<PublicDirectoryPage> {
    const parsed = parsePublicDirectoryQuery({ q, limit, offset });
    return this.restaurants.listPublicRestaurants(parsed);
  }
}
