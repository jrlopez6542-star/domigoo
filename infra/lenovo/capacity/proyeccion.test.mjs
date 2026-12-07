import assert from "node:assert/strict";
import test from "node:test";
import { estimar, energia } from "./proyeccion.mjs";
test("reusa picos de los tres perfiles de R2", () => {
  assert.deepEqual(
    [30, 100, 300].map((x) => estimar(x).picoHttpTotalPorSeg),
    [3.971, 9.154, 22.762],
  );
  assert.deepEqual(
    [30, 100, 300].map((x) => estimar(x).picoGpsPorSeg),
    [0.563, 1.2, 3],
  );
});
test("registrar más uso aumenta egress y almacenamiento", () => {
  const p = [30, 100, 300].map(estimar);
  for (const key of ["salidaInternetGiB_mes", "salidaDesdeNeonGiB_mes", "neonDatosGiB_hipotesis"]) {
    assert(p[0][key] > 0 && p[0][key] < p[1][key] && p[1][key] < p[2][key], key);
  }
  assert.deepEqual(
    p.map((x) => x.neonCUhora_hipotesis),
    [63.75, 78.75, 93.75],
  );
});
test("energía con unidades y validación", () => {
  assert.deepEqual(energia(20, 24, 1000), { kWh: 14.4, COP: 14400 });
  assert.throws(() => energia(20, 30, 1000));
  assert.throws(() => estimar(999));
});
