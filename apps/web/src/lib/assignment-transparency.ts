// ORDEN 049 (L4-C): explicación para el domiciliario de cómo se asignan las ofertas.
// Describe SOLO los criterios que ya usa el código (geo/candidate-query.ts,
// orders/publish.repository.ts y orders/offers.repository.ts). No es un algoritmo nuevo.

export type AssignmentPolicy =
  | { published: false }
  | {
      published: true;
      offerRadiusMeters: number;
      directOfferTtlSeconds: number;
      openOfferTtlSeconds: number;
      seekingTtlSeconds: number;
      maxOffersPerWave: number;
      locationFreshnessSeconds: number;
      waveIntervalSeconds?: number;
      radiusGrowthMeters?: number;
      maxRadiusMeters?: number;
    };

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "—";
  }
  if (seconds < 60) {
    return `${String(Math.round(seconds))} s`;
  }
  const minutes = seconds / 60;
  const rounded = Number.isInteger(minutes)
    ? String(minutes)
    : minutes.toFixed(1).replace(".", ",");
  return `${rounded} min`;
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) {
    return "—";
  }
  if (meters < 1000) {
    return `${String(Math.round(meters))} m`;
  }
  const km = meters / 1000;
  return `${Number.isInteger(km) ? String(km) : km.toFixed(1).replace(".", ",")} km`;
}

export function readAssignmentPolicy(raw: unknown): AssignmentPolicy {
  if (typeof raw !== "object" || raw === null) {
    return { published: false };
  }
  const r = raw as Record<string, unknown>;
  const keys = [
    "offerRadiusMeters",
    "directOfferTtlSeconds",
    "openOfferTtlSeconds",
    "seekingTtlSeconds",
    "maxOffersPerWave",
    "locationFreshnessSeconds",
  ] as const;
  if (r["published"] !== true || keys.some((k) => typeof r[k] !== "number")) {
    return { published: false };
  }
  const waveIntervalSeconds =
    typeof r["waveIntervalSeconds"] === "number" ? r["waveIntervalSeconds"] : undefined;
  const radiusGrowthMeters =
    typeof r["radiusGrowthMeters"] === "number" ? r["radiusGrowthMeters"] : undefined;
  const maxRadiusMeters =
    typeof r["maxRadiusMeters"] === "number" ? r["maxRadiusMeters"] : undefined;
  return {
    published: true,
    offerRadiusMeters: r["offerRadiusMeters"] as number,
    directOfferTtlSeconds: r["directOfferTtlSeconds"] as number,
    openOfferTtlSeconds: r["openOfferTtlSeconds"] as number,
    seekingTtlSeconds: r["seekingTtlSeconds"] as number,
    maxOffersPerWave: r["maxOffersPerWave"] as number,
    locationFreshnessSeconds: r["locationFreshnessSeconds"] as number,
    ...(waveIntervalSeconds !== undefined ? { waveIntervalSeconds } : {}),
    ...(radiusGrowthMeters !== undefined ? { radiusGrowthMeters } : {}),
    ...(maxRadiusMeters !== undefined ? { maxRadiusMeters } : {}),
  };
}

export type AssignmentSection = { readonly title: string; readonly items: readonly string[] };

export function assignmentExplanation(policy: AssignmentPolicy): AssignmentSection[] {
  const p = policy.published ? policy : null;
  const radius = p ? `a máximo ${formatDistance(p.offerRadiusMeters)}` : "dentro del radio";
  const freshness = p
    ? `en los últimos ${formatDuration(p.locationFreshnessSeconds)}`
    : "recientemente";
  const waveSummary =
    p &&
    p.waveIntervalSeconds !== undefined &&
    p.radiusGrowthMeters !== undefined &&
    p.maxRadiusMeters !== undefined
      ? `Si nadie acepta o no hay domiciliarios disponibles al publicar, el sistema intenta nuevas oleadas cada ${formatDuration(p.waveIntervalSeconds)} ampliando el radio en ${formatDistance(p.radiusGrowthMeters)} hasta un máximo de ${formatDistance(p.maxRadiusMeters)}.`
      : "Si nadie acepta o no hay domiciliarios disponibles al publicar, el sistema puede intentar nuevas oleadas ampliando el radio de búsqueda.";
  return [
    {
      title: "Quién puede recibir una oferta",
      items: [
        "Tu cuenta está aprobada. La aprobación la hace una persona del equipo de DOMIGOO al revisar tus documentos.",
        "Tu moto está activa, con SOAT y revisión técnico-mecánica vigentes, y tus documentos están aceptados y vigentes.",
        "Estás en «Disponible», tu autorización de ubicación está vigente y enviaste tu ubicación " +
          `${freshness}.`,
        `Estás ${radius} en línea recta de la sede del restaurante.`,
        "No tienes otra entrega en curso.",
      ],
    },
    {
      title: "Oferta abierta (la publica el restaurante)",
      items: [
        p
          ? `Se envía a un máximo de ${String(p.maxOffersPerWave)} domiciliarios que cumplen las condiciones, empezando por el más cercano a la sede.`
          : "Se envía a varios domiciliarios que cumplen las condiciones, empezando por el más cercano a la sede.",
        p
          ? `Cada oferta vence en ${formatDuration(p.openOfferTtlSeconds)}.`
          : "Cada oferta vence a los pocos minutos.",
        waveSummary,
        "El primero que acepta se queda con el pedido y las demás ofertas se cierran.",
      ],
    },
    {
      title: "Oferta directa (la elige el restaurante)",
      items: [
        "El restaurante escoge a un domiciliario que cumple las condiciones y solo esa persona recibe la oferta.",
        p
          ? `La oferta vence en ${formatDuration(p.directOfferTtlSeconds)}.`
          : "La oferta vence a los pocos minutos.",
      ],
    },
    {
      title: "Otras reglas",
      items: [
        p
          ? `Si nadie acepta en ${formatDuration(p.seekingTtlSeconds)}, el pedido vence.`
          : "Si nadie acepta a tiempo, el pedido vence.",
        "Rechazar una oferta o dejarla vencer no baja tu prioridad ni te suspende. El sistema no usa calificaciones ni tu historial de aceptaciones o rechazos.",
        "Una suspensión solo la decide una persona del equipo de operaciones.",
        "El valor del domicilio que ves en la oferta es el que fijó el restaurante y nunca es menor que la tarifa mínima publicada. El cliente te paga directamente y DOMIGOO no cobra ni recibe dinero.",
      ],
    },
  ];
}
