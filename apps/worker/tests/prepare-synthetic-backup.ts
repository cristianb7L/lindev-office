import { syntheticBackup } from "./fixtures/synthetic";

// Generación local solamente: no usa fetch, cookies, secretos ni datos reales.
const prefix = process.argv[2];
if (!prefix || !/^p2-[a-zA-Z0-9-]{6,64}$/.test(prefix)) {
  throw new Error("Indica un prefijo único p2-<fecha>-<ejecución> (solo letras, números y guiones).");
}
syntheticBackup(prefix).then((file) => console.log(JSON.stringify(file, null, 2)));
