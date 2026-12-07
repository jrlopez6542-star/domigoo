export type TileSource = {
  url: string;
  protocolUrl: string;
  origin: string;
};

export function makeTileSource(raw: string | undefined): TileSource | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw.trim());
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.toLowerCase().endsWith(".pmtiles")
    )
      return null;
    return { url: url.href, protocolUrl: `pmtiles://${url.href}`, origin: url.origin };
  } catch {
    return null;
  }
}

export function isTileRequestAllowed(requestUrl: string, source: TileSource): boolean {
  return requestUrl === source.protocolUrl || requestUrl.startsWith(`${source.protocolUrl}/`);
}

export const MAP_ARCHIVE_PROXY_PATH = "/api/mapa/tocancipa.pmtiles";

export function isVercelBlobMap(source: TileSource): boolean {
  const url = new URL(source.url);
  return (
    /^[a-z0-9-]+\.public\.blob\.vercel-storage\.com$/.test(url.host) &&
    url.pathname === "/tocancipa.pmtiles"
  );
}
