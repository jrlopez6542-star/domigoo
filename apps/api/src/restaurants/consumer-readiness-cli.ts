import { assessConsumerReadiness } from "./consumer-readiness.js";

const maxBytes = 8192;
const chunks: Buffer[] = [];
let bytes = 0;
try {
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    bytes += chunk.byteLength;
    if (bytes > maxBytes) throw new Error();
    chunks.push(chunk);
  }
  const input: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const result = assessConsumerReadiness(input);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  process.exitCode = result.checksComplete ? 0 : 1;
} catch {
  // Never echo the submitted input or the parser's potentially sensitive excerpt.
  process.stderr.write(
    "Entrada inválida. Usa un objeto JSON de indicadores, sin datos personales.\n",
  );
  process.exitCode = 2;
}
