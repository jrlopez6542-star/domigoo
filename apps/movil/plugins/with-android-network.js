import plugins from "expo/config-plugins.js";

const { AndroidConfig, withAndroidManifest } = plugins;

const configureNetwork = (config) =>
  withAndroidManifest(config, (android) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(android.modResults);
    // Never enable cleartext in distributable Android builds. Expo Go is separate.
    app.$["android:usesCleartextTraffic"] = "false";
    return android;
  });

export default configureNetwork;
export { configureNetwork as "module.exports" };
