# Evaluación comparativa de mapas, geocodificación y rutas — DOMIGOO (Tocancipá, Colombia)

- **Fecha**: 2026-12-01
- **Referencia**: ORDEN 037 (misión del dueño `t243u`, Parte A)
- **Alcance**: documento de análisis técnico y recomendación arquitectónica. **Cero implementación** (no agrega SDKs, claves, componentes de mapa, geocodificación en runtime ni cambios en PostGIS).
- **Mercado inicial**: Tocancipá, Cundinamarca, Colombia (DIVIPOLA `25817`).

---

## 1. Resumen ejecutivo

- **Recomendación inicial (MVP Tocancipá)**: usar **MapLibre GL JS** (BSD-3-Clause) con **teselas vectoriales autoalojadas en PMTiles** (extracto de Cundinamarca/Sabana Centro vía Protomaps servido desde almacenamiento estático/CDN, sin tocar servidores públicos de OSMF), **mantener PostGIS** para cobertura (`ST_Covers`), cotización (`ST_Distance`) y despacho (`ST_DWithin`), y añadir **Geoapify Free** (3.000 créditos/día, uso comercial permitido con atribución) solo como búsqueda asistida acotada a Tocancipá con confirmación obligatoria por pin en el mapa.
- **Recomendación de crecimiento (expansión regional / distancia vial y ETA)**: conservar **MapLibre + PMTiles** (o respaldo gestionado comercial como **Stadia Maps** / **MapTiler** desde \$20–\$30 USD/mes), incorporar **Valhalla u OSRM autoalojado con perfil motocicleta** sobre el extracto OSM de Colombia para distancia vial real y ETA a costo fijo sin fuga de PII, y evolucionar la geocodificación hacia un **adaptador híbrido** (caché propio de puntos confirmados + proveedor comercial como **HERE** o **Google** solo si la cobertura de direcciones rurales/conjuntos en OSM resulta insuficiente, cumpliendo sus términos de visualización y caché).

---

## 2. Estado real de DOMIGOO según el código actual

Inspección verificada sobre el repositorio vigente (`apps/api`, `apps/web`, `apps/admin`, `apps/movil`, `scripts/geo`, `docs`):

| Dimensión | Estado verificado en el código | Archivos de referencia |
| --- | --- | --- |
| **SDKs de mapas en dependencias** | **Ninguno.** No existen `google`, `maplibre`, `mapbox`, `leaflet`, `react-native-maps` ni `expo-location` en `package.json` ni en `apps/*/package.json`. | `package.json`, `apps/*/package.json` |
| **Variables de entorno de mapas** | **Ninguna.** La API solo lee `DATABASE_URL`, `APP_NAME`, `PORT`, `STORAGE_DIR`, `PIN_PEPPER`, `APP_ENCRYPTION_KEY`/`DATA_ENCRYPTION_KEY`, `BILLING_ENABLED` y `SUBSCRIPTION_*`. | `apps/api/src/config/env.ts` |
| **Cálculo de distancia y zonas** | **PostGIS `geography(Point, 4326)`**: cotización calcula distancia **geodésica** en metros con `ST_Distance(origin, destination)` (no ruta vial) y determina zona con `ST_Covers(area, destination)`. | `apps/api/src/tariffs/tariff.repository.ts` |
| **Búsqueda de domiciliarios** | Radio de oferta con `ST_DWithin(a.location, b.location, $3)` y ordenamiento por `ST_Distance` sobre `courier_availabilities` con consentimiento `GEOLOCATION` vigente y posición fresca. | `apps/api/src/geo/geo.repository.ts`, `apps/api/src/geo/candidate-query.ts` |
| **Polígono de cobertura** | Polígono de Tocancipá (DIVIPOLA `25817`, OSM relation `1346513`, ODbL 1.0, simplificado con Douglas-Peucker de 742 a 131 vértices) embebido en el repositorio. **Nominatim se usa únicamente en tiempo de construcción offline**, nunca en runtime. | `apps/api/src/geo/tocancipa-coverage.ts`, `apps/api/src/geo/tocancipa-25817.geojson`, `scripts/geo/build-tocancipa-polygon.mjs` |
| **Captura de coordenadas en clientes** | Web usa `navigator.geolocation.getCurrentPosition` más campos numéricos manuales con valores por defecto en Tocancipá (`-73.9125, 4.9652` en cliente/restaurante; destino `-73.9180`; domiciliario web `-73.9130, 4.9660`). Móvil envía `POST /v1/couriers/me/location`. | `apps/web/src/components/client-portal.tsx`, `restaurant-portal.tsx`, `courier-portal.tsx`, `apps/movil/src/api/client.ts` |
| **Seguimiento público (`/tracking/[token]`)** | Muestra estado, nombre del restaurante, primer nombre del domiciliario, línea de tiempo y PIN de entrega (cuando corresponde), **sin mapa ni exposición de coordenadas GPS**. | `apps/web/src/app/tracking/[token]/page.tsx`, `apps/api/src/tracking/tracking.repository.ts` |
| **Decisión documental previa** | `docs/entorno.md` y `docs/arquitectura.md` explicitan: *"No hay geocodificador externo. Las coordenadas las envía el cliente de la API"* / *"Sin geocodificador de pago"*. | `docs/entorno.md`, `docs/arquitectura.md` |

### Qué necesita realmente DOMIGOO (y qué NO necesita en MVP)

1. **Necesidad real #1 (alta prioridad UX en Tocancipá)**: un **selector visual de pin en mapa** para que el restaurante (al registrar un domicilio que llegó por WhatsApp) y el cliente (al cotizar tarifa estimada) ubiquen y confirmen el punto en Tocancipá sin digitar latitud/longitud manuales.
2. **Necesidad real #2 (prioridad media, asistida y opcional)**: **búsqueda básica de direcciones / barrios / puntos de referencia** acotada al municipio de Tocancipá (`bbox`) para centrar el pin rápido, manteniendo siempre ajuste manual del pin porque en municipios intermedios de Colombia abundan direcciones informales, veredas, conjuntos nuevos y parques industriales.
3. **Necesidad real #3 (futuro crecimiento, NO bloqueante en MVP)**: **distancia vial real y ETA para motocicleta**. En un municipio compacto como Tocancipá, la distancia geodésica (`ST_Distance`) ajustada con tarifas por zona/base cubre el MVP; la distancia vial cobra sentido cuando crezcan cruces de la Autopista Norte, retornos largos, veredas (Verganzo, Canavita, La Fuente) o municipios vecinos (Sopó, Gachancipá, Briceño, Zipaquirá).
4. **Lo que NO necesita en MVP**: navegación paso a paso (turn-by-turn) embebida dentro de la app del domiciliario (en Android el domiciliario puede abrir su app preferida externa con un intent de coordenadas si lo desea), tráfico en tiempo real de nivel enterprise, ni Street View.

---

## 3. Separación de capacidades (no mezclar al evaluar)

Para evitar sobrepagar o acoplarse innecesariamente, se evalúan **cinco capacidades independientes**:

1. **Mapas visuales (renderizador + teselas/estilos)**: mostrar el mapa interactivo y el pin en Web (`apps/web`) y eventualmente Android (`apps/movil`).
2. **Búsqueda de direcciones / autocompletado (places / search)**: sugerencias mientras el usuario escribe un barrio, conjunto o dirección.
3. **Geocodificación directa e inversa**: convertir texto ↔ `(lat, lng)`.
4. **Cálculo de distancias**: distancia geodésica (PostGIS hoy) vs. distancia sobre malla vial (moto).
5. **Rutas y ETA**: geometría de recorrido y tiempo estimado por red vial (opcional en crecimiento).

---

## 4. Comparativa de alternativas

> **Nota sobre precios y términos**: las cifras corresponden a condiciones públicas vigentes al cierre de 2026 (tras el cambio de Google Maps Platform de marzo de 2025 que eliminó el crédito global de \$200 USD/mes y lo reemplazó por cupos gratuitos por SKU). Antes de contratar cualquier plan comercial se deben verificar las tarifas vigentes del proveedor.

### 4.1 Google Maps Platform

- **Capacidades cubiertas**: mapas visuales (Maps JS / Maps SDK Android), autocompletado y búsqueda (Places API), geocodificación (Geocoding API), distancias y rutas con tráfico (Routes API).
- **Límites gratuitos**: desde marzo de 2025 ya **no existe** el crédito compartido de \$200 USD/mes. Cada SKU tiene un cupo mensual gratuito independiente: ~**10.000 eventos/mes** en SKUs *Essentials* (Maps JS dinámico, Geocoding, Routes básico), ~**5.000/mes** en *Pro* y ~**1.000/mes** en *Enterprise*; Maps SDK nativo Android sin Cloud Map ID no cobra por carga. También ofrece suscripciones opcionales desde **\$100 USD/mes** (*Starter*), **\$275/mes** (*Essentials*) y **\$1.200/mes** (*Pro*). Requiere cuenta de facturación con tarjeta desde el inicio.
- **Costos potenciales por encima del cupo**: modelo pago por uso por SKU (~USD \$2 a \$32 por cada 1.000 solicitudes según SKU; *Places / Autocomplete* es el componente que dispara la factura rápidamente si no se controlan sesiones y campos).
- **Restricciones comerciales y contractuales críticas para DOMIGOO**:
  - **Acoplamiento obligatorio al renderizador**: los Términos de Servicio de Google Maps Platform **prohíben** mostrar resultados de Google Geocoding, Places o Routes sobre un mapa que no sea de Google.
  - **Restricción estricta de caché/almacenamiento**: prohíbe almacenar permanentemente coordenadas geocodificadas o detalles de lugares (más allá de `place_id` y ventanas de caché muy acotadas), lo cual choca con guardar coordenadas de sucursales/destinos en PostgreSQL/PostGIS para reutilización operativa.
  - **Privacidad (Ley 1581)**: enviar direcciones/coordenadas a servidores de Google implica transferencia internacional que debe declararse en el aviso de privacidad.
- **Fortalezas en Tocancipá**: mejor cobertura de comercios, conjuntos cerrados, referencias informales y direcciones urbanas/periurbanas en Colombia frente a OSM puro.

### 4.2 OpenStreetMap (OSM) + MapLibre

> **Advertencia obligatoria sobre infraestructura pública de OSMF**: los **datos** de OpenStreetMap son abiertos bajo licencia **ODbL 1.0** (permiten uso comercial con atribución visible `© OpenStreetMap contributors`), pero **los servidores públicos de la OpenStreetMap Foundation (`tile.openstreetmap.org`, `nominatim.openstreetmap.org`, `router.project-osrm.org`) NO son infraestructura gratuita ilimitada para producción**. Están financiados por donaciones, aplican políticas de uso estrictas (*Tile Usage Policy* y *Nominatim Usage Policy*: máximo 1 req/s en Nominatim, prohibido el autocompletado, prohibido el uso comercial intensivo), bloquean IPs sin previo aviso, no ofrecen SLA y exponen consultas de direcciones/coordenadas de clientes a servidores públicos de terceros. **DOMIGOO nunca debe apuntar producción a los endpoints públicos de OSMF.**

- **Capacidades cubiertas**:
  - **Renderizador**: **MapLibre GL JS** (web) y **MapLibre Native** (Android/React Native), software libre **BSD-3-Clause**, \$0 de licencia por carga y sin vendor lock-in.
  - **Teselas (producción real)**: requiere proveedor gestionado compatible con MapLibre **o** teselas autoalojadas en formato **PMTiles (Protomaps)**. Para Tocancipá / Cundinamarca / Sabana Centro, un archivo `.pmtiles` regional ocupa apenas decenas de MB y puede servirse desde almacenamiento estático + CDN (p. ej., Cloudflare R2 / S3) mediante HTTP Range Requests sin servidor de teselas dedicado (**\$0–\$5 USD/mes**).
  - **Búsqueda/geocodificación y rutas**: MapLibre **no incluye** geocodificador ni motor de rutas; se acoplan aparte (Geoapify/Pelias, Nominatim propio, HERE, Valhalla u OSRM).
- **Límites, costos y licencias**:
  - **Datos OSM (ODbL 1.0)**: uso comercial permitido con atribución visible (`© OpenStreetMap contributors`). Almacenar coordenadas ingresadas o confirmadas por usuarios en PostGIS es compatible (si se generan bases derivadas públicas de datos OSM aplican reglas *share-alike* de ODbL; guardar coordenadas de pedidos/sucursales de DOMIGOO como datos operativos propios no requiere publicar datos privados de clientes).
  - **Cobertura en Tocancipá**: malla vial principal, veredas y límite municipal (relation `1346513`, ya validada en el repo) están presentes, pero la nomenclatura exacta placa-por-placa (`addr:housenumber`) y conjuntos recientes pueden ser incompletos; esto se mitiga combinando búsqueda acotada + **ajuste visual del pin**.

### 4.3 Otros proveedores externos viables (teselas, geocodificación y rutas)

| Proveedor | Capacidades | Capa gratuita y uso comercial | Costo de entrada estimado | Restricciones / observaciones clave |
| --- | --- | --- | --- | --- |
| **Protomaps (PMTiles autoalojado)** | Solo teselas vectoriales (para MapLibre) | Open source (BSD/OSM ODbL). Sin límites por API key al servir desde tu propio bucket/CDN. *(Su API hospedada gratuita es solo no comercial).* | **\$0–\$5 USD/mes** (almacenamiento + CDN para extracto Cundinamarca/Colombia). | Requiere script periódico (mensual/trimestral) para regenerar el `.pmtiles` regional. Cero dependencia de API key externa en runtime y cero fuga de telemetría de usuarios. |
| **Geoapify** | Teselas vector/raster, geocodificación, autocompletado, rutas | **3.000 créditos/día gratis** (~90.000/mes; ~2.000 vistas vectoriales/día o 3.000 geocodificaciones/día). **Permite uso comercial en producción** sin tarjeta, con atribución visible (`Powered by Geoapify` + OSM). | Desde **\$59 USD/mes** (10.000 créditos/día). | Muy útil para MVP comercial sin tarjeta; basado en OSM + GeoNames + OpenAddresses (hereda la precisión de OSM en direcciones rurales de Tocancipá). |
| **Stadia Maps** | Teselas MapLibre, geocodificación (Pelias), rutas (Valhalla) | 200.000 créditos/mes gratis, **solo uso no comercial** (desarrollo/evaluación). | **\$20 USD/mes** (*Starter*, 1M créditos), \$80/mes (*Standard*). | Compatible drop-in con MapLibre; buen respaldo gestionado comercial si no se quiere operar PMTiles, además incluye Valhalla gestionado. |
| **MapTiler** | Teselas vector/raster (OpenMapTiles), geocodificación básica | Plan gratuito (~5.000 sesiones) **solo uso personal/no comercial**. Sin motor de rutas propio. | **\$30 USD/mes** (*Flex*, 25.000 sesiones). | Excelente calidad de estilos para MapLibre; al no incluir rutas ni permitir comercial gratis, conviene solo como proveedor de teselas pago en crecimiento. |
| **Mapbox** | Teselas + Mapbox GL JS/Native, geocodificación, rutas y matrices | **50.000 cargas web/mes**, **25.000 MAU móvil**, **100.000 geocodes temporales/mes**, **100.000 rutas/mes**. Permite uso comercial; **exige tarjeta desde el día 1**. | Pago por uso: ~\$5 / 1.000 cargas web, ~\$2 / 1.000 rutas; *Address Autofill* ~\$12,50 / 1.000 sesiones. | **Geocoding temporal prohíbe persistir resultados en BD** (para guardar en PostGIS se requiere *Permanent Geocoding*, mucho más costoso). Mapbox GL JS v2+ usa licencia propietaria, a diferencia de MapLibre. |
| **HERE Location Services** | Teselas, geocodificación, autocompletado, rutas/tráfico | ~**30.000 solicitudes/mes** en geocodificación y cupos base en rutas/mapas; permite uso comercial (tarjeta requerida). | Pago por uso por encima del cupo gratuito. | Muy buena cobertura vial y de direcciones en Colombia/LatAm; revisar cláusulas de almacenamiento de resultados geocodificados antes de persistir en BD. |
| **OpenRouteService (HeiGIT)** | Rutas, isócronas, matriz de distancias (OSM) | API pública gratuita (~2.000 rutas/día, 40 req/min); límites estrictos y sin SLA comercial. | Autoalojado: **\$0 licencia** (open source) + VPS. | Útil para pruebas; para producción de rutas de moto es preferible **Valhalla** u **OSRM** autoalojado. |
| **Valhalla / OSRM autoalojado** | Solo cálculo de distancias viales, rutas y ETA (incluye perfil motocicleta) | Open source (MIT / BSD-2-Clause), sin límites por petición. | **\$10–\$30 USD/mes** en un VPS pequeño (2–4 GB RAM sobran para el extracto `colombia-latest.osm.pbf`). | Costo fijo independiente del número de pedidos, baja latencia, **cero envío de direcciones/coordenadas a terceros** (óptimo para Ley 1581). |

---

## 5. Matriz comparativa por capacidad para DOMIGOO

| Capacidad | Hoy en DOMIGOO | Google Maps Platform | OSM + MapLibre (PMTiles) | Geoapify (Free / Paid) | Mapbox | Valhalla / OSRM propio |
| --- | --- | --- | --- | --- | --- | --- |
| **Mapa visual (pin-drop)** | No existe (solo `lat/lng` numéricos) | Excelente, pero cobra por carga tras 10k/mes y ata todo a su SDK | **Excelente**, BSD-3, \$0–\$5/mes sin API key ni lock-in | Bueno (compatible MapLibre), comercial gratis hasta ~2k vistas/día | Excelente, 50k cargas gratis pero SDK propietario y tarjeta | No aplica |
| **Búsqueda de direcciones en Tocancipá** | No existe | **La más completa** en comercios y direcciones informales | No incluida (requiere geocodificador externo) | Buena en casco urbano (OSM/GeoNames), comercial gratis 3k/día | Buena, pero restringe persistir resultados temporales | No aplica |
| **Geocodificación (persistir en PostGIS)** | Cliente envía `lat/lng` | **Restringida** por ToS (prohíbe almacenar lat/lng libremente) | Depende del adaptador; coordenadas confirmadas por usuario son propias | Permitida con atribución; revisar límites de caché por plan | *Temporary* prohíbe guardar; *Permanent* es caro | No aplica |
| **Cálculo de distancias** | **PostGIS `ST_Distance`** (geodésica, \$0) | Routes API (vial + tráfico, cobra tras 10k/mes) | PostGIS (geodésica) | Routing API (consume créditos) | Directions/Matrix (100k gratis, \$2/1k) | **Vial moto**, costo fijo, sin límite |
| **Rutas y ETA** | No existe | Muy bueno (incluye tráfico en vivo) | No incluido | Bueno (OSM) | Muy bueno | **Muy bueno** (Valhalla soporta perfil `motorcycle`) |
| **Privacidad (Ley 1581)** | 100% local en PostGIS | Transmisión externa de direcciones/puntos | **Máxima** (PMTiles solo descarga teselas por cuadrante, sin enviar PII) | Envía texto de búsqueda a terceros (minimizar PII) | Envía texto/telemetría a terceros | **Máxima** (100% bajo control de DOMIGOO) |

---

## 6. Recomendación técnica en dos fases

### Fase 1 — Alternativa inicial (MVP en Tocancipá)

1. **Mapa visual**: **MapLibre GL JS** en `apps/web` (selector de pin en registro de sucursal, publicación de domicilio y cotizador) con un extracto **PMTiles de Cundinamarca/Sabana Centro** generado desde Protomaps/OSM y servido desde almacenamiento estático/CDN con atribución `© OpenStreetMap contributors`.
   - Costo marginal cercano a **\$0–\$5 USD/mes**, sin tarjeta obligatoria en terceros de mapas, sin riesgo de bloqueo por OSMF y sin exponer secretos.
2. **Búsqueda asistida de direcciones (opcional, no bloqueante)**: adaptador backend hacia **Geoapify** (plan gratuito comercial de 3.000 créditos/día, acotado al `bbox` de Tocancipá, con debounce, caché corto y atribución) **siempre acompañado de confirmación manual del pin**. Si Geoapify no encuentra una vereda o conjunto o alcanza su cuota diaria, el operador sigue operando colocando el pin en el mapa o usando GPS del navegador (`navigator.geolocation`).
3. **Cobertura, cotización y despacho**: **mantener 100% en PostGIS** (`tocancipa-coverage.ts`, `ST_Covers`, `ST_Distance`, `ST_DWithin`). Cero cambios en reglas de negocio ni dependencia externa en el camino crítico de publicación/aceptación de pedidos.
4. **Tracking público (`/tracking/[token]`)**: mantener la vista actual de estado y línea de tiempo sin mapa en MVP; cualquier mapa futuro en tracking debe respetar estrictamente el consentimiento `GEOLOCATION` activo (y su revocación en servicio, ORDEN G1V1).

### Fase 2 — Alternativa de crecimiento (expansión regional / alto volumen)

1. **Teselas visuales**: seguir con **MapLibre + PMTiles propios** (ampliando el extracto a Colombia) o activar un proveedor gestionado drop-in (**Stadia Maps Starter \$20/mes** o **MapTiler Flex \$30/mes**) como respaldo de alta disponibilidad cambiando únicamente la URL del estilo.
2. **Distancia vial real y ETA para motocicleta**: desplegar **Valhalla** (preferido por soporte nativo de perfil `motorcycle` y recarga limpia) u **OSRM** autoalojado en un VPS pequeño con `colombia-latest.osm.pbf`. El backend consulta el motor vial detrás del puerto `RoutingDistancePort` con **fallback automático a PostGIS `ST_Distance`** si el motor vial no responde, garantizando que nunca se caiga la cotización.
3. **Geocodificación de mayor precisión**: incorporar una **caché propia en PostgreSQL** de direcciones/barrios/conjuntos ya confirmados por restaurantes en Tocancipá y municipios vecinos (resuelve repeticiones con latencia <10 ms y costo \$0) y, solo si la calidad de búsqueda en OSM genera fricción operativa medible, activar un adaptador comercial (**HERE** o **Google**; en caso de Google, únicamente si también se adopta su renderizador donde se muestren resultados para cumplir sus ToS).

---

## 7. Arquitectura desacoplada (Puertos y Adaptadores)

La lógica de dominio de DOMIGOO (`TariffRepository`, `PublishRepository`, `GeoRepository`, `tocancipa-coverage.ts`) **nunca debe importar SDKs ni formatos de ningún proveedor externo**. Se proponen **tres puertos pequeños e independientes**, alineados con el patrón ya usado en `PUSH_SENDER` (`apps/api/src/notifications/push-sender.port.ts`):

```mermaid
flowchart LR
  subgraph web["Clientes (apps/web, apps/movil)"]
    picker["MapPinPicker (UI)"]
    tileCfg["TileStyleConfig<br/>(PMTiles / Stadia / MapTiler)"]
    picker --> tileCfg
  end

  subgraph api["apps/api (NestJS — módulo geo)"]
    ctrl["GeoController<br/>/v1/geo/search (futuro)"]
    tariffs["TariffRepository<br/>(cotización)"]
    dispatch["PublishRepository / GeoRepository<br/>(cobertura y candidatos)"]

    geoPort[["GEOCODING_PORT<br/>(GeocodingPort)"]]
    distPort[["DISTANCE_PORT<br/>(DistanceRoutingPort)"]]

    ctrl --> geoPort
    tariffs --> distPort
    dispatch -->|"ST_Covers / ST_DWithin"| postgis[("PostgreSQL + PostGIS")]
  end

  subgraph adapters["Adaptadores intercambiables"]
    noopGeo["NoopGeocodingAdapter (local/CI)"]
    geoapify["GeoapifyGeocodingAdapter (MVP)"]
    hereGeo["HereGeocodingAdapter (Crecimiento)"]

    pgDist["PostGisGeodesicDistanceAdapter (MVP / Fallback)"]
    valhalla["ValhallaMotorcycleRoutingAdapter (Crecimiento)"]
  end

  picker -->|"proxy /v1/geo/search"| ctrl
  geoPort -.-> noopGeo
  geoPort -.-> geoapify
  geoPort -.-> hereGeo
  distPort -.-> pgDist
  distPort -.-> valhalla
  pgDist --> postgis
```

### 7.1 Contratos propuestos (referencia de diseño, no implementados en esta orden)

1. **Puerto de estilo/teselas en frontend (`MapStyleProvider`)**:
   - Configuración declarativa por variable de entorno de URL de estilo (`MAP_STYLE_URL` o ruta a `style.json` propio apuntando al `.pmtiles` en CDN).
   - El componente visual (`MapPinPicker`) solo recibe `{ center, bounds: TOCANCIPA_BBOX, value, onChange }` y usa **MapLibre GL JS**; cambiar de PMTiles propio a Stadia Maps o MapTiler es cambiar **una URL de estilo**, sin tocar ningún formulario de cliente, restaurante o domiciliario.

2. **Puerto de geocodificación en backend (`GEOCODING_PORT`)**:
   ```ts
   export interface GeocodingCandidate {
     label: string;
     longitude: number;
     latitude: number;
     confidence?: number;
     source: "local_cache" | "geoapify" | "here" | "nominatim_self_hosted";
   }

   export interface GeocodingPort {
     search(input: {
       query: string;
       bbox: readonly [number, number, number, number]; // Tocancipá bbox
       countryCode: "CO";
       limit: number;
     }): Promise<GeocodingCandidate[]>;

     reverse(input: {
       longitude: number;
       latitude: number;
     }): Promise<{ label: string } | null>;
   }
   ```
   - **Clave siempre en el servidor** (el navegador nunca llama directamente al geocodificador externo ni recibe la API key).
   - **Minimización de datos (Ley 1581)**: el backend envía solo el texto de dirección/barrio + `bbox` del municipio, **nunca** nombre del cliente, teléfono, monto del pedido ni IDs de usuario.
   - **Degradación elegante**: timeout estricto (p. ej. 2.5 s) + `NoopGeocodingAdapter` en CI/pruebas; si el proveedor falla o supera cuota, devuelve lista vacía y el usuario confirma el punto con el pin manual.

3. **Puerto de cálculo de distancia/ruta en backend (`DISTANCE_ROUTING_PORT`)**:
   ```ts
   export interface RouteDistanceEstimate {
     distanceMeters: number;
     durationSeconds: number | null;
     mode: "GEODESIC" | "ROAD_MOTORCYCLE";
   }

   export interface DistanceRoutingPort {
     estimate(input: {
       origin: { longitude: number; latitude: number };
       destination: { longitude: number; latitude: number };
     }): Promise<RouteDistanceEstimate>;
   }
   ```
   - **Adaptador por defecto (MVP)**: `PostGisGeodesicDistanceAdapter` — encapsula exactamente el `ST_Distance` actual de `TariffRepository.quote` (`mode: "GEODESIC"`, `durationSeconds: null`).
   - **Adaptador de crecimiento**: `ValhallaRoutingAdapter` (o `OsrmRoutingAdapter`) con **respaldo automático** a `PostGisGeodesicDistanceAdapter` ante timeout o indisponibilidad.
   - **Regla de negocio protegida**: `TariffRepository.quote` sigue aplicando `quoteCop(...)`, recargo nocturno en `America/Bogota`, `ST_Covers` de zona y congelación en `tariff_quotes` sin enterarse de si `distanceMeters` vino de PostGIS o de Valhalla; además `tariff_quotes` puede registrar en el futuro el modo usado para trazabilidad auditable.

---

## 8. Criterios de decisión y próximos pasos (fuera de esta orden)

Antes de pasar a implementación en una misión futura, el dueño deberá aprobar:

1. **MVP visual**: confirmar si la primera implementación entra solo con **MapLibre + PMTiles** (pin-drop sin geocodificador externo) o incluye desde el primer despliegue el adaptador **Geoapify Free** detrás de `/v1/geo/search`.
2. **Atribución y privacidad**: incluir la atribución obligatoria `© OpenStreetMap contributors` (y `Powered by Geoapify` si se activa) en el pie del mapa y actualizar el aviso de privacidad si se activa un geocodificador externo de terceros.
3. **Umbral de paso a Fase 2**: definir el volumen mensual de pedidos o la expansión fuera de Tocancipá (p. ej., >500 pedidos/día o apertura de Sopó/Zipaquirá/Chía) que justifique operar Valhalla autoalojado para distancia vial real.
