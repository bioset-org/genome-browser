/* Bounded presentation reducers over immutable C counters; no DNA scan. */
"use strict";
((E) => {
  E.Engine.prototype.spectrumView = async function (id, options, task) {
    const r = this.result(id);
    E.assert(r.type === "spectrum", "Spectrum required");
    const mode = options.mode || "top",
      metric = options.metric || "frequency_selected",
      limit = Math.min(1000, Math.max(10, Number(options.limit) || 30)),
      hide = mode === "top" || !!options.hideAbsent;
    E.assert(
      ["top", "full", "rank", "histogram", "oe"].includes(mode),
      "Unknown spectrum view",
    );
    E.assert(
      [
        "count",
        "frequency_selected",
        "contribution_source",
        "per_kb_selected",
        "observed_expected",
      ].includes(metric),
      "Unknown display metric",
    );
    const key = JSON.stringify([mode, metric, limit, hide]);
    r.uiViews ??= new Map();
    if (r.uiViews.has(key)) return r.uiViews.get(key);
    const k = r.metadata.context.k,
      strand = r.metadata.context.strand,
      n = r.countsSize,
      counts = this.m.HEAPU64;
    let possible = 0,
      present = 0,
      min = Infinity,
      max = -Infinity,
      missing = 0;
    const countBins = new Map();
    const value = (code, count) =>
      metric === "count"
        ? Number(count)
        : Number.isFinite(
              this.m._kcw_normalize(
                count,
                BigInt(code),
                k,
                strand,
                r.session.statsPtr,
                metric === "observed_expected"
                  ? 4
                  : metric === "contribution_source"
                    ? 1
                    : metric === "per_kb_selected"
                      ? 2
                      : 0,
              ),
            )
          ? this.m._kcw_normalize(
              count,
              BigInt(code),
              k,
              strand,
              r.session.statsPtr,
              metric === "observed_expected"
                ? 4
                : metric === "contribution_source"
                  ? 1
                  : metric === "per_kb_selected"
                    ? 2
                    : 0,
            )
          : null;
    for (let code = 0; code < n; code++) {
      if (code % 32768 === 0) {
        task.signal.throwIfAborted();
        task.progress({
          phase: "Preparing spectrum view",
          done: code,
          total: n,
        });
        await E.tick();
      }
      if (strand === 2 && code > E.rcCode(code, k)) continue;
      possible++;
      const count = counts[r.session.countsPtr / 8 + code];
      if (count) present++;
      if (hide && !count) continue;
      if (mode === "rank") {
        countBins.set(count, (countBins.get(count) || 0) + 1);
        E.assert(
          countBins.size <= 100000,
          "Rank display exceeds its distinct-count allowance; use a smaller scope",
        );
      }
      if (mode === "histogram" || mode === "oe") {
        const x =
          mode === "oe"
            ? this.m._kcw_normalize(
                count,
                BigInt(code),
                k,
                strand,
                r.session.statsPtr,
                4,
              )
            : value(code, count);
        if (x === null || !Number.isFinite(x)) {
          missing++;
          continue;
        }
        min = Math.min(min, x);
        max = Math.max(max, x);
      }
    }
    const summary = {
      possible,
      present,
      absent: possible - present,
      selected_bp: r.metricStats.selected,
      eligible_starts: r.metricStats.selected_starts,
    };
    let points = [],
      rule = "",
      unit = metric === "count" ? "occurrences" : metric;
    if (mode === "top" || mode === "full") {
      E.assert(
        mode !== "full" || possible <= 1024,
        "Full spectrum display is limited to 1,024 representatives; choose Top or an aggregate",
      );
      const page = await this.page(
        id,
        {
          limit: mode === "full" ? 200 : Math.min(200, limit),
          sort:
            mode === "full"
              ? "word"
              : metric === "observed_expected"
                ? "observed_expected"
                : "count",
          direction: mode === "full" ? "asc" : "desc",
          hideAbsent: hide,
          normalization: metric,
        },
        task,
      );
      let rows = page.rows;
      if (mode === "full") {
        for (let offset = 200; offset < page.total; offset += 200) {
          const page = await this.page(
            id,
            {
              offset,
              limit: 200,
              sort: "word",
              direction: "asc",
              hideAbsent: hide,
              normalization: metric,
            },
            task,
          );
          rows.push(...page.rows);
        }
      } else if (limit > 200) {
        const page = await this.page(
          id,
          {
            limit: 200,
            offset: 200,
            sort:
              metric === "observed_expected" ? "observed_expected" : "count",
            direction: "desc",
            hideAbsent: hide,
            normalization: metric,
          },
          task,
        );
        rows.push(...page.rows);
        for (let offset = 400; offset < limit; offset += 200) {
          const page = await this.page(
            id,
            {
              limit: Math.min(200, limit - offset),
              offset,
              sort:
                metric === "observed_expected" ? "observed_expected" : "count",
              direction: "desc",
              hideAbsent: hide,
              normalization: metric,
            },
            task,
          );
          rows.push(...page.rows);
        }
      }
      points = rows.slice(0, mode === "full" ? 1024 : limit).map((row, i) => ({
        x: i,
        end: i + 1,
        y: row.value,
        label: row.word,
        word: row.word,
        count: row.count,
      }));
      rule =
        mode === "full"
          ? "Complete eligible representative spectrum in word order"
          : "Exact top " +
            points.length +
            " representatives; a subset of the complete spectrum";
    } else if (mode === "rank") {
      let rank = 1;
      for (const [count, multiplicity] of [...countBins].sort((a, b) =>
        a[0] > b[0] ? -1 : a[0] < b[0] ? 1 : 0,
      )) {
        const frequency = this.m._kcw_normalize(
          count,
          0n,
          k,
          strand,
          r.session.statsPtr,
          0,
        );
        points.push({
          x: rank,
          end: rank + multiplicity,
          y: Number.isFinite(frequency) ? frequency : null,
          count: String(count),
          multiplicity,
        });
        rank += multiplicity;
      }
      if (points.length > 1000) {
        const out = [];
        let bucket;
        for (const p of points) {
          const i = Math.min(
            999,
            Math.floor(((p.x - 1) / Math.max(1, rank - 1)) * 1000),
          );
          if (!bucket || bucket.index !== i) {
            bucket = {
              index: i,
              x: p.x,
              end: p.end,
              low: null,
              high: null,
              y: null,
            };
            out.push(bucket);
          }
          bucket.end = p.end;
          if (p.y !== null) {
            bucket.low = bucket.low === null ? p.y : Math.min(bucket.low, p.y);
            bucket.high =
              bucket.high === null ? p.y : Math.max(bucket.high, p.y);
            bucket.y = bucket.high;
          }
        }
        points = out;
        rule =
          "Complete ranked frequencies; 1,000 rank-bin min/max envelopes, all extrema retained";
      } else
        rule =
          "Complete ranked selected-start frequencies; ties span their exact rank multiplicity";
      unit = "frequency / eligible selected start";
    } else {
      if (min !== Infinity) {
        const span = max - min,
          width = span ? span / 40 : Math.max(Math.abs(min) * 0.02, 1e-12) / 40,
          lo = span ? min : min - 20 * width;
        points = Array.from({ length: 40 }, (_, i) => ({
          x: lo + i * width,
          start: lo + i * width,
          end: lo + (i + 1) * width,
          y: 0,
        }));
        points[0].start = points[0].x = lo;
        points.at(-1).end = span ? max : lo + 40 * width;
        for (let code = 0; code < n; code++) {
          if (code % 32768 === 0) {
            task.signal.throwIfAborted();
            await E.tick();
          }
          if (strand === 2 && code > E.rcCode(code, k)) continue;
          const count = counts[r.session.countsPtr / 8 + code];
          if (hide && !count) continue;
          const x =
            mode === "oe"
              ? this.m._kcw_normalize(
                  count,
                  BigInt(code),
                  k,
                  strand,
                  r.session.statsPtr,
                  4,
                )
              : value(code, count);
          if (x === null || !Number.isFinite(x)) continue;
          points[E.histogramBin(x, points)].y++;
        }
      }
      rule =
        "All representatives aggregated into 40 equal-width bins; last bin includes its right edge; NA excluded and reported";
      unit = "k-mer representatives";
    }
    const out = {
      mode,
      metric,
      summary,
      points,
      unit,
      missing,
      hideAbsent: hide,
      rule,
      kind: ["top", "full", "histogram", "oe"].includes(mode)
        ? "bars"
        : undefined,
      metadata: r.metadata,
    };
    while (r.uiViews.size >= 8) r.uiViews.delete(r.uiViews.keys().next().value);
    r.uiViews.set(key, out);
    return out;
  };
  E.Engine.prototype.windowAt = function (id, record, coordinate) {
    const r = this.result(id);
    const windows = r.windows.filter(
      (w) => w.record === record && w.start <= coordinate && coordinate < w.end,
    );
    return {
      rows: windows.slice(0, 20),
      overlapping: windows.length,
      metadata: r.metadata,
    };
  };
  const compare = E.Engine.prototype.compare;
  E.Engine.prototype.compare = async function (ids, options, task) {
    this.comparisonViews ??= new Map();
    const key = ids.join("|");
    ids.forEach((id) => this.result(id));
    let result = this.comparisonViews.get(key);
    if (!result) {
      result = await compare.call(
        this,
        ids,
        { offset: 0, limit: Math.min(200, options.limit || 50) },
        task,
      );
      result.scatter = result.scatter.map((p) => ({
        ...p,
        oes: ids.map(
          (id) =>
            this.row(this.result(id), E.code(p.word), "observed_expected")
              .observed_expected,
        ),
      }));
      if (this.comparisonViews.size >= 2)
        this.comparisonViews.delete(this.comparisonViews.keys().next().value);
      this.comparisonViews.set(key, result);
    }
    const a = this.result(ids[0]),
      offset = options.offset || 0,
      limit = Math.min(200, options.limit || 50),
      rows = [],
      canonical = a.metadata.context.strand === 2,
      total = canonical
        ? (a.countsSize +
            (a.metadata.context.k % 2 === 0
              ? 4 ** (a.metadata.context.k / 2)
              : 0)) /
          2
        : a.countsSize;
    let seen = canonical ? 0 : offset;
    for (
      let code = canonical ? 0 : offset;
      code < a.countsSize && rows.length < limit;
      code++
    ) {
      if (
        a.metadata.context.strand === 2 &&
        code > E.rcCode(code, a.metadata.context.k)
      )
        continue;
      if (code % 32768 === 0) {
        task.signal.throwIfAborted();
        await E.tick();
      }
      if (seen++ < offset) continue;
      const populations = ids.map((id) =>
          this.row(this.result(id), code, "frequency_selected"),
        ),
        first = populations[0],
        second = populations[1];
      rows.push({
        word: E.word(code, a.metadata.context.k),
        populations,
        frequency_difference:
          first.frequency_selected === null ||
          second.frequency_selected === null
            ? null
            : second.frequency_selected - first.frequency_selected,
        oe_difference:
          first.observed_expected === null || second.observed_expected === null
            ? null
            : second.observed_expected - first.observed_expected,
      });
    }
    return { ...result, rows, offset, total };
  };
})(Explorer);
