import { isVercelBlobMap, makeTileSource } from "../../../../lib/maps/tile-source";

// El navegador no puede leer Content-Range en el Blob por CORS.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const source = makeTileSource(process.env["NEXT_PUBLIC_MAP_TILES_URL"]);
  if (!source || !isVercelBlobMap(source)) return new Response(null, { status: 404 });

  const range = request.headers.get("Range");
  const match = /^bytes=(\d{1,10})-(\d{1,10})$/.exec(range ?? "");
  const start = Number(match?.[1]);
  const end = Number(match?.[2]);
  if (
    range === null ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    end < start ||
    end - start + 1 > 1_048_576
  ) {
    return new Response(null, { status: 400 });
  }

  try {
    const upstream = await fetch(source.url, {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      headers: { Range: range },
      signal: AbortSignal.timeout(12000),
    });
    const contentRange = upstream.headers.get("Content-Range");
    const headers = new Headers({ "Cache-Control": "private, no-store" });
    if (upstream.status === 416 && contentRange && /^bytes \*\/\d+$/.test(contentRange)) {
      headers.set("Content-Range", contentRange);
      return new Response(null, { status: 416, headers });
    }
    const returned = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange ?? "");
    if (
      upstream.status !== 206 ||
      contentRange === null ||
      !returned ||
      Number(returned[1]) !== start ||
      Number(returned[2]) < start ||
      Number(returned[2]) > end ||
      Number(returned[2]) >= Number(returned[3])
    ) {
      return new Response(null, { status: 502 });
    }
    const length = Number(returned[2]) - start + 1;
    if (Number(upstream.headers.get("Content-Length")) !== length || upstream.body === null) {
      return new Response(null, { status: 502 });
    }
    headers.set("Content-Type", "application/octet-stream");
    headers.set("Content-Range", contentRange);
    headers.set("Content-Length", String(length));
    const etag = upstream.headers.get("ETag");
    if (etag) headers.set("ETag", etag);
    return new Response(upstream.body, { status: 206, headers });
  } catch {
    return new Response(null, { status: 502 });
  }
}
