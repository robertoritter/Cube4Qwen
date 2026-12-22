import { createServer } from "node:http";

/**
 * Minimal model server. `routes` maps "METHOD /path" to a handler returning
 * { status, body } (body is JSON-encoded unless it is a string).
 * @param {Record<string, (req: { headers: import("node:http").IncomingHttpHeaders, body: any }) => { status?: number, body: unknown }>} routes
 */
export async function fakeServer(routes) {
  /** @type {Array<{ method: string, path: string, headers: import("node:http").IncomingHttpHeaders, body: any }>} */
  const requests = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      const key = `${req.method} ${req.url}`;
      requests.push({ method: req.method ?? "", path: req.url ?? "", headers: req.headers, body });
      const route = routes[key];
      if (!route) {
        res.writeHead(404).end("not found");
        return;
      }
      const { status = 200, body: out } = route({ headers: req.headers, body });
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(typeof out === "string" ? out : JSON.stringify(out));
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", () => ok(undefined)));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    root: `http://127.0.0.1:${port}`,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise((ok) => server.close(() => ok(undefined))),
  };
}
