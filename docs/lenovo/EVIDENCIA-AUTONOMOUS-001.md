# Validación del corte de código

- TypeScript estricto de API y móvil: correcto en copia aislada; Android: 39/39 pruebas Jest. El prebuild incluyó cinco fuentes Android. No equivale a instalación ni comparación visual nativa.
- PostGIS efímero: pasó un pedido de 12 pasos, GPS y PIN. Afirmó los eventos de asignación, cambio de estado, recogida y entrega; verificó separación de historiales, 401 sin sesión y 403 para acceso administrativo de un restaurante.
- Caddy móvil: 3 accesos permitidos y 9 rutas privadas o métodos incorrectos rechazados contra backend sintético en Docker sin red.
- FCM: 4/4 pruebas mock y 3/3 regresiones de la cola; FCM real desactivado.
- Portal y ensamblado offline: 6/6; núcleo móvil de actualización: 7/7 con adaptadores simulados. Sin instalador Android real activado.
- Respaldos: restauración real de texto, geometría y binarios en contenedores PostGIS desechables sin red; rechazo de copia alterada.
- La APK, su eventual comprobante de firma y las capturas nativas se entregan por separado al existir. El ZIP no contiene credenciales, datos reales ni artefactos de publicación.