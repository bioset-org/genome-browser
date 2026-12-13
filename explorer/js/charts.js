/* Shared mark renderer. Inspection never commits a filter. */
"use strict";
globalThis.KMCharts = (() => {
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const div = (cls, text) => el("div", cls, text);
  const number = (v) =>
    v == null
      ? "NA"
      : Number.isInteger(v)
        ? v.toLocaleString("en-US")
        : String(+v.toPrecision(6));
  function action(label, fn) {
    const b = el("button", "", label);
    b.type = "button";
    b.onclick = fn;
    return b;
  }
  function chart({
    type,
    items,
    legend,
    unit,
    axis,
    columns,
    rows,
    actions,
    checkbox,
    scale = (x) => x,
    maximum,
    wholeTicks,
    format = number,
  }) {
    const root = div("viz"),
      caption = div("viz-caption", legend),
      scroll = div("viz-scroll"),
      info = div("viz-info");
    root.dataset.chart = type;
    info.setAttribute("aria-live", "polite");
    root.append(caption, info, scroll);
    if (!items.length) {
      scroll.append("No values to display");
      return root;
    }
    const max = maximum ?? Math.max(...items.map((x) => x.value ?? 0));
    const peak = wholeTicks ? Math.ceil(max / 4) * 4 : max;
    const fraction = (x) =>
      scale(peak) > 0 ? scale(x.value ?? 0) / scale(peak) : 0;
    function zoom(container, initial) {
      const toggle = action("", () =>
        set(!container.classList.contains("fit")),
      );
      function set(fit) {
        container.classList.toggle("fit", fit);
        toggle.textContent = fit ? "Enlarge" : "Fit width";
        scroll.scrollLeft = 0;
      }
      set(initial);
      caption.append(toggle);
    }
    let previous;
    function mark(d, i) {
      const b = action(d.label, () => {
        previous?.removeAttribute("aria-current");
        previous = b;
        b.setAttribute("aria-current", "true");
        info.replaceChildren(
          el("strong", "", d.label),
          el("span", "", d.detail),
        );
        if (actions) info.append(...actions(d));
      });
      b.className = "viz-mark";
      b.dataset.index = i;
      b.dataset.value = d.value ?? "NA";
      b.setAttribute("aria-label", d.label + " · " + d.detail);
      b.title = b.getAttribute("aria-label");
      b.classList.toggle("muted", d.active === false);
      b.classList.toggle("partial", d.active === "partial");
      b.classList.toggle("missing", d.value == null);
      b.style.setProperty("--amount", 100 * fraction(d) + "%");
      return b;
    }
    if (type === "horizontal") {
      for (const [i, d] of items.entries()) {
        const row = div("viz-row"),
          b = mark(d, i);
        if (checkbox) row.append(checkbox(d, b));
        b.replaceChildren(
          el("span", "viz-label", d.label),
          el("span", "viz-track"),
          el("b", "", d.display ?? format(d.value)),
        );
        row.append(b);
        scroll.append(row);
      }
    } else if (type === "heatmap") {
      const key = div("viz-key");
      key.append(unit + " · 0", el("i"), number(peak));
      caption.after(key);
      const matrix = div("viz-matrix");
      matrix.style.gridTemplateColumns =
        "34px repeat(" + columns.length + ",minmax(34px,1fr))";
      matrix.append(
        el("span", "", "↘"),
        ...columns.map((c) => el("span", "", c)),
      );
      for (const [i, d] of items.entries()) {
        if (i % columns.length === 0)
          matrix.append(
            el("span", "viz-prefix", rows[Math.floor(i / columns.length)]),
          );
        const b = mark(d, i);
        const t = fraction(d);
        b.style.backgroundColor =
          "rgb(" +
          [225 - 218 * t, 244 - 144 * t, 240 - 160 * t].join(",") +
          ")";
        b.style.color = t > 0.55 ? "white" : "#183e35";
        b.textContent =
          d.value == null
            ? "NA"
            : columns.length <= 4
              ? d.label
              : d.value === 0
                ? "0"
                : "";
        matrix.append(b);
      }
      scroll.append(matrix);
      if (columns.length > 4) zoom(matrix, false);
    } else {
      const layout = div("viz-layout"),
        ticks = div("viz-ticks"),
        plot = div("viz-plot"),
        band = div("viz-band");
      const hist = type === "histogram",
        height = 185;
      layout.style.setProperty("--height", height + "px");
      root.replaceChildren(
        caption,
        info,
        div("viz-unit", unit),
        layout,
        div("viz-unit", axis),
      );
      layout.append(ticks, scroll);
      for (let i = 4; i >= 0; i--)
        ticks.append(el("span", "", !peak && i ? "" : format((peak * i) / 4)));
      plot.style.minWidth = items.length * (hist ? 27 : 36) + "px";
      plot.style.paddingBottom =
        16 +
        7 * Math.max(...items.map((d) => (d.tick ?? d.label).length)) +
        "px";
      if (hist || items.length > 8) zoom(plot, hist);
      plot.append(band);
      scroll.append(plot);
      if (type === "line") {
        const ns = "http://www.w3.org/2000/svg",
          svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 " + items.length + " 1");
        svg.setAttribute("preserveAspectRatio", "none");
        const path = document.createElementNS(ns, "path");
        path.setAttribute(
          "d",
          items
            .map((d, i) =>
              d.value == null
                ? ""
                : (items[i - 1]?.value != null ? "L" : "M") +
                  (i + 0.5) +
                  " " +
                  (1 - fraction(d)),
            )
            .join(" "),
        );
        path.setAttribute("vector-effect", "non-scaling-stroke");
        svg.append(path);
        band.append(svg);
      }
      items.forEach((d, i) => {
        const b = mark(d, i);
        b.replaceChildren(el("i"), el("span", "", d.tick ?? d.label));
        if (i % Math.ceil(items.length / 8)) b.classList.add("skip-tick");
        band.append(b);
      });
    }
    return root;
  }
  // Integer, inclusive bins. Rounding log edges may coalesce empty integer ranges.
  function histogram(rows, lo, hi, n, log) {
    const edges = [lo];
    for (let j = 1; j < n; j++) {
      const edge = Math.round(
        log
          ? Math.exp(Math.log(lo) + ((Math.log(hi + 1) - Math.log(lo)) * j) / n)
          : lo + ((hi + 1 - lo) * j) / n,
      );
      if (edge > edges.at(-1) && edge <= hi) edges.push(edge);
    }
    const bins = edges.map((a, j) => ({
      a,
      b: (edges[j + 1] ?? hi + 1) - 1,
      count: 0,
    }));
    for (const { length } of rows) {
      if (length < lo || length > hi) continue;
      let i = 0,
        j = edges.length;
      while (i + 1 < j) {
        const mid = (i + j) >> 1;
        if (length < edges[mid]) j = mid;
        else i = mid;
      }
      bins[i].count++;
    }
    return bins;
  }
  return { chart, histogram, number };
})();
