// Zero-dependency HTTPS client.
// Uses the system CA bundle in addition to Node's built-in roots so it works
// behind TLS-inspecting proxies (sandboxes, corp networks) without env vars.
import https from "node:https";
import http from "node:http";
import tls from "node:tls";
import fs from "node:fs";
import { URL } from "node:url";

const CA_FILES = [
  process.env.NODE_EXTRA_CA_CERTS,
  "/etc/ssl/certs/ca-certificates.crt",
  "/etc/pki/tls/certs/ca-bundle.crt",
  "/etc/ssl/cert.pem",
  "/usr/local/etc/openssl/cert.pem",
].filter(Boolean);

function loadCa() {
  let ca = [...tls.rootCertificates];
  for (const file of CA_FILES) {
    try {
      if (!fs.existsSync(file)) continue;
      const pem = fs.readFileSync(file, "utf8");
      const certs = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
      if (certs && certs.length) ca = ca.concat(certs);
      break;
    } catch {
      /* ignore */
    }
  }
  return ca;
}

const CA = loadCa();
export const agent = new https.Agent({ ca: CA, keepAlive: true, maxSockets: 8 });

/**
 * Cached GET/HEAD/POST helper.
 * @returns {Promise<{status:number, headers:object, body:Buffer, text:string, json:any}>}
 */
export function request(url, opts = {}) {
  const {
    method = "GET",
    headers = {},
    body = null,
    timeout = 30000,
    redirects = 5,
  } = opts;

  const u = new URL(url);
  const lib = u.protocol === "http:" ? http : https;
  const payload = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body));

  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "http:" ? 80 : 443),
        path: u.pathname + u.search,
        method,
        headers: {
          "user-agent": "girmcp/1.0 (+r2n-builder)",
          accept: "application/json",
          ...headers,
          ...(payload ? { "content-length": payload.length } : {}),
        },
        ...(u.protocol === "https:" ? { agent: opts.agent || agent } : {}),
        servername: u.hostname,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (
            redirects > 0 &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            const next = new URL(res.headers.location, url).toString();
            request(next, { ...opts, redirects: redirects - 1 }).then(resolve, reject);
            return;
          }
          const buf = Buffer.concat(chunks);
          const text = buf.toString("utf8");
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* not json */
          }
          resolve({ status: res.statusCode, headers: res.headers, body: buf, text, json });
        });
      },
    );
    req.setTimeout(timeout, () => req.destroy(new Error(`timeout after ${timeout}ms: ${url}`)));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

export async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = new Array(Math.min(limit, items.length || 1)).fill(0).map(async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}
