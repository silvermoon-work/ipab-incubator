import type {
  CandidateComparison,
  CompareManifest,
  StatusTransition,
} from "../types.js";

type FilterKind = "all" | "regressed" | "improved" | "unchanged";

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

function transitionClass(transition: StatusTransition): string {
  if (transition === "PASS->FAIL") return "tr-regressed";
  if (transition === "FAIL->PASS") return "tr-improved";
  return "tr-same";
}

function verdictBadge(verdict: "PASS" | "FAIL"): HTMLSpanElement {
  return el(
    "span",
    verdict === "PASS" ? "badge badge-pass" : "badge badge-fail",
    verdict,
  );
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
    "Dimensions",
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
    const cidCell = el("td");
    cidCell.appendChild(el("code", undefined, cand.scoreCid));
    row.appendChild(cidCell);
    tbody.appendChild(row);
  }

  table.appendChild(tbody);
  card.appendChild(table);
  return card;
}

function renderCandidateCard(cand: CandidateComparison): HTMLElement {
  const card = el("section", "card");
  const title = el(
    "h2",
    undefined,
    `${cand.id}: ${cand.label} (${cand.status})`,
  );
  card.appendChild(title);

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

  const dimTable = el("table");
  const dHead = el("thead");
  const dHeadRow = el("tr");
  for (const h of ["Dimension", "Transition", "Candidate Reason"]) {
    dHeadRow.appendChild(el("th", undefined, h));
  }
  dHead.appendChild(dHeadRow);
  dimTable.appendChild(dHead);
  const dBody = el("tbody");
  for (const dim of cand.dimensionDiffs) {
    const tr = el("tr");
    tr.appendChild(el("td", undefined, `${dim.id} — ${dim.label}`));
    tr.appendChild(el("td", transitionClass(dim.transition), dim.transition));
    tr.appendChild(el("td", undefined, dim.candidateReason));
    dBody.appendChild(tr);
  }
  dimTable.appendChild(dBody);
  card.appendChild(dimTable);

  if (cand.telemetryDeltas.length > 0) {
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
      tr.appendChild(el("td", undefined, String(metric.baseline)));
      tr.appendChild(el("td", undefined, String(metric.candidate)));
      const sign = metric.delta > 0 ? "+" : "";
      tr.appendChild(el("td", undefined, `${sign}${String(metric.delta)}`));
      tBody.appendChild(tr);
    }
    telTable.appendChild(tBody);
    card.appendChild(telTable);
  }

  return card;
}

export function mountCompareViewer(
  root: HTMLElement,
  manifest: CompareManifest,
): void {
  let activeFilter: FilterKind = "all";

  const render = (): void => {
    root.replaceChildren();
    root.appendChild(renderSummaryCard(manifest));

    const toolbar = el("div", "toolbar");
    const filters: readonly { id: FilterKind; label: string }[] = [
      { id: "all", label: "All" },
      { id: "regressed", label: "Regressed" },
      { id: "improved", label: "Improved" },
      { id: "unchanged", label: "Unchanged" },
    ];
    for (const f of filters) {
      const btn = el(
        "button",
        activeFilter === f.id ? "active" : undefined,
        f.label,
      );
      btn.type = "button";
      btn.addEventListener("click", () => {
        activeFilter = f.id;
        render();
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
      return;
    }
    for (const cand of visible) {
      root.appendChild(renderCandidateCard(cand));
    }
  };

  render();
}

/* c8 ignore start */
if (typeof document !== "undefined") {
  const dataEl = document.getElementById("ipab-eval-data");
  const appEl = document.getElementById("app");
  if (dataEl && appEl && dataEl.textContent) {
    const manifest = JSON.parse(dataEl.textContent) as CompareManifest;
    mountCompareViewer(appEl, manifest);
  }
}
/* c8 ignore stop */
