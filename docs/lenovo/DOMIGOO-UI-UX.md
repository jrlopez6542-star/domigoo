# DOMIGOO UI-UX — Futuro Urbano

Copia superpuesta independiente. Aplicar `apps/movil/src`, `apps/movil/assets/ui` y el plugin Android. En app.json solo agregar `./plugins/with-design-font-assets.js` a plugins si la copia receptora tiene identidad, versión, firma o plugins propios. No se sustituye app.json de compilación: el ejemplo contiene los valores originales para revisión.

## Alcance implementado

- Cabecera basada en el SVG oficial `domigoo-horizontal-dark.svg`, ondas de HomeLanding y tarjetas del inicio. Icono de moto fiel al SVG de la web; pines y cubiertos son adaptaciones nativas del motivo web, no reutilización de los SVG exactos de Lucide.
- Tipografías oficiales Inter y Montserrat de los paquetes abiertos de Expo Google Fonts (OFL), disponibles en el APK de Android mediante un config plugin local. Vector de logotipo rasterizado con las fuentes, no redibujado.
- Paleta oficial de `@domigoo/brand`. Modo oscuro derivado al no existir un tema oscuro equivalente en el código web revisado, con selector persistente en el teléfono.
- Botones, texto, formularios, verificación, acceso, mensajes de red, PIN y visor de documentos tematizados, sin sustituir lógica o flujos.
- 360/390/412/768 dp calculados; en texto ampliado se apilan tarjetas. No representa una inspección de dispositivo.
- APP de domiciliarios nativa y accesos existentes para cliente/restaurante: los dos flujos completos todavía no son nativos; el anexo no debe declararse terminado.
- Falta cotejo de capturas de web y APK en dispositivo/emulador y pantallas nuevas de versión/notificaciones/recorrido de los otros roles.

Dependencias y preparación de APK son propiedad del flujo de compilación. Esta carpeta no incluye claves, credenciales, bases ni datos reales y no se publicó.

