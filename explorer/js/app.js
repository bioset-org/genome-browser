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
      mapFrame: null,
      loadGeneration: 0,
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
  function status(text, error = false) {
    $("status").textContent = text;
    $("status").style.color = error ? "#944128" : "";
  }
  function progress(value) {
    $("progress").hidden = false;
    $("progress").value = value.total ? value.done / value.total : 0;
    status(
      value.phase +
        (value.record ? " · " + value.record : "") +
        (value.total ? ` · ${fmt(value.done)} / ${fmt(value.total)}` : ""),
    );
  }
  async function request(method, args, options = {}) {
    const q = client.request(method, args, { progress, ...options });
    S.currentTask = q.id;
    $("cancel").disabled = false;
    try {
      return await q.promise;
    } finally {
      if (S.currentTask === q.id) {
        S.currentTask = null;
        $("cancel").disabled = true;
        $("progress").hidden = true;
      }
    }
  }
  function fail(error) {
    if (error.cancelled || error.name === "AbortError")
      status("Cancelled · partial output is not a completed analysis");
    else status(error.message, true);
  }
  function changed(visual = false) {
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
  function table(parent, headers, rows) {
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
      card.append(node("strong", fmt(value)), node("span", label));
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
  function actionsExport(id, kind, formats = ["tsv", "csv", "json"]) {
    return controls(
      formats.map((format) =>
        btn(format.toUpperCase(), () => exportResult({ id, kind, format })),
      ),
    );
  }
  async function exportResult(args) {
    try {
      const value = await E.exportFile(
        client,
        {
          ...args,
          normalization: S.context.normalization,
          context: structuredClone(S.context),
        },
        {
          preferFile: true,
          progress,
          started: (id) => {
            S.currentTask = id;
            $("cancel").disabled = false;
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
      $("cancel").disabled = true;
      S.currentTask = null;
    }
  }
  async function load(spec) {
    const generation = ++S.loadGeneration;
    try {
      status("Reading source metadata…");
      const d = await request("load", spec);
      if (generation !== S.loadGeneration) return;
      S.sources.set(d.id, d);
      S.specs.set(d.id, spec);
      S.context = S.contexts.get(d.id) || E.newContext(d);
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
      $("research").hidden = false;
      $("source-panel").hidden = true;
      S.page = "overview";
      syncControls();
      render();
      status(`${d.name} loaded · sequence content is lazy/streamed; no upload`);
    } catch (e) {
      fail(e);
    }
  }
  function syncControls() {
    if (!S.context) return;
    const c = S.context;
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
    $("normalization").value = c.normalization;
    $("memory").value = c.memoryMiB;
    $("filter-expression").value = c.expression;
    $("mask-mode").value = c.maskMode;
    $("filter-summary").textContent = c.expression;
    renderRecords();
    renderFilters();
  }
  function renderRecords() {
    const q = $("record-filter").value.toLowerCase(),
      list = $("record-list");
    list.replaceChildren();
    for (const r of source().records.filter((r) =>
      (r.species + " " + r.id).toLowerCase().includes(q),
    )) {
      const l = node("label"),
        check = node("input");
      check.type = "checkbox";
      check.checked = S.context.records.includes(r.key);
      check.onchange = () => {
        S.context.records = check.checked
          ? [...S.context.records, r.key]
          : S.context.records.filter((k) => k !== r.key);
        $("scope-summary").textContent =
          S.context.records.length + " sequences selected";
        changed();
      };
      l.append(
        check,
        node(
          "span",
          `${r.species} · ${r.id} · ${fmt(r.length)} bp${r.analysisScope === "not analyzed" ? " · annotation not analyzed" : ""}`,
        ),
      );
      list.append(l);
    }
    $("scope-summary").textContent =
      S.context.records.length + " sequences selected";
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
    $("mask-summary").textContent = r.masks
      .map(
        (m) =>
          `${m.record}: source ${fmt(m.source_length)} bp; selected ${fmt(m.selected_length)} bp (${fmt(m.coverage_percent)}%); ${fmt(m.continuous_intervals)} contiguous intervals; eligible k-mer starts ${fmt(m.eligible_starts)}; annotation available`,
      )
      .join("\n");
  }
  function render() {
    if (!S.context) return;
    for (const p of S.plots) p.dispose?.();
    S.plots = [];
    $("content").replaceChildren();
    document
      .querySelectorAll("#navigation button")
      .forEach((b) => b.classList.toggle("active", b.dataset.page === S.page));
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
          e.record,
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
        btn(S.context.records.includes(rec.key) ? "Selected" : "Choose", () => {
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
    const ann = panel("Optional gene and repeat annotation");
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
      ann.append(
        files,
        l,
        aliasLabel,
        btn(
          "Import annotations",
          async () => {
            try {
              const options = {
                bedCategory: category.value || "intervals",
                aliases: alias.value.trim() ? JSON.parse(alias.value) : {},
                annotationMiB: 64,
              };
              const response = await request("annotate", {
                sourceId: d.id,
                files: [...files.files],
                options,
              });
              S.sources.set(d.id, response.source);
              S.context.sourceFingerprint = response.source.fingerprint;
              S.results.clear();
              S.populations = S.populations.filter(
                (pop) => pop.sourceId !== d.id,
              );
              S.revision++;
              syncControls();
              render();
              status(
                `Imported ${fmt(response.elements)} annotation objects; previous results for this source invalidated`,
              );
            } catch (e) {
              fail(e);
            }
          },
          "primary",
        ),
      );
    }
    table(
      ann,
      ["Category ID", "Available layer", "Kind"],
      d.categories.slice(0, 100).map((c) => [c.id, c.label, c.kind]),
    );
    if (d.annotationFiles?.length)
      table(
        ann,
        ["File", "Format", "SHA-256"],
        d.annotationFiles.map((f) => [f.name, f.format, f.sha256]),
      );
  }
  function statistics() {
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
    request("page", {
      id: r.id,
      options: {
        ...S.table,
        normalization: S.context.normalization,
        limit: 50,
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
            S.table.offset = Math.max(0, S.table.offset - 50);
            render();
          }),
          node(
            "span",
            `${fmt(page.offset + 1)}–${fmt(Math.min(page.total, page.offset + 50))} / ${fmt(page.total)} · ranked pages bounded to 10,000; word order/export covers all`,
          ),
          btn("Next", () => {
            S.table.offset += 50;
            render();
          }),
        );
        target.append(pager);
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
      });
      if (!target.isConnected) return;
      const maxAll = Math.max(
        0,
        ...data.groups.flatMap((g) =>
          g.rows.flatMap((w) =>
            w.rows
              .map((v) =>
                g.envelope
                  ? v.max
                  : norm === "count"
                    ? Number(v.count)
                    : v[norm],
              )
              .filter((x) => x !== null),
          ),
        ),
      );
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
                ...(group.envelope ? { low: v.min, high: v.max } : {}),
              };
            }),
          }));
        const model = {
          title:
            group.record +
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
        S.plots.push(
          E.mountPlot(target, model, {
            metadata: viewMetadata(r),
            onPoint: (coordinate) =>
              goMap(
                group.record,
                Math.max(0, Math.floor(coordinate)),
                Math.ceil(coordinate + Math.max(100, S.context.window)),
              ),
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
  function windowTable(r) {
    const p = panel("Raw window table");
    const rows =
      S.windowPage?.id === r.id && S.windowPage.offset === S.windowOffset
        ? S.windowPage.rows
        : r.windows.slice(S.windowOffset, S.windowOffset + 50);
    table(
      p,
      [
        "Record",
        "Window",
        "Word",
        "Count",
        "Selected / original starts",
        "Selected bp",
        "Value",
        "Support",
        "Map",
      ],
      rows.flatMap((w) =>
        w.rows.map((v) => [
          w.record,
          `[${fmt(w.start)}, ${fmt(w.end)})`,
          v.word,
          v.count,
          `${fmt(r.type === "search" ? w.stats.selected_query_starts : w.stats.selected_starts)} / ${fmt(r.type === "search" ? w.stats.source_query_starts : w.stats.source_starts)}`,
          w.stats.selected,
          S.context.normalization === "count"
            ? v.count
            : v[S.context.normalization],
          w.low_support ? "Low (<100 starts)" : "Eligible",
          btn("Map", () => goMap(w.record, w.start, w.end)),
        ]),
      ),
    );
    p.append(
      node(
        "p",
        `${fmt(r.windowCount)} windows · width ${fmt(r.metadata.context.window)}, step ${fmt(r.metadata.context.step)} · ${r.metadata.context.step === r.metadata.context.window ? "non-overlapping bins" : "sliding windows"} · NA denotes no eligible starts`,
        "note",
      ),
    );
    const pages = node("div", undefined, "table-pages");
    pages.append(
      btn("Previous", () => loadWindows(r, Math.max(0, S.windowOffset - 50))),
      node(
        "span",
        "Window rows " +
          fmt(S.windowOffset + 1) +
          "–" +
          fmt(Math.min(r.windowCount, S.windowOffset + 50)),
      ),
      btn("Next", () => loadWindows(r, S.windowOffset + 50)),
    );
    p.append(pages);
  }
  async function loadWindows(r, offset) {
    try {
      const page = await client.call("windows", {
        id: r.id,
        offset,
        limit: 50,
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
        v.record,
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
        word: c.words[0],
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
            { metadata: viewMetadata(r) },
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
        word: S.context.words[0],
        sort,
        direction,
        offset,
        limit: 50,
      });
      if (!target?.isConnected) return;
      S.elementOffset = offset;
      target.replaceChildren();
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
            e.record,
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
              Math.max(0, offset - 50),
              target,
            ),
          ),
          node(
            "span",
            `${offset + 1}–${Math.min(page.total, offset + 50)} / ${page.total}`,
          ),
          btn("Next", () =>
            loadElementPage(r, sort, direction, offset + 50, target),
          ),
        ]),
      );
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
        btn("Previous", () => compareNow(Math.max(0, r.offset - 50))),
        node(
          "span",
          `${r.offset + 1}–${Math.min(r.total, r.offset + 50)} / ${r.total}`,
        ),
        btn("Next", () => compareNow(r.offset + 50)),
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
        limit: 50,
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
      client.cancel(S.currentTask);
      S.partAbort?.();
      S.partAbort = null;
      $("part-download").hidden = true;
      status("Cancelling bounded Worker task…");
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
        S.page = b.dataset.page;
        render();
      }),
  );
})();
