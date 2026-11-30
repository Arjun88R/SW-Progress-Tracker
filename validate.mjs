import { readFile } from "node:fs/promises";
import { validateTracker } from "./lib/validation.mjs";
import { resolveDataPath } from "./lib/paths.mjs";

try {
  const trackerPath = resolveDataPath();
  console.log(`Checking ${trackerPath}`);
  const tracker = JSON.parse(await readFile(trackerPath, "utf8"));
  const result = validateTracker(tracker);
  for (const warning of result.warnings) console.warn(`WARNING: ${warning}`);
  if (!result.valid) {
    for (const error of result.errors) console.error(`ERROR: ${error}`);
    process.exitCode = 1;
  } else {
    console.log(`Tracker valid: ${tracker.nodes.length} nodes, ${tracker.edges.length} edges, ${tracker.requirements.length} requirements, ${tracker.sources.length} sources, ${tracker.milestones.length} milestones.`);
  }
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exitCode = 1;
}
