const DEVELOPMENT_STATUSES = new Set([
  "not started",
  "in progress",
  "partially implemented",
  "implemented",
  "blocked",
  "needs revision",
]);

const VERIFICATION_STATUSES = new Set([
  "not tested",
  "partially tested",
  "passed",
  "failed",
  "requires retesting",
]);

const REQUIREMENT_STATUSES = new Set([
  "TBD",
  "proposed",
  "awaiting confirmation",
  "confirmed",
  "needs revision",
]);

const SOURCE_APPROVAL_STATUSES = new Set([
  "approved",
  "working",
  "awaiting confirmation",
  "historical",
  "superseded",
]);

const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const COMPLETION_STATES = new Set(["not started", "in progress", "complete", "blocked"]);

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function pushMissing(errors, record, field, label) {
  if (!(field in record)) {
    errors.push(`${label} is missing required field '${field}'.`);
  }
}

function validateIds(records, collectionName, errors) {
  const seen = new Set();
  for (const [index, record] of records.entries()) {
    const label = `${collectionName}[${index}]`;
    if (!isObject(record)) {
      errors.push(`${label} must be an object.`);
      continue;
    }
    if (typeof record.id !== "string" || !ID_PATTERN.test(record.id)) {
      errors.push(`${label}.id must be a stable kebab-case identifier.`);
      continue;
    }
    if (seen.has(record.id)) {
      errors.push(`${collectionName} contains duplicate id '${record.id}'.`);
    }
    seen.add(record.id);
  }
  return seen;
}

function validateReferences(values, validIds, label, errors) {
  if (!Array.isArray(values)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  const seen = new Set();
  for (const value of values) {
    if (typeof value !== "string" || !validIds.has(value)) {
      errors.push(`${label} references unknown id '${String(value)}'.`);
    }
    if (seen.has(value)) {
      errors.push(`${label} contains duplicate reference '${String(value)}'.`);
    }
    seen.add(value);
  }
}

function validateStatus(value, allowed, label, errors) {
  if (!allowed.has(value)) {
    errors.push(`${label} has unsupported value '${String(value)}'.`);
  }
}


function validateSubtaskEvidence(evidence, label, errors) {
  if (!isObject(evidence)) {
    errors.push(`${label} must be an object.`);
    return;
  }
  for (const field of Object.keys(evidence)) {
    if (!["verificationScope", "result", "evidenceRefs", "lastMeaningfulUpdate"].includes(field)) {
      errors.push(`${label} has unsupported field '${field}'.`);
    }
  }
  for (const field of ["verificationScope", "result"]) {
    if (typeof evidence[field] !== "string" || !evidence[field].trim()) {
      errors.push(`${label}.${field} must be a non-empty string.`);
    }
  }
  if (!Array.isArray(evidence.evidenceRefs) || !evidence.evidenceRefs.length ||
      evidence.evidenceRefs.some((ref) => typeof ref !== "string" || !ref.trim()) ||
      new Set(evidence.evidenceRefs).size !== evidence.evidenceRefs.length) {
    errors.push(`${label}.evidenceRefs must contain unique non-empty strings.`);
  }
  if (typeof evidence.lastMeaningfulUpdate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(evidence.lastMeaningfulUpdate)) {
    errors.push(`${label}.lastMeaningfulUpdate must be a date (YYYY-MM-DD).`);
  }
}

function validateSubItems(subItems, label, checkpointIds, errors) {
  if (!Array.isArray(subItems)) {
    errors.push(`${label} must be an array.`);
    return;
  }
  for (const id of validateIds(subItems, label, errors)) {
    if (checkpointIds.has(id)) {
      errors.push(`${label} contains duplicate checkpoint id '${id}'.`);
    }
    checkpointIds.add(id);
  }
  for (const [index, item] of subItems.entries()) {
    if (!isObject(item)) continue;
    const entry = `${label}[${index}]`;
    if (typeof item.label !== "string" || !item.label.trim()) {
      errors.push(`${entry}.label must be a non-empty string.`);
    }
    if (item.countsTowardProgress !== undefined && typeof item.countsTowardProgress !== "boolean") {
      errors.push(`${entry}.countsTowardProgress must be a boolean.`);
    }
    validateStatus(item.status, COMPLETION_STATES, `${entry}.status`, errors);
    if (item.manualEvidence !== undefined) validateSubtaskEvidence(item.manualEvidence, `${entry}.manualEvidence`, errors);
    for (const field of Object.keys(item)) {
      if (!["id", "label", "status", "countsTowardProgress", "manualEvidence"].includes(field)) {
        errors.push(`${entry} has unsupported field '${field}'.`);
      }
    }
  }
}

export function unresolvedRequirement(requirement) {
  return requirement.requirementStatus !== "confirmed";
}

export function requirementBlocks(requirement) {
  return Boolean(requirement.essential && unresolvedRequirement(requirement));
}

export function validateTracker(data) {
  const errors = [];
  const warnings = [];

  if (!isObject(data)) {
    return { valid: false, errors: ["Tracker root must be an object."], warnings };
  }
  if (!["1.0.0", "1.1.0"].includes(data.schemaVersion)) {
    errors.push("schemaVersion must be '1.0.0' or '1.1.0'.");
  }
  if (!isObject(data.project)) {
    errors.push("project must be an object.");
  }

  const nodes = asArray(data.nodes);
  const edges = asArray(data.edges);
  const requirements = asArray(data.requirements);
  const sources = asArray(data.sources);
  const milestones = asArray(data.milestones);

  for (const collectionName of ["nodes", "edges", "requirements", "sources", "milestones"]) {
    if (!Array.isArray(data[collectionName])) {
      errors.push(`${collectionName} must be an array.`);
    }
  }

  const nodeIds = validateIds(nodes, "nodes", errors);
  const edgeIds = validateIds(edges, "edges", errors);
  const requirementIds = validateIds(requirements, "requirements", errors);
  const sourceIds = validateIds(sources, "sources", errors);
  const milestoneIds = validateIds(milestones, "milestones", errors);

  const approvedSourceIds = new Set(
    sources.filter((source) => source.approvalStatus === "approved").map((source) => source.id),
  );

  for (const node of nodes.filter(isObject)) {
    const label = `node '${node.id ?? "?"}'`;
    for (const field of [
      "name",
      "responsibility",
      "intendedBehavior",
      "developmentStatus",
      "verificationStatus",
      "verificationScope",
      "implementationSummary",
      "knownGaps",
      "linkedRequirementIds",
      "sourceRefs",
      "sourcePaths",
      "nextAction",
      "lastMeaningfulUpdate",
    ]) pushMissing(errors, node, field, label);
    validateStatus(node.developmentStatus, DEVELOPMENT_STATUSES, `${label}.developmentStatus`, errors);
    validateStatus(node.verificationStatus, VERIFICATION_STATUSES, `${label}.verificationStatus`, errors);
    validateReferences(node.linkedRequirementIds, requirementIds, `${label}.linkedRequirementIds`, errors);
    validateReferences(node.sourceRefs, sourceIds, `${label}.sourceRefs`, errors);
    if (node.progress !== undefined) {
      if (!isObject(node.progress)) {
        errors.push(`${label}.progress must be an object.`);
      } else {
        validateStatus(node.progress.scope, new Set(["v1", "later", "undecided"]), `${label}.progress.scope`, errors);
        validateReferences(node.progress.milestoneIds, milestoneIds, `${label}.progress.milestoneIds`, errors);
        if (node.progress.groups !== undefined) {
          const groups = node.progress.groups;
          const where = `${label}.progress.groups`;
          const ids = new Set();
          const assigned = new Set();
          const available = new Set(asArray(node.progress.milestoneIds));
          if (!Array.isArray(groups)) errors.push(`${where} must be an array.`);
          else for (const [index, group] of groups.entries()) {
            const location = `${where}[${index}]`;
            if (!isObject(group)) { errors.push(`${location} must be an object.`); continue; }
            if (Object.keys(group).some((key) => !["id", "label", "milestoneIds"].includes(key))) errors.push(`${location} has unsupported fields.`);
            if (typeof group.id !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(group.id) || ids.has(group.id)) errors.push(`${location}.id must be a unique lowercase identifier.`);
            ids.add(group.id);
            if (typeof group.label !== "string" || !group.label.trim()) errors.push(`${location}.label must be nonempty.`);
            if (!Array.isArray(group.milestoneIds) || !group.milestoneIds.length) errors.push(`${location}.milestoneIds must be a nonempty array.`);
            for (const id of asArray(group.milestoneIds)) {
              if (!available.has(id) || assigned.has(id)) errors.push(`${location} references an unknown or already grouped checkpoint '${id}'.`);
              assigned.add(id);
            }
          }
        }
        for (const id of asArray(node.progress.milestoneIds)) {
          const milestone = milestones.find((item) => item?.id === id);
          if (milestone && !asArray(milestone.associatedNodeIds).includes(node.id)) {
            errors.push(`${label}.progress references milestone '${id}' belonging to other blocks.`);
          }
        }
      }
    }
    if (["partially implemented", "implemented"].includes(node.developmentStatus) && !node.implementationSummary?.trim()) {
      errors.push(`${label} needs an implementationSummary for development status '${node.developmentStatus}'.`);
    }
    if (["partially tested", "passed", "failed", "requires retesting"].includes(node.verificationStatus) && !node.verificationScope?.trim()) {
      errors.push(`${label} needs a verificationScope for verification status '${node.verificationStatus}'.`);
    }
  }

  for (const edge of edges.filter(isObject)) {
    const label = `edge '${edge.id ?? "?"}'`;
    for (const field of [
      "sourceId",
      "destinationId",
      "direction",
      "purpose",
      "interfaceType",
      "dataDescription",
      "linkedRequirementIds",
      "developmentStatus",
      "verificationStatus",
      "verificationScope",
      "implementationSummary",
      "unresolved",
      "sourceRefs",
      "nextAction",
      "lastMeaningfulUpdate",
    ]) pushMissing(errors, edge, field, label);
    if (!nodeIds.has(edge.sourceId)) errors.push(`${label}.sourceId references unknown node '${edge.sourceId}'.`);
    if (!nodeIds.has(edge.destinationId)) errors.push(`${label}.destinationId references unknown node '${edge.destinationId}'.`);
    if (edge.sourceId === edge.destinationId) warnings.push(`${label} connects a node to itself.`);
    if (!new Set(["one-way", "two-way"]).has(edge.direction)) errors.push(`${label}.direction must be one-way or two-way.`);
    if (edge.relationship !== undefined && !["sequence", "hierarchy"].includes(edge.relationship)) {
      errors.push(`${label}.relationship must be sequence or hierarchy, or be omitted.`);
    }
    validateStatus(edge.developmentStatus, DEVELOPMENT_STATUSES, `${label}.developmentStatus`, errors);
    validateStatus(edge.verificationStatus, VERIFICATION_STATUSES, `${label}.verificationStatus`, errors);
    validateReferences(edge.linkedRequirementIds, requirementIds, `${label}.linkedRequirementIds`, errors);
    validateReferences(edge.sourceRefs, sourceIds, `${label}.sourceRefs`, errors);
    if (["partially tested", "passed", "failed", "requires retesting"].includes(edge.verificationStatus) && !edge.verificationScope?.trim()) {
      errors.push(`${label} needs a verificationScope for verification status '${edge.verificationStatus}'.`);
    }
  }

  for (const requirement of requirements.filter(isObject)) {
    const label = `requirement '${requirement.id ?? "?"}'`;
    for (const field of [
      "description",
      "category",
      "requirementStatus",
      "value",
      "units",
      "sourceIds",
      "affectedNodeIds",
      "affectedEdgeIds",
      "essential",
      "unresolvedQuestion",
      "nextAction",
      "approval",
      "lastMeaningfulUpdate",
    ]) pushMissing(errors, requirement, field, label);
    validateStatus(requirement.requirementStatus, REQUIREMENT_STATUSES, `${label}.requirementStatus`, errors);
    validateReferences(requirement.sourceIds, sourceIds, `${label}.sourceIds`, errors);
    validateReferences(requirement.affectedNodeIds, nodeIds, `${label}.affectedNodeIds`, errors);
    validateReferences(requirement.affectedEdgeIds, edgeIds, `${label}.affectedEdgeIds`, errors);
    if (typeof requirement.essential !== "boolean") errors.push(`${label}.essential must be boolean.`);
    if (requirement.requirementStatus === "confirmed") {
      if (!requirement.sourceIds?.length) errors.push(`${label} is confirmed but has no evidence source.`);
      if (!requirement.sourceIds?.some((id) => approvedSourceIds.has(id))) {
        errors.push(`${label} is confirmed but has no approved evidence source.`);
      }
      if (!isObject(requirement.approval) || requirement.approval.status !== "approved" || !requirement.approval.approvedBy?.trim()) {
        errors.push(`${label} is confirmed without deliberate approval metadata.`);
      }
    }
    if (requirementBlocks(requirement) && !requirement.unresolvedQuestion?.trim()) {
      errors.push(`${label} blocks dependent work but has no unresolvedQuestion.`);
    }
  }

  for (const source of sources.filter(isObject)) {
    const label = `source '${source.id ?? "?"}'`;
    for (const field of [
      "path",
      "revision",
      "date",
      "locator",
      "evidenceSummary",
      "approvalStatus",
      "supersedesSourceId",
      "currentTarget",
      "lastReviewed",
    ]) pushMissing(errors, source, field, label);
    validateStatus(source.approvalStatus, SOURCE_APPROVAL_STATUSES, `${label}.approvalStatus`, errors);
    if (source.supersedesSourceId !== null && !sourceIds.has(source.supersedesSourceId)) {
      errors.push(`${label}.supersedesSourceId references unknown source '${source.supersedesSourceId}'.`);
    }
    if (typeof source.currentTarget !== "boolean") errors.push(`${label}.currentTarget must be boolean.`);
  }

  const checkpointIds = new Set(milestoneIds);
  for (const milestone of milestones.filter(isObject)) {
    const label = `milestone '${milestone.id ?? "?"}'`;
    validateStatus(milestone.completionState, COMPLETION_STATES, `${label}.completionState`, errors);
    if (milestone.subItems !== undefined) {
      validateSubItems(milestone.subItems, `${label}.subItems`, checkpointIds, errors);
    }
    validateReferences(milestone.associatedNodeIds, nodeIds, `${label}.associatedNodeIds`, errors);
    validateReferences(milestone.associatedEdgeIds, edgeIds, `${label}.associatedEdgeIds`, errors);
    validateStatus(milestone.verificationStatus, VERIFICATION_STATUSES, `${label}.verificationStatus`, errors);
    if (milestone.verificationStatus === "passed" && !milestone.evidenceRefs?.length) {
      errors.push(`${label} is passed but has no evidenceRefs.`);
    }
    if (milestone.verificationStatus === "passed" && !milestone.verificationScope?.trim()) {
      errors.push(`${label} is passed but has no verificationScope.`);
    }
  }

  if (!isObject(data.layout) || !isObject(data.layout.nodes)) {
    errors.push("layout.nodes must be an object keyed by node id.");
  } else {
    for (const nodeId of nodeIds) {
      const position = data.layout.nodes[nodeId];
      if (!isObject(position) || !Number.isFinite(position.x) || !Number.isFinite(position.y)) {
        errors.push(`layout.nodes is missing a numeric x/y position for '${nodeId}'.`);
      }
    }
    for (const nodeId of Object.keys(data.layout.nodes)) {
      if (!nodeIds.has(nodeId)) errors.push(`layout.nodes contains unknown node '${nodeId}'.`);
    }
  }

  const legend = data.layout?.legend;
  if (legend !== undefined && (!isObject(legend) || !Number.isFinite(legend.x) || !Number.isFinite(legend.y) || legend.x < 0 || legend.y < 0
    || Object.keys(legend).some((key) => key !== "x" && key !== "y"))) {
    errors.push("layout.legend must have finite non-negative numeric x/y coordinates.");
  }

  const groups = data.layout?.groups;
  if (groups !== undefined) {
    if (!isObject(groups)) {
      errors.push("layout.groups must be an object keyed by group id.");
    } else {
      const members = new Set();
      for (const [id, group] of Object.entries(groups)) {
        const label = `layout.groups['${id}']`;
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(id)) errors.push(`${label} needs a stable id.`);
        if (!isObject(group)) { errors.push(`${label} must be an object.`); continue; }
        if (typeof group.label !== "string" || !group.label.trim()) errors.push(`${label}.label is required.`);
        if (![group.x, group.y, group.width, group.height, group.x + group.width, group.y + group.height].every(Number.isFinite)
          || group.x < 0 || group.y < 0 || group.width <= 0 || group.height <= 0) {
          errors.push(`${label} needs finite x/y and positive width/height.`);
        }
        validateReferences(group.nodeIds, nodeIds, `${label}.nodeIds`, errors);
        for (const nodeId of asArray(group.nodeIds)) {
          if (members.has(nodeId)) errors.push(`Block '${nodeId}' belongs to more than one diagram group.`);
          members.add(nodeId);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

export const statusOptions = {
  development: [...DEVELOPMENT_STATUSES],
  verification: [...VERIFICATION_STATUSES],
  requirement: [...REQUIREMENT_STATUSES],
};
