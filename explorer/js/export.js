/* Backpressured exports: at most one outstanding chunk, no whole-genome string. */
"use strict";
((E) => {
  const escape = (s, sep) => {
    s = typeof s === "object" ? JSON.stringify(s) : String(s ?? "");
    return sep === ","
      ? '"' + s.replaceAll('"', '""') + '"'
      : s.replace(/[\t\r\n]/g, " ");
  };
  E.Engine.prototype.export = async function (args, task) {
    const r = args.id ? this.result(args.id) : null,
      format = args.format || "tsv",
      kind = args.kind || (r?.type === "spectrum" ? "spectrum" : r?.type),
      initialMetadata = r
        ? {
            ...r.metadata,
            context: {
              ...r.metadata.context,
              normalization:
                args.normalization || r.metadata.context.normalization,
            },
          }
        : {
            application_version: E.VERSION,
            core_version: E.CORE,
            context: args.context,
          },
      encoder = new TextEncoder();
    let metadata = initialMetadata,
      pending = "",
      bytes = 0,
      rows = 0;
    const send = async (text) => {
      task.signal.throwIfAborted();
      bytes += encoder.encode(text).length;
      postMessage({ type: "exportChunk", id: task.id, chunk: text });
      await new Promise((resolve, reject) => {
        globalThis.__exportAcks ??= new Map();
        const done = () => {
            task.signal.removeEventListener("abort", abort);
            __exportAcks.delete(task.id);
            resolve();
          },
          abort = () => {
            __exportAcks.delete(task.id);
            reject(task.signal.reason || Error("Cancelled"));
          };
        __exportAcks.set(task.id, done);
        task.signal.addEventListener("abort", abort, { once: true });
      });
    };
    const write = async (text) => {
      pending += text;
      if (pending.length >= 65536) {
        await send(pending);
        pending = "";
      }
    };
    if (kind === "sample-spectrum") {
      metadata = E.liveSpectrum(args.token).metadata;
      await write(
        "# metadata=" + JSON.stringify(metadata) + "\nkmer\tcount\tfrequency\n",
      );
      for (let offset = 0; offset < metadata.possible; offset += 256) {
        const batch = E.samplePage({ token: args.token, offset, limit: 256 });
        await write(
          batch
            .map(([word, n, f]) => word + "\t" + n + "\t" + (f ?? "NA") + "\n")
            .join(""),
        );
        rows += batch.length;
        if (!(offset % 65536)) {
          task.progress({
            phase: "Exporting spectrum",
            unit: "words",
            done: rows,
            total: metadata.possible,
          });
          await E.tick();
          task.signal.throwIfAborted();
        }
      }
      if (pending) await send(pending);
      return { rows, bytes, metadata, format, complete: true };
    } else if (kind === "annotation-quality") {
      const source = this.source(args.sourceId),
        report = (
          source.localMeta?.annotationReports ||
          source.annotationReports ||
          []
        ).find((r) => r.id === args.reportId);
      E.assert(report, "Annotation quality report not found");
      const { pages, ...summary } = report,
        fields = [
          "code",
          "message",
          "severity",
          "identifier",
          "category",
          "reference",
          "start",
          "end",
          "strand",
          "parents",
          "line",
          "raw_record",
          "decision",
          "impact",
        ];
      metadata = {
        ...initialMetadata,
        source_fingerprint: source.fingerprint,
        reference_fingerprint: source.referenceFingerprint,
        assembly: source.assembly,
        coordinates:
          "zero-based half-open; raw_record preserves original format",
        report: summary,
      };
      if (format === "json")
        await write('{"metadata":' + JSON.stringify(metadata) + ',"issues":[');
      else
        await write(
          "# metadata=" +
            JSON.stringify(metadata) +
            "\n" +
            fields.join("\t") +
            "\n",
        );
      for (const page of pages) {
        const entries =
          page.rows ||
          E.annotationDictUnpack(await E.annotationRead(source, page));
        for (const entry of entries) {
          if (format === "json")
            await write((rows ? "," : "") + JSON.stringify(entry));
          else
            await write(
              fields.map((k) => escape(entry[k], "\t")).join("\t") + "\n",
            );
          rows++;
        }
        await E.tick();
      }
      if (format === "json") await write("]}");
      if (pending) await send(pending);
      return { rows, bytes, metadata };
    }
    if (format === "fasta") {
      const c = args.context || r.metadata.context,
        source = this.source(c.sourceId),
        ranges = this.ranges(source, c);
      metadata = this.metadata(source, c, "sequence", ranges, task);
      await this.module();
      if (c.strand === 4) {
        metadata.feature_strand = {
          population:
            "Independent original feature segments, overlaps repeated; distinct from genomic-union tables",
          orientation: "Annotation 5′→3′",
          junctions: "Each segment is a separate FASTA record",
        };
        await this.featureFasta(source, c, ranges, task, write);
        if (pending) await send(pending);
        return { rows, bytes, metadata };
      }
      for (const range of ranges) {
        const selected = await this.mask(source, c, range, task);
        for (const [a, b] of selected.spans) {
          await write(
            `>${source.id}|${range.record.id}:${a}-${b} coordinates=0-based-half-open assembly=${range.record.assembly} core=${E.CORE} fingerprint=${source.fingerprint} orientation=${c.strand === 1 ? "-" : "+"}\n`,
          );
          let carry = "";
          async function consume(text) {
            text = carry + text;
            let at = 0;
            while (at + 80 <= text.length) {
              await write(text.slice(at, at + 80) + "\n");
              at += 80;
            }
            carry = text.slice(at);
          }
          const decode = (block) =>
            block.bytes
              ? new TextDecoder().decode(block.bytes)
              : KmeromicsAdapter.withTwoBit(
                  this.m,
                  block,
                  2 * 1048576,
                  (p, n) =>
                    new TextDecoder().decode(this.m.HEAPU8.subarray(p, p + n)),
                );
          if (c.strand === 1) {
            for (let end = b; end > a; ) {
              const start = Math.max(a, end - E.CHUNK);
              let seq = "";
              for await (const block of source.chunks(
                range.record.key,
                start,
                end,
                task.signal,
              ))
                seq += decode(block);
              await consume(GenomeSequence.reverseComplement(seq));
              end = start;
              await E.tick();
            }
          } else
            for await (const block of source.chunks(
              range.record.key,
              a,
              b,
              task.signal,
            )) {
              await consume(decode(block));
              await E.tick();
              task.signal.throwIfAborted();
            }
          if (carry) await write(carry + "\n");
          rows++;
        }
        if (selected.ephemeral) selected.handle?.free();
      }
    } else {
      let fields;
      if (kind === "spectrum" || kind === "element-union")
        fields = [
          "word",
          "reverse_complement",
          "count",
          "reverse_count",
          "frequency_selected",
          "contribution_source",
          "per_kb_selected",
          "iid_probability",
          "observed_expected",
        ];
      else if (kind === "search")
        fields =
          format === "bed"
            ? ["chromosome", "start", "end", "name", "score", "strand"]
            : [
                "record",
                "start",
                "end",
                "orientation",
                ...(r.metadata.feature_strand
                  ? ["feature_orientation", "relative_orientation"]
                  : []),
              ];
      else if (kind === "distribution")
        fields = [
          "record",
          "start",
          "end",
          "word",
          "count",
          "source_length",
          "selected_length",
          "canonical_bp",
          "source_starts",
          "selected_starts",
          "frequency_selected",
          "contribution_source",
          "per_kb_selected",
          "iid_probability",
          "observed_expected",
          "low_support",
        ];
      else if (kind === "elements")
        fields = [
          "id",
          "record",
          "start",
          "end",
          "original_segment_bp",
          "analyzed_length",
          "word",
          "count",
          "source_starts",
          "selected_starts",
          "frequency_selected",
          "contribution_source",
          "per_kb_selected",
          "iid_probability",
          "observed_expected",
        ];
      else if (kind === "comparison")
        fields = [
          "word",
          "population",
          "count",
          "frequency_selected",
          "observed_expected",
          "source_starts",
          "selected_starts",
        ];
      else throw Error("No tabular export for this result");
      if (kind === "comparison")
        metadata = {
          ...metadata,
          populations: args.ids.map((id) => this.result(id).metadata),
          comparison_timings:
            this.lastComparisonTiming?.ids.join("|") === args.ids.join("|")
              ? this.lastComparisonTiming
              : null,
        };
      const sep = format === "csv" ? "," : "\t",
        json = format === "json";
      if (json)
        await write('{"metadata":' + JSON.stringify(metadata) + ',"rows":[');
      else {
        if (format !== "csv")
          await write("# metadata=" + JSON.stringify(metadata) + "\n");
        await write((format === "bed" ? "# " : "") + fields.join(sep) + "\n");
      }
      async function row(object) {
        if (json) await write((rows ? "," : "") + JSON.stringify(object));
        else
          await write(
            fields
              .map((k) =>
                escape(
                  object[k] === null || object[k] === undefined
                    ? "NA"
                    : object[k],
                  sep,
                ),
              )
              .join(sep) + "\n",
          );
        rows++;
      }
      if (kind === "spectrum") {
        for (let code = 0; code < r.countsSize; code++) {
          if (
            r.metadata.context.strand === 2 &&
            code > E.rcCode(code, r.metadata.context.k)
          )
            continue;
          await row(this.row(r, code, r.metadata.context.normalization));
          if (code % 4096 === 0) {
            task.progress({
              phase: "Streaming spectrum export",
              done: code,
              total: r.countsSize,
            });
            await E.tick();
            task.signal.throwIfAborted();
          }
        }
      } else if (kind === "element-union") {
        for (let i = 0; i < r.words.length; i++) {
          const code = r.words[i],
            count = this.m.HEAPU64[r.session.countsPtr / 8 + i];
          await row({
            word: E.word(code, r.metadata.context.k),
            reverse_complement: E.rc(E.word(code, r.metadata.context.k)),
            count: String(count),
            reverse_count: null,
            ...this.values(
              count,
              code,
              r.metadata.context.k,
              r.metadata.context.strand,
              r.session.statsPtr,
            ),
          });
        }
      } else if (kind === "distribution") {
        for (const w of r.windows)
          for (const v of w.rows)
            await row({
              record: w.record,
              start: w.start,
              end: w.end,
              ...v,
              source_length: w.stats.length,
              selected_length: w.stats.selected,
              canonical_bp: w.stats.canonical,
              source_starts:
                r.type === "search"
                  ? w.stats.source_query_starts
                  : w.stats.source_starts,
              selected_starts:
                r.type === "search"
                  ? w.stats.selected_query_starts
                  : w.stats.selected_starts,
              low_support: w.low_support,
            });
      } else if (kind === "elements") {
        for (const e of r.rows)
          for (const v of e.rows)
            await row({
              ...e,
              ...v,
              source_starts: e.stats.source_starts,
              selected_starts: e.stats.selected_starts,
            });
      } else if (kind === "search") {
        const c = r.metadata.context,
          source = this.source(c.sourceId),
          ranges = this.ranges(source, c);
        if (c.strand === 4) {
          for (const plan of r.featurePlans) {
            let queue = [];
            const flush = async () => {
              for (const hit of queue) {
                if (format === "bed")
                  await row({
                    chromosome: source.records.find((x) => x.key === hit.record)
                      .id,
                    start: hit.start,
                    end: hit.end,
                    name: c.module.search.query,
                    score: 0,
                    strand:
                      hit.orientation === -1
                        ? "-"
                        : hit.orientation === 0
                          ? "."
                          : "+",
                  });
                else await row(hit);
              }
              queue = [];
            };
            const { job } = await this.featureCalculate(
              source,
              c,
              plan,
              { k: 0, words: [], query: c.module.search.query },
              task,
              (hit) => queue.push(hit),
              flush,
            );
            job.free();
            await flush();
          }
        } else
          for (const range of ranges) {
            const mask = await this.mask(source, c, range, task);
            let queue = [];
            const query = c.module.search.query;
            const job = new E.Session(
              this,
              {
                start: range.start,
                end: range.end,
                k: 0,
                strand: 0,
                query,
                bothStrands: c.module.search.bothStrands,
                memoryBytes: c.memoryMiB * 1048576,
                onMatch: (a, b, o) =>
                  queue.push({
                    record: range.record.key,
                    start: String(a),
                    end: String(b),
                    orientation: o,
                  }),
              },
              mask.handle,
            );
            try {
              for await (const block of source.chunks(
                range.record.key,
                range.start,
                range.end,
                task.signal,
              )) {
                job.feed(block);
                for (const hit of queue) {
                  if (format === "bed")
                    await row({
                      chromosome: range.record.id,
                      start: hit.start,
                      end: hit.end,
                      name: query,
                      score: 0,
                      strand:
                        hit.orientation === -1
                          ? "-"
                          : hit.orientation === 0
                            ? "."
                            : "+",
                    });
                  else await row(hit);
                }
                queue = [];
                await E.tick();
                task.signal.throwIfAborted();
              }
              job.finish();
            } finally {
              job.free();
              if (mask.ephemeral) mask.handle?.free();
            }
          }
      } else if (kind === "comparison") {
        const populations = args.ids.map((id) => this.result(id));
        for (let code = 0; code < populations[0].countsSize; code++) {
          if (
            populations[0].metadata.context.strand === 2 &&
            code > E.rcCode(code, populations[0].metadata.context.k)
          )
            continue;
          for (const p of populations) {
            const v = this.row(p, code, "frequency_selected");
            await row({
              ...v,
              population: p.id,
              source_starts: p.metricStats.source_starts,
              selected_starts: p.metricStats.selected_starts,
            });
          }
          if (code % 4096 === 0) {
            await E.tick();
            task.signal.throwIfAborted();
          }
        }
      }
      if (json) await write("]}\n");
    }
    if (pending) await send(pending);
    return { bytes, rows, metadata, format, complete: true };
  };
})(Explorer);
