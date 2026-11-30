// Works out which tracker data file the app reads and writes.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const exampleDataPath = path.join(appDir, "examples", "tracker.json");
export const schemaPath = path.join(appDir, "schema", "tracker.schema.json");

// Where the data lives when this app sits at tools/<name>/ inside a project repo.
const hostProjectDataPath = path.resolve(appDir, "../../docs/firmware-tracker/tracker.json");

// Pick the data file. Order: --data argument, TRACKER_DATA variable,
// the host project's docs/firmware-tracker/tracker.json, then the example.
export function resolveDataPath(argv = process.argv.slice(2), env = process.env) {
  const flag = argv.indexOf("--data");
  if (flag !== -1) {
    if (!argv[flag + 1]) throw new Error("--data needs a file path.");
    return path.resolve(argv[flag + 1]);
  }
  if (env.TRACKER_DATA?.trim()) return path.resolve(env.TRACKER_DATA.trim());
  if (existsSync(hostProjectDataPath)) return hostProjectDataPath;
  return exampleDataPath;
}
