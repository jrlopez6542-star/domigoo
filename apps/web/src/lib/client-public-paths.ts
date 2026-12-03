// D13 (opción A): el directorio de restaurantes es público; ninguna otra pantalla de /cliente lo es.
// Lista cerrada y exacta: añadir una ruta aquí abre esa pantalla a visitantes sin sesión.
export const PUBLIC_CLIENT_PATHS: readonly string[] = ["/cliente/pedir"];

export const PUBLIC_RESTAURANT_DIRECTORY_PATH = "/cliente/pedir";

export function isPublicClientPath(pathname: string | null | undefined): boolean {
  if (typeof pathname !== "string") {
    return false;
  }
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return PUBLIC_CLIENT_PATHS.includes(normalized);
}
