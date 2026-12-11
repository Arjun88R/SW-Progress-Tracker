export function checkpointSubItemProgress(milestone) {
  const subItems = milestone?.subItems;
  if (!subItems?.length) return null;
  const required = subItems.filter((item) => item.countsTowardProgress !== false);
  return { complete: required.filter((item) => item.status === "complete").length, total: required.length };
}

export function checkpointComplete(milestone) {
  const subItems = checkpointSubItemProgress(milestone);
  if (subItems?.total) return subItems.complete === subItems.total;
  return milestone?.completionState === "complete" &&
    milestone.verificationStatus === "passed" &&
    Boolean(milestone.verificationScope?.trim()) &&
    Array.isArray(milestone.evidenceRefs) &&
    milestone.evidenceRefs.some((ref) => typeof ref === "string" && ref.trim());
}

// Manual results use the same evidence-based progress rules as recorded tests.
// Return a new record so an invalid/cancelled form cannot partially change it.
export function completeCheckpoint(milestone, details, date) {
  const scope = details.verificationScope?.trim();
  const result = details.result?.trim();
  const references = [...new Set((details.evidenceRefs ?? []).map((ref) => ref.trim()).filter(Boolean))];
  if (!scope || !result || !references.length) {
    throw new Error("Add what was checked, the result, and an evidence reference before marking this complete.");
  }
  const hardware = details.hardwareConfiguration?.trim() ?? "";
  const previous = milestone.result?.trim()
    ? `\n\nPrevious record (${milestone.lastMeaningfulUpdate ?? "date unknown"}):\nScope: ${milestone.verificationScope || "Not recorded"}\nSetup: ${milestone.hardwareConfiguration || "Not recorded"}\n${milestone.result}`
    : "";
  return {
    ...milestone,
    completionState: "complete",
    verificationStatus: "passed",
    verificationScope: scope,
    result: `Manual check (${date}): ${result}${previous}`,
    evidenceRefs: [...new Set([...milestone.evidenceRefs, ...references])],
    hardwareConfiguration: hardware,
    lastMeaningfulUpdate: date,
  };
}

export function reopenCheckpoint(milestone, date) {
  return {
    ...milestone,
    completionState: "in progress",
    verificationStatus: "requires retesting",
    lastMeaningfulUpdate: date,
  };
}


// Old imported children may have a status without manual evidence. The editor
// requires a fresh observation each time it records a completion.
export function editCheckpointSubItem(item, status, details, date) {
  if (item.countsTowardProgress === false) throw new Error("Informational rows cannot be marked complete.");
  if (!["not started", "in progress", "complete", "blocked"].includes(status)) {
    throw new Error("Choose a valid subtask status.");
  }
  if (status !== "complete") return { ...item, status };
  const previous = item.manualEvidence;
  const verificationScope = details.verificationScope?.trim();
  const result = details.result?.trim();
  const references = [...new Set((details.evidenceRefs ?? []).map((ref) => ref.trim()).filter(Boolean))];
  if (!verificationScope || !result || !references.length) {
    throw new Error("Add what was checked, the result, and an evidence reference before marking this subtask complete.");
  }
  return {
    ...item, status,
    manualEvidence: {
      verificationScope,
      result: previous ? `${result}\n\nPrevious record (${previous.lastMeaningfulUpdate}):\nScope: ${previous.verificationScope}\n${previous.result}` : result,
      evidenceRefs: [...new Set([...(previous?.evidenceRefs ?? []), ...references])],
      lastMeaningfulUpdate: date,
    },
  };
}

function countCheckpoints(data, ids) {
  const uniqueIds = [...new Set(ids)];
  const milestones = uniqueIds.map((id) => data.milestones.find((item) => item.id === id));
  const defined = uniqueIds.length > 0 && milestones.every(Boolean);
  const complete = milestones.filter(checkpointComplete).length;
  const total = uniqueIds.length;
  // Never round unfinished work up to 100%.
  const percent = defined ? (complete === total ? 100 : Math.floor(100 * complete / total)) : null;
  return { complete, total, percent, milestones: milestones.filter(Boolean) };
}

// Group presentation counts the union of explicit checkpoint IDs. It does not change V1 scoring.
export function groupProgress(data, nodeIds) {
  const members = new Set(nodeIds);
  return countCheckpoints(data, data.nodes.filter((node) => members.has(node.id)).flatMap((node) => node.progress?.milestoneIds ?? []));
}

export function blockProgress(data, node) {
  const scope = node.progress?.scope ?? "undecided";
  const result = countCheckpoints(data, node.progress?.milestoneIds ?? []);
  return { ...result, scope, percent: scope === "v1" ? result.percent : null };
}

export function overallProgress(data) {
  const included = data.nodes.filter((node) => node.progress?.scope === "v1");
  const unplanned = included.filter((node) => blockProgress(data, node).percent === null);
  const result = countCheckpoints(data, included.flatMap((node) => node.progress.milestoneIds));
  return {
    ...result,
    percent: unplanned.length ? null : result.percent,
    included,
    unplanned,
    excluded: data.nodes.filter((node) => node.progress?.scope !== "v1"),
  };
}

export function progressLabel(progress) {
  if (progress.scope === "later") return "Later (V2)";
  if (progress.scope === "undecided") return "Scope undecided";
  return progress.percent === null ? "Plan needed" : `${progress.percent}%`;
}

export function developmentLabel(status) {
  return {
    "not started": "Not built yet", "in progress": "Being built",
    "partially implemented": "Partly built", implemented: "Code built",
    blocked: "Waiting for input", "needs revision": "Changes needed",
  }[status] ?? status;
}

export function verificationLabel(status) {
  return {
    "not tested": "Not tested yet", "partially tested": "Some checks passed",
    passed: "Recorded checks passed", failed: "Check failed",
    "requires retesting": "Needs another test",
  }[status] ?? status;
}
