export function simulateHardwareImpact(tracker, scenario) {
  const result = structuredClone(tracker);
  for (const precondition of scenario.syntheticPreconditions ?? []) {
    const collection = precondition.recordType === "node" ? result.nodes : result.edges;
    const record = collection.find((item) => item.id === precondition.id);
    if (record) Object.assign(record, precondition.values);
  }
  const requirementIds = new Set(scenario.affectedRequirementIds ?? []);
  const nodeIds = new Set(scenario.affectedNodeIds ?? []);
  const edgeIds = new Set(scenario.affectedEdgeIds ?? []);

  for (const requirement of result.requirements) {
    if (requirementIds.has(requirement.id)) {
      requirement.requirementStatus = "needs revision";
      requirement.approval = { status: "pending", approvedBy: null, approvedOn: null };
      requirement.unresolvedQuestion = scenario.unresolvedQuestion;
      requirement.nextAction = scenario.nextAction;
    }
  }

  for (const node of result.nodes) {
    if (nodeIds.has(node.id) && node.verificationStatus !== "not tested") {
      node.verificationStatus = "requires retesting";
      node.verificationScope = `${node.verificationScope} Prior evidence is retained but applies to the earlier hardware configuration.`.trim();
    }
  }

  for (const edge of result.edges) {
    if (edgeIds.has(edge.id) && edge.verificationStatus !== "not tested") {
      edge.verificationStatus = "requires retesting";
      edge.verificationScope = `${edge.verificationScope} Prior evidence is retained but applies to the earlier hardware configuration.`.trim();
    }
  }

  return result;
}
