/* Element populations and comparisons are reducers over the same C calculations. */
"use strict";
((E) => {
  // Normalized mask runs are sorted and disjoint. Objects need not be sorted.
  function runsInRange(runs, start, end) {
    let lo = 0, hi = runs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (runs[mid][1] <= start) lo = mid + 1;
      else hi = mid;
    }
    let last = lo;
    while (last < runs.length && runs[last][0] < end) last++;
    return runs.slice(lo, last);
  }

  E.Engine.prototype.elementStats = async function (c, task) {
    E.assert(
      c.strand !== 3,
      "Separate strand arrays are available in full spectra; choose forward, reverse or canonical for element analysis",
    );
    const source = this.source(c.sourceId);
    E.assert(
      c.sourceFingerprint === source.fingerprint,
      "Source fingerprint changed; update research context",
    );
    const category = this.resolve(source, c.module.elements.category),
      base = c.expression || "ALL",
      merged = {
        ...c,
        expression:
          c.strand === 4 && base === "ALL"
            ? JSON.stringify(category)
            : `(${base}) AND ${JSON.stringify(category)}`,
      };
    if (c.module.elements.mode === "pooled") {
      const r = await this.run(merged, "element-union", task),
        stored = this.result(r.id);
      return {
        ...r,
        elementMode: "union",
        selectedRows: stored.words.map((code, i) => {
          const count = this.m.HEAPU64[stored.session.countsPtr / 8 + i];
          return {
            word: E.word(code, c.k),
            count: String(count),
            ...this.values(count, code, c.k, c.strand, stored.session.statsPtr),
          };
        }),
        interpretation:
          "Genomic interval union; shared positions counted once. No splicing.",
      };
    }
    await this.module();
    const words = this.wordCodes(c),
      ranges = this.ranges(source, c),
      config = { ...c, words, window: 0 },
      admission = E.admit(
        config,
        this.sourceAllocation() + this.maskCacheBytes + 96 * 1048576,
        false,
      );
    this.evict(admission.bytes, c.memoryMiB * 1048576);
    const rows = [],
      masks = [];
    const orientationDiagnostics = {
      unknown_orientation_objects: 0,
      unknown_orientation_preview: [],
      preview_limit: 100,
      population:
        "Independent biological objects; overlapping objects counted independently",
    };
    const metrics = task.timings;
    let nextYield = performance.now() + 32;
    const yieldWorker = async () => {
      const before = performance.now();
      await E.tick();
      task.signal.throwIfAborted();
      const now = performance.now();
      nextYield = now + 32;
      E.addTiming(metrics, "element_yield_ms", now - before);
      E.addTiming(metrics, "element_yields", 1);
    };
    for (const range of ranges) {
      const structural = await this.mask(source, c, range, task);
      try {
        const lookup = performance.now();
        const objects = await source.objects(
          category, range.record.key, range.start, range.end, task.signal,
        );
        E.addTiming(metrics, "element_lookup_ms", performance.now() - lookup);
        let done = 0, nextProgress = 0;
        const report = () => {
          task.progress({
            phase: "Analyzing individual elements (current chromosome)",
            done, total: objects.length, unit: "elements", record: range.record.key,
          });
          nextProgress = performance.now() + 100;
        };
        report();
        const loop = performance.now();
        E.assert(
          rows.length + objects.length <= 50000,
          "Per-element result admission is 50,000 objects; narrow the range",
        );
        for (const object of objects) {
          if (performance.now() >= nextProgress) report();
          if (performance.now() >= nextYield) await yieldWorker();
          done++;
          task.signal.throwIfAborted();
          if (c.strand === 4 && !E.featureOrientation(object)) {
            orientationDiagnostics.unknown_orientation_objects++;
            if (orientationDiagnostics.unknown_orientation_preview.length < 100)
              orientationDiagnostics.unknown_orientation_preview.push({
                id: object.scientificId || object.id,
                record: object.record,
                start: object.start,
                end: object.end,
                strand: object.strand,
              });
            continue;
          }
          const a = Math.max(range.start, object.start),
            b = Math.min(range.end, object.end),
            segments = E.union(object.segments),
            spans = E.intersect(
              runsInRange(structural.spans, a, b),
              E.intersect(segments, [[a, b]]),
            );
          // A null Core mask means all positions. Empty selections need an explicit mask.
          const full = spans.length === 1 && spans[0][0] === a && spans[0][1] === b;
          const mask = full ? null : KmeromicsAdapter.prepareMask(this.m, spans, {
            memoryLimit: Math.min((c.memoryMiB * 1048576) / 4, 64 * 1048576),
          });
          let job = null;
          try {
            job = new E.Session(
              this,
              {
                start: a,
                end: b,
                k: c.k,
                strand:
                  c.strand === 4 ? (object.strand === "-" ? 1 : 0) : c.strand,
                words,
                memoryBytes: c.memoryMiB * 1048576,
              },
              mask,
            );
            for await (const block of source.chunks(
              range.record.key,
              a,
              b,
              task.signal,
              task,
            )) {
              const t = performance.now();
              job.feed(block, task.timings);
              task.timings.compute_ms += performance.now() - t;
              if (performance.now() >= nextYield) await yieldWorker();
              task.signal.throwIfAborted();
            }
            let stats = job.finish(task.timings);
            if (structural.unknown?.length) {
              const unknown = runsInRange(structural.unknown, a, b);
              if (unknown.length) {
                stats = await this.knownDenominators(
                  job,
                  source,
                  { ...range, start: a, end: b },
                  unknown,
                  task,
                  [],
                  null,
                  () => performance.now() >= nextYield ? yieldWorker() : undefined,
                );
              } else {
                // Keep the original export fields without rereading unaffected DNA.
                stats.original_source_starts = stats.source_starts;
                stats.original_source_query_starts = stats.source_query_starts;
              }
            }
            if (c.strand === 4 && object.strand === "-") {
              stats.bases.reverse();
              this.m.HEAPU64.set(stats.bases.map(BigInt), job.statsPtr / 8 + 8);
            }
            const values = words.map((code, i) => {
              const n = this.m.HEAPU64[job.countsPtr / 8 + i];
              return {
                word: E.word(code, c.k),
                count: String(n),
                ...this.values(n, code, c.k, c.strand, job.statsPtr),
              };
            });
            rows.push({
              id: object.scientificId || object.id,
              qualified_id: object.id,
              record: range.record.key,
              start: object.start,
              end: object.end,
              original_segment_bp: segments.reduce(
                (n, [a, b]) => n + b - a,
                0,
              ),
              analyzed_length: Number(stats.selected),
              clipped: a !== object.start || b !== object.end,
              segments: object.segments,
              strand: object.strand,
              provenance: object.provenance,
              stats,
              rows: values,
            });
          } finally {
            job?.free();
            mask?.free();
          }
        }
        report();
        E.addTiming(metrics, "element_loop_ms", performance.now() - loop);
        masks.push(structural.summary);
      } finally {
        if (structural.ephemeral) structural.handle?.free();
      }
    }
    const summaryStart = performance.now();
    const summaries = words.map((code, i) => {
      const values = rows
          .map((e) => e.rows[i].frequency_selected)
          .filter((v) => v !== null)
          .sort((a, b) => a - b),
        q = (p) => {
          if (!values.length) return null;
          const x = (values.length - 1) * p,
            a = Math.floor(x),
            f = x - a;
          return (
            values[a] * (1 - f) + values[Math.min(a + 1, values.length - 1)] * f
          );
        };
      return {
        word: E.word(code, c.k),
        defined_elements: values.length,
        missing_elements: rows.length - values.length,
        mean: values.length
          ? values.reduce((a, b) => a + b, 0) / values.length
          : null,
        median: q(0.5),
        q05: q(0.05),
        q25: q(0.25),
        q75: q(0.75),
        q95: q(0.95),
        min: q(0),
        max: q(1),
        weighting:
          "unweighted across eligible objects; not pooled sequence frequency",
      };
    });
    E.addTiming(metrics, "element_summary_ms", performance.now() - summaryStart);
    const id = "r" + ++this.serial,
      metadata = this.metadata(source, c, "elements", ranges, task),
      result = {
        id,
        type: "elements",
        key: E.signature(c, "elements"),
        sourceId: source.id,
        metadata,
        records: [],
        rows,
        elementSummaries: summaries,
        masks,
        windows: [],
        matches: [],
        windowCount: 0,
        matchTotal: "0",
        words,
        memory: rows.length * (512 + words.length * 160),
      };
    if (c.strand === 4) {
      metadata.feature_strand = orientationDiagnostics;
      metadata.annotation_quality = {
        partial:
          masks.some((m) => m.partial) ||
          orientationDiagnostics.unknown_orientation_objects > 0,
        masks,
      };
    }
    E.assert(
      result.memory < 64 * 1048576,
      "Element result exceeds 64 MiB allowance",
    );
    metadata.timings.total_ms = performance.now() - task.started;
    this.results.set(id, result);
    this.resultBytes += result.memory;
    return {
      id,
      type: "elements",
      metadata,
      elementMode: "individual",
      masks,
      rows: rows.slice(0, 1000),
      total: rows.length,
      summaries,
      interpretation:
        "Original genomic segments. Independent elements may overlap. Alternative transcripts are not counted as extra gene loci.",
    };
  };
  E.Engine.prototype.elementPage = function (id, options) {
    const r = this.result(id),
      metric = options.metric || "frequency_selected",
      word = options.word || r.elementSummaries?.[0]?.word;
    let rows = [...r.rows].filter((e) => {
      const v = e.rows.find((v) => v.word === word)?.[metric];
      return (
        (!options.query ||
          e.id.toLowerCase().includes(options.query.toLowerCase()) ||
          e.qualified_id
            ?.toLowerCase()
            .includes(options.query.toLowerCase())) &&
        (options.minimum == null || (v != null && v >= options.minimum)) &&
        (options.maximum == null ||
          (v != null &&
            (options.maximumExclusive
              ? v < options.maximum
              : v <= options.maximum)))
      );
    });
    const value = (e) =>
      options.sort === "length"
        ? e.analyzed_length
        : (e.rows.find((v) => v.word === word)?.[metric] ?? null);
    rows.sort((a, b) => {
      const x = value(a),
        y = value(b);
      return x === null
        ? 1
        : y === null
          ? -1
          : (options.direction === "asc" ? x - y : y - x) ||
            String(a.id).localeCompare(String(b.id));
    });
    return {
      rows: rows.slice(
        options.offset || 0,
        (options.offset || 0) + (options.limit || 50),
      ),
      total: rows.length,
      metadata: r.metadata,
    };
  };
  E.Engine.prototype.compare = async function (ids, options, task) {
    E.assert(
      ids.length >= 2 && ids.length <= 6,
      "Select 2..6 saved populations",
    );
    const results = ids.map((id) => this.result(id));
    E.assert(
      results.every((r) => r.type === "spectrum"),
      "Comparisons use completed full spectra",
    );
    const first = results[0],
      k = first.metadata.context.k,
      strand = first.metadata.context.strand;
    E.assert(
      results.every(
        (r) =>
          r.metadata.context.k === k && r.metadata.context.strand === strand,
      ),
      "Comparisons require the same k and strand policy",
    );
    E.assert(
      strand !== 3,
      "Choose forward, reverse or canonical spectra for comparison; separate-array comparison is not implemented",
    );
    const n = first.countsSize,
      pairs = [];
    for (let a = 0; a < results.length; a++)
      for (let b = a + 1; b < results.length; b++)
        pairs.push({
          a,
          b,
          sx: 0,
          sy: 0,
          sxx: 0,
          syy: 0,
          sxy: 0,
          n: 0,
          defined:
            Number(results[a].metricStats.selected_starts) > 0 &&
            Number(results[b].metricStats.selected_starts) > 0,
        });
    const scatter = [],
      sampleStep = Math.max(1, Math.ceil(n / 500));
    for (let code = 0; code < n; code++) {
      if (strand === 2 && code > E.rcCode(code, k)) continue;
      const freq = results.map((r) =>
        Number(r.metricStats.selected_starts)
          ? Number(this.m.HEAPU64[r.session.countsPtr / 8 + code]) /
            Number(r.metricStats.selected_starts)
          : null,
      );
      for (const p of pairs)
        if (p.defined) {
          const x = freq[p.a],
            y = freq[p.b];
          p.sx += x;
          p.sy += y;
          p.sxx += x * x;
          p.syy += y * y;
          p.sxy += x * y;
          p.n++;
        }
      if (code % sampleStep === 0)
        scatter.push({ word: E.word(code, k), values: freq });
      if (code % 32768 === 0) {
        task.signal.throwIfAborted();
        await E.tick();
      }
    }
    const offset = options.offset || 0,
      limit = Math.min(200, options.limit || 50),
      rows = [];
    for (let code = offset; code < Math.min(n, offset + limit); code++) {
      const pop = results.map((r) => this.row(r, code, "frequency_selected"));
      rows.push({
        word: E.word(code, k),
        reverse_complement: E.rc(E.word(code, k)),
        populations: pop,
        frequency_difference:
          pop[0].frequency_selected !== null &&
          pop[1].frequency_selected !== null
            ? pop[1].frequency_selected - pop[0].frequency_selected
            : null,
        oe_difference:
          pop[0].observed_expected !== null && pop[1].observed_expected !== null
            ? pop[1].observed_expected - pop[0].observed_expected
            : null,
      });
    }
    this.lastComparisonTiming = {
      ids: [...ids],
      total_ms: performance.now() - task.started,
    };
    return {
      timings: this.lastComparisonTiming,
      ids,
      k,
      strand,
      total: n,
      offset,
      rows,
      scatter,
      populations: results.map((r) => ({
        id: r.id,
        metadata: r.metadata,
        stats: { ...r.metricStats, start: null, end: null },
      })),
      correlations: pairs.map((p) => {
        const vx = p.n * p.sxx - p.sx * p.sx,
          vy = p.n * p.syy - p.sy * p.sy,
          den = Math.sqrt(Math.max(0, vx) * Math.max(0, vy));
        return {
          a: p.a,
          b: p.b,
          metric:
            "Pearson correlation of selected-start frequencies across the complete compatible spectrum",
          n: p.n,
          value:
            p.defined && den > 1e-15 ? (p.n * p.sxy - p.sx * p.sy) / den : null,
        };
      }),
      warning:
        "Spectrum correlation is not evidence of evolutionary relatedness. Scatter plot is a bounded code-spaced sample; correlations use the complete spectrum.",
    };
  };
  E.Engine.prototype.plotData = function (id, options = {}) {
    const r = this.result(id),
      normalization = options.normalization || r.metadata.context.normalization,
      width = Math.max(50, Math.min(2000, options.width || 800)),
      all = r.windows,
      groups = [];
    const records = [...new Set(all.map((w) => w.record))],
      recordOffset = Math.max(0, options.recordOffset || 0),
      recordLimit = Math.max(1, Math.min(12, options.recordLimit || 12));
    let maximum = 0;
    for (const w of all)
      for (const row of w.rows) {
        const value =
          normalization === "count" ? Number(row.count) : row[normalization];
        if (Number.isFinite(value)) maximum = Math.max(maximum, value);
      }
    for (const record of records.slice(
      recordOffset,
      recordOffset + recordLimit,
    )) {
      const rows = all.filter((w) => w.record === record);
      if (rows.length <= 3000) {
        groups.push({ record, rows, envelope: false });
        continue;
      }
      const lo = rows[0].start,
        hi = rows.at(-1).end,
        buckets = new Map();
      for (const row of rows) {
        const i = Math.min(
          width - 1,
          Math.floor(((row.start - lo) / (hi - lo)) * width),
        );
        let bucket = buckets.get(i);
        if (!bucket) {
          bucket = {
            record,
            start: row.start,
            end: row.end,
            n: 0,
            rows: row.rows.map((v) => ({ word: v.word, min: null, max: null })),
          };
          buckets.set(i, bucket);
        }
        bucket.end = Math.max(bucket.end, row.end);
        bucket.n++;
        row.rows.forEach((v, j) => {
          const x =
            normalization === "count" ? Number(v.count) : v[normalization];
          if (x !== null) {
            const p = bucket.rows[j];
            p.min = p.min === null ? x : Math.min(p.min, x);
            p.max = p.max === null ? x : Math.max(p.max, x);
          }
        });
      }
      groups.push({
        record,
        rows: [...buckets.values()],
        envelope: true,
        rule: "Display min/max envelope only; no smoothing. Raw windows remain in table/export.",
      });
    }
    return {
      groups,
      normalization,
      maximum,
      recordTotal: records.length,
      recordOffset,
      recordLimit,
      metadata: r.metadata,
    };
  };
  E.Engine.prototype.map = async function (args, task) {
    const source = this.source(args.sourceId),
      method = args.method,
      a = args.args || [];
    if (source.kind === "compact") {
      const allowed = [
        "blocks",
        "profiles",
        "sequence",
        "search",
        "metadata",
        "catalogObject",
        "catalogRelations",
        "catalogFamily",
        "catalogFamilyMembers",
        "catalogFamilyAlignments",
      ];
      E.assert(allowed.includes(method), "Unsupported map method");
      E.assert(
        typeof source.data[method] === "function",
        "Catalog capability unavailable",
      );
      const signalIndex = {
        blocks: 4,
        profiles: 6,
        sequence: 4,
        search: 1,
        metadata: 1,
        catalogObject: 1,
        catalogRelations: 2,
        catalogFamily: 1,
        catalogFamilyMembers: 2,
        catalogFamilyAlignments: 2,
      }[method];
      a[signalIndex] = task.signal;
      return source.data[method](...a);
    }
    if (method === "manifest") {
      return {
        schema_version: "explorer-local-map",
        dataset_version: source.name,
        synthetic: false,
        subset: false,
        coordinate_system: "0-based-half-open",
        windows: [1000, 10000, 100000, 500000, 1000000],
        species: [
          {
            id: "user",
            name: source.name,
            assembly: source.assembly,
            analyzed_chromosomes: source.records.map((r) => r.id),
            chromosomes: source.records.map((r) => ({
              id: r.id,
              length: r.length,
              has_status_mask: false,
            })),
          },
        ],
        selectors: Object.fromEntries(
          [...source.categories.values()].map((c) => [
            c.id,
            {
              kind: "class",
              label: c.label,
              role: "annotation",
              members: [],
              counting_unit: "coverage only",
            },
          ]),
        ),
        coverage_regions: {
          user: Object.fromEntries(
            source.records.map((r) => [r.id, [[0, r.length]]]),
          ),
        },
      };
    }
    if (method === "sequence") {
      const [, ch, start, end, , strand] = a,
        r = source.records.find((r) => r.id === ch);
      E.assert(end - start <= 1000000, "Sequence export is limited to 1 Mb");
      let seq = "";
      for await (const block of source.chunks(r.key, start, end, task.signal))
        seq += block.bytes
          ? new TextDecoder().decode(block.bytes)
          : KmeromicsAdapter.withTwoBit(
              await this.module(),
              block,
              4 * 1048576,
              (p, n) =>
                new TextDecoder().decode(this.m.HEAPU8.subarray(p, p + n)),
            );
      return strand === "-" ? GenomeSequence.reverseComplement(seq) : seq;
    }
    if (method === "blocks") {
      const [, ch, start, end] = a;
      E.assert(end - start <= 1000000, "Zoom below 1 Mb for detailed elements");
      const r = source.records.find((r) => r.id === ch),
        out = [];
      for await (const e of source.prepared
        ? source.elementsForRange(r.key, start, end, task.signal)
        : source.elements.values())
        if (e.record === r.key && e.start < end && e.end > start)
          for (const [s, t] of e.segments)
            if (s < end && t > start)
              out.push({
                id: e.id,
                species: "user",
                chromosome: ch,
                start: s,
                end: t,
                structural_class: e.category,
                label: e.scientificId || e.id,
                orientation: e.strand,
                role: "annotation",
                family: e.family || null,
                source_dataset: e.provenance,
                pipeline_version: "user-import-1",
                evidence: e.attributes,
                localDetails: e.localDetails,
              });
      E.assert(
        out.length <= 20000,
        "Detailed map result exceeds 20,000 records; zoom further",
      );
      return out;
    }
    if (method === "metadata") {
      const block = a[0];
      if (source.prepared && block.localDetails) {
        const shard = source.localMeta.annotationShards.find(
          (x) =>
            x.path === block.localDetails.path &&
            x.container === block.localDetails.container,
        );
        E.assert(shard, "Local annotation missing");
        for await (const e of source.annotationObjects(
          shard.category,
          shard.record,
          block.start,
          block.end,
          task.signal,
          true,
        ))
          if (e.localDetails.index === block.localDetails.index)
            return {
              ...block,
              evidence: e.attributes,
              source_rows: e.sourceRows,
              parents: e.parents,
              member_ids: e.memberIds,
            };
      }
      return block;
    }
    if (method === "search") {
      const term = a[0],
        rows = [];
      const allElements = async function* () {
        if (!source.prepared) {
          yield* source.elements.values();
          return;
        }
        for (const r of source.records)
          yield* source.elementsForRange(r.key, 0, r.length, task.signal);
      };
      for await (const e of allElements())
        if ([e.id, e.scientificId, e.category, e.family].includes(term)) {
          rows.push({
            id: e.id,
            term,
            species: "user",
            chromosome: source.records.find((r) => r.key === e.record).id,
            start: e.start,
            end: e.end,
          });
          if (rows.length === 200) break;
        }
      return { rows, truncated: rows.length === 200 };
    }
    if (method === "profiles") {
      const [, ch, sid, w, start, end] = a;
      if (sid === "gc") return [];
      const r = source.records.find((r) => r.id === ch),
        spans = await source.category(sid, r.key, start, end),
        out = [];
      for (let x = Math.floor(start / w) * w; x < end; x += w) {
        const y = Math.min(r.length, x + w);
        out.push({
          start: x,
          end: y,
          coverage: (100 * E.covered(spans, x, y)) / (y - x),
          count: null,
          frequency: null,
          mean_length: null,
        });
      }
      return out;
    }
    throw Error(
      "No scientific catalog relationships supplied for this local dataset",
    );
  };
})(Explorer);
Explorer.Engine.prototype.elementPlots = function (id, options) {
  const r = this.result(id),
    word = options.word || r.elementSummaries[0]?.word,
    metric = options.metric || "frequency_selected",
    valid = r.rows
      .map((e) => ({
        id: e.id,
        record: e.record,
        start: e.start,
        end: e.end,
        length: e.analyzed_length,
        value: e.rows.find((v) => v.word === word)?.[metric],
      }))
      .filter((e) => e.value !== null && e.value !== undefined),
    actualLo = valid.length ? Math.min(...valid.map((e) => e.value)) : 0,
    actualHi = valid.length ? Math.max(...valid.map((e) => e.value)) : 0,
    pad = Math.max(Math.abs(actualLo) * 0.02, 1e-12),
    lo = actualLo === actualHi ? actualLo - pad / 2 : actualLo,
    hi = actualLo === actualHi ? actualHi + pad / 2 : actualHi,
    bins = Array.from({ length: 30 }, (_, i) => ({
      start: lo + ((hi - lo) * i) / 30,
      end: lo + ((hi - lo) * (i + 1)) / 30,
      count: 0,
    }));
  if (bins.length) {
    bins[0].start = lo;
    bins.at(-1).end = hi;
  }
  for (const e of valid) bins[Explorer.histogramBin(e.value, bins)].count++;
  const step = Math.max(1, Math.ceil(valid.length / 1000));
  return {
    word,
    metric,
    bins,
    scatter: valid.filter((_, i) => i % step === 0),
    total: valid.length,
    missing: r.rows.length - valid.length,
    summary: (() => {
      const values = valid.map((e) => e.value).sort((a, b) => a - b),
        quantile = (p) => {
          if (!values.length) return null;
          const x = (values.length - 1) * p,
            i = Math.floor(x);
          return (
            values[i] * (1 - (x - i)) +
            values[Math.min(values.length - 1, i + 1)] * (x - i)
          );
        };
      return {
        mean: values.length
          ? values.reduce((a, b) => a + b, 0) / values.length
          : null,
        median: quantile(0.5),
        q25: quantile(0.25),
        q75: quantile(0.75),
        defined: values.length,
        missing: r.rows.length - values.length,
      };
    })(),
    sample_rule:
      "Code-independent element-order stride for display only; histogram and summaries use every eligible object",
  };
};
