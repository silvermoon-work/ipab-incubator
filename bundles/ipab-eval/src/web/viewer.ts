import type {
  CandidateComparison,
  CompareManifest,
  CompareViewerPayload,
  DimensionDiff,
  PackagedScoreDrilldown,
  StatusTransition,
} from "../types.js";

export type { CompareViewerPayload };

type FilterKind = "all" | "regressed" | "improved" | "unchanged";
type DrilldownTab = "report" | "score" | "review";

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setAttr(node: HTMLElement, name: string, value: string): void {
  if (typeof node.setAttribute === "function") {
    node.setAttribute(name, value);
  }
}

function transitionClass(transition: StatusTransition): string {
  if (transition === "PASS->FAIL") return "tr-regressed";
  if (transition === "FAIL->PASS") return "tr-improved";
  return "tr-same";
}

function dimensionClass(dim: DimensionDiff): string {
  if (dim.regressed) return "tr-regressed";
  if (dim.improved) return "tr-improved";
  return "tr-same";
}

function verdictBadge(verdict: "PASS" | "FAIL"): HTMLSpanElement {
  return el(
    "span",
    verdict === "PASS" ? "badge badge-pass" : "badge badge-fail",
    verdict,
  );
}

function renderAxisMatrixCard(manifest: CompareManifest): HTMLElement {
  const card = el("section", "card");
  card.appendChild(el("h2", undefined, "Source Axis Matrix"));

  const table = el("table");
  const thead = el("thead");
  const headerRow = el("tr");
  for (const h of [
    "Run",
    "Adapter",
    "Image CID / Digest",
    "Overlays",
    "Scenario CID",
    "Grader CID",
  ]) {
    headerRow.appendChild(el("th", undefined, h));
  }
  thead.appendChild(headerRow);
  table.appendChild(thead);

  const tbody = el("tbody");
  const rows = [
    {
      label: `Baseline (${manifest.baseline.label})`,
      adapter: manifest.baseline.adapter,
      image: `${manifest.baseline.image.cid} / ${manifest.baseline.imageDigest || "N/A"}`,
      overlays:
        manifest.baseline.overlays.length > 0
          ? manifest.baseline.overlays
              .map((o) => `${o.name}@${o.cid}`)
              .join(", ")
          : "(none)",
      scenario: manifest.baseline.scenario.cid,
      grader: manifest.grader.cid,
    },
    ...manifest.candidates.map((cand) => ({
      label: `${cand.id} (${cand.label})`,
      adapter: cand.adapter,
      image: `${cand.image.cid} / ${cand.imageDigest || "N/A"}`,
      overlays:
        cand.overlays.length > 0
          ? cand.overlays.map((o) => `${o.name}@${o.cid}`).join(", ")
          : "(none)",
      scenario: cand.scenario.cid,
      grader: manifest.grader.cid,
    })),
  ];

  for (const row of rows) {
    const tr = el("tr");
    tr.appendChild(el("td", undefined, row.label));
    tr.appendChild(el("td", undefined, row.adapter));
    tr.appendChild(el("td", undefined, row.image));
    tr.appendChild(el("td", undefined, row.overlays));
    tr.appendChild(el("td", undefined, row.scenario));
    tr.appendChild(el("td", undefined, row.grader));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  card.appendChild(table);
  return card;
}

function renderWarningsCard(warnings: readonly string[]): HTMLElement {
  const card = el("section", "card warning-card");
  card.appendChild(el("h2", undefined, "Axis Warnings"));
  const list = el("ul");
  for (const warning of warnings) {
    list.appendChild(el("li", undefined, warning));
  }
  card.appendChild(list);
  return card;
}

function renderSummaryCard(manifest: CompareManifest): HTMLElement {
  const card = el("section", "card");
  card.appendChild(el("h2", undefined, "Overview"));

  const table = el("table");
  const thead = el("thead");
  const headRow = el("tr");
  for (const heading of [
    "Run",
    "Verdict",
    "Transition",
    "Gated Dimensions",
    "Changed Axes",
    "Score CID",
  ]) {
    headRow.appendChild(el("th", undefined, heading));
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el("tbody");

  const baseRow = el("tr");
  baseRow.appendChild(
    el("td", undefined, `Baseline — ${manifest.baseline.label}`),
  );
  const baseVerdictCell = el("td");
  baseVerdictCell.appendChild(verdictBadge(manifest.baseline.verdict));
  baseRow.appendChild(baseVerdictCell);
  baseRow.appendChild(el("td", "tr-same", "baseline"));
  baseRow.appendChild(
    el(
      "td",
      undefined,
      `${String(manifest.baseline.dimensionPassCount)}/${String(manifest.baseline.dimensionTotalCount)}`,
    ),
  );
  baseRow.appendChild(el("td", "tr-same", "—"));
  const baseCidCell = el("td");
  baseCidCell.appendChild(el("code", undefined, manifest.baseline.scoreCid));
  baseRow.appendChild(baseCidCell);
  tbody.appendChild(baseRow);

  for (const cand of manifest.candidates) {
    const row = el("tr");
    row.appendChild(el("td", undefined, `${cand.id} — ${cand.label}`));
    const vCell = el("td");
    vCell.appendChild(verdictBadge(cand.verdict));
    row.appendChild(vCell);
    row.appendChild(
      el("td", transitionClass(cand.verdictTransition), cand.verdictTransition),
    );
    row.appendChild(
      el(
        "td",
        undefined,
        `${String(cand.dimensionPassCount)}/${String(cand.dimensionTotalCount)}`,
      ),
    );
    row.appendChild(
      el(
        "td",
        cand.axisDiff.changedAxes.length > 1 ? "tr-regressed" : "tr-same",
        cand.axisDiff.changedAxes.length > 0
          ? cand.axisDiff.changedAxes.join(", ")
          : "none",
      ),
    );
    const cidCell = el("td");
    cidCell.appendChild(el("code", undefined, cand.scoreCid));
    row.appendChild(cidCell);
    tbody.appendChild(row);
  }

  table.appendChild(tbody);
  card.appendChild(table);
  return card;
}

function renderDrilldownPanel(
  scopeId: string,
  drilldown: PackagedScoreDrilldown | undefined,
  activeTab: DrilldownTab,
  focusables: Map<string, HTMLButtonElement>,
  onSelectTab: (tab: DrilldownTab, focusKey: string) => void,
): HTMLElement {
  const container = el("div", "drilldown");
  const toolbar = el("div", "toolbar");
  const tabs: readonly { id: DrilldownTab; label: string }[] = [
    { id: "report", label: "Report" },
    { id: "score", label: "Score JSON" },
    { id: "review", label: "Review Packet" },
  ];
  for (const tab of tabs) {
    const focusKey = `tab:${scopeId}:${tab.id}`;
    const btn = el(
      "button",
      activeTab === tab.id ? "active" : undefined,
      tab.label,
    );
    btn.type = "button";
    setAttr(btn, "data-focus-key", focusKey);
    setAttr(btn, "aria-pressed", activeTab === tab.id ? "true" : "false");
    focusables.set(focusKey, btn);
    btn.addEventListener("click", () => {
      onSelectTab(tab.id, focusKey);
    });
    toolbar.appendChild(btn);
  }
  container.appendChild(toolbar);

  const pre = el("pre", "drilldown-pre");
  if (!drilldown) {
    pre.textContent = "Packaged drilldown artifact unavailable.";
  } else if (activeTab === "report") {
    pre.textContent = drilldown.reportMd || "(empty report.md)";
  } else if (activeTab === "score") {
    pre.textContent = drilldown.scoreJson;
  } else {
    pre.textContent = drilldown.reviewPacketJson;
  }
  container.appendChild(pre);
  return container;
}

function renderCandidateCard(
  cand: CandidateComparison,
  drilldown: PackagedScoreDrilldown | undefined,
  activeTab: DrilldownTab,
  focusables: Map<string, HTMLButtonElement>,
  onSelectTab: (tab: DrilldownTab, focusKey: string) => void,
): HTMLElement {
  const card = el("section", "card");
  card.appendChild(
    el("h2", undefined, `${cand.id}: ${cand.label} (${cand.status})`),
  );

  if (cand.warnings.length > 0) {
    const warnList = el("ul");
    for (const w of cand.warnings) {
      warnList.appendChild(el("li", "tr-regressed", w));
    }
    card.appendChild(warnList);
  }

  card.appendChild(el("h3", undefined, "Hard Gates"));
  const gateTable = el("table");
  const gHead = el("thead");
  const gHeadRow = el("tr");
  for (const h of ["Hard Gate", "Transition", "Reason"]) {
    gHeadRow.appendChild(el("th", undefined, h));
  }
  gHead.appendChild(gHeadRow);
  gateTable.appendChild(gHead);
  const gBody = el("tbody");
  for (const gate of cand.hardGateDiffs) {
    const tr = el("tr");
    tr.appendChild(el("td", undefined, `${gate.id} — ${gate.label}`));
    tr.appendChild(el("td", transitionClass(gate.transition), gate.transition));
    tr.appendChild(el("td", undefined, gate.candidateReason));
    gBody.appendChild(tr);
  }
  gateTable.appendChild(gBody);
  card.appendChild(gateTable);

  card.appendChild(el("h3", undefined, "Dimensions"));
  const dimTable = el("table");
  const dHead = el("thead");
  const dHeadRow = el("tr");
  for (const h of ["Dimension", "Type", "Gate", "Transition", "Reason"]) {
    dHeadRow.appendChild(el("th", undefined, h));
  }
  dHead.appendChild(dHeadRow);
  dimTable.appendChild(dHead);
  const dBody = el("tbody");
  for (const dim of cand.dimensionDiffs) {
    const tr = el("tr");
    tr.appendChild(el("td", undefined, `${dim.id} — ${dim.label}`));
    tr.appendChild(el("td", undefined, dim.type));
    tr.appendChild(el("td", undefined, dim.gate ? "gate" : "info"));
    tr.appendChild(el("td", dimensionClass(dim), dim.transition));
    tr.appendChild(el("td", undefined, dim.candidateReason));
    dBody.appendChild(tr);
  }
  dimTable.appendChild(dBody);
  card.appendChild(dimTable);

  if (cand.telemetryDeltas.length > 0) {
    card.appendChild(el("h3", undefined, "Telemetry"));
    const telTable = el("table");
    const tHead = el("thead");
    const tHeadRow = el("tr");
    for (const h of ["Metric", "Baseline", "Candidate", "Delta"]) {
      tHeadRow.appendChild(el("th", undefined, h));
    }
    tHead.appendChild(tHeadRow);
    telTable.appendChild(tHead);
    const tBody = el("tbody");
    for (const metric of cand.telemetryDeltas) {
      const tr = el("tr");
      tr.appendChild(el("td", undefined, metric.key));
      tr.appendChild(
        el(
          "td",
          undefined,
          metric.baseline === null ? "N/A" : String(metric.baseline),
        ),
      );
      tr.appendChild(
        el(
          "td",
          undefined,
          metric.candidate === null ? "N/A" : String(metric.candidate),
        ),
      );
      const deltaText =
        metric.delta === null
          ? "N/A"
          : `${metric.delta > 0 ? "+" : ""}${String(metric.delta)}`;
      tr.appendChild(el("td", undefined, deltaText));
      tBody.appendChild(tr);
    }
    telTable.appendChild(tBody);
    card.appendChild(telTable);
  }

  card.appendChild(el("h3", undefined, "Artifacts"));
  card.appendChild(
    renderDrilldownPanel(
      cand.id,
      drilldown,
      activeTab,
      focusables,
      onSelectTab,
    ),
  );

  return card;
}

export function mountCompareViewer(
  root: HTMLElement,
  payload: CompareViewerPayload,
): void {
  const { manifest, drilldowns } = payload;
  let activeFilter: FilterKind = "all";
  let baselineTab: DrilldownTab = "report";
  const candidateTabs = new Map<string, DrilldownTab>();

  const render = (explicitFocusKey?: string): void => {
    const activeEl =
      typeof document !== "undefined" ? (document.activeElement ?? null) : null;
    const inheritedFocusKey =
      activeEl !== null &&
      typeof (activeEl as Partial<HTMLElement>).getAttribute === "function"
        ? (activeEl as HTMLElement).getAttribute("data-focus-key")
        : null;
    const targetFocusKey = explicitFocusKey ?? inheritedFocusKey;
    const focusables = new Map<string, HTMLButtonElement>();

    root.replaceChildren();
    if (manifest.warnings.length > 0) {
      root.appendChild(renderWarningsCard(manifest.warnings));
    }
    root.appendChild(renderSummaryCard(manifest));
    root.appendChild(renderAxisMatrixCard(manifest));

    const baselineCard = el("section", "card");
    baselineCard.appendChild(
      el("h2", undefined, `Baseline Artifacts — ${manifest.baseline.label}`),
    );
    baselineCard.appendChild(
      renderDrilldownPanel(
        "baseline",
        drilldowns.baseline,
        baselineTab,
        focusables,
        (tab, focusKey) => {
          baselineTab = tab;
          render(focusKey);
        },
      ),
    );
    root.appendChild(baselineCard);

    const toolbar = el("div", "toolbar");
    const filters: readonly { id: FilterKind; label: string }[] = [
      { id: "all", label: "All" },
      { id: "regressed", label: "Regressed" },
      { id: "improved", label: "Improved" },
      { id: "unchanged", label: "Unchanged" },
    ];
    for (const f of filters) {
      const focusKey = `filter:${f.id}`;
      const btn = el(
        "button",
        activeFilter === f.id ? "active" : undefined,
        f.label,
      );
      btn.type = "button";
      setAttr(btn, "data-focus-key", focusKey);
      setAttr(btn, "aria-pressed", activeFilter === f.id ? "true" : "false");
      focusables.set(focusKey, btn);
      btn.addEventListener("click", () => {
        activeFilter = f.id;
        render(focusKey);
      });
      toolbar.appendChild(btn);
    }
    root.appendChild(toolbar);

    const visible = manifest.candidates.filter(
      (c) => activeFilter === "all" || c.status === activeFilter,
    );
    if (visible.length === 0) {
      const empty = el("section", "card");
      empty.appendChild(
        el("p", "meta", "No candidates match the selected filter."),
      );
      root.appendChild(empty);
    } else {
      for (const cand of visible) {
        const tab = candidateTabs.get(cand.id) ?? "report";
        root.appendChild(
          renderCandidateCard(
            cand,
            drilldowns[cand.id],
            tab,
            focusables,
            (nextTab, focusKey) => {
              candidateTabs.set(cand.id, nextTab);
              render(focusKey);
            },
          ),
        );
      }
    }

    if (targetFocusKey) {
      const nextFocused = focusables.get(targetFocusKey);
      if (nextFocused && typeof nextFocused.focus === "function") {
        nextFocused.focus();
      }
    }
  };

  render();
}

/* c8 ignore start */
if (typeof document !== "undefined") {
  const dataEl = document.getElementById("ipab-eval-data");
  const appEl = document.getElementById("app");
  if (dataEl && appEl && dataEl.textContent) {
    const raw = JSON.parse(dataEl.textContent) as
      CompareViewerPayload | CompareManifest;
    const payload: CompareViewerPayload =
      "manifest" in raw ? raw : { manifest: raw, drilldowns: {} };
    mountCompareViewer(appEl, payload);
  }
}
/* c8 ignore stop */
