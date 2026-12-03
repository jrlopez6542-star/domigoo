import type { RangeResponse, Source } from "pmtiles";
import { isVercelBlobMap, MAP_ARCHIVE_PROXY_PATH, type TileSource } from "./tile-source";

export function createArchiveSource(source: TileSource, fetchRange: typeof fetch = fetch): Source {
  const useProxy = isVercelBlobMap(source);
  return {
    getKey: () => source.url,
    async getBytes(offset, length, signal, previousEtag): Promise<RangeResponse> {
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isSafeInteger(length) ||
        length <= 0
      ) {
        throw new Error("El rango solicitado del mapa no es válido.");
      }
      async function read(end: number): Promise<Response> {
        return fetchRange(useProxy ? MAP_ARCHIVE_PROXY_PATH : source.url, {
          credentials: useProxy ? "same-origin" : "omit",
          redirect: "error",
          ...(signal ? { signal } : {}),
          headers: { Range: `bytes=${String(offset)}-${String(end)}` },
        });
      }
      let response = await read(offset + length - 1);
      if (offset === 0 && response.status === 416) {
        const size = Number(
          /^bytes \*\/(\d+)$/i.exec(response.headers.get("Content-Range") ?? "")?.[1],
        );
        if (Number.isSafeInteger(size) && size > 0 && size < length)
          response = await read(size - 1);
      }
      const range = /^bytes (\d+)-(\d+)\/(?:\d+|\*)$/i.exec(
        response.headers.get("Content-Range") ?? "",
      );
      const start = Number(range?.[1]);
      const end = Number(range?.[2]);
      if (response.status !== 206 || start !== offset || end < start || end >= offset + length) {
        throw new Error("No se pudo cargar el mapa desde el archivo de DOMIGOO.");
      }
      const etagValue = response.headers.get("ETag");
      const etag = etagValue && !etagValue.startsWith("W/") ? etagValue : null;
      if (previousEtag && etag && etag !== previousEtag) {
        throw new Error("El archivo del mapa cambió durante la carga.");
      }
      const data = await response.arrayBuffer();
      if (data.byteLength !== end - start + 1) {
        throw new Error("El servidor devolvió un tramo incompleto del mapa.");
      }
      const expires = response.headers.get("Expires");
      const cacheControl = response.headers.get("Cache-Control");
      return {
        data,
        ...(etag ? { etag } : {}),
        ...(expires ? { expires } : {}),
        ...(cacheControl ? { cacheControl } : {}),
      };
    },
  };
}
