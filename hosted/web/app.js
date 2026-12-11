import { blockProgress, groupProgress, overallProgress, progressLabel, checkpointComplete, checkpointSubItemProgress, editCheckpointSubItem, completeCheckpoint, reopenCheckpoint, developmentLabel, verificationLabel } from "./lib/progress.mjs";

const svg = document.querySelector("#graph");
const detail = document.querySelector("#detail");
const saveButton = document.querySelector("#save");
const saveState = document.querySelector("#save-state");
const notice = document.querySelector("#notice");
const checkpointDialog = document.querySelector("#checkpoint-dialog");
const checkpointForm = document.querySelector("#checkpoint-form");
let editingCheckpointId = null;
const subtaskDialog = document.querySelector("#subtask-dialog");
const subtaskForm = document.querySelector("#subtask-form");
let editingSubtask = null;

const NODE_WIDTH = 200;
const NODE_HEIGHT = 108;
const LEGEND_WIDTH = 260;
const LEGEND_HEIGHT = 72;
const RELATIONSHIPS = { sequence: "Design sequence", hierarchy: "Hierarchy" };
const SVG_NS = "http://www.w3.org/2000/svg";
const developmentStatuses = ["not started", "in progress", "partially implemented", "implemented", "blocked", "needs revision"];
const verificationStatuses = ["not tested", "partially tested", "passed", "failed", "requires retesting"];
const requirementStatuses = ["TBD", "proposed", "awaiting confirmation", "confirmed", "needs revision"];

const state = {
  data: null,
  revision: null,
  selected: null,
  dirty: false,
  stale: false,
  drag: null,
  legendDrag: null,
  pan: null,
  zoom: null,
  scale: 1,
  history: [],
  openSection: null,
  lastRendered: null,
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function listFromInput(value) {
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}

function optionList(options, selected) {
  return options.map((value) => `<option value="${escapeHtml(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(developmentLabel(verificationLabel(value)))}</option>`).join("");
}

function uniqueId(prefix, collection) {
  const ids = new Set(collection.map((record) => record.id));
  let index = 1;
  while (ids.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

function markDirty(message = "Unsaved changes") {
  state.dirty = true;
  saveButton.disabled = state.stale;
  setSaveState(state.stale ? "File changed on disk. Reload and reconcile before saving." : message, state.stale ? "error" : "dirty");
}

function setSaveState(message, className = "") {
  saveState.textContent = message;
  saveState.className = `save-state ${className}`.trim();
}

function setNotice(message = "") {
  notice.textContent = message;
  notice.hidden = !message;
}

function recordById(collection, id) {
  return state.data[collection].find((record) => record.id === id);
}

function linkedRequirements(record) {
  return (record.linkedRequirementIds ?? []).map((id) => recordById("requirements", id)).filter(Boolean);
}

function requirementBlocks(requirement) {
  return requirement.essential && requirement.requirementStatus !== "confirmed";
}

function blockersForNode(nodeId) {
  return state.data.requirements.filter((requirement) => requirement.affectedNodeIds.includes(nodeId) && requirementBlocks(requirement));
}

function statusClass(record) {
  if (["failed", "requires retesting"].includes(record.verificationStatus) || record.developmentStatus === "blocked" || record.developmentStatus === "needs revision") return "blocked";
  if (record.verificationStatus === "passed") return "passed";
  if (["in progress", "partially implemented", "implemented"].includes(record.developmentStatus) || record.verificationStatus === "partially tested") return "partial";
  return "idle";
}

function statusBadge(record) {
  const kind = statusClass(record);
  return `<span class="status-badge badge-${kind}">${escapeHtml(developmentLabel(record.developmentStatus))}</span>
    <span class="status-badge badge-${kind}">${escapeHtml(verificationLabel(record.verificationStatus))}</span>`;
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function groupEntries() {
  return Object.entries(state.data?.layout?.groups ?? {});
}

function groupFor(nodeId) {
  return groupEntries().find(([, group]) => group.nodeIds.includes(nodeId));
}

function groupedInformation(node) {
  return groupEntries().length > 0 && !node.progress;
}

function groupOptions(nodeId) {
  const current = groupFor(nodeId)?.[0] ?? "";
  return groupEntries().map(([id, group]) => `<option value="${escapeHtml(id)}" ${id === current ? "selected" : ""}>${escapeHtml(group.label)}</option>`).join("");
}

function groupPosition(group, nodeId) {
  const minX = group.x + 14, minY = group.y + 38;
  const maxX = group.x + group.width - NODE_WIDTH - 14, maxY = group.y + group.height - NODE_HEIGHT - 14;
  if (maxX < minX || maxY < minY) return null;
  const occupants = group.nodeIds.filter((id) => id !== nodeId).map((id) => state.data.layout.nodes[id]);
  for (let y = minY; y <= maxY; y += NODE_HEIGHT + 16) {
    for (let x = minX; x <= maxX; x += NODE_WIDTH + 16) {
      if (occupants.every((p) => Math.abs(p.x - x) >= NODE_WIDTH + 8 || Math.abs(p.y - y) >= NODE_HEIGHT + 8)) return { x, y };
    }
  }
  return null;
}

function planGroupEdit(nodeId, requestedGroup, newLabel) {
  const groups = state.data.layout.groups ?? {};
  const current = groupFor(nodeId)?.[0] ?? "";
  if (newLabel) {
    let index = 1;
    while (Object.hasOwn(groups, `group-${index}`)) index += 1;
    const id = `group-${index}`;
    const { width } = graphBounds();
    const group = { label: newLabel, x: width + 14, y: 20, width: 466, height: 290, nodeIds: [nodeId] };
    return { id, group, current, position: groupPosition(group, nodeId) };
  }
  if (requestedGroup === current) return null;
  if (!requestedGroup) return { id: "", current };
  if (!Object.hasOwn(groups, requestedGroup)) throw new Error("Choose an existing group.");
  const position = groupPosition(groups[requestedGroup], nodeId);
  if (!position) throw new Error("No free block position in that group. Choose another group or create a new one.");
  return { id: requestedGroup, current, position };
}

function applyGroupEdit(nodeId, plan) {
  if (!plan) return;
  const groups = state.data.layout.groups ??= {};
  if (plan.current) groups[plan.current].nodeIds = groups[plan.current].nodeIds.filter((id) => id !== nodeId);
  if (plan.group) groups[plan.id] = plan.group;
  else if (plan.id) groups[plan.id].nodeIds.push(nodeId);
  if (plan.position) state.data.layout.nodes[nodeId] = plan.position;
}

function renderOverall() {
  if (!state.data) return;
  const progress = overallProgress(state.data);
  const grouped = groupEntries().length > 0;
  const label = progress.percent === null ? (grouped && !progress.total ? "None yet" : "Plan needed") : `${progress.percent}%`;
  const heading = grouped ? "Tracked checklists" : "Overall project";
  const decisions = state.data.requirements.filter(requirementBlocks).length;
  const awaiting = state.data.sources.filter((source) => source.approvalStatus === "awaiting confirmation").length;
  const container = document.querySelector("#overall-progress");
  const wasOpen = container.querySelector(".popover")?.open;
  container.innerHTML = `
    <div class="overall-top"><span class="overall-label">${heading}</span><strong>${label}</strong>
      <span class="progress-caption">${progress.complete} of ${progress.total} checkpoints · ${plural(progress.included.length, "block")}</span></div>
    <progress class="${progress.percent === 100 ? "complete" : ""}" max="100" value="${progress.percent ?? 0}" aria-label="${heading} checkpoints completed" aria-valuetext="${label}; ${progress.complete} of ${progress.total} planned checkpoints complete"></progress>
    <div class="chips">
      ${decisions ? `<button type="button" class="chip warn" data-open-section="decisions">⚑ ${plural(decisions, "open decision")}</button>` : ""}
      ${awaiting ? `<button type="button" class="chip" data-open-section="evidence">${awaiting} awaiting review</button>` : ""}
      <details class="popover progress-explanation" ${wasOpen ? "open" : ""}><summary>How this is counted</summary><div class="popover-body">
        <p>A checkpoint counts only when it is finished and its recorded checks have passed. Each checkpoint counts once, even if shared by several blocks. Partial work earns no guessed credit.</p>
        <p>This measures the current plan, not time remaining or how much code is written. Laptop checks and board checks are separate steps. Adding work changes the total.</p>
        ${progress.unplanned.length ? `<p class="warning-box">Plan needed: ${progress.unplanned.map((n) => escapeHtml(n.name)).join(", ")}.</p>` : ""}
        <p>Outside this total: ${progress.excluded.filter((n) => !groupedInformation(n)).map((n) => `${escapeHtml(n.name)} — ${progressLabel(blockProgress(state.data, n))}`).join("; ") || "none"}.</p>
      </div></details>
    </div>`;
  container.querySelectorAll("[data-open-section]").forEach((button) => {
    button.addEventListener("click", () => {
      const section = button.dataset.openSection;
      state.selected = null;
      state.openSection = section;
      renderAll();
      detail.querySelector(`[data-section="${section}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  });
}

function checkpointState(m, subItems) {
  if (subItems?.total) return subItems.complete === subItems.total
    ? ["complete", "✓", "Done"] : ["pending", "", "Sub-items incomplete"];
  if (checkpointComplete(m)) return ["complete", "✓", "Done"];
  if (m.verificationStatus === "requires retesting") return ["retest", "↻", "Needs retest"];
  if (m.verificationStatus === "failed") return ["failed", "!", "Failed"];
  return ["pending", "", "To do"];
}

const subtaskIndicators = {
  "not started": ["empty", ""],
  "in progress": ["mixed", "−"],
  complete: ["checked", "✓"],
  blocked: ["blocked", "!"],
};

function checkpointSubItems(milestone) {
  return `<ul class="checkpoint-sub-items">${milestone.subItems.map((item) => {
    const label = escapeHtml(item.label);
    const status = escapeHtml(item.status);
    if (item.countsTowardProgress === false) {
      return `<li class="subtask-info"><span>${label}</span><strong>Info · ${status}</strong></li>`;
    }
    const [kind, symbol] = subtaskIndicators[item.status] ?? subtaskIndicators["not started"];
    const evidence = item.manualEvidence;
    return `<li class="subtask-row"><button type="button" class="subtask-edit" data-parent-checkpoint="${escapeHtml(milestone.id)}"
      data-subtask="${escapeHtml(item.id)}" aria-haspopup="dialog" aria-label="Edit subtask: ${label} (status: ${status})">
      <span class="subtask-indicator ${kind}" aria-hidden="true">${symbol}</span><span>${label}</span><strong>${status}</strong></button>
      ${evidence ? `<details class="subtask-record" data-checklist-disclosure="subtask-evidence:${escapeHtml(item.id)}"><summary>Recorded evidence</summary>
        <p><strong>Scope:</strong> ${escapeHtml(evidence.verificationScope)}</p>
        <p><strong>Result:</strong> ${escapeHtml(evidence.result)}</p>
        <p class="evidence-path"><strong>References:</strong> ${evidence.evidenceRefs.map(escapeHtml).join(", ")}</p>
      </details>` : ""}</li>`;
  }).join("")}</ul>`;
}

function groupedCheckpointList(progress, groups) {
  if (!groups?.length) return checkpointList(progress);
  const used = new Set();
  const grouped = groups.map((group) => {
    const ids = new Set(group.milestoneIds);
    const milestones = progress.milestones.filter((item) => ids.has(item.id) && !used.has(item.id));
    if (!milestones.length) return "";
    milestones.forEach((item) => used.add(item.id));
    const done = milestones.filter(checkpointComplete).length;
    const label = escapeHtml(group.label);
    return `<details class="checkpoint-group" data-checklist-disclosure="group:${escapeHtml(group.id)}"><summary><span class="checkpoint-group-label">${label}</span>
      <span class="count">${done} of ${milestones.length} done</span>
      <progress value="${done}" max="${milestones.length}" aria-label="${label} progress"></progress></summary>
      ${checkpointList({ milestones })}</details>`;
  }).join("");
  const remaining = progress.milestones.filter((item) => !used.has(item.id));
  return grouped + (remaining.length ? checkpointList({ milestones: remaining }) : "");
}

function checkpointList(progress) {
  if (!progress.milestones.length) return '<p class="muted">No completion plan is defined yet.</p>';
  return `<ul class="checkpoint-list">${progress.milestones.map((m) => {
    const subItems = checkpointSubItemProgress(m);
    const [kind, , label] = checkpointState(m, subItems);
    return `
    <li class="${kind}${subItems ? " has-sub-items" : ""}">
      ${subItems ? "" : `<input class="checkpoint-toggle" type="checkbox" data-checkpoint="${escapeHtml(m.id)}" ${checkpointComplete(m) ? "checked" : ""}
        aria-label="${escapeHtml(m.name)}: complete and passed" title="${checkpointComplete(m) ? "Uncheck to reopen; previous evidence is kept" : "Record a result and mark complete"}">`}
      <details${subItems ? ` class="checkpoint-branch" data-checklist-disclosure="row:${escapeHtml(m.id)}"` : ""}><summary>${escapeHtml(m.name)} <span class="checkpoint-status">${subItems?.total ? `${subItems.complete}/${subItems.total} done · ` : subItems ? "Details · " : ""}${label}</span></summary>
        ${subItems ? checkpointSubItems(m) : ""}<p>${escapeHtml(m.expectedOutcome)}</p>
        ${m.verificationScope ? `<p><strong>Scope:</strong> ${escapeHtml(m.verificationScope)}</p>` : ""}
        ${m.result ? `<p class="checkpoint-result"><strong>Result:</strong> ${escapeHtml(m.result)}</p>` : ""}
        ${m.evidenceRefs.length ? `<p class="evidence-path">Evidence: ${m.evidenceRefs.map(escapeHtml).join(", ")}</p>` : ""}
      </details>
    </li>`;
  }).join("")}</ul>`;
}

function connectionCards(nodeId) {
  const edges = state.data.edges.filter((edge) => edge.sourceId === nodeId || edge.destinationId === nodeId);
  if (!edges.length) return '<p class="muted">No connections.</p>';
  return `<div class="linked-list">${edges.map((edge) => {
    const outgoing = edge.sourceId === nodeId;
    const other = recordById("nodes", outgoing ? edge.destinationId : edge.sourceId);
    const arrow = edge.direction === "two-way" ? "⇄" : outgoing ? "→" : "←";
    return `<div class="linked-card">
      <button type="button" data-select-edge="${escapeHtml(edge.id)}"><span class="dir" aria-hidden="true">${arrow}</span>${escapeHtml(other?.name ?? "Unknown block")}</button>
      <p>${escapeHtml(edge.purpose)}</p>
    </div>`;
  }).join("")}</div>`;
}

function blockSummary(node) {
  const progress = blockProgress(state.data, node);
  const blockers = blockersForNode(node.id);
  const connections = state.data.edges.filter((edge) => edge.sourceId === node.id || edge.destinationId === node.id).length;
  const done = progress.milestones.filter(checkpointComplete).length;
  const informational = groupedInformation(node);
  const section = groupFor(node.id)?.[1].label;
  return `<h2 id="detail-title">${escapeHtml(node.name)}</h2>
    <p class="block-purpose">${escapeHtml(node.responsibility)}</p>
    ${section ? `<p class="muted block-group-detail">Group: ${escapeHtml(section)}</p>` : ""}
    ${informational ? "" : `<div class="block-progress"><strong>${progressLabel(progress)}</strong><span>${progress.percent === null ? (progress.scope === "v1" ? "Define the completion checklist first" : "Not included in the V1 total") : `${progress.complete} of ${progress.total} checkpoints complete`}</span></div>`}
    ${progress.scope === "v1" ? `<progress class="${progress.percent === 100 ? "complete" : ""}" value="${progress.percent ?? 0}" max="100" aria-label="${escapeHtml(node.name)} checkpoints completed"></progress>` : ""}
    <div style="margin-top:10px">${statusBadge(node)}</div>
    <div class="next-step"><h3>Next step</h3><p>${escapeHtml(node.nextAction)}</p></div>
    ${blockers.length ? `<p class="decision-note">⚑ ${plural(blockers.length, "open decision")} may hold up related work. Independent code can still proceed.</p>` : ""}
    ${informational ? "" : `<details class="section-details" open><summary>Completion checklist <span class="count">${done}/${progress.milestones.length}</span></summary><p class="muted checklist-help">Tick to record a passed check. Untick to reopen it. Save to keep changes.</p>${groupedCheckpointList(progress, node.progress?.groups)}</details>`}
    ${blockers.length ? `<details class="section-details" open><summary>Open decisions <span class="count">${blockers.length}</span></summary>${linkedCards(blockers)}</details>` : ""}
    <details class="section-details"><summary>Connections <span class="count">${connections}</span></summary>${connectionCards(node.id)}</details>`;
}

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2;

function contentBounds() {
  const positions = Object.values(state.data?.layout.nodes ?? {});
  const groups = groupEntries().map(([, group]) => group);
  return {
    width: Math.max(600, ...positions.map((p) => p.x + NODE_WIDTH + 30), ...groups.map((g) => g.x + g.width + 30)),
    height: Math.max(400, ...positions.map((p) => p.y + NODE_HEIGHT + 30), ...groups.map((g) => g.y + g.height + 30)),
  };
}

function relationshipKinds() {
  const known = new Set(state.data?.edges.map((edge) => edge.relationship) ?? []);
  return Object.keys(RELATIONSHIPS).filter((kind) => known.has(kind));
}

function legendPosition() {
  const { width } = contentBounds();
  return state.data.layout.legend ?? { x: width + 12, y: 12 };
}

function graphBounds() {
  const bounds = contentBounds();
  if (!relationshipKinds().length) return bounds;
  const p = legendPosition();
  return { width: Math.max(bounds.width, p.x + LEGEND_WIDTH + 30), height: Math.max(bounds.height, p.y + LEGEND_HEIGHT + 30) };
}

function sizeGraph() {
  if (!state.data) return;
  const { width, height } = graphBounds();
  const scroller = svg.parentElement;
  const fitScale = Math.max(MIN_ZOOM, Math.min(1, (scroller.clientWidth - 4) / width, (scroller.clientHeight - 4) / height));
  state.scale = state.zoom ?? fitScale;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", Math.round(width * state.scale));
  svg.setAttribute("height", Math.round(height * state.scale));
  svg.style.width = `${width * state.scale}px`;
  svg.style.height = `${height * state.scale}px`;
  document.querySelector("#fit-graph").classList.toggle("active", state.zoom === null);
  document.querySelector("#actual-size").classList.toggle("active", state.zoom === 1);
  document.querySelector("#actual-size").textContent = state.zoom === null || state.zoom === 1 ? "100%" : `${Math.round(state.scale * 100)}%`;
}

function setZoom(next, anchor, previousAnchor = anchor) {
  if (!state.data) return;
  const scroller = svg.parentElement;
  const viewport = scroller.getBoundingClientRect();
  const center = { clientX: viewport.left + scroller.clientWidth / 2, clientY: viewport.top + scroller.clientHeight / 2 };
  const from = previousAnchor ?? center;
  const to = anchor ?? center;
  const before = svg.getBoundingClientRect();
  const contentX = (from.clientX - before.left) / state.scale;
  const contentY = (from.clientY - before.top) / state.scale;
  state.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
  sizeGraph();
  const after = svg.getBoundingClientRect();
  scroller.scrollLeft += after.left + contentX * state.scale - to.clientX;
  scroller.scrollTop += after.top + contentY * state.scale - to.clientY;
}

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function centerOf(nodeId) {
  const position = state.data.layout.nodes[nodeId];
  return { x: position.x + NODE_WIDTH / 2, y: position.y + NODE_HEIGHT / 2 };
}

const SIDE_NORMALS = { right: [1, 0], left: [-1, 0], bottom: [0, 1], top: [0, -1] };

// Choose the side of `fromId` that faces `toId`, weighting by box proportions.
function sideFacing(fromId, toId) {
  const a = centerOf(fromId);
  const b = centerOf(toId);
  const dx = (b.x - a.x) / NODE_WIDTH;
  const dy = (b.y - a.y) / NODE_HEIGHT;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

// Spread every arrow end that shares a block side so arrows never stack on one point.
function computePorts(edges) {
  const slots = new Map();
  for (const edge of edges) {
    for (const [end, self, other] of [["s", edge.sourceId, edge.destinationId], ["d", edge.destinationId, edge.sourceId]]) {
      const side = sideFacing(self, other);
      const key = `${self}|${side}`;
      if (!slots.has(key)) slots.set(key, []);
      slots.get(key).push({ edge, end, other: centerOf(other) });
    }
  }
  const ports = new Map();
  for (const [key, list] of slots) {
    const [nodeId, side] = key.split("|");
    const alongX = side === "top" || side === "bottom";
    list.sort((p, q) => (alongX ? p.other.x - q.other.x : p.other.y - q.other.y) || p.edge.id.localeCompare(q.edge.id));
    const position = state.data.layout.nodes[nodeId];
    const span = alongX ? NODE_WIDTH : NODE_HEIGHT;
    const margin = alongX ? 28 : 20;
    const [nx, ny] = SIDE_NORMALS[side];
    list.forEach((port, index) => {
      const offset = list.length === 1 ? span / 2 : margin + (index * (span - 2 * margin)) / (list.length - 1);
      const x = alongX ? position.x + offset : position.x + (side === "right" ? NODE_WIDTH : 0);
      const y = alongX ? position.y + (side === "bottom" ? NODE_HEIGHT : 0) : position.y + offset;
      ports.set(`${port.edge.id}:${port.end}`, { x: x + nx * 2, y: y + ny * 2, nx, ny });
    });
  }
  return ports;
}

function edgePath(edge, ports) {
  const s = ports.get(`${edge.id}:s`);
  const e = ports.get(`${edge.id}:d`);
  const distance = Math.hypot(e.x - s.x, e.y - s.y);
  const pull = Math.min(150, Math.max(28, distance * 0.42));
  const c1 = { x: s.x + s.nx * pull, y: s.y + s.ny * pull };
  const c2 = { x: e.x + e.nx * pull, y: e.y + e.ny * pull };
  return {
    d: `M ${s.x} ${s.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${e.x} ${e.y}`,
    labelX: 0.125 * s.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * e.x,
    labelY: 0.125 * s.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * e.y - 8,
  };
}

function nodeTone(node, progress) {
  if (["failed", "requires retesting"].includes(node.verificationStatus) || ["blocked", "needs revision"].includes(node.developmentStatus)) return "blocked";
  if (progress.percent === 100) return "passed";
  if (progress.complete > 0 || ["in progress", "partially implemented", "implemented"].includes(node.developmentStatus) || node.verificationStatus === "partially tested") return "partial";
  return "idle";
}

function inScope(nodeId) {
  const node = recordById("nodes", nodeId);
  return node && (node.progress?.scope === "v1" || groupedInformation(node));
}

function arrowMarker(id, kind) {
  const marker = svgElement("marker", { id, markerWidth: "11", markerHeight: "9", refX: "10", refY: "4.5", orient: "auto-start-reverse", markerUnits: "userSpaceOnUse" });
  marker.append(svgElement("path", { d: "M 0 0 L 11 4.5 L 0 9 z", class: `arrow-fill ${kind}` }));
  return marker;
}

function truncate(text, max) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function renderGraphGroups() {
  const layer = svgElement("g", { class: "graph-groups", "pointer-events": "none" });
  for (const [id, group] of groupEntries()) {
    const progress = groupProgress(state.data, group.nodeIds);
    const summary = progress.total === 0 ? "No checklist yet" : progress.percent === null ? "Checklist incomplete" : `${progress.percent}% · ${progress.complete}/${progress.total}`;
    const section = svgElement("g", { class: "graph-group", "data-group-id": id, role: "img", "aria-label": `${group.label}: ${summary}` });
    section.append(svgElement("rect", { x: group.x, y: group.y, width: group.width, height: group.height, rx: 12, class: "graph-group-box" }));
    const label = svgElement("text", { x: group.x + 16, y: group.y + 25, class: "graph-group-label" });
    const textEnd = group.x + group.width - 16;
    const barWidth = progress.percent !== null && group.width >= 316 ? Math.min(130, 0.26 * group.width) : 0;
    const summaryEnd = textEnd - (barWidth ? barWidth + 12 : 0);
    const caption = svgElement("text", { x: summaryEnd, y: group.y + 25, class: "graph-group-summary", "text-anchor": "end" });
    caption.textContent = summary;
    label.textContent = truncate(group.label, Math.max(4, Math.floor((summaryEnd - group.x - 30 - summary.length * 8) / 9)));
    section.append(label, caption);
    if (barWidth) {
      const barX = textEnd - barWidth;
      section.append(
        svgElement("rect", { x: barX, y: group.y + 15, width: barWidth, height: 10, rx: 5, class: "graph-group-track" }),
        svgElement("rect", { x: barX, y: group.y + 15, width: barWidth * progress.percent / 100, height: 10, rx: 5, class: "graph-group-fill" }),
      );
    }
    layer.append(section);
  }
  return layer;
}

function renderRelationshipLegend() {
  const kinds = relationshipKinds();
  if (!kinds.length) return null;
  const p = legendPosition();
  const legend = svgElement("g", {
    transform: `translate(${p.x} ${p.y})`, class: "graph-relationship-legend", tabindex: "0", role: "group",
    "aria-label": "Relationship legend. Solid: design sequence. Dashed: hierarchy. Drag or use the arrow keys to move, then save."
  });
  const box = svgElement("rect", { width: LEGEND_WIDTH, height: LEGEND_HEIGHT, rx: 9, class: "graph-legend-box" });
  const title = svgElement("title");
  title.textContent = "Drag or use arrow keys to move this legend. Save to keep the position.";
  const heading = svgElement("text", { x: 12, y: 19, class: "graph-legend-heading" });
  heading.textContent = "Relationships";
  legend.append(title, box, heading);
  for (const [i, kind] of kinds.entries()) {
    const y = 37 + i * 20;
    const sample = svgElement("path", { d: `M 13 ${y} H 60`, class: `graph-edge relation-${kind} legend-sample` });
    const label = svgElement("text", { x: 74, y: y + 4, class: "graph-legend-text" });
    label.textContent = RELATIONSHIPS[kind];
    legend.append(sample, label);
  }
  legend.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || state.legendDrag || state.drag || state.pan) return;
    event.preventDefault();
    event.stopPropagation();
    const point = svgPoint(event);
    state.legendDrag = { id: event.pointerId, old: { ...p }, dx: point.x - p.x, dy: point.y - p.y, x: p.x, y: p.y, moved: false, bounds: graphBounds() };
    svg.setPointerCapture(event.pointerId);
  });
  legend.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 40 : 10;
    const directions = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (!Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const [dx, dy] = directions[event.key];
    const position = clampLegend({ x: p.x + dx, y: p.y + dy }, graphBounds());
    if (position.x === p.x && position.y === p.y) return;
    state.data.layout.legend = position;
    markDirty("Legend moved — save to keep it");
    renderGraph();
    svg.querySelector(".graph-relationship-legend")?.focus({ preventScroll: true });
  });
  return legend;
}

function clampLegend(position, bounds) {
  return {
    x: Math.round(Math.max(0, Math.min(position.x, bounds.width - LEGEND_WIDTH))),
    y: Math.round(Math.max(0, Math.min(position.y, bounds.height - LEGEND_HEIGHT))),
  };
}

function renderGraph() {
  if (!state.data) return;
  sizeGraph();
  svg.replaceChildren();
  const defs = svgElement("defs");
  const clip = svgElement("clipPath", { id: "node-clip" });
  clip.append(svgElement("rect", { width: NODE_WIDTH, height: NODE_HEIGHT, rx: 10 }));
  defs.append(arrowMarker("arrow", ""), arrowMarker("arrow-related", "related"), arrowMarker("arrow-selected", "selected"), clip);
  for (const kind of relationshipKinds()) defs.append(arrowMarker(`arrow-${kind}`, `relation-${kind}`));
  svg.append(defs);
  if (groupEntries().length) svg.append(renderGraphGroups());

  const edges = state.data.edges.filter((edge) => state.data.layout.nodes[edge.sourceId] && state.data.layout.nodes[edge.destinationId]);
  const ports = computePorts(edges);
  const edgeLayer = svgElement("g", { class: "edge-layer" });
  const labelLayer = svgElement("g", { class: "label-layer" });
  for (const edge of edges) {
    const geometry = edgePath(edge, ports);
    const relationship = Object.hasOwn(RELATIONSHIPS, edge.relationship) ? edge.relationship : "";
    const semanticLabel = relationship ? RELATIONSHIPS[relationship] : "Connection";
    const selected = state.selected?.type === "edge" && state.selected.id === edge.id;
    const outOfScope = !inScope(edge.sourceId) || !inScope(edge.destinationId);
    const path = svgElement("path", {
      d: geometry.d,
      class: `graph-edge ${edge.direction === "two-way" ? "two-way" : ""} ${selected ? "selected" : ""} ${outOfScope ? "out-of-scope" : ""} ${relationship ? `relation-${relationship}` : ""}`,
      "data-source": edge.sourceId,
      "data-destination": edge.destinationId,
    });
    const sourceName = recordById("nodes", edge.sourceId).name;
    const destinationName = recordById("nodes", edge.destinationId).name;
    const hit = svgElement("path", { d: geometry.d, class: "graph-edge-hit", "data-edge-id": edge.id, tabindex: "0", role: "button", "aria-label": `${semanticLabel} from ${sourceName} to ${destinationName}` });
    const tooltip = svgElement("title");
    tooltip.textContent = `${relationship ? `${semanticLabel}: ` : ""}${sourceName} ${edge.direction === "two-way" ? "⇄" : "→"} ${destinationName}\n${edge.purpose}`;
    hit.append(tooltip);
    const selectEdge = (event) => {
      event.stopPropagation();
      selectFresh({ type: "edge", id: edge.id });
    };
    hit.addEventListener("pointerdown", (event) => event.stopPropagation());
    hit.addEventListener("click", selectEdge);
    hit.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectEdge(event); } });
    edgeLayer.append(path, hit);
    if (selected) {
      const label = svgElement("text", { x: geometry.labelX, y: geometry.labelY, class: "edge-label", "text-anchor": "middle" });
      label.textContent = truncate(relationship ? semanticLabel : edge.interfaceType || edge.dataDescription || "Selected connection", 40);
      labelLayer.append(label);
    }
  }
  svg.append(edgeLayer);

  for (const node of state.data.nodes) {
    const position = state.data.layout.nodes[node.id];
    if (!position) continue;
    const selected = state.selected?.type === "node" && state.selected.id === node.id;
    const blockers = blockersForNode(node.id);
    const progress = blockProgress(state.data, node);
    const informational = groupedInformation(node);
    const groupLabel = groupFor(node.id)?.[1].label;
    const outOfScope = progress.scope !== "v1" && !informational;
    const group = svgElement("g", {
      transform: `translate(${position.x} ${position.y})`,
      class: `graph-node tone-${nodeTone(node, progress)} ${selected ? "selected" : ""} ${outOfScope ? "out-of-scope" : ""}`,
      tabindex: "0",
      role: "button",
      "aria-label": `${node.name}${groupLabel ? ` in ${groupLabel}` : ""}: ${informational ? developmentLabel(node.developmentStatus) : progressLabel(progress)}${progress.total ? `; ${progress.complete} of ${progress.total} checkpoints complete` : ""}${blockers.length ? `; ${plural(blockers.length, "open decision")}` : ""}`,
      "data-node-id": node.id,
    });
    const tooltip = svgElement("title");
    tooltip.textContent = `${node.name}\n${node.responsibility}`;
    group.append(tooltip);
    group.append(svgElement("rect", { width: NODE_WIDTH, height: NODE_HEIGHT, rx: 10, class: "node-box" }));
    group.append(svgElement("rect", { width: 5, height: NODE_HEIGHT, class: "node-accent", "clip-path": "url(#node-clip)" }));
    const name = svgElement("text", { x: "18", y: "27", class: "node-name" });
    name.textContent = truncate(node.name, 21);
    const percent = svgElement("text", { x: "18", y: "54", class: "node-percent" });
    percent.textContent = progressLabel(progress);
    group.append(name);
    if (!informational) group.append(percent);
    if (progress.scope === "v1") {
      const count = svgElement("text", { x: "186", y: "54", class: "node-summary", "text-anchor": "end" });
      count.textContent = progress.percent === null ? "" : `${progress.complete}/${progress.total} steps`;
      const track = svgElement("rect", { x: "18", y: "63", width: "168", height: "6", rx: "3", class: "node-progress-track" });
      const fill = svgElement("rect", { x: "18", y: "63", width: 168 * (progress.percent ?? 0) / 100, height: "6", rx: "3", class: "node-progress-fill" });
      group.append(count, track, fill);
    }
    const status = svgElement("text", { x: "18", y: informational ? "61" : "92", class: blockers.length ? "node-flag" : "node-summary" });
    status.textContent = blockers.length ? `⚑ ${plural(blockers.length, "open decision")}` : outOfScope ? "Outside V1 total" : developmentLabel(node.developmentStatus);
    group.append(status);
    group.addEventListener("pointerdown", (event) => startDrag(event, node.id));
    group.addEventListener("pointerenter", () => { if (!state.drag && !state.pan) applyFocus(node.id); });
    group.addEventListener("pointerleave", () => { if (!state.drag && !state.pan) applyFocus(); });
    group.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectFresh({ type: "node", id: node.id });
      }
    });
    svg.append(group);
  }
  svg.append(labelLayer);
  const legend = renderRelationshipLegend();
  if (legend) svg.append(legend);
  applyFocus();
}

// Highlight a block's arrows and neighbours; falls back to the current selection.
function applyFocus(hoverId = null) {
  const focusId = hoverId ?? (state.selected?.type === "node" ? state.selected.id : null);
  const selectedEdge = state.selected?.type === "edge" ? recordById("edges", state.selected.id) : null;
  const related = new Set();
  svg.querySelectorAll(".graph-edge").forEach((path) => {
    const touches = focusId && (path.dataset.source === focusId || path.dataset.destination === focusId);
    path.classList.toggle("related", Boolean(touches));
    if (touches) related.add(path.dataset.source).add(path.dataset.destination);
  });
  if (!focusId && selectedEdge) related.add(selectedEdge.sourceId).add(selectedEdge.destinationId);
  svg.querySelectorAll(".graph-node").forEach((group) => {
    group.classList.toggle("related", related.has(group.dataset.nodeId));
    group.classList.toggle("hovered", group.dataset.nodeId === hoverId);
  });
  svg.classList.toggle("has-focus", Boolean(focusId || selectedEdge));
}

function svgPoint(event) {
  const point = svg.createSVGPoint();
  point.x = event.clientX;
  point.y = event.clientY;
  return point.matrixTransform(svg.getScreenCTM().inverse());
}

function startDrag(event, nodeId) {
  if (event.button !== 0 || state.legendDrag) return;
  event.preventDefault();
  event.stopPropagation();
  const point = svgPoint(event);
  const position = state.data.layout.nodes[nodeId];
  state.drag = {
    nodeId,
    dx: point.x - position.x,
    dy: point.y - position.y,
    startX: point.x,
    startY: point.y,
    moved: false,
  };
  svg.setPointerCapture(event.pointerId);
}

svg.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || state.drag || state.legendDrag) return;
  const scroller = svg.parentElement;
  state.pan = { x: event.clientX, y: event.clientY, left: scroller.scrollLeft, top: scroller.scrollTop, moved: false };
  svg.setPointerCapture(event.pointerId);
});

svg.addEventListener("pointermove", (event) => {
  if (state.legendDrag) {
    const drag = state.legendDrag;
    if (drag.id !== event.pointerId) return;
    const point = svgPoint(event);
    const p = clampLegend({ x: point.x - drag.dx, y: point.y - drag.dy }, drag.bounds);
    if (!drag.moved && Math.hypot(p.x - drag.old.x, p.y - drag.old.y) < 5) return;
    drag.moved = true;
    drag.x = p.x; drag.y = p.y;
    svg.querySelector(".graph-relationship-legend")?.setAttribute("transform", `translate(${p.x} ${p.y})`);
    return;
  }
  if (state.pan) {
    const dx = event.clientX - state.pan.x;
    const dy = event.clientY - state.pan.y;
    if (!state.pan.moved && Math.hypot(dx, dy) < 4) return;
    state.pan.moved = true;
    svg.parentElement.classList.add("panning");
    svg.parentElement.scrollLeft = state.pan.left - dx;
    svg.parentElement.scrollTop = state.pan.top - dy;
    return;
  }
  if (!state.drag) return;
  const point = svgPoint(event);
  if (!state.drag.moved && Math.hypot(point.x - state.drag.startX, point.y - state.drag.startY) < 5) return;
  const position = {
    x: Math.max(10, Math.round(point.x - state.drag.dx)),
    y: Math.max(10, Math.round(point.y - state.drag.dy)),
  };
  const group = groupFor(state.drag.nodeId)?.[1];
  if (group && group.width >= NODE_WIDTH + 28 && group.height >= NODE_HEIGHT + 52) {
    position.x = Math.max(group.x + 14, Math.min(position.x, group.x + group.width - NODE_WIDTH - 14));
    position.y = Math.max(group.y + 38, Math.min(position.y, group.y + group.height - NODE_HEIGHT - 14));
  }
  state.data.layout.nodes[state.drag.nodeId] = position;
  if (!state.drag.moved) state.selected = { type: "node", id: state.drag.nodeId };
  state.drag.moved = true;
  renderGraph();
  svg.querySelector(`[data-node-id="${CSS.escape(state.drag.nodeId)}"]`)?.classList.add("dragging");
});

function endPointer(event) {
  if (state.legendDrag) {
    const drag = state.legendDrag;
    if (drag.id !== event.pointerId) return;
    state.legendDrag = null;
    if (event.type === "pointerup" && drag.moved && (drag.x !== drag.old.x || drag.y !== drag.old.y)) {
      state.data.layout.legend = { x: drag.x, y: drag.y };
      markDirty("Legend moved — save to keep it");
    }
    renderGraph();
    return;
  }
  if (state.pan) {
    const moved = state.pan.moved;
    state.pan = null;
    svg.parentElement.classList.remove("panning");
    if (!moved && state.selected) selectFresh(null);
    return;
  }
  if (!state.drag) return;
  const { nodeId, moved } = state.drag;
  state.drag = null;
  if (moved) {
    recordById("nodes", nodeId).lastMeaningfulUpdate = today();
    markDirty("Layout changed — save to keep it");
    renderAll();
  } else {
    selectFresh({ type: "node", id: nodeId });
  }
}

svg.addEventListener("pointerup", endPointer);
svg.addEventListener("pointercancel", endPointer);
svg.addEventListener("lostpointercapture", (event) => { if (state.legendDrag) endPointer(event); });

function linkedCards(requirements) {
  if (!requirements.length) return '<p class="muted">No linked requirements.</p>';
  return `<div class="linked-list">${requirements.map((requirement) => `
    <div class="linked-card">
      <button type="button" data-select-requirement="${escapeHtml(requirement.id)}">${escapeHtml(requirement.description)}</button>
      <p>${requirement.requirementStatus === "confirmed" ? "Agreed" : "Needs a decision"}${requirementBlocks(requirement) ? " · affects related work" : ""}</p>
    </div>`).join("")}</div>`;
}

function sourceList(sourceIds) {
  const sources = sourceIds.map((id) => recordById("sources", id)).filter(Boolean);
  if (!sources.length) return '<p class="muted">No evidence sources linked.</p>';
  return `<ul class="source-list">${sources.map((source) => `<li><strong>${escapeHtml(source.id)}</strong>: ${escapeHtml(source.path)} — ${escapeHtml(source.approvalStatus)}</li>`).join("")}</ul>`;
}

function nodeForm(node) {
  const requirements = linkedRequirements(node);
  return `
    ${blockSummary(node)}
    <details class="section-details technical-details"><summary>Technical details &amp; editing</summary>
    <p class="record-id">${escapeHtml(node.id)}</p>
    <form id="record-form">
      <div class="form-grid">
        <div class="field full"><label for="name">Name</label><input id="name" name="name" value="${escapeHtml(node.name)}" required></div>
        <div class="field full"><label for="responsibility">Purpose</label><textarea id="responsibility" name="responsibility" required>${escapeHtml(node.responsibility)}</textarea></div>
        <div class="field full"><label for="intendedBehavior">Intended behavior</label><textarea id="intendedBehavior" name="intendedBehavior" required>${escapeHtml(node.intendedBehavior)}</textarea></div>
        <div class="field"><label for="developmentStatus">Development</label><select id="developmentStatus" name="developmentStatus">${optionList(developmentStatuses, node.developmentStatus)}</select></div>
        <div class="field"><label for="verificationStatus">Verification</label><select id="verificationStatus" name="verificationStatus">${optionList(verificationStatuses, node.verificationStatus)}</select></div>
        <div class="field full"><label for="verificationScope">Verification scope</label><textarea id="verificationScope" name="verificationScope">${escapeHtml(node.verificationScope)}</textarea></div>
        <div class="field full"><label for="implementationSummary">Observed implementation</label><textarea id="implementationSummary" name="implementationSummary">${escapeHtml(node.implementationSummary)}</textarea></div>
        <div class="field full"><label for="knownGaps">Known missing or stubbed work</label><textarea id="knownGaps" name="knownGaps">${escapeHtml(node.knownGaps)}</textarea></div>
        <div class="field full"><label for="nextAction">Next action</label><textarea id="nextAction" name="nextAction" required>${escapeHtml(node.nextAction)}</textarea></div>
        <div class="field"><label for="groupId">Diagram group</label><select id="groupId" name="groupId"><option value="">Ungrouped</option>${groupOptions(node.id)}</select></div>
        <div class="field"><label for="newGroupLabel">Or create a group</label><input id="newGroupLabel" name="newGroupLabel" maxlength="64" placeholder="New group name"></div>
        <div class="field"><label for="progressScope">Progress scope</label><select id="progressScope" name="progressScope">
          ${groupEntries().length ? `<option value="none" ${!node.progress ? "selected" : ""}>Informational (no checklist)</option>` : ""}
          <option value="v1" ${node.progress?.scope === "v1" ? "selected" : ""}>V1</option>
          <option value="later" ${node.progress?.scope === "later" ? "selected" : ""}>Later (V2)</option>
          <option value="undecided" ${node.progress?.scope === "undecided" || (!node.progress && !groupEntries().length) ? "selected" : ""}>Undecided</option>
        </select></div>
        <div class="field full"><label for="progressMilestoneIds">Checkpoint IDs (comma-separated)</label><input id="progressMilestoneIds" name="progressMilestoneIds" value="${escapeHtml((node.progress?.milestoneIds ?? []).join(", "))}"></div>
        <div class="field full"><label for="linkedRequirementIds">Requirement IDs (comma-separated)</label><input id="linkedRequirementIds" name="linkedRequirementIds" value="${escapeHtml(node.linkedRequirementIds.join(", "))}"></div>
        <div class="field full"><label for="sourcePaths">Files or symbols (comma-separated)</label><input id="sourcePaths" name="sourcePaths" value="${escapeHtml(node.sourcePaths.join(", "))}"></div>
        <div class="field full"><label for="sourceRefs">Evidence source IDs (comma-separated)</label><input id="sourceRefs" name="sourceRefs" value="${escapeHtml(node.sourceRefs.join(", "))}"></div>
      </div>
      <div class="form-actions"><button class="danger" id="remove-record" type="button">Remove block</button><div><button type="submit" class="primary">Apply edits</button></div></div>
    </form>
    <h3>Dependencies</h3>${linkedCards(requirements)}
    <h3>Evidence</h3>${sourceList(node.sourceRefs)}
    </details>
  `;
}

function edgeForm(edge) {
  const requirements = linkedRequirements(edge);
  const nodeOptions = state.data.nodes.map((node) => `<option value="${escapeHtml(node.id)}">${escapeHtml(node.name)} (${escapeHtml(node.id)})</option>`).join("");
  return `
    <h2 id="detail-title">${escapeHtml(recordById("nodes", edge.sourceId).name)} → ${escapeHtml(recordById("nodes", edge.destinationId).name)}</h2>
    <p>${escapeHtml(edge.purpose)}</p>
    ${Object.hasOwn(RELATIONSHIPS, edge.relationship) ? `<p class="muted"><strong>Relationship:</strong> ${RELATIONSHIPS[edge.relationship]}</p>` : ""}
    ${statusBadge(edge)}
    ${edge.dataDescription ? `<p class="muted"><strong>Carries:</strong> ${escapeHtml(edge.dataDescription)}</p>` : ""}
    <div class="next-step"><h3>Next step</h3><p>${escapeHtml(edge.nextAction)}</p></div>
    <details class="section-details technical-details"><summary>Connection details &amp; editing</summary>
    <p class="record-id">${escapeHtml(edge.sourceId)} → ${escapeHtml(edge.destinationId)}</p>
    <form id="record-form">
      <div class="form-grid">
        <div class="field"><label for="sourceId">Source</label><select id="sourceId" name="sourceId">${nodeOptions}</select></div>
        <div class="field"><label for="destinationId">Destination</label><select id="destinationId" name="destinationId">${nodeOptions}</select></div>
        <div class="field"><label for="direction">Direction</label><select id="direction" name="direction">${optionList(["one-way", "two-way"], edge.direction)}</select></div>
        <div class="field"><label for="relationship">Relationship</label><select id="relationship" name="relationship">
          <option value="">Default</option>
          ${Object.entries(RELATIONSHIPS).map(([kind, name]) => `<option value="${kind}" ${edge.relationship === kind ? "selected" : ""}>${name}</option>`).join("")}
        </select></div>
        <div class="field"><label for="interfaceType">Interface type or TBD</label><input id="interfaceType" name="interfaceType" value="${escapeHtml(edge.interfaceType ?? "")}"></div>
        <div class="field full"><label for="purpose">Purpose</label><textarea id="purpose" name="purpose" required>${escapeHtml(edge.purpose)}</textarea></div>
        <div class="field full"><label for="dataDescription">Data or command</label><textarea id="dataDescription" name="dataDescription" required>${escapeHtml(edge.dataDescription)}</textarea></div>
        <div class="field"><label for="developmentStatus">Implementation</label><select id="developmentStatus" name="developmentStatus">${optionList(developmentStatuses, edge.developmentStatus)}</select></div>
        <div class="field"><label for="verificationStatus">Verification</label><select id="verificationStatus" name="verificationStatus">${optionList(verificationStatuses, edge.verificationStatus)}</select></div>
        <div class="field full"><label for="verificationScope">Verification scope</label><textarea id="verificationScope" name="verificationScope">${escapeHtml(edge.verificationScope)}</textarea></div>
        <div class="field full"><label for="implementationSummary">Observed implementation</label><textarea id="implementationSummary" name="implementationSummary">${escapeHtml(edge.implementationSummary)}</textarea></div>
        <div class="field full"><label for="unresolved">Unresolved interface details</label><textarea id="unresolved" name="unresolved">${escapeHtml(edge.unresolved)}</textarea></div>
        <div class="field full"><label for="nextAction">Next action</label><textarea id="nextAction" name="nextAction" required>${escapeHtml(edge.nextAction)}</textarea></div>
        <div class="field full"><label for="linkedRequirementIds">Requirement IDs (comma-separated)</label><input id="linkedRequirementIds" name="linkedRequirementIds" value="${escapeHtml(edge.linkedRequirementIds.join(", "))}"></div>
        <div class="field full"><label for="sourceRefs">Evidence source IDs (comma-separated)</label><input id="sourceRefs" name="sourceRefs" value="${escapeHtml(edge.sourceRefs.join(", "))}"></div>
      </div>
      <div class="form-actions"><button class="danger" id="remove-record" type="button">Remove arrow</button><div><button type="submit" class="primary">Apply edits</button></div></div>
    </form>
    <h3>Dependencies</h3>${linkedCards(requirements)}
    <h3>Evidence</h3>${sourceList(edge.sourceRefs)}
    </details>
  `;
}

function requirementFingerprint(requirement) {
  return JSON.stringify({
    description: requirement.description,
    value: requirement.value,
    units: requirement.units,
    sourceIds: requirement.sourceIds,
    affectedNodeIds: requirement.affectedNodeIds,
    affectedEdgeIds: requirement.affectedEdgeIds,
    essential: requirement.essential,
  });
}

function requirementForm(requirement) {
  const blocks = requirementBlocks(requirement);
  return `
    <h2 id="detail-title">Decision details</h2>
    <p>${escapeHtml(requirement.description)}</p>
    <span class="requirement-badge ${blocks ? "badge-blocked" : "badge-idle"}">${requirement.requirementStatus === "confirmed" ? "Agreed" : "Needs a decision"}</span>
    ${requirement.unresolvedQuestion ? `<h3>Question to settle</h3><p>${escapeHtml(requirement.unresolvedQuestion)}</p>` : ""}
    <div class="next-step"><h3>Next step</h3><p>${escapeHtml(requirement.nextAction)}</p></div>
    ${requirement.affectedNodeIds.length ? `<h3>Affects</h3><div class="linked-list">${requirement.affectedNodeIds.map((id) => recordById("nodes", id)).filter(Boolean).map((node) => `<div class="linked-card"><button type="button" data-select-node="${escapeHtml(node.id)}">${escapeHtml(node.name)}</button></div>`).join("")}</div>` : ""}
    <details class="section-details technical-details"><summary>Evidence &amp; editing</summary>
    <p class="record-id">${escapeHtml(requirement.id)}</p>
    <form id="record-form">
      <div class="form-grid">
        <div class="field full"><label for="description">Requirement</label><textarea id="description" name="description" required>${escapeHtml(requirement.description)}</textarea></div>
        <div class="field"><label for="category">Category</label><select id="category" name="category">${optionList(["hardware", "software", "product", "integration", "test"], requirement.category)}</select></div>
        <div class="field"><label for="requirementStatus">Status</label><select id="requirementStatus" name="requirementStatus">${optionList(requirementStatuses, requirement.requirementStatus)}</select></div>
        <div class="field"><label for="value">Confirmed/proposed value</label><input id="value" name="value" value="${escapeHtml(requirement.value ?? "")}"></div>
        <div class="field"><label for="units">Units</label><input id="units" name="units" value="${escapeHtml(requirement.units ?? "")}"></div>
        <div class="field full"><label for="unresolvedQuestion">Unresolved question</label><textarea id="unresolvedQuestion" name="unresolvedQuestion">${escapeHtml(requirement.unresolvedQuestion ?? "")}</textarea></div>
        <div class="field full"><label for="nextAction">Next action</label><textarea id="nextAction" name="nextAction" required>${escapeHtml(requirement.nextAction)}</textarea></div>
        <div class="field full"><label for="sourceIds">Evidence source IDs (comma-separated)</label><input id="sourceIds" name="sourceIds" value="${escapeHtml(requirement.sourceIds.join(", "))}"></div>
        <div class="field full"><label for="affectedNodeIds">Affected block IDs (comma-separated)</label><input id="affectedNodeIds" name="affectedNodeIds" value="${escapeHtml(requirement.affectedNodeIds.join(", "))}"></div>
        <div class="field full"><label for="affectedEdgeIds">Affected arrow IDs (comma-separated)</label><input id="affectedEdgeIds" name="affectedEdgeIds" value="${escapeHtml(requirement.affectedEdgeIds.join(", "))}"></div>
      </div>
      <label class="checkbox-row"><input type="checkbox" name="essential" ${requirement.essential ? "checked" : ""}> Essential for linked production work</label>
      <div class="warning-box">Promoting a requirement to confirmed, or changing a confirmed specification, requires deliberate approval and an approved evidence source.</div>
      <label class="checkbox-row"><input type="checkbox" name="approveChange"> I am deliberately approving this requirement value/change</label>
      <div class="field"><label for="approvedBy">Approver name or documented authority</label><input id="approvedBy" name="approvedBy" value="${escapeHtml(requirement.approval.approvedBy ?? "")}"></div>
      <div class="form-actions"><button class="danger" id="remove-record" type="button">Remove requirement</button><div><button type="submit" class="primary">Apply edits</button></div></div>
    </form>
    <h3>Evidence</h3>${sourceList(requirement.sourceIds)}
    </details>
  `;
}

function overview() {
  const blockers = state.data.requirements.filter(requirementBlocks);
  const sourcesAwaiting = state.data.sources.filter((source) => source.approvalStatus === "awaiting confirmation");
  const ordered = [...state.data.nodes].sort((a, b) => {
    const scopeOrder = (node) => (node.progress?.scope === "v1" ? 0 : 1);
    const pa = state.data.layout.nodes[a.id] ?? { x: 0, y: 0 };
    const pb = state.data.layout.nodes[b.id] ?? { x: 0, y: 0 };
    return scopeOrder(a) - scopeOrder(b) || pa.y - pb.y || pa.x - pb.x;
  });
  const open = (name) => (state.openSection === name ? "open" : "");
  return `
    <h2 id="detail-title">The plan</h2>
    <p>${escapeHtml(state.data.project?.goal ?? state.data.project?.scope ?? "")}</p>
    <p class="muted">Select a block or arrow in the diagram, or pick a block below.</p>
    <details class="section-details" open><summary>Blocks <span class="count">${ordered.length}</span></summary>
      <div class="block-list">${ordered.map((node) => {
        const progress = blockProgress(state.data, node);
        const flags = blockersForNode(node.id).length;
        return `<button type="button" class="block-row ${progress.scope === "v1" ? "" : "out"}" data-select-node="${escapeHtml(node.id)}">
          <span class="name">${escapeHtml(node.name)}${flags ? `<span class="flag" title="${plural(flags, "open decision")}">⚑${flags}</span>` : ""}</span>
          ${progress.scope === "v1" ? `<progress class="${progress.percent === 100 ? "complete" : ""}" max="100" value="${progress.percent ?? 0}" aria-hidden="true"></progress>` : "<span></span>"}
          <span class="pct">${progress.scope === "v1" ? progressLabel(progress) : progress.scope === "later" ? "V2" : "TBD"}</span>
        </button>`;
      }).join("")}</div>
    </details>
    <details class="section-details" data-section="decisions" ${open("decisions")}><summary>Open decisions <span class="count">${blockers.length}</span></summary>${linkedCards(blockers)}</details>
    <details class="section-details" data-section="evidence" ${open("evidence")}><summary>Evidence awaiting review <span class="count">${sourcesAwaiting.length}</span></summary>${sourcesAwaiting.length ? sourceList(sourcesAwaiting.map((source) => source.id)) : '<p class="muted">None.</p>'}</details>
    <details class="section-details"><summary>Reading the progress</summary><p>Percentages count finished checkpoints. A successful laptop test is one step; connecting the blocks and testing on the board are separate steps.</p></details>
    <details class="section-details"><summary>How to edit</summary><p>Open a block's editing section, apply your changes, then Save (Ctrl+S). Drag blocks to rearrange them. Existing evidence is kept, and conflicting saves are rejected.</p></details>
  `;
}

const KIND_LABELS = { node: "Block", edge: "Connection", requirement: "Decision" };

function detailNav() {
  const previous = state.history.at(-1);
  return `<div class="detail-nav">
    <button type="button" data-nav="${previous ? "back" : "overview"}">← ${previous ? "Back" : "Overview"}</button>
    <span class="kind-tag">${KIND_LABELS[state.selected.type]}</span>
  </div>`;
}

function selectFresh(next) {
  state.history = [];
  state.selected = next;
  renderAll();
}

function select(next) {
  if (state.selected && next) state.history.push(state.selected);
  if (!next) state.history = [];
  state.selected = next;
  renderAll();
}

function renderDetail() {
  if (!state.data) return;
  const scrollTop = detail.parentElement.scrollTop;
  const sameRecord = state.lastRendered && state.selected && state.lastRendered.type === state.selected.type && state.lastRendered.id === state.selected.id;
  const disclosures = sameRecord ? new Set([...detail.querySelectorAll("details[open][data-checklist-disclosure]")]
    .map((entry) => entry.dataset.checklistDisclosure)) : new Set();
  if (!state.selected) {
    detail.innerHTML = overview();
  } else if (state.selected.type === "node") {
    const node = recordById("nodes", state.selected.id);
    detail.innerHTML = node ? detailNav() + nodeForm(node) : overview();
  } else if (state.selected.type === "edge") {
    const edge = recordById("edges", state.selected.id);
    detail.innerHTML = edge ? detailNav() + edgeForm(edge) : overview();
    if (edge) {
      detail.querySelector("#sourceId").value = edge.sourceId;
      detail.querySelector("#destinationId").value = edge.destinationId;
    }
  } else if (state.selected.type === "requirement") {
    const requirement = recordById("requirements", state.selected.id);
    detail.innerHTML = requirement ? detailNav() + requirementForm(requirement) : overview();
  }
  for (const entry of detail.querySelectorAll("details[data-checklist-disclosure]")) {
    entry.open = disclosures.has(entry.dataset.checklistDisclosure);
  }
  detail.parentElement.scrollTop = sameRecord ? scrollTop : 0;
  state.lastRendered = state.selected;
  state.openSection = null;

  detail.querySelectorAll("[data-select-requirement]").forEach((button) => {
    button.addEventListener("click", () => select({ type: "requirement", id: button.dataset.selectRequirement }));
  });
  detail.querySelectorAll("[data-select-node]").forEach((button) => {
    button.addEventListener("click", () => select({ type: "node", id: button.dataset.selectNode }));
  });
  detail.querySelectorAll("[data-select-edge]").forEach((button) => {
    button.addEventListener("click", () => select({ type: "edge", id: button.dataset.selectEdge }));
  });
  detail.querySelector("[data-nav]")?.addEventListener("click", (event) => {
    if (event.currentTarget.dataset.nav === "back") {
      state.selected = state.history.pop();
      renderAll();
    } else {
      select(null);
    }
  });
  detail.querySelector("#record-form")?.addEventListener("submit", applyRecordForm);
  detail.querySelector("#remove-record")?.addEventListener("click", removeSelected);
  detail.querySelectorAll("[data-subtask]").forEach((button) => {
    button.addEventListener("click", () => openSubtask(button.dataset.parentCheckpoint, button.dataset.subtask));
  });
  detail.querySelectorAll("[data-checkpoint]").forEach((checkbox) => {
    checkbox.addEventListener("change", () => {
      const milestone = recordById("milestones", checkbox.dataset.checkpoint);
      if (checkbox.checked) {
        // A tick is not recorded until the owner supplies the check result.
        checkbox.checked = checkpointComplete(milestone);
        openCheckpoint(milestone);
      } else {
        Object.assign(milestone, reopenCheckpoint(milestone, today()));
        state.data.project.lastMeaningfulUpdate = today();
        markDirty("Checkpoint reopened — Save to keep it");
        renderAll();
        focusCheckpoint(milestone.id);
      }
    });
  });
}


function focusSubtask(parentId, subtaskId) {
  [...detail.querySelectorAll("[data-subtask]")].find((button) =>
    button.dataset.parentCheckpoint === parentId && button.dataset.subtask === subtaskId
  )?.focus({ preventScroll: true });
}

function updateSubtaskEvidenceFields() {
  const completing = subtaskForm.elements.status.value === "complete";
  const fields = document.querySelector("#subtask-evidence-fields");
  fields.hidden = !completing;
  fields.disabled = !completing;
}

function openSubtask(parentId, subtaskId) {
  const milestone = recordById("milestones", parentId);
  const item = milestone?.subItems?.find((child) => child.id === subtaskId);
  if (!item || item.countsTowardProgress === false) return;
  editingSubtask = { parentId, subtaskId };
  subtaskForm.reset();
  document.querySelector("#subtask-title").textContent = item.label;
  document.querySelector("#subtask-description").textContent =
    `Checklist item: ${milestone.name}. Changes stay in the draft until you use Save.`;
  subtaskForm.elements.status.value = item.status;
  subtaskForm.elements.verificationScope.value = item.manualEvidence?.verificationScope ?? "";
  subtaskForm.elements.evidenceRefs.value = item.manualEvidence?.evidenceRefs?.join("\n") ?? "";
  document.querySelector("#subtask-error").hidden = true;
  updateSubtaskEvidenceFields();
  subtaskDialog.showModal();
  subtaskForm.elements.status.focus();
}

subtaskForm.elements.status.addEventListener("change", () => {
  document.querySelector("#subtask-error").hidden = true;
  updateSubtaskEvidenceFields();
});
subtaskForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!editingSubtask) return;
  const { parentId, subtaskId } = editingSubtask;
  const milestone = recordById("milestones", parentId);
  const item = milestone?.subItems?.find((child) => child.id === subtaskId);
  if (!item || item.countsTowardProgress === false) return;
  const form = new FormData(subtaskForm);
  const status = form.get("status");
  try {
    if (status !== item.status || status === "complete") {
      Object.assign(item, editCheckpointSubItem(item, status, {
        verificationScope: form.get("verificationScope"),
        result: form.get("result"),
        evidenceRefs: (form.get("evidenceRefs") ?? "").split(/\r?\n/),
      }, today()));
      milestone.lastMeaningfulUpdate = today();
      state.data.project.lastMeaningfulUpdate = today();
      markDirty("Subtask updated — Save to keep it");
      renderAll();
    }
    subtaskDialog.close();
  } catch (error) {
    const message = document.querySelector("#subtask-error");
    message.textContent = error.message;
    message.hidden = false;
  }
});
document.querySelector("#subtask-cancel").addEventListener("click", () => subtaskDialog.close());
subtaskDialog.addEventListener("close", () => {
  if (editingSubtask) focusSubtask(editingSubtask.parentId, editingSubtask.subtaskId);
  editingSubtask = null;
});

function focusCheckpoint(id) {
  [...detail.querySelectorAll("[data-checkpoint]")].find((input) => input.dataset.checkpoint === id)?.focus({ preventScroll: true });
}

function openCheckpoint(milestone) {
  editingCheckpointId = milestone.id;
  checkpointForm.reset();
  document.querySelector("#checkpoint-title").textContent = milestone.name;
  document.querySelector("#checkpoint-description").textContent = milestone.expectedOutcome;
  const blocks = state.data.nodes.filter((node) => node.progress?.milestoneIds.includes(milestone.id));
  document.querySelector("#checkpoint-shared").textContent = blocks.length > 1
    ? `Shared by ${blocks.map((node) => node.name).join(", ")}. This updates every linked block and counts once overall.` : "";
  checkpointForm.elements.verificationScope.value = milestone.verificationScope;
  // A fresh observation is required, even when old evidence is available.
  checkpointForm.elements.result.value = "";
  checkpointForm.elements.evidenceRefs.value = milestone.evidenceRefs.join("\n");
  checkpointForm.elements.hardwareConfiguration.value = milestone.hardwareConfiguration;
  document.querySelector("#checkpoint-error").hidden = true;
  checkpointDialog.showModal();
  checkpointForm.elements.result.focus();
}

checkpointForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const milestone = recordById("milestones", editingCheckpointId);
  if (!milestone) return;
  const form = new FormData(checkpointForm);
  try {
    const completed = completeCheckpoint(milestone, {
      verificationScope: form.get("verificationScope"),
      result: form.get("result"),
      evidenceRefs: form.get("evidenceRefs").split(/\r?\n/),
      hardwareConfiguration: form.get("hardwareConfiguration"),
    }, today());
    Object.assign(milestone, completed);
    state.data.project.lastMeaningfulUpdate = today();
    markDirty("Checkpoint completed — Save to keep it");
    renderAll();
    checkpointDialog.close();
  } catch (error) {
    const message = document.querySelector("#checkpoint-error");
    message.textContent = error.message;
    message.hidden = false;
  }
});
document.querySelector("#checkpoint-cancel").addEventListener("click", () => checkpointDialog.close());
checkpointDialog.addEventListener("close", () => {
  focusCheckpoint(editingCheckpointId);
  editingCheckpointId = null;
});

function applyRecordForm(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  if (state.selected.type === "node") {
    const node = recordById("nodes", state.selected.id);
    let groupPlan;
    try {
      groupPlan = planGroupEdit(node.id, form.get("groupId"), form.get("newGroupLabel").trim());
    } catch (error) {
      alert(error.message);
      return;
    }
    Object.assign(node, {
      name: form.get("name").trim(),
      responsibility: form.get("responsibility").trim(),
      intendedBehavior: form.get("intendedBehavior").trim(),
      developmentStatus: form.get("developmentStatus"),
      verificationStatus: form.get("verificationStatus"),
      verificationScope: form.get("verificationScope").trim(),
      implementationSummary: form.get("implementationSummary").trim(),
      knownGaps: form.get("knownGaps").trim(),
      nextAction: form.get("nextAction").trim(),
      progress: { scope: form.get("progressScope"), milestoneIds: listFromInput(form.get("progressMilestoneIds")) },
      linkedRequirementIds: listFromInput(form.get("linkedRequirementIds")),
      sourcePaths: listFromInput(form.get("sourcePaths")),
      sourceRefs: listFromInput(form.get("sourceRefs")),
      lastMeaningfulUpdate: today(),
    });
    if (form.get("progressScope") === "none") delete node.progress;
    applyGroupEdit(node.id, groupPlan);
  } else if (state.selected.type === "edge") {
    const edge = recordById("edges", state.selected.id);
    Object.assign(edge, {
      sourceId: form.get("sourceId"),
      destinationId: form.get("destinationId"),
      direction: form.get("direction"),
      interfaceType: form.get("interfaceType").trim() || null,
      purpose: form.get("purpose").trim(),
      dataDescription: form.get("dataDescription").trim(),
      developmentStatus: form.get("developmentStatus"),
      verificationStatus: form.get("verificationStatus"),
      verificationScope: form.get("verificationScope").trim(),
      implementationSummary: form.get("implementationSummary").trim(),
      unresolved: form.get("unresolved").trim(),
      nextAction: form.get("nextAction").trim(),
      linkedRequirementIds: listFromInput(form.get("linkedRequirementIds")),
      sourceRefs: listFromInput(form.get("sourceRefs")),
      lastMeaningfulUpdate: today(),
    });
    const relationship = form.get("relationship");
    if (Object.hasOwn(RELATIONSHIPS, relationship)) edge.relationship = relationship;
    else delete edge.relationship;
  } else if (state.selected.type === "requirement") {
    const requirement = recordById("requirements", state.selected.id);
    const before = requirementFingerprint(requirement);
    const proposed = {
      ...requirement,
      description: form.get("description").trim(),
      category: form.get("category"),
      requirementStatus: form.get("requirementStatus"),
      value: form.get("value").trim() || null,
      units: form.get("units").trim() || null,
      sourceIds: listFromInput(form.get("sourceIds")),
      affectedNodeIds: listFromInput(form.get("affectedNodeIds")),
      affectedEdgeIds: listFromInput(form.get("affectedEdgeIds")),
      essential: form.has("essential"),
      unresolvedQuestion: form.get("unresolvedQuestion").trim() || null,
      nextAction: form.get("nextAction").trim(),
      lastMeaningfulUpdate: today(),
    };
    const changedConfirmedValue = proposed.requirementStatus === "confirmed" && (requirement.requirementStatus !== "confirmed" || before !== requirementFingerprint(proposed));
    if (changedConfirmedValue) {
      if (!form.has("approveChange") || !form.get("approvedBy").trim()) {
        alert("Confirming or changing a confirmed requirement needs the approval checkbox and an approver/authority.");
        return;
      }
      if (!confirm("Approve this requirement as confirmed using the linked evidence?")) return;
      proposed.approval = { status: "approved", approvedBy: form.get("approvedBy").trim(), approvedOn: today() };
    } else if (proposed.requirementStatus !== "confirmed") {
      proposed.approval = { status: proposed.requirementStatus === "awaiting confirmation" || proposed.requirementStatus === "needs revision" ? "pending" : "not requested", approvedBy: null, approvedOn: null };
    }
    Object.assign(requirement, proposed);
  }
  markDirty();
  renderAll();
}

function removeSelected() {
  const selected = state.selected;
  if (!selected) return;
  if (selected.type === "node") {
    const edgeLinks = state.data.edges.filter((edge) => edge.sourceId === selected.id || edge.destinationId === selected.id).map((edge) => edge.id);
    const requirementLinks = state.data.requirements.filter((requirement) => requirement.affectedNodeIds.includes(selected.id)).map((requirement) => requirement.id);
    const milestoneLinks = state.data.milestones.filter((milestone) => milestone.associatedNodeIds.includes(selected.id)).map((milestone) => milestone.id);
    const links = [...edgeLinks, ...requirementLinks, ...milestoneLinks];
    if (links.length) {
      alert(`Resolve or reconnect these references before removing the block:\n${links.join("\n")}`);
      return;
    }
    if (!confirm(`Remove block '${selected.id}'?`)) return;
    state.data.nodes = state.data.nodes.filter((node) => node.id !== selected.id);
    const group = groupFor(selected.id)?.[1];
    if (group) group.nodeIds = group.nodeIds.filter((id) => id !== selected.id);
    delete state.data.layout.nodes[selected.id];
  } else if (selected.type === "edge") {
    const requirementLinks = state.data.requirements.filter((requirement) => requirement.affectedEdgeIds.includes(selected.id)).map((requirement) => requirement.id);
    const milestoneLinks = state.data.milestones.filter((milestone) => milestone.associatedEdgeIds.includes(selected.id)).map((milestone) => milestone.id);
    const links = [...requirementLinks, ...milestoneLinks];
    if (links.length) {
      alert(`Resolve these references before removing the arrow:\n${links.join("\n")}`);
      return;
    }
    if (!confirm(`Remove arrow '${selected.id}'?`)) return;
    state.data.edges = state.data.edges.filter((edge) => edge.id !== selected.id);
  } else if (selected.type === "requirement") {
    const nodeLinks = state.data.nodes.filter((node) => node.linkedRequirementIds.includes(selected.id)).map((node) => node.id);
    const edgeLinks = state.data.edges.filter((edge) => edge.linkedRequirementIds.includes(selected.id)).map((edge) => edge.id);
    if (nodeLinks.length || edgeLinks.length) {
      alert(`Unlink this requirement before removing it:\n${[...nodeLinks, ...edgeLinks].join("\n")}`);
      return;
    }
    if (!confirm(`Remove requirement '${selected.id}'?`)) return;
    state.data.requirements = state.data.requirements.filter((requirement) => requirement.id !== selected.id);
  }
  state.selected = null;
  markDirty("Record removed — save to persist it");
  renderAll();
}

function renderAll() {
  renderOverall();
  renderGraph();
  renderDetail();
}

async function loadTracker({ force = false } = {}) {
  if (state.dirty && !force && !confirm("Discard unsaved tracker edits and reload from disk?")) return;
  const response = await fetch("./api/tracker", { cache: "no-store" });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Unable to load tracker.");
  state.data = payload.data;
  state.revision = payload.revision;
  state.dirty = false;
  state.stale = false;
  if (!force) { state.selected = null; state.history = []; }
  saveButton.disabled = true;
  setNotice("");
  setSaveState("Up to date", "success");
  renderProjectName();
  renderAll();
}

// Show the project name from the data file in the header and browser tab.
function renderProjectName() {
  const name = state.data.project?.name ?? "";
  document.querySelector("#project-name").textContent = name;
  document.title = name ? `${name} · Progress Tracker` : "Progress Tracker";
}

async function validateCurrent() {
  const response = await fetch("./api/validate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Dashboard-Request": "1" },
    body: JSON.stringify({ data: state.data }),
  });
  const result = await response.json();
  if (!result.valid) {
    setNotice(`Validation failed:\n${result.errors.join("\n")}`);
    setSaveState(`${result.errors.length} validation error(s)`, "error");
    return false;
  }
  setNotice(result.warnings.length ? `Validation warnings:\n${result.warnings.join("\n")}` : "");
  setSaveState("Tracker validation passed", "success");
  return true;
}

async function saveTracker() {
  if (checkpointDialog.open || subtaskDialog.open) return;
  if (state.stale) {
    setSaveState("File changed on disk. Reload and reconcile before saving.", "error");
    return;
  }
  if (!(await validateCurrent())) return;
  const response = await fetch("./api/tracker", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Dashboard-Request": "1" },
    body: JSON.stringify({ data: state.data, baseRevision: state.revision }),
  });
  const result = await response.json();
  if (response.status === 409) {
    state.stale = true;
    saveButton.disabled = true;
    setNotice(result.error);
    setSaveState("Stale save rejected; reload from disk", "error");
    return;
  }
  if (!response.ok) {
    setNotice((result.errors ?? [result.error ?? "Save failed."]).join("\n"));
    setSaveState("Save failed validation", "error");
    return;
  }
  state.revision = result.revision;
  state.dirty = false;
  saveButton.disabled = true;
  setNotice("");
  setSaveState("Changes saved", "success");
}

function addNode() {
  const id = uniqueId("node", state.data.nodes);
  state.data.nodes.push({
    id,
    name: "New block",
    responsibility: "Describe this block's responsibility.",
    intendedBehavior: "Describe intended behavior without assuming unconfirmed hardware details.",
    developmentStatus: "not started",
    verificationStatus: "not tested",
    verificationScope: "",
    implementationSummary: "New provisional tracker record; implementation not inspected.",
    knownGaps: "Record needs evidence review.",
    linkedRequirementIds: [],
    sourceRefs: [],
    sourcePaths: [],
    progress: { scope: "undecided", milestoneIds: [] },
    nextAction: "Link requirements and evidence before implementation.",
    lastMeaningfulUpdate: today(),
  });
  state.data.layout.nodes[id] = { x: 80, y: 790 };
  state.selected = { type: "node", id };
  markDirty("New provisional block added");
  renderAll();
}

function addEdge() {
  if (state.data.nodes.length < 2) return;
  const sourceId = state.selected?.type === "node" ? state.selected.id : state.data.nodes[0].id;
  const destinationId = state.data.nodes.find((node) => node.id !== sourceId).id;
  const id = uniqueId("edge", state.data.edges);
  state.data.edges.push({
    id,
    sourceId,
    destinationId,
    direction: "one-way",
    purpose: "Describe the intended logical connection.",
    interfaceType: null,
    dataDescription: "TBD",
    linkedRequirementIds: [],
    developmentStatus: "not started",
    verificationStatus: "not tested",
    verificationScope: "",
    implementationSummary: "New provisional tracker record; implementation not inspected.",
    unresolved: "Interface requires evidence and review.",
    sourceRefs: [],
    nextAction: "Reconnect endpoints and link requirements/evidence.",
    lastMeaningfulUpdate: today(),
  });
  state.selected = { type: "edge", id };
  markDirty("New provisional arrow added");
  renderAll();
}

function addRequirement() {
  const id = uniqueId("req", state.data.requirements);
  state.data.requirements.push({
    id,
    description: "Describe the requirement.",
    category: "hardware",
    requirementStatus: "TBD",
    value: null,
    units: null,
    sourceIds: [],
    affectedNodeIds: [],
    affectedEdgeIds: [],
    essential: false,
    unresolvedQuestion: "What evidence or owner decision is required?",
    nextAction: "Link evidence and affected records before promotion.",
    approval: { status: "not requested", approvedBy: null, approvedOn: null },
    lastMeaningfulUpdate: today(),
  });
  state.selected = { type: "requirement", id };
  markDirty("New TBD requirement added");
  renderAll();
}

async function pollRevision() {
  if (!state.revision) return;
  try {
    const response = await fetch("./api/revision", { cache: "no-store" });
    const payload = await response.json();
    if (payload.revision === state.revision) return;
    if (state.dirty || checkpointDialog.open) {
      state.stale = true;
      saveButton.disabled = true;
      setNotice("Tracker data changed on disk while this browser has edits or an open checkpoint form. Reload and reconcile; stale saving is disabled.");
      setSaveState("External change detected", "error");
    } else {
      await loadTracker({ force: true });
      setSaveState("External tracker change reloaded", "success");
    }
  } catch {
    setSaveState("Unable to check for external changes", "error");
  }
}

document.querySelector("#add-node").addEventListener("click", addNode);
document.querySelector("#add-edge").addEventListener("click", addEdge);
document.querySelector("#add-requirement").addEventListener("click", addRequirement);
document.querySelector("#validate").addEventListener("click", validateCurrent);
document.querySelector("#reload").addEventListener("click", () => loadTracker());
saveButton.addEventListener("click", saveTracker);
document.querySelector("#fit-graph").addEventListener("click", () => { state.zoom = null; sizeGraph(); });
document.querySelector("#actual-size").addEventListener("click", () => setZoom(1));
document.querySelector("#zoom-in").addEventListener("click", () => setZoom(state.scale * 1.2));
document.querySelector("#zoom-out").addEventListener("click", () => setZoom(state.scale / 1.2));
// Capture navigation gestures before node/edge editing handlers receive them.
const graphScroller = svg.parentElement;
const touches = new Map();
let middlePan = null;
let touchPan = null;
let pinch = null;
let lastTouchEnd = -Infinity;

function touchGeometry() {
  const [a, b] = [...touches.values()];
  return {
    distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    center: { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 },
  };
}
function panOrigin(point, extra = {}) {
  return { x: point.clientX, y: point.clientY, left: graphScroller.scrollLeft, top: graphScroller.scrollTop, moved: false, ...extra };
}
function movePan(pan, point) {
  const dx = point.clientX - pan.x, dy = point.clientY - pan.y;
  if (!pan.moved && Math.hypot(dx, dy) < 4) return;
  pan.moved = true;
  graphScroller.classList.add("panning");
  graphScroller.scrollLeft = pan.left - dx;
  graphScroller.scrollTop = pan.top - dy;
}
function consume(event) {
  if (event.cancelable) event.preventDefault();
  event.stopPropagation();
}
graphScroller.addEventListener("pointerdown", event => {
  if (event.pointerType === "touch") {
    if (event.target.closest?.(".graph-relationship-legend") && !touches.size && !state.legendDrag) return;
    consume(event);
    if (!state.data || middlePan || state.drag || state.pan || state.legendDrag) return;
    touches.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    graphScroller.setPointerCapture(event.pointerId);
    if (touches.size === 1) {
      touchPan = panOrigin(event, { target: event.target, allowTap: true });
    } else {
      touchPan = null;
      pinch = touchGeometry();
      graphScroller.classList.add("panning");
    }
  } else if (event.button === 1) {
    consume(event);
    if (!state.data || touches.size || state.drag || state.pan || state.legendDrag || middlePan) return;
    middlePan = panOrigin(event, { pointerId: event.pointerId });
    graphScroller.setPointerCapture(event.pointerId);
    graphScroller.classList.add("panning");
  }
}, true);
graphScroller.addEventListener("pointermove", event => {
  if (touches.has(event.pointerId)) {
    consume(event);
    touches.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    if (touches.size >= 2) {
      const next = touchGeometry();
      if (pinch) setZoom(state.scale * next.distance / pinch.distance, next.center, pinch.center);
      pinch = next;
    } else if (touchPan) movePan(touchPan, event);
  } else if (middlePan?.pointerId === event.pointerId) {
    consume(event);
    movePan(middlePan, event);
  }
}, true);
function finishNavigation(event) {
  if (touches.has(event.pointerId)) {
    consume(event);
    const tap = touches.size === 1 && touchPan?.allowTap && !touchPan.moved && event.type === "pointerup";
    const target = touchPan?.target;
    touches.delete(event.pointerId);
    lastTouchEnd = performance.now();
    pinch = touches.size >= 2 ? touchGeometry() : null;
    touchPan = touches.size === 1 ? panOrigin([...touches.values()][0], { allowTap: false }) : null;
    if (!touches.size) graphScroller.classList.remove("panning");
    if (tap) {
      const node = target.closest?.("[data-node-id]");
      const edge = target.closest?.("[data-edge-id]");
      if (node) selectFresh({ type: "node", id: node.dataset.nodeId });
      else if (edge) selectFresh({ type: "edge", id: edge.dataset.edgeId });
      else if (state.selected) selectFresh(null);
    }
  } else if (middlePan?.pointerId === event.pointerId) {
    consume(event);
    middlePan = null;
    graphScroller.classList.remove("panning");
  }
}
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  graphScroller.addEventListener(type, finishNavigation, true);
}
graphScroller.addEventListener("click", event => {
  // Touch selection is handled above; suppress its compatibility click, not keyboard clicks.
  if (event.detail && (event.pointerType === "touch" || (!event.pointerType && performance.now() - lastTouchEnd < 500))) consume(event);
}, true);
graphScroller.addEventListener("auxclick", event => {
  if (event.button === 1) consume(event);
}, true);
graphScroller.addEventListener("mousedown", event => {
  if (event.button === 1) consume(event);
}, true);
graphScroller.addEventListener("wheel", event => {
  if (!state.data || !event.deltaY) return;
  event.preventDefault();
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? graphScroller.clientHeight : 1);
  setZoom(state.scale * Math.exp(-delta * 0.0015), event);
}, { passive: false });
new ResizeObserver(() => sizeGraph()).observe(svg.parentElement);
document.addEventListener("keydown", (event) => {
  if (checkpointDialog.open) {
    // Let Escape cancel the native dialog; Ctrl+S must not skip its form.
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") event.preventDefault();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    if (!saveButton.disabled) saveTracker();
    return;
  }
  const typing = event.target.closest?.("input, textarea, select");
  if (event.key === "Escape" && !typing && state.data) {
    document.querySelectorAll("details.tools-menu[open], details.popover[open]").forEach((menu) => { menu.open = false; });
    if (state.selected) selectFresh(null);
  }
});
document.addEventListener("click", (event) => {
  document.querySelectorAll("details.tools-menu[open], details.popover[open]").forEach((menu) => {
    if (!menu.contains(event.target)) menu.open = false;
  });
});
document.querySelectorAll(".menu-items button").forEach((button) => {
  button.addEventListener("click", () => { button.closest("details").open = false; });
});
window.addEventListener("beforeunload", (event) => {
  if (!state.dirty && !checkpointDialog.open) return;
  event.preventDefault();
  event.returnValue = "";
});

loadTracker().catch((error) => {
  setNotice(error.message);
  setSaveState("Tracker failed to load", "error");
});
setInterval(pollRevision, 10000);
