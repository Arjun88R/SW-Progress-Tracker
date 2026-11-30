import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { simulateHardwareImpact } from "../lib/impact.mjs";
import { validateTracker } from "../lib/validation.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const trackerPath = path.resolve(testDir, "../examples/tracker.json");
const schemaPath = path.resolve(testDir, "../schema/tracker.schema.json");
const fixturePath = path.resolve(testDir, "../fixtures/hypothetical-output-pin-change.json");

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

test("example tracker and schema are valid JSON", async () => {
  const [tracker, schema] = await Promise.all([readJson(trackerPath), readJson(schemaPath)]);
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  const result = validateTracker(tracker);
  assert.deepEqual(result.errors, []);
  assert.equal(result.valid, true);
});

test("validator rejects duplicate IDs and broken references", async () => {
  const tracker = await readJson(trackerPath);
  tracker.nodes.push(structuredClone(tracker.nodes[0]));
  tracker.edges[0].destinationId = "missing-node";
  const result = validateTracker(tracker);
  assert.equal(result.valid, false);
  assert(result.errors.some((message) => message.includes("duplicate id")));
  assert(result.errors.some((message) => message.includes("missing-node")));
});

test("validator rejects confirmed requirements without deliberate approval", async () => {
  const tracker = await readJson(trackerPath);
  const requirement = tracker.requirements.find((item) => item.id === "req-onoff");
  requirement.approval = { status: "pending", approvedBy: null, approvedOn: null };
  const result = validateTracker(tracker);
  assert.equal(result.valid, false);
  assert(result.errors.some((message) => message.includes("deliberate approval")));
});

test("synthetic hardware change retains evidence and requests retesting", async () => {
  const [tracker, fixture] = await Promise.all([readJson(trackerPath), readJson(fixturePath)]);
  const original = JSON.stringify(tracker);
  const impacted = simulateHardwareImpact(tracker, fixture);
  assert.equal(JSON.stringify(tracker), original, "canonical input must not be mutated");

  const requirement = impacted.requirements.find((item) => item.id === "req-output-pin");
  const node = impacted.nodes.find((item) => item.id === "lamp-driver");
  const edge = impacted.edges.find((item) => item.id === "controller-to-lamp");
  assert.equal(requirement.requirementStatus, fixture.expected.requirementStatus);
  assert.equal(node.verificationStatus, fixture.expected.nodeVerificationStatus);
  assert.equal(edge.verificationStatus, fixture.expected.edgeVerificationStatus);
  assert(node.sourceRefs.length > 0, "prior node evidence must be retained");
  assert(edge.sourceRefs.length > 0, "prior edge evidence must be retained");
});
