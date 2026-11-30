import assert from "node:assert/strict";
import { test } from "node:test";
import path from "node:path";
import { exampleDataPath, resolveDataPath } from "../lib/paths.mjs";

test("--data wins over TRACKER_DATA", () => {
  const chosen = resolveDataPath(["--data", "a.json"], { TRACKER_DATA: "b.json" });
  assert.equal(chosen, path.resolve("a.json"));
});

test("TRACKER_DATA is used when there is no --data", () => {
  assert.equal(resolveDataPath([], { TRACKER_DATA: " b.json " }), path.resolve("b.json"));
});

test("--data without a path is an error, not a silent fallback", () => {
  assert.throws(() => resolveDataPath(["--data"], {}), /needs a file path/);
});

test("with nothing set, the host project's data or the example is used", () => {
  const chosen = resolveDataPath([], {});
  const hostData = path.join("docs", "firmware-tracker", "tracker.json");
  assert(chosen === exampleDataPath || chosen.endsWith(hostData), chosen);
});
