import { createApi, httpError, json } from "./api.js";
import { createD1Adapter } from "./d1.js";

const csp = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'";

async function serveAsset(request, env, url) {
  if (!["GET", "HEAD"].includes(request.method)) throw httpError(405, "Método não permitido.");
  const isManagementPage = ["/gerenciar-agendamento", "/manage.html"].includes(url.pathname);
  if (isManagementPage) url.pathname = "/manage.html";
  if (url.pathname === "/") url.pathname = "/index.html";
  if (["/admin", "/admin/"].includes(url.pathname)) url.pathname = "/admin/index.html";
  const asset = await env.ASSETS.fetch(new Request(url.origin + url.pathname, { method: request.method }));
  const response = new Response(asset.body, asset);
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "SAMEORIGIN");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.headers.set("Referrer-Policy", isManagementPage ? "no-referrer" : "strict-origin-when-cross-origin");
  if (response.headers.get("Content-Type")?.includes("text/html")) response.headers.set("Cache-Control", "no-store");
  return response;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = new Headers();
    let status;
    let body;
    const response = {
      setHeader(name, value) { headers.set(name, value); },
      writeHead(code, values) {
        status = code;
        for (const [name, value] of Object.entries(values)) headers.set(name, value);
      },
      end(value) { body = value; }
    };
    try {
      if (!url.pathname.startsWith("/api/")) return await serveAsset(request, env, url);
      const req = {
        method: request.method,
        headers: { ...Object.fromEntries(request.headers), host: url.host },
        socket: { encrypted: url.protocol === "https:", remoteAddress: request.headers.get("cf-connecting-ip") },
        async *[Symbol.asyncIterator]() {
          if (request.body) yield* request.body;
        }
      };
      const db = await createD1Adapter(env.DB, ["POST", "PUT", "PATCH", "DELETE"].includes(request.method));
      await createApi(db, env, db.commit, true)(req, response, url);
      await db.commit();
    } catch (error) {
      const code = Number(error.status) || 500;
      if (code >= 500) console.error("[Forj]", error);
      headers.delete("Set-Cookie");
      json(response, code, { error: code >= 500 ? "Erro interno do servidor." : error.message });
    }
    return new Response(body, { status, headers });
  }
};
