import http from "node:http";
import { createApi, httpError, json } from "./api.js";
import { readFileSync, statSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.js";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
try { process.loadEnvFile(resolve(ROOT, ".env")); }
catch (error) { if (error.code !== "ENOENT") throw error; }

const PUBLIC_DIR = resolve(ROOT, "public");
const PORT = Number(process.env.PORT) || 3000;
const DB_PATH = process.env.FORJ_DB_PATH ? resolve(process.env.FORJ_DB_PATH) : resolve(ROOT, "data", "sabino.sqlite");
const db = openDatabase(DB_PATH);
function mimeType(filePath) {
  const map = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
    ".svg": "image/svg+xml", ".mp4": "video/mp4", ".ico": "image/x-icon"
  };
  return map[extname(filePath).toLowerCase()] || "application/octet-stream";
}

function serveStatic(req, res, url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { throw httpError(400, "Endereço inválido."); }
  if (pathname === "/") pathname = "/index.html";
  if (pathname === "/admin" || pathname === "/admin/") pathname = "/admin/index.html";
  if (pathname === "/gerenciar-agendamento") pathname = "/manage.html";
  const filePath = resolve(PUBLIC_DIR, "." + pathname);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + sep)) throw httpError(403, "Acesso negado.");
  let stats;
  try { stats = statSync(filePath); } catch { throw httpError(404, "Página não encontrada."); }
  if (!stats.isFile()) throw httpError(404, "Página não encontrada.");
  const headers = {
    "Content-Type": mimeType(filePath),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": pathname === "/manage.html" ? "no-referrer" : "strict-origin-when-cross-origin",
    "X-Frame-Options": "SAMEORIGIN",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'",
    "Cache-Control": extname(filePath) === ".html" ? "no-store" : "public, max-age=3600"
  };
  res.writeHead(200, headers);
  if (req.method === "HEAD") return res.end();
  res.end(readFileSync(filePath));
}

let apiQueue = Promise.resolve();
async function handleApi(req, res, url) {
  const write = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
  let transactionOpen = write;
  if (write) db.exec("BEGIN IMMEDIATE");
  const commit = () => {
    if (!transactionOpen) return;
    db.exec("COMMIT");
    transactionOpen = false;
  };
  const response = {
    setHeader: res.setHeader.bind(res),
    writeHead(status, headers) { commit(); res.writeHead(status, headers); },
    end: res.end.bind(res)
  };
  try {
    await createApi({ prepare(sql) {
      const statement = db.prepare(sql);
      statement.insert = statement.run.bind(statement);
      return statement;
    } }, process.env, commit)(req, response, url);
  } finally {
    if (transactionOpen) db.exec("ROLLBACK");
  }
}

async function handle(req, res) {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      const result = apiQueue.then(() => handleApi(req, res, url));
      apiQueue = result.catch(() => {});
      return await result;
    }
    if (!["GET","HEAD"].includes(req.method || "GET")) throw httpError(405, "Método não permitido.");
    return serveStatic(req, res, url);
  } catch (error) {
    const status = Number(error.status) || 500;
    if (status >= 500) console.error("[Forj]", error);
    if (!res.headersSent) json(res, status, { error: status >= 500 ? "Erro interno do servidor." : error.message });
    else res.end();
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error("[Forj]", error);
    if (!res.headersSent) json(res, 500, { error: "Erro interno do servidor." });
    else res.end();
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Sabino Barber Shop disponível em http://localhost:${PORT}`);
  console.log(`Painel administrativo: http://localhost:${PORT}/admin`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
