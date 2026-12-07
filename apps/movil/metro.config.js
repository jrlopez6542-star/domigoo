import path from "node:path";
import { fileURLToPath } from "node:url";
import expoMetro from "expo/metro-config.js";

const { getDefaultConfig } = expoMetro;
const projectRoot = path.dirname(fileURLToPath(import.meta.url));

const config = getDefaultConfig(projectRoot);
const brandSource = path.resolve(projectRoot, "../../packages/brand/src") + path.sep;

// The shared brand package exposes TypeScript and uses ESM .js specifiers.
config.resolver.resolveRequest = (context, name, platform) => {
  if (context.originModulePath.startsWith(brandSource) && /^\.\.?\/.+\.js$/.test(name)) {
    return context.resolveRequest(context, name.slice(0, -3), platform);
  }
  return context.resolveRequest(context, name, platform);
};

export default config;
export { config as "module.exports" };
