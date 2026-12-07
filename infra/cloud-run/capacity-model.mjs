// DOMIGOO planning estimate, not live usage or a budget guarantee.
// Regenerate: node infra/cloud-run/capacity-model.mjs
const days = 30,
  gibKiB = 1024 ** 2;
const scenarios = [
  ["Piloto inicial", 10, 15, 30, 3, 8],
  ["Operación pequeña", 25, 30, 100, 4, 10],
  ["Crecimiento", 50, 60, 300, 6, 12],
  ["Expansión", 100, 100, 1000, 8, 16],
];
// code: offers and public link 10s, courier GPS 30s, restaurant orders 15s.
// Remaining values are explicit planning assumptions, not measurements.
function projection(
  [scenario, rest, courier, orders, connectedHours, operatingHours],
  stress = false,
) {
  const h = connectedHours * (stress ? 1.25 : 1);
  const viewerMinutes = stress ? 32 : 20;
  const viewerFraction = stress ? 1 : 0.75;
  const offers = ((courier * h * 3600) / 10) * 0.7 * days;
  const gps = ((courier * h * 3600) / 30) * days;
  const restaurantPoll =
    ((rest * Math.min(operatingHours, (orders / rest) * 0.5) * 3600) / 15) * days;
  const tracking = ((orders * viewerFraction * viewerMinutes * 60) / 10) * days;
  const trackedOpens = orders * viewerFraction * days;
  const orderActions = orders * 18 * days;
  const auth = (rest + courier) * 2 * days;
  const admin = (80 + orders * 0.25) * days;
  const api = offers + gps + restaurantPoll + tracking + trackedOpens + orderActions + auth + admin;
  const bffWeb =
    (offers + gps) * 0.4 + restaurantPoll + tracking + orderActions * 0.75 + auth * 0.7;
  const webHtmlOrStatic = trackedOpens * 10 + (rest + courier) * 3 * days + orders * 2 * days;
  const panel = admin * 1.15;
  const ticks = (operatingHours * 60 + 1) * days; // every minute in the agreed window + daily hygiene
  const requests = api + bffWeb + webHtmlOrStatic + panel + ticks;
  // Conservative no-overlap active time per request, already rounded to a 100ms billing unit.
  const secondsApi = (api - auth) * (stress ? 0.2 : 0.1) + auth * (stress ? 0.7 : 0.4);
  const secondsWeb = (bffWeb + webHtmlOrStatic) * (stress ? 0.2 : 0.1);
  const secondsPanel = panel * (stress ? 0.2 : 0.1);
  const secondsScheduler = ticks * (stress ? 0.4 : 0.2);
  const overhead = 4 * 12 * 6 * days; // 4 services × 12 cold starts/day × 6s, placeholder
  const vcpuSec = secondsApi + secondsWeb + secondsPanel + secondsScheduler + overhead;
  const gibSec =
    secondsApi * 0.5 +
    secondsWeb * 0.5 +
    secondsPanel * 0.5 +
    secondsScheduler * 0.5 +
    overhead * 0.5;
  const docDownloadsKiB = courier * 5 * 768 * (stress ? 2 : 1); // avg 0.75 MiB, one pass review (2 stress)
  // Combined final client output, not BFF-to-API in the same GCP region.
  const colombiaEgress =
    ((offers * 1.2 +
      gps * 0.35 +
      restaurantPoll * 4 +
      tracking * 1.5 +
      orderActions * 1.2 +
      auth * 1.5 +
      admin * 4 +
      orders * days * 110 +
      (rest + courier) * days * 120 +
      docDownloadsKiB) /
      gibKiB) *
    (stress ? 1.75 : 1);
  const toNeonGiB = ((api * 0.7 + ticks * 4 + courier * 5 * 768) / gibKiB) * (stress ? 1.5 : 1);
  const fromNeonGiB = ((api * 2 + ticks * 4 + docDownloadsKiB) / gibKiB) * (stress ? 1.8 : 1);
  const neonCpuMin = (operatingHours + 0.5) * 30 * 0.25; // assumes DB busy each business hour; .5h reserve/day
  const gpsStorageGiB = (gps * 320) / 1024 ** 3; // modeled worst case all writes retained for 30d
  const trackStorageGiB = (tracking * 3 * 220) / 1024 ** 3; // 90-day horizon if each access stored
  const neonStorageGiB =
    0.12 +
    (courier * 5 * 768 * 1.15) / gibKiB +
    gpsStorageGiB +
    trackStorageGiB +
    (orders * 90 * 5) / gibKiB;
  const cpuUsd = Math.max(vcpuSec - 180000, 0) * 0.000024;
  const memUsd = Math.max(gibSec - 360000, 0) * 0.0000025;
  const reqUsd = (Math.max(requests - 2000000, 0) * 0.4) / 1000000;
  const egressUsd = colombiaEgress * 0.19 + Math.max(toNeonGiB - 1, 0) * 0.12;
  const registryUsd = Math.max(0.6 - 0.5, 0) * 0.1;
  return {
    scenario,
    orders,
    offers,
    gps,
    restaurantPoll,
    tracking,
    auth,
    admin,
    ticks,
    requests,
    vcpuSec,
    gibSec,
    colombiaEgress,
    fromNeonGiB,
    neonCpuMin,
    neonStorageGiB,
    cpuUsd,
    memUsd,
    reqUsd,
    egressUsd,
    googleSubtotal: cpuUsd + memUsd + reqUsd + egressUsd + registryUsd,
  };
}
const rounded = (x) => (typeof x === "number" ? +x.toFixed(2) : x);
for (const stress of [false, true]) {
  const rows = scenarios.map((scenario) =>
    Object.fromEntries(
      Object.entries(projection(scenario, stress)).map(([k, v]) => [k, rounded(v)]),
    ),
  );
  console.log(stress ? "SENSIBILIDAD ALTA" : "ESCENARIO BASE");
  console.log(JSON.stringify(rows));
}
