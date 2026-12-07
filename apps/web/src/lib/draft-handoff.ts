/**
 * Traspaso desde la app móvil: `/restaurante/nuevo-domicilio?borrador=<id>` preselecciona el
 * borrador para terminar la publicación en la web. Solo identifica el pedido; la sesión, la
 * propiedad del pedido y todos los pasos (mapa, tarifa, aviso al cliente) se validan igual que
 * siempre en el servidor.
 */
export const DRAFT_HANDOFF_PARAM = "borrador";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function readDraftHandoff(search: string): string | null {
  const value = new URLSearchParams(search).get(DRAFT_HANDOFF_PARAM)?.trim() ?? "";
  return UUID.test(value) ? value.toLowerCase() : null;
}

/** Quita el parámetro de la URL visible sin tocar el resto de la consulta ni el hash. */
export function withoutDraftHandoff(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(DRAFT_HANDOFF_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}
