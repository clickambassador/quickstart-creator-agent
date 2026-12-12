// Fetches the live OpenAPI document into openapi/openapi.json (the snapshot the mock and the tests are built from).
import { writeFileSync } from "node:fs";

const url = `${process.env.CLICKAMBASSADOR_BASE_URL ?? "https://clickambassador.com"}/api/v1/openapi.json`;
const res = await fetch(url, { headers: { "user-agent": "clickambassador-quickstart-sync" } });
if (!res.ok) throw new Error(`${url} answered ${res.status}`);
const document = await res.json();
if (!document.openapi || !document.paths) throw new Error(`${url} is not an OpenAPI document`);
writeFileSync(new URL("../openapi/openapi.json", import.meta.url), `${JSON.stringify(document, null, 2)}\n`);
console.log(
  `openapi/openapi.json: API document ${document.info.version}, ${Object.values(document.paths).reduce((n, p) => n + Object.keys(p).length, 0)} operations`,
);
