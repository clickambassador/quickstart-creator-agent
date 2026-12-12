// A stand-in for the Click Ambassador API, built from the vendored OpenAPI document (openapi/openapi.json).
// It routes a request to its operation, checks the token, the required inputs and dry_run support, and answers with a
// sample of the documented response. Nothing here talks to production.
//
//   node mock/server.mjs [port]        prints the base URL; point CLICKAMBASSADOR_BASE_URL at it
//   import { startMock } from "./mock/server.mjs"; const mock = await startMock(); mock.url, mock.calls, mock.close()
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const spec = JSON.parse(readFileSync(new URL("../openapi/openapi.json", import.meta.url), "utf8"));
const deref = (s) =>
  s?.$ref
    ? deref(
        s.$ref
          .split("/")
          .slice(1)
          .reduce((o, k) => o[k], spec),
      )
    : s;

export const SAMPLE_ID = "3f2a8c1e-5b7d-4e9a-8c1b-2d3e4f5a6b7c";

/** A value that fits the schema. */
export function sample(input, depth = 0) {
  const schema = deref(input) ?? {};
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) return sample(variants.find((v) => deref(v).type !== "null") ?? variants[0], depth);
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (type === "object" || schema.properties) {
    if (depth > 6) return {};
    return Object.fromEntries(
      Object.entries(schema.properties ?? {}).map(([k, v]) => [k, k === "currency" ? "USD" : sample(v, depth + 1)]),
    );
  }
  if (type === "array") return depth > 6 ? [] : [sample(schema.items ?? {}, depth + 1)];
  if (type === "integer" || type === "number") return Math.max(schema.minimum ?? 1, 1);
  if (type === "boolean") return true;
  if (type === "string") {
    if (schema.format === "uuid") return SAMPLE_ID;
    if (schema.format === "date-time") return "2026-01-02T03:04:05.000Z";
    if (schema.format === "date") return "2026-01-02";
    if (schema.format === "uri") return "https://example.com/sample";
    if (schema.format === "email") return "someone@example.com";
    return "sample".slice(0, schema.maxLength ?? 99).padEnd(schema.minLength ?? 0, "x");
  }
  return "sample";
}

const routes = Object.entries(spec.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, operation]) => {
    const names = [];
    const pattern = new RegExp(
      `^${path.replace(/\{(\w+)\}/g, (_, n) => {
        names.push(n);
        return "([^/]+)";
      })}$`,
    );
    return { id: operation.operationId, method: method.toUpperCase(), path, pattern, names, operation };
  }),
);

// The operations index, as the live API serves it at /api/v1/operations.
const index = routes.map(({ id, method, path, operation: o }) => ({
  id,
  audience: o["x-ca-audience"],
  area: o.tags?.at(-1),
  scope: o["x-ca-scopes"]?.[0] ?? null,
  method,
  path,
  summary: o.summary,
  flags: o["x-ca-flags"],
  dryRun: o["x-ca-dry-run"] === true,
  public: Array.isArray(o.security) && o.security.length === 0,
}));

const failure = (status, code, message, details) => ({
  status,
  body: { error: { code, message, ...(details ? { details } : {}) } },
});

function answer(method, url, headers, body, overrides) {
  // Literal paths win over parameterised ones, as in the API's router.
  const matches = routes.filter((r) => r.method === method && r.pattern.test(url.pathname));
  const route = matches.find((r) => !r.names.length) ?? matches[0];
  if (!route) return { id: "", ...failure(404, "not_found", `No operation at ${method} ${url.pathname}`) };
  const { id, operation } = route;
  const token = /^Bearer (\S+)/.exec(headers.authorization ?? "")?.[1];
  const open = Array.isArray(operation.security) && operation.security.length === 0;
  if (!open && !token) return { id, ...failure(401, "unauthorized", "Send a valid API token as a Bearer token") };
  const audience = operation["x-ca-audience"];
  if (
    token &&
    ((audience === "business" && token.startsWith("ca_cre_")) ||
      (audience === "creator" && token.startsWith("ca_org_")))
  )
    return { id, ...failure(403, "forbidden", `This operation is for ${audience} tokens`) };
  const schema = deref(operation.requestBody?.content?.["application/json"]?.schema ?? {});
  const missing = [
    ...(schema.required ?? []).filter((name) => body?.[name] === undefined),
    ...(operation.parameters ?? [])
      .map(deref)
      .filter((p) => p.in === "query" && p.required && !url.searchParams.has(p.name))
      .map((p) => p.name),
  ];
  if (missing.length)
    return {
      id,
      ...failure(
        422,
        "invalid",
        "The input is not valid",
        missing.map((path) => ({ path, message: "Required" })),
      ),
    };
  const dryRun = url.searchParams.get("dry_run") === "true";
  if (dryRun && !operation["x-ca-dry-run"])
    return { id, ...failure(422, "invalid", "This operation does not support dry_run") };

  const [status, response] = Object.entries(operation.responses).find(([s]) => s.startsWith("2"));
  let data = response.content ? sample(response.content["application/json"].schema) : undefined;
  if (id === "operations.list")
    data = {
      data: index.filter(
        (o) =>
          !url.searchParams.get("audience") || o.audience === "any" || o.audience === url.searchParams.get("audience"),
      ),
    };
  if (id === "me.get") {
    const creator = token.startsWith("ca_cre_");
    Object.assign(data.data, { audience: creator ? "creator" : "business", scopes: ["*"], token: null });
    if (creator) data.data.organization = null;
    else data.data.creator = null;
  }
  if (overrides?.[id]) data = overrides[id](data) ?? data;
  // One page only: a sampled `hasMore: true` would make every pagination helper loop forever.
  if (data?.pagination) {
    if ("hasMore" in data.pagination) data.pagination.hasMore = false;
    if ("offset" in data.pagination) data.pagination.offset = 0;
    if ("total" in data.pagination) data.pagination.total = Array.isArray(data.data) ? data.data.length : 1;
    if ("limit" in data.pagination) data.pagination.limit = 50;
  }
  return { id, status: dryRun ? 200 : Number(status), body: data, dryRun };
}

/**
 * `overrides` changes the sampled answer of an operation: { "campaigns.list": (body) => { body.data = []; } }.
 */
/** Starts the mock on 127.0.0.1. `calls` records every request: { id, method, path, query, headers, body, status }. */
export function startMock({ port = 0, overrides } = {}) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const url = new URL(req.url, "http://127.0.0.1");
    // For tests in another process: what the mock has been asked so far.
    if (url.pathname === "/__calls")
      return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(calls));
    let body;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    const out = answer(req.method, url, req.headers, body, overrides);
    calls.push({
      id: out.id,
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      headers: req.headers,
      body,
      status: out.status,
    });
    if (process.env.MOCK_VERBOSE) console.error(`${out.status} ${req.method} ${url.pathname}${url.search} (${out.id})`);
    res.writeHead(out.status, {
      "content-type": "application/json",
      "ratelimit-limit": "600",
      "ratelimit-remaining": "599",
      "ratelimit-reset": "42",
      ...(out.dryRun ? { "x-dry-run": "true" } : {}),
    });
    res.end(out.body === undefined ? "" : JSON.stringify(out.body));
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        calls,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(done);
          }),
      }),
    ),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mock = await startMock({ port: Number(process.argv[2] ?? process.env.PORT ?? 4010) });
  console.log(mock.url);
}
