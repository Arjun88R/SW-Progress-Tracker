# GitHub update workflow

Use approved GitHub tooling in an authorized environment. Never use service profile tokens or GitHub App client secret for agent writes.

## Read a fresh file

Run in a clean scratch directory, not a dirty engineering checkout:

```bash
set -euo pipefail
repo=owner/repository               # substitute the real target
branch=dashboard/progress-tracker
path=docs/progress-dashboard/tracker.json
work=$(mktemp -d)
cd "$work"
gh api --method GET "repos/$repo/contents/$path" -f ref="$branch" > before-response.json
jq -r .sha before-response.json > before.sha
jq -r .content before-response.json | base64 -d > before.json
cp before.json tracker.json
```

Confirm repository, branch, actual issue state and relevant current code/test evidence. Use `gh issue view NUMBER --repo "$repo" --json state,title,body,comments,url,closedAt` when appropriate. Review tracker records by stable ID; use jq/Python/Node structured transformations, not broad string replacement. Keep JSON pretty-printed (2 spaces, trailing newline). For new trackers, use a reviewed existing document or upstream example as a structural reference; author real project scope, architecture, requirements, sources and checkpoints instead of copying demo facts.

## Validate and review

Run from any machine with Node >=20 and a copy of this skill:
```bash
node /path/to/rg-project-tracker/scripts/check-tracker.mjs --compare before.json tracker.json
diff -u before.json tracker.json || test "$?" -eq 1
```

The original repository includes the upstream validator; always give the explicit data filename to avoid validating the demo:
```bash
node /path/to/SW-Progress-Tracker/validate.mjs --data /absolute/path/to/tracker.json
```

Review every warning. The checker validates structure/references and evidence requirements, not factual truth or hardware correctness. Do not publish a broken tracker. If the deployed engine differs from the pinned reference, test against the deployed version too. Verify evidence links actually exist and support their stated scope.

## Publish safely via GitHub Contents API

Only after reviewing the diff and obtaining authority for the target repository. Use the exact original file SHA to detect concurrent writes, including browser edits. Never send a secret in the JSON. The request body contains the tracker data and file SHA only.
```bash
base=$(cat before.sha)
current=$(gh api --method GET "repos/$repo/contents/$path" -f ref="$branch" --jq .sha)
test "$base" = "$current" || { echo "Concurrent edit; reconcile before retry"; exit 1; }
python3 - "$branch" "$base" tracker.json > update.json <<'PY'
import base64,json,pathlib,sys
branch,sha,filename=sys.argv[1:]
print(json.dumps({"message":"docs: update project tracker with verified progress","branch":branch,"sha":sha,"content":base64.b64encode(pathlib.Path(filename).read_bytes()).decode()}))
PY
gh api --method PUT "repos/$repo/contents/$path" --input update.json > published.json
jq -r .commit.sha published.json
gh api --method GET "repos/$repo/contents/$path" -f ref="$branch" --jq .content | base64 -d > after.json
cmp tracker.json after.json
node /path/to/rg-project-tracker/scripts/check-tracker.mjs after.json
```

The API also performs an atomic SHA conflict check. On 409/422 conflict, reload, compare old/current/intended records by IDs, reconcile and revalidate. Preserve concurrent layout changes, approvals, notes, and unrelated evidence; ask the owner when semantics conflict. One bounded retry after genuine reconciliation; do not repeat identical failed calls. On 403 or 404 check authorization, repo/branch/path; do not bypass access restrictions. On transient network errors check remote state before retrying. Never force-push. An isolated worktree with ordinary fast-forward push is an alternative; do not commit unrelated files or alter current engineering worktrees. New tracker creation needs explicit repository authority and no existing file SHA; do not overwrite existing data.

## What to update

- Node: implementationSummary, developmentStatus, verificationStatus, verificationScope, knownGaps, nextAction, source references and lastMeaningfulUpdate.
- Edge: actual interface purpose, dataDescription, implementation and verification, unresolved and nextAction.
- Milestone: actual completion state, verification status/scope/result, evidenceRefs, hardwareConfiguration, date. Preserve prior evidence; use completeCheckpoint/reopenCheckpoint in the reference progress module if useful.
- Requirement: source and affected IDs, question, next action, status; owner approval only when actually given.
- Project: lastMeaningfulUpdate only when substantive changes occurred. Scope/target changes require clear evidence/authority.
- New node, edge or checkpoint: all required fields, stable unique IDs and reciprocal references; layout position for each node. Do not churn coordinates during progress updates.

Report repository + branch + file, new commit SHA, affected IDs, what changed and why, before/after computed progress with its scope, validation status, and outstanding test/decision. The web viewer polls for revision changes every ~10s. If a user has unsaved edits they may need to reconcile. Never imply that a server restart is needed for data updates.

## Example: issue resolved but hardware pending

If a bug fix is merged and issue closed, update the explicit issue-resolution checkpoint with scope "GitHub issue resolution; not hardware validation", result describing closure and evidence link. Node may be implemented or partially implemented; use partially tested or not tested according to actual evidence. Add a separate V1 physical acceptance checkpoint if required and agreed. Its result remains empty/not tested until run. Record "Run physical acceptance test..." as nextAction. If a test regresses, reopen its checkpoint and preserve previous test evidence with an explanation.
