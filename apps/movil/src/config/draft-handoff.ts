const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Enlace del botón "Publicar en el portal web". Con el id del borrador recién guardado abre ese
 * borrador en la web (`?borrador=`); sin id válido abre el portal del restaurante como antes.
 * La web sigue exigiendo sesión y todos los pasos de publicación.
 */
export function restaurantDraftHandoffUrl(webOrigin: string, draftId?: string | null): string {
  const origin = webOrigin.replace(/\/+$/, "");
  return draftId && UUID.test(draftId)
    ? `${origin}/restaurante/nuevo-domicilio?borrador=${encodeURIComponent(draftId.toLowerCase())}`
    : `${origin}/restaurante`;
}
