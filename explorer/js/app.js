"use strict";
(() => {
  const E = Explorer,
    $ = (id) => document.getElementById(id),
    client = new E.Client(),
    S = {
      sources: new Map(),
      specs: new Map(),
      contexts: new Map(),
      context: null,
      page: "overview",
      results: new Map(),
      filterStates: new Map(),
      populations: [],
      revision: 0,
      currentTask: null,
      table: {
        offset: 0,
        sort: "count",
        direction: "desc",
        word: "",
        minFrequency: null,
        maxFrequency: null,
        minOE: null,
        maxOE: null,
      },
      windowOffset: 0,
      elementOffset: 0,
      comparison: null,
      plots: [],
      mapReady: false,
      plotPages: new Map(),
      mapFrame: null,
      loadGeneration: 0,
      rowsPerPage: 25,
      details: new Map(),
      columns: new Map(),
      spectrumView: {
        mode: "top",
        metric: "frequency_selected",
        limit: 30,
        hideAbsent: false,
      },
      windowMode: "compact",
      elementFilter: {},
    };
  window.KmeromicsExplorer = { state: S, client };
  const node = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const btn = (label, fn, cls) => {
    const b = node("button", label, cls);
    b.type = "button";
    b.onclick = fn;
    return b;
  };
  const viewMetadata = (r) => ({
    ...r.metadata,
    context: { ...r.metadata.context, normalization: S.context.normalization },
  });
  const fmt = (x) =>
    x === null || x === undefined
      ? "NA"
      : typeof x === "string" && /^\d+$/.test(x)
        ? BigInt(x).toLocaleString("en-US")
        : typeof x === "number"
          ? Number.isInteger(x)
            ? x.toLocaleString("en-US")
            : x === 0
              ? "0"
              : Math.abs(x) < 0.0001 || Math.abs(x) > 1e7
                ? x.toExponential(4)
                : Number(x.toPrecision(6)).toLocaleString("en-US")
          : String(x);
  const source = () => S.sources.get(S.context?.sourceId),
    signature = (type) => E.signature(S.context, type),
    result = (type) => (S.context ? S.results.get(signature(type)) : null);
  const displayRecord = (key) => {
    const r = source()?.records.find((r) => r.key === key || r.id === key);
    return r?.header || r?.id || String(key).replace(/^user\|/, "");
  };
  const storageBytes = (n) =>
    n < 1024
      ? n.toLocaleString("en-US") + " B"
      : n < 1048576
        ? (n / 1024).toFixed(1) + " KiB"
        : (n / 1048576).toFixed(2) + " MiB";
  let operation = null;
  function inlineMessage(text, error = false) {
    const active = document.activeElement;
    const parent =
      active?.closest("article, .panel, .page-head, .toolbar, section, main") ||
      ($("source-panel").hidden ? $("content") : $("source-panel"));
    let el = parent.querySelector(":scope > .operation-feedback");
    if (!el) {
      el = node("p", undefined, "operation-feedback");
      el.setAttribute("role", "status");
      parent.append(el);
    }
    el.textContent = text;
    el.style.color = error ? "#944128" : "";
    return el;
  }
  function status(text, error = false) {
    $("status").textContent = text;
    $("status").style.color = error ? "#944128" : "";
    if (error) inlineMessage(text, true);
  }
  const leavingWarning = (event) => {
    if (operation) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (
      !operation ||
      !link ||
      link.download ||
      link.target === "_blank" ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const url = new URL(link.href, location.href);
    if (
      url.origin === location.origin &&
      url.pathname === location.pathname &&
      url.search === location.search &&
      url.hash
    )
      return;
    event.preventDefault();
    const dialog = document.createElement("dialog"),
      message = node(
        "p",
        "An operation is currently in progress. Leaving this page may interrupt processing.",
      );
    dialog.append(
      message,
      btn("Stay on page", () => {
        dialog.close();
        dialog.remove();
      }),
      btn("Leave page", () => {
        dialog.close();
        dialog.remove();
        window.removeEventListener("beforeunload", leavingWarning);
        location.assign(url.href);
      }),
    );
    dialog.addEventListener("cancel", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  });
  function beginOperation(id, label, foreground = true) {
    const feedback = inlineMessage(label);
    const button = foreground
      ? document.activeElement?.closest("button")
      : null;
    operation = {
      id,
      started: performance.now(),
      feedback,
      button,
      foreground,
    };
    S.currentTask = id;
    window.addEventListener("beforeunload", leavingWarning);
    if (button) button.disabled = true;
    $("cancel").hidden = false;
    $("cancel").disabled = false;
    $("progress").hidden = false;
    $("progress").removeAttribute("value");
    $("status").closest(".statusbar").classList.add("operation-active");
    status(label);
    const elapsed = () =>
      ($("elapsed").textContent =
        Math.floor((performance.now() - operation.started) / 1000) +
        " s elapsed");
    elapsed();
    operation.timer = setInterval(elapsed, 1000);
  }
  function endOperation(id, error) {
    if (operation?.id !== id) return;
    clearInterval(operation.timer);
    const seconds = (performance.now() - operation.started) / 1000;
    $("elapsed").textContent =
      (seconds < 1 ? "<1" : Math.floor(seconds)) + " s elapsed";
    if (operation.button) operation.button.disabled = false;
    operation.feedback.textContent = error
      ? error.cancelled || error.name === "AbortError"
        ? "Operation cancelled."
        : error.message
      : "Operation completed.";
    operation = null;
    window.removeEventListener("beforeunload", leavingWarning);
    S.currentTask = null;
    $("cancel").hidden = true;
    $("cancel").disabled = true;
    $("progress").hidden = true;
    $("status").closest(".statusbar").classList.remove("operation-active");
  }
  function progress(value) {
    if (!operation || operation.cancelling) return;
    $("progress").hidden = false;
    const percent = E.progressPercent(value);
    const bar = $("progress");
    if (percent === null) bar.removeAttribute("value");
    else if (!bar.hasAttribute("value") || bar.value !== percent / 100)
      bar.value = percent / 100;
    const text =
      (value.phase || "Processing") +
      (value.record ? " · " + displayRecord(value.record) : "") +
      (percent !== null
        ? ` · ${percent}% · ${fmt(value.done)} / ${fmt(value.total)} ${value.unit || "bp"}`
        : "") +
      (value.bases !== undefined
        ? ` · ${fmt(value.bases)} bp processed`
        : value.bytes !== undefined
          ? ` · ${fmt(value.bytes)} bytes processed`
          : value.records !== undefined
            ? ` · ${fmt(value.records)} source records`
            : "");
    status(text);
    operation.feedback.textContent = text;
  }
  async function request(method, args, options = {}) {
    const foreground = [
      "load",
      "annotate",
      "geneCatalog",
      "sampleSpectrum",
      "run",
      "elements",
      "comparison",
      "libraryVerify",
      "libraryDelete",
      "libraryRemoveAnnotations",
      "releaseCore",
    ].includes(method);
    if (foreground && operation && !operation.foreground) {
      client.cancel(operation.id);
      endOperation(
        operation.id,
        new DOMException("Result view superseded", "AbortError"),
      );
    }
    if (foreground && operation)
      throw Error("An operation is already running. Wait or cancel it first.");
    // Result paging must not steal cancellation from an active scientific task.
    const q = client.request(method, args, {
      ...options,
      started: (id) => {
        if (foreground)
          beginOperation(
            id,
            method === "load"
              ? "Reading file · preparing data…"
              : "Preparing data…",
          );
        options.started?.(id);
      },
      progress: (value) => {
        if (operation?.id === q.id) progress(value);
        options.progress?.(value);
      },
    });
    const viewTimer =
      method === "spectrumView"
        ? setTimeout(() => {
            if (!operation)
              beginOperation(q.id, "Preparing result view…", false);
          }, 150)
        : null;
    try {
      const value = await q.promise;
      if (foreground) {
        const diagnostic = {
          method,
          worker_roundtrip_ms: performance.now() - operation.started,
          cached_result: value?.cacheHit === true,
          timings_origin: value?.cacheHit
            ? "original computation (reused result)"
            : "current operation",
          timings:
            value?.metadata?.timings ||
            value?.timings ||
            value?.diagnostics ||
            null,
        };
        S.lastOperation = diagnostic;
        requestAnimationFrame(() => {
          if (S.lastOperation === diagnostic) {
            S.lastOperation.result_to_paint_ms = performance.now() - finished;
            $("performance-log").textContent = JSON.stringify(
              S.lastOperation,
              null,
              2,
            );
          }
        });
      }
      const finished = performance.now();
      return value;
    } catch (error) {
      endOperation(q.id, error);
      throw error;
    } finally {
      clearTimeout(viewTimer);
      endOperation(q.id);
    }
  }
  function fail(error) {
    if (error.cancelled || error.name === "AbortError")
      status("Cancelled · partial output is not a completed analysis");
    else status(error.message, true);
  }
  function changed(visual = false) {
    if ($("feature-strand-help"))
      $("feature-strand-help").hidden = S.context?.strand !== 4;
    contextSummary();
    if (!visual) {
      S.revision++;
      $("context-state").textContent = "Parameters changed · run to calculate";
    } else
      $("context-state").textContent = "Display changed · raw counts reused";
    if (S.context) S.contexts.set(S.context.sourceId, S.context);
    render();
  }
  function head(title, text, action) {
    const el = node("div", undefined, "page-head"),
      left = node("div");
    left.append(node("h2", title), node("p", text));
    if (S.context?.strand === 4) {
      left.append(
        node(
          "small",
          "Feature strand (5′→3′). Individual Element Statistics counts overlapping objects independently; coordinate analyses use a unique orientation-resolved union. Unknown directions and opposing-strand overlaps are excluded.",
        ),
      );
      const current = result(
        {
          overview: "overview",
          statistics: "spectrum",
          distribution: "distribution",
          search: "search",
          elements: "elements",
        }[S.page],
      );
      if (current?.metadata?.feature_strand) {
        const detail = node("details");
        detail.append(
          node("summary", "Feature strand diagnostics"),
          node("pre", JSON.stringify(current.metadata.feature_strand, null, 2)),
        );
        left.append(detail);
      }
    }
    el.append(left);
    if (action) el.append(action);
    $("content").append(el);
    return el;
  }
  function panel(title) {
    const p = node("section", undefined, "panel");
    if (title) p.append(node("h3", title));
    $("content").append(p);
    return p;
  }
  function metricUnit() {
    return (
      {
        count: "k-mer occurrences / window",
        frequency_selected: "occurrences / eligible selected start",
        contribution_source: "occurrences / original eligible start",
        per_kb_selected: "occurrences / 1,000 selected bp",
        observed_expected: "observed / iid expected",
      }[S.context?.normalization] || ""
    );
  }
  function controls(items) {
    const el = node("div", undefined, "actions");
    for (const x of items) el.append(x);
    return el;
  }
  function legacyTable(parent, headers, rows) {
    const wrap = node("div", undefined, "table-wrap"),
      t = node("table"),
      thead = node("thead"),
      tr = node("tr");
    for (const h of headers) tr.append(node("th", h));
    thead.append(tr);
    t.append(thead);
    const body = node("tbody");
    for (const row of rows) {
      const tr = node("tr");
      for (const value of row) {
        const td = node("td");
        value instanceof Node
          ? td.append(value)
          : (td.textContent = fmt(value));
        tr.append(td);
      }
      body.append(tr);
    }
    t.append(body);
    wrap.append(t);
    parent.append(wrap);
    return wrap;
  }
  function statCards(parent, items) {
    const cards = node("div", undefined, "cards");
    for (const [label, value] of items) {
      const card = node("div", undefined, "stat");
      const strong = node("strong", fmt(value));
      strong.title = String(value ?? "NA");
      card.append(strong, node("span", label));
      cards.append(card);
    }
    parent.append(cards);
  }
  function select(label, options, value, onchange) {
    const l = node("label", label),
      s = node("select");
    s.setAttribute("aria-label", label);
    for (const [v, t] of options) {
      const o = node("option", t);
      o.value = v;
      s.append(o);
    }
    s.value = value;
    s.onchange = () => onchange(s.value);
    l.append(s);
    return l;
  }
  function input(label, value, onchange, type = "text") {
    const l = node("label", label),
      i = node("input");
    i.setAttribute("aria-label", label);
    i.type = type;
    i.value = value ?? "";
    i.onchange = () => onchange(i.value);
    l.append(i);
    return l;
  }
  function effectiveWord() {
    const w = S.context.words.includes(S.elementWord)
      ? S.elementWord
      : S.context.words[0];
    return S.context.strand === 2 && E.rc(w) < w ? E.rc(w) : w;
  }
  function lazyPage(target, args) {
    return new Promise((resolve, reject) =>
      queueMicrotask(() => {
        const d = target.closest("details");
        const start = () => {
          if (!target.isConnected) return;
          if (!d || d.open) {
            d?.removeEventListener("toggle", start);
            request("page", args).then(resolve, reject);
          }
        };
        if (d) d.addEventListener("toggle", start);
        start();
      }),
    );
  }
  function selectElements(r, a, b, metric, range = {}) {
    S.elementFilter = {
      ...S.elementFilter,
      metric,
      minimum: Math.min(a, b),
      maximum: Math.max(a, b),
      maximumExclusive: !!range.maximumExclusive,
    };
    render();
    const details = $("content").querySelector(
      'details[data-disclosure="Individual objects"]',
    );
    if (details) {
      details.open = true;
      details.scrollIntoView({ block: "nearest" });
    }
  }
  function disclosure(title, parent = $("content"), open = false) {
    const d = node("details", undefined, "disclosure"),
      summary = node("summary", title),
      body = node("div", undefined, "disclosure-body"),
      key = S.page + "|" + title;
    d.dataset.disclosure = title;
    d.dataset.stateKey = key;
    d.open = S.details.has(key) ? S.details.get(key) : open;
    d.append(summary, body);
    d.ontoggle = () => {
      if (d.isConnected) S.details.set(key, d.open);
    };
    parent.append(d);
    return body;
  }
  function fold(element, title) {
    const parent = element.parentElement;
    if (!parent) return;
    const marker = node("span");
    parent.insertBefore(marker, element);
    const body = disclosure(title, parent);
    marker.replaceWith(body.parentElement);
    body.append(element);
    return body;
  }
  function contextSummary() {
    if (!S.context || !source()) return;
    const c = S.context,
      d = source(),
      records =
        c.records.length === d.records.length
          ? "All chromosomes / sequences"
          : c.records
              .map((key) => d.records.find((r) => r.key === key)?.id || key)
              .slice(0, 2)
              .join(", ") +
            (c.records.length > 2 ? ` +${c.records.length - 2}` : "");
    const summary = $("research-summary");
    summary.replaceChildren(
      node(
        "span",
        d.name + " · " + (records || "No sequences"),
        "dataset-summary",
      ),
      node(
        "span",
        `k = ${c.k} · ${c.words.join(", ") || "No selected words"} · ${c.expression}`,
        "parameters-summary",
      ),
    );
    summary.title = summary.textContent;
  }
  function mirrorSelects(root = document) {
    for (const select of root.querySelectorAll("select")) {
      let output = select.nextElementSibling;
      if (!output?.classList.contains("selected-value")) {
        output = node("span", undefined, "selected-value");
        output.setAttribute("aria-hidden", "true");
        select.after(output);
        select.addEventListener("change", () => {
          output.textContent = select.selectedOptions[0]?.textContent || "";
        });
      }
      output.textContent = select.selectedOptions[0]?.textContent || "";
      output.hidden = output.textContent.length < 24;
    }
  }
  function pagerState(pager, offset, total, limit = S.rowsPerPage) {
    const buttons = pager.querySelectorAll(":scope>button");
    if (buttons[0]) buttons[0].disabled = offset <= 0;
    if (buttons[1]) buttons[1].disabled = offset + limit >= total;
  }
  function table(parent, headers, rows) {
    const host = node("div", undefined, "data-table"),
      tools = node("div", undefined, "table-options");
    parent.append(host);
    host.append(tools);
    const key = S.page + "|" + headers.join("|"),
      hidden =
        S.columns.get(key) ||
        new Set(
          headers.filter((h) =>
            [
              "Reverse complement",
              "RC count",
              "Contribution",
              "/ 1,000 bp",
              "iid probability",
              "Selected metric",
            ].includes(h),
          ),
        );
    S.columns.set(key, hidden);
    const columnBody = disclosure("Columns", tools);
    headers.forEach((h) => {
      const label = node("label"),
        check = node("input");
      check.type = "checkbox";
      check.checked = !hidden.has(h);
      check.onchange = () => {
        check.checked ? hidden.delete(h) : hidden.add(h);
        paint();
      };
      label.append(check, document.createTextNode(h));
      columnBody.append(label);
    });
    let offset = 0;
    const independent = !!parent.closest(".km-annotations");
    let pageSize = S.rowsPerPage;
    const selectRows = select(
      "Rows",
      [
        [25, "25"],
        [50, "50"],
        [100, "100"],
        [200, "200"],
      ],
      S.rowsPerPage,
      (v) => {
        if (independent) {
          pageSize = Number(v);
          offset = 0;
          paint();
          return;
        }
        S.rowsPerPage = Number(v);
        S.table.offset = 0;
        S.windowOffset = 0;
        S.windowPage = null;
        S.elementOffset = 0;
        render();
      },
    );
    tools.append(selectRows);
    const paging = node("div", undefined, "table-pages");
    host.append(paging);
    let wrapper;
    function paint() {
      wrapper?.remove();
      const visible = rows.slice(offset, offset + pageSize),
        columns = headers
          .map((h, i) => ({ h, i }))
          .filter(({ h }) => !hidden.has(h));
      wrapper = legacyTable(
        host,
        columns.map((c) => c.h),
        visible.map((row) => columns.map((c) => typeof row[c.i] === "function" ? row[c.i]() : row[c.i])),
      );
      for (const [index, tr] of [
        ...wrapper.querySelectorAll("tbody tr"),
      ].entries())
        for (const [col, td] of [...tr.children].entries()) {
          const raw = visible[index]?.[columns[col].i];
          if (!(raw instanceof Node) && typeof raw !== "function") {
            td.title = String(raw ?? "NA");
            td.dataset.exact = String(raw ?? "NA");
          }
        }
      paging.replaceChildren();
      if (rows.length > pageSize)
        paging.append(
          btn("Previous rows", () => {
            offset = Math.max(0, offset - pageSize);
            paint();
          }),
          node(
            "span",
            `${offset + 1}–${Math.min(rows.length, offset + pageSize)} / ${rows.length}`,
          ),
          btn("Next rows", () => {
            offset = Math.min(
              Math.floor(Math.max(0, rows.length - 1) / pageSize) *
                pageSize,
              offset + pageSize,
            );
            paint();
          }),
        );
      pagerState(paging, offset, rows.length, pageSize);
      paging.hidden = rows.length <= pageSize;
    }
    paint();
    return wrapper;
  }
  function checkbox(label, checked, onchange) {
    const l = node("label", undefined, "check-control"),
      i = node("input");
    i.type = "checkbox";
    i.checked = checked;
    i.onchange = () => onchange(i.checked);
    l.append(i, document.createTextNode(label));
    return l;
  }
  function statistics() {
    legacyStatistics();
    const root = $("content"),
      r = result("spectrum"),
      notes = root.querySelector(".panel"),
      bar = root.querySelector(".toolbar"),
      target = [...root.querySelectorAll(":scope > .panel")][1];
    root.querySelector(".page-head p").textContent =
      "Explore word abundance, frequency and enrichment in the selected population.";
    const technical = disclosure("Technical details", root);
    technical.append(notes.firstElementChild);
    root.querySelector(".page-head").after(notes);
    if (!r) return;
    const chart = node("section", undefined, "spectrum-display");
    notes.after(chart);
    const settings = node("div", undefined, "toolbar");
    chart.append(settings);
    const view = S.spectrumView;
    if (view.mode === "full" && r.countsSize > 1024) view.mode = "top";
    view.hideAbsent = !!S.table.hideAbsent;
    settings.append(
      select(
        "Spectrum view",
        [
          ["top", "Most represented"],
          ["full", "Full spectrum (≤1,024)"],
          ["rank", "Ranked frequency"],
          ["histogram", "Metric histogram"],
          ["oe", "O/E distribution"],
        ],
        view.mode,
        (v) => {
          view.mode = v;
          render();
        },
      ),
      select(
        "Chart metric",
        [
          ["count", "Count"],
          ["frequency_selected", "Relative frequency"],
          ["contribution_source", "Source contribution"],
          ["per_kb_selected", "Per 1,000 bp"],
          ["observed_expected", "O/E"],
        ],
        view.metric,
        (v) => {
          view.metric = v;
          render();
        },
      ),
      select(
        "Displayed k-mers",
        [
          [20, "20"],
          [30, "30"],
          [50, "50"],
          [100, "100"],
          [500, "500"],
          [1000, "1,000"],
        ],
        view.limit,
        (v) => {
          view.limit = Number(v);
          render();
        },
      ),
      checkbox("Hide absent k-mers", view.hideAbsent, (v) => {
        S.table.hideAbsent = v;
        render();
      }),
    );
    const fixedMetric = settings.querySelectorAll("select")[1];
    if (["rank", "oe"].includes(view.mode)) {
      fixedMetric.value =
        view.mode === "rank" ? "frequency_selected" : "observed_expected";
      fixedMetric.disabled = true;
    }
    settings.querySelectorAll("select")[2].disabled = view.mode !== "top";
    settings.querySelector('option[value="full"]').disabled =
      r.countsSize > 1024;
    const output = node("div");
    chart.append(output);
    const plotSettings = disclosure("Plot settings", chart);
    plotSettings.append(settings);
    const details = disclosure("Spectrum table", root);
    if (bar) {
      const advanced = disclosure("Table filters", details);
      advanced.append(
        bar,
        input(
          "Maximum O/E",
          S.table.maxOE,
          (v) => {
            S.table.maxOE = v === "" ? null : Number(v);
            S.table.offset = 0;
            render();
          },
          "number",
        ),
      );
    }
    if (target) details.append(target);
    request("spectrumView", {
      id: r.id,
      ...view,
      metric:
        view.mode === "rank"
          ? "frequency_selected"
          : view.mode === "oe"
            ? "observed_expected"
            : view.metric,
    })
      .then((data) => {
        if (!chart.isConnected) return;
        notes.replaceChildren();
        statCards(notes, [
          ["Selected bp", data.summary.selected_bp],
          ["Eligible starts", data.summary.eligible_starts],
          [
            r.metadata.context.strand === 2
              ? "Possible RC classes"
              : "Possible k-mers",
            data.summary.possible,
          ],
          ["Detected", data.summary.present],
          ["Absent", data.summary.absent],
        ]);
        output.append(
          node(
            "p",
            data.rule + (data.missing ? ` · NA: ${fmt(data.missing)}` : ""),
            "note",
          ),
        );
        S.plots.push(
          E.mountPlot(
            output,
            {
              title: {
                top:
                  data.metric === "observed_expected"
                    ? "Highest O/E k-mers"
                    : "Most represented k-mers",
                full: "Complete spectrum",
                rank: "Ranked frequency",
                histogram: "Metric distribution",
                oe: "O/E distribution",
              }[view.mode],
              kind: data.kind,
              categoryLabels: ["top", "full"].includes(view.mode)
                ? data.points.map((p) => p.word)
                : undefined,
              unit:
                {
                  frequency_selected: "count / selected start",
                  count: "occurrences",
                  contribution_source: "count / original start",
                  per_kb_selected: "occurrences / 1,000 bp",
                  observed_expected: "O/E",
                }[data.unit] || data.unit,
              xLabel: ["histogram", "oe"].includes(view.mode)
                ? view.mode === "oe"
                  ? "Observed / expected"
                  : view.metric
                : view.mode === "rank"
                  ? "Rank"
                  : "Word order",
              minimum: 0,
              series: [
                {
                  label:
                    view.mode === "rank"
                      ? "Selected-start frequency"
                      : {
                          frequency_selected: "Relative frequency",
                          count: "Count",
                          contribution_source: "Source contribution",
                          per_kb_selected: "Per 1,000 bp",
                          observed_expected: "O/E",
                        }[data.metric],
                  points: data.points,
                },
              ],
            },
            {
              metadata: {
                ...viewMetadata(r),
                display: { ...view, metric: data.metric, rule: data.rule },
              },
              onPoint: (x) => {
                if (!["top", "full"].includes(view.mode)) return;
                const point = data.points.find((p) => p.x <= x && x < p.end);
                if (!point) return;
                let info = output.querySelector(".point-inspector");
                if (!info) {
                  info = node("div", undefined, "point-inspector");
                  output.append(info);
                }
                info.replaceChildren(
                  node("strong", point.word),
                  node(
                    "span",
                    `Count ${point.count}; ${data.unit}: ${fmt(point.y)}`,
                  ),
                  btn("Select k-mer", () => {
                    S.context.words = [point.word];
                    $("selected-words").value = point.word;
                    contextSummary();
                  }),
                  btn("Explore distribution", () => {
                    S.context.words = [point.word];
                    $("selected-words").value = point.word;
                    S.page = "distribution";
                    render();
                  }),
                );
              },
            },
          ),
        );
        status("Chart updated · original counters reused");
      })
      .catch(fail);
    const definitions = disclosure(
      "Scientific definitions and denominators",
      technical,
    );
    definitions.append(
      node(
        "p",
        "Frequency uses eligible selected starts; source contribution uses eligible starts before the structural mask. O/E uses the selected canonical composition under the iid model. NA is undefined. Separate-strand charts show the forward array; reverse counts remain available in the table and full export.",
      ),
      ...(r.masks?.some((m) => m.partial)
        ? [
            node(
              "p",
              "Partial structural result. Unknown annotation positions are excluded from selected intervals and eligible-source denominators; ALL reference analysis is unaffected.",
              "warning",
            ),
          ]
        : []),
      ...(r.metadata.feature_strand
        ? [
            node(
              "p",
              "Feature strand (5′→3′): " +
                (r.metadata.feature_strand.population ||
                  "annotation-oriented elements"),
            ),
            node("pre", JSON.stringify(r.metadata.feature_strand, null, 2)),
          ]
        : []),
      node("pre", JSON.stringify({ stats: r.pooled, masks: r.masks }, null, 2)),
    );
  }
  function windowTable(r) {
    const body = disclosure("Raw window table"),
      controlsRow = node("div", undefined, "toolbar");
    body.append(controlsRow);
    controlsRow.append(
      select(
        "Window table layout",
        [
          ["compact", "Compact · one row per window"],
          ["detailed", "Detailed · one row per word"],
        ],
        S.windowMode,
        (v) => {
          S.windowMode = v;
          render();
        },
      ),
    );
    const rows =
        S.windowPage?.id === r.id && S.windowPage.offset === S.windowOffset
          ? S.windowPage.rows
          : r.windows.slice(S.windowOffset, S.windowOffset + S.rowsPerPage),
      multiple = r.metadata.ranges.length > 1,
      words = rows[0]?.rows.map((v) => v.word) || [],
      metric = S.context.normalization;
    const pager = controls([
      btn("Previous windows", () =>
        loadWindows(r, Math.max(0, S.windowOffset - S.rowsPerPage)),
      ),
      node(
        "span",
        `${S.windowOffset + 1}–${Math.min(r.windowCount, S.windowOffset + S.rowsPerPage)} / ${r.windowCount} windows`,
      ),
      btn("Next windows", () => loadWindows(r, S.windowOffset + S.rowsPerPage)),
    ]);
    pagerState(pager, S.windowOffset, r.windowCount);
    body.append(pager);
    if (S.windowMode === "compact")
      table(
        body,
        [...(multiple ? ["Record"] : []), "Window", ...words, "Map"],
        rows.map((w) => [
          ...(multiple ? [displayRecord(w.record)] : []),
          `${fmt(w.start)}–${fmt(w.end)}`,
          ...w.rows.map((v) => (metric === "count" ? v.count : v[metric])),
          btn("Map", () => goMap(w.record, w.start, w.end)),
        ]),
      );
    else
      table(
        body,
        [
          "Record",
          "Window",
          "Word",
          "Count",
          "Selected starts",
          "Source starts",
          "Selected bp",
          "Frequency",
          "Contribution",
          "Per 1,000 bp",
          "iid probability",
          "O/E",
          "Map",
        ],
        rows.flatMap((w) =>
          w.rows.map((v) => [
            displayRecord(w.record),
            `${w.start}–${w.end}`,
            v.word,
            v.count,
            r.type === "search"
              ? w.stats.selected_query_starts
              : w.stats.selected_starts,
            r.type === "search"
              ? w.stats.source_query_starts
              : w.stats.source_starts,
            w.stats.selected,
            v.frequency_selected,
            v.contribution_source,
            v.per_kb_selected,
            v.iid_probability,
            v.observed_expected,
            btn("Map", () => goMap(w.record, w.start, w.end)),
          ]),
        ),
      );
    body.append(node("p", "Displayed metric: " + metricUnit(), "note"));
    body.append(
      node(
        "p",
        `Window ${r.metadata.context.window} bp, step ${r.metadata.context.step} bp · ${r.metadata.context.window === r.metadata.context.step ? "non-overlapping bins" : "overlapping/sliding windows"} · NA has no defined denominator. Full export always includes every window and word.`,
        "note",
      ),
    );
  }
  async function inspectWindow(r, record, coordinate, parent) {
    const data = await client.call("windowAt", {
      id: r.id,
      record,
      coordinate,
    });
    if (!parent.isConnected) return;
    let body = parent.querySelector(".point-inspector");
    if (!body) {
      body = node("section", undefined, "point-inspector");
      parent.append(body);
    }
    body.replaceChildren(
      node("strong", `${displayRecord(record)} · ${Math.floor(coordinate)} bp`),
    );
    for (const w of data.rows) {
      body.append(
        node(
          "p",
          `[${w.start}, ${w.end}) · selected bp ${w.stats.selected}; source starts ${r.type === "search" ? w.stats.source_query_starts : w.stats.source_starts}; selected starts ${r.type === "search" ? w.stats.selected_query_starts : w.stats.selected_starts}`,
        ),
      );
      for (const row of w.rows)
        body.append(
          node(
            "span",
            `${row.word}: count ${row.count}; frequency ${fmt(row.frequency_selected)}; O/E ${fmt(row.observed_expected)} `,
          ),
        );
      body.append(
        btn("Open interval in Genome Map", () => goMap(record, w.start, w.end)),
      );
    }
    if (data.overlapping > data.rows.length)
      body.append(
        node(
          "p",
          `Showing ${data.rows.length} of ${data.overlapping} overlapping windows; all remain in export.`,
        ),
      );
    const raw = disclosure("Window statistics", body);
    raw.append(node("pre", JSON.stringify(data.rows, null, 2)));
  }
  function modernize() {
    contextSummary();
    mirrorSelects($("research"));
    $("resource-controls").append($("mask-mode").parentElement);
    const root = $("content");
    root.dataset.page = S.page;
    for (const p of [...root.querySelectorAll(":scope > .panel")]) {
      const title = p.querySelector("h3")?.textContent;
      if (
        [
          "Dataset identity",
          "Sequence inventory",
          "Optional gene and repeat annotation",
          "Individual objects",
          "Frequency and O/E differences (B − A)",
        ].includes(title)
      )
        fold(p, title);
    }
    // Keep every export capability, but group secondary actions behind one menu.
    const actions = root.querySelector(".page-head .actions");
    if (actions) {
      let menu = actions.querySelector(".export-menu");
      const extra = [...actions.querySelectorAll(":scope>button")].filter((b) =>
        b.textContent.startsWith("Export"),
      );
      if (extra.length && !menu) {
        menu = node("details", undefined, "export-menu");
        menu.append(
          node("summary", "Export"),
          node("div", undefined, "export-options"),
        );
        actions.append(menu);
      }
      for (const b of extra) menu.querySelector(".export-options").append(b);
    }
    if (S.page === "statistics") return;
    if (S.page === "overview") {
      const d = source(),
        r = result("overview"),
        chart = node("div", undefined, "plots-grid");
      root.querySelector(".page-head").after(chart);
      if (r) {
        S.plots.push(
          E.mountPlot(
            chart,
            {
              title: "Selected population · nucleotide composition",
              kind: "bars",
              unit: "canonical bases",
              xLabel: "Nucleotide",
              categoryLabels: ["A", "C", "G", "T"],
              series: [
                {
                  label: "A / C / G / T",
                  points: r.pooled.bases.map((n, i) => ({
                    x: i,
                    end: i + 1,
                    y: Number(n),
                    label: "ACGT"[i],
                  })),
                },
              ],
            },
            { metadata: viewMetadata(r) },
          ),
        );
      } else
        chart.append(
          node(
            "p",
            "Dataset lengths are known. Compute selected composition to measure A, C, G, T and ambiguity for the active mask.",
            "note",
          ),
        );
      const reference = root.querySelector(":scope>.cards");
      if (reference) root.querySelector(".page-head").after(reference);
      const computed = [...root.querySelectorAll(":scope>.panel")].find(
        (p) =>
          p.querySelector("h3")?.textContent === "Computed selected population",
      );
      if (computed) {
        const selected = node("section", undefined, "selected-summary");
        selected.append(
          node("h3", "Selected structural population"),
          computed.querySelector(".cards"),
        );
        chart.before(selected);
        fold(computed, "Composition and chromosome details");
      }
      const availability = node(
        "p",
        `Annotation layers · Genes: ${d.categories.some((c) => ["gene", "genes"].includes(c.label.toLowerCase())) ? "provided" : "not provided"} · Repeats/families: ${d.categories.some((c) => c.kind === "family" || c.label.toLowerCase().includes("repeat")) ? "provided" : "not provided"}`,
        "note",
      );
      if (reference) reference.after(availability);
      const chosen = d.records
        .filter((rec) => S.context.records.includes(rec.key))
        .slice(0, 40);
      if (chosen.length === 1)
        statCards(chart, [
          [
            displayRecord(chosen[0].key) +
              " · reference length (" +
              E.coordinateLabel(chosen[0].length) +
              ")",
            chosen[0].length,
          ],
        ]);
      else {
        const largest = Math.max(...chosen.map((r) => r.length), 0),
          factor = largest >= 1e6 ? 1e6 : largest >= 1e3 ? 1e3 : 1,
          unit = factor === 1e6 ? "Mb" : factor === 1e3 ? "kb" : "bp";
        S.plots.push(
          E.mountPlot(chart, {
            title:
              "Reference sequence lengths · " +
              (S.context.records.length > 40
                ? "first 40 selected records (display sample)"
                : "selected records"),
            kind: "bars",
            unit: "reference " + unit,
            xLabel: "Chromosomes / Sequences",
            categoryLabels: chosen.map((r) => r.id),
            series: [
              {
                label: "Reference length (not selected-mask length)",
                points: chosen.map((rec, i) => ({
                  x: i,
                  end: i + 1,
                  y: rec.length / factor,
                  label: displayRecord(rec.key),
                })),
              },
            ],
          }),
        );
      }
    }
    if (S.page === "distribution" || S.page === "search") {
      const primary =
        root.querySelector(".page-head .actions") ||
        root.querySelector(".page-head>button");
      const firstBar = root.querySelector(":scope>.toolbar");
      if (primary && firstBar) firstBar.append(primary);
      const bars = [...root.querySelectorAll(":scope > .toolbar")];
      if (S.page === "distribution" && bars.length > 1)
        fold(bars[1], "Plot settings");
      if (S.page === "search") {
        const windowBar = bars[1];
        if (windowBar) {
          const body = fold(windowBar, "Distribution settings");
          root.append(body.parentElement);
        }
        const r = result("search");
        if (r) {
          const chart = node("div", undefined, "plots-grid");
          root.querySelector(".cards")?.after(chart);
          if (r.records.length === 1)
            statCards(chart, [
              [
                displayRecord(r.records[0].record) + " · matches",
                r.records[0].match_count,
              ],
            ]);
          else
            S.plots.push(
              E.mountPlot(
                chart,
                {
                  title: "Matches by chromosome",
                  kind: "bars",
                  unit: "exact matches",
                  xLabel: "Chromosomes / Sequences",
                  categoryLabels: r.records.map((e) => displayRecord(e.record)),
                  series: [
                    {
                      label: "All matches",
                      points: r.records.map((e, i) => ({
                        x: i,
                        end: i + 1,
                        y: Number(e.match_count),
                        label: displayRecord(e.record),
                      })),
                    },
                  ],
                },
                { metadata: viewMetadata(r) },
              ),
            );
          S.plots.push(
            E.mountPlot(
              chart,
              {
                title: "Coordinate preview · orientation",
                kind: "scatter",
                coordinate: true,
                unit: "orientation",
                xLabel: "Reference coordinate",
                minimum: -1.2,
                maximum: 1.2,
                series: r.records.map((record) => ({
                  label: displayRecord(record.record) + " · preview",
                  points: r.matches
                    .filter((m) => m.record === record.record)
                    .map((m) => ({
                      x: Number(m.start),
                      y: m.orientation,
                      label: `${displayRecord(m.record)} [${m.start}, ${m.end})`,
                      record: m.record,
                      start: Number(m.start),
                      end: Number(m.end),
                    })),
                })),
              },
              {
                metadata: viewMetadata(r),
                onPoint: (x) => {
                  const m = r.matches.reduce(
                    (best, m) =>
                      !best ||
                      Math.abs(Number(m.start) - x) <
                        Math.abs(Number(best.start) - x)
                        ? m
                        : best,
                    null,
                  );
                  if (m) goMap(m.record, Number(m.start), Number(m.end));
                },
              },
            ),
          );
          const p = [...root.querySelectorAll(":scope>.panel")].find(
            (p) =>
              p.querySelector("h3")?.textContent === "Matches by chromosome",
          );
          if (p) fold(p, "Match coordinates and chromosome totals");
        }
      }
    }
    if (S.page === "elements") {
      const bar = root.querySelector(":scope>.toolbar"),
        run = root.querySelector(".page-head>button");
      if (bar && run) bar.append(run);
      const r = result("elements");
      if (r) {
        const p = root.querySelector(":scope>.panel");
        if (p) {
          const tables = [...p.querySelectorAll(":scope>.data-table")];
          for (const t of tables)
            fold(
              t,
              r.elementMode === "union"
                ? "Union statistics table"
                : "Element quantiles and denominators",
            );
        }
        if (r.elementMode === "individual") {
          const description = root.querySelector(".page-head p");
          const technical = disclosure(
            "Population definition and technical details",
            root,
          );
          technical.append(description.textContent);
          description.textContent =
            "Compare the frequencies and enrichment of genomic elements.";
          if (p) {
            const interpretation = p.querySelector(":scope>p");
            if (interpretation) technical.append(interpretation);
            for (const detail of [
              ...p.querySelectorAll(":scope>details.disclosure"),
            ])
              root.append(detail);
          }
          if (p)
            statCards(p, [
              ["Analysed elements", r.total],
              [
                "Mean frequency",
                r.summaries.find((s) => s.word === effectiveWord())?.mean,
              ],
              [
                "Median",
                r.summaries.find((s) => s.word === effectiveWord())?.median,
              ],
              [
                "q25 / q75",
                `${fmt(r.summaries.find((s) => s.word === effectiveWord())?.q25)} / ${fmt(r.summaries.find((s) => s.word === effectiveWord())?.q75)}`,
              ],
            ]);
          const plots = root.querySelector(".plots-grid");
          if (plots) {
            const controlsRow = node("div", undefined, "toolbar");
            const selection = disclosure("Element selection", root);
            selection.append(controlsRow);
            controlsRow.append(
              select(
                "Element k-mer",
                S.context.words.map((word) => [word, word]),
                S.context.words.includes(S.elementWord)
                  ? S.elementWord
                  : S.context.words[0],
                (value) => {
                  S.elementWord = value;
                  render();
                },
              ),
              input("Find object ID", S.elementFilter.query || "", (v) => {
                S.elementFilter.query = v;
                S.elementOffset = 0;
                loadElementPage(r, "frequency", "desc", 0);
              }),
              select(
                "Element measure",
                [
                  ["frequency_selected", "Frequency"],
                  ["observed_expected", "O/E"],
                ],
                S.elementFilter.metric || "frequency_selected",
                (v) => {
                  S.elementFilter.metric = v;
                  loadElementPage(r, "frequency", "desc", 0);
                },
              ),
              input(
                "Minimum selected value",
                S.elementFilter.minimum ?? "",
                (v) => {
                  S.elementFilter.minimum = v === "" ? null : Number(v);
                  loadElementPage(r, "frequency", "desc", 0);
                },
                "number",
              ),
              input(
                "Maximum selected value",
                S.elementFilter.maximum ?? "",
                (v) => {
                  S.elementFilter.maximum = v === "" ? null : Number(v);
                  S.elementFilter.maximumExclusive = false;
                  loadElementPage(r, "frequency", "desc", 0);
                },
                "number",
              ),
              btn("Clear selection", () => {
                S.elementFilter = {};
                render();
              }),
            );
            client
              .call("elementPlots", {
                id: r.id,
                word: effectiveWord(),
                metric: "observed_expected",
              })
              .then((data) => {
                if (!plots.isConnected) return;
                const oe = node("div", undefined, "oe-chart");
                plots.append(oe);
                if (data.summary)
                  statCards(oe, [
                    ["Mean O/E", data.summary.mean],
                    ["Median O/E", data.summary.median],
                    [
                      "q25 / q75 O/E",
                      `${fmt(data.summary.q25)} / ${fmt(data.summary.q75)}`,
                    ],
                  ]);
                S.plots.push(
                  E.mountPlot(
                    oe,
                    {
                      title: "O/E across individual elements",
                      kind: "bars",
                      unit: "elements",
                      xLabel: "Observed / expected",
                      series: [
                        {
                          label: `${data.word} · NA ${data.missing}`,
                          points: data.bins.map((b) => ({
                            x: b.start,
                            end: b.end,
                            y: b.count,
                          })),
                        },
                      ],
                    },
                    {
                      metadata: viewMetadata(r),
                      onRange: (a, b, range) =>
                        selectElements(r, a, b, "observed_expected", range),
                    },
                  ),
                );
              })
              .catch(fail);
          }
        } else if (r.selectedRows) {
          const definition = disclosure(
              "Population definition and technical details",
              root,
            ),
            description = root.querySelector(".page-head p");
          definition.append(description.textContent);
          description.textContent =
            "Measure word frequencies in the genomic interval union.";
          if (p) {
            const interpretation = p.querySelector(":scope>p");
            if (interpretation) definition.append(interpretation);
            for (const detail of [
              ...p.querySelectorAll(":scope>details.disclosure"),
            ])
              root.append(detail);
          }
          const chart = node("div");
          p?.after(chart);
          S.plots.push(
            E.mountPlot(
              chart,
              {
                title: "Frequency in the genomic interval union",
                kind: "bars",
                unit: "frequency / eligible selected start",
                xLabel: "Selected word",
                categoryLabels: r.selectedRows.map((row) => row.word),
                series: [
                  {
                    label: "Pooled population",
                    points: r.selectedRows.map((v, i) => ({
                      x: i,
                      end: i + 1,
                      y: v.frequency_selected,
                      label: v.word,
                    })),
                  },
                ],
              },
              { metadata: viewMetadata(r) },
            ),
          );
        }
      }
    }
    if (S.page === "comparison" && S.comparison) {
      const r = S.comparison,
        chart = root.querySelector(".plots-grid");
      if (chart) {
        for (const [metric, title] of [
          ["frequency", "Frequency difference · B − A"],
          ["oe", "O/E difference · B − A"],
        ])
          S.plots.push(
            E.mountPlot(
              chart,
              {
                title,
                kind: "bars",
                unit: metric === "oe" ? "Δ O/E" : "Δ selected-start frequency",
                xLabel: "Code-spaced display sample",
                series: [
                  {
                    label: "B − A · display sample",
                    points: r.scatter.map((p, i) => {
                      const values = metric === "oe" ? p.oes : p.values;
                      return {
                        x: i,
                        end: i + 1,
                        y:
                          values?.[0] != null && values?.[1] != null
                            ? values[1] - values[0]
                            : null,
                        label: p.word,
                      };
                    }),
                  },
                ],
              },
              { metadata: r.populations },
            ),
          );
        const definition = [...root.querySelectorAll(":scope>.panel")].find(
          (p) =>
            p.querySelector("h3")?.textContent === "Independent populations",
        );
        if (definition) {
          for (const small of definition.querySelectorAll("small")) {
            small.textContent = small.textContent
              .split(" · ")
              .slice(0, -1)
              .join(" · ");
          }
          const t = definition.querySelector(".data-table");
          if (t) fold(t, "Correlation details");
        }
        if (definition) {
          statCards(
            definition,
            r.correlations.map((v) => [
              "Pearson r · " +
                S.populations[v.a]?.label +
                " / " +
                S.populations[v.b]?.label,
              v.value,
            ]),
          );
          const warning = definition.querySelector(".warning");
          const technical = disclosure(
            "Scientific interpretation and provenance",
            root,
          );
          if (warning) technical.append(warning);
          technical.append(node("pre", JSON.stringify(r.populations, null, 2)));
          definition.append(
            node(
              "p",
              "Correlation is not evidence of evolutionary relatedness.",
              "note",
            ),
          );
          const corr = definition.querySelector("details.disclosure");
          if (corr) root.append(corr);
        }
        const detail = root.querySelector(
          'details[data-disclosure="Frequency and O/E differences (B − A)"]',
        );
        if (detail) chart.after(detail);
      }
    }
    if (S.page === "map") {
      const info = root.querySelector(":scope>.panel");
      if (info) fold(info, "Map details");
    }
    // Put external table navigation above bounded scroll regions.
    for (const pages of root.querySelectorAll(".table-pages"))
      if (
        pages.parentElement.classList.contains("panel") &&
        pages.parentElement.querySelector(".data-table")
      )
        pages.parentElement.insertBefore(
          pages,
          pages.parentElement.querySelector(".data-table"),
        );
    mirrorSelects(root);
  }

  function actionsExport(id, kind, formats = ["tsv", "csv", "json"]) {
    const menu = node("details", undefined, "export-menu"),
      summary = node("summary", "Export"),
      body = node("div", undefined, "export-options");
    menu.append(summary, body);
    body.append(node("small", "Full results · independent of display filters"));
    for (const format of formats)
      body.append(
        btn(format.toUpperCase(), () => {
          menu.open = false;
          exportResult({ id, kind, format });
        }),
      );
    return menu;
  }
  async function exportResult(args) {
    if (operation)
      return status(
        "An operation is already running. Wait or cancel it first.",
        true,
      );
    try {
      const value = await E.exportFile(
        client,
        {
          ...args,
          normalization: S.context?.normalization,
          context: structuredClone(S.context),
        },
        {
          preferFile: true,
          progress,
          started: (id) => {
            beginOperation(id, "Preparing export…");
          },
          savePart: (name, blob) =>
            new Promise((resolve, reject) => {
              S.partAbort = () =>
                reject(new DOMException("Export cancelled", "AbortError"));
              const p = $("part-download");
              p.hidden = false;
              p.replaceChildren(
                node("h3", "Large export · bounded download parts"),
                node(
                  "p",
                  "Save this part to continue. Parts concatenate in order; keep the metadata sidecar. This fallback avoids retaining the whole export in memory.",
                ),
                btn(
                  "Save " + name,
                  () => {
                    E.download(name, blob);
                    p.hidden = true;
                    S.partAbort = null;
                    resolve();
                  },
                  "primary",
                ),
              );
            }),
        },
      );
      if (value)
        status(
          `Export completed · ${fmt(value.rows)} rows · ${fmt(value.bytes)} bytes`,
        );
    } catch (e) {
      fail(e);
    } finally {
      if (operation) endOperation(operation.id);
    }
  }
  async function load(spec, genomePage = "overview") {
    if (operation?.foreground)
      return status(
        "An operation is already running. Wait or cancel it first.",
        true,
      );
    const generation = ++S.loadGeneration;
    try {
      status("Reading source metadata…");
      const d = await request("load", spec);
      if (generation !== S.loadGeneration) return;
      S.sources.set(d.id, d);
      S.specs.set(d.id, spec);
      S.context = S.contexts.get(d.id) || E.newContext(d);
      S.context.sourceFingerprint = d.fingerprint;
      const first = d.records.find((r) => r.available?.length) || d.records[0];
      S.context.records = [first.key];
      if (
        d.kind === "compact" &&
        !E.complete(first.available, 0, first.length)
      ) {
        S.context.rangeStart = first.available[0]?.[0] || 0;
        S.context.rangeEnd = first.available[0]?.[1] ?? first.length;
      }
      const size = first.length;
      S.context.window = Math.max(
        1,
        [10, 100, 1000, 10000, 100000, 1000000].find((w) => w >= size / 200) ||
          Math.ceil(size / 200),
      );
      S.context.step = S.context.window;
      if (d.categories.length)
        S.context.module.elements.category =
          d.categories.find(
            (c) =>
              c.id === "gene" ||
              c.label.toLowerCase() === "gene" ||
              c.label === "Genes",
          )?.id || d.categories[0].id;
      S.contexts.set(d.id, S.context);
      S.revision++;
      $("research").hidden = !!window.KMeromicsV2;
      $("source-panel").hidden = true;
      $("library-panel").hidden = true;
      S.page = "overview";
      if (window.KMeromicsV2) window.KMeromicsV2.open(d, genomePage);
      else {
        syncControls();
        render();
      }
      window.scrollTo({ top: 0 });
      status(`${d.name} loaded · sequence content is lazy/streamed; no upload`);
      return d;
    } catch (e) {
      if (!e.cancelled && e.name !== "AbortError") {
        const detail =
          "Could not load " + (spec.file?.name || "dataset") + ": " + e.message;
        e.message = detail;
      }
      fail(e);
    }
  }
  function syncControls() {
    if (!S.context) return;
    const c = S.context;
    $("dataset-name").value = source().name;
    $("dataset-select").replaceChildren();
    for (const d of S.sources.values()) {
      const o = node("option", d.name);
      o.value = d.id;
      $("dataset-select").append(o);
    }
    $("dataset-select").value = c.sourceId;
    $("range-start").value = c.rangeStart;
    $("range-end").value = c.rangeEnd ?? "";
    $("k").value = c.k;
    $("selected-words").value = c.words.join(", ");
    $("strand").value = c.strand;
    let strandHelp = $("feature-strand-help");
    if (!strandHelp) {
      strandHelp = node("small");
      strandHelp.id = "feature-strand-help";
      $("strand").closest("label").append(strandHelp);
    }
    strandHelp.hidden = c.strand !== 4;
    strandHelp.textContent =
      "Uses annotation 5′→3′. Genomic unions exclude ambiguous orientation; individual elements retain independent overlaps. Choose an oriented feature category.";
    $("normalization").value = c.normalization;
    $("memory").value = c.memoryMiB;
    $("filter-expression").value = c.expression;
    $("mask-mode").value = c.maskMode;
    $("filter-summary").textContent = c.expression;
    renderRecords();
    renderFilters();
    contextSummary();
  }
  function renderRecords(offset = 0) {
    if (!Number.isInteger(offset)) offset = 0;
    const q = $("record-filter").value.toLowerCase(),
      list = $("record-list");
    list.replaceChildren();
    const records = source().records.filter((r) =>
      (r.species + " " + r.id).toLowerCase().includes(q),
    );
    if (records.length > 100) {
      if (offset) list.append(btn("Previous 100", () => renderRecords(offset - 100)));
      if (offset + 100 < records.length)
        list.append(btn("Next 100", () => renderRecords(offset + 100)));
    }
    for (const r of records.slice(offset, offset + 100)) {
      const l = node("label"),
        check = node("input");
      check.type = "checkbox";
      check.checked = S.context.records.includes(r.key);
      check.onchange = () => {
        S.context.records = check.checked
          ? [...S.context.records, r.key]
          : S.context.records.filter((k) => k !== r.key);
        $("scope-summary").textContent =
          "Chromosomes / Sequences · " + S.context.records.length + " selected";
        changed();
      };
      l.append(
        check,
        node(
          "span",
          `${r.species} · ${r.header || r.id} · ${fmt(r.length)} bp${r.analysisScope === "not analyzed" ? " · annotation not analyzed" : ""}`,
        ),
      );
      list.append(l);
    }
    $("scope-summary").textContent =
      "Chromosomes / Sequences · " + S.context.records.length + " selected";
  }
  function renderFilters() {
    const list = $("filter-categories"),
      q = $("category-search").value.toLowerCase();
    list.replaceChildren();
    const categories = source()?.categories || [],
      filtered = categories.filter((c) =>
        (c.label + " " + c.id).toLowerCase().includes(q),
      );
    for (const c of filtered.slice(0, 100)) {
      const row = node("div", undefined, "category-row"),
        label = node("span", c.label);
      label.title = c.id + " · " + c.provenance;
      row.append(label);
      const selector = select(
        "",
        [
          ["none", "No filter"],
          ["include", "Include"],
          ["exclude", "Exclude"],
        ],
        S.filterStates.get(c.id) || "none",
        (value) => S.filterStates.set(c.id, value),
      );
      selector
        .querySelector("select")
        .setAttribute("aria-label", "Filter " + c.label);
      row.append(selector);
      list.append(row);
    }
    if (!categories.length)
      list.append(
        node(
          "p",
          "No structural annotation supplied. Unfiltered sequence analysis is available.",
        ),
      );
    if (filtered.length > 100)
      list.append(
        node("p", "Refine the category/family search to view more results."),
      );
  }
  function selection() {
    const c = S.context;
    E.assert(c, "Load a dataset");
    E.assert(c.records.length, "Select at least one chromosome/contig");
    E.assert(Number.isInteger(c.k) && c.k >= 1 && c.k <= 12, "k must be 1..12");
    E.parseExpression(c.expression);
    return structuredClone(c);
  }
  async function analyze(type) {
    try {
      const c = selection(),
        rev = S.revision,
        started = performance.now();
      const method = type === "elements" ? "elements" : "run",
        args = method === "run" ? { context: c, module: type } : { context: c };
      const r = await request(method, args);
      if (rev !== S.revision) {
        status(
          "Finished result belongs to older parameters; current view was not replaced.",
        );
        return;
      }
      S.results.set(E.signature(c, type), r);
      while (S.results.size > 6)
        S.results.delete(S.results.keys().next().value);
      if (type === "distribution" || type === "search") {
        S.windowOffset = 0;
        S.windowPage = null;
      }
      $("engine-status").textContent =
        `Core ${E.CORE} · ${r.metadata.core_variant || "WASM"} · device only`;
      $("context-state").textContent = r.cacheHit
        ? "Cached result · counts reused"
        : "Completed · " + (performance.now() - started).toFixed(0) + " ms";
      if (type === "mask") {
        showMask(r);
        status("Selection metrics calculated");
      } else render();
      status(
        `${type} completed${r.cacheHit ? " (cache hit)" : ""} · ${(performance.now() - started).toFixed(1)} ms current request`,
      );
    } catch (e) {
      fail(e);
    }
  }
  function showMask(r) {
    const total = r.masks.reduce(
        (a, m) => ({
          source: a.source + m.source_length,
          selected: a.selected + m.selected_length,
          intervals: a.intervals + m.continuous_intervals,
        }),
        { source: 0, selected: 0, intervals: 0 },
      ),
      starts = r.masks.every(
        (m) => m.eligible_starts !== null && m.eligible_starts !== undefined,
      )
        ? String(r.masks.reduce((n, m) => n + BigInt(m.eligible_starts), 0n))
        : null;
    const target = $("mask-summary");
    target.replaceChildren();
    statCards(target, [
      ["Selected bp", total.selected],
      [
        "Coverage %",
        total.source ? (100 * total.selected) / total.source : null,
      ],
      ["Intervals", total.intervals],
      ["Eligible starts", starts],
    ]);
    const unknown = r.masks.reduce((n, m) => n + (m.unknown_length || 0), 0);
    if (unknown)
      target.append(
        node(
          "p",
          `${fmt(unknown)} bp with unknown annotation membership excluded. This structural result is partial; no unknown positions are treated as negative membership.`,
          "warning",
        ),
      );
    const detail = disclosure("Per-record selection metrics", target);
    detail.append(node("pre", JSON.stringify(r.masks, null, 2)));
  }
  function render() {
    if (!S.context) return;
    if (window.KMeromicsV2 && location.hash.startsWith("#analysis") &&
        location.hash.split("/")[1] !== S.page)
      history.replaceState(null, "", "#analysis/" + S.page);
    const renderStarted = performance.now();
    for (const details of $("content").querySelectorAll(
      "details[data-state-key]",
    ))
      S.details.set(details.dataset.stateKey, details.open);
    for (const p of S.plots) p.dispose?.();
    S.plots = [];
    $("content").replaceChildren();
    document
      .querySelectorAll("#navigation button")
      .forEach((b) => b.classList.toggle("active", b.dataset.page === S.page));
    const nav = $("navigation"),
      active = nav.querySelector(".active");
    if (active) {
      active.setAttribute("aria-current", "page");
      if (active.offsetLeft < nav.scrollLeft)
        nav.scrollLeft = active.offsetLeft;
      else if (
        active.offsetLeft + active.offsetWidth >
        nav.scrollLeft + nav.clientWidth
      )
        nav.scrollLeft =
          active.offsetLeft + active.offsetWidth - nav.clientWidth;
    }
    for (const button of nav.children)
      if (button !== active) button.removeAttribute("aria-current");
    $("filter-summary").textContent = S.context.expression;
    const page = {
      overview: overview,
      statistics: statistics,
      distribution: distribution,
      search: searchPage,
      elements: elements,
      comparison: comparison,
      map: mapPage,
    }[S.page];
    page?.();
    if (S.page === "comparison" && S.comparison?.timings)
      $("content")
        .querySelector(".page-head")
        ?.append(
          node(
            "small",
            "Comparison time: " +
              (S.comparison.timings.total_ms / 1000).toFixed(2) +
              " s",
            "analysis-time",
          ),
        );
    const completed = result(
      {
        statistics: "spectrum",
        overview: "overview",
        distribution: "distribution",
        search: "search",
        elements: "elements",
      }[S.page],
    );
    if (completed?.metadata?.timings)
      $("content")
        .querySelector(".page-head")
        ?.append(
          node(
            "small",
            "Calculation time: " +
              (completed.metadata.timings.total_ms / 1000).toFixed(2) +
              " s · original completed analysis",
            "analysis-time",
          ),
        );
    modernize();
    if (S.lastOperation && S.lastOperation.dom_render_ms === undefined)
      S.lastOperation.dom_render_ms = performance.now() - renderStarted;
  }
  function overview() {
    const d = source(),
      r = result("overview"),
      actions = controls([
        btn(
          "Compute selected composition",
          () => analyze("overview"),
          "primary",
        ),
        btn("Export selected fragments FASTA", () =>
          exportResult({ format: "fasta", kind: "sequence" }),
        ),
      ]);
    head(
      "Overview",
      "Reference metadata is shown immediately. Composition and eligible starts require a sequence scan; structural filters apply to that scan.",
      actions,
    );
    statCards($("content"), [
      ["Sequences / contigs", d.records.length],
      ["Reference length (bp)", d.records.reduce((n, r) => n + r.length, 0)],
      ["Selected sequences", S.context.records.length],
      ["Structural categories", d.categories.length],
    ]);
    const info = panel("Dataset identity");
    table(
      info,
      ["Dataset", "Assembly", "Fingerprint", "Scope"],
      [
        [
          d.name,
          d.assembly,
          d.fingerprint,
          d.subset
            ? "Measured subset — unavailable DNA is not fabricated"
            : d.kind === "local"
              ? "User-supplied sequence"
              : "Manifest-defined reference",
        ],
      ],
    );
    if (r) {
      showMask(r);
      const p = panel("Computed selected population");
      statCards(p, [
        ["Selected bp", r.pooled.selected],
        ["Canonical bp", r.pooled.canonical],
        ["Ambiguous bp", r.pooled.ambiguous],
        [
          "GC (supplementary)",
          r.composition.GC === null ? null : 100 * r.composition.GC,
        ],
      ]);
      table(
        p,
        [
          "A",
          "C",
          "G",
          "T",
          "GC fraction",
          "AT fraction",
          "GC-skew",
          "AT-skew",
        ],
        [
          [
            ...r.pooled.bases,
            r.composition.GC,
            r.composition.AT,
            r.composition.GC_skew,
            r.composition.AT_skew,
          ],
        ],
      );
      table(
        p,
        [
          "Record",
          "Range length",
          "Selected bp",
          "A",
          "C",
          "G",
          "T",
          "Ambiguous",
        ],
        r.records.map((e) => [
          displayRecord(e.record),
          e.stats.length,
          e.stats.selected,
          ...e.stats.bases,
          e.stats.ambiguous,
        ]),
      );
    }
    const p = panel("Sequence inventory");
    table(
      p,
      [
        "Select",
        "Sequence",
        "Assembly",
        "Length (bp)",
        "Sequence availability",
        "Annotation scope",
      ],
      d.records.map((rec) => [
        () => btn(S.context.records.includes(rec.key) ? "Selected" : "Choose", () => {
          S.context.records = [rec.key];
          S.context.rangeStart = rec.available[0]?.[0] || 0;
          S.context.rangeEnd = E.complete(rec.available, 0, rec.length)
            ? null
            : (rec.available[0]?.[1] ?? null);
          syncControls();
          changed();
        }),
        rec.species + " · " + rec.id,
        rec.assembly,
        rec.length,
        rec.available.map(([a, b]) => `[${a},${b})`).join(", "),
        rec.analysisScope || "User annotation (optional)",
      ]),
    );
    if (window.KMeromicsV2) {
      p.append(btn("Annotations and reports", () => window.KMeromicsV2.annotations()));
      return;
    }
    annotationPanel(panel("Optional gene and repeat annotation"), d);
  }

  // Shared view for the classic disclosure and the genome-scoped v2 page.
  // The Worker remains the sole owner of imports and report storage.
  function annotationPanel(ann, d, standalone = false) {
    const context = S.context;
    const refresh = (updated, message, timings) => {
      if (standalone) {
        window.KMeromicsV2.annotationUpdated(d, updated, message, timings);
      } else {
        syncControls();
        render();
      }
    };
    ann.append(
      node(
        "p",
        d.kind === "local"
          ? "Import GTF, GFF3, BED or RepeatMasker .out. Each file may be gzip compressed. Coordinates/record identifiers are validated before publication."
          : "Prepared package annotations remain immutable. Families and scientific IDs are read from the original manifest/catalog.",
      ),
    );
    if (d.kind === "local") {
      const files = node("input");
      files.type = "file";
      files.multiple = true;
      files.accept = ".gtf,.gff,.gff3,.bed,.out,.gz";
      files.id = "annotation-files";
      const mode = node("select");
      mode.id = "annotation-mode";
      for (const [value, label] of [
        ["resilient", "Resilient — isolate local issues"],
        ["strict", "Strict — stop on structural contradictions"],
      ]) {
        const option = node("option", label);
        option.value = value;
        mode.append(option);
      }
      const modeLabel = node("label", "Import mode");
      modeLabel.append(mode);
      ann.append(modeLabel);
      const release = node("input");
      release.type = "checkbox";
      release.checked = true;
      release.id = "release-before-annotation";
      const releaseLabel = node(
        "label",
        "Release cached calculations before import (reduces memory)",
      );
      releaseLabel.prepend(release);
      const optionsPanel = standalone
        ? disclosure("Advanced import settings", ann)
        : ann;
      optionsPanel.append(
        releaseLabel,
        node(
          "small",
          "This clears cached results and comparison populations, retaining genomes, annotations and exported files.",
        ),
      );
      const alias = node("textarea");
      alias.placeholder = 'Optional aliases JSON: {"chr1":"FASTA_record_id"}';
      alias.id = "annotation-aliases";
      const category = node("input");
      category.id = "bed-category";
      category.value = "intervals";
      category.setAttribute("aria-label", "BED category");
      const l = node("label", "BED category (declared by user)");
      l.append(category);
      const aliasLabel = node(
        "label",
        "Explicit identifier aliases (optional)",
      );
      aliasLabel.append(alias);
      if (standalone) {
        const fileLabel = node("label", "Annotation files");
        fileLabel.append(files);
        modeLabel.before(fileLabel);
      } else ann.append(files);
      optionsPanel.append(l, aliasLabel);
      ann.append(
        btn(
          "Import annotations",
          async () => {
            try {
              E.assert(
                files.files.length,
                "Choose annotation files before importing",
              );
              const options = {
                mode: mode.value,
                bedCategory: category.value || "intervals",
                aliases: alias.value.trim() ? JSON.parse(alias.value) : {},
                annotationMiB: Math.min(
                  128,
                  Math.max(16, context.memoryMiB - 32),
                ),
              };
              const pendingFiles = [...files.files];
              if (release.checked) {
                await request("releaseCore", {});
                S.results.clear();
                S.populations = [];
                if (!standalone) render();
              }
              const response = await request("annotate", {
                sourceId: d.id,
                files: pendingFiles,
                options,
              });
              S.sources.set(d.id, response.source);
              context.sourceFingerprint = response.source.fingerprint;
              S.results.clear();
              S.populations = S.populations.filter(
                (pop) => pop.sourceId !== d.id,
              );
              S.revision++;
              const message = `${response.quality?.status || "Import completed"} · ${fmt(response.elements)} objects · ${fmt(response.quality?.excluded_records || 0)} excluded source records`;
              refresh(response.source, message, response.timings);
              status(message);
            } catch (e) {
              if (e.annotationQuality) {
                try {
                  S.sources.set(
                    d.id,
                    await client.call("source", { id: d.id }),
                  );
                  refresh(S.sources.get(d.id), e.annotationQuality.status + " · " + e.message);
                } catch (refreshError) {
                  console.warn(refreshError);
                }
              }
              fail(e);
            }
          },
          "primary",
        ),
      );
    }
    const reports = d.annotationReports || [];
    if (standalone && reports.length) ann.append(node("h2", "Import reports"));
    for (const report of standalone ? [...reports].reverse() : reports) {
      const quality = node("details"),
        summary = node(
          "summary",
          report.status +
            " · " +
            fmt(report.read_records) +
            " source records · " +
            fmt(report.issue_entries) +
            " issues",
        );
      quality.append(summary);
      quality.append(
        node(
          "p",
          `${fmt(report.accepted_records)} accepted records; ${fmt(report.formed_objects)} objects; ${fmt(report.normalized_records)} normalized records; ${fmt(report.excluded_records)} excluded records; ${fmt(report.affected_dependent_records)} dependent records. ${(report.duration_ms / 1000).toFixed(1)} s.`,
        ),
      );
      if (report.partial)
        quality.append(
          node(
            "p",
            "Partial annotation: unknown structural membership is excluded from masks and eligible-start denominators. Unmasked reference analysis remains available.",
            "warning",
          ),
        );
      const filter = controls([]),
        code = node("input"),
        reference = node("input"),
        category = node("input"),
        body = node("div");
      code.placeholder = "Issue code";
      reference.placeholder = "Reference ID";
      category.placeholder = "Category";
      let offset = 0;
      const show = async () => {
        try {
          const page = await request("annotationIssues", {
            sourceId: d.id,
            reportId: report.id,
            offset,
            limit: 25,
            code: code.value,
            reference: reference.value,
            category: category.value,
          });
          body.replaceChildren(
            node(
              "p",
              `${offset + 1}–${Math.min(offset + 25, page.total)} of ${fmt(page.total)} issues`,
            ),
          );
          table(
            body,
            ["Code", "Reference", "Category", "ID", "Line", "Decision"],
            page.rows.map((e) => [
              e.code,
              e.reference,
              e.category,
              e.identifier,
              e.line,
              e.decision,
            ]),
          );
          for (const entry of page.rows) {
            const item = node("details");
            item.append(
              node("summary", `${entry.code} · line ${entry.line}`),
              node("pre", JSON.stringify(entry, null, 2)),
            );
            body.append(item);
          }
        } catch (e) {
          fail(e);
        }
      };
      filter.append(
        code,
        reference,
        category,
        btn("View issues", () => {
          offset = 0;
          show();
        }),
        btn("Previous", () => {
          offset = Math.max(0, offset - 25);
          show();
        }),
        btn("Next", () => {
          offset += 25;
          show();
        }),
      );
      quality.append(filter, body);
      for (const format of ["tsv", "json"])
        quality.append(
          btn("Export full report " + format.toUpperCase(), () =>
            exportResult({
              kind: "annotation-quality",
              sourceId: d.id,
              reportId: report.id,
              format,
            }),
          ),
        );
      ann.append(quality);
    }
    if (d.categories.length)
      table(
        standalone ? disclosure("Available categories · " + fmt(d.categories.length), ann) : ann,
        ["Category ID", "Available layer", "Kind"],
        d.categories.map((c) => [c.id, c.label, c.kind]),
      );
    if (d.annotationFiles?.length)
      table(
        standalone ? disclosure("Imported files · " + fmt(d.annotationFiles.length), ann) : ann,
        ["File", "Format", "SHA-256"],
        d.annotationFiles.map((f) => [f.name, f.format, f.sha256]),
      );
  }
  function legacyStatistics() {
    const r = result("spectrum");
    head(
      "K-mer Statistics",
      "Exact UInt64 spectra. Relative frequency and contribution to the source use different eligible-start denominators.",
      controls([
        btn("Calculate full spectrum", () => analyze("spectrum"), "primary"),
        ...(r
          ? [
              btn("Save comparison population", () => savePopulation(r)),
              actionsExport(r.id, "spectrum"),
            ]
          : []),
      ]),
    );
    const notes = panel();
    notes.append(
      node(
        "p",
        `k${S.context.k}: one dense UInt64 array ${((8 * 4 ** S.context.k) / 1048576).toFixed(3)} MiB. Pooled multi-record processing may need two; separate strands add arrays. Tables are paged in the Worker, not rendered as millions of DOM rows.`,
      ),
    );
    if (!r) {
      notes.append(node("p", "Choose the scope and filters, then calculate."));
      return;
    }
    showMask(r);
    statCards(notes, [
      ["Source eligible starts", r.pooled.source_starts],
      ["Selected eligible starts", r.pooled.selected_starts],
      ["Selected bp", r.pooled.selected],
      ["Spectrum bins", r.countsSize],
    ]);
    const bar = node("div", undefined, "toolbar");
    bar.append(
      select(
        "Order",
        [
          ["count", "Count / frequency"],
          ["observed_expected", "O/E"],
          ["word", "Word"],
        ],
        S.table.sort,
        (v) => {
          S.table.sort = v;
          S.table.offset = 0;
          render();
        },
      ),
      select(
        "Direction",
        [
          ["desc", "Highest first"],
          ["asc", "Lowest first"],
        ],
        S.table.direction,
        (v) => {
          S.table.direction = v;
          S.table.offset = 0;
          render();
        },
      ),
      input("Exact k-mer", S.table.word, (v) => {
        S.table.word = v.trim().toUpperCase();
        S.table.offset = 0;
        render();
      }),
      input(
        "Minimum frequency",
        S.table.minFrequency,
        (v) => {
          S.table.minFrequency = v === "" ? null : Number(v);
          S.table.offset = 0;
          render();
        },
        "number",
      ),
      input(
        "Maximum frequency",
        S.table.maxFrequency,
        (v) => {
          S.table.maxFrequency = v === "" ? null : Number(v);
          S.table.offset = 0;
          render();
        },
        "number",
      ),
      input(
        "Minimum O/E",
        S.table.minOE,
        (v) => {
          S.table.minOE = v === "" ? null : Number(v);
          S.table.offset = 0;
          render();
        },
        "number",
      ),
    );
    $("content").append(bar);
    const target = panel();
    target.append(node("p", "Paging counters…"));
    const stamp = S.revision,
      key = r.id;
    lazyPage(target, {
      id: r.id,
      options: {
        ...S.table,
        normalization: S.context.normalization,
        limit: S.rowsPerPage,
      },
    })
      .then((page) => {
        if (
          S.page !== "statistics" ||
          stamp !== S.revision ||
          result("spectrum")?.id !== key ||
          !target.isConnected
        )
          return;
        target.replaceChildren();
        table(
          target,
          [
            "Choose",
            "Word",
            "Reverse complement",
            "Count",
            "Selected metric",
            "RC count",
            "Frequency",
            "Contribution",
            "/ 1,000 bp",
            "iid probability",
            "O/E",
            "Explore",
          ],
          page.rows.map((row) => {
            const check = node("input");
            check.type = "checkbox";
            check.checked = S.context.words.includes(row.word);
            check.setAttribute("aria-label", "Select " + row.word);
            check.onchange = () => {
              S.context.words = check.checked
                ? [...new Set([...S.context.words, row.word])]
                : S.context.words.filter((w) => w !== row.word);
              $("selected-words").value = S.context.words.join(", ");
              contextSummary();
            };
            return [
              check,
              node("span", row.word, "mono"),
              row.reverse_complement,
              row.count,
              row.value,
              row.reverse_count,
              row.frequency_selected,
              row.contribution_source,
              row.per_kb_selected,
              row.iid_probability,
              row.observed_expected,
              controls([
                btn("Distribution", () => {
                  S.context.words = [row.word];
                  $("selected-words").value = row.word;
                  S.page = "distribution";
                  render();
                }),
                btn("Search", () => {
                  S.context.module.search.query = row.word;
                  S.page = "search";
                  render();
                }),
              ]),
            ];
          }),
        );
        const pager = node("div", undefined, "table-pages");
        pager.append(
          btn("Previous", () => {
            S.table.offset = Math.max(0, S.table.offset - S.rowsPerPage);
            render();
          }),
          node(
            "span",
            `${fmt(page.total ? page.offset + 1 : 0)}–${fmt(Math.min(page.total, page.offset + S.rowsPerPage))} / ${fmt(page.total)} · ranked pages bounded to 10,000; word order/export covers all`,
          ),
          btn("Next", () => {
            S.table.offset += S.rowsPerPage;
            render();
          }),
        );
        pagerState(
          pager,
          S.table.offset,
          Math.min(page.total, S.table.sort === "word" ? Infinity : 10000),
        );
        target.insertBefore(pager, target.querySelector(".data-table"));
      })
      .catch(fail);
  }
  function windowSettings() {
    const c = S.context,
      bar = node("div", undefined, "toolbar");
    bar.append(
      input(
        "Window size (bp)",
        c.window,
        (v) => {
          c.window = Number(v);
          changed();
        },
        "number",
      ),
      input(
        "Step (bp)",
        c.step,
        (v) => {
          c.step = Number(v);
          changed();
        },
        "number",
      ),
    );
    const length = Math.max(
        ...source()
          .records.filter((r) => c.records.includes(r.key))
          .map((r) => Math.max(0, (c.rangeEnd ?? r.length) - c.rangeStart)),
        1,
      ),
      recommended =
        [10, 100, 1000, 10000, 100000, 500000, 1000000].find(
          (w) => w >= length / 200,
        ) || 1000000;
    bar.append(
      btn("Use recommended windows", () => {
        c.window = c.step = recommended;
        changed();
      }),
      node(
        "small",
        `Suggested window/step: ${recommended.toLocaleString("en-US")} bp for the selected span`,
      ),
    );
    $("content").append(bar);
  }
  function distribution() {
    const r = result("distribution");
    head(
      "K-mer Distribution",
      "Window coordinates remain on the reference. Counts include only words fully inside each window and selected genomic run.",
      controls([
        btn("Calculate distribution", () => analyze("distribution"), "primary"),
        ...(r ? [actionsExport(r.id, "distribution")] : []),
      ]),
    );
    windowSettings();
    const view = S.context.module.distribution;
    const bar = node("div", undefined, "toolbar");
    bar.append(
      select(
        "View",
        [
          ["lines", "Chromosome curves"],
          ["compact", "Compact multiple chromosomes"],
          ["separate", "Separate k-mer plots"],
          ["heatmap", "K-mer heatmap"],
        ],
        view.view,
        (v) => {
          view.view = v;
          changed(true);
        },
      ),
      select(
        "Vertical scale",
        [
          ["shared", "Shared across chromosomes"],
          ["independent", "Independent (explicitly labeled)"],
        ],
        view.scale,
        (v) => {
          view.scale = v;
          changed(true);
        },
      ),
      select(
        "Structural context (display only)",
        [
          ["", "None"],
          ...source()
            .categories.slice(0, 100)
            .map((c) => [c.id, c.label]),
        ],
        view.contextTrack,
        (v) => {
          view.contextTrack = v;
          changed(true);
        },
      ),
    );
    $("content").append(bar);
    if (!r) {
      panel().append(
        node(
          "p",
          "Select 1–16 words of length k and calculate. Context track visibility never changes the structural mask.",
        ),
      );
      return;
    }
    drawWindows(r);
    windowTable(r);
  }
  async function drawWindows(r) {
    const target = node(
      "div",
      undefined,
      S.context.module.distribution.view === "compact" ? "plots-grid" : "",
    );
    $("content").append(target);
    const norm = S.context.normalization;
    try {
      const data = await client.call("plot", {
        id: r.id,
        normalization: norm,
        width: Math.min(1200, innerWidth),
        recordOffset: S.plotPages.get(r.id) || 0,
        recordLimit: innerWidth >= 1024 ? 12 : 4,
      });
      if (!target.isConnected) return;
      const maxAll = data.maximum || 0;
      if (data.recordTotal > data.recordLimit) {
        const pager = controls([
          btn("Previous chromosomes", () => {
            S.plotPages.set(
              r.id,
              Math.max(0, data.recordOffset - data.recordLimit),
            );
            changed(true);
          }),
          node(
            "span",
            `${data.recordOffset + 1}–${Math.min(data.recordTotal, data.recordOffset + data.recordLimit)} / ${data.recordTotal} chromosomes · export includes all`,
          ),
          btn("Next chromosomes", () => {
            S.plotPages.set(
              r.id,
              Math.min(
                Math.max(0, data.recordTotal - data.recordLimit),
                data.recordOffset + data.recordLimit,
              ),
            );
            changed(true);
          }),
        ]);
        target.append(pager);
      }
      for (const group of data.groups) {
        const words = [
            ...new Set(group.rows.flatMap((w) => w.rows.map((v) => v.word))),
          ],
          series = words.map((word) => ({
            label: word,
            points: group.rows.map((w, i) => {
              const v = w.rows.find((v) => v.word === word);
              return {
                x: w.start,
                end: Math.min(w.end, group.rows[i + 1]?.start ?? w.end),
                y: group.envelope
                  ? v.max
                  : norm === "count"
                    ? Number(v.count)
                    : v[norm],
                label: `[${w.start}, ${w.end}) · ${word}`,
                info: group.envelope
                  ? "Min/max display envelope"
                  : `count ${v.count}; selected starts ${w.stats.selected_starts}; source starts ${w.stats.source_starts}; selected bp ${w.stats.selected}`,
                ...(group.envelope ? { low: v.min, high: v.max } : {}),
              };
            }),
          }));
        const model = {
          coordinate: true,
          title:
            displayRecord(group.record) +
            (S.context.module.distribution.scale === "independent"
              ? " · independent y scale"
              : ""),
          series,
          domain: r.metadata.ranges.find((v) => v.record === group.record)
            ? [
                r.metadata.ranges.find((v) => v.record === group.record).start,
                r.metadata.ranges.find((v) => v.record === group.record).end,
              ]
            : undefined,
          unit: metricUnit(),
          maximum:
            S.context.module.distribution.scale === "shared"
              ? maxAll || 1
              : undefined,
          kind:
            S.context.module.distribution.view === "heatmap"
              ? "heatmap"
              : undefined,
        };
        for (const plotModel of S.context.module.distribution.view ===
        "separate"
          ? series.map((item) => ({
              ...model,
              title: model.title + " · " + item.label,
              series: [item],
            }))
          : [model])
          S.plots.push(
            E.mountPlot(target, plotModel, {
              metadata: viewMetadata(r),
              onPoint: (coordinate) =>
                inspectWindow(r, group.record, coordinate, target),
            }),
          );
        if (group.envelope) target.append(node("p", group.rule, "note"));
        if (S.context.module.distribution.contextTrack) {
          const track = S.context.module.distribution.contextTrack,
            record = source().records.find((v) => v.key === group.record),
            range = r.metadata.ranges.find((v) => v.record === group.record),
            points = await client.call("map", {
              sourceId: source().id,
              method: "profiles",
              args: [
                record.species,
                record.id,
                track,
                r.metadata.context.window,
                range.start,
                range.end,
              ],
            });
          if (target.isConnected)
            S.plots.push(
              E.mountPlot(
                target,
                {
                  title:
                    "Structural context (display only): " +
                    (source().categories.find((c) => c.id === track)?.label ||
                      track),
                  series: [
                    {
                      label: "Coverage %",
                      points: points.map((p) => ({
                        x: p.start,
                        end: p.end,
                        y: p.coverage,
                      })),
                    },
                  ],
                  unit: "coverage %",
                  maximum: 100,
                },
                { metadata: viewMetadata(r) },
              ),
            );
        }
      }
    } catch (e) {
      fail(e);
    }
  }
  async function loadWindows(r, offset) {
    try {
      const page = await client.call("windows", {
        id: r.id,
        offset,
        limit: S.rowsPerPage,
      });
      S.windowOffset = offset;
      S.windowPage = { id: r.id, offset, rows: page.rows };
      render();
    } catch (e) {
      fail(e);
    }
  }
  function searchPage() {
    const r = result("search"),
      c = S.context;
    head(
      "Sequence Search",
      "Exact ACGT query of arbitrary length, overlapping occurrences and original coordinates. No occurrence index is required.",
      controls([
        btn("Find exact occurrences", () => analyze("search"), "primary"),
        ...(r
          ? [
              actionsExport(r.id, "search", ["tsv", "json", "bed"]),
              btn("Export distribution TSV", () =>
                exportResult({ id: r.id, kind: "distribution", format: "tsv" }),
              ),
            ]
          : []),
      ]),
    );
    const bar = node("div", undefined, "toolbar");
    bar.append(
      input("Exact sequence", c.module.search.query, (v) => {
        c.module.search.query = v.trim();
        changed();
      }),
      select(
        "Query strands",
        [
          ["both", "Both; palindromes once"],
          ["forward", "Forward only"],
        ],
        c.module.search.bothStrands ? "both" : "forward",
        (v) => {
          c.module.search.bothStrands = v === "both";
          changed();
        },
      ),
    );
    $("content").append(bar);
    windowSettings();
    if (!r) return;
    statCards($("content"), [
      ["Exact matches", r.matchTotal],
      ["Coordinate preview", r.matches.length],
      ["Query length", r.metadata.context.module.search.query.length],
      ["Windows", r.windowCount],
    ]);
    const p = panel("Matches by chromosome");
    table(
      p,
      ["Record", "Matches", "Eligible query starts", "Selected bp"],
      r.records.map((e) => [
        e.record,
        e.match_count,
        e.stats.selected_query_starts,
        e.stats.selected,
      ]),
    );
    table(
      p,
      ["Record", "Start", "End", "Orientation", "Map"],
      r.matches.map((v) => [
        displayRecord(v.record),
        v.start,
        v.end,
        v.orientation === 0
          ? "Both (palindrome)"
          : v.orientation === 1
            ? "+"
            : "-",
        btn("Map", () => goMap(v.record, Number(v.start), Number(v.end))),
      ]),
    );
    if (BigInt(r.matchTotal) > BigInt(r.matches.length))
      p.append(
        node(
          "p",
          "Coordinate preview is capped at 1,000. Stream export rescans the same source and emits every exact coordinate with bounded memory.",
          "warning",
        ),
      );
    drawWindows(r);
    windowTable(r);
  }
  function elements() {
    const c = S.context,
      r = result("elements");
    head(
      "Element Statistics",
      "Genomic interval unions and separate biological objects answer different questions. No mature-transcript/spliced sequence analysis is implied.",
      btn("Analyze elements", () => analyze("elements"), "primary"),
    );
    const bar = node("div", undefined, "toolbar");
    bar.append(
      select(
        "Structural category",
        source().categories.map((v) => [v.id, v.label]),
        c.module.elements.category,
        (v) => {
          c.module.elements.category = v;
          changed();
        },
      ),
      select(
        "Population definition",
        [
          ["pooled", "Union of genomic intervals"],
          ["individual", "Individual objects"],
        ],
        c.module.elements.mode,
        (v) => {
          c.module.elements.mode = v;
          changed();
        },
      ),
    );
    $("content").append(bar);
    if (!r) return;
    const p = panel(
      r.elementMode === "union"
        ? "Pooled interval-union statistics"
        : "Unweighted individual-element statistics",
    );
    p.append(node("p", r.interpretation));
    if (r.elementMode === "union") {
      p.append(actionsExport(r.id, "element-union"));
      table(
        p,
        ["Word", "Count", "Frequency in union", "Contribution", "O/E"],
        r.selectedRows.map((v) => [
          v.word,
          v.count,
          v.frequency_selected,
          v.contribution_source,
          v.observed_expected,
        ]),
      );
      statCards(p, [
        ["Union selected bp", r.pooled.selected],
        ["Union eligible starts", r.pooled.selected_starts],
      ]);
      return;
    }
    p.append(actionsExport(r.id, "elements"));
    table(
      p,
      [
        "Word",
        "Defined objects",
        "Missing",
        "Mean (unweighted)",
        "Median",
        "q05",
        "q25",
        "q75",
        "q95",
      ],
      r.summaries.map((s) => [
        s.word,
        s.defined_elements,
        s.missing_elements,
        s.mean,
        s.median,
        s.q05,
        s.q25,
        s.q75,
        s.q95,
      ]),
    );
    const plots = node("div", undefined, "plots-grid");
    $("content").append(plots);
    client
      .call("elementPlots", {
        id: r.id,
        word: effectiveWord(),
        metric: "frequency_selected",
      })
      .then((data) => {
        if (!plots.isConnected) return;
        S.plots.push(
          E.mountPlot(
            plots,
            {
              title: "Frequency across individual elements",
              kind: "bars",
              unit: "elements",
              xLabel: "Selected-start frequency",
              series: [
                {
                  label: data.word,
                  points: data.bins.map((v) => ({
                    x: v.start,
                    end: v.end,
                    y: v.count,
                  })),
                },
              ],
              domain: [data.bins[0]?.start || 0, data.bins.at(-1)?.end || 1],
            },
            {
              metadata: viewMetadata(r),
              onRange: (a, b, range) =>
                selectElements(r, a, b, "frequency_selected", range),
            },
          ),
        );
        S.plots.push(
          E.mountPlot(
            plots,
            {
              title: "Element length versus frequency",
              kind: "scatter",
              unit: "selected-start frequency",
              xLabel: "Analyzed element length (bp)",
              series: [
                {
                  label: data.word,
                  points: data.scatter.map((v) => ({
                    x: v.length,
                    y: v.value,
                  })),
                },
              ],
            },
            { metadata: viewMetadata(r) },
          ),
        );
      })
      .catch(fail);
    const target = panel("Individual objects");
    const toolbar = node("div", undefined, "toolbar");
    toolbar.append(
      btn("Sort highest frequency", () =>
        loadElementPage(r, "frequency", "desc", 0),
      ),
      btn("Sort lowest frequency", () =>
        loadElementPage(r, "frequency", "asc", 0),
      ),
      btn("Sort by length", () => loadElementPage(r, "length", "desc", 0)),
    );
    target.append(toolbar);
    const body = node("div");
    body.id = "element-table";
    target.append(body);
    loadElementPage(r, "frequency", "desc", S.elementOffset, body);
  }
  async function loadElementPage(
    r,
    sort,
    direction,
    offset,
    target = $("element-table"),
  ) {
    try {
      const page = await client.call("elementPage", {
        id: r.id,
        ...S.elementFilter,
        word: effectiveWord(),
        sort,
        direction,
        offset,
        limit: S.rowsPerPage,
      });
      if (!target?.isConnected) return;
      S.elementOffset = offset;
      target.replaceChildren(
        node(
          "p",
          `Display selection: ${page.total} of ${r.total} analysed elements. Full export includes all.`,
          "note",
        ),
      );
      if (!page.total)
        target.append(node("p", "No objects match this display selection."));
      table(
        target,
        [
          "Object",
          "Record",
          "Original span",
          "Analyzed bp",
          "Word",
          "Count",
          "Frequency",
          "O/E",
          "Map",
        ],
        page.rows.flatMap((e) =>
          e.rows.map((v) => [
            e.id,
            displayRecord(e.record),
            `[${e.start},${e.end})`,
            e.analyzed_length,
            v.word,
            v.count,
            v.frequency_selected,
            v.observed_expected,
            btn("Map", () => goMap(e.record, e.start, e.end)),
          ]),
        ),
      );
      target.append(
        controls([
          btn("Previous", () =>
            loadElementPage(
              r,
              sort,
              direction,
              Math.max(0, offset - S.rowsPerPage),
              target,
            ),
          ),
          node(
            "span",
            `${page.total ? offset + 1 : 0}–${Math.min(page.total, offset + S.rowsPerPage)} / ${page.total}`,
          ),
          btn("Next", () =>
            loadElementPage(r, sort, direction, offset + S.rowsPerPage, target),
          ),
        ]),
      );
      const pager = target.querySelector(":scope>.actions");
      if (pager) {
        pagerState(pager, offset, page.total);
        target.insertBefore(pager, target.querySelector(".data-table"));
      }
    } catch (e) {
      fail(e);
    }
  }
  async function savePopulation(r) {
    const label = prompt(
      "Population name (scope/mask retained)",
      `${source().name}: ${S.context.expression}`,
    );
    if (!label) return;
    try {
      await client.call("pin", { id: r.id, pinned: true });
      S.populations.push({
        id: r.id,
        label,
        sourceId: source().id,
        metadata: r.metadata,
      });
      status("Population saved for comparison");
    } catch (e) {
      fail(e);
    }
  }
  function comparison() {
    head(
      "Comparison",
      "Save completed spectra from different sources, records or masks. All populations must share k and strand policy.",
      controls([
        btn("Compare saved populations", compareNow, "primary"),
        ...(S.comparison
          ? [
              btn("Export comparison TSV", () =>
                exportResult({
                  id: S.populations[0].id,
                  ids: S.populations.map((p) => p.id),
                  kind: "comparison",
                  format: "tsv",
                }),
              ),
            ]
          : []),
      ]),
    );
    const p = panel("Independent populations");
    if (!S.populations.length)
      p.append(
        node(
          "p",
          "Calculate a spectrum in K-mer Statistics, save it, then change source or structural mask and repeat. Sources remain available in the dataset selector.",
        ),
      );
    for (const pop of S.populations) {
      const row = node("div", undefined, "population"),
        info = node("div");
      info.append(
        node("strong", pop.label),
        node(
          "small",
          `${pop.metadata.source_name} · k${pop.metadata.context.k} · ${pop.metadata.context.expression} · ${pop.metadata.source_fingerprint}`,
        ),
      );
      row.append(
        info,
        btn("Remove", async () => {
          await client.call("pin", { id: pop.id, pinned: false });
          S.populations = S.populations.filter((v) => v !== pop);
          S.comparison = null;
          render();
        }),
      );
      p.append(row);
    }
    const r = S.comparison;
    if (!r) return;
    p.append(node("p", r.warning, "warning"));
    table(
      p,
      [
        "Population A",
        "Population B",
        "Metric",
        "Complete-spectrum r",
        "Words",
      ],
      r.correlations.map((v) => [
        S.populations[v.a]?.label,
        S.populations[v.b]?.label,
        "Pearson (selected-start frequencies)",
        v.value,
        v.n,
      ]),
    );
    const q = panel("Frequency and O/E differences (B − A)");
    table(
      q,
      [
        "Word",
        ...S.populations.map((v) => v.label + " frequency"),
        "Δ frequency",
        "Δ O/E",
      ],
      r.rows.map((v) => [
        v.word,
        ...v.populations.map((p) => p.frequency_selected),
        v.frequency_difference,
        v.oe_difference,
      ]),
    );
    q.append(
      controls([
        btn("Previous", () =>
          compareNow(Math.max(0, r.offset - S.rowsPerPage)),
        ),
        node(
          "span",
          `${r.offset + 1}–${Math.min(r.total, r.offset + S.rowsPerPage)} / ${r.total}`,
        ),
        btn("Next", () => compareNow(r.offset + S.rowsPerPage)),
      ]),
    );
    const chart = node("div", undefined, "plots-grid");
    $("content").append(chart);
    S.plots.push(
      E.mountPlot(
        chart,
        {
          title: "Comparative spectrum · display sample",
          unit: "selected-start frequency",
          xLabel: "Sampled word code",
          series: S.populations.map((p, i) => ({
            label: p.label,
            points: r.scatter.map((v, j) => ({ x: j, y: v.values[i] })),
          })),
        },
        { metadata: r.populations },
      ),
    );
    S.plots.push(
      E.mountPlot(
        chart,
        {
          title: "Frequency scatter · A versus B",
          kind: "scatter",
          unit: S.populations[1]?.label,
          xLabel: S.populations[0]?.label,
          series: [
            {
              label: "Bounded display sample; full correlation above",
              points: r.scatter
                .map((v) => ({ x: v.values[0], y: v.values[1] }))
                .filter((p) => p.x !== null && p.y !== null),
            },
          ],
        },
        { metadata: r.populations },
      ),
    );
  }
  async function compareNow(offset = 0) {
    try {
      S.comparison = await request("comparison", {
        ids: S.populations.map((v) => v.id),
        offset: typeof offset === "number" ? offset : 0,
        limit: S.rowsPerPage,
      });
      render();
    } catch (e) {
      fail(e);
    }
  }
  function mapPage() {
    head(
      "Genome Map",
      "The existing Genome Browser remains the coordinate/evidence view. Dynamic k-mer results are an optional additional track.",
      "",
    );
    const info = panel();
    info.append(
      node(
        "p",
        "Map navigation does not launch a new k-mer analysis. Reference annotation visibility does not change structural filtering.",
      ),
    );
    const frame = node("iframe", undefined, "map-frame");
    frame.title = "Genome map with scientific annotations";
    frame.src = "build/map.html";
    S.mapFrame = frame;
    S.mapReady = false;
    $("content").append(frame);
  }
  async function goMap(key, start, end) {
    const rec = source().records.find((r) => r.key === key);
    S.mapTarget = {
      record: key,
      species: rec.species,
      chromosome: rec.id,
      start: Math.max(0, start),
      end: Math.min(rec.length, end),
    };
    S.page = "map";
    render();
    $("content").scrollIntoView({ block: "start" });
  }
  async function initMap() {
    if (!S.mapFrame) return;
    try {
      const d = source(),
        manifest =
          d.kind === "compact"
            ? await client.call("manifest", { id: d.id })
            : await client.call("map", { sourceId: d.id, method: "manifest" }),
        distribution = result("distribution");
      S.mapFrame.contentWindow.postMessage(
        {
          type: "explorer-map-init",
          sourceId: d.id,
          manifest,
          target: S.mapTarget || null,
          dynamic: distribution
            ? {
                label: S.context.words.join(", "),
                normalization: S.context.normalization,
                windows: distribution.windows,
                preview_truncated: distribution.windowsPreviewTruncated,
                metadata: distribution.metadata,
              }
            : null,
        },
        "*",
      );
    } catch (e) {
      fail(e);
    }
  }
  window.addEventListener("message", async (event) => {
    if (!S.mapFrame || event.source !== S.mapFrame.contentWindow) return;
    const d = event.data;
    if (d.type === "map-export-metadata") {
      E.download(
        d.filename + ".metadata.json",
        JSON.stringify(
          {
            application_version: E.VERSION,
            core_version: E.CORE,
            core_commit: E.CORE_REV,
            source_id: source().id,
            source_fingerprint: source().fingerprint,
            assembly: source().assembly,
            context: S.context,
            viewport: d.viewport,
            coordinate_system: "zero-based-half-open",
            note: "Map display/export; track visibility does not alter analytical masks. Legacy map SVG is a raster wrapper.",
          },
          null,
          2,
        ),
        "application/json",
      );
      return;
    }
    if (d.type === "map-ready") {
      S.mapReady = true;
      await initMap();
    }
    if (d.type === "map-cancel") {
      const id = S.mapRequests?.get(d.id);
      if (id) client.cancel(id);
      return;
    }
    if (d.type === "map-request") {
      try {
        const args = d.args.map((v) => (v === null ? undefined : v));
        const req = client.request("map", {
          sourceId: d.sourceId,
          method: d.method,
          args,
        });
        S.mapRequests ??= new Map();
        S.mapRequests.set(d.id, req.id);
        const value = await req.promise;
        S.mapRequests.delete(d.id);
        event.source.postMessage(
          { type: "map-response", id: d.id, value },
          "*",
        );
      } catch (e) {
        event.source.postMessage(
          { type: "map-response", id: d.id, error: e.message },
          "*",
        );
      }
    }
    if (d.type === "map-location") {
      S.mapTarget = d.target;
    }
  });

  async function refreshLibrary() {
    $("library-info").textContent = "Reading local catalog…";
    try {
      const value = await client.call("libraryList");
      S.libraryAvailable = true;
      $("save-genome").disabled = false;
      if (S.libraryDefault === undefined) {
        if (!S.context && !S.currentTask) $("save-genome").checked = true;
        S.libraryDefault = true;
      }
      $("storage-status").textContent =
        "Local storage available (" +
        value.info.backend +
        "). Uncheck to analyze temporarily.";
      $("library-info").textContent =
        `${value.info.backend} · Library ${storageBytes(value.info.logical_bytes)} · Origin usage ${value.info.usage === null ? "unknown" : (value.info.usage / 1048576).toFixed(1) + " MiB"} · Quota ${value.info.quota === null ? "unknown" : (value.info.quota / 1048576).toFixed(1) + " MiB"}`;
      $("library-list").replaceChildren();
      for (const m of value.genomes) {
        const row = node("article");
        row.append(
          node("h2", m.name),
          node("p", `${m.organism || "Organism unspecified"} · ${m.assembly}`),
          node(
            "p",
            `${m.records.length} sequences · ${m.totalLength.toLocaleString("en-US")} bp · ${storageBytes(m.bytes)} · ${m.importedAt}`,
          ),
          node(
            "p",
            `Annotations: ${m.annotationFiles?.length || 0} files · Genes: ${m.categories?.some((c) => c.id === "gene") ? "provided" : "not provided"} · Repeats: ${m.categories?.some((c) => c.id === "repeatmasker") ? "provided" : "not provided"}`,
          ),
        );
        const action = async (fn) => {
          try {
            const outcome = await fn();
            await refreshLibrary();
            if (typeof outcome === "string")
              $("library-info").textContent += " · " + outcome;
          } catch (e) {
            fail(e);
            $("library-info").textContent = e.message;
          }
        };
        row.append(
          btn("Open", () => load({ kind: "saved", id: m.id })),
          btn("Rename", () => {
            const name = prompt("Dataset display name", m.name);
            if (name !== null)
              action(async () => {
                const renamed = await client.call("libraryRename", {
                  id: m.id,
                  name,
                });
                const d = S.sources.get(renamed.sourceId);
                if (d) d.name = renamed.name;
                if (S.context) {
                  syncControls();
                  render();
                }
              });
          }),
          btn("Add annotations", async () => {
            if (window.KMeromicsV2)
              return load({ kind: "saved", id: m.id }, "annotations");
            const loaded = await load({ kind: "saved", id: m.id });
            if (!loaded) return;
            const target = $("content").querySelector(
              'details[data-disclosure="Optional gene and repeat annotation"]',
            );
            if (target) {
              target.open = true;
              target.scrollIntoView({ block: "start" });
            }
          }),
          btn("Check integrity", () =>
            action(async () => {
              const r = await request("libraryVerify", { id: m.id });
              status(`Integrity verified: ${r.files} files`);
              return `Integrity verified: ${r.files} files`;
            }),
          ),
          btn("Remove annotations", () => {
            if (
              confirm(
                "Remove this genome's annotations? Sequence data will be retained.",
              )
            )
              action(async () => {
                await request("libraryRemoveAnnotations", { id: m.id });
                S.results.clear();
                S.populations = [];
                if (S.context?.sourceId === m.sourceId) {
                  S.context.expression = "ALL";
                  S.context.sourceFingerprint = m.referenceFingerprint;
                  await load({ kind: "saved", id: m.id });
                  status("Annotations removed; structural mask reset to ALL.");
                }
              });
          }),
          btn("Delete genome", () => {
            if (
              confirm(
                "Delete this local genome and its annotations? Your original source files are not changed.",
              )
            )
              action(async () => {
                await request("libraryDelete", { id: m.id });
                S.sources.delete(m.sourceId);
                S.results.clear();
                S.populations = [];
                if (S.context?.sourceId === m.sourceId) {
                  S.context = null;
                  $("research").hidden = true;
                  $("source-panel").hidden = false;
                }
              });
          }),
        );
        $("library-list").append(row);
      }
      if (!value.genomes.length)
        $("library-list").append(
          node(
            "p",
            "No saved genomes. Import a FASTA with local saving enabled.",
          ),
        );
    } catch (e) {
      S.libraryAvailable = false;
      $("save-genome").checked = false;
      $("save-genome").disabled = true;
      $("storage-status").textContent =
        "Persistent storage unavailable. Temporary streaming mode is active.";
      $("library-info").textContent = e.message;
    }
  }
  $("library-toggle").onclick = () => {
    $("library-panel").hidden = !$("library-panel").hidden;
    if (!$("library-panel").hidden) {
      refreshLibrary();
      $("library-panel").scrollIntoView();
    }
  };
  $("library-refresh").onclick = refreshLibrary;
  $("request-persistence").onclick = async () => {
    try {
      const granted = await navigator.storage?.persist?.();
      $("library-info").textContent = granted
        ? "Persistent storage granted. Keep backups: browser/device cleanup can still remove data."
        : "Persistent storage was not granted. Local data can be evicted; keep original files.";
    } catch (e) {
      fail(e);
    }
  };
  $("load-fasta-url").onclick = () => {
    try {
      const value = $("fasta-url").value.trim();
      E.assert(value, "Enter a direct FASTA URL");
      const url = new URL(value);
      E.assert(/^https?:$/.test(url.protocol), "Use an HTTP/HTTPS FASTA URL");
      load({
        kind: "url",
        url: url.href,
        persist: $("save-genome").checked,
        name: $("local-name").value,
        assembly: $("assembly").value,
        organism: $("organism").value,
      });
    } catch (e) {
      fail(e);
    }
  };
  if (document.body.classList.contains("v2"))
    Object.assign(window.KmeromicsExplorer, { load, syncControls, render, refreshLibrary, request, annotationPanel, exportResult });
  else refreshLibrary();
  if (location.protocol !== "file:" && navigator.serviceWorker) {
    navigator.serviceWorker
      .register("service-worker.js", { updateViaCache: "none" })
      .then(() => navigator.serviceWorker.ready)
      .then(() => {
        $("offline-status").textContent =
          "Offline application cache ready. Only application assets are cached.";
      })
      .catch(() => {
        $("offline-status").textContent =
          "Offline app caching unavailable. Keep the standalone ZIP for offline use.";
      });
  } else
    $("offline-status").textContent =
      "Standalone file mode: application assets are local. Storage availability depends on the browser.";
  $("source-toggle").onclick = () =>
    ($("source-panel").hidden = !$("source-panel").hidden);
  $("load-fasta").onclick = () => {
    const file = $("fasta-file").files[0];
    if (!file) return status("Choose FASTA or FASTA.gz", true);
    load({
      kind: "local",
      file,
      name: $("local-name").value,
      assembly: $("assembly").value,
      organism: $("organism").value,
      persist: $("save-genome").checked,
    });
  };
  $("load-text").onclick = () => {
    let text = $("sequence-text").value.trim();
    if (!text) return status("Enter DNA or FASTA", true);
    if (text.length > 2 * 1048576)
      return status(
        "Text input exceeds 2 MiB; select a local FASTA instead",
        true,
      );
    if (!text.startsWith(">")) text = ">sequence-1\n" + text;
    load({
      kind: "local",
      file: new File([text], "pasted.fa", { type: "text/plain" }),
      name: "Pasted sequence",
      assembly: "User fragment; assembly unspecified",
    });
  };
  $("load-example").onclick = () => {
    const text =
      ">synthetic-chr1\n" +
      "ACGTAAAACGTATATN".repeat(80) +
      "\n>synthetic-chr2\n" +
      "TTTTACGTCCCCGGGG".repeat(60);
    load({
      kind: "local",
      file: new File([text], "synthetic-example.fa"),
      name: "SYNTHETIC example · not biological data",
    });
  };
  $("load-http").onclick = () => {
    try {
      E.assert($("package-url").value.trim(), "Enter a static package URL");
      const url = new URL($("package-url").value, location.href);
      E.assert(/^https?:$/.test(url.protocol), "HTTP package URL required");
      load({ kind: "http", url: url.href });
    } catch (e) {
      fail(e);
    }
  };
  $("package-zip").onchange = () => {
    if ($("package-zip").files[0])
      load({ kind: "zip", file: $("package-zip").files[0] });
  };
  $("package-folder").onchange = () =>
    load({
      kind: "folder",
      files: [...$("package-folder").files].map((file) => ({
        path: file.webkitRelativePath,
        file,
      })),
    });
  $("cancel").onclick = () => {
    if (S.currentTask) {
      if (operation) operation.cancelling = true;
      $("cancel").disabled = true;
      client.cancel(S.currentTask);
      S.partAbort?.();
      S.partAbort = null;
      $("part-download").hidden = true;
      status("Cancelling operation…");
    }
  };
  $("export-diagnostics").onclick = () =>
    E.download(
      "explorer-performance.json",
      new Blob(
        [
          JSON.stringify(
            {
              application_version: E.VERSION,
              operation: S.lastOperation,
              source_load: source()?.diagnostics,
            },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
  $("rename-dataset").onclick = async () => {
    const name = $("dataset-name").value.trim();
    if (!name) return status("Enter a dataset name", true);
    try {
      const d = await request("rename", { id: S.context.sourceId, name });
      S.sources.set(d.id, d);
      syncControls();
      status("Dataset display name updated; scientific identity is unchanged.");
    } catch (e) {
      fail(e);
    }
  };
  $("dataset-select").onchange = () => {
    S.contexts.set(S.context.sourceId, S.context);
    S.context =
      S.contexts.get($("dataset-select").value) ||
      E.newContext(S.sources.get($("dataset-select").value));
    S.revision++;
    syncControls();
    render();
  };
  $("record-filter").oninput = renderRecords;
  $("select-all").onclick = () => {
    S.context.records = source().records.map((r) => r.key);
    renderRecords();
    changed();
  };
  $("select-none").onclick = () => {
    S.context.records = [];
    renderRecords();
    changed();
  };
  for (const [id, key] of [
    ["range-start", "rangeStart"],
    ["range-end", "rangeEnd"],
    ["k", "k"],
    ["strand", "strand"],
    ["memory", "memoryMiB"],
  ])
    $(id).onchange = () => {
      try {
        let value =
          $(id).value === "" && key === "rangeEnd" ? null : Number($(id).value);
        E.assert(
          value === null || (Number.isSafeInteger(value) && value >= 0),
          "Use nonnegative integer parameters",
        );
        S.context[key] = value;
        if (key === "k") {
          S.context.words = S.context.words.filter((w) => w.length === value);
          if (!S.context.words.length) S.context.words = ["A".repeat(value)];
          $("selected-words").value = S.context.words.join(", ");
          S.table.offset = 0;
          S.table.word = "";
        }
        changed();
      } catch (e) {
        fail(e);
      }
    };
  $("selected-words").onchange = () => {
    try {
      const words = $("selected-words")
        .value.split(/[\s,]+/)
        .filter(Boolean)
        .map((w) => w.toUpperCase());
      E.assert(
        words.every((w) => w.length === S.context.k && /^[ACGT]+$/.test(w)),
        "Selected words must be ACGT and length k",
      );
      S.context.words = [...new Set(words)];
      changed();
    } catch (e) {
      fail(e);
    }
  };
  $("normalization").onchange = () => {
    S.context.normalization = $("normalization").value;
    changed(true);
  };
  $("mask-mode").onchange = () => {
    S.context.maskMode = $("mask-mode").value;
    changed();
  };
  $("category-search").oninput = renderFilters;
  $("build-filter").onclick = () => {
    const included = [...S.filterStates]
        .filter(([, s]) => s === "include")
        .map(([id]) => JSON.stringify(id)),
      excluded = [...S.filterStates]
        .filter(([, s]) => s === "exclude")
        .map(([id]) => JSON.stringify(id));
    $("filter-expression").value =
      (included.length
        ? "(" + included.join(" " + $("include-logic").value + " ") + ")"
        : "ALL") +
      (excluded.length ? " AND NOT (" + excluded.join(" OR ") + ")" : "");
  };
  $("apply-filter").onclick = () => {
    try {
      const ast = E.parseExpression($("filter-expression").value);
      S.context.expression = E.formatExpression(ast);
      changed();
    } catch (e) {
      fail(e);
    }
  };
  $("measure-filter").onclick = () => analyze("mask");
  document.querySelectorAll("#navigation button").forEach(
    (b) =>
      (b.onclick = () => {
        if (window.KMeromicsV2) return window.KMeromicsV2.analysis(b.dataset.page);
        S.page = b.dataset.page;
        render();
        $("content").scrollIntoView({ block: "start" });
      }),
  );
})();
