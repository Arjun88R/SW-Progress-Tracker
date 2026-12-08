import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {validateTracker} from "../web/lib/validation.mjs";
import {groupProgress, overallProgress} from "../web/lib/progress.mjs";

const fixture = JSON.parse(readFileSync(new URL("../../examples/tracker.json", import.meta.url), "utf8"));
test("optional group membership is compatible and validates references", () => {
  const data = structuredClone(fixture);
  assert.equal(validateTracker(data).valid, true);
  const block = data.nodes[0].id;
  data.layout ??= {};
  data.layout.groups = {tools:{label:"Tools",x:0,y:0,width:900,height:500,nodeIds:[block]}};
  assert.equal(validateTracker(data).valid, true);
  assert.equal(overallProgress(data).percent, overallProgress(fixture).percent);
  data.layout.groups.other = {...data.layout.groups.tools};
  assert.match(validateTracker(data).errors.join(" "), /more than one diagram group/);
  data.layout.groups.other.nodeIds = ["missing-block"];
  assert.match(validateTracker(data).errors.join(" "), /unknown id/);
});
test("group progress counts unique, evidence-backed checks", () => {
  const data = {nodes:[{id:"a",progress:{milestoneIds:["pass","open"]}},{id:"b",progress:{milestoneIds:["pass"]}}],
    milestones:[{id:"pass",completionState:"complete",verificationStatus:"passed",verificationScope:"Fixture",evidenceRefs:["receipt"]},
      {id:"open",completionState:"complete",verificationStatus:"passed",verificationScope:"Fixture",evidenceRefs:[]}]};
  const result = groupProgress(data, ["a","b"]);
  assert.deepEqual([result.complete,result.total,result.percent],[1,2,50]);
  assert.equal(groupProgress(data, []).percent, null);
});

test("optional semantic arrows and canvas legend validate without altering legacy data", () => {
  const data = structuredClone(fixture);
  assert.equal(validateTracker(data).valid, true);
  data.edges[0].relationship = "sequence";
  data.edges[1].relationship = "hierarchy";
  data.layout ??= {};
  data.layout.legend = {x:42,y:18};
  assert.equal(validateTracker(data).valid, true);
  data.edges[0].relationship = "custom";
  assert.match(validateTracker(data).errors.join(" "), /relationship/);
  data.edges[0].relationship = "sequence";
  data.layout.legend.x = -1;
  assert.match(validateTracker(data).errors.join(" "), /legend/);
});
