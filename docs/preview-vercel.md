# Preview de Vercel

El proyecto de Vercel se llama `domigoo`. La rama de producción es `Contabilidad`. Los deployments están protegidos con Vercel Authentication.

La base Neon `domigoo-preview` está conectada solo a Preview y Development. Production no tiene esa base y este repositorio no guarda su URL.

## Qué hace el build

`vercel.json` en la raíz instala con pnpm, ejecuta `scripts/vercel-build.sh` y publica la carpeta vacía `public` junto con la función de `api/`.

- Si `VERCEL_ENV` es `preview`, el script asigna `DATABASE_URL` al valor de `DATABASE_URL_UNPOOLED` solo para el proceso de `prisma migrate deploy`. Esa URL no se imprime.
- En Production, Development y en local el script no migra. Compila igual.
- La compilación es `pnpm --filter @domigoo/api build` (`tsc` hacia `apps/api/dist`).

La primera migración ya ejecuta `CREATE EXTENSION IF NOT EXISTS postgis;`. En Neon eso habilita PostGIS al migrar Preview.

## Cómo entra el tráfico

`api/index.mjs` arranca Nest una vez y atiende todas las rutas que `vercel.json` reescribe hacia `/api`. `/health` no consulta la base. `/ready` sí.

El web todavía no está en el monorepo. Cuando exista, sus rutas se declaran en `vercel.json` antes del comodín de la API. No hace falta otra base de Production para eso.

## Qué no hace este entorno

No compra dominios, no configura pagos y no escribe variables de Production. Un deploy de Production puede compilar, pero no migra y no usa `domigoo-preview`.

Desde M25 el proceso exige `PIN_PEPPER` y `DATA_ENCRYPTION_KEY`: cada una, 32 bytes en base64, generadas fuera del repositorio. Sin ellas Nest no arranca. El build de Preview sigue migrando; las peticiones responden cuando esas dos variables existen en el entorno de Preview. Este repositorio no las carga en Vercel.

## Aislamiento obligatorio de base de datos en Preview

Tanto el script de build (`scripts/vercel-build.sh` vía `preview-db-guard-cli.ts`), como los seeds (`seed:staging` y `seed-admin`) y el arranque en runtime (`readEnv` y `Database`) validan explícitamente la identidad de la base de datos cuando `VERCEL_ENV=preview`. Tener `"staging"` en el host o nombre no autoriza nada.

Variables requeridas en el proyecto Vercel `domigoo` **exclusivamente en el ámbito `Preview`**:

- **`PREVIEW_DB_ALLOWED_ENDPOINTS`** (obligatoria en Preview):
  - **Finalidad**: lista explícita de identificadores de endpoint Neon autorizados para Preview (por ejemplo, el endpoint de `domigoo-preview`). Si está vacía o ausente, Preview aborta build, migraciones, seeds y arranque.
  - **Ámbito**: únicamente `Preview`.
  - **Formato**: IDs `ep-...` separados por coma, sin sufijo `-pooler` (ejemplo: `ep-domigoo-preview-123`). El guard quita `-pooler` del host de la URL para obtener el endpoint; en esta variable una entrada con `-pooler`, con dominio o con otro formato se rechaza (fail-closed).
- **`PREVIEW_DB_EXPECTED_NAME`** (obligatoria en Preview):
  - **Finalidad**: nombre exacto de la base de datos lógica esperada en Preview. Tanto `DATABASE_URL` como `DATABASE_URL_UNPOOLED` deben coincidir exactamente con este nombre, además de compartir endpoint, puerto y usuario.
  - **Ámbito**: únicamente `Preview`.
  - **Formato**: cadena exacta del nombre de la base (ejemplo: `domigoo-preview` o `neondb`).
- **`PREVIEW_DB_FORBIDDEN_ENDPOINTS`** (opcional, recomendada en Preview):
  - **Finalidad**: lista negra explícita de endpoints de Production que deben rechazarse siempre en Preview, incluso si alguien los agregara por error a la allowlist.
  - **Ámbito**: únicamente `Preview`.
  - **Formato**: IDs `ep-...` separados por coma (ejemplo: `ep-domigoo-prod-999`).

### Endurecimiento PREVIEW-DB-ISOLATION-003

No se agregan variables nuevas. El guard (`apps/api/src/config/preview-db-guard.ts`) valida la cadena exacta que reciben `pg` y Prisma y rechaza todo lo que esos parsers podrían interpretar distinto:

- **Forma de la URL en Preview**: `postgresql://<usuario>:<contraseña>@<ep-id>[-pooler].<etiquetas>.neon.tech[:puerto]/<base>[?parámetros]`. El host debe terminar en `.neon.tech`; `DATABASE_URL` y `DATABASE_URL_UNPOOLED` deben compartir endpoint, dominio (región), base, usuario y puerto.
- **Parámetros permitidos**: solo `sslmode`, `channel_binding`, `connect_timeout`, `application_name` y `pgbouncer`, sin repetir. Cualquier otro (`host`, `hostaddr`, `port`, `user`, `password`, `dbname`, `options`, `service`, `sslrootcert`…) se rechaza, porque `pg` y Prisma lo usan para cambiar el destino o leer archivos.
- **Se rechazan además**: espacios, tabuladores, saltos de línea o caracteres de control en cualquier posición (también al final), fragmentos `#`, varios hosts, sockets, IP directas, nombres de base percent-encoded o con caracteres fuera de `A-Z a-z 0-9 _ -`, y contraseñas con el prefijo `endpoint=` (enrutamiento Neon por contraseña).
- **Variables de libpq**: en Preview se rechaza `PGOPTIONS` (pg la envía como `options` y Neon enruta con `endpoint=`) y un `PGPORT` distinto del puerto de la URL. `PGHOST`, `PGUSER` y `PGDATABASE` de la integración Neon se toleran porque la URL validada los anula.
- **`VERCEL_ENV`**: solo `production`, `development`, vacío o ausente conservan el comportamiento anterior. `preview` en cualquier combinación de mayúsculas o espacios aplica el guard; cualquier otro valor no reconocido (`staging`, `PRODUCTION`, ` production`…) también lo activa y la API no arranca. En el build, un valor no canónico cae en la rama que no migra ni siembra.
- **Seed fuera de Preview** (CI y local): solo un host loopback listado en `STAGING_ALLOWED_DB_HOSTS`, con los mismos rechazos de parámetros (por ejemplo `127.0.0.1/...?host=<remoto>` se rechaza).

## Comunicación entre Web/Admin en Preview y la API de Preview (V1-a)

En el ámbito `Preview` de Vercel (`VERCEL_ENV=preview`), tanto `@domigoo/web` (`apps/web/src/app/api/proxy/[...path]/route.ts` y la lectura SSR de `apps/web/src/app/tracking/[token]/page.tsx`) como `@domigoo/admin` (`apps/admin/src/app/api/proxy/[...path]/route.ts`) se comunican **exclusivamente** con la API de Preview sin desactivar Vercel Authentication.

### Variables de entorno (solo servidor, ámbito `Preview` únicamente)

Configurar las dos variables siguientes **únicamente en el ámbito `Preview`** de los proyectos de Vercel de **Web** y **Admin** (nunca con prefijo `NEXT_PUBLIC_*`, nunca en código ni en logs):

- **`PREVIEW_API_BASE_URL`** (obligatoria en Preview, solo servidor):
  - **Finalidad**: URL base HTTPS del deployment o dominio de Preview de la API (`https://<tu-api-preview>.vercel.app`, sin barra final ni `/v1`).
  - **Ámbito**: únicamente `Preview`.
- **`PREVIEW_API_BYPASS_SECRET`** (obligatoria en Preview, solo servidor):
  - **Finalidad**: secreto de *Protection Bypass for Automation* generado en el proyecto de la API en Vercel. Los proxies de servidor de Web y Admin lo envían únicamente en la cabecera `x-vercel-protection-bypass` al llamar a `PREVIEW_API_BASE_URL`.
  - **Ámbito**: únicamente `Preview`.
  - **Por qué no usar `VERCEL_AUTOMATION_BYPASS_SECRET`**: Vercel inyecta `VERCEL_AUTOMATION_BYPASS_SECRET` como variable de sistema en cada proyecto con el bypass de *ese propio proyecto* (Web o Admin), no el de la API; usar ese nombre colisionaría con la variable de sistema. Si en Preview solo existe `VERCEL_AUTOMATION_BYPASS_SECRET` y falta `PREVIEW_API_BYPASS_SECRET`, el proxy falla cerrado con `503`.

### Reglas de seguridad y comportamiento por entorno

- **Preview (`VERCEL_ENV=preview`) — fallo cerrado (fail-closed)**:
  - Si falta o es inválida `PREVIEW_API_BASE_URL` o `PREVIEW_API_BYPASS_SECRET`, el proxy **nunca** cae a `API_BASE_URL` (Producción). Responde `HTTP 503` con código `PREVIEW_API_MISCONFIGURED` y mensaje claro en español, y registra en consola solo los nombres de las variables faltantes (jamás el secreto).
  - La página SSR `/tracking/[token]` también falla cerrado si falta alguna variable en Preview, sin consultar la API de Producción.
  - Los proxies ignoran cualquier cabecera `x-vercel-protection-bypass` enviada desde el navegador: el secreto existe únicamente en el servidor y no entra en el bundle del cliente (`.next/static`).
- **Production (`VERCEL_ENV=production`) y Local (`development` / vacío / ausente)**:
  - Mantienen el comportamiento anterior: usan `API_BASE_URL` (o `http://127.0.0.1:3001` en local) y **no** envían `x-vercel-protection-bypass`.

### Procedimiento paso a paso para el dueño en Vercel

> Este repositorio no modifica ajustes, variables de entorno ni `vercel.json` en Vercel. El dueño ejecuta estos pasos directamente en el panel de Vercel:

1. **Crear el secreto de bypass en el proyecto de la API (`domigoo`)**:
   - Abre el proyecto de la API en Vercel → **Settings → Deployment Protection**.
   - Mantén **Vercel Authentication** activado (no lo desactives).
   - En la sección **Protection Bypass for Automation**, haz clic en **Add Secret** (o usa el secreto activo) y copia el valor generado.
2. **Identificar la URL de Preview de la API**:
   - En el proyecto de la API, toma la URL estable de Preview de tu rama de staging/preview (por ejemplo, el dominio de rama `https://domigoo-git-<rama>-<equipo>.vercel.app`).
3. **Configurar variables en el proyecto Web en Vercel**:
   - Ve a **Settings → Environment Variables**.
   - Agrega `PREVIEW_API_BASE_URL` con la URL HTTPS del paso 2, marcada **solo en `Preview`** (sin marcar Production ni Development).
   - Agrega `PREVIEW_API_BYPASS_SECRET` con el secreto copiado en el paso 1, marcada como **Sensitive** y **solo en `Preview`**.
4. **Configurar variables en el proyecto Admin en Vercel**:
   - Repite el paso 3 en el proyecto de Admin agregando `PREVIEW_API_BASE_URL` y `PREVIEW_API_BYPASS_SECRET` **solo en `Preview`**.
5. **Redesplegar Preview**:
   - Lanza un nuevo deploy de Preview de Web y Admin (o redeploy) para que tomen las variables.
   - Verifica que en Preview las llamadas a `/api/proxy/...` respondan desde la API de Preview y que si alguna de las dos variables falta temporalmente en un entorno de prueba, el proxy devuelva `503` sin tocar Producción.

