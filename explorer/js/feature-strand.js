/* Annotation-oriented populations; all DNA counting remains in the pinned Core. */
"use strict";
((E) => {
  E.FEATURE_STRAND = 4;
  const utf8 = new TextEncoder(),
    decoder = new TextDecoder();
  const keys = [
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
  const length = (spans) => spans.reduce((n, [a, b]) => n + b - a, 0);
  E.featureCategories = (engine, source, expression) => {
    const ast = E.parseExpression(expression),
      positive = [];
    const collect = (node, negative = false) => {
      if (node.op === "category") {
        if (!negative && node.id.toUpperCase() !== "ALL")
          positive.push(engine.resolve(source, node.id));
      } else if (node.op === "NOT") collect(node.arg, !negative);
      else {
        collect(node.left, negative);
        collect(node.right, negative);
      }
    };
    const plain = (node) =>
      node.op === "OR"
        ? plain(node.left) && plain(node.right)
        : node.op === "category" && node.id.toUpperCase() !== "ALL";
    collect(ast);
    const categories = [...new Set(positive)];
    E.assert(
      categories.length && (plain(ast) || categories.length === 1),
      "Feature strand has no unambiguous feature anchor for this mask. Choose one positive category (optionally AND NOT another category), an OR of feature categories, or individual Element Statistics with an explicit category.",
    );
    for (const id of categories)
      E.assert(
        id !== "intergenic" && source.categories.get(id)?.kind !== "derived",
        "Feature strand requires oriented annotated elements; a complement or derived coverage region has no intrinsic 5′→3′ direction.",
      );
    categories.requiresMask = !plain(ast);
    return categories;
  };
  E.featureOrientation = (object) => {
    const strand = object.strand;
    if (!["+", "-"].includes(strand)) return null;
    if (object.sourceParts?.some((p) => p.strand !== strand)) return null;
    return strand;
  };
  // Start ownership is computed from each original segment BEFORE unions. Merely
  // joining adjacent features must never create a new eligible k-mer start.
  E.featureStarts = (segments, n) =>
    E.union(
      segments.filter(([a, b]) => b - a >= n).map(([a, b]) => [a, b - n + 1]),
    );
  E.Engine.prototype.featurePlan = async function (source, c, range, task) {
    const categories = E.featureCategories(this, source, c.expression),
      restriction = categories.requiresMask
        ? await this.mask(source, c, range, task)
        : null,
      groups = { "+": [], "-": [] },
      unknown = [],
      orientationUnknown = [],
      seen = new Set(),
      objects = [],
      diagnostics = {
        unknown_orientation_objects: 0,
        unknown_orientation_preview: [],
        preview_limit: 100,
        overlap_policy:
          "Genomic union; compatible-strand starts counted once; opposing-strand overlaps are unknown",
        categories,
      };
    for (const category of categories) {
      const truth = await E.sourceTruth(
        source,
        category,
        range.record.key,
        range.start,
        range.end,
        task.signal,
      );
      unknown.push(...truth.unknown);
      const cat = source.categories.get(category),
        scope =
          cat.availableRanges?.[range.record.key] ||
          (cat.availableRecords &&
          !cat.availableRecords.includes(range.record.key)
            ? []
            : [[range.start, range.end]]);
      for (const [a, b] of E.intersect(scope, [[range.start, range.end]])) {
        for (const object of await source.objects(
          category,
          range.record.key,
          a,
          b,
          task.signal,
        )) {
          const id =
            object.internal_id ||
            [object.record, object.category, object.id, object.strand].join("|");
          if (seen.has(id)) continue;
          seen.add(id);
          E.assert(
            objects.length < 50000,
            "Feature-strand admission is 50,000 objects per sequence; narrow the range/category",
          );
          const segments = E.intersect(
              E.union(object.segments || [[object.start, object.end]]),
              restriction ? restriction.spans : [[range.start, range.end]],
            ),
            strand = E.featureOrientation(object);
          if (!strand) {
            diagnostics.unknown_orientation_objects++;
            unknown.push(...segments);
            orientationUnknown.push(...segments);
            if (diagnostics.unknown_orientation_preview.length < 100)
              diagnostics.unknown_orientation_preview.push({
                id: object.scientificId || object.id,
                record: object.record,
                start: object.start,
                end: object.end,
                strand: object.strand,
                reason: "Missing, mixed or ambiguous feature orientation",
              });
            continue;
          }
          groups[strand].push(...segments);
          objects.push({
            id: object.id,
            scientificId: object.scientificId,
            record: object.record,
            start: object.start,
            end: object.end,
            segments,
            strand,
          });
        }
      }
    }
    if(restriction)E.assert(!E.subtract(restriction.spans,E.union([...groups["+"],...groups["-"],...orientationUnknown])).length,"Feature strand has no unambiguous feature anchor for selected positions outside annotated objects. Choose an anchored mask or individual Element Statistics.");
    const plus = E.union(groups["+"]),
      minus = E.union(groups["-"]),
      conflict = E.intersect(plus, minus);
    // Definite annotated objects override conservative annotation incompleteness,
    // but never override an explicit orientation conflict or unoriented object.
    const blocked = E.union([
      ...E.subtract(E.union(unknown), E.union([...plus, ...minus])),
      ...conflict,
      ...orientationUnknown,
      ...(restriction?.unknown || []),
    ]);
    diagnostics.opposing_strand_overlap_bp = length(conflict);
    diagnostics.unknown_bp = length(blocked);
    if (restriction?.ephemeral) restriction.handle?.free();
    return {
      range,
      objects,
      groups: {
        "+": E.subtract(plus, blocked),
        "-": E.subtract(minus, blocked),
      },
      segments: {
        "+": groups["+"].flatMap((seg) => E.subtract([seg], blocked)),
        "-": groups["-"].flatMap((seg) => E.subtract([seg], blocked)),
      },
      unknown: blocked,
      diagnostics,
    };
  };
  E.Engine.prototype.featurePieces = function (plan, n) {
    const spans = [];
    for (const strand of ["+", "-"])
      for (const [a, b] of E.featureStarts(plan.segments[strand], n))
        spans.push({
          start: a,
          end: b + n - 1,
          strand,
          record: plan.range.record.key,
        });
    return spans;
  };
  E.Engine.prototype.featureBlocks = async function* (
    source,
    record,
    a,
    b,
    strand,
    task,
  ) {
    const decode = (block) =>
      block.bytes
        ? block.bytes
        : KmeromicsAdapter.withTwoBit(this.m, block, 2 * 1048576, (p, n) =>
            this.m.HEAPU8.slice(p, p + n),
          );
    if (strand === "+") {
      for await (const block of source.chunks(record, a, b, task.signal, task))
        yield block;
    } else {
      // Reverse range order AND the bases within each block. Only a bounded
      // CHUNK is decoded; no chromosome or object is materialized as a string.
      for (let end = b; end > a; ) {
        const start = Math.max(a, end - E.CHUNK);
        let bytes = new Uint8Array(end - start),
          at = 0;
        for await (const block of source.chunks(
          record,
          start,
          end,
          task.signal,
          task,
        )) {
          const part = decode(block);
          bytes.set(part, at);
          at += part.length;
        }
        E.assert(at === bytes.length, "Feature sequence range is incomplete");
        yield {
          bytes: utf8.encode(
            GenomeSequence.reverseComplement(decoder.decode(bytes)),
          ),
        };
        end = start;
      }
    }
  };
  E.Engine.prototype.featureCalculate = async function (
    source,
    c,
    plan,
    config,
    task,
    onMatch = null,
    onBlock = null,
  ) {
    const m = this.m,
      n = config.query?.length || config.k || 1,
      pieces = this.featurePieces(plan, n),
      total = pieces.reduce((v, p) => v + p.end - p.start, 0);
    E.assert(
      Number.isSafeInteger(total),
      "Feature stream exceeds exact coordinate admission",
    );
    E.assert(
      source.prepared ||
        !/\.gz$/i.test(source.file?.name || "") ||
        pieces.length <= 32,
      "Feature-strand random access to a large temporary FASTA.gz would repeatedly decompress it. Save this genome in My genomes, or use a smaller range.",
    );
    let job = null,
      composition = null,
      denominator = null,
      known = null,
      current = null,
      offset = 0;
    const recordName = () => plan.range.record.key;
    let lastProgress = 0;
    const scan = async (session, list) => {
      let blocks = 0;
      for (const piece of list) {
        task.signal.throwIfAborted();
        current = piece;
        offset = Number(session.snapshot().length);
        m._kcw_break(session.ptr);
        for await (const block of this.featureBlocks(
          source,
          piece.record,
          piece.start,
          piece.end,
          piece.strand,
          task,
        )) {
          const before = performance.now();
          session.feed(block, task.timings);
          task.timings.compute_ms =
            (task.timings.compute_ms || 0) + performance.now() - before;
          if (performance.now() - lastProgress > 100) {
            task.progress({
              phase:
                session === job
                  ? "Computing feature-strand intervals"
                  : "Preparing oriented composition",
              record: recordName(),
              done: Number(session.snapshot().length),
              total: session.c.end,
              unit: "streamed bases",
            });
            lastProgress = performance.now();
          }
          if (session === job && onBlock) await onBlock();
          task.signal.throwIfAborted();
          if (
            ++blocks % 32 === 0 ||
            (block.length ?? block.bytes?.length) >= E.CHUNK
          )
            await E.tick();
        }
      }
    };
    try {
      job = new E.Session(
        this,
        {
          start: 0,
          end: total,
          k: config.k,
          strand: 0,
          words: config.words,
          query: config.query,
          bothStrands: c.module.search.bothStrands,
          memoryBytes: c.memoryMiB * 1048576,
          onMatch: onMatch
            ? (a, b, o) => {
                const x = Number(a) - offset,
                  y = Number(b) - offset,
                  reverse = current.strand === "-";
                onMatch({
                  record: current.record,
                  start: String(reverse ? current.end - y : current.start + x),
                  end: String(reverse ? current.end - x : current.start + y),
                  orientation: reverse ? -o : o,
                  feature_orientation: current.strand,
                  relative_orientation: o,
                });
              }
            : null,
        },
        null,
      );
      await scan(job, pieces);
      job.finish(task.timings);
      const compPieces = [];
      for (const strand of ["+", "-"])
        for (const [a, b] of plan.groups[strand])
          compPieces.push({
            record: plan.range.record.key,
            start: a,
            end: b,
            strand,
          });
      composition = new E.Session(
        this,
        {
          start: 0,
          end: compPieces.reduce((v, p) => v + p.end - p.start, 0),
          k: 0,
          strand: 0,
          words: [],
          memoryBytes: c.memoryMiB * 1048576,
        },
        null,
      );
      await scan(composition, compPieces);
      const comp = composition.finish(task.timings);
      task.progress({
        phase: "Preparing reference denominators",
        record: recordName(),
      });
      const { range } = plan;
      known = KmeromicsAdapter.prepareMask(
        m,
        E.subtract([[range.start, range.end]], plan.unknown),
        { memoryLimit: 32 * 1048576 },
      );
      denominator = new E.Session(
        this,
        {
          start: range.start,
          end: range.end,
          k: config.k,
          strand: 0,
          words: config.k ? [0] : [],
          query: config.query,
          bothStrands: false,
          memoryBytes: c.memoryMiB * 1048576,
        },
        known,
      );
      for await (const block of source.chunks(
        range.record.key,
        range.start,
        range.end,
        task.signal,
        task,
      )) {
        denominator.feed(block, task.timings);
        task.signal.throwIfAborted();
        await E.tick();
      }
      const denom = denominator.finish(task.timings),
        stats = job.snapshot();
      Object.assign(stats, {
        start: String(range.start),
        end: String(range.end),
        length: denom.length,
        selected: comp.selected,
        canonical: comp.canonical,
        ambiguous: comp.ambiguous,
        bases: comp.bases,
        source_canonical: denom.source_canonical,
        source_ambiguous: denom.source_ambiguous,
        source_starts: denom.selected_starts,
        source_query_starts: denom.selected_query_starts,
      });
      for (let i = 0; i < keys.length; i++)
        m.HEAPU64[job.statsPtr / 8 + i] = BigInt(
          i >= 8 && i < 12 ? stats.bases[i - 8] : stats[keys[i]],
        );
      return { job, stats };
    } catch (error) {
      job?.free();
      throw error;
    } finally {
      composition?.free();
      denominator?.free();
      known?.free();
    }
  };
  E.Engine.prototype.featureFasta = async function (
    source,
    c,
    ranges,
    task,
    write,
  ) {
    for (const range of ranges) {
      const plan = await this.featurePlan(source, c, range, task);
      for (const object of plan.objects)
        for (const [a, b] of E.intersect(
          object.segments,
          plan.groups[object.strand],
        )) {
          await write(
            `>${range.record.id}:${a}-${b} feature_id=${encodeURIComponent(object.scientificId || object.id)} orientation=${object.strand} coordinates=0-based-half-open assembly=${range.record.assembly} fingerprint=${source.fingerprint} population=independent-feature-segments\n`,
          );
          let pending = "";
          for await (const block of this.featureBlocks(
            source,
            range.record.key,
            a,
            b,
            object.strand,
            task,
          )) {
            const text = block.bytes
              ? decoder.decode(block.bytes)
              : KmeromicsAdapter.withTwoBit(
                  this.m,
                  block,
                  2 * 1048576,
                  (p, n) => decoder.decode(this.m.HEAPU8.subarray(p, p + n)),
                );
            pending += text;
            while (pending.length >= 80) {
              await write(pending.slice(0, 80) + "\n");
              pending = pending.slice(80);
            }
            task.signal.throwIfAborted();
            await E.tick();
          }
          if (pending) await write(pending + "\n");
        }
    }
  };
  E.Engine.prototype.featureRun = async function (c, type, task) {
    await this.module();
    const source = this.source(c.sourceId);
    E.assert(
      c.sourceFingerprint === source.fingerprint,
      "Source fingerprint changed; update research context",
    );
    const key = E.signature(c, type),
      cached = [...this.results.values()].find(
        (r) => r.type === type && r.key === key,
      );
    if (cached) return this.summary(cached, true);
    const ranges = this.ranges(source, c),
      windowed = type === "distribution" || type === "search",
      config = {
        k: type === "overview" || type === "search" ? 0 : c.k,
        words:
          type === "mask"
            ? [0]
            : ["distribution", "element-union"].includes(type)
              ? this.wordCodes(c)
              : [],
        query: type === "search" ? c.module.search.query : null,
      };
    E.featureCategories(this, source, c.expression);
    if (windowed)
      E.assert(
        Number.isSafeInteger(c.window) &&
          c.window > 0 &&
          Number.isSafeInteger(c.step) &&
          c.step > 0,
        "Positive integer window and step required",
      );
    const windows = windowed
      ? ranges.reduce((n, r) => n + Math.ceil((r.end - r.start) / c.step), 0)
      : 0;
    E.assert(
      windows <= 10000,
      "Feature-strand windows are bounded to 10,000; increase window/step",
    );
    const admission = E.admit(
      { ...c, ...config, window: 0 },
      this.sourceAllocation() +
        this.maskCacheBytes +
        windows * (320 + config.words.length * 192),
      !windowed && ranges.length > 1,
    );
    this.evict(admission.bytes, c.memoryMiB * 1048576);
    const result = {
      id: "r" + ++this.serial,
      type,
      key,
      sourceId: source.id,
      source,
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
      memory: 0,
      featurePlans: [],
    };
    result.metadata.feature_strand = {
      population: "orientation-resolved genomic union",
      coordinates: "original reference, zero-based half-open",
      boundary_policy:
        "eligible start intervals derived independently before union; Core break between streams",
      composition:
        "unique oriented reference positions; opposing-strand overlaps excluded",
      diagnostics: [],
    };
    try {
      for (const range of ranges) {
        task.signal.throwIfAborted();
        task.progress({
          phase: "Preparing feature orientations",
          record: range.record.key,
        });
        const plan = await this.featurePlan(source, c, range, task);
        const planBytes =
          plan.objects.length * 512 +
          (plan.segments["+"].length +
            plan.segments["-"].length +
            plan.unknown.length) *
            32;
        E.assert(
          result.featurePlans.reduce((n, p) => n + p.objects.length * 512, 0) +
            planBytes <
            32 * 1048576,
          "Feature orientation plan exceeds 32 MiB metadata allowance; narrow the range/category",
        );
        result.featurePlans.push(plan);
        result.metadata.feature_strand.diagnostics.push({
          record: range.record.key,
          ...plan.diagnostics,
        });
        const hit = (entry) => {
          result.matchTotal = String(BigInt(result.matchTotal) + 1n);
          if (result.matches.length < 1000) result.matches.push(entry);
        };
        const { job, stats } = await this.featureCalculate(
          source,
          c,
          plan,
          config,
          task,
          type === "search" ? hit : null,
        );
        result.records.push({
          record: range.record.key,
          stats,
          match_count: String(
            BigInt(stats.matches_forward) + BigInt(stats.matches_reverse),
          ),
        });
        result.masks.push({
          record: range.record.key,
          source_length: range.end - range.start,
          selected_length: Number(stats.selected),
          coverage_percent:
            range.end > range.start
              ? (100 * Number(stats.selected)) / (range.end - range.start)
              : null,
          continuous_intervals: E.union([
            ...plan.groups["+"],
            ...plan.groups["-"],
          ]).length,
          eligible_starts: stats.selected_starts,
          eligibility_k: config.k || null,
          query_eligible_starts: config.query
            ? stats.selected_query_starts
            : null,
          expression: c.expression,
          partial: !!plan.unknown.length,
          annotation_available: !plan.unknown.length,
          unknown_length: length(plan.unknown),
          unknown_intervals: plan.unknown,
        });
        if (!windowed) {
          if (!result.session) result.session = job;
          else {
            try {
              await this.merge(result.session, job, task);
            } finally {
              job.free();
            }
          }
          result.countsSize = result.session.size;
        } else {
          job.free();
          for (let a = range.start; a < range.end; a += c.step) {
            const b = Math.min(range.end, a + c.window),
              sub = {
                ...plan,
                range: { ...range, start: a, end: b },
                groups: {
                  "+": E.intersect(plan.groups["+"], [[a, b]]),
                  "-": E.intersect(plan.groups["-"], [[a, b]]),
                },
                segments: {
                  "+": E.intersect(plan.segments["+"], [[a, b]]),
                  "-": E.intersect(plan.segments["-"], [[a, b]]),
                },
                unknown: E.intersect(plan.unknown, [[a, b]]),
              };
            const { job: wjob, stats: wstats } = await this.featureCalculate(
              source,
              c,
              sub,
              config,
              task,
            );
            try {
              const rows = config.query
                ? [
                    {
                      word: config.query,
                      count: String(
                        BigInt(wstats.matches_forward) +
                          BigInt(wstats.matches_reverse),
                      ),
                      ...this.queryMetrics(
                        BigInt(wstats.matches_forward) +
                          BigInt(wstats.matches_reverse),
                        c,
                        wstats,
                      ),
                    },
                  ]
                : config.words.map((code, i) => {
                    const count = this.m.HEAPU64[wjob.countsPtr / 8 + i];
                    return {
                      word: E.word(code, c.k),
                      code,
                      count: String(count),
                      ...this.values(count, code, c.k, 0, wjob.statsPtr),
                    };
                  });
              result.windows.push({
                record: range.record.key,
                start: a,
                end: b,
                stats: wstats,
                rows,
                low_support:
                  Number(
                    config.query
                      ? wstats.selected_query_starts
                      : wstats.selected_starts,
                  ) < 100,
              });
              result.windowCount++;
            } finally {
              wjob.free();
            }
            task.progress({
              phase: "Computing feature-strand windows",
              record: range.record.key,
              done: result.windowCount,
              total: windows,
            });
          }
        }
      }
      result.metadata.annotation_quality = {
        partial: result.masks.some((m) => m.partial),
        masks: result.masks,
      };
      result.metadata.timings.total_ms = performance.now() - task.started;
      result.memory =
        (result.session?.memory || 0) +
        result.windows.length * (320 + config.words.length * 192) +
        JSON.stringify(result.metadata.feature_strand).length * 2 +
        result.featurePlans.reduce((n, p) => n + p.objects.length * 512, 0);
      result.metricStats = result.session?.snapshot() || null;
      result.metadata.retained_bytes = result.memory;
      this.results.set(result.id, result);
      this.resultBytes += result.memory;
      return this.summary(result, false);
    } catch (error) {
      result.session?.free();
      throw error;
    }
  };
})(Explorer);
