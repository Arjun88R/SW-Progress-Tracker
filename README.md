# SW Progress Tracker

A small local web app that shows a project's architecture as a clickable
diagram, with each block's requirements, evidence and checkpoint progress. All
data lives in one JSON file that you keep in your own project's Git repo.

The tracker records what you checked. It does not run tests, approve hardware
values or replace your build, Git history or hardware documents.

## Requirements

- Node.js 20 or newer. There is nothing to install: no third-party packages.

## Quick start (example project)

```powershell
npm.cmd test        # app tests, using examples/tracker.json
npm.cmd run demo    # open http://127.0.0.1:4317
```

## Which data file is used

The app picks the first of these that applies:

1. `--data <file>`, e.g. `node server.mjs --data path\to\tracker.json`
2. The `TRACKER_DATA` environment variable.
3. `../../docs/firmware-tracker/tracker.json`, when this app sits at
   `tools/<name>/` inside a project repo (see below).
4. `examples/tracker.json`.

The server and `validate` both print the file they are using. The server only
reads and writes that one file.

```powershell
npm.cmd start              # serve the chosen data file
npm.cmd run validate       # check the chosen data file
$env:TRACKER_PORT = "4318" # use another local port (default 4317)
```

The server always listens on `127.0.0.1` only and never runs shell commands.

## Using it inside a project repo

Add this repo as a Git submodule, and keep the project's data in that project:

```text
<project repo>/
  docs/firmware-tracker/tracker.json   # the project's data (stays in the project)
  tools/firmware-tracker/              # this repo, as a submodule
```

```powershell
git submodule add https://github.com/Arjun88R/SW-Progress-Tracker.git tools/firmware-tracker
git submodule update --init          # after cloning the project
```

### Changing the tracker app and pushing it here

```powershell
cd tools\firmware-tracker
git switch main                      # submodules start detached; get on a branch first
# ...edit, then:
npm.cmd test
git add -A
git commit -m "feat: describe the change"
git push                             # goes to SW-Progress-Tracker
cd ..\..
git add tools/firmware-tracker       # record the new app version in the project
git commit -m "chore: update progress tracker"
```

Data changes (`docs/firmware-tracker/tracker.json`) are committed in the
project repo as usual. They never go to this repo.

## Files

| Path | What it is |
|---|---|
| `server.mjs` | Local web server: serves the UI and reads/writes the data file |
| `validate.mjs` | Command-line check of the data file |
| `index.html`, `app.js`, `styles.css` | The browser UI |
| `lib/validation.mjs` | Rules for IDs, links, statuses and evidence |
| `lib/progress.mjs` | Checkpoint progress maths |
| `lib/impact.mjs` | Marks affected work for retesting when a requirement changes |
| `lib/paths.mjs` | Chooses the data file |
| `schema/tracker.schema.json` | Shape of the data file (JSON Schema) |
| `examples/tracker.json` | Small example project used by the demo and tests |
| `fixtures/` | Made-up scenarios used only by tests |
| `test/` | App tests (`node --test`) |

## Editing workflow

Click a block to see its purpose, completion score, next step, checklist, open
decisions and connections. A block's left accent shows its state (done, in
progress, not started, blocked/needs rework); ⚑ marks open decisions, and dashed
outlines are outside the V1 total. **Edit diagram** has the add/check-data
controls. The UI follows the system light/dark theme.

Navigation: **Fit** sizes the whole diagram to the panel; **−/+**, **100%** and
Ctrl + scroll zoom; drag the background to pan; **Esc** returns to the overview;
**Ctrl+S** saves.

Flat rows in the **Completion checklist** have editable boxes.

1. Tick a box, enter the result you observed and a supporting log/document/link,
   then choose **Mark complete and passed**.
2. Block and overall percentages update straight away. A checkpoint shared by
   several blocks counts once overall.
3. **Save** (or Ctrl+S) writes the file. Unticking reopens the checkpoint for
   retesting, removes its credit and keeps its old evidence.

A milestone can define one level of `subItems` in the tracker JSON. Each
sub-item has an `id` (unique across milestones and sub-items), a `label`, and
a `status` of `not started`, `in progress`, `complete`, or `blocked`. The
parent row shows the number done and expands to show each sub-item's status.
Update sub-item statuses in the JSON.

Drag a block to move it. **Apply edits** changes the copy in the browser;
**Save** validates and writes the file.

Saves are safe against other editors: each load gets a revision fingerprint
(SHA-256), and a save is refused if the file changed on disk since then. The
file is written to a temporary file first and then renamed into place.

Deleting a block, arrow or requirement is refused while other records still
point to it. Promoting a requirement to confirmed needs an approved evidence
source, the deliberate approval tick and an approver name.

## What the percentages mean

Progress is finished checkpoints divided by planned checkpoints. It is never
a guess from time spent or code written.

- A flat checkpoint counts only when it is `complete`, `passed`, and has a test
  scope and at least one evidence reference.
- A checkpoint with sub-items counts once when all of its sub-items are
  `complete`. An omitted or empty `subItems` list uses the flat checkpoint rules.
- Each block's `progress.scope` is `v1`, `later` or `undecided`. Only `v1`
  blocks count towards the overall total.
- Overall progress counts each checkpoint once, even if several blocks share it.
- A `v1` block with no checklist, or a broken checkpoint link, shows **Plan
  needed** and makes the overall percentage unknown.
- Percentages round down, so unfinished work never shows 100%.

## Validation

`npm.cmd run validate` checks unique IDs, links between records, layout
positions, allowed statuses, evidence and approval for confirmed requirements,
open-question text for blocking requirements, and evidence for passed
checkpoints. It does not prove a source document is correct.

## Limits

- Sources and checkpoint definitions are edited in the JSON file. Everything
  else can also be edited in the UI.
- It does not read Excel files, watch other folders, or show code or Git history.
- Validation checks structure and evidence links, not electrical correctness.

## Optional hosted edition

The separate [hosted edition](hosted/README.md) provides a Dockerized, Cloudflare Access-protected, multi-user GitHub-backed tracker. The original local workflow above is unchanged. See the [tracker maintenance skill](skills/rg-project-tracker/SKILL.md) for evidence-based diagram updates and hosted deployment maintenance.
