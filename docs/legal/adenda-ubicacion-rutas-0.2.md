> # ⚠️ BORRADOR — debe ser revisado por un abogado colombiano antes de publicarse
>
> Cambios que debe incorporar la próxima versión (0.2 o v1.0) de la **Política de Tratamiento de Datos** y del **Consentimiento de Geolocalización**. Fecha: 7 de diciembre de 2026.

# Adenda: ubicación del domiciliario, seguimiento público y rutas

## Por qué es una adenda y no una edición

`politica-tratamiento-datos.md` y `consentimiento-geolocalizacion.md` son las versiones **0.1-borrador registradas con su hash** (`legal_documents`, `DEFAULT_DOCUMENT_HASHES`). Los consentimientos ya otorgados apuntan a ese texto exacto y la prueba `orden-023` exige que el archivo coincida con el hash. Por eso no se editan en el lugar: el texto de abajo debe entrar en la siguiente versión publicada (nuevo registro, nuevo hash y reaceptación, que ya existe en la plataforma).

## Texto para la Política (sección 6, Geolocalización — domiciliarios)

> La ubicación del domiciliario la ven, solo durante el pedido activo y con este alcance:
>
> - **el restaurante**: el nombre y la inicial del apellido del domiciliario, su tipo de vehículo y la **distancia aproximada en tramos de 100 metros**, no su posición exacta; también un tiempo estimado de llegada;
> - **el cliente**, con el enlace de seguimiento: una **ubicación aproximada** del domiciliario (coordenadas redondeadas a 4 decimales, unos 11 metros), solo mientras lleva el pedido y con datos de los últimos 15 minutos, un **tiempo aproximado de llegada** y la **ruta por calles hasta el punto de entrega**, que incluye ese punto (también redondeado a unos 11 metros). La ruta y el punto de entrega dejan de mostrarse cuando el pedido se entrega o se cancela, o cuando el enlace vence o se revoca. **Cualquier persona que tenga el enlace puede ver el punto de entrega** mientras el pedido está en camino; por eso el enlace solo debe compartirse con quien recibe el pedido;
> - el personal autorizado del panel de administración.
>
> **Rutas y tiempos estimados:** se calculan con un servidor de rutas propio basado en datos de OpenStreetMap. La ubicación no se envía a proveedores externos de mapas para este fin. Si no hay ruta por calles se informa «Ruta no disponible»; no se estima con líneas rectas.

## Texto para la Política (sección 9, con quién compartimos)

> - el restaurante ve del domiciliario asignado o candidato el nombre y la inicial del apellido, el tipo de vehículo y la distancia aproximada en tramos de 100 metros;
> - el cliente ve, con el enlace de seguimiento, el primer nombre del domiciliario, su ubicación aproximada mientras lleva el pedido, un tiempo aproximado de llegada, la ruta por calles hasta el punto de entrega (que revela ese punto, redondeado a unos 11 metros) y los datos del restaurante. Quien reciba el enlace ve lo mismo.

Y en proveedores: `[PROVEEDOR DE MAPAS]` → hoy ninguno externo: el mapa usa teselas de OpenStreetMap en un archivo alojado por DOMIGOO (Vercel Blob, si se autoriza) y las rutas un servidor propio.

> Nota para el abogado: el borrador 0.1 dice que el cliente ve «la foto, la placa y la ubicación en tiempo real». La plataforma hoy muestra el primer nombre y una ubicación aproximada; conviene alinear el texto con lo que realmente se muestra.

## Texto para el Consentimiento de Geolocalización (A. Domiciliarios, «Quién la ve»)

> **Quién la ve:** solo durante el pedido activo. El **restaurante** ve tu nombre con la inicial del apellido, tu tipo de vehículo y la distancia aproximada en tramos de 100 metros (no tu posición exacta). El **cliente** ve una ubicación aproximada (unos 11 metros) solo mientras llevas su pedido, un tiempo aproximado de llegada y la ruta por calles desde esa ubicación hasta el punto de entrega. También el personal autorizado de DOMIGOO.
>
> **Rutas:** las rutas y tiempos se calculan en un servidor propio con datos de OpenStreetMap; tu ubicación no se envía a proveedores externos de mapas.

## Decisión del 7 de diciembre de 2026: ruta completa en el seguimiento público

El propietario decidió mostrar en el enlace público la ruta por calles hasta la puerta. Hasta ahora el enlace solo mostraba la ubicación aproximada del domiciliario y un tiempo aproximado, y nunca el destino. Consecuencias que el texto legal debe reflejar:

- **El enlace público revela el punto de entrega** (la dirección del cliente, aproximada a unos 11 metros) a cualquiera que lo tenga, mientras el pedido va en camino (estados PICKED_UP y AT_DROPOFF).
- Se muestra solo durante ese tramo. Con el pedido entregado o cancelado no hay ruta, y un enlace vencido o revocado no muestra nada.
- Todas las coordenadas van redondeadas a 4 decimales; la ruta se calcula en el servidor propio (OSRM).
- Conviene informar al restaurante y al cliente de que el enlace es personal y no debe publicarse. También conviene valorar con el abogado si el aviso al cliente debe mencionarlo de forma expresa.
