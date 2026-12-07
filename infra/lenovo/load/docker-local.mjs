import { spawnSync } from "node:child_process";

const endpoint = /^(?:npipe:\/\/\/\/\.\/pipe\/|unix:\/\/\/)/;
function query(args) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    timeout: 15000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status !== 0)
    throw new Error(
      `No pude verificar Docker local (${args[0]}, ${result.error?.code ?? result.status ?? "sin estado"}).`,
    );
  return result.stdout.trim();
}

export function assertLocalDocker(execute = query, env = process.env) {
  if (env.DOCKER_HOST && !endpoint.test(env.DOCKER_HOST)) {
    throw new Error("DOCKER_HOST no es local; no se ejecutaron pruebas.");
  }
  const active = execute(["context", "show"]);
  if (!active || !/^[A-Za-z0-9_.-]+$/.test(active)) throw new Error("Contexto Docker no válido.");
  const host = execute(["context", "inspect", active, "--format", "{{.Endpoints.docker.Host}}"]);
  if (!endpoint.test(host)) {
    throw new Error("Se necesita Docker local, no TCP/SSH; no se ejecutaron pruebas.");
  }
}

export function assertComposeLab(port, execute = query, env = process.env) {
  assertLocalDocker(execute, env);
  const project = "domigoo-lab";
  const network = `${project}_lab`;
  const workerNetwork = `${project}_lab-worker`;
  const ingress = `${project}_lab-ingress`;
  function checkNetwork(name, composeName, internal) {
    const meta = JSON.parse(execute(["network", "inspect", name, "--format", "{{json .}}"]));
    if (
      meta.Internal !== internal ||
      meta.Labels?.["com.docker.compose.project"] !== project ||
      meta.Labels?.["com.docker.compose.network"] !== composeName
    ) {
      throw new Error("La red interna o de entrada de DOMIGOO no coincide con el laboratorio.");
    }
  }
  checkNetwork(network, "lab", true);
  checkNetwork(workerNetwork, "lab-worker", true);
  checkNetwork(ingress, "lab-ingress", false);
  const networksForService = {
    web: [network],
    api: [network],
    admin: [network],
    db: [network, workerNetwork],
    worker: [workerNetwork],
    gateway: [network, ingress],
  };
  for (const [service, required] of Object.entries(networksForService)) {
    const id = execute([
      "ps",
      "--filter",
      `label=com.docker.compose.project=${project}`,
      "--filter",
      `label=com.docker.compose.service=${service}`,
      "--format",
      "{{.ID}}",
    ]);
    if (!/^[a-f0-9]{12,64}$/.test(id))
      throw new Error(`No hay un unico contenedor local para ${service}.`);
    // No leer .Config.Env ni credenciales.
    const net = JSON.parse(
      execute(["inspect", "--format", "{{json .NetworkSettings.Networks}}", id]),
    );
    if (Object.keys(net).length !== required.length || required.some((name) => !net[name])) {
      throw new Error(`${service} no coincide con las redes aisladas del laboratorio.`);
    }
    const ports =
      JSON.parse(execute(["inspect", "--format", "{{json .NetworkSettings.Ports}}", id])) || {};
    const bound = Object.values(ports).flat().filter(Boolean);
    if (service !== "gateway" && bound.length) {
      throw new Error(`Solo el gateway puede publicar puertos; ${service} no esta aislado.`);
    }
    if (service === "gateway") {
      if (port !== 18102) throw new Error("El puerto web no es el atestiguado de Compose.");
      if (
        bound.length !== 3 ||
        ![18101, 18102, 18103].every((expected) => {
          const bindings = ports[`${expected}/tcp`];
          return (
            bindings?.length === 1 &&
            bindings[0].HostIp === "127.0.0.1" &&
            Number(bindings[0].HostPort) === expected
          );
        })
      ) {
        throw new Error("El gateway no publica exclusivamente los tres puertos loopback.");
      }
    }
  }
}
