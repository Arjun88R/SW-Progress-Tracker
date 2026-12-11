import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import * as localProgress from "../lib/progress.mjs";
import * as hostedProgress from "../hosted/web/lib/progress.mjs";
import { validateTracker as validateLocal } from "../lib/validation.mjs";
import { validateTracker as validateHosted } from "../hosted/web/lib/validation.mjs";

const example = JSON.parse(await readFile(new URL("../examples/tracker.json", import.meta.url), "utf8"));
const subItems = [
  { id: "check-command", label: "Send command", status: "complete" },
  { id: "check-response", label: "Verify response", status: "in progress" },
];
const scores = ({ complete, total, percent }) => [complete, total, percent];

for (const [name, progress] of [["local", localProgress], ["hosted", hostedProgress]]) {
  test(`${name}: flat example retains its pinned scores`, () => {
    const data = structuredClone(example);
    assert.deepEqual(scores(progress.overallProgress(data)), [1, 4, 25]);
    assert.deepEqual(data.nodes.map((node) => progress.blockProgress(data, node).percent), [
      0, 50, 0, 0, null, null,
    ]);
    data.milestones[0].subItems = [];
    assert.deepEqual(scores(progress.overallProgress(data)), [1, 4, 25]);
  });

  test(`${name}: a shared parent earns one checkpoint when all sub-items finish`, () => {
    const data = structuredClone(example);
    const parent = data.milestones.find((milestone) => milestone.id === "milestone-core-slice");
    const parser = data.nodes.find((node) => node.id === "command-parser");
    const controller = data.nodes.find((node) => node.id === "controller");
    parent.subItems = structuredClone(subItems);
    assert.deepEqual(progress.checkpointSubItemProgress(parent), { complete: 1, total: 2 });
    assert.equal(progress.checkpointComplete({
      ...parent, completionState: "complete", verificationStatus: "passed",
      verificationScope: "Test scope", evidenceRefs: ["test.log"],
    }), false);
    assert.deepEqual(scores(progress.blockProgress(data, parser)), [1, 2, 50]);
    assert.deepEqual(scores(progress.overallProgress(data)), [1, 4, 25]);

    parent.subItems[1].status = "complete";
    assert.deepEqual(progress.checkpointSubItemProgress(parent), { complete: 2, total: 2 });
    assert.deepEqual(scores(progress.blockProgress(data, parser)), [2, 2, 100]);
    assert.deepEqual(scores(progress.blockProgress(data, controller)), [1, 1, 100]);
    assert.deepEqual(scores(progress.overallProgress(data)), [2, 4, 50]);
    if (progress.groupProgress) {
      assert.deepEqual(scores(progress.groupProgress(data, [parser.id, controller.id])), [2, 2, 100]);
    }
  });
}

for (const [name, validate] of [["local", validateLocal], ["hosted", validateHosted]]) {
  test(`${name}: validation limits sub-items to unique, one-level checklist records`, () => {
    const data = structuredClone(example);
    const [parent, other] = data.milestones;
    parent.subItems = structuredClone(subItems);
    assert.deepEqual(validate(data).errors, []);

    for (const [items, error] of [
      [null, /subItems must be an array/],
      [[null], /must be an object/],
      [[{ label: "Send", status: "complete" }], /\.id must be a stable/],
      [[{ ...subItems[0], id: "Invalid ID" }], /\.id must be a stable/],
      [[{ ...subItems[0], label: " " }], /\.label must be a non-empty string/],
      [[{ id: "check-command", label: "Send" }], /\.status has unsupported value/],
      [[{ ...subItems[0], status: "almost done" }], /\.status has unsupported value/],
      [[{ ...subItems[0], subItems: [] }], /unsupported field 'subItems'/],
      [[subItems[0], { ...subItems[1], id: subItems[0].id }], /duplicate id/],
      [[{ ...subItems[0], id: other.id }], /duplicate checkpoint id/],
    ]) {
      parent.subItems = items;
      assert.match(validate(data).errors.join("\n"), error);
    }

    parent.subItems = subItems;
    other.subItems = [{ ...subItems[0] }];
    assert.match(validate(data).errors.join("\n"), /duplicate checkpoint id/);
    delete other.subItems;

    const node = data.nodes.find((record) => record.id === "command-parser");
    node.progress.milestoneIds.push(subItems[0].id);
    assert.match(validate(data).errors.join("\n"), /references unknown id 'check-command'/);
  });
}
