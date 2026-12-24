// Serves the website and runs the shopping agent. NETWORK=localhost or hoodi.
const fs = require("fs");
const http = require("http");
const path = require("path");
const { fooledModel, runShoppingAgent } = require("./shopping-agent");
const { Shop, products } = require("./shop");
const { checkPermission, connectAgent, loadDeployment, loadEnv, readPermission, savePermission } = require("./vault-client");

loadEnv();
const PORT = process.env.PORT || 3000;
const NETWORK = process.env.NETWORK || "localhost";
const WEB = path.join(__dirname, "../web");
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };
const shop = new Shop();
let busy = false; // one run at a time: they share the agent's nonce and its permission

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(body));
}

async function readBody(req) {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 5000) throw Error("Request too long");
  }
  return JSON.parse(body);
}

async function getPermission(res) {
  let conn;
  try {
    conn = await connectAgent(NETWORK);
    const [owner, agent, epoch, permission] = await Promise.all([conn.vault.owner(), conn.vault.agent(), conn.vault.epoch(), readPermission(conn)]);
    json(res, 200, { owner, agent, epoch: String(epoch), vault: conn.d.vault, task: conn.d.task, permission });
  } catch (err) {
    json(res, 503, { error: err.shortMessage || err.message });
  } finally { conn?.provider.destroy(); }
}

async function setPermission(body, res) {
  if (busy) return json(res, 409, { error: "The agent is shopping. Wait for it to finish." });
  busy = true;
  let conn;
  try {
    conn = await connectAgent(NETWORK);
    savePermission(NETWORK, await checkPermission(conn, body?.task, body?.sig));
    json(res, 200, { ok: true });
  } catch (err) {
    json(res, 400, { error: err.shortMessage || err.message });
  } finally {
    busy = false;
    conn?.provider.destroy();
  }
}

async function post(pathname, req, res) {
  // Browsers can't send JSON from another site without permission, so other pages can't make the agent spend
  if (!req.headers["content-type"]?.startsWith("application/json")) return json(res, 415, { error: "Send JSON" });
  let body;
  try { body = await readBody(req); } catch { return json(res, 400, { error: "Invalid request" }); }
  if (pathname === "/api/agent") return runAgent(body, res);
  if (pathname === "/api/permission") return setPermission(body, res);
  json(res, 404, { error: "Not found" });
}

async function runAgent(body, res) {
  const request = typeof body?.request === "string" ? body.request.trim() : "";
  if (!body?.simulate && (!request || request.length > 500)) return json(res, 400, { error: "Say what to buy, in up to 500 characters." });
  if (busy) return json(res, 409, { error: "The agent is already shopping. Wait for it to finish." });

  busy = true;
  const stop = new AbortController();
  res.on("close", () => stop.abort());
  res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
  const emit = (event) => res.write(JSON.stringify(event) + "\n");
  let conn;
  try {
    conn = await connectAgent(NETWORK);
    await runShoppingAgent({ conn, shop, request: request || "Buy headphones", emit, signal: stop.signal, ask: body.simulate ? fooledModel(conn) : undefined });
  } catch (err) {
    if (!stop.signal.aborted) emit({ type: "error", text: err.shortMessage || err.message });
  } finally {
    busy = false;
    conn?.provider.destroy();
    res.end();
  }
}

function serveFile(pathname, res) {
  const file = path.join(WEB, pathname === "/" ? "index.html" : pathname);
  if (!file.startsWith(WEB + path.sep)) return json(res, 404, { error: "Not found" });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: "Not found" });
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" }).end(data);
  });
}

http.createServer((req, res) => {
  // Only this computer's own names, so a website can't reach the agent by pointing its domain here
  if (!["localhost", "127.0.0.1"].includes((req.headers.host || "").split(":")[0])) return json(res, 403, { error: "Forbidden" });
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname); } catch { return json(res, 400, { error: "Bad address" }); }
  if (req.method === "POST") return post(pathname, req, res);
  if (req.method !== "GET") return json(res, 405, { error: "Not allowed" });
  if (pathname === "/api/health") return json(res, 200, { app: "agenttrust-shop" });
  if (pathname === "/api/permission") return getPermission(res);
  if (pathname === "/api/shop") {
    try {
      const d = loadDeployment(NETWORK);
      return json(res, 200, { network: NETWORK, model: process.env.LLM_MODEL || null, shop: d.shop, attacker: d.attacker, products: products(d.attacker) });
    } catch (err) { return json(res, 503, { error: err.message }); }
  }
  serveFile(pathname, res);
}).listen(PORT, "127.0.0.1", () => console.log(`Shop:      http://localhost:${PORT}/shop.html\nDashboard: http://localhost:${PORT}/${NETWORK === "hoodi" ? "?hoodi" : ""}`));
