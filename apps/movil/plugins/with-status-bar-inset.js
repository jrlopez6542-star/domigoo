import plugins from "expo/config-plugins.js";

// R11: en Android con contenido bajo la barra de estado (pantallas con recorte o edge-to-edge)
// la cabecera quedaba tapada. Solo se agrega el relleno que todavía falta; en Android clásico,
// que ya desplaza el contenido, el ajuste es cero.
const IMPORTS = [
  "import android.view.View",
  "import androidx.core.view.ViewCompat",
  "import androidx.core.view.WindowInsetsCompat",
];
const MARKER = "keepContentBelowStatusBar()";
const METHOD = `
  private fun keepContentBelowStatusBar() {
    val content = findViewById<View>(android.R.id.content) ?: return
    val initialTop = content.paddingTop
    val location = IntArray(2)
    content.viewTreeObserver.addOnGlobalLayoutListener {
      val insets = ViewCompat.getRootWindowInsets(content) ?: return@addOnGlobalLayoutListener
      val safeTop = insets.getInsets(
        WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
      ).top
      content.getLocationOnScreen(location)
      val newTop = initialTop + (safeTop - location[1].coerceAtLeast(0)).coerceAtLeast(0)
      if (content.paddingTop != newTop) {
        content.setPadding(content.paddingLeft, newTop, content.paddingRight, content.paddingBottom)
      }
    }
    ViewCompat.requestApplyInsets(content)
  }
`;

export function addStatusBarInset(source) {
  if (typeof source !== "string" || !source.includes("class MainActivity")) {
    throw new Error("MainActivity.kt no reconocido");
  }
  if (source.includes(MARKER)) return source;
  const onCreate = /super\.onCreate\((?:null|savedInstanceState)\)\n/;
  if (!onCreate.test(source)) throw new Error("No se encontró super.onCreate en MainActivity.kt");
  let out = source.replace(onCreate, (call) => `${call}    ${MARKER}\n`);
  const missing = IMPORTS.filter((line) => !out.includes(line));
  out = out.replace(/(import android\.os\.Bundle\n)/, `$1${missing.map((l) => `${l}\n`).join("")}`);
  if (!missing.every((line) => out.includes(line))) {
    throw new Error("No se pudieron agregar los imports en MainActivity.kt");
  }
  const lastBrace = out.lastIndexOf("}");
  return `${out.slice(0, lastBrace).trimEnd()}\n${METHOD}}\n`;
}

const withStatusBarInset = (config) =>
  plugins.withMainActivity(config, (activity) => {
    if (activity.modResults.language !== "kt") {
      throw new Error("El ajuste de barra de estado requiere MainActivity en Kotlin");
    }
    activity.modResults.contents = addStatusBarInset(activity.modResults.contents);
    return activity;
  });

export default withStatusBarInset;
export { withStatusBarInset as "module.exports" };
