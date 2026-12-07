import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import plugins from "expo/config-plugins.js";

const assetFonts = [
  "DomigooInter",
  "DomigooInterMedium",
  "DomigooInterSemibold",
  "DomigooInterBold",
  "DomigooMontserratBold",
];

const withDesignFontAssets = (config) =>
  plugins.withDangerousMod(config, [
    "android",
    (current) => {
      const request = current.modRequest;
      const input = join(request.projectRoot, "assets", "ui");
      const output = join(request.platformProjectRoot, "app", "src", "main", "assets", "fonts");
      mkdirSync(output, { recursive: true });
      for (const name of assetFonts)
        copyFileSync(join(input, name + ".ttf"), join(output, name + ".ttf"));
      return current;
    },
  ]);

export default withDesignFontAssets;
export { withDesignFontAssets as "module.exports" };
