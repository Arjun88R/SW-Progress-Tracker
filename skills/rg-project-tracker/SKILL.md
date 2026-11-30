---
name: rg-project-tracker
description: Create, maintain, review, and publish evidence-backed RG Project Tracker architecture diagrams and checkpoints in GitHub repositories; maintain the hosted tracker service when authorized. Load for project progress, milestones, issue closure, architecture changes, test results, blockers, engineering dashboard work.
---

# RG Project Tracker

The hosted tracker displays an interactive architecture diagram from a JSON document in each project's GitHub repository. It is based on Arjun88R/SW-Progress-Tracker v1.1.0. GitHub issues, code, requirements, test reports and human approvals remain authoritative.

## Canonical location

Use `docs/progress-dashboard/tracker.json` in the project repository. The hosted service checks the default branch then `dashboard/progress-tracker`; use the actual configured branch if different. The tracker branch is not necessarily the source-code branch. Avoid parallel tracker documents. The upstream local app can still be launched with an explicit --data path.

## Required engineering cycle

1. At the beginning of a work cycle read the latest tracker from GitHub, the relevant issue(s), current implementation and test evidence. Review human edits, known gaps, linked requirements, checkpoints and nextAction.
2. Perform the engineering task. Record exact outcomes and durable evidence, including commit SHA, issue URL, test artifact, environment, hardware or simulator, scope and result.
3. At every meaningful milestone and before handing off or ending a work cycle update only the affected records. Preserve unrelated fields, IDs, layout, approvals and previous evidence. No meaningless heartbeat commits.
4. Run the supplied checker, inspect the actual diff, and publish using an optimistic GitHub file-SHA check or an isolated clean worktree. Never force-push or overwrite newer human edits.
5. Fetch the remote file again, validate it and verify that the changes landed on the selected branch. Report changed records, evidence, actual progress change, and concrete next action or blocker.

## Evidence-based progress

A checkpoint counts only if completionState=complete, verificationStatus=passed, verificationScope is nonblank and evidenceRefs includes a nonblank reference. Also require a specific result. The UI computes percentages; never store or invent percentages. V1 blocks count unique planned checkpoints; shared checkpoints count once overall. Later/undecided scope is excluded. A V1 block without a complete checklist produces Plan needed rather than a fabricated percent. Percentages round down.

If existing checkpoints track GitHub issue resolution, they do not establish complete functional verification. A closed issue can satisfy an issue-resolution checkpoint only with closure evidence. Do not imply tests passed merely because an issue is closed. Separate build, simulation, board test, integration and production-release checks. Explain changes to the denominator. Reopen or mark retest required if evidence is invalidated; retain earlier results.

Stable IDs are lowercase kebab-case. Keep linked records consistent and preserve positions unless explicitly changing layout. Arrows represent actual architecture/interfaces or clearly labeled proposed dependencies; do not manufacture unconditional gates. Do not confirm requirements or approve decisions on the owner's behalf.

## Reference files

- references/workflow.md — exact read, check, publish, concurrency and handoff procedure.
- references/data-model.md — all record types, allowed statuses, examples and diagram rules.
- references/server-maintenance.md — hosted service architecture, configuration, routes, GitHub/Cloudflare, security, deployment, rollback and diagnostics.
- scripts/check-tracker.mjs — Node 20+ validator and computed progress; explicit input, optional --compare OLD NEW.
- reference-engine/ — exact upstream schema and validator/progress source, pinned to v1.1.0; for internal offline checking. Recheck compatibility with the deployed validator before using a different version.

For maintenance, load the server reference first. Routine project progress updates do not require server administration or container restarts. Do not use dashboard-stored user credentials for agent GitHub operations. Never print or commit tokens, secrets, profile encryption keys, or sensitive logs.
