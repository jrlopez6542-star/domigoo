import plugins from "expo/config-plugins.js";

// R12: enlace único de seguimiento (https://<web>/tracking/<token>) abre la APK si está instalada.
// Desactivado por defecto: sin DOMIGOO_ENABLE_ANDROID_APP_LINKS=true no se toca el manifiesto, y la
// web sigue siendo el camino normal. El dominio nunca queda fijo en el código.
const ALIAS = ".TrackingAppLinkActivity";
const HOST_ORIGIN = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})\/?$/i;

export function trackingAppLinksHost(env) {
  if (env.DOMIGOO_ENABLE_ANDROID_APP_LINKS !== "true") return null;
  const match = HOST_ORIGIN.exec((env.EXPO_PUBLIC_WEB_URL ?? "").trim());
  if (!match) {
    throw new Error(
      "Los App Links de Android requieren EXPO_PUBLIC_WEB_URL como origen HTTPS público (sin ruta ni puerto).",
    );
  }
  return match[1].toLowerCase();
}

export function addTrackingAlias(manifest, host) {
  const application = manifest.manifest.application?.[0];
  if (!application) throw new Error("AndroidManifest sin <application>");
  const aliases = (application["activity-alias"] ?? []).filter(
    (alias) => alias.$["android:name"] !== ALIAS,
  );
  aliases.push({
    $: {
      "android:name": ALIAS,
      "android:targetActivity": ".MainActivity",
      "android:enabled": "true",
      "android:exported": "true",
    },
    "intent-filter": [
      {
        $: { "android:autoVerify": "true" },
        action: [{ $: { "android:name": "android.intent.action.VIEW" } }],
        category: [
          { $: { "android:name": "android.intent.category.DEFAULT" } },
          { $: { "android:name": "android.intent.category.BROWSABLE" } },
        ],
        data: [
          {
            $: {
              "android:scheme": "https",
              "android:host": host,
              "android:pathPrefix": "/tracking/",
            },
          },
        ],
      },
    ],
  });
  application["activity-alias"] = aliases;
  return manifest;
}

const withTrackingAppLinks = (config) =>
  plugins.withAndroidManifest(config, (current) => {
    const host = trackingAppLinksHost(process.env);
    if (host) current.modResults = addTrackingAlias(current.modResults, host);
    return current;
  });

export default withTrackingAppLinks;
export { withTrackingAppLinks as "module.exports" };
