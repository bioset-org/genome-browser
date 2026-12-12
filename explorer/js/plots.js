/* Scientific Canvas and real SVG share the same vector drawing commands. */
"use strict";
((E) => {
  const palette = [
    "#137c68",
    "#8c5db3",
    "#cc7a30",
    "#307caf",
    "#ac4e73",
    "#7b8728",
    "#475eb6",
    "#54756b",
  ];
  const xml = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
        })[c],
    );
  E.coordinateLabel = (value) =>
    Math.abs(value) >= 1e6
      ? Number((value / 1e6).toPrecision(4)) + " Mb"
      : Math.abs(value) >= 1e3
        ? Number((value / 1e3).toPrecision(4)) + " kb"
        : Number(value.toPrecision(4)) + " bp";
  E.plotCommands = (model, width, height, view) => {
    const cmds = [],
      left = 60,
      right = width - 18,
      top = 27,
      rotated = !!model.categoryLabels?.some(
        (label) => String(label).length > 7,
      ),
      bottom = height - (rotated ? 95 : 40),
      series = model.series || [],
      all = series.flatMap((s) => s.points || []),
      domain = view ||
        model.domain || [
          Math.min(...all.map((p) => p.x), 0),
          model.kind === "scatter"
            ? Math.max(...all.map((p) => p.x)) || 1
            : Math.max(...all.map((p) => p.end ?? p.x), 1),
        ],
      a = domain[0],
      b = domain[1],
      values = all
        .flatMap((p) => (p.low !== undefined ? [p.low, p.high] : [p.y]))
        .filter(Number.isFinite),
      max = model.maximum ?? (Math.max(...values, 0) || 1),
      min = model.minimum ?? Math.min(0, ...values),
      x = (v) => left + ((v - a) / (b - a || 1)) * (right - left),
      y = (v) => bottom - ((v - min) / (max - min || 1)) * (bottom - top);
    cmds.push({ type: "rect", x: 0, y: 0, width, height, fill: "#fff" });
    if (model.kind === "heatmap") {
      const cellTop = top,
        cellHeight = (bottom - top) / Math.max(1, series.length),
        heatLeft = Math.max(left, 90),
        heatX = (v) => heatLeft + ((v - a) / (b - a || 1)) * (right - heatLeft);
      series.forEach((s, i) => {
        cmds.push({
          type: "text",
          x: heatLeft - 6,
          y: cellTop + (i + 0.6) * cellHeight,
          text: s.label,
          anchor: "end",
          fill: "#425c53",
        });
        for (const p of s.points) {
          if (p.x >= b || (p.end ?? p.x) < a) continue;
          const v = p.y;
          if (v === null || !Number.isFinite(v)) continue;
          const intensity = Math.max(0, Math.min(1, v / (max || 1))),
            light = 96 - 63 * intensity;
          cmds.push({
            type: "rect",
            x: heatX(Math.max(a, p.x)),
            y: cellTop + i * cellHeight,
            width: Math.max(
              1,
              heatX(Math.min(b, p.end ?? p.x + 1)) - heatX(Math.max(a, p.x)),
            ),
            height: Math.max(1, cellHeight - 1),
            fill: `hsl(157 45% ${light}%)`,
          });
        }
      });
      for (const t of GenomeProfiles.ticks(
        a,
        b,
        right - heatLeft,
        (s) => s.length * 6,
      ))
        cmds.push({
          type: "text",
          x: heatX(t.value),
          y: height - 17,
          text: model.coordinate
            ? E.coordinateLabel(t.value)
            : Number(t.value.toPrecision(6)).toLocaleString("en-US"),
          anchor: rotated
            ? "end"
            : t.fraction === 0
              ? "start"
              : t.fraction === 1
                ? "end"
                : "middle",
          fill: "#5d7069",
        });
      cmds.push({
        type: "text",
        x: heatLeft,
        y: 14,
        text: `${model.unit || ""} · color scale 0–${Number(max.toPrecision(4))}; NA is blank`,
        anchor: "start",
        fill: "#425c53",
      });
      return {
        cmds,
        domain: [a, b],
        geometry: { left: heatLeft, right, top, bottom, max, min },
        palette,
      };
    }
    for (const v of [min, (min + max) / 2, max]) {
      const yy = y(v);
      cmds.push(
        {
          type: "line",
          x1: left,
          y1: yy,
          x2: right,
          y2: yy,
          stroke: "#e2e9e5",
        },
        {
          type: "text",
          x: left - 7,
          y: yy + 4,
          text:
            (Math.max(Math.abs(min), Math.abs(max)) < 0.001 ||
              Math.max(Math.abs(min), Math.abs(max)) >= 1e7) &&
            v !== 0
              ? v.toExponential(1)
              : Number(v.toPrecision(3)).toLocaleString("en-US"),
          anchor: "end",
          fill: "#5d7069",
        },
      );
    }
    const tick = globalThis.GenomeProfiles
      ? GenomeProfiles.ticks(a, b, right - left, (s) => s.length * 6)
      : [
          { value: a, fraction: 0 },
          { value: b, fraction: 1 },
        ];
    const axisTicks = model.categoryLabels
      ? model.categoryLabels
          .map((label, i) => ({
            value: i + 0.5,
            fraction: (i + 0.5 - a) / (b - a || 1),
            label:
              String(label).length > 20
                ? String(label).slice(0, 18) + "…"
                : label,
          }))
          .filter(
            (t, i) =>
              i %
                Math.max(
                  1,
                  Math.ceil(
                    (model.categoryLabels.length *
                      (rotated ? 7 : 8) *
                      Math.max(2, String(t.label).length) *
                      (rotated ? 0.6 : 1)) /
                      (right - left),
                  ),
                ) ===
                0 &&
              t.value >= a &&
              t.value <= b,
          )
      : tick;
    for (const t of axisTicks)
      cmds.push({
        type: "text",
        x: x(t.value),
        y: rotated ? bottom + 15 : height - 17,
        rotate: rotated ? -60 : 0,
        text:
          t.label ??
          (model.coordinate
            ? E.coordinateLabel(t.value)
            : Number(t.value.toPrecision(6)).toLocaleString("en-US")),
        anchor: rotated
          ? "end"
          : t.fraction === 0
            ? "start"
            : t.fraction === 1
              ? "end"
              : "middle",
        fill: "#5d7069",
      });
    cmds.push(
      {
        type: "text",
        x: left,
        y: 14,
        text: model.unit || "",
        anchor: "start",
        fill: "#425c53",
      },
      {
        type: "text",
        x: right,
        y: height - 2,
        text: model.xLabel || "Reference coordinate (bp)",
        anchor: "end",
        fill: "#5d7069",
      },
    );
    series.forEach((s, i) => {
      let path = "",
        previous = false;
      const color = s.color || palette[i % palette.length];
      for (const p of s.points) {
        if (p.x < a || ((p.end ?? p.x) > b && p.x >= b)) continue;
        if (
          (p.y ?? p.high) === null ||
          (p.y ?? p.high) === undefined ||
          !Number.isFinite(p.y ?? p.high)
        ) {
          previous = false;
          continue;
        }
        const xx = Math.max(left, Math.min(right, x(p.x))),
          yy = y(p.y ?? p.high);
        if (model.kind === "scatter") {
          cmds.push({
            type: "circle",
            cx: xx,
            cy: yy,
            r: 2.5,
            fill: color,
            opacity: 0.65,
          });
          continue;
        }
        if (model.kind === "bars") {
          cmds.push({
            type: "rect",
            x: xx,
            y: Math.min(y(0), yy),
            width: Math.max(1, x(p.end ?? p.x + 1) - xx - 1),
            height: Math.abs(y(0) - yy),
            fill: color,
          });
          continue;
        }
        if (p.low !== undefined && p.low !== null) {
          cmds.push({
            type: "line",
            x1: xx,
            y1: y(p.low),
            x2: xx,
            y2: y(p.high),
            stroke: color,
            width: 1,
          });
          continue;
        }
        path += (previous ? " L" : "M") + xx + "," + yy;
        if (p.end !== undefined)
          path += " L" + Math.min(right, x(p.end)) + "," + yy;
        previous = true;
      }
      if (path)
        cmds.push({
          type: "path",
          d: path,
          stroke: color,
          fill: "none",
          width: 1.6,
        });
    });
    return {
      cmds,
      domain: [a, b],
      geometry: { left, right, top, bottom, max, min },
      palette,
    };
  };
  E.drawPlot = (canvas, model, view) => {
    const width = Math.max(280, canvas.parentElement.clientWidth),
      height = model.height || 230,
      dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.height = height + "px";
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.font = "11px system-ui";
    const plot = E.plotCommands(model, width, height, view);
    for (const c of plot.cmds) {
      ctx.fillStyle = c.fill || "#1d3e32";
      ctx.strokeStyle = c.stroke || "#1d3e32";
      ctx.lineWidth = c.width || 1;
      ctx.globalAlpha = c.opacity ?? 1;
      if (c.type === "rect") ctx.fillRect(c.x, c.y, c.width, c.height);
      if (c.type === "text") {
        ctx.textAlign =
          c.anchor === "end"
            ? "right"
            : c.anchor === "middle"
              ? "center"
              : "left";
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(((c.rotate || 0) * Math.PI) / 180);
        ctx.fillText(c.text, 0, 0);
        ctx.restore();
      }
      if (c.type === "line") {
        ctx.beginPath();
        ctx.moveTo(c.x1, c.y1);
        ctx.lineTo(c.x2, c.y2);
        ctx.stroke();
      }
      if (c.type === "circle") {
        ctx.beginPath();
        ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (c.type === "path") {
        ctx.stroke(new Path2D(c.d));
      }
    }
    ctx.globalAlpha = 1;
    return plot;
  };
  E.svgPlot = (model, width = 1000, height = 230, view) => {
    const { cmds } = E.plotCommands(model, width, height, view);
    const body = cmds
      .map((c) =>
        c.type === "text"
          ? `<text x="${c.x}" y="${c.y}" text-anchor="${c.anchor}" fill="${c.fill}" font-family="sans-serif" font-size="11" transform="rotate(${c.rotate || 0} ${c.x} ${c.y})">${xml(c.text)}</text>`
          : `<${c.type} ${Object.entries(c)
              .filter(([k]) => k !== "type")
              .map(
                ([k, v]) =>
                  `${{ width: c.type === "line" || c.type === "path" ? "stroke-width" : "width" }[k] || k}="${xml(v)}"`,
              )
              .join(" ")}/>`,
      )
      .join("");
    const header = 30 + 18 * (model.series || []).length;
    const labels =
      `<text x="12" y="18" font-family="sans-serif" font-size="13">${xml(model.title || "Kmeromics analysis")}</text>` +
      (model.series || [])
        .map(
          (series, i) =>
            `<text x="12" y="${36 + 18 * i}" font-family="sans-serif" font-size="11" fill="${series.color || palette[i % palette.length]}">${xml(series.label)}</text>`,
        )
        .join("");
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + header}" viewBox="0 0 ${width} ${height + header}"><title>${xml(model.title || "Kmeromics analysis")}</title>${labels}<g transform="translate(0,${header})">${body}</g></svg>`;
  };
  E.mountPlot = (container, model, { onPoint, onRange, metadata } = {}) => {
    const hidden = new Set();
    let rangeMode = false,
      rangeStart = null,
      view = model.domain || null,
      lastPlot;
    const visibleModel = () => ({
      ...model,
      height: box.classList.contains("expanded")
        ? Math.max(260, innerHeight - 200)
        : model.height || 230,
      series: (model.series || []).filter(
        (series) => !hidden.has(series.label),
      ),
    });
    const box = document.createElement("section");
    box.className = "plot-card";
    const title = document.createElement("h3");
    title.textContent = model.title || "Distribution";
    box.append(title);
    const legend = document.createElement("div");
    legend.className = "chart-legend";
    for (const [s, i] of (model.series || []).map((s, i) => [s, i])) {
      const item = document.createElement("button");
      item.type = "button";
      item.setAttribute("aria-pressed", "true");
      item.onclick = () => {
        hidden.has(s.label) ? hidden.delete(s.label) : hidden.add(s.label);
        item.setAttribute("aria-pressed", String(!hidden.has(s.label)));
        item.style.opacity = hidden.has(s.label) ? ".35" : "1";
        draw();
      };
      item.textContent = s.label;
      item.style.color = s.color || palette[i % palette.length];
      legend.append(item);
    }
    box.append(legend);
    const canvas = document.createElement("canvas");
    canvas.className = "analytic-plot";
    canvas.setAttribute("aria-label", model.title || "Analytical plot");
    box.append(canvas);
    const tools = document.createElement("div");
    tools.className = "chart-tools";

    const exportMetadata = () => ({
      ...(Array.isArray(metadata) ? { populations: metadata } : metadata),
      plot: {
        title: model.title,
        unit: model.unit,
        viewport: view || lastPlot?.domain,
        visible_series: visibleModel().series.map((s) => s.label),
        kind: model.kind || "step",
        height: visibleModel().height,
      },
    });
    const draw = () => {
      if (box.isConnected) {
        lastPlot = E.drawPlot(canvas, visibleModel(), view);
        canvas.dataset.viewport = JSON.stringify(lastPlot.domain);
      }
    };
    for (const [label, fn] of [
      [
        "Zoom +",
        () => {
          const d = view || E.drawPlot(canvas, visibleModel()).domain,
            mid = (d[0] + d[1]) / 2;
          view = [mid - (d[1] - d[0]) / 4, mid + (d[1] - d[0]) / 4];
          draw();
        },
      ],
      [
        "Reset",
        () => {
          view = null;
          draw();
        },
      ],
      [
        "PNG",
        () => {
          const output = document.createElement("canvas"),
            scale = canvas.width / canvas.getBoundingClientRect().width,
            header = (30 + 18 * visibleModel().series.length) * scale;
          output.width = canvas.width;
          output.height = canvas.height + header;
          const ctx = output.getContext("2d");
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, output.width, output.height);
          ctx.font = `${13 * scale}px sans-serif`;
          ctx.fillStyle = "#173b32";
          ctx.fillText(
            model.title || "Kmeromics analysis",
            12 * scale,
            18 * scale,
          );
          ctx.font = `${11 * scale}px sans-serif`;
          visibleModel().series.forEach((series, i) => {
            ctx.fillStyle = series.color || palette[i % palette.length];
            ctx.fillText(series.label, 12 * scale, (36 + 18 * i) * scale);
          });
          ctx.drawImage(canvas, 0, header);
          output.toBlob((b) =>
            E.download("kmeromics-plot.png", b, "image/png"),
          );
          if (metadata)
            E.download(
              "kmeromics-plot.metadata.json",
              JSON.stringify(exportMetadata(), null, 2),
              "application/json",
            );
        },
      ],
      [
        "SVG",
        () => {
          E.download(
            "kmeromics-plot.svg",
            E.svgPlot(visibleModel(), 1000, visibleModel().height, view),
            "image/svg+xml",
          );
          if (metadata)
            E.download(
              "kmeromics-plot.metadata.json",
              JSON.stringify(exportMetadata(), null, 2),
              "application/json",
            );
        },
      ],
    ]) {
      const b = document.createElement("button");
      b.textContent = label;
      b.onclick = fn;
      tools.append(b);
    }
    const readout = document.createElement("div");
    readout.className = "plot-readout";
    readout.textContent = "Hover or tap for values · drag horizontally to pan";
    box.append(readout);
    const coordinate = (e) => {
      const r = canvas.getBoundingClientRect(),
        g = lastPlot?.geometry || { left: 60, right: r.width - 18 },
        d = view || lastPlot?.domain || [0, 1];
      return (
        d[0] +
        ((e.clientX - r.left - g.left) / (g.right - g.left)) * (d[1] - d[0])
      );
    };
    const nearest = (x) =>
      visibleModel().series.flatMap((series) => {
        let point = null;
        for (const p of series.points || [])
          if (
            !point ||
            Math.abs((p.x + (p.end ?? p.x)) / 2 - x) <
              Math.abs((point.x + (point.end ?? point.x)) / 2 - x)
          )
            point = p;
        return point ? [{ series, point }] : [];
      });
    const inspect = (x) => {
      const rows = nearest(x);
      readout.textContent = rows
        .map(
          ({ series, point: p }) =>
            `${series.label}: ${p.label || `[${p.x}, ${p.end ?? p.x})`} · ${p.y === null ? "NA" : p.low !== undefined ? `${p.low}–${p.high} (envelope)` : p.y}${p.info ? " · " + p.info : ""}`,
        )
        .join("\n");
      return rows;
    };
    const tap = (e) => {
      const x = coordinate(e),
        rows = inspect(x);
      if (rangeMode && onRange) {
        if (rangeStart === null) {
          rangeStart = x;
          readout.textContent = "Range start selected; tap the end";
        } else {
          onRange(Math.min(rangeStart, x), Math.max(rangeStart, x));
          rangeStart = null;
          rangeMode = false;
        }
        return;
      }
      onPoint?.(x);
      if (!onPoint && onRange && rows[0])
        onRange(rows[0].point.x, rows[0].point.end ?? rows[0].point.x, {
          maximumExclusive: rows[0].point !== rows[0].series.points.at(-1),
        });
    };
    canvas.addEventListener("pointermove", (e) => {
      if (e.buttons === 0) inspect(coordinate(e));
    });
    if (model.kind === "scatter") canvas.addEventListener("click", tap);
    const full = document.createElement("button");
    full.textContent = "Fullscreen";
    full.onclick = () => {
      box.classList.toggle("expanded");
      full.textContent = box.classList.contains("expanded")
        ? "Exit fullscreen"
        : "Fullscreen";
      draw();
    };
    tools.prepend(full);
    const escape = (e) => {
      if (e.key === "Escape") {
        box.classList.remove("expanded");
        full.textContent = "Fullscreen";
        draw();
      }
    };
    window.addEventListener("keydown", escape);
    if (onRange) {
      const range = document.createElement("button");
      range.textContent = "Select interval";
      range.onclick = () => {
        rangeMode = !rangeMode;
        rangeStart = null;
        readout.textContent = rangeMode
          ? "Tap the range start, then its end"
          : "Tap a bin to select it";
      };
      tools.append(range);
    }
    box.append(tools);
    container.append(box);
    const observer = new ResizeObserver(draw);
    observer.observe(box);
    if (globalThis.GenomeInteraction && model.kind !== "scatter")
      GenomeInteraction.bind(canvas, {
        viewport: () => {
          const d = view || E.drawPlot(canvas, visibleModel()).domain;
          return { a: d[0], b: d[1] };
        },
        navigate: (a, b) => {
          if (model.coordinate) {
            const bounds =
                model.domain || E.drawPlot(canvas, visibleModel()).domain,
              span = Math.min(b - a, bounds[1] - bounds[0]);
            a = Math.max(bounds[0], Math.min(a, bounds[1] - span));
            b = a + span;
          }
          view = [a, b];
          draw();
        },
        geometry: () => {
          const r = canvas.getBoundingClientRect();
          return { left: r.left + 60, width: r.width - 78 };
        },
        tap,
      });
    draw();
    return {
      box,
      canvas,
      dispose: () => {
        observer.disconnect();
        window.removeEventListener("keydown", escape);
      },
    };
  };
})(Explorer);
