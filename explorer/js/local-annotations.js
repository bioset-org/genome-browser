/* Bounded chromosome staging; existing annotation identity/reconstruction reducer. */
"use strict";
((E) => {
  const utf8 = new TextEncoder(),
    decoder = new TextDecoder();
  const dictPack = (value) => {
    const strings = [],
      ids = new Map();
    const visit = (v) => {
      if (typeof v === "string") {
        if (!ids.has(v)) {
          ids.set(v, strings.length);
          strings.push(v);
        }
        return { $: ids.get(v) };
      }
      if (Array.isArray(v)) return v.map(visit);
      if (v && typeof v === "object")
        return Object.fromEntries(
          Object.entries(v).map(([k, x]) => [k, visit(x)]),
        );
      return v;
    };
    return utf8.encode(JSON.stringify({ strings, data: visit(value) }));
  };
  const dictUnpack = (bytes) => {
    const { strings, data } = JSON.parse(decoder.decode(bytes));
    const visit = (v) => {
      if (Array.isArray(v)) return v.map(visit);
      if (v && typeof v === "object") {
        if (Object.keys(v).length === 1 && Number.isInteger(v.$))
          return strings[v.$];
        return Object.fromEntries(
          Object.entries(v).map(([k, x]) => [k, visit(x)]),
        );
      }
      return v;
    };
    return visit(data);
  };
  E.annotationDictPack = dictPack;
  E.annotationDictUnpack = dictUnpack;
  const compressed = async (bytes) =>
    globalThis.CompressionStream
      ? new Uint8Array(
          await new Response(
            new Blob([bytes])
              .stream()
              .pipeThrough(new CompressionStream("gzip")),
          ).arrayBuffer(),
        )
      : bytes;
  const expanded = async (bytes, gzip) =>
    gzip
      ? new Uint8Array(
          await new Response(
            new Blob([bytes])
              .stream()
              .pipeThrough(new DecompressionStream("gzip")),
          ).arrayBuffer(),
        )
      : bytes;
  E.annotationRead = async (source, row) =>
    expanded(
      await source.lib.checked(source.localId, row, source.localMeta.backend),
      row.gzip,
    );
  E.importLocalAnnotations = async (source, files, options, task) =>
    source.lib.atomic(async () => {
      E.assert(files.length, "Choose annotation files");
      const lib = source.lib,
        id = "a_" + crypto.randomUUID().replaceAll("-", ""),
        stage = {
          id,
          status: "staging",
          backend: lib.backend,
          owner: source.localId,
        };
      await lib.save(stage);
      const started = performance.now(),
        timings = {},
        generated = [],
        descriptors = [],
        categories = new Map(source.categories),
        shards = [],
        attributeGroups = {};
      let stored = 0,
        peakEstimate = 0,
        stageBytes = 0,
        peakStage = 0,
        peakCombined = 0;
      const stagedSizes = new Map();
      const save = async (path, data, kind, extra = {}) => {
        if (kind !== "annotation_issues") task.signal.throwIfAborted();
        const bytes = await compressed(data),
          row = {
            path,
            container: id,
            backend: lib.backend,
            bytes: bytes.length,
            sha256: E.localDigest(bytes),
            kind,
            gzip: !!globalThis.CompressionStream,
            ...extra,
          };
        await lib.put(id, path, bytes);
        generated.push(row);
        stored += bytes.length;
        peakCombined = Math.max(peakCombined, stageBytes + stored);
        return row;
      };
      const quality = new E.AnnotationReport(source, options.mode, save);
      try {
        for (let fi = 0; fi < files.length; fi++) {
          quality.currentFile = { index: fi, name: files[fi].name };
          const file = files[fi],
            format = file.name
              .replace(/\.gz$/i, "")
              .match(/\.(gff3?|gtf|bed|out)$/i)?.[1]
              ?.toLowerCase();
          E.assert(format, "Use GFF3, GTF, BED or RepeatMasker .out");
          const beforeDecoded = timings.decoded_bytes || 0,
            partition = new Map(),
            fileCategoryIds = new Set(),
            declaredScope = new Set(),
            declaredRanges = new Map(),
            hash = new E.SHA256(),
            records = new Map(source.records.map((r) => [r.id, r])),
            circular = new Set();
          let lines = 0,
            decoded = 0,
            embedded = false,
            features = 0;
          // Batches live on disk, so arbitrarily interleaved chromosome order is safe.
          let buffers = new Map(),
            bufferBytes = 0,
            ordinal = 0;
          const flush = async () => {
            for (const [key, list] of buffers) {
              const path = `stage/${fi}-${ordinal++}.txt`;
              const size = await lib.put(id, path, list.join("\n") + "\n");
              stagedSizes.set(path, size);
              stageBytes += size;
              peakStage = Math.max(peakStage, stageBytes);
              peakCombined = Math.max(peakCombined, stageBytes + stored);
              if (!partition.has(key)) partition.set(key, []);
              partition.get(key).push(path);
            }
            buffers = new Map();
            bufferBytes = 0;
          };
          for await (const line of E.lines(file, task.signal, hash, {
            metrics: timings,
            progress: task.progress,
          })) {
            task.signal.throwIfAborted();
            lines++;
            decoded += utf8.encode(line).length + 1;
            if (line.startsWith("##sequence-region ")) {
              const [, name, start, end] = line.trim().split(/\s+/);
              const rid = (options.aliases || {})[name] || name,
                r = records.get(rid);
              if (
                !(
                  r &&
                  Number.isSafeInteger(Number(start)) &&
                  Number.isSafeInteger(Number(end)) &&
                  Number(start) >= 1 &&
                  Number(end) <= r.length &&
                  Number(start) <= Number(end)
                )
              ) {
                await quality.issue({
                  code: "INVALID_SEQUENCE_REGION",
                  message: "Invalid sequence-region declaration",
                  line: lines,
                  reference: name,
                  category: "unknown",
                  raw_record: line,
                  severity: "error",
                  decision: "scope marked unknown",
                  impact: "Annotation completeness cannot be established",
                });
                quality.summary.directive_errors =
                  (quality.summary.directive_errors || 0) + 1;
                quality.unknown({
                  record: r?.key || null,
                  categories: ["unknown"],
                  spans: null,
                  reason: "Invalid source scope declaration",
                });
                if (options.mode === "strict")
                  throw Error("INVALID_SEQUENCE_REGION at line " + lines);
                continue;
              }
              declaredScope.add(r.key);
              declaredRanges.set(
                r.key,
                E.union([
                  ...(declaredRanges.get(r.key) || []),
                  [Number(start) - 1, Number(end)],
                ]),
              );
            }
            if (line === "##FASTA") {
              embedded = true;
              continue;
            }
            if (
              embedded ||
              !line.trim() ||
              line.startsWith("#") ||
              /^(track|browser)\s/.test(line)
            )
              continue;
            const columns =
              format === "out" ? line.trim().split(/\s+/) : line.split("\t");
            if (format === "out" && !/^\d+$/.test(columns[0])) continue;
            features++;
            const original = columns[format === "out" ? 4 : 0],
              key = (options.aliases || {})[original] || original;
            quality.summary.read_records++;
            if (!records.has(key)) {
              const row = E.inspectAnnotation(
                line,
                lines,
                E.annotationFormat(file.name),
                records,
                options,
              );
              await quality.issue({
                code: "UNKNOWN_REFERENCE",
                message: "Reference identifier is absent from FASTA",
                severity: "error",
                decision: "quarantined",
                impact: "Category completeness is unknown",
                ...row,
                identifier: row?.rawId,
                raw_record: line,
              });
              quality.summary.excluded_records++;
              quality.summary.problematic_records++;
              quality.unknown({
                record: null,
                categories: [row?.category || "unknown"],
                spans: null,
                reason: "Unmapped reference in annotation source",
              });
              if (options.mode === "strict")
                throw Error(
                  "UNKNOWN_REFERENCE at line " + lines + ": " + original,
                );
              continue;
            }
            if (
              ["gff", "gff3"].includes(format) &&
              columns[2] === "region" &&
              /(?:^|;)Is_circular=true(?:;|$)/.test(columns[8])
            )
              circular.add(key);
            if (!buffers.has(key)) buffers.set(key, []);
            buffers.get(key).push("#@original-line=" + lines + "\n" + line);
            bufferBytes += line.length * 2;
            if (bufferBytes >= 256 * 1024) {
              await flush();
              task.progress({
                phase: "Reading / parsing annotation to chromosome staging",
                bytes: decoded,
                record: key,
              });
              await E.tick();
            }
          }
          await flush();
          const sha = hash.digest();
          quality.currentFile.sha256 = sha;
          quality.summary.files.push({ ...quality.currentFile });
          E.assert(
            ![...source.annotationFiles, ...descriptors].some(
              (x) => x.sha256 === sha,
            ),
            "This annotation file is already imported",
          );
          let fileObjects = 0;
          for (const [recordId, paths] of partition) {
            task.signal.throwIfAborted();
            task.progress({
              phase: "Processing parent relationships / structural elements",
              record: recordId,
            });
            const staged = {
              name: file.name.replace(/\.gz$/i, ""),
              originalName: file.name,
              sourceSha: sha,
              size: file.size,
              stream() {
                let i = 0;
                return new ReadableStream({
                  async pull(c) {
                    if (i === paths.length) {
                      c.close();
                      return;
                    }
                    c.enqueue(
                      new Uint8Array(
                        await (await lib.get(id, paths[i++])).arrayBuffer(),
                      ),
                    );
                  },
                });
              },
            };
            const temp = new E.LocalSource(
              source.file,
              source.name,
              source.assembly,
            );
            temp.records = source.records;
            temp.referenceFingerprint = source.referenceFingerprint;
            let attrBatch = [],
              attrIndex = 0,
              attrBytes = 0;
            const attrRefs = [];
            const flushAttrs = async () => {
              if (!attrBatch.length) return;
              const row = await save(
                `attrs/${fi}-${source.records.findIndex((r) => r.id === recordId)}-${attrIndex++}.bin`,
                dictPack(attrBatch),
                "annotation_attributes",
              );
              attrRefs.push(row);
              attrBatch = [];
              attrBytes = 0;
            };
            const attributeStore = async (attrs, columns) => {
              const size = columns.reduce((n, s) => n + s.length * 2, 0);
              if (attrBatch.length && attrBytes + size > 512 * 1024)
                await flushAttrs();
              const ref = { file: attrIndex, row: attrBatch.length };
              attrBatch.push(columns);
              attrBytes += size;
              if (attrBatch.length >= 256 || attrBytes >= 512 * 1024)
                await flushAttrs();
              return {
                ...Object.fromEntries(
                  Object.entries(attrs)
                    .filter(([k]) =>
                      ["ID", "Parent", "gene_id", "transcript_id"].includes(k),
                    )
                    .map(([k, v]) => [k, decoder.decode(utf8.encode(v))]),
                ),
                localAttribute: ref,
              };
            };
            let group = [],
              batch = 0;
            const persistGroup = async () => {
              if (!group.length) return;
              const segments = group.flatMap((e) => e.segments),
                buffer = new ArrayBuffer(
                  8 + group.length * 24 + segments.length * 16,
                ),
                v = new DataView(buffer);
              v.setUint32(0, group.length, true);
              v.setUint32(4, segments.length, true);
              let off = 0;
              group.forEach((e, i) => {
                const at = 8 + i * 24;
                v.setFloat64(at, e.start, true);
                v.setFloat64(at + 8, e.end, true);
                v.setUint32(at + 16, off, true);
                v.setUint32(at + 20, e.segments.length, true);
                off += e.segments.length;
              });
              segments.forEach(([a, b], i) => {
                v.setFloat64(8 + group.length * 24 + i * 16, a, true);
                v.setFloat64(16 + group.length * 24 + i * 16, b, true);
              });
              const prefix = `ann/${fi}-${source.records.findIndex((r) => r.id === recordId)}-${batch++}`;
              const detail = await save(
                prefix + ".meta",
                dictPack(
                  group.map(
                    ({ start, end, segments, record, category, ...metadata }) =>
                      metadata,
                  ),
                ),
                "annotation_metadata",
              );
              const core = await save(
                prefix + ".core",
                new Uint8Array(buffer),
                "annotation_core",
                {
                  record: "user|" + recordId,
                  category: group[0].category,
                  minimum: Math.min(...group.map((e) => e.start)),
                  maximum: Math.max(...group.map((e) => e.end)),
                  detail,
                  attributeGroup: `${id}-${fi}-${source.records.findIndex((r) => r.id === recordId)}`,
                  format,
                },
              );
              shards.push(core);
              group = [];
            };
            const objectGroups = new Map();
            let objectCount = 0;
            const emitObject = async (e) => {
              objectCount++;
              const memberships = [e.category];
              if (e.category === "repeatmasker") {
                if (
                  ["DNA", "LINE", "SINE", "LTR", "RC", "Retroposon"].includes(
                    e.repeatClass,
                  )
                )
                  memberships.push("te");
                if (e.family)
                  memberships.push(
                    "family:" + e.id.split(":")[0] + ":" + e.family,
                  );
              }
              for (const category of memberships)
                if (!temp.categories.has(category))
                  temp.categories.set(category, {
                    id: category,
                    label: category,
                    kind: "annotation",
                  });
              if (e.category === "gene" && !temp.categories.has("intergenic"))
                temp.categories.set("intergenic", {
                  id: "intergenic",
                  label: "Intergenic (annotation-defined)",
                  kind: "derived",
                });
              if (!objectGroups.has(e.category))
                objectGroups.set(e.category, []);
              const rows = objectGroups.get(e.category);
              rows.push(e);
              if (rows.length >= 512) {
                group = rows;
                await persistGroup();
                objectGroups.set(e.category, []);
              }
            };
            const graph = new E.AnnotationGraph(records, options);
            const stagedRows = async function* (light = true) {
              let ordinal = 0;
              for await (const line of E.lines(staged, task.signal)) {
                if (line.startsWith("#@original-line=")) {
                  ordinal = Number(line.slice(16)) - 1;
                  continue;
                }
                ordinal++;
                const row = E.inspectAnnotation(
                  line,
                  ordinal,
                  E.annotationFormat(file.name),
                  records,
                  { ...options, circular, light },
                );
                if (row) yield { row, raw: line };
              }
            };
            for await (const { row } of stagedRows(false)) {
              graph.add(row);
              if (graph.rows.length % 2000 === 0) {
                task.progress({
                  phase: "Validating annotation identities",
                  record: recordId,
                  lines: graph.rows.length,
                  issues: quality.summary.issue_entries,
                });
                await E.tick();
              }
            }
            graph.finish();
            for (const item of graph.unknown) quality.unknown(item);
            for await (const { row, raw } of stagedRows()) {
              for (const issue of graph.decisions.get(row.line) || [])
                await quality.issue({ ...issue, raw_record: raw });
              if (graph.skip.has(row.line) && !graph.normalized.has(row.line)) {
                quality.summary.excluded_records++;
                quality.summary.problematic_records++;
                if (
                  (graph.decisions.get(row.line) || []).some(
                    (e) => e.code === "DEPENDENT_ELEMENT",
                  )
                )
                  quality.summary.affected_dependent_records++;
              } else if (!graph.skip.has(row.line))
                quality.summary.accepted_records++;
              if (graph.normalized.has(row.line))
                quality.summary.normalized_records++;
            }
            if (
              options.mode === "strict" &&
              [...graph.nodes.values()].some((n) => n.bad)
            ) {
              const first = [...graph.decisions.values()]
                .flat()
                .find((e) => e.severity === "error");
              throw Error(
                first.code +
                  " at line " +
                  first.line +
                  " (" +
                  first.reference +
                  ", " +
                  first.identifier +
                  "): " +
                  first.message,
              );
            }
            const clean = {
              ...staged,
              stream() {
                const iterator = stagedRows();
                return new ReadableStream({
                  async pull(controller) {
                    for (;;) {
                      const { value, done } = await iterator.next();
                      if (done) {
                        graph.rows.length = 0;
                        graph.nodes.clear();
                        graph.byLine.clear();
                        graph.duplicates.clear();
                        graph.decisions.clear();
                        controller.close();
                        return;
                      }
                      if (
                        graph.skip.has(value.row.line) ||
                        graph.special.has(value.row.line)
                      )
                        continue;
                      controller.enqueue(
                        utf8.encode(
                          "#@original-line=" +
                            value.row.line +
                            "\n" +
                            value.raw +
                            "\n",
                        ),
                      );
                      return;
                    }
                  },
                  cancel() {
                    return iterator.return();
                  },
                });
              },
            };
            const reduceStarted = performance.now();
            const result = await E.importAnnotations(
              temp,
              [clean],
              {
                ...options,
                annotationMiB: Math.min(128, options.annotationMiB || 128),
                attributeStore,
                emitObject,
                staged: true,
              },
              task.signal,
              task.progress,
            );
            for await (const { row, raw } of stagedRows())
              if (graph.special.has(row.line) && !graph.skip.has(row.line)) {
                const cols = raw.split("\t"),
                  attrs = await attributeStore(
                    format === "gtf"
                      ? E.gtfAttributes(cols[8])
                      : E.gffAttributes(cols[8]),
                    cols,
                  );
                E.addSpecialObject(
                  temp,
                  row,
                  attrs,
                  sha.slice(0, 16),
                  file.name,
                );
              }
            for (const e of temp.elements.values()) await emitObject(e);
            temp.elements.clear();
            for (const rows of objectGroups.values()) {
              group = rows;
              await persistGroup();
            }
            objectGroups.clear();
            result.elements = objectCount;
            quality.summary.formed_objects += result.elements;
            E.addTiming(
              timings,
              "annotation_reduce_ms",
              performance.now() - reduceStarted,
            );
            await flushAttrs();
            peakEstimate = Math.max(
              peakEstimate,
              result.estimated_parsed_workspace_bytes || result.residentBytes,
            );
            fileObjects += result.elements;
            for (const c of temp.categories.values()) {
              const { elements, ...info } = c;
              fileCategoryIds.add(c.id);
              categories.set(c.id, {
                ...info,
                availableRecords: categories.get(c.id)?.availableRecords || [],
                availableRanges: categories.get(c.id)?.availableRanges || {},
              });
            }
            attributeGroups[
              `${id}-${fi}-${source.records.findIndex((r) => r.id === recordId)}`
            ] = attrRefs;
            // Local attribute references use the finalized shared file list, never copies of text.
            temp.elements.clear();
            temp.categories.clear();
            for (const path of paths) {
              stageBytes -= stagedSizes.get(path) || 0;
              stagedSizes.delete(path);
              if (lib.backend === "opfs")
                await (await lib.root.getDirectoryHandle(id))
                  .getDirectoryHandle("stage")
                  .then((d) => d.removeEntry(path.split("/").at(-1)));
              else {
                const tx = lib.db.transaction("files", "readwrite");
                tx.objectStore("files").delete(id + "/" + path);
              }
            }
          }
          if (format === "bed" && !partition.size) {
            const cat = options.bedCategory || "intervals";
            categories.set(cat, {
              id: cat,
              label: cat,
              kind: "annotation",
              provenance: "Explicit empty BED annotation",
              availableRecords: source.records.map((r) => r.key),
            });
          }
          const scope = [
            ...new Set([
              ...declaredScope,
              ...[...partition.keys()].map((id) => records.get(id).key),
            ]),
          ];
          for (const id of fileCategoryIds) {
            const c = categories.get(id);
            c.availableRecords = [
              ...new Set([...c.availableRecords, ...scope]),
            ];
            c.availableRanges ||= {};
            for (const key of scope)
              c.availableRanges[key] = E.union([
                ...(c.availableRanges[key] || []),
                ...(declaredRanges.get(key) || [
                  [0, source.records.find((r) => r.key === key).length],
                ]),
              ]);
          }
          descriptors.push({
            name: file.name,
            format:
              format === "out"
                ? "repeatmasker"
                : format === "gff"
                  ? "gff3"
                  : format,
            sha256: sha,
            bytes: file.size,
            decoded_bytes: (timings.decoded_bytes || 0) - beforeDecoded,
            lines,
            feature_records: features,
            scope_records: scope,
            scope_ranges: Object.fromEntries(
              scope.map((key) => [
                key,
                declaredRanges.get(key) || [
                  [0, source.records.find((r) => r.key === key).length],
                ],
              ]),
            ),
            objects: fileObjects,
            import_options: {
              aliases: options.aliases || {},
              bedCategory: options.bedCategory || "intervals",
              coordinate_policy:
                "GFF/GTF/RepeatMasker 1-based inclusive to zero-based half-open; BED unchanged",
              identity_policy_version: 1,
            },
          });
        }
        task.signal.throwIfAborted();
        task.progress({ phase: "Saving annotation catalog" });
        const next = structuredClone(source.localMeta);
        const report = await quality.finalize();
        report.published = true;
        next.annotationReports = [...(next.annotationReports || []), report];
        next.files.push(...generated);
        next.annotationShards = [...(next.annotationShards || []), ...shards];
        next.annotationAttributeGroups = {
          ...next.annotationAttributeGroups,
          ...attributeGroups,
        };
        next.annotationFiles = [...source.annotationFiles, ...descriptors];
        next.categories = [...categories.values()];
        next.bytes += stored;
        next.fingerprint = E.hashText(
          E.stable({
            reference: source.referenceFingerprint,
            assembly: source.assembly,
            annotations: next.annotationFiles,
          }),
        );
        // Publish the owning catalog last. Recovery retains referenced payloads only.
        stage.status = "payload";
        await lib.save(stage);
        await lib.save(next);
        source.localMeta = next;
        source.annotationFiles = next.annotationFiles;
        source.categories = new Map(next.categories.map((c) => [c.id, c]));
        source.fingerprint = next.fingerprint;
        source.residentBytes = JSON.stringify(next).length * 2;
        return {
          files: descriptors,
          quality: report,
          warnings: quality.preview,
          elements: descriptors.reduce((n, d) => n + d.objects, 0),
          residentBytes: source.residentBytes,
          estimated_chromosome_workspace_bytes: peakEstimate,
          workspace_estimate_scope:
            "Parsed reducer rows only; excludes QA graph, object overhead, browser/native buffers and other tabs; not measured RSS",
          stored_bytes: stored,
          peak_staged_text_bytes: peakStage,
          peak_simultaneous_logical_payload_bytes: peakCombined,
          timings: { ...timings, total_ms: performance.now() - started },
        };
      } catch (error) {
        if (error.name === "AbortError" && !task.signal.aborted) {
          const failure = Error(
            "Annotation storage/read operation aborted: " + error.message,
          );
          failure.name = "AnnotationStorageError";
          error = failure;
        }
        const report = await quality
          .finalize(task.signal.aborted ? "Import cancelled" : "Import failed")
          .catch(() => ({
            ...quality.summary,
            status: task.signal.aborted ? "Import cancelled" : "Import failed",
          }));
        error.annotationQuality = {
          ...report,
          pages: undefined,
          preview: quality.preview,
        };
        // Failure journals are separate payloads: accepted annotation and its fingerprint stay unchanged.
        let journal;
        try {
          journal = {
            id: "q_" + crypto.randomUUID().replaceAll("-", ""),
            status: "staging",
            backend: lib.backend,
            owner: source.localId,
          };
          await lib.save(journal);
          const pages = [];
          for (const page of report.pages || []) {
            const bytes = new Uint8Array(
              await (await lib.get(id, page.path)).arrayBuffer(),
            );
            await lib.put(journal.id, page.path, bytes);
            pages.push({ ...page, container: journal.id });
          }
          report.pages = pages;
          const owner = structuredClone(source.localMeta);
          owner.annotationReports = [
            ...(owner.annotationReports || []),
            report,
          ];
          owner.files.push(...pages);
          owner.bytes += pages.reduce((n, p) => n + p.bytes, 0);
          journal.status = "payload";
          await lib.save(journal);
          await lib.save(owner);
          source.localMeta = owner;
        } catch (journalError) {
          if (journal) await lib.remove(journal.id).catch(() => {});
          error.annotationQuality.journal_error = journalError.message;
        }
        await lib.remove(id);
        if (error.name === "QuotaExceededError") {
          const failure = Error(
            "Annotation storage quota exceeded; incomplete annotation was removed and previous annotation retained. " +
              error.message,
          );
          failure.name = error.name;
          failure.annotationQuality = error.annotationQuality;
          throw failure;
        }
        throw error;
      }
    });
  E.PreparedSource.prototype.annotationObjects = async function* (
    category,
    key,
    a,
    b,
    signal,
    details = false,
    pageCache = null,
  ) {
    const alias = category === "te" || category.startsWith("family:"),
      primary = alias ? "repeatmasker" : category;
    for (const shard of this.localMeta.annotationShards || []) {
      if (
        shard.record !== key ||
        shard.category !== primary ||
        shard.minimum >= b ||
        shard.maximum <= a
      )
        continue;
      signal?.throwIfAborted();
      const bytes = await E.annotationRead(this, shard),
        v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        n = v.getUint32(0, true);
      let rows = null;
      for (let i = 0; i < n; i++) {
        const at = 8 + i * 24,
          start = v.getFloat64(at, true),
          end = v.getFloat64(at + 8, true);
        if (start >= b || end <= a) continue;
        if (!rows)
          rows = dictUnpack(await E.annotationRead(this, shard.detail));
        const segmentOffset = v.getUint32(at + 16, true),
          segmentCount = v.getUint32(at + 20, true),
          segments = [];
        for (let j = 0; j < segmentCount; j++) {
          const p = 8 + n * 24 + (segmentOffset + j) * 16;
          segments.push([v.getFloat64(p, true), v.getFloat64(p + 8, true)]);
        }
        const object = {
          ...rows[i],
          record: key,
          category: primary,
          start,
          end,
          segments,
        };
        if (
          category === "te" &&
          !["DNA", "LINE", "SINE", "LTR", "RC", "Retroposon"].includes(
            object.repeatClass,
          )
        )
          continue;
        if (
          category.startsWith("family:") &&
          category !== `family:${object.id.split(":")[0]}:${object.family}`
        )
          continue;
        object.localDetails = {
          container: shard.container,
          path: shard.path,
          index: i,
        };
        if (details) {
          const attributes = [];
          object.sourceRows = [];
          for (const attr of object.attributes || []) {
            if (attr.localAttribute) {
              const row =
                this.localMeta.annotationAttributeGroups[shard.attributeGroup][
                  attr.localAttribute.file
                ];
              let page = pageCache?.get(row);
              if (!page) {
                page = dictUnpack(await E.annotationRead(this, row));
                if (pageCache) {
                  if (pageCache.size >= 8) pageCache.delete(pageCache.keys().next().value);
                  pageCache.set(row, page);
                }
              }
              const cols = page[attr.localAttribute.row];
              object.sourceRows.push(cols);
              attributes.push(
                shard.format === "gtf"
                  ? E.gtfAttributes(cols[8])
                  : shard.format === "out"
                    ? { fields: cols }
                    : shard.format === "bed"
                      ? { columns: cols.slice(3) }
                      : E.gffAttributes(cols[8]),
              );
            } else attributes.push(attr);
          }
          object.attributes = attributes;
        }
        yield object;
      }
    }
  };
  E.PreparedSource.prototype.category = async function (id, key, a, b, signal) {
    E.assert(this.categories.has(id), "Annotation unavailable: " + id);
    E.assert(
      !this.categories.get(id).availableRanges?.[key] ||
        E.complete(this.categories.get(id).availableRanges[key], a, b),
      "Annotation unavailable outside declared sequence-region for " +
        key +
        " in category " +
        id,
    );
    E.assert(
      !this.categories.get(id).availableRecords ||
        this.categories.get(id).availableRecords.includes(key),
      "Annotation unavailable for " +
        key +
        " in category " +
        id +
        ". Choose annotated sequences or add annotation; missing data is not zero coverage.",
    );
    if (id === "intergenic") {
      const genes = await this.category("gene", key, a, b, signal),
        pseudo = this.categories.has("pseudogene")
          ? await this.category("pseudogene", key, a, b, signal)
          : [];
      return E.subtract([[a, b]], E.union([...genes, ...pseudo]));
    }
    const spans = [];
    if (id === "te" || id.startsWith("family:")) {
      for await (const object of this.annotationObjects(id, key, a, b, signal))
        spans.push(...object.segments);
    } else
      for (const shard of this.localMeta.annotationShards || []) {
        if (
          shard.record !== key ||
          shard.category !== id ||
          shard.minimum >= b ||
          shard.maximum <= a
        )
          continue;
        signal?.throwIfAborted();
        const bytes = await E.annotationRead(this, shard),
          v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
          n = v.getUint32(0, true);
        for (let i = 0; i < n; i++) {
          const at = 8 + i * 24;
          if (v.getFloat64(at, true) >= b || v.getFloat64(at + 8, true) <= a)
            continue;
          const offset = v.getUint32(at + 16, true),
            count = v.getUint32(at + 20, true);
          for (let j = 0; j < count; j++) {
            const p = 8 + n * 24 + (offset + j) * 16;
            spans.push([v.getFloat64(p, true), v.getFloat64(p + 8, true)]);
          }
        }
      }
    return E.union(spans);
  };
  E.PreparedSource.prototype.objects = async function (id, key, a, b, signal) {
    if (id === "intergenic")
      return E.LocalSource.prototype.objects.call(this, id, key, a, b);
    E.assert(this.categories.has(id), "Annotation unavailable: " + id);
    E.assert(
      !this.categories.get(id).availableRanges?.[key] ||
        E.complete(this.categories.get(id).availableRanges[key], a, b),
      "Annotation unavailable outside declared sequence-region for " +
        key +
        " in category " +
        id,
    );
    E.assert(
      !this.categories.get(id).availableRecords ||
        this.categories.get(id).availableRecords.includes(key),
      "Annotation unavailable for " +
        key +
        " in category " +
        id +
        ". Choose annotated sequences or add annotation; missing data is not zero coverage.",
    );
    const out = [];
    for await (const e of this.annotationObjects(id, key, a, b, signal)) {
      out.push(e);
      E.assert(
        out.length <= 50000,
        "Per-element result admission is 50,000 objects; narrow the range",
      );
    }
    return out;
  };
  E.PreparedSource.prototype.elementsForRange = async function* (
    key,
    a,
    b,
    signal,
  ) {
    for (const category of new Set(
      (this.localMeta.annotationShards || []).map((x) => x.category),
    ))
      yield* this.annotationObjects(category, key, a, b, signal);
  };
})(Explorer);
