/**
 * Proyección sin red, datos reales ni dependencias.
 * Equivale al escenario base de infra/cloud-run/capacity-model.mjs:
 * las cuotas de Neon se contrastan aparte, no se consulta una cuenta.
 */
import { pathToFileURL } from "node:url";

const perfiles = new Map([
  [30, [10, 15, 3, 8]],
  [100, [25, 30, 4, 10]],
  [300, [50, 60, 6, 12]],
]);
const GiBKiB = 1024 ** 2;
const round = (n) => Number(n.toFixed(3));
export function estimar(pedidos) {
  if (!perfiles.has(pedidos)) throw new Error("Perfil no válido: usa 30, 100 o 300.");
  const [restaurantes, domiciliarios, horasConectado, horasOperacion] = perfiles.get(pedidos);
  const diasMes = 30; // horizonte de 30 días
  const ofertas = (domiciliarios * horasConectado * 3600 * 0.7) / 10;
  const gps = (domiciliarios * horasConectado * 3600) / 30;
  const restaurante =
    (restaurantes * Math.min(horasOperacion, (pedidos / restaurantes) * 0.5) * 3600) / 15;
  const seguimiento = (pedidos * 0.75 * 20 * 60) / 10;
  const aperturas = pedidos * 0.75;
  const acciones = pedidos * 18;
  const auth = (restaurantes + domiciliarios) * 2;
  const panel = 80 + pedidos * 0.25;
  const api = ofertas + gps + restaurante + seguimiento + aperturas + acciones + auth + panel;
  const web = (ofertas + gps) * 0.4 + restaurante + seguimiento + acciones * 0.75 + auth * 0.7;
  const recursos = aperturas * 10 + (restaurantes + domiciliarios) * 3 + pedidos * 2;
  const ticks = horasOperacion * 60 + 1;
  const p = 3 / (horasOperacion * 3600);
  const documentos = domiciliarios * 5 * 768;
  const salida =
    ofertas * 1.2 +
    gps * 0.35 +
    restaurante * 4 +
    seguimiento * 1.5 +
    acciones * 1.2 +
    auth * 1.5 +
    panel * 4 +
    pedidos * 110 +
    (restaurantes + domiciliarios) * 120;
  return {
    pedidos,
    restaurantes,
    domiciliarios,
    horasConectado,
    horasOperacion,
    picoHttpTotalPorSeg: round((api + web + recursos + panel * 1.15 + ticks) * p),
    picoGpsPorSeg: round(gps * p),
    picoOfertasPorSeg: round(ofertas * p),
    picoSeguimientoPorSeg: round(seguimiento * p),
    salidaInternetGiB_mes: round((salida * diasMes + documentos) / GiBKiB),
    salidaDesdeNeonGiB_mes: round(((api * 2 + ticks * 4) * diasMes + documentos) / GiBKiB),
    subidaHaciaNeonGiB_mes: round(((api * 0.7 + ticks * 4) * diasMes + documentos) / GiBKiB),
    neonCUhora_hipotesis: round((horasOperacion + 0.5) * diasMes * 0.25),
    neonDatosGiB_hipotesis: round(
      0.12 +
        (documentos * 1.15) / GiBKiB +
        (gps * 30 * 320) / 1024 ** 3 +
        (seguimiento * 90 * 220) / 1024 ** 3 +
        (pedidos * 90 * 5) / GiBKiB,
    ),
  };
}
export function energia(watts, horas, copKwh, dias = 30) {
  if (
    ![watts, horas, copKwh, dias].every(Number.isFinite) ||
    watts < 0 ||
    horas < 0 ||
    horas > 24 ||
    copKwh < 0 ||
    dias < 1 ||
    dias > 31
  )
    throw new Error(
      "Usa W, horas diarias de 0 a 24, COP/kWh y días de 1 a 31; valores no negativos.",
    );
  const kWh = (watts * horas * dias) / 1000;
  return { kWh: round(kWh), COP: Math.round(kWh * copKwh) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length === 0) console.log(JSON.stringify([30, 100, 300].map(estimar), null, 2));
    else if (
      args.length === 4 &&
      args[0] === "--energia" &&
      args.slice(1).every((x) => /^\d+(\.\d+)?$/.test(x))
    )
      console.log(JSON.stringify(energia(...args.slice(1).map(Number)), null, 2));
    else throw new Error("Uso: node proyeccion.mjs [--energia W horasDia COPporKWh]");
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
