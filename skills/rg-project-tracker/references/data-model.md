# Tracker data model (v1.1.0)

Authoritative definitions: reference-engine/schema/tracker.schema.json, reference-engine/lib/validation.mjs, reference-engine/lib/progress.mjs. The schema allows 1.0.0 and 1.1.0; use 1.1.0 for new data. JSON schema has additionalProperties:false on record types. Do not add custom percentage/status fields. IDs use ^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$; arrays of IDs must be unique and resolve to the appropriate collection. Dates use YYYY-MM-DD or null where supported. Explicit empty strings/arrays and nulls are allowed only where the schema says so. Use actual dates. Never supply invented values just to satisfy the schema.

## Top level

schemaVersion, project, nodes, edges, requirements, sources, milestones, layout. project requires name, target, scope, lastMeaningfulUpdate; optional goal. layout.nodes maps each node ID to numeric x and y; no orphan positions. Do not manually store progress percent.

## Nodes (diagram blocks)

Required: id, name, responsibility, intendedBehavior, developmentStatus, verificationStatus, verificationScope, implementationSummary, knownGaps, linkedRequirementIds, sourceRefs, sourcePaths, nextAction, lastMeaningfulUpdate. Optional progress: {scope:"v1"|"later"|"undecided", milestoneIds:[...]}. Every referenced milestone must include this node in associatedNodeIds. Use clear short titles and specific responsibilities; describe actual implementation separately from intended behavior. A developed node needs implementationSummary; nontrivial verification states require verificationScope. sourceRefs resolve to sources; sourcePaths are repository paths or other meaningful references.

Development statuses: not started, in progress, partially implemented, implemented, blocked, needs revision.
Verification statuses: not tested, partially tested, passed, failed, requires retesting.
No synonyms or custom casing.

## Edges (connections)

Required: id, sourceId, destinationId, direction (one-way or two-way), purpose, interfaceType (string/null), dataDescription, linkedRequirementIds, developmentStatus, verificationStatus, verificationScope, implementationSummary, unresolved, sourceRefs, nextAction, lastMeaningfulUpdate. Endpoint IDs must exist. Avoid self-edges unless justified. Describe actual data/control/physical interface or dependency, not arbitrary visual ordering. Link actual integration verification. Edges do not directly define progress percentages; milestones can associate edges and nodes.

## Requirements and decisions

Required: id, description, category (hardware/software/product/integration/test), requirementStatus (TBD/proposed/awaiting confirmation/confirmed/needs revision), value (string/number/boolean/null), units (string/null), sourceIds, affectedNodeIds, affectedEdgeIds, essential (boolean), unresolvedQuestion (string/null), nextAction, approval {status:"not requested"|"pending"|"approved",approvedBy:string|null,approvedOn:date|null}, lastMeaningfulUpdate.
An essential unresolved requirement needs a concrete unresolvedQuestion. Confirmation requires an approved evidence source and deliberate approval metadata. Do not invent approval. Add reciprocal node/edge linkedRequirementIds. Revisit affected work if requirement changes: mark prior tests requires retesting, reopen affected milestones and retain evidence. The upstream impact module illustrates affected-node/edge invalidation; do not run synthetic fixtures on real project data.

## Sources

Required: id, path, revision (string/null), date, locator, evidenceSummary, approvalStatus (approved/working/awaiting confirmation/historical/superseded), supersedesSourceId (string/null), currentTarget (boolean), lastReviewed. Use precise file/URL, commit revision or document version and locator (section/line/issue). Record what source proves. Keep superseded historical sources and links; don't replace evidence silently. Do not include confidential credentials, unrestricted signed URLs, customer data or raw sensitive logs.

## Milestones (checkpoints)

Required: id, name, associatedNodeIds, associatedEdgeIds, expectedOutcome, completionState (not started/in progress/complete/blocked), verificationStatus (same as nodes), verificationScope, result, evidenceRefs (array of strings, not source IDs), hardwareConfiguration, lastMeaningfulUpdate.
A milestone counts only when complete + passed + nonblank scope + nonblank evidence ref. Require a real result as well. Progress blocks reference milestone IDs in their progress.milestoneIds and milestones reference the corresponding node IDs. Shared checks count once overall. Keep historical evidence on retest. Record specific acceptance criteria before marking passed. Do not use a "passed" verification status for a mere attempted test.

Example new milestone (illustrative, not real project evidence):
```json
{
  "id": "routing-acceptance-test",
  "name": "Routing acceptance test",
  "associatedNodeIds": ["routing-engine"],
  "associatedEdgeIds": [],
  "expectedOutcome": "All defined routing fixtures pass connectivity and geometry checks.",
  "completionState": "not started",
  "verificationStatus": "not tested",
  "verificationScope": "",
  "result": "",
  "evidenceRefs": [],
  "hardwareConfiguration": "",
  "lastMeaningfulUpdate": null
}
```
Once actually tested, change completionState and verificationStatus to match real results. Specify exact fixture set, engine commit, measured outcome and reproducible log link. A passed simulator run is not hardware verification.

## Diagram placement and UI

Preserve human-adjusted positions. For new architecture blocks place near related interfaces with consistent alignment, adequate whitespace, readable labels, minimal crossings and clear left-to-right data/dependency flow. Inspect the resulting graph, use Fit/zoom, and move only necessary blocks. Stable IDs preserve existing selections and relationships. On deletion, first reconcile references from other records and remove its layout position. Avoid deleting history just to increase progress.

Browser: click block/arrow for detail; drag blocks, pan, Fit/zoom; Edit diagram adds blocks/connections/requirements or checks data. Apply edits changes local copy, Save commits validated data; shared milestones count once. Tick checkpoint then enter verification scope/result/evidence. Unticking reopens without deleting old evidence. The hosted app uses GitHub SHA conflicts rather than blind writes. For routine agent updates edit JSON via GitHub instead of automating UI clicks.

### Hosted diagram groups

An optional `layout.groups` object holds labeled containers keyed by stable ID.
Each group has a nonblank `label`, numeric `x` and `y` at or above zero,
positive `width` and `height`, and a `nodeIds` array referring to existing
blocks. Block coordinates stay absolute in `layout.nodes`. Assign a block
to at most one group. Keep space around member blocks for the heading.
Groups appear behind the cards and connectors. Use Edit Block to choose an
existing group or create a new one. Group progress counts the union of
explicit, evidence-backed checklist records for its members. A group with
no checklist shows no percentage. Existing diagrams without groups behave
as before. Nested diagrams are not part of this feature.

### Hosted semantic connections and legend

Set optional `edge.relationship` to `sequence` for a solid blue next-step
arrow or `hierarchy` for a dashed containment arrow. Omit it for the
original style. A sequence documents the usual order, not a gate or
a claim that rework is prohibited. Every typed arrow retains normal
selection and editing. The canvas legend appears automatically when
typed arrows exist; optional `layout.legend: {x,y}` uses nonnegative
diagram coordinates. Drag it, or focus it and use the arrow keys, then
save the layout. The legend has no effect on checklist progress.

### In-tile sections and checking modes

Use optional `node.progress.groups` for collapsible headings inside a tile, not new
diagram nodes or extra milestones. A group has a unique lowercase `id`, a
human-readable `label`, and a nonempty `milestoneIds` list drawn from that tile's
progress plan. Put each milestone in at most one group. Rows not assigned to a
group stay in the list, and a tile with no groups stays flat. The section header
shows the count and bar, but contributes no work to the tile or overall total.

A checklist row can have one level of `subItems`; expand the main row to see
them. Required children count by default; use `countsTowardProgress: false` only
for a clearly labeled informational result, such as an unsupported or
unverified editor mode that is outside the approved qualification scope. Keep
saved-file, live-editor, build, and fixture evidence distinct. An informational
row must never claim a pass. It neither grants nor blocks credit; if all children
are informational, the parent's normal evidence-based score applies.

Scoring sub-items show a square status indicator and a plain-text status. A
tap opens the subtask editor; it never toggles approval directly. To set
`complete`, record what was checked, the observed result, and evidence
references. Apply stages the change in the draft, and the main Save persists it.
Informational rows have no status control. Existing imported children without
manual evidence remain valid. A manual completion may record optional
`manualEvidence` with `verificationScope`, `result`, `evidenceRefs`, and
`lastMeaningfulUpdate`; reopening keeps that evidence, and a new completion
adds a fresh result and retains previous references. Children do not add separate
checkpoints to the tile or overall score.
