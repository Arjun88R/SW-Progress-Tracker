import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { blockProgress, checkpointComplete, completeCheckpoint, reopenCheckpoint, overallProgress } from "../lib/progress.mjs";
import { validateTracker } from "../lib/validation.mjs";

const readTracker = async () => JSON.parse(await readFile(new URL("../examples/tracker.json", import.meta.url), "utf8"));
const details = {
  verificationScope: "Synthetic host test only",
  result: "Test fixture passed; this is not a firmware verification claim.",
  evidenceRefs: ["fixtures/checkpoint-test.log"],
  hardwareConfiguration: "Software fixture; no hardware",
};

test("manual completion updates all linked block counts but counts once overall", async () => {
  const data = await readTracker();
  const shared = data.milestones.find((m) => m.id === "milestone-core-slice");
  const before = structuredClone(data);
  const overall = overallProgress(data);
  const related = data.nodes.filter((node) => node.progress?.milestoneIds.includes(shared.id));
  Object.assign(shared, completeCheckpoint(shared, details, "2026-11-29"));

  assert(checkpointComplete(shared));
  assert.equal(overallProgress(data).complete, overall.complete + 1);
  for (const node of related) {
    const old = before.nodes.find((n) => n.id === node.id);
    assert.equal(blockProgress(data, node).complete, blockProgress(before, old).complete + 1);
  }
  assert.deepEqual(data.requirements, before.requirements, "a test result does not approve hardware requirements");
  assert.deepEqual(data.nodes, before.nodes, "manual results do not rewrite implementation status");
  assert.deepEqual(validateTracker(data).errors, []);
});

test("completion requires a fresh result, scope and nonblank evidence without partial mutation", async () => {
  const data = await readTracker();
  const milestone = data.milestones.find((m) => m.id === "milestone-output-board");
  const before = structuredClone(milestone);
  for (const invalid of [
    { result: " " }, { verificationScope: "\n" }, { evidenceRefs: [] }, { evidenceRefs: [" ", "\n"] },
  ]) {
    assert.throws(() => completeCheckpoint(milestone, { ...details, ...invalid }, "2026-11-29"), /Add what was checked/);
    assert.deepEqual(milestone, before);
  }
});

test("reopening removes credit, preserves evidence and requires a fresh completion record", async () => {
  const data = await readTracker();
  const milestone = data.milestones.find((m) => m.id === "milestone-parser-host");
  const before = structuredClone(milestone);
  const overall = overallProgress(data);
  Object.assign(milestone, reopenCheckpoint(milestone, "2026-11-29"));
  assert.equal(overallProgress(data).complete, overall.complete - 1);
  assert.equal(milestone.verificationStatus, "requires retesting");
  for (const field of ["evidenceRefs", "result", "verificationScope", "hardwareConfiguration"]) {
    assert.deepEqual(milestone[field], before[field]);
  }
  assert.throws(() => completeCheckpoint(milestone, { ...details, result: "" }, "2026-11-29"));

  const repeated = completeCheckpoint(milestone, {
    ...details, evidenceRefs: [...before.evidenceRefs, " fixtures/new-run.log ", "fixtures/new-run.log"],
  }, "2026-11-29");
  assert(repeated.result.includes(before.result));
  assert(repeated.result.includes(before.verificationScope));
  assert(repeated.result.includes(before.hardwareConfiguration));
  assert(repeated.result.includes(details.result));
  assert.deepEqual(repeated.evidenceRefs, [...before.evidenceRefs, "fixtures/new-run.log"]);
  Object.assign(milestone, repeated);
  assert.equal(overallProgress(data).complete, overall.complete);
  assert.deepEqual(validateTracker(data).errors, []);
});

test("a completed later-scope check does not increase V1 progress", async () => {
  const data = await readTracker();
  const node = data.nodes.find((n) => n.progress?.scope === "later");
  assert(node);
  const milestone = {
    ...structuredClone(data.milestones[0]), id: "milestone-synthetic-later",
    associatedNodeIds: [node.id], associatedEdgeIds: [], completionState: "not started",
    verificationStatus: "not tested", result: "", evidenceRefs: [],
  };
  data.milestones.push(milestone);
  node.progress.milestoneIds.push(milestone.id);
  const before = overallProgress(data);
  Object.assign(milestone, completeCheckpoint(milestone, details, "2026-11-29"));
  const after = overallProgress(data);
  assert.equal(after.percent, before.percent);
  assert.equal(after.complete, before.complete);
  assert.equal(after.total, before.total);
});
