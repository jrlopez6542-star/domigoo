import { COMMERCIAL_VEHICLE_SQL } from "../couriers/vehicle-classification.js";

// Lista de candidatos a partir de la fila de disponibilidad vigente.
// Parámetros:
//   $1 = branchId (uuid)
//   $2 = freshnessSeconds (int)
//   $3 = radio de la oleada en metros (moto)
//   $4 = nonMotorOfferRadiusMeters en metros (tope para bicicleta convencional)
const CANDIDATE_FILTER_SQL = `
FROM courier_availabilities a
JOIN couriers c ON c.id = a."courierId"
JOIN branches b ON b.id = $1
JOIN consent_records consent ON consent.id = a."consentId"
JOIN vehicles v ON v."courierId" = c.id
WHERE c.status = 'APPROVED'
  AND a.state = 'AVAILABLE'
  AND ${COMMERCIAL_VEHICLE_SQL}
  AND ST_DWithin(a.location, b.location, $3::double precision)
  AND (
    (
      v.type = 'MOTORCYCLE'
      AND v."soatExpiresOn" > CURRENT_DATE
      AND v."techExpiresOn" > CURRENT_DATE
      AND (
        SELECT count(DISTINCT d.type)
        FROM courier_documents d
        WHERE d."courierId" = c.id
          AND d.status = 'ACCEPTED'
          AND (d."declaredExpiresOn" IS NULL OR d."declaredExpiresOn" > CURRENT_DATE)
          AND d.type IN (
            'NATIONAL_ID', 'DRIVER_LICENSE', 'SOAT', 'TECH_INSPECTION', 'VEHICLE_PHOTO', 'PROFILE_PHOTO'
          )
      ) = 6
    )
    OR (
      v.type = 'BICYCLE'
      AND ST_DWithin(a.location, b.location, LEAST($3::double precision, $4::double precision))
      AND (
        SELECT count(DISTINCT d.type)
        FROM courier_documents d
        WHERE d."courierId" = c.id
          AND d.status = 'ACCEPTED'
          AND (d."declaredExpiresOn" IS NULL OR d."declaredExpiresOn" > CURRENT_DATE)
          AND d.type IN (
            'NATIONAL_ID', 'PROFILE_PHOTO', 'VEHICLE_PHOTO'
          )
      ) = 3
    )
  )
  AND consent."revokedAt" IS NULL
  AND consent.purpose = 'GEOLOCATION'
  AND a.location IS NOT NULL
  AND a."recordedAt" > now() - ($2::int * interval '1 second')
  AND NOT EXISTS (
    SELECT 1 FROM orders o
    WHERE o."assignedCourierId" = c.id
      AND o.status NOT IN (
        'DELIVERED', 'EXPIRED', 'CANCELLED_RESTAURANT', 'CANCELLED_COURIER', 'CANCELLED_ADMIN', 'FAILED'
      )
  )
ORDER BY ST_Distance(a.location, b.location)
`;

export const CANDIDATE_SQL = `SELECT c.id${CANDIDATE_FILTER_SQL}`;
export const RESTAURANT_CANDIDATES_SQL = `
SELECT c.id, c."firstName", c."lastName", v.type::text AS "vehicleType",
       (ROUND(ST_Distance(a.location, b.location) / 100) * 100)::int AS "distanceBucketMeters"
${CANDIDATE_FILTER_SQL}`;
