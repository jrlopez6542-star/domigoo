import { rename, writeFile } from "node:fs/promises";
import path from "node:path";

const [app] = process.argv.slice(2);
if (app !== "web" && app !== "admin") {
  throw new Error("Uso: node infra/cloud-run/prepare-next.mjs web|admin");
}

const directory = path.resolve("apps", app);
// Solo se ejecuta en la copia aislada del build. No escribir en un checkout de desarrollo.
const original = path.join(directory, "next.config.mjs");
const archived = path.join(directory, "next.container-base.mjs");
await rename(original, archived);
await writeFile(
  original,
  `import { fileURLToPath } from "node:url";
import base from "./next.container-base.mjs";
export default {
  ...base,
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../../", import.meta.url)),
};
`,
);
