/* Worker service: C owns DNA statistics; JS supplies sources, reducers and bounded pages. */
"use strict";
((E) => {
  const statKeys = [
    "start",
    "end",
    "length",
    "selected",
    "canonical",
    "ambiguous",
    "source_canonical",
    "source_ambiguous",
    "A",
    "C",
    "G",
    "T",
    "source_starts",
    "selected_starts",
    "matches_forward",
    "matches_reverse",
    "source_query_starts",
    "selected_query_starts",
  ];
  const metricNames = [
    "frequency_selected",
    "contribution_source",
    "per_kb_selected",
    "iid_probability",
    "observed_expected",
  ];
  class Session {
    constructor(engine, c, mask) {
      this.engine = engine;
      this.m = engine.m;
      this.c = c;
      this.mask = mask;
      this.input = 0;
      this.inputSize = 0;
      this.closed = false;
      const m = this.m,
        query = new TextEncoder().encode(c.query || ""),
        qp = m._malloc(query.length + 1),
        words = c.words || [],
        wp = words.length ? m._malloc(words.length * 8) : 0;
      E.assert(qp && (!words.length || wp), "Input allocation failed");
      m.HEAPU8.set(query, qp);
      m.HEAPU8[qp + query.length] = 0;
      if (wp) m.HEAPU64.set(words.map(BigInt), wp / 8);
      try {
        this.ptr = m._kcw_create(
          BigInt(c.start),
          BigInt(c.end),
          c.k,
          c.strand,
          mask?.pointer || 0,
          query.length ? qp : 0,
          Number(c.bothStrands !== false),
          BigInt(c.window || 0),
          BigInt(c.step || 0),
          Math.min(448 * 1048576, c.memoryBytes),
          wp,
          words.length,
        );
      } finally {
        m._free(qp);
        if (wp) m._free(wp);
      }
      E.assert(
        this.ptr,
        "Core admission failed (" +
          m._kcw_error() +
          "). Reduce k/window, choose words or increase allowance.",
      );
      mask?.retain();
      this.statsPtr = m._kcw_stats(this.ptr);
      this.countsPtr = m._kcw_counts(this.ptr);
      this.reversePtr = m._kcw_reverse(this.ptr);
      this.size = m._kcw_size(this.ptr);
      this.memory = m._kcw_memory(this.ptr);
      m.onMatch = c.onMatch || null;
      m.onWindow = c.onWindow || null;
    }
    feed(block, metrics) {
      const m = this.m;
      const started = performance.now();
      let compute = 0;
      const feed = (p, n) => {
        const at = performance.now();
        this.check(m._kcw_feed(this.ptr, p, n));
        compute += performance.now() - at;
      };
      if (block.packed) {
        KmeromicsAdapter.withTwoBit(
          m,
          block,
          this.c.memoryBytes - this.memory,
          (p, n) => feed(p, n),
        );
      } else {
        const bytes = block.bytes;
        if (bytes.length > this.inputSize) {
          if (this.input) m._free(this.input);
          this.input = m._malloc(bytes.length);
          this.inputSize = bytes.length;
          E.assert(this.input, "Core input buffer allocation failed");
        }
        m.HEAPU8.set(bytes, this.input);
        feed(this.input, bytes.length);
      }
      E.addTiming(metrics, "wasm_feed_ms", compute);
      E.addTiming(
        metrics,
        "wasm_input_prepare_ms",
        performance.now() - started - compute,
      );
    }
    check(e) {
      E.assert(!e, "Core execution error " + e);
    }
    finish(metrics) {
      const before = performance.now();
      this.check(this.m._kcw_finish(this.ptr));
      E.addTiming(metrics, "wasm_finish_ms", performance.now() - before);
      return KmeromicsAdapter.stats(this.m, this.statsPtr);
    }
    snapshot() {
      return KmeromicsAdapter.stats(this.m, this.statsPtr);
    }
    free() {
      if (!this.closed) {
        this.closed = true;
        this.m._kcw_free(this.ptr);
        if (this.input) this.m._free(this.input);
        this.mask?.release();
        if (this.ownMask) this.mask?.free();
        this.m.onMatch = this.m.onWindow = null;
      }
    }
  }
  class Engine {
    constructor() {
      this.sources = new Map();
      this.results = new Map();
      this.pinned = new Set();
      this.modules = new Map();
      this.maskCache = new Map();
      this.maskCacheBytes = 0;
      this.resultBytes = 0;
      this.serial = 0;
      this.active = null;
      this.lastResult = null;
    }
    releaseCore() {
      for (const id of [...this.results.keys()]) this.drop(id);
      for (const value of this.maskCache.values()) value.handle?.free();
      this.maskCache.clear();
      this.maskCacheBytes = 0;
      if (this.m && this.scratch) this.m._free(this.scratch);
      this.m = null;
      this.scratch = 0;
      this.lastResult = null;
      return { released: true, sources_retained: this.sources.size };
    }
    async module() {
      if (this.m) return this.m;
      const simd =
        globalThis.__coreSIMD !== false &&
        WebAssembly.validate(
          new Uint8Array([
            0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10,
            10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
          ]),
        );
      this.variant = simd ? "simd" : "scalar";
      const factory = simd
        ? globalThis.KmeromicsSIMD
        : globalThis.KmeromicsScalar;
      this.m = await factory();
      this.scratch = this.m._malloc(144);
      return this.m;
    }
    source(id) {
      const source = this.sources.get(id);
      E.assert(source, "Source no longer loaded");
      return source;
    }
    sourceAllocation() {
      return [...this.sources.values()].reduce(
        (n, s) =>
          n + s.residentBytes + (s.kind === "compact" ? 32 : 4) * 1048576,
        0,
      );
    }
    async load(spec, task) {
      let source;
      if (spec.kind === "url") {
        task.progress({ phase: "Reading FASTA URL" });
        let file;
        try {
          file = await E.remoteFile(spec.url, task.signal);
        } catch (error) {
          throw Error(
            "Cannot load FASTA URL. Check CORS/access permissions or download the file and open it locally. " +
              error.message,
          );
        }
        spec = { ...spec, kind: "local", file };
      }
      if (spec.kind === "saved") {
        const lib = await E.Library.open(spec.storageOptions);
        const meta = await lib.meta(spec.id);
        E.assert(
          meta?.status === "ready",
          "Local genome is incomplete or missing",
        );
        source = new E.PreparedSource(lib, meta);
      } else if (spec.kind === "local" && spec.persist) {
        source = await E.prepareLocal(spec, task);
      } else if (spec.kind === "local") {
        source = await new E.LocalSource(
          spec.file,
          spec.name,
          spec.assembly,
        ).init(task.signal, task.progress);
      } else source = await new E.CompactSource(spec).init(task.signal);
      if (this.sources.has(source.id)) {
        if (source.prepared) this.sources.set(source.id, source);
        return this.sources.get(source.id).descriptor();
      }
      E.assert(
        this.sources.size < 6,
        "At most six datasets can be loaded; reload to release sources",
      );
      E.assert(
        [...this.sources.values()].reduce((n, s) => n + s.residentBytes, 0) +
          source.residentBytes <=
          128 * 1048576,
        "Loaded source metadata exceeds 128 MiB allowance; reload the application or load fewer datasets",
      );
      this.sources.set(source.id, source);
      return source.descriptor();
    }
    async annotate(sourceId, files, options, task) {
      const s = this.source(sourceId);
      E.assert(
        s.kind === "local",
        "Prepared packages remain immutable; user annotations apply to local FASTA",
      );
      const remaining =
        128 -
        [...this.sources.values()].reduce(
          (n, source) => n + source.residentBytes,
          0,
        ) /
          1048576;
      E.assert(
        remaining > 0,
        "Loaded annotation metadata reached 128 MiB; reload or reduce inputs",
      );
      const result = s.prepared
        ? await E.importLocalAnnotations(s, files, options || {}, task)
        : E.importTemporaryAnnotations
          ? await E.importTemporaryAnnotations(
              s,
              files,
              {
                ...options,
                annotationMiB: Math.min(
                  options?.annotationMiB ?? 64,
                  remaining,
                ),
              },
              task,
            )
          : await E.importAnnotations(
              s,
              files,
              options || {},
              task.signal,
              task.progress,
            );
      for (const [id, r] of this.results)
        if (r.sourceId === s.id) {
          this.drop(id);
        }
      return { ...result, source: s.descriptor() };
    }
    ranges(source, c) {
      E.assert(c.records.length, "Select at least one sequence");
      return c.records.map((key) => {
        const r = source.records.find((r) => r.key === key);
        E.assert(r, "Unknown record " + key);
        const a = c.rangeStart ?? 0,
          b = c.rangeEnd === null ? r.length : Math.min(r.length, c.rangeEnd);
        E.assert(
          Number.isSafeInteger(a) &&
            Number.isSafeInteger(b) &&
            0 <= a &&
            a <= b &&
            b <= r.length,
          "Invalid analysis range for " + r.id,
        );
        E.assert(
          E.complete(r.available, a, b),
          "Reference unavailable in requested range; use exported sequence coordinates",
        );
        return { record: r, start: a, end: b };
      });
    }
    resolve(source, id) {
      if (source.categories.has(id)) return id;
      const found = [...source.categories.values()].filter(
        (c) => c.label.toLowerCase() === id.toLowerCase(),
      );
      E.assert(
        found.length === 1,
        "Unknown/ambiguous annotation category " + id,
      );
      return found[0].id;
    }
    async mask(source, c, range, task) {
      task.progress({
        phase: "Preparing structural masks",
        record: range.record.key,
      });
      const ast = E.parseExpression(c.expression),
        key =
          source.fingerprint +
          "|" +
          range.record.key +
          "|" +
          range.start +
          "|" +
          range.end +
          "|" +
          E.formatExpression(ast) +
          "|" +
          c.maskMode;
      if (this.maskCache.has(key)) {
        const value = this.maskCache.get(key);
        this.maskCache.delete(key);
        this.maskCache.set(key, value);
        return value;
      }
      const before = performance.now(),
        truth = E.evaluateTruth
          ? await E.evaluateTruth(
              ast,
              async (id) => {
                let category = id;
                try {
                  category = this.resolve(source, id);
                } catch (error) {
                  if (!id) throw error;
                }
                return E.sourceTruth(
                  source,
                  category,
                  range.record.key,
                  range.start,
                  range.end,
                  task.signal,
                );
              },
              [range.start, range.end],
            )
          : {
              yes: await E.evaluateMask(
                ast,
                async (id) =>
                  source.category(
                    this.resolve(source, id),
                    range.record.key,
                    range.start,
                    range.end,
                    task.signal,
                  ),
                [range.start, range.end],
              ),
              unknown: [],
            },
        spans = truth.yes;
      task.signal.throwIfAborted();
      const handle =
        ast.op === "category" && ast.id.toUpperCase() === "ALL"
          ? null
          : KmeromicsAdapter.prepareMask(this.m, spans, {
              memoryLimit: Math.min(64 * 1048576, (c.memoryMiB * 1048576) / 3),
            });
      if (handle && c.maskMode === "bits")
        handle.bitset(range.start, range.end);
      const bytes =
          (spans.length + truth.unknown.length) * 64 +
          (c.maskMode === "bits"
            ? Math.ceil((range.end - range.start) / 8)
            : 0),
        value = {
          handle,
          spans,
          unknown: truth.unknown,
          bytes,
          summary: {
            source_length: range.end - range.start,
            selected_length: spans.reduce((n, [a, b]) => n + b - a, 0),
            coverage_percent:
              range.end > range.start
                ? (100 * spans.reduce((n, [a, b]) => n + b - a, 0)) /
                  (range.end - range.start)
                : null,
            continuous_intervals: spans.length,
            annotation_available: !truth.unknown.length,
            partial: !!truth.unknown.length,
            unknown_length: truth.unknown.reduce((n, [a, b]) => n + b - a, 0),
            unknown_intervals: truth.unknown,
            denominator_policy:
              "Unknown positions excluded from structural membership and eligible-source denominators",
            expression: E.formatExpression(ast),
            record: range.record.key,
          },
        };
      task.timings.mask_ms += performance.now() - before;
      while (
        this.maskCacheBytes + bytes > 16 * 1048576 &&
        this.maskCache.size
      ) {
        const id = this.maskCache.keys().next().value,
          v = this.maskCache.get(id);
        try {
          v.handle?.free();
          this.maskCache.delete(id);
          this.maskCacheBytes -= v.bytes;
        } catch {
          break;
        }
      }
      if (this.maskCacheBytes + bytes <= 16 * 1048576) {
        this.maskCache.set(key, value);
        this.maskCacheBytes += bytes;
      } else value.ephemeral = true;
      return value;
    }
    metadata(source, c, type, ranges, task) {
      return {
        application_version: E.VERSION,
        core_version: E.CORE,
        core_commit: E.CORE_REV,
        core_variant: this.variant,
        source_id: source.id,
        reference_source_id: source.localMeta?.referenceSourceId || source.id,
        source_fingerprint: source.fingerprint,
        reference_fingerprint: source.referenceFingerprint,
        assembly: source.assembly,
        source_name: source.name,
        source_file: source.file?.name || source.spec?.file?.name || null,
        source_kind: source.kind,
        source_resources: {
          original_file_bytes: source.file?.size ?? null,
          prepared_local_bytes: source.localMeta?.bytes ?? null,
          sequence_cache_bytes: source.cacheBytes ?? null,
          source_metadata_estimated_bytes: source.residentBytes,
          prepared_annotation_bytes:
            source.localMeta?.files
              .filter((f) => f.kind !== "sequence")
              .reduce((n, f) => n + f.bytes, 0) ?? null,
          cache_limit_bytes: 4 * 1048576,
          wasm_heap_bytes: this.m?.HEAPU8.byteLength ?? 0,
        },
        source_hashes: source.manifest?.source_hashes || source.annotationFiles,
        coordinate_system: "zero-based-half-open",
        analysis: type,
        context: JSON.parse(JSON.stringify(c)),
        ranges: ranges.map((r) => ({
          record: r.record.key,
          reference_id: r.record.id,
          reference_header: r.record.header || r.record.id,
          species: r.record.species,
          assembly: r.record.assembly,
          start: r.start,
          end: r.end,
        })),
        normalization_definitions: {
          frequency_selected: "count / eligible selected starts",
          contribution_source:
            "count / eligible starts before structural selection",
          per_kb_selected: "1000 count / selected genomic bp",
          iid_probability:
            "independent selected canonical mononucleotide composition",
          observed_expected: "selected frequency / iid probability",
        },
        completed: true,
        timings: task.timings,
      };
    }
    drop(id) {
      const r = this.results.get(id);
      if (!r) return;
      r.session?.free();
      if (r.scratch) this.m._free(r.scratch);
      this.resultBytes -= r.memory || 0;
      this.results.delete(id);
      this.pinned.delete(id);
    }
    evict(required, limit) {
      for (const [id] of this.results) {
        if (this.resultBytes + required <= limit) break;
        if (!this.pinned.has(id)) this.drop(id);
      }
      E.assert(
        this.resultBytes + required <= limit,
        "Cached comparison populations exceed memory allowance; remove a population, reduce k or use selected words",
      );
    }
    result(id) {
      const r = this.results.get(id);
      E.assert(r, "Result evicted: rerun analysis");
      return r;
    }
    async run(c, type, task) {
      if (c.strand === 4) return this.featureRun(c, type, task);
      await this.module();
      const source = this.source(c.sourceId);
      E.assert(
        c.sourceFingerprint === source.fingerprint,
        "Source fingerprint changed; update research context",
      );
      E.assert(
        c.strand !== 3 || ["spectrum", "overview", "mask"].includes(type),
        "Separate strand arrays are available in full spectra; choose forward, reverse or canonical for window analysis",
      );
      const ranges = this.ranges(source, c),
        key = E.signature(c, type);
      const cached = [...this.results.values()].find(
        (r) => r.key === key && r.type === type,
      );
      if (cached) return this.summary(cached, true);
      const config = {
        ...c,
        k: type === "search" || type === "overview" ? 0 : c.k,
        words:
          type === "mask"
            ? [0]
            : type === "distribution" ||
                type === "elements" ||
                type === "element-union"
              ? this.wordCodes(c)
              : [],
        window: type === "distribution" || type === "search" ? c.window : 0,
        step: c.step,
        maxRange: Math.max(...ranges.map((r) => r.end - r.start)),
      };
      if (config.window)
        E.assert(
          Number.isSafeInteger(config.window) &&
            config.window > 0 &&
            Number.isSafeInteger(c.step) &&
            c.step > 0,
          "Positive integer window and step required",
        );
      if (config.window) {
        const windows = ranges.reduce(
          (n, r) => n + Math.ceil((r.end - r.start) / c.step),
          0,
        );
        E.assert(
          windows <= 100000 &&
            windows * (320 + Math.max(1, config.words.length) * 192) <
              32 * 1048576,
          "Window output exceeds 32 MiB bounded workspace; increase window/step or choose fewer words",
        );
      }
      const outputBytes = config.window
        ? ranges.reduce(
            (n, r) => n + Math.ceil((r.end - r.start) / c.step),
            0,
          ) *
          (320 + Math.max(1, config.words.length) * 192)
        : 0;
      const admitted = E.admit(
        config,
        this.sourceAllocation() + this.maskCacheBytes + outputBytes,
        ranges.length > 1 &&
          ["spectrum", "overview", "element-union", "mask"].includes(type),
      );
      this.evict(
        admitted.bytes,
        Math.min(c.memoryMiB * 1048576, 448 * 1048576),
      );
      const result = {
        id: "r" + ++this.serial,
        type,
        key,
        sourceId: source.id,
        metadata: this.metadata(source, c, type, ranges, task),
        records: [],
        masks: [],
        windows: [],
        matches: [],
        matchTotal: "0",
        windowCount: 0,
        session: null,
        countsSize: 0,
        words: config.words,
        metricStats: null,
        memory: 0,
        source,
      };
      let total = ranges.reduce((n, r) => n + r.end - r.start, 0),
        done = 0;
      E.assert(
        Number.isSafeInteger(total),
        "Combined browser analysis span exceeds exact Number admission",
      );
      const maxRows = 100000,
        maxHits = 1000;
      let session = null,
        mask = null;
      try {
        for (const range of ranges) {
          task.signal.throwIfAborted();
          mask = await this.mask(source, c, range, task);
          result.masks.push({ ...mask.summary });
          const q = type === "search" ? c.module.search.query : null;
          const onMatch = q
            ? (start, end, orientation) => {
                if (result.matches.length < maxHits)
                  result.matches.push({
                    record: range.record.key,
                    start: String(start),
                    end: String(end),
                    orientation,
                  });
                else this.m.onMatch = null;
              }
            : null;
          const onWindow = config.window
            ? (ptr) => {
                result.windowCount++;
                E.assert(
                  result.windows.length < maxRows,
                  "Window result exceeds 100,000 rows; increase window/step",
                );
                const h = this.m.HEAPU32,
                  sp = h[ptr / 4],
                  cp = h[ptr / 4 + 1],
                  n = h[ptr / 4 + 3],
                  stats = KmeromicsAdapter.stats(this.m, sp),
                  rows = [];
                if (type === "search") {
                  const count =
                      BigInt(stats.matches_forward) +
                      BigInt(stats.matches_reverse),
                    values = this.queryMetrics(count, c, stats);
                  rows.push({ word: q, count: String(count), ...values });
                } else
                  for (let i = 0; i < n; i++) {
                    const count = this.m.HEAPU64[cp / 8 + i];
                    rows.push({
                      word: E.word(config.words[i], c.k),
                      code: config.words[i],
                      count: String(count),
                      ...this.values(count, config.words[i], c.k, c.strand, sp),
                    });
                  }
                result.windows.push({
                  record: range.record.key,
                  start: Number(stats.start),
                  end: Number(stats.end),
                  stats,
                  rows,
                  low_support:
                    Number(
                      type === "search"
                        ? stats.selected_query_starts
                        : stats.selected_starts,
                    ) < 100,
                });
              }
            : null;
          const t = performance.now();
          session = new Session(
            this,
            {
              start: range.start,
              end: range.end,
              k: config.k,
              strand: c.strand,
              words: config.words,
              query: q,
              bothStrands: c.module.search?.bothStrands,
              window: config.window,
              step: config.window ? c.step : 0,
              memoryBytes: c.memoryMiB * 1048576,
              onMatch,
              onWindow,
            },
            mask.handle,
          );
          session.ownMask = mask.ephemeral;
          task.timings.prepare_ms += performance.now() - t;
          task.progress({
            phase: "Reading sequence / preparing calculation",
            done,
            total,
            record: range.record.key,
          });
          let position = range.start;
          for await (const block of source.chunks(
            range.record.key,
            range.start,
            range.end,
            task.signal,
            task,
          )) {
            const at = performance.now();
            session.feed(block, task.timings);
            task.timings.compute_ms += performance.now() - at;
            position += block.length ?? block.bytes.length;
            done += block.length ?? block.bytes.length;
            task.progress({
              phase: "Computing " + type,
              done,
              total,
              record: range.record.key,
            });
            await E.tick();
            task.signal.throwIfAborted();
          }
          let stats = session.finish(task.timings);
          if (mask.unknown?.length)
            stats = await this.knownDenominators(
              session,
              source,
              range,
              mask.unknown,
              task,
              result.windows,
              c,
            );
          result.matchTotal = String(
            BigInt(result.matchTotal) +
              BigInt(stats.matches_forward) +
              BigInt(stats.matches_reverse),
          );
          result.masks.at(-1).eligible_starts = config.k
            ? stats.selected_starts
            : null;
          result.masks.at(-1).eligibility_k = config.k || null;
          result.masks.at(-1).query_eligible_starts = q
            ? stats.selected_query_starts
            : null;
          result.records.push({
            record: range.record.key,
            stats,
            match_count: String(
              BigInt(stats.matches_forward) + BigInt(stats.matches_reverse),
            ),
          });
          if (
            type === "spectrum" ||
            type === "overview" ||
            type === "element-union" ||
            type === "mask"
          ) {
            if (!result.session) {
              result.session = session;
              session = null;
              result.countsSize = result.session.size;
              result.memory = result.session.memory;
            } else {
              await this.merge(result.session, session, task);
              session.free();
              session = null;
            }
          } else {
            session.free();
            session = null;
          }
          if (mask.ephemeral && result.session?.mask !== mask.handle)
            mask.handle?.free();
          mask = null;
        }
        if (!result.session)
          result.memory =
            result.windows.length *
              (320 + Math.max(1, config.words.length) * 192) +
            result.matches.length * 160 +
            result.records.length * 512;
        result.metadata.annotation_quality = {
          partial: result.masks.some((m) => m.partial),
          masks: result.masks,
          original_denominators: result.records.map(({ record, stats }) => ({
            record,
            source_starts: stats.original_source_starts ?? stats.source_starts,
            source_query_starts:
              stats.original_source_query_starts ?? stats.source_query_starts,
          })),
        };
        result.metadata.timings.total_ms = performance.now() - task.started;
        result.metadata.estimated_allocation = admitted;
        result.metadata.retained_bytes = result.memory;
        result.metadata.wasm_heap_bytes = this.m.HEAPU8.byteLength;
        result.metadata.preview_limits = {
          coordinates: maxHits,
          windows: maxRows,
        };
        if (result.session) result.metricStats = result.session.snapshot();
        this.results.set(result.id, result);
        this.resultBytes += result.memory;
        this.lastResult = result.id;
        const beforeSummary = performance.now(),
          summary = this.summary(result, false);
        task.timings.result_summary_ms = performance.now() - beforeSummary;
        task.timings.total_ms = performance.now() - task.started;
        return summary;
      } catch (error) {
        session?.free();
        result.session?.free();
        if (mask?.ephemeral) mask.handle?.free();
        throw error;
      }
    }
    wordCodes(c) {
      E.assert(
        c.words.length && c.words.length <= 16,
        "Choose 1..16 k-mers for window/element analysis",
      );
      return [
        ...new Set(
          c.words.map((word) => {
            E.assert(word.length === c.k, "Selected words must have length k");
            return E.code(
              c.strand === 2 && E.rc(word) < word ? E.rc(word) : word,
            );
          }),
        ),
      ].sort((a, b) => a - b);
    }
    async merge(a, b, task) {
      const m = this.m;
      for (let at = 0; at < a.size; at += 32768) {
        task.signal.throwIfAborted();
        const stop = Math.min(a.size, at + 32768);
        for (let i = at; i < stop; i++) {
          m.HEAPU64[a.countsPtr / 8 + i] += m.HEAPU64[b.countsPtr / 8 + i];
          if (a.reversePtr)
            m.HEAPU64[a.reversePtr / 8 + i] += m.HEAPU64[b.reversePtr / 8 + i];
        }
        await E.tick();
      }
      for (let i = 2; i < 18; i++)
        m.HEAPU64[a.statsPtr / 8 + i] += m.HEAPU64[b.statsPtr / 8 + i];
    }
    async knownDenominators(
      session,
      source,
      range,
      unknown,
      task,
      windows = [],
      context = null,
      elementCheckpoint = null,
    ) {
      const known = E.subtract([[range.start, range.end]], unknown),
        mask = KmeromicsAdapter.prepareMask(this.m, known, {
          memoryLimit: 32 * 1048576,
        }),
        m = this.m,
        originals = KmeromicsAdapter.stats(m, session.statsPtr),
        scratch = m._malloc(18 * 8);
      E.assert(scratch, "Denominator workspace allocation failed");
      let job;
      try {
        const relevant = windows.filter(
            (w) =>
              w.record === range.record.key &&
              w.start >= range.start &&
              w.end <= range.end,
          ),
          byRange = new Map(relevant.map((w) => [w.start + ":" + w.end, w]));
        job = new Session(
          this,
          {
            ...session.c,
            words: session.c.k ? [0] : [],
            onMatch: null,
            onWindow: session.c.window
              ? (ptr) => {
                  const stats = KmeromicsAdapter.stats(m, m.HEAPU32[ptr / 4]),
                    w = byRange.get(stats.start + ":" + stats.end);
                  if (!w) return;
                  w.stats.original_source_starts = w.stats.source_starts;
                  w.stats.original_source_query_starts =
                    w.stats.source_query_starts;
                  w.stats.source_starts = stats.selected_starts;
                  w.stats.source_query_starts = stats.selected_query_starts;
                  for (let i = 0; i < statKeys.length; i++)
                    m.HEAPU64[scratch / 8 + i] = BigInt(
                      i >= 8 && i < 12
                        ? w.stats.bases[i - 8]
                        : w.stats[statKeys[i]],
                    );
                  if (context)
                    for (const row of w.rows)
                      Object.assign(
                        row,
                        session.c.query
                          ? this.queryMetrics(
                              BigInt(row.count),
                              context,
                              w.stats,
                            )
                          : this.values(
                              BigInt(row.count),
                              row.code,
                              session.c.k,
                              session.c.strand,
                              scratch,
                            ),
                      );
                }
              : null,
          },
          mask,
        );
        for await (const block of source.chunks(
          range.record.key,
          range.start,
          range.end,
          task.signal,
          task,
        )) {
          task.signal.throwIfAborted();
          job.feed(block, task.timings);
          if (elementCheckpoint) {
            await elementCheckpoint();
            continue;
          }
          task.progress({
            phase: "Resolving annotation-quality denominators",
            record: range.record.key,
          });
          await E.tick();
        }
        const stats = job.finish(task.timings);
        m.HEAPU64[session.statsPtr / 8 + 12] = BigInt(stats.selected_starts);
        m.HEAPU64[session.statsPtr / 8 + 16] = BigInt(
          stats.selected_query_starts,
        );
        const result = KmeromicsAdapter.stats(m, session.statsPtr);
        result.original_source_starts = originals.source_starts;
        result.original_source_query_starts = originals.source_query_starts;
        return result;
      } finally {
        job?.free();
        mask.free();
        m._free(scratch);
      }
    }
    values(count, code, k, strand, statsPtr) {
      const out = {};
      metricNames.forEach((name, i) => {
        const x = this.m._kcw_normalize(
          BigInt(count),
          BigInt(code),
          k,
          strand === 4 ? 0 : strand,
          statsPtr,
          i,
        );
        out[name] = Number.isFinite(x) ? x : null;
      });
      return out;
    }
    queryMetrics(count, c, stats) {
      const m = this.m,
        values = [
          ...statKeys.map((k) =>
            k === "A" || k === "C" || k === "G" || k === "T"
              ? stats.bases["ACGT".indexOf(k)]
              : stats[k],
          ),
        ].map(BigInt);
      values[12] = BigInt(stats.source_query_starts);
      values[13] = BigInt(stats.selected_query_starts);
      m.HEAPU64.set(values, this.scratch / 8);
      const query = c.module.search.query.toUpperCase(),
        code =
          query.length <= 12
            ? E.code(
                c.module.search.bothStrands && E.rc(query) < query
                  ? E.rc(query)
                  : query,
              )
            : 0;
      return this.values(
        count,
        code,
        query.length,
        c.module.search.bothStrands ? 2 : 0,
        this.scratch,
      );
    }
    summary(r, cacheHit) {
      const pooled = r.session
        ? KmeromicsAdapter.stats(this.m, r.session.statsPtr)
        : null;
      if (pooled) {
        pooled.start = null;
        pooled.end = null;
      }
      return {
        id: r.id,
        type: r.type,
        metadata: r.metadata,
        cacheHit,
        pooled,
        records: r.records,
        masks: r.masks,
        countsSize: r.countsSize,
        windowCount: r.windowCount,
        matches: r.matches,
        matchTotal: r.matchTotal,
        windows: r.windows.slice(0, 1000),
        windowsPreviewTruncated: r.windows.length > 1000,
        words: r.words?.map((code) => E.word(code, r.metadata.context.k)),
        composition: r.session
          ? Object.fromEntries(
              [
                "f_A",
                "f_C",
                "f_G",
                "f_T",
                "GC",
                "AT",
                "GC_skew",
                "AT_skew",
              ].map((name, i) => {
                const value = this.m._kcw_composition(r.session.statsPtr, i);
                return [name, Number.isFinite(value) ? value : null];
              }),
            )
          : null,
      };
    }
    row(r, code, normalization) {
      const m = this.m,
        k = r.metadata.context.k,
        count = m.HEAPU64[r.session.countsPtr / 8 + code],
        word = E.word(code, k),
        values = this.values(
          count,
          code,
          k,
          r.metadata.context.strand,
          r.session.statsPtr,
        );
      return {
        code,
        word,
        reverse_complement: E.rc(word),
        count: String(count),
        reverse_count: r.session.reversePtr
          ? String(m.HEAPU64[r.session.reversePtr / 8 + code])
          : null,
        ...values,
        value:
          normalization === "count" ? Number(count) : values[normalization],
      };
    }
    async page(id, options, task) {
      const r = this.result(id);
      E.assert(r.type === "spectrum", "Spectrum required");
      const {
        offset = 0,
        limit = 50,
        sort = "count",
        direction = "desc",
        word = "",
        hideAbsent = false,
        minFrequency = null,
        maxFrequency = null,
        minOE = null,
        maxOE = null,
        normalization = "frequency_selected",
      } = options;
      E.assert(limit > 0 && limit <= 200 && offset >= 0, "Invalid table page");
      const k = r.metadata.context.k,
        n = r.countsSize,
        m = this.m,
        ascending = direction === "asc",
        lex = sort === "word",
        target = offset + limit;
      E.assert(
        lex || target <= 10000,
        "Ranked table pages are bounded to the top/bottom 10,000; use word order or streaming export for the complete spectrum",
      );
      let candidates = [],
        count = 0,
        exactCode = null;
      if (word) {
        E.assert(
          word.length === k && /^[ACGT]+$/i.test(word),
          "Exact spectrum word must have length k",
        );
        exactCode = E.code(word.toUpperCase());
        if (r.metadata.context.strand === 2)
          exactCode = Math.min(exactCode, E.rcCode(exactCode, k));
      }
      const score = (code) =>
        sort === "observed_expected"
          ? this.values(
              m.HEAPU64[r.session.countsPtr / 8 + code],
              code,
              k,
              r.metadata.context.strand,
              r.session.statsPtr,
            ).observed_expected
          : sort === "word"
            ? code
            : Number(m.HEAPU64[r.session.countsPtr / 8 + code]);
      const better = (a, b) => {
        if (a.score === null && b.score !== null) return false;
        if (b.score === null && a.score !== null) return true;
        const x = a.score ?? -Infinity,
          y = b.score ?? -Infinity;
        return x === y ? a.code < b.code : ascending ? x < y : x > y;
      };
      function push(item) {
        if (candidates.length < target) {
          candidates.push(item);
          let i = candidates.length - 1;
          while (i) {
            const p = (i - 1) >> 1;
            if (!better(candidates[p], candidates[i])) break;
            [candidates[p], candidates[i]] = [candidates[i], candidates[p]];
            i = p;
          }
        } else if (better(item, candidates[0])) {
          candidates[0] = item;
          let i = 0;
          for (;;) {
            let j = 2 * i + 1;
            if (j >= candidates.length) break;
            if (
              j + 1 < candidates.length &&
              better(candidates[j], candidates[j + 1])
            )
              j++;
            if (!better(candidates[i], candidates[j])) break;
            [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
            i = j;
          }
        }
      }
      const first = exactCode ?? 0,
        last = exactCode === null ? n : exactCode + 1;
      for (let code = first; code < last; code++) {
        if (code % 32768 === 0) {
          task.signal.throwIfAborted();
          task.progress({ phase: "Paging spectrum", done: code, total: n });
          await E.tick();
        }
        if (r.metadata.context.strand === 2 && code > E.rcCode(code, k))
          continue;
        const c = Number(m.HEAPU64[r.session.countsPtr / 8 + code]),
          freq = Number(r.metricStats.selected_starts)
            ? c / Number(r.metricStats.selected_starts)
            : null;
        if (hideAbsent && c === 0) continue;
        if (
          (minFrequency !== null &&
            (freq === null || freq < Number(minFrequency))) ||
          (maxFrequency !== null &&
            (freq === null || freq > Number(maxFrequency)))
        )
          continue;
        let oe = null;
        if (minOE !== null || maxOE !== null || sort === "observed_expected") {
          oe = this.values(
            BigInt(c),
            code,
            k,
            r.metadata.context.strand,
            r.session.statsPtr,
          ).observed_expected;
          if (
            (minOE !== null && (oe === null || oe < Number(minOE))) ||
            (maxOE !== null && (oe === null || oe > Number(maxOE)))
          )
            continue;
        }
        if (lex) {
          const index = ascending ? count : n - 1 - code;
          if (ascending) {
            if (count >= offset && candidates.length < limit)
              candidates.push({ code });
          } else {
            if (index >= offset && candidates.length < limit)
              candidates.push({ code });
          }
        } else
          push({
            code,
            score: sort === "observed_expected" ? oe : score(code),
          });
        count++;
      }
      if (lex && !ascending) {
        candidates = [];
        let seen = 0;
        for (
          let code = last - 1;
          code >= first && candidates.length < limit;
          code--
        ) {
          if (code % 32768 === 0) {
            task.signal.throwIfAborted();
            await E.tick();
          }
          if (r.metadata.context.strand === 2 && code > E.rcCode(code, k))
            continue;
          const row = this.row(r, code, normalization);
          if (hideAbsent && row.count === "0") continue;
          if (
            (minFrequency !== null &&
              (row.frequency_selected === null ||
                row.frequency_selected < Number(minFrequency))) ||
            (maxFrequency !== null &&
              (row.frequency_selected === null ||
                row.frequency_selected > Number(maxFrequency))) ||
            (minOE !== null &&
              (row.observed_expected === null ||
                row.observed_expected < Number(minOE))) ||
            (maxOE !== null &&
              (row.observed_expected === null ||
                row.observed_expected > Number(maxOE)))
          )
            continue;
          if (seen++ >= offset) candidates.push({ code });
          if (code % 32768 === 0) {
            task.signal.throwIfAborted();
            await E.tick();
          }
        }
      } else if (!lex)
        candidates.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
      const chosen = lex
        ? candidates
        : candidates.slice(offset, offset + limit);
      return {
        rows: chosen.map((x) => this.row(r, x.code, normalization)),
        total: count,
        offset,
        limit,
        metadata: r.metadata,
      };
    }
  }
  E.Engine = Engine;
  E.Session = Session;
})(Explorer);
