/* Hash routes keep the standalone file usable without server rewrites. */
"use strict";
(() => {
  const app = KmeromicsExplorer,
    S = app.state,
    M = KM,
    $ = (id) => document.getElementById(id);
  const node = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const div = (...items) => {
    const e = node("div", null, "km-row");
    e.append(...items);
    return e;
  };
  const fmt = (x) =>
    x == null ? "—" : x.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const title = (text) => node("h1", text);
  const note = (text) => node("p", text, "km-note");
  const link = (text, path) => {
    const a = node("a", text);
    a.href = "#" + path;
    return a;
  };
  const error = node("div", null, "km-error");
  error.setAttribute("role", "alert");
  function fail(e) {
    error.textContent = e.message;
    error.scrollIntoView({ block: "nearest" });
  }
  function button(text, action, primary = false) {
    const b = node("button", text, primary ? "primary" : "");
    b.type = "button";
    b.onclick = async () => {
      error.textContent = "";
      try {
        await action();
      } catch (e) {
        fail(e);
      }
    };
    return b;
  }
  function input(label, value = "", type = "text") {
    const e = node("input");
    e.type = type;
    e.value = value;
    e.setAttribute("aria-label", label);
    return e;
  }
  function select(label, options, value) {
    const e = node("select");
    e.setAttribute("aria-label", label);
    for (const [v, t] of options) e.add(new Option(t, v));
    e.value = value;
    return e;
  }
  function field(label, e) {
    const l = node("label", label);
    l.append(e);
    return l;
  }
  function details(label, ...items) {
    const d = node("details");
    d.append(node("summary", label), ...items);
    return d;
  }
  const source = () => S.sources.get(S.context?.sourceId);
  const genomePath = (kind, d = source()) =>
    "genome/" + encodeURIComponent(d.id) + "/" + kind;
  const content = node("main");
  content.id = "workspace";
  const nav = node("div", null, "km-nav"),
    area = node("div", null, "km-area");
  const routes = {
    genomes: "Genomes",
    samples: "My samples",
    analysis: "Analysis",
    comparison: "Comparison",
    settings: "Settings",
  };
  const menu = select("Section", Object.entries(routes), "genomes");
  const go = (path) => {
    if (location.hash === "#" + path) route();
    else location.hash = path;
  };
  menu.onchange = () => go(menu.value);
  nav.append(menu);
  for (const [path, label] of Object.entries(routes))
    nav.append(link(label, path));
  const header = document.querySelector("header");
  header.querySelector("strong").textContent = "KMeromics v2";
  header.querySelector("small").textContent = "GENOME RESEARCH";
  header.querySelector("a").href = "#genomes";
  header.querySelector(".header-meta").hidden = true;
  header.append(nav);
  header.after(area, error, content);
  const library = $("library-panel"),
    imports = $("source-panel"),
    research = $("research");
  const importPanel = details("Import genome or open package", imports);
  importPanel.className = "km-import";
  library.before(importPanel);
  library.querySelector("h1").textContent = "Local library";
  imports.querySelector("h1").remove();
  const state = new Map(),
    comparison = new Set();
  let epoch = 0,
    catalog = null,
    pendingCatalog = null,
    returnPath = null;
  const scopes = (d) => {
    if (!state.has(d.fingerprint))
      state.set(
        d.fingerprint,
        Object.fromEntries(
          Object.keys(M.types).map((kind) => [kind, M.blank()]),
        ),
      );
    return state.get(d.fingerprint);
  };
  function report(stats, available) {
    const grid = node("div", null, "km-metrics");
    for (const [label, value] of Object.entries({
      ...(available !== undefined ? { Available: available } : {}),
      [available === undefined ? "Elements" : "Selected"]: stats.n,
      ...(stats.missing ? { "Unknown lengths": stats.missing } : {}),
      "Total bp": stats.total,
      "Mean bp": stats.mean,
      "Median bp": stats.median,
      "Min bp": stats.min,
      "Max bp": stats.max,
    })) {
      const cell = node("div");
      cell.append(node("small", label), node("strong", fmt(value)));
      grid.append(cell);
    }
    return grid;
  }
  function bars(pairs, maximum, denominator, legend = "Reference sequences") {
    const total = denominator ?? pairs.reduce((sum, [, n]) => sum + n, 0);
    return KMCharts.chart({
      type: "horizontal",
      maximum,
      legend: legend + " · share of " + fmt(total),
      items: pairs.map(([label, value]) => {
        const display =
          fmt(value) +
          " · " +
          (total ? fmt((100 * value) / total) + "%" : "NA");
        return { label, value, display, detail: display + " of " + fmt(total) };
      }),
    });
  }
  function lengths(rows, max) {
    if (!rows.length) return note("Empty selection");
    return bars(
      M.modules
        .get("lengthDistribution")
        .compute(rows, max)
        .map(([a, b, n]) => [fmt(a) + "–" + fmt(b), n]),
      rows.length,
      rows.length,
      "Length intervals · bp",
    );
  }
  // Only a page is mounted. Selection always addresses the full matching collection.
  function table(rows, kind, selected, toggle, f = M.blank(), paging = {}) {
    const box = node("div", null, "km-table"),
      tools = div(),
      wrap = node("div", null, "km-scroll"),
      t = node("table");
    const columns =
      kind !== "sequences"
        ? [
            ["id", kind === "genes" ? "Gene ID" : "Element ID"],
            ["name", "Name"],
            ["length", "Length (bp)"],
            ["strand", "Strand"],
            ["biotype", "Biotype"],
            ["evidence", "Evidence"],
            ["reference", "Reference"],
            ...(M.types[kind].compound ? [["span", "Genomic span (bp)"]] : []),
            ...(kind !== "genes" ? [["parentGene", "Parent gene"]] : []),
            ...(M.types[kind].parent === "transcripts"
              ? [["parentTranscript", "Parent transcript"]]
              : []),
            ...(kind === "transcripts"
              ? [
                  ["exonCount", "Exons"],
                  ["intronCount", "Introns"],
                ]
              : []),
            ...(["exons", "introns"].includes(kind)
              ? [["ordinals", "Transcript · rank"]]
              : []),
            ...(kind === "cds" ? [["phases", "Phase"]] : []),
            ["start", "Start"],
            ["end", "End"],
          ]
        : [
            ["id", "Sequence ID"],
            ["length", "Length (bp)"],
            ...(toggle ? [] : [["group", "Type"]]),
            ["name", "Header"],
          ];
    let page = paging.page || 0;
    const size = select(
      "Rows per page",
      [25, 50, 100].map((v) => [v, v + " rows"]),
      paging.size || 25,
    );
    const info = node("span"),
      prev = button("Previous", () => {
        page--;
        paint();
      }),
      next = button("Next", () => {
        page++;
        paint();
      });
    size.onchange = () => {
      page = 0;
      paint();
    };
    tools.append(prev, info, next, size);
    wrap.append(t);
    box.append(tools, wrap);
    const sorted = rows.slice();
    function sort() {
      const key = f.sort;
      sorted.sort(
        (a, b) => ((a[key] > b[key]) - (a[key] < b[key])) * (f.desc ? -1 : 1),
      );
    }
    function paint() {
      const n = +size.value;
      page = Math.max(0, Math.min(page, Math.ceil(rows.length / n) - 1));
      tools.hidden = rows.length <= 25;
      prev.hidden = next.hidden = info.hidden = rows.length <= n;
      paging.size = n;
      paging.page = page;
      const start = n * page;
      info.textContent =
        fmt(rows.length ? start + 1 : 0) +
        "–" +
        fmt(Math.min(start + n, rows.length)) +
        " / " +
        fmt(rows.length);
      prev.disabled = !page;
      next.disabled = start + n >= rows.length;
      t.replaceChildren();
      const head = t.createTHead().insertRow(),
        body = t.createTBody();
      if (toggle) head.append(node("th", "Use"));
      for (const [key, label] of columns) {
        const th = node("th");
        th.append(
          button(label + (key === f.sort ? (f.desc ? " ↓" : " ↑") : ""), () => {
            f.desc = key === f.sort ? !f.desc : false;
            f.sort = key;
            page = 0;
            sort();
            paint();
          }),
        );
        head.append(th);
      }
      for (const o of sorted.slice(start, start + n)) {
        const tr = body.insertRow();
        if (toggle) {
          const check = input("Select " + o.id, "", "checkbox");
          check.checked = selected.has(o.key);
          check.onchange = () => toggle([o], check.checked);
          tr.insertCell().append(check);
        }
        for (const [key] of columns) {
          const cell = tr.insertCell();
          cell.textContent =
            key === "ordinals"
              ? o.ordinals
                  .map(([id, n]) => id.slice(id.indexOf(":") + 1) + " · " + n)
                  .join(", ")
              : typeof o[key] === "number"
                ? fmt(o[key])
                : o[key];
          if (typeof o[key] === "number") cell.className = "km-number";
        }
      }
    }
    sort();
    paint();
    return box;
  }
  const modules = {
    span: { label: "Genomic span", keys: ["spanMin", "spanMax"] },
    ordinal: { label: "Ordinal (5′→3′)", category: "ordinal" },
    exonCount: { label: "Exon count", category: "exonCount" },
    intronCount: { label: "Intron count", category: "intronCount" },
    length: { label: "Length", keys: ["min", "max"] },
    strand: { label: "Strand", category: "strand" },
    name: { label: "Name and identifier", keys: ["query"] },
    biotype: { label: "Biotype", category: "biotype" },
    evidence: { label: "Evidence", category: "evidence" },
    type: { label: "Sequence type", category: "group" },
    individual: { label: "Individual selection", keys: ["ids"] },
    kmers: { label: "K-mers" },
  };
  const byType = {
    sequences: ["length", "type", "name", "individual", "kmers"],
    genes: [
      "length",
      "strand",
      "name",
      "biotype",
      "evidence",
      "individual",
      "kmers",
    ],
  };
  for (const [kind, type] of Object.entries(M.types)) {
    if (!["genes", "transcripts"].includes(type.parent)) continue;
    byType[kind] = [...byType.genes];
    byType[kind].splice(
      1,
      0,
      ...(type.compound ? ["span"] : []),
      ...(kind === "transcripts"
        ? ["exonCount", "intronCount"]
        : type.compound
          ? []
          : ["ordinal"]),
    );
  }
  const pathFor = (kind, mod = "") => genomePath(kind) + (mod ? "/" + mod : "");
  const describeValue = (v) =>
    v === "+" ? "+ Forward" : v === "-" ? "− Reverse" : v;
  function without(f, mod) {
    const { category, keys } = modules[mod],
      result = { ...f },
      blank = M.blank();
    for (const key of keys || [category]) result[key] = blank[key];
    if (category === "group") delete result.preset;
    return result;
  }
  function filterLinks(kind, all) {
    const box = node("div", null, "km-active");
    for (const owner of M.ancestors(kind)) {
      const f = all[owner];
      for (const mod of byType[owner]) {
        const { category, label } = modules[mod];
        let value;
        if (category) {
          const choices = M.choices(f, category);
          if (choices !== null)
            value = choices.length
              ? choices.map(describeValue).join(", ")
              : "None";
        } else if (mod === "span" && (f.spanMin || f.spanMax))
          value = (f.spanMin || "0") + "–" + (f.spanMax || "∞") + " bp";
        else if (mod === "name") value = f.query;
        else if (mod === "individual" && f.ids !== null)
          value = fmt(f.ids.length) + " IDs";
        else if (mod === "length" && (f.min !== "" || f.max !== ""))
          value =
            (f.min && f.max
              ? fmt(+f.min) + "–" + fmt(+f.max)
              : f.min
                ? "≥ " + fmt(+f.min)
                : "≤ " + fmt(+f.max)) + " bp";
        if (!value) continue;
        const chip = link(
          (owner === kind || mod === "type"
            ? ""
            : M.types[owner].label + " · ") +
            label +
            " · " +
            value,
          pathFor(owner, mod),
        );
        chip.title = chip.textContent;
        box.append(chip);
      }
    }
    return box;
  }
  function categoryPicker(key, rows, before, f, form) {
    const counts = new Map();
    for (const row of before) {
      for (const v of M.values(row, key))
        counts.set(v, (counts.get(v) || 0) + 1);
    }
    const prior = M.choices(f, key);
    const values = [
      ...new Set([...rows.flatMap((o) => M.values(o, key)), ...(prior || [])]),
    ].sort(
      (a, b) =>
        (counts.get(b) || 0) - (counts.get(a) || 0) || a.localeCompare(b),
    );
    const chosen = new Set(prior ?? values),
      box = node("div", null, "km-options"),
      search = input("Find values"),
      total = note("");
    search.placeholder = "Find values";
    const draw = () => {
      const matches = values.filter((v) =>
        describeValue(v).toLowerCase().includes(search.value.toLowerCase()),
      );
      box.replaceChildren();
      const items = matches.slice(offset, offset + 24).map((value) => {
        const n = counts.get(value) || 0;
        const display =
          fmt(n) +
          " · " +
          (before.length ? fmt((100 * n) / before.length) + "%" : "—");
        return {
          label: describeValue(value),
          key: value,
          display,
          value: n,
          active: chosen.has(value),
          detail:
            fmt(n) +
            " elements · " +
            (before.length
              ? KMCharts.number((100 * n) / before.length) + "%"
              : "NA") +
            " · " +
            (chosen.has(value) ? "Checked" : "Unchecked"),
        };
      });
      const toggle = (d) => {
        if (chosen.has(d.key)) chosen.delete(d.key);
        else chosen.add(d.key);
        draw();
      };
      box.append(
        KMCharts.chart({
          type: "horizontal",
          items,
          maximum: before.length,
          legend:
            "Elements · share of " +
            fmt(before.length) +
            " available · grey = unchecked",
          checkbox: (d) => {
            const check = input(d.label, "", "checkbox");
            check.checked = d.active;
            check.onchange = () => toggle(d);
            return check;
          },
          actions: (d) => [
            button(d.active ? "Uncheck value" : "Check value", () => toggle(d)),
          ],
        }),
      );
      prev.disabled = !offset;
      next.disabled = offset + 24 >= matches.length;
      info.textContent = matches.length
        ? offset +
          1 +
          "–" +
          Math.min(offset + 24, matches.length) +
          " / " +
          matches.length
        : "No matching values";
      update();
    };
    const update = () => {
      const n = [...chosen].reduce((a, v) => a + (counts.get(v) || 0), 0);
      total.textContent =
        fmt(chosen.size) +
        (chosen.size === 1 ? " value checked · " : " values checked · ") +
        fmt(n) +
        " elements if applied";
    };
    let offset = 0;
    const info = node("span"),
      prev = button("Previous", () => {
        offset -= 24;
        draw();
      }),
      next = button("Next", () => {
        offset += 24;
        draw();
      });
    search.oninput = () => {
      offset = 0;
      draw();
    };
    if (values.length > 24) form.append(div(search, prev, info, next));
    form.append(
      div(
        button("Check all", () => {
          values.forEach((v) => chosen.add(v));
          draw();
        }),
        button("Uncheck all", () => {
          chosen.clear();
          draw();
        }),
      ),
      box,
      total,
    );
    draw();
    return () => ({ [key]: [...chosen] });
  }
  const chartSettings = new WeakMap();
  function controls(...items) {
    const root = node("div", null, "viz-controls");
    root.append(...items);
    return root;
  }
  function sequenceLabel(o) {
    const match = o.name?.match(/\bchromosome\s+([0-9]+|[IVX]+|Y)\b/i);
    const organelle = o.name?.match(/\b(mitochondrion|chloroplast|plastid)\b/i);
    return organelle
      ? organelle[1][0].toUpperCase() + organelle[1].slice(1)
      : match
        ? "Chromosome " + match[1]
        : o.id;
  }
  function lengthViews(kind, rows, before, f, span = false) {
    if (span) {
      const owner = f;
      f = {
        min: f.spanMin,
        max: f.spanMax,
        set spanMin(v) {
          owner.spanMin = v;
        },
        set spanMax(v) {
          owner.spanMax = v;
        },
      };
    }
    const box = node("section", null, "viz-panel");
    const preferences = chartSettings.get(f) || {
      scale: kind !== "sequences" ? "log" : "linear",
      mode: "auto",
      unit: "count",
      bins: "",
      lo: "",
      hi: "",
    };
    chartSettings.set(f, preferences);
    const mode = select(
      "Length view",
      [
        ["auto", "Automatic"],
        ["bars", "Individual lengths"],
        ["bins", "Histogram"],
      ],
      preferences.mode,
    );
    const scale = select(
      "Length scale",
      [
        ["linear", "Linear"],
        ["log", "Logarithmic"],
      ],
      preferences.scale,
    );
    const unit = select(
      "Histogram values",
      [
        ["count", "Elements"],
        ["share", "Share (%)"],
      ],
      preferences.unit,
    );
    const bins = input("Bins", preferences.bins, "number"),
      lo = input("Display minimum bp", preferences.lo, "number"),
      hi = input("Display maximum bp", preferences.hi, "number");
    bins.min = 1;
    bins.max = 100;
    bins.placeholder = "Automatic";
    for (const c of [lo, hi]) {
      c.min = 1;
      c.placeholder = "Auto";
    }
    const body = node("div");
    for (const c of [bins, lo, hi])
      c.onkeydown = (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          try {
            refresh();
          } catch (error) {
            fail(error);
          }
        }
      };
    function refresh() {
      for (const c of [bins, lo, hi]) if (!c.reportValidity()) return;
      if (lo.value && hi.value && +lo.value > +hi.value)
        throw Error("Display minimum exceeds maximum.");
      Object.assign(preferences, {
        mode: mode.value,
        scale: scale.value,
        unit: unit.value,
        bins: bins.value,
        lo: lo.value,
        hi: hi.value,
      });
      draw();
    }
    box.append(
      details(
        "Chart settings",
        controls(
          ...(kind === "sequences" ? [field("View", mode)] : []),
          field("Length scale", scale),
          field("Histogram values", unit),
          field("Bins", bins),
          field("Display min · bp", lo),
          field("Display max · bp", hi),
          button("Update chart", refresh),
          button("Reset display", () => {
            bins.value = lo.value = hi.value = "";
            mode.value = "auto";
            unit.value = "count";
            scale.value = kind !== "sequences" ? "log" : "linear";
            refresh();
          }),
        ),
      ),
      body,
    );
    const ids = f.ids === null ? null : new Set(f.ids);
    function range(a, b) {
      if (span) {
        f.spanMin = String(a);
        f.spanMax = String(b);
        route();
        return;
      }
      f.min = String(a);
      f.max = String(b);
      route();
    }
    function individual(group, all, subset) {
      const max = all.reduce((m, o) => Math.max(m, o.length), 1);
      const divisor = max >= 1e6 ? 1e6 : max >= 1000 ? 1000 : 1;
      const u = divisor === 1e6 ? "Mb" : divisor === 1000 ? "kb" : "bp";
      const log = preferences.scale === "log";
      const size = (n) =>
        (divisor === 1 ? fmt(n) : (n / divisor).toFixed(2)) + " " + u;
      const area = node("div");
      let start = 0;
      const page = () => {
        const items = subset.slice(start, start + 20).map((o) => ({
          label: sequenceLabel(o),
          value: o.length,
          display: size(o.length),
          record: o,
          active: !ids || ids.has(o.key),
          detail:
            o.id +
            " · " +
            fmt(o.length) +
            " bp · " +
            (ids && !ids.has(o.key) ? "Excluded" : "Included"),
        }));
        area.replaceChildren(
          KMCharts.chart({
            type: "horizontal",
            items,
            maximum: max,
            legend:
              group +
              " · independent " +
              preferences.scale +
              " scale · " +
              (log ? "1 bp" : "0") +
              " – " +
              size(max) +
              " · grey = excluded by ID",
            scale: log ? (x) => Math.log10(x) : (x) => x,
            actions: (d) => [
              button(d.active ? "Exclude sequence" : "Include sequence", () => {
                const set = new Set(f.ids ?? rows.map((o) => o.key));
                if (d.active) set.delete(d.record.key);
                else set.add(d.record.key);
                f.ids = [...set];
                route();
              }),
              button("Only this sequence", () => {
                f.ids = [d.record.key];
                route();
              }),
            ],
          }),
        );
        if (subset.length > 20) {
          const prev = button("Earlier lengths", () => {
              start -= 20;
              page();
            }),
            next = button("More lengths", () => {
              start += 20;
              page();
            });
          prev.disabled = !start;
          next.disabled = start + 20 >= subset.length;
          area.append(
            div(
              prev,
              note(
                start +
                  1 +
                  "–" +
                  Math.min(start + 20, subset.length) +
                  " / " +
                  subset.length,
              ),
              next,
            ),
          );
        }
      };
      page();
      body.append(area);
    }
    function histogram(group, all) {
      if (!all.length) {
        body.append(note(group + " · No elements before the length filter"));
        return;
      }
      const min =
        +preferences.lo ||
        all.reduce((a, o) => Math.min(a, o.length), Infinity);
      const max =
        +preferences.hi || all.reduce((a, o) => Math.max(a, o.length), 1);
      const n =
        +preferences.bins ||
        Math.min(60, Math.max(4, Math.ceil(Math.cbrt(all.length) * 2)));
      const relative = preferences.unit === "share",
        lower = +f.min || 0,
        upper = f.max === "" ? Infinity : +f.max;
      const items =
        max < min
          ? []
          : KMCharts.histogram(
              all,
              min,
              max,
              n,
              preferences.scale === "log",
            ).map(({ a, b, count }) => {
              const pct = (100 * count) / all.length;
              return {
                label: fmt(a) + "–" + fmt(b) + " bp",
                tick: fmt(a),
                value: relative ? pct : count,
                a,
                b,
                active:
                  b < lower || a > upper
                    ? false
                    : a < lower || b > upper
                      ? "partial"
                      : true,
                detail:
                  fmt(count) +
                  " elements · " +
                  KMCharts.number(pct) +
                  "% of " +
                  fmt(all.length),
              };
            });
      body.append(
        KMCharts.chart({
          type: "histogram",
          items,
          unit: relative ? "Share (%)" : "Elements",
          wholeTicks: !relative,
          axis:
            "Lower edge · bp · " +
            preferences.scale +
            " · inclusive through " +
            fmt(max) +
            " bp",
          legend:
            group +
            " · before length filter · " +
            fmt(all.length) +
            " elements · " +
            fmt(items.length) +
            " bins" +
            (f.min || f.max ? " · grey outside, amber partial" : ""),
          actions: (d) => [
            button("Use interval", () => range(d.a, d.b)),
            ...(f.min || f.max
              ? [
                  button("Extend range", () =>
                    range(
                      lower ? Math.min(lower, d.a) : "",
                      upper === Infinity ? "" : Math.max(upper, d.b),
                    ),
                  ),
                ]
              : []),
          ],
        }),
      );
    }
    function draw() {
      body.replaceChildren();
      if (kind !== "sequences") {
        histogram(
          M.types[kind].label + (span ? " · genomic span" : ""),
          before.filter((o) => o.length != null),
        );
        return;
      }
      const available = M.select(rows, { ...f, ids: null }).members;
      for (const group of M.groups) {
        const all = available.filter((o) => o.group === group),
          population = before.filter((o) => o.group === group);
        if (!all.length && !population.length) continue;
        if (
          preferences.mode === "bins" ||
          !all.length ||
          (preferences.mode === "auto" &&
            Math.max(all.length, population.length) > 20)
        )
          histogram(group, population);
        else
          individual(
            group,
            all,
            all.filter(
              (o) =>
                o.length >= (+preferences.lo || 0) &&
                o.length <= (+preferences.hi || Infinity),
            ),
          );
      }
      if (!body.childElementCount) body.append(note("No matching sequences"));
    }
    draw();
    return box;
  }
  function propertyPage(mod, rows, f, before, selected, kind) {
    const { category } = modules[mod],
      form = node("form", null, "km-property");
    content.append(
      note("With other filters · " + fmt(before.length) + " available"),
      node(
        "strong",
        fmt(selected.length) + " selected after this filter",
        "km-after",
      ),
    );
    let read, distribution;
    if (category) {
      if (category === "evidence")
        form.append(
          note(
            "Annotated uses source records. Reconstructed intervals follow transcript structure. Inferred spans use linked annotation.",
          ),
        );
      read = categoryPicker(category, rows, before, f, form);
    } else if (mod === "length" || mod === "span") {
      const span = mod === "span";
      if (span) before = before.map((o) => ({ length: o.span }));
      const stats = M.stats(before);
      const min = input("Min bp", span ? f.spanMin : f.min, "number"),
        max = input("Max bp", span ? f.spanMax : f.max, "number");
      min.min = max.min = 0;
      form.append(div(field("Min bp", min), field("Max bp", max)));
      distribution = node("section");
      distribution.append(
        node("h2", modules[mod].label + " before this filter · bp"),
        report(stats),
        lengthViews(kind, rows, before, f, span),
      );
      read = () => {
        if (max.value !== "" && +min.value > +max.value)
          throw Error("Minimum length exceeds maximum.");
        return span
          ? { spanMin: min.value, spanMax: max.value }
          : { min: min.value, max: max.value };
      };
    } else {
      const q = input("Name or ID", f.query);
      q.placeholder = "Name, ID or glob (* ?)";
      form.append(
        note(
          fmt(new Set(before.map((o) => o.id)).size) +
            " distinct identifiers · " +
            fmt(before.filter((o) => o.name).length) +
            " named elements",
        ),
        field("Name or ID", q),
      );
      read = () => ({ query: q.value });
    }
    const apply = node("button", "Apply filter", "primary");
    apply.type = "submit";
    form.append(
      div(
        apply,
        button("Clear filter", () => {
          Object.assign(f, without(f, mod));
          route();
        }),
      ),
    );
    if (distribution) form.append(distribution);
    form.onsubmit = (e) => {
      e.preventDefault();
      try {
        Object.assign(f, read());
        route();
      } catch (error) {
        fail(error);
      }
    };
    content.append(form);
  }
  function elements(d, kind, rows, quality, mod) {
    const all = scopes(d),
      f = all[kind],
      type = M.types[kind];
    const parent = type.parent ? M.select(M.sequences(d), all.sequences) : null;
    const pick = (filter) =>
      M.select(rows, filter, parent?.members ?? null, M.types.genes.parentKey);
    const view = pick(f);
    const active = filterLinks(kind, all);
    content.append(
      title(mod ? type.label + " · " + modules[mod].label : type.label),
      active,
    );
    if (parent)
      content.append(
        link(
          "Sequences · " + fmt(parent.members.length) + " selected",
          pathFor("sequences"),
        ),
      );
    if (
      quality &&
      (quality.unavailable.length ||
        quality.partial.length ||
        d.annotationReports?.some((x) => x.excluded_records))
    ) {
      content.append(
        details(
          "Partial annotation · available objects only",
          note(
            quality.unavailable.length +
              " unannotated references · " +
              quality.partial.length +
              " partial reference ranges. Missing annotation does not imply absence.",
          ),
          link("View annotation reports", genomePath("annotations", d)),
        ),
      );
    }
    if (quality?.issues && !quality.rows.length)
      content.append(
        note(
          "No supported annotation for this category. Biological absence cannot be inferred.",
        ),
      );
    if (type.compound)
      content.append(
        note(
          "Length sums annotated segments. Genomic span includes intervening bases. Missing spliced lengths are excluded from length statistics.",
        ),
      );
    if (quality?.issues && Object.keys(quality.issues).length)
      content.append(
        details(
          "Annotation diagnostics · related categories",
          ...Object.entries(quality.issues).map(([ref, items]) =>
            note(
              ref +
                " · " +
                Object.entries(items)
                  .map(([name, n]) => name + ": " + n)
                  .join(" · "),
            ),
          ),
        ),
      );
    if (mod === "kmers") {
      return kmerPage(null, null, epoch, {
        ...selectionData(d, kind, view.members, all),
        sourceId: d.id,
        name: "Current selection",
        stats: { n: view.members.length },
      });
    }
    if (mod && mod !== "individual")
      return propertyPage(
        mod,
        rows,
        f,
        pick(without(f, mod)).members,
        view.members,
        kind,
      );
    const results = node("div"),
      folded = new Map(),
      pages = {},
      selected = new Set();
    content.append(results);
    function modify(items, on) {
      const set = new Set(f.ids ?? rows.map((o) => o.key));
      for (const item of items) on ? set.add(item.key) : set.delete(item.key);
      f.ids = [...set];
      update();
    }
    function update() {
      const ids = new Set(f.ids);
      const current =
        f.ids === null
          ? view.visible
          : view.visible.filter((o) => ids.has(o.key));
      selected.clear();
      current.forEach((o) => selected.add(o.key));
      active.replaceChildren(...filterLinks(kind, all).childNodes);
      for (const section of results.querySelectorAll("details"))
        folded.set(
          section.dataset.group || section.firstChild.textContent,
          section.open,
        );
      results.replaceChildren();
      const status =
        f.ids === null
          ? ""
          : f.ids.length === 0
            ? "Explicit empty set · "
            : "Manual selection · ";
      results.append(
        report(M.stats(current), view.available.length),
        note(
          status +
            fmt(view.visible.length) +
            " matching before individual selection",
        ),
      );
      if (!mod) {
        const links = node("nav", null, "km-modules");
        for (const key of byType[kind])
          links.append(link(modules[key].label, pathFor(kind, key)));
        results.append(
          links,
          div(
            button(
              "Create sample",
              () => saveSelection(d, kind, current, all),
              true,
            ),
            button("Export element list", () =>
              exportRows({
                ...selectionData(d, kind, current, all),
                id: "current",
                version: 0,
              }),
            ),
          ),
        );
        results.append(
          lengthViews(kind, rows, pick(without(f, "length")).members, f),
        );
        if (kind !== "sequences") {
          const refs = new Map();
          for (const o of current)
            refs.set(o.record, (refs.get(o.record) || 0) + 1);
          results.append(
            details(
              "Reference sequences",
              referenceChart([...refs].sort((a, b) => b[1] - a[1])),
            ),
          );
        }
      } else
        results.append(
          div(
            button("Select all matches", () => {
              f.ids = view.visible.map((o) => o.key);
              update();
            }),
            button("Select none", () => {
              f.ids = [];
              update();
            }),
            button("Clear manual selection", () => {
              f.ids = null;
              update();
            }),
          ),
        );
      if (kind === "sequences") {
        for (const group of M.groups) {
          const items = view.visible.filter((o) => o.group === group);
          if (!items.length) continue;
          const count = items.reduce((n, o) => n + selected.has(o.key), 0);
          const section = details(
            group + " · " + fmt(count) + " / " + fmt(items.length),
            div(
              button("Select group", () => modify(items, true)),
              button("Clear group", () => modify(items, false)),
            ),
          );
          section.dataset.group = group;
          section.open = folded.get(group) ?? true;
          section.append(
            table(items, kind, selected, modify, f, (pages[group] ??= {})),
          );
          results.append(section);
        }
      } else
        results.append(
          table(view.visible, kind, selected, modify, f, (pages.genes ??= {})),
        );
      for (const section of results.querySelectorAll(
        "details:not([data-group])",
      ))
        section.open = folded.get(section.firstChild.textContent) ?? false;
    }
    update();
  }
  function referenceChart(pairs) {
    const root = node("div");
    let offset = 0;
    function draw() {
      const prev = button("Previous", () => {
          offset -= 25;
          draw();
        }),
        next = button("Next", () => {
          offset += 25;
          draw();
        });
      prev.disabled = !offset;
      next.disabled = offset + 25 >= pairs.length;
      root.replaceChildren(
        bars(
          pairs
            .slice(offset, offset + 25)
            .map(([k, n]) => [k.replace(/^user\|/, ""), n]),
          pairs[0]?.[1],
          pairs.reduce((sum, [, n]) => sum + n, 0),
          "Elements per reference",
        ),
      );
      if (pairs.length > 25) root.append(div(prev, next));
    }
    draw();
    return root;
  }
  function dialog(heading, initial, description, save, notice = "") {
    const modal = node("dialog"),
      form = node("form"),
      name = input("Sample name", initial),
      desc = input("Description", description),
      message = note(notice);
    name.required = true;
    name.maxLength = 160;
    const submit = node("button", "Save sample", "primary");
    form.append(
      node("h2", heading),
      field("Sample name", name),
      field("Description", desc),
      message,
      div(
        button("Cancel", () => modal.close()),
        submit,
      ),
    );
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!name.value.trim()) return;
      submit.disabled = true;
      try {
        const head = await save(name.value.trim(), desc.value.trim());
        modal.close();
        go("samples/" + head.id + "/" + head.version);
      } catch (ex) {
        message.textContent = ex.message;
        submit.disabled = false;
      }
    };
    modal.onclose = () => modal.remove();
    modal.append(form);
    document.body.append(modal);
    modal.showModal();
    name.select();
  }
  function selectionData(d, kind, members, all) {
    const criteria = structuredClone(
      Object.fromEntries(M.ancestors(kind).map((k) => [k, all[k]])),
    );
    const data = {
      kind,
      members,
      criteria,
      genome: d.name,
      assembly: d.assembly,
      reference: d.referenceFingerprint,
      fingerprint: d.fingerprint,
      annotation: d.annotationFiles?.map(({ name, sha256, format }) => ({
        name,
        sha256,
        format,
      })),
      annotationQuality: d.annotationReports?.map(
        ({ status, excluded_records }) => ({ status, excluded_records }),
      ),
      origin: { operation: "Selection", source: d.id },
    };
    return data;
  }
  function saveSelection(d, kind, members, all) {
    const data = selectionData(d, kind, members, all);
    dialog(
      "Create sample",
      d.name + " · " + M.types[kind].label,
      "",
      (name, desc) => M.publish(M.snapshot(name, desc, data)),
      fmt(members.length) + " elements · frozen at save",
    );
  }
  function exportRows(s) {
    const columns = [
      "key",
      "id",
      "name",
      "reference",
      "record",
      "start",
      "end",
      "length",
      "group",
      "strand",
      "biotype",
      "evidence",
      "segments",
      "spanSegments",
      "unresolved",
      "span",
      "aliases",
      "phases",
      "parentGene",
      "parentTranscript",
      "geneKeys",
      "txKeys",
      "exonCount",
      "intronCount",
      "ordinals",
    ];
    const { members, ...meta } = s;
    const clean = (value) =>
      (Array.isArray(value)
        ? JSON.stringify(value)
        : String(value ?? "")
      ).replace(/[\t\r\n]/g, " ");
    const lines = members.map((o) =>
      columns.map((k) => clean(o[k])).join("\t"),
    );
    Explorer.download(
      "sample-" + s.id + "-v" + s.version + ".tsv",
      [
        "# " + JSON.stringify({ ...meta, coordinates: "zero-based half-open" }),
        columns.join("\t"),
        ...lines,
      ].join("\n") + "\n",
      "text/tab-separated-values",
    );
  }
  const ref = (s) => ({ id: s.id, version: s.version });
  const path = (s) => "samples/" + s.id + "/" + s.version;
  const label = (s) => s.name + " · v" + s.version + " · " + fmt(s.stats.n);
  async function sampleView(head, version, token) {
    const s = await M.open(head.id, version);
    if (token !== epoch) return;
    if (!s) throw Error("Sample version unavailable");
    const versions = select(
      "Version",
      Array.from({ length: head.version }, (_, i) => [
        i + 1,
        "Version " + (i + 1),
      ]),
      s.version,
    );
    versions.onchange = () => go("samples/" + head.id + "/" + versions.value);
    const actions = div(
      link("My samples", "samples"),
      versions,
      button("Duplicate", () =>
        dialog("Duplicate", s.name + " copy", s.description, (name, desc) =>
          M.publish(
            M.snapshot(name, desc, {
              ...s,
              origin: { operation: "Duplicate", parent: ref(s) },
            }),
          ),
        ),
      ),
      link("K-mers", "kmers/" + s.id + "/" + s.version),
      button("Export element list", () => exportRows(s)),
    );
    content.append(
      actions,
      title(s.name),
      note(s.description),
      note(
        [
          s.genome,
          s.assembly,
          M.types[s.kind].label,
          s.created.slice(0, 10),
        ].join(" · "),
      ),
      report(s.stats),
    );
    const { members, criteria, ...meta } = s;
    const history = node(
      "pre",
      JSON.stringify(
        { ...meta, criteria },
        (k, v) =>
          ["ids", "selectedIds"].includes(k) && Array.isArray(v)
            ? v.length + " explicit IDs"
            : v,
        2,
      ),
    );
    content.append(details("Provenance and criteria", history));
    if (version === head.version) {
      actions.append(
        button("Rename", () =>
          dialog("Rename sample", s.name, s.description, (name, description) =>
            M.publish({ ...s, name, description }),
          ),
        ),
        button("Edit", () => {
          const selected = new Set(members.map((o) => o.key)),
            editor = node("section");
          const d = source();
          // A revision may restore excluded objects only from the exact source.
          let candidates = members;
          if (d?.fingerprint === s.fingerprint) {
            const available =
              s.kind === "sequences"
                ? M.sequences(d)
                : catalog?.kind === s.kind && catalog?.key === s.fingerprint
                  ? catalog.data.rows
                  : [];
            candidates = [
              ...new Map(
                [...members, ...available].map((o) => [o.key, o]),
              ).values(),
            ];
          }
          const save = button(
            "Save new version",
            () => {
              const next = candidates.filter((o) => selected.has(o.key));
              dialog(
                "Publish revision",
                s.name,
                s.description,
                (name, description) =>
                  M.publish({
                    ...s,
                    name,
                    description,
                    members: next,
                    criteria: { selectedIds: next.map((o) => o.key) },
                    origin: { operation: "Edit", parent: ref(s) },
                  }),
                fmt(next.length) + " elements · version " + (version + 1),
              );
            },
            true,
          );
          editor.append(
            div(
              node("strong", "Edit membership"),
              save,
              button("Cancel", route),
            ),
            note(
              "Checked objects form the new version. To add objects, first open the matching genome and its element page.",
            ),
            table(candidates, s.kind, selected, (items, on) =>
              items.forEach((o) =>
                on ? selected.add(o.key) : selected.delete(o.key),
              ),
            ),
          );
          content.replaceChildren(title(s.name), editor);
        }),
        button("Delete", async () => {
          if (confirm("Delete all versions of " + s.name + "?")) {
            await M.publish(s, true);
            comparison.delete(s.id);
            go("samples");
          }
        }),
      );
    }
    if (s.annotationQuality?.some((r) => r.excluded_records))
      content.append(
        note(
          "Source annotation was partial at selection. See provenance for excluded record counts.",
        ),
      );
    content.append(node("h2", "Elements"), table(members, s.kind));
  }
  function operations(heads) {
    const choices = heads.map((s) => [s.id, label(s)]),
      left = select("Sample A", choices, heads[0].id),
      right = select("Sample B", choices, heads[1].id);
    const op = select(
      "Operation",
      [
        ["Union", "Union"],
        ["Intersection", "Intersection"],
        ["Difference", "Difference (A − B)"],
      ],
      "Union",
    );
    const message = note(""),
      run = button(
        "Create result",
        async () => {
          const [a, b] = await Promise.all(
            [left, right].map((control) => {
              const h = heads.find((s) => s.id === control.value);
              return M.open(h.id, h.version);
            }),
          );
          const members = M.modules.get("setOperation").compute(a, b, op.value),
            operation = op.value;
          const origin = {
            operation,
            matching: "elementId",
            parents: [ref(a), ref(b)],
          };
          dialog(
            operation,
            a.name + " " + operation + " " + b.name,
            "",
            (name, description) =>
              M.publish(
                M.snapshot(name, description, {
                  ...a,
                  members,
                  criteria: origin,
                  origin,
                }),
              ),
            fmt(members.length) + " matching result elements",
          );
        },
        true,
      );
    function check() {
      run.disabled = !M.compatible(
        ...[left, right].map((c) => heads.find((s) => s.id === c.value)),
      );
      message.textContent = run.disabled
        ? "Incompatible assembly, annotation or element type. Use Comparison for descriptive statistics."
        : "Match by stable element ID within the same source version.";
    }
    left.onchange = right.onchange = check;
    check();
    return details(
      "Set operations",
      div(
        field("Sample A", left),
        field("Operation", op),
        field("Sample B", right),
        run,
      ),
      message,
    );
  }
  async function samples(page, id, version, token) {
    const heads = await M.list();
    if (token !== epoch) return;
    heads.sort((a, b) => b.updated.localeCompare(a.updated));
    if (id) {
      const h = heads.find((s) => s.id === id);
      if (!h) throw Error("This sample is unavailable.");
      return sampleView(h, +version || h.version, token);
    }
    content.append(title(routes[page]));
    if (!heads.length) {
      content.append(
        note("Select elements on a category page, then save a sample."),
        link("Open genomes", "genomes"),
      );
      return;
    }
    if (page === "samples") {
      if (heads.length > 1) content.append(operations(heads));
      const list = node("div", null, "km-list");
      for (const h of heads) {
        const card = node("article");
        card.append(
          link(h.name, path(h)),
          note(h.genome + " · " + M.types[h.kind].label + " · v" + h.version),
          div(
            node("strong", fmt(h.stats.n) + " elements"),
            node("span", fmt(h.stats.total) + " bp"),
            link("Open", path(h)),
          ),
        );
        list.append(card);
      }
      content.append(list);
      return;
    }
    const controls = node("div", null, "km-picks"),
      output = node("div");
    for (const h of heads) {
      const box = input("Compare " + h.name, "", "checkbox");
      box.checked = comparison.has(h.id);
      box.onchange = () => {
        box.checked ? comparison.add(h.id) : comparison.delete(h.id);
        output.replaceChildren();
      };
      controls.append(field(label(h), box));
    }
    content.append(
      controls,
      button(
        "Compare samples",
        async () => {
          const selected = heads.filter((h) => comparison.has(h.id));
          if (selected.length < 2) throw Error("Select at least two samples.");
          const max = selected.reduce(
            (n, h) => Math.max(n, h.stats.max || 0),
            0,
          );
          output.replaceChildren(
            note(
              "Common length bins (bp). Bar width is the fraction of each sample. Labels give counts. Descriptive comparison only.",
            ),
          );
          const charts = node("div", null, "km-list");
          output.append(charts);
          for (const h of selected) {
            const s = await M.open(h.id, h.version);
            const card = node("article");
            card.append(
              link(s.name, path(s)),
              note(
                s.genome + " · " + M.types[s.kind].label + " · v" + s.version,
              ),
              report(s.stats),
              lengths(s.members, max),
            );
            charts.append(card);
          }
        },
        true,
      ),
      output,
    );
  }
  let liveToken;
  M.register("sampleSpectrum", "spectrum", (args) =>
    app.request("sampleSpectrum", args),
  );
  const settings = { k: 4, feature: false };
  async function kmerPage(id, version, token, selection) {
    const list = selection ? [selection] : await M.list();
    if (
      id &&
      version &&
      !list.some((h) => h.id === id && h.version === +version)
    ) {
      const old = await M.open(id, +version);
      if (old) list.unshift(old);
      else throw Error("Sample revision unavailable");
    }
    if (token !== epoch) return;
    content.append(
      ...(selection
        ? []
        : [title("Sample · K-mers"), link("My samples", "samples")]),
      note(
        "Independent elements and ambiguous bases interrupt a word. Spliced mode joins segments within one element.",
      ),
    );
    if (!list.length) {
      content.append(
        note(
          "Open an element category to calculate a spectrum directly or save a sample.",
        ),
        link("Genomes", "genomes"),
      );
      return;
    }
    const key = (h) => h.id + "/" + h.version;
    const sample = selection
      ? null
      : select(
          "Sample",
          list.map((h) => [
            key(h),
            h.name + " · v" + h.version + " · " + fmt(h.stats.n),
          ]),
          id ? id + "/" + version : key(list[0]),
        );
    const k = select(
      "k",
      Array.from({ length: 12 }, (_, i) => [i + 1, String(i + 1)]),
      settings.k,
    );
    const strand = select(
      "Orientation",
      [
        ["reference", "Reference"],
        ["feature", "Feature strand (5′→3′)"],
      ],
      "reference",
    );
    const representation = select(
      "Representation",
      [
        ["spliced", "Spliced"],
        ["genomic", "Genomic span"],
      ],
      settings.representation || "spliced",
    );
    const modeField = field("Representation", representation);
    representation.onchange = () => {
      settings.representation = representation.value;
      reset();
    };
    const summary = note(""),
      output = node("section");
    const chosen = () => selection ?? list.find((h) => key(h) === sample.value);
    function reset() {
      closeLive();
      output.replaceChildren();
      const s = chosen();
      modeField.hidden = !M.types[s.kind].compound;
      strand.options[1].disabled = s.kind === "sequences";
      strand.value =
        s.kind !== "sequences" && settings.feature ? "feature" : "reference";
      summary.textContent = [
        s.genome,
        M.types[s.kind].label,
        fmt(s.stats.n) + " elements",
        !s.stats.n ? (selection ? "Empty selection" : "Empty sample") : null,
        s.kind === "sequences"
          ? "Reference sequences have no feature strand"
          : null,
        s.annotationQuality?.some((q) => q.excluded_records)
          ? "Partial annotation"
          : null,
      ]
        .filter(Boolean)
        .join(" · ");
      run.disabled = !s.stats.n;
    }
    const run = button(
      "Calculate spectrum",
      async () => {
        reset();
        const s = chosen(),
          job = (liveToken = crypto.randomUUID());
        for (const control of [sample, k, strand, representation, run].filter(
          Boolean,
        ))
          control.disabled = true;
        try {
          const result = await M.modules.get("sampleSpectrum").compute({
            id: s.id,
            version: s.version,
            selection: selection && {
              sourceId: s.sourceId,
              name: s.name,
              kind: s.kind,
              assembly: s.assembly,
              reference: s.reference,
              fingerprint: s.fingerprint,
              members: s.members.map(
                ({
                  key,
                  record,
                  start,
                  end,
                  strand,
                  segments,
                  spanSegments,
                  unresolved,
                }) => ({
                  key,
                  record,
                  start,
                  end,
                  strand,
                  segments,
                  spanSegments,
                  unresolved,
                }),
              ),
            },
            k: +k.value,
            orientation: strand.value,
            representation: representation.value,
            token: job,
          });
          if (liveToken !== job) return;
          spectrumView(output, result, job);
          $("status").textContent =
            "Spectrum ready · " +
            fmt(result.metadata.starts) +
            " eligible starts";
        } finally {
          for (const control of [sample, k, strand, representation, run].filter(
            Boolean,
          ))
            control.disabled = false;
        }
      },
      true,
    );
    if (sample) sample.onchange = reset;
    k.onchange = () => {
      settings.k = +k.value;
      reset();
    };
    strand.onchange = () => {
      settings.feature = strand.value === "feature";
      reset();
    };
    content.append(
      div(
        ...(selection ? [] : [field("Sample", sample)]),
        field("k", k),
        field("Orientation", strand),
        modeField,
        run,
      ),
      summary,
      output,
    );
    reset();
  }
  function closeLive() {
    if (liveToken)
      app.client.call("closeSpectrum", { token: liveToken }).catch(fail);
    liveToken = null;
  }
  function spectrumView(output, { metadata: m, rows }, token) {
    const grid = node("div", null, "km-metrics"),
      t = m.timings;
    for (const [label, value] of Object.entries({
      "Elements used": m.elements,
      Bases: m.bases,
      "Eligible starts": m.starts,
      Detected: m.detected,
      Absent: m.absent,
      "Worker time": (t.total_ms / 1000).toFixed(3) + " s",
    })) {
      const cell = node("div");
      cell.append(
        node("small", label),
        node("strong", typeof value === "number" ? fmt(value) : value),
      );
      grid.append(cell);
    }
    output.append(
      grid,
      note(
        "Representation · " +
          m.representation +
          " · " +
          m.orientation +
          " strand",
      ),
    );
    if (m.missing)
      output.append(
        note(fmt(m.missing) + " excluded without a resolved segment chain."),
      );
    if (m.skipped)
      output.append(note(fmt(m.skipped) + " excluded for unknown strand."));
    output.append(
      note(
        "Frequency = count / eligible starts. " +
          (!m.starts ? "No eligible starts. Frequencies are undefined." : ""),
      ),
      details(
        "Timing details",
        note(
          "Preparation " +
            t.prepare_ms.toFixed(1) +
            " ms · Core " +
            t.compute_ms.toFixed(1) +
            " ms · Summary " +
            (t.summary_ms || 0).toFixed(1) +
            " ms",
        ),
      ),
    );
    const view = select(
      "Spectrum view",
      [
        ["table", "Table"],
        ["bar", "Bar chart"],
        ["line", "Line chart"],
        ...(m.k >= 2 && m.k <= 4 ? [["heatmap", "Heatmap"]] : []),
      ],
      "table",
    );
    const metric = select(
      "Displayed value",
      [
        ["count", "Absolute count"],
        ["frequency", "Frequency"],
        ["percent", "Frequency (%)"],
      ],
      "count",
    );
    const sort = select(
      "Table order",
      [
        ["alphabetical", "Alphabetical"],
        ["ascending", "Count ↑"],
        ["descending", "Count ↓"],
        ["freq-up", "Frequency ↑"],
        ["freq-down", "Frequency ↓"],
      ],
      "alphabetical",
    );
    const scope = select(
      "Words displayed",
      [
        ...(m.k <= 4 ? [["all", "Full spectrum"]] : []),
        ["top", "Most common detected"],
        ["least", "Least common detected"],
        ["words", "Specified words"],
        ["range", "Alphabetical range"],
      ],
      m.k <= 4 ? "all" : "top",
    );
    const limit = input("Number of words", 20, "number"),
      first = input("First rank", 1, "number"),
      words = input("Words", "A".repeat(m.k));
    limit.min = first.min = 1;
    limit.max = 256;
    first.max = m.possible;
    const limitLabel = field("Number · 1–256", limit),
      firstLabel = field("First rank · 1-based", first),
      wordsLabel = field("Words · space or comma", words);
    const options = details(
      "Chart settings",
      controls(
        field("Words displayed", scope),
        limitLabel,
        firstLabel,
        wordsLabel,
        button("Update chart", () => display()),
      ),
    );
    const orderLabel = field("Sort", sort),
      metricLabel = field("Value", metric);
    const host = node("div"),
      box = node("div", null, "km-table"),
      wrap = node("div", null, "km-scroll"),
      table = node("table");
    const total = Math.ceil(m.possible / 50),
      number = input("Page", 1, "number");
    number.min = 1;
    number.max = total;
    number.style.width = "8em";
    let page = 1,
      serial = 0;
    const prev = button("Previous", () => display(page - 1)),
      next = button("Next", () => display(page + 1));
    if (total > 1)
      box.append(
        div(
          prev,
          field("Page of " + fmt(total), number),
          button("Go", () => display(+number.value)),
          next,
        ),
      );
    wrap.append(table);
    box.append(wrap);
    output.append(
      controls(
        field("View", view),
        orderLabel,
        metricLabel,
        button("Export full TSV", () =>
          app.exportResult({ kind: "sample-spectrum", token, format: "tsv" }),
        ),
      ),
      options,
      host,
    );
    function paint(data, n) {
      number.value = page = n;
      prev.disabled = n === 1;
      next.disabled = n === total;
      table.replaceChildren();
      const head = table.createTHead().insertRow(),
        body = table.createTBody();
      for (const label of ["K-mer", "Count", "Frequency", "Frequency (%)"])
        head.append(node("th", label));
      for (const [word, count, freq] of data) {
        const row = body.insertRow();
        row.insertCell().textContent = word;
        for (const v of [
          fmt(count),
          freq == null ? "NA" : String(+freq.toPrecision(7)),
          freq == null ? "NA" : String(+(100 * freq).toPrecision(7)),
        ]) {
          const cell = row.insertCell();
          cell.className = "km-number";
          cell.textContent = v;
        }
      }
      wrap.scrollTop = 0;
      host.replaceChildren(box);
    }
    function config() {
      const tab = view.value === "table",
        heat = view.value === "heatmap";
      orderLabel.hidden = !tab;
      metricLabel.hidden = tab;
      options.hidden = tab || heat;
      limitLabel.hidden = ["all", "words"].includes(scope.value);
      firstLabel.hidden = scope.value !== "range";
      wordsLabel.hidden = scope.value !== "words";
    }
    async function display(n = 1, initial = false) {
      config();
      if (!Number.isInteger(n) || n < 1 || n > total) {
        number.value = page;
        throw Error("Enter a page between 1 and " + total);
      }
      const seq = ++serial,
        type = view.value,
        tab = type === "table",
        heat = type === "heatmap";
      let order = tab
        ? { "freq-up": "ascending", "freq-down": "descending" }[sort.value] ||
          sort.value
        : heat
          ? "all"
          : scope.value;
      const requested = order;
      const args = { token, order, offset: 0, limit: tab ? 50 : 256 };
      if (tab) args.offset = (n - 1) * 50;
      else if (order === "words")
        args.words = [
          ...new Set(
            words.value
              .toUpperCase()
              .split(/[\s,]+/)
              .filter(Boolean),
          ),
        ];
      else if (order !== "all") {
        args.limit = +limit.value;
        if (order === "range") args.offset = +first.value - 1;
      }
      if (["all", "range"].includes(order)) args.order = "alphabetical";
      host.replaceChildren(note("Reading spectrum…"));
      try {
        const data = initial ? rows : await app.request("spectrumSlice", args);
        if (liveToken !== token || seq !== serial) return;
        if (tab) {
          paint(data, n);
          return;
        }
        if (!data.length) {
          host.replaceChildren(note("No detected words."));
          return;
        }
        const unit = metric.selectedOptions[0].textContent;
        const items = data.map(([label, count, f]) => ({
          label,
          value:
            metric.value === "count"
              ? count
              : f == null
                ? null
                : f * (metric.value === "percent" ? 100 : 1),
          detail:
            "Count " +
            fmt(count) +
            " · Frequency " +
            (f == null ? "NA" : String(f) + " · " + f * 100 + "%") +
            (count === 0 ? " · Absent" : ""),
        }));
        const orderText = {
          all: "Full spectrum · alphabetical",
          range: "Alphabetical from rank " + fmt(args.offset + 1),
          top: "Count descending · detected only",
          least: "Count ascending · detected only",
          words: "Input order",
        }[requested];
        const split = Math.floor(m.k / 2);
        const labels = (k) =>
          Array.from({ length: 4 ** k }, (_, i) => Explorer.word(i, k));
        const chart = KMCharts.chart({
          type,
          items,
          unit,
          wholeTicks: metric.value === "count" && !heat,
          legend:
            (heat ? "Rows: prefix · columns: suffix" : orderText) +
            " · " +
            fmt(data.length) +
            " / " +
            fmt(m.possible) +
            " words",
          axis: "K-mer · " + orderText,
          ...(heat
            ? { columns: labels(m.k - split), rows: labels(split) }
            : {}),
        });
        host.replaceChildren(chart);
        if (type === "line")
          host.append(
            note(
              "Adjacent points follow the displayed order only. They do not imply a genomic or biological relationship.",
            ),
          );
      } catch (e) {
        if (token === liveToken && seq === serial)
          host.replaceChildren(note(e.message));
      }
    }
    view.onchange =
      metric.onchange =
      sort.onchange =
      scope.onchange =
        () => display();
    display(1, true);
  }
  function annotationStats(d) {
    const reports = (d.annotationReports || []).filter(
      (r) => !["Import failed", "Import cancelled"].includes(r.status),
    );
    const stats = [
      fmt(d.annotationFiles?.length || 0) +
        " annotation file" +
        (d.annotationFiles?.length === 1 ? "" : "s"),
      fmt(d.categories.length) +
        (d.categories.length === 1 ? " category" : " categories"),
    ];
    if (reports.length) {
      const count = reports.reduce((sum, r) => sum + r.formed_objects, 0);
      stats.push(
        fmt(count) + (count === 1 ? " imported object" : " imported objects"),
      );
    }
    return note(stats.join(" · "));
  }
  function annotations(d, message, timings) {
    const panel = node("section", null, "km-annotations");
    content.replaceChildren(title("Annotations"), annotationStats(d));
    if (message) {
      const outcome = node("p", message, "km-outcome");
      outcome.setAttribute("role", "status");
      content.append(outcome);
    }
    if (timings?.annotation_staging_ms != null) {
      const phases = [
        ["Read and stage", timings.annotation_staging_ms],
        ["Validate records", timings.annotation_validation_ms],
        ["Check relationships", timings.annotation_graph_ms],
        ["Resolve decisions", timings.annotation_decisions_ms],
        ["Build and store elements", timings.annotation_reduce_ms],
        ["Total import", timings.total_ms],
      ];
      content.append(
        details(
          "Import timing",
          ...phases.map(([name, ms]) =>
            note(name + " · " + ((ms || 0) / 1000).toFixed(2) + " s"),
          ),
        ),
      );
    }
    content.append(panel);
    app.annotationPanel(panel, d, true);
  }
  function overview(d) {
    content.append(
      title(d.name),
      note([d.organism, d.assembly].filter(Boolean).join(" · ")),
      ...(d.refseq
        ? [
            details(
              "NCBI RefSeq source",
              note(d.refseq.fasta),
              ...(d.annotationFiles?.some(
                (f) =>
                  f.name === decodeURIComponent(d.refseq.gff.split("/").at(-1)),
              )
                ? [note(d.refseq.gff)]
                : []),
              note(d.annotationReports?.at(-1)?.status || "Sequence only"),
            ),
          ]
        : []),
      report(M.stats(d.records)),
      annotationStats(d),
      div(
        link("Browse sequences", genomePath("sequences")),
        link("Browse genes", genomePath("genes")),
        button("Annotations and reports", () => api.annotations()),
      ),
      node("h2", "Reference sequences"),
    );
    const records = M.sequences(d);
    content.append(
      bars(
        M.groups
          .map((g) => [g, records.filter((o) => o.group === g).length])
          .filter((p) => p[1]),
      ),
      details(
        "Annotation categories · " + d.categories.length,
        note(
          d.categories.map((o) => o.label).join(" · ") ||
            "No annotations loaded",
        ),
      ),
      details("Dataset identity", note(d.fingerprint)),
    );
  }
  function classicLink() {
    const a = node("a", "Classic Explorer");
    a.href = "index.html";
    return a;
  }
  function switchSource(d) {
    if (S.context?.sourceId !== d.id) {
      S.context = S.contexts.get(d.id) || Explorer.newContext(d);
      S.contexts.set(d.id, S.context);
      S.revision++;
    }
  }
  function genomeMenu(d, kind, mod) {
    const picker = select(
      "Element type",
      [
        ...(kind === "analysis" ? [["analysis", "Analysis"]] : []),
        ["overview", "Overview"],
        ["annotations", "Annotations"],
        ...Object.entries(M.types).map(([id, t]) => [id, t.label]),
      ],
      kind,
    );
    picker.onchange = () =>
      go(pathFor(picker.value, byType[picker.value]?.includes(mod) ? mod : ""));
    area.append(link(d.name, genomePath("overview", d)), picker);
    if (byType[kind]) {
      const modulePicker = select(
        "Module",
        [["", "Overview"], ...byType[kind].map((k) => [k, modules[k].label])],
        mod || "",
      );
      modulePicker.onchange = () => go(pathFor(kind, modulePicker.value));
      area.append(modulePicker);
    }
  }
  async function route() {
    closeLive();
    const token = ++epoch;
    const [page = "genomes", id, kind, mod] = (
      location.hash.slice(1) || "genomes"
    ).split("/");
    const top =
      page === "genome" ? "genomes" : page === "kmers" ? "samples" : page;
    document.body.dataset.module = page === "kmers" ? "kmers" : mod || "";
    document.body.dataset.section = top;
    menu.value = top;
    document.title =
      (page === "genome"
        ? kind === "annotations"
          ? "Annotations"
          : M.types[kind]?.label || "Overview"
        : routes[top] || "Genomes") +
      (modules[mod] ? " · " + modules[mod].label : "") +
      " · KMeromics v2";
    nav
      .querySelectorAll("a")
      .forEach((a) => a.classList.toggle("active", a.hash === "#" + top));
    area.replaceChildren();
    content.replaceChildren();
    error.textContent = "";
    library.hidden = importPanel.hidden = research.hidden = true;
    content.hidden = false;
    window.scrollTo(0, 0);
    try {
      if (page === "genomes") {
        content.append(
          title("Genomes"),
          Explorer.refseqPanel(app, { node, button, note, div, field }),
        );
        if (source())
          content.append(
            div(
              link("Resume " + source().name, genomePath("overview")),
              link("Sequences", genomePath("sequences")),
              link("Genes", genomePath("genes")),
            ),
          );
        for (const d of S.sources.values())
          if (!d.prepared && d !== source())
            content.append(div(link(d.name, genomePath("overview", d))));
        library.hidden = imports.hidden = importPanel.hidden = false;
        importPanel.open = false;
        await app.refreshLibrary();
        if (
          epoch === token &&
          !source() &&
          !$("library-list").querySelector("article")
        )
          importPanel.open = true;
        return;
      }
      if (page === "kmers") return await kmerPage(id, kind, token);
      if (page === "settings") {
        content.append(
          title("Settings"),
          note(
            "Genomes and versioned samples stay in this browser profile. Clearing site data removes them. Export important lists separately.",
          ),
          button("Request persistent storage", async () => {
            content.append(
              note(
                (await navigator.storage?.persist?.())
                  ? "Persistence granted"
                  : "Persistence unavailable or declined",
              ),
            );
          }),
          link("Storage usage and library", "genomes"),
          classicLink(),
        );
        return;
      }

      if (page === "samples" || page === "comparison")
        return await samples(page, id, kind, token);
      if (page === "analysis") {
        if (kind === "annotations" && source()) {
          location.replace("#" + genomePath("annotations"));
          return;
        }
        if (!source()) {
          content.append(
            note("Choose a genome before opening analysis."),
            link("Genomes", "genomes"),
          );
          return;
        }
        content.hidden = true;
        research.hidden = false;
        genomeMenu(source(), "analysis");
        S.page = [...document.querySelectorAll("#navigation button")].some(
          (b) => b.dataset.page === id,
        )
          ? id
          : "overview";
        app.syncControls();
        app.render();
        return;
      }
      const key = decodeURIComponent(id),
        d = S.sources.get(key);
      if (!d) {
        const lib = await app.client.call("libraryList");
        if (token !== epoch) return;
        const saved = lib.genomes.find((g) => g.sourceId === key);
        if (!saved) throw Error("Reopen this source from Genomes.");
        returnPath = location.hash.slice(1);
        try {
          await app.load({ kind: "saved", id: saved.id });
        } finally {
          returnPath = null;
        }
        return;
      }
      switchSource(d);
      if (mod && !byType[kind]?.includes(mod))
        throw Error("Module unavailable for this element type");
      genomeMenu(d, kind, mod);
      if (kind === "overview") return overview(d);
      if (kind === "annotations") return annotations(d);
      if (kind === "sequences")
        return await elements(d, kind, M.sequences(d), null, mod);
      if (Object.hasOwn(M.types, kind)) {
        if (
          kind === "genes" &&
          !d.categories.some(
            (c) => c.id === "gene" || c.label.toLowerCase() === "gene",
          )
        ) {
          content.append(
            title("Genes"),
            note("Gene annotation unavailable."),
            button("Add annotations", () => api.annotations()),
          );
          return;
        }
        const all = scopes(d);
        const load = async (k) => {
          if (catalog?.key === d.fingerprint && catalog.kind === k)
            return catalog.data;
          const key = d.fingerprint + "/" + k;
          // A rapid route change can arrive while a different parent is loading.
          // Let the foreground slot clear before starting the next projection.
          if (pendingCatalog && pendingCatalog.key !== key) {
            await pendingCatalog.promise.catch(() => {});
            if (token !== epoch) throw new DOMException("Superseded", "AbortError");
          }
          if (pendingCatalog?.key !== key) {
            if (k === kind) catalog = null;
            const pending = { key };
            pending.promise = app
              .request("geneCatalog", { id: d.id, kind: k })
              .finally(() => {
                if (pendingCatalog === pending) pendingCatalog = null;
              });
            pendingCatalog = pending;
          }
          const data = await pendingCatalog.promise;
          if (token === epoch && k === kind)
            catalog = { key: d.fingerprint, kind: k, data };
          return data;
        };
        content.append(note("Opening " + M.types[kind].label + " properties…"));
        let allowed = null,
          geneSelection = null;
        for (const k of M.ancestors(kind).slice(1, -1)) {
          if (!allowed && !M.restricted(all[k])) continue;
          const upstream = (await load(k)).rows;
          if (token !== epoch) return;
          const eligible = allowed
            ? M.descendants(upstream, allowed, "geneKeys")
            : upstream;
          allowed = new Set(
            M.select(eligible, all[k]).members.map((o) => o.key),
          );
          if (k === "genes") geneSelection = allowed;
        }
        const data = await load(kind);
        if (token !== epoch) return;
        let rows = data.rows;
        if (allowed) {
          const tx = kind !== "transcripts";
          if (tx && geneSelection && !M.restricted(all.transcripts)) {
            rows = M.descendants(rows, geneSelection, "geneKeys");
          } else
            rows = M.descendants(rows, allowed, tx ? "txKeys" : "geneKeys");
          if (tx && ["exons", "introns"].includes(kind))
            rows = rows.map((o) => ({
              ...o,
              ordinal: [
                ...new Set(
                  o.ordinals
                    .filter(([id]) =>
                      allowed.has(JSON.stringify([o.record, id, o.strand])),
                    )
                    .map(([, n]) => String(n)),
                ),
              ],
            }));
        }
        content.replaceChildren();
        $("status").textContent = data.metrics.cache_write_failures
          ? "Local caching failed. Check browser storage."
          : M.types[kind].label +
            " ready · " +
            (data.metrics.lookup_ms / 1000).toFixed(2) +
            " s";
        return await elements(d, kind, rows, data, mod);
      }
      throw Error("Unknown page");
    } catch (e) {
      if (epoch === token) fail(e);
    }
  }
  const api = (window.KMeromicsV2 = {
    open(d, page) {
      research.hidden = true;
      go(returnPath || genomePath(page, d));
    },
    analysis(name) {
      go("analysis/" + name);
    },
    annotations() {
      go(genomePath("annotations"));
    },
    annotationUpdated(previous, updated, message, timings) {
      if (previous.fingerprint !== updated.fingerprint) {
        if (catalog?.key === previous.fingerprint) catalog = null;
        const filters = scopes(updated);
        filters.sequences = structuredClone(scopes(previous).sequences);
        filters.genes = M.blank();
      }
      // A user may have navigated elsewhere while the Worker was running.
      if (source()?.id !== updated.id) return;
      if (location.hash === "#" + genomePath("annotations", updated))
        annotations(updated, message, timings);
      else if (location.hash.startsWith("#genome/") || !research.hidden)
        route();
    },
  });
  document.querySelector("footer").textContent =
    "KMeromics v2 · Phase 3.2 preview · Explorer 0.3.3 · Zero-based, half-open coordinates";
  $("dataset-select").addEventListener("change", () => {
    area.replaceChildren();
    genomeMenu(source(), "overview");
  });
  window.addEventListener("hashchange", route);
  route();
})();
