/**
 * Emite una cookie de sesión válida para pruebas LOCALES con `wrangler dev`.
 * Usa el SESSION_SECRET de .dev.vars (jamás de producción). Sin depender de
 * GitHub: mismo contrato de firma que el Worker.
 */
import { readFileSync } from "node:fs";

const foods = readFileSync(new URL("../.dev.vars", import.meta.url), "utf8");
const secret = (foods.match(/^SESSION_SECRET="(.+)"$/m) ?? [])[1];
const owner = (foods.match(/^OWNER_GITHUB_ID="(.+)"$/m) ?? [])[1];

const { issueSession } = await import("../src/session.ts");
const issued = await issueSession({ secret, githubId: owner, login: "cristian", ttlSeconds: 3600 });
const cookie = `${issued.cookie.split(";")[0]}; ldev_csrf=${issued.csrfValue}`;
console.log(JSON.stringify({ cookie, csrf: issued.csrfValue }));
