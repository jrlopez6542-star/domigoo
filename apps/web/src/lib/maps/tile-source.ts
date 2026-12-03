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
