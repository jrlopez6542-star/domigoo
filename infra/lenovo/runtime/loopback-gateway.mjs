import net from "node:net";

const routes = [
  [18101, "api"],
  [18102, "web"],
  [18103, "admin"],
];
for (const [port, host] of routes) {
  const server = net.createServer((client) => {
    const upstream = net.createConnection({ host, port: 8080 });
    const cleanup = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on("error", cleanup).on("close", cleanup);
    upstream.on("error", cleanup).on("close", cleanup);
    client.pipe(upstream);
    upstream.pipe(client);
  });
  server.maxConnections = 64;
  server.listen(port, "0.0.0.0");
}
