import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { blockProgress, overallProgress, checkpointComplete } from "../lib/progress.mjs";
import { validateTracker } from "../lib/validation.mjs";

async function canonical() {
  return JSON.parse(await readFile(new URL("../examples/tracker.json", import.meta.url), "utf8"));
}

function fixture() {
  const done = { id: "done", completionState: "complete", verificationStatus: "passed", verificationScope: "Laptop test", evidenceRefs: ["test-result.md"] };
  const pending = { ...done, id: "pending", completionState: "in progress", verificationStatus: "not tested", evidenceRefs: [] };
  return { milestones: [done, pending], nodes: [
    { id: "one", progress: { scope: "v1", milestoneIds: ["done", "pending"] } },
    { id: "two", progress: { scope: "v1", milestoneIds: ["done"] } },
    { id: "later", progress: { scope: "later", milestoneIds: ["pending"] } },
    { id: "undecided", progress: { scope: "undecided", milestoneIds: [] } },
  ] };
}

test("overall progress counts shared checkpoints once and excludes deferred scope", () => {
  const data = fixture();
  const before = JSON.stringify(data);
  const result = overallProgress(data);
  assert.equal(result.complete, 1);
  assert.equal(result.total, 2);
  assert.equal(result.percent, 50);
  assert.equal(result.included.length, 2);
  assert.equal(result.excluded.length, 2);
  assert.equal(blockProgress(data, data.nodes[0]).percent, 50);
  assert.equal(blockProgress(data, data.nodes[1]).percent, 100);
  assert.equal(blockProgress(data, data.nodes[2]).percent, null);
  assert.equal(JSON.stringify(data), before);
});

test("unfinished, failed, stale and unsupported completion claims earn no credit", () => {
  const data = fixture();
  const done = data.milestones[0];
  assert.equal(checkpointComplete(done), true);
  for (const changes of [
    { completionState: "in progress" }, { completionState: "blocked" },
    { verificationStatus: "partially tested" }, { verificationStatus: "requires retesting" },
    { verificationStatus: "failed" }, { evidenceRefs: [] }, { verificationScope: "" },
  ]) assert.equal(checkpointComplete({ ...done, ...changes }), false);
  data.nodes[0].developmentStatus = "implemented";
  data.nodes[0].verificationStatus = "passed";
  assert.equal(blockProgress(data, data.nodes[0]).percent, 50, "labels alone never advance progress");
  done.verificationStatus = "requires retesting";
  assert.equal(overallProgress(data).percent, 0);
});

test("missing plans and broken milestone references show unknown, never false completion", () => {
  const data = fixture();
  data.nodes[0].progress.milestoneIds = [];
  assert.equal(blockProgress(data, data.nodes[0]).percent, null);
  assert.equal(overallProgress(data).percent, null);
  data.nodes[0].progress.milestoneIds = ["done", "missing"];
  assert.equal(blockProgress(data, data.nodes[0]).percent, null);
  assert.equal(overallProgress(data).percent, null);
  assert.equal(blockProgress(data, { id: "new" }).percent, null);
  assert.equal(overallProgress({ nodes: [], milestones: [] }).percent, null);
});

test("scope changes alter the denominator and incomplete plans never round to 100", () => {
  const data = fixture();
  data.nodes[0].progress.milestoneIds = ["done"];
  assert.equal(overallProgress(data).percent, 100);
  data.nodes[2].progress.scope = "v1";
  assert.equal(overallProgress(data).percent, 50);
  data.milestones = Array.from({ length: 201 }, (_, i) => ({ ...data.milestones[0], id: `step-${i}` }));
  data.milestones[0].verificationStatus = "not tested";
  data.nodes = [{ id: "large", progress: { scope: "v1", milestoneIds: data.milestones.map((m) => m.id) } }];
  assert.equal(overallProgress(data).percent, 99);
});

test("host-only evidence cannot complete a plan that also requires board and connection tests", () => {
  const data = fixture();
  data.milestones.push({ ...data.milestones[1], id: "board", verificationScope: "Real board test" });
  data.nodes[0].progress.milestoneIds.push("board");
  const result = blockProgress(data, data.nodes[0]);
  assert.equal(result.complete, 1);
  assert.equal(result.total, 3);
  assert.equal(result.percent, 33);
  data.milestones[2].verificationStatus = "passed";
  assert.equal(blockProgress(data, data.nodes[0]).percent, 33, "a pass label without completed work/evidence is insufficient");
});

test("validation catches malformed progress, duplicate/missing IDs and unrelated checkpoints", async () => {
  const data = await canonical();
  const node = data.nodes.find((n) => n.id === "controller");
  node.progress = { scope: "guess", milestoneIds: ["missing", "missing", "milestone-radio-build"] };
  let errors = validateTracker(data).errors;
  assert(errors.some((e) => e.includes("progress.scope")));
  assert(errors.some((e) => e.includes("duplicate reference")));
  assert(errors.some((e) => e.includes("unknown id")));
  assert(errors.some((e) => e.includes("belonging to other blocks")));
  node.progress = null;
  assert(validateTracker(data).errors.some((e) => e.includes("progress must be an object")));
  node.progress = { scope: "v1", milestoneIds: [] };
  data.milestones[0].completionState = "almost done";
  errors = validateTracker(data).errors;
  assert(errors.some((e) => e.includes("completionState")));
});
