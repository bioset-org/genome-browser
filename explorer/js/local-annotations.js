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
        task.signal.throwIfAborted();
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
      try {
        for (let fi = 0; fi < files.length; fi++) {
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
            records = new Map(source.records.map((r) => [r.id, r]));
          let lines = 0,
            decoded = 0,
            embedded = false,
            features = 0;
          // Batches live on disk, so arbitrarily interleaved chromosome order is safe.
          let buffers = new Map(),
            bufferBytes = 0,
            ordinal = 0,
            referenceBatch = [];
          const txDone = (tx) =>
            new Promise((resolve, reject) => {
              tx.oncomplete = resolve;
              tx.onabort = () =>
                reject(
                  tx.error ||
                    Error(
                      "Conflicting annotation identifiers across sequences",
                    ),
                );
              tx.onerror = () => reject(tx.error);
            });
          const flush = async () => {
            if (referenceBatch.length) {
              const seen = new Map();
              for (const e of referenceBatch) {
                const p = seen.get(e.id);
                E.assert(
                  !p || (p.record === e.record && p.strand === e.strand),
                  "Conflicting annotation identifiers across sequences",
                );
                seen.set(e.id, e);
              }
              const tx = lib.db.transaction("files", "readwrite"),
                finished = txDone(tx),
                store = tx.objectStore("files");
              for (const entry of referenceBatch) {
                const key =
                    id + "/refs/" + fi + "/" + encodeURIComponent(entry.id),
                  q = store.get(key);
                q.onsuccess = () => {
                  if (
                    q.result &&
                    (q.result.record !== entry.record ||
                      q.result.strand !== entry.strand)
                  )
                    tx.abort();
                  else store.put(entry, key);
                };
              }
              await finished;
              referenceBatch = [];
            }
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
              E.assert(
                r &&
                  Number(start) >= 1 &&
                  Number(end) <= r.length &&
                  Number(start) <= Number(end),
                "Invalid GFF3 sequence-region declaration",
              );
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
            if (
              format === "out" &&
              (!/^\d+$/.test(columns[0]) || columns.length < 14)
            )
              continue;
            features++;
            const original = columns[format === "out" ? 4 : 0],
              key = (options.aliases || {})[original] || original;
            E.assert(
              records.has(key),
              "Annotation sequence identifier is absent from FASTA: " +
                original,
            );
            if (["gff", "gff3", "gtf"].includes(format)) {
              const attrs =
                  format === "gtf"
                    ? E.gtfAttributes(columns[8])
                    : E.gffAttributes(columns[8]),
                feature = columns[2].toLowerCase(),
                featureId =
                  attrs.ID ||
                  (feature === "gene"
                    ? attrs.gene_id
                    : ["transcript", "mrna"].includes(feature)
                      ? attrs.transcript_id
                      : null);
              if (featureId)
                referenceBatch.push({
                  id: featureId,
                  record: key,
                  strand: columns[6],
                });
            }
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
            const reduceStarted = performance.now();
            const result = await E.importAnnotations(
              temp,
              [staged],
              {
                ...options,
                annotationMiB: Math.min(128, options.annotationMiB || 128),
                attributeStore: async (attrs, columns) => {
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
                          ["ID", "Parent", "gene_id", "transcript_id"].includes(
                            k,
                          ),
                        )
                        .map(([k, v]) => [k, decoder.decode(utf8.encode(v))]),
                    ),
                    localAttribute: ref,
                  };
                },
                staged: true,
              },
              task.signal,
              task.progress,
            );
            E.addTiming(
              timings,
              "annotation_reduce_ms",
              performance.now() - reduceStarted,
            );
            await flushAttrs();
            const links = [];
            for (const e of temp.elements.values())
              for (const parent of e.parents || [])
                links.push({ parent, record: recordId, strand: e.strand });
            for (let at = 0; at < links.length; at += 512) {
              task.signal.throwIfAborted();
              const batch = links.slice(at, at + 512),
                tx = lib.db.transaction("files"),
                store = tx.objectStore("files");
              await Promise.all(
                batch.map(
                  (link) =>
                    new Promise((resolve, reject) => {
                      const q = store.get(
                        id +
                          "/refs/" +
                          fi +
                          "/" +
                          encodeURIComponent(link.parent),
                      );
                      q.onerror = () => reject(q.error);
                      q.onsuccess = () => {
                        const p = q.result;
                        if (
                          p &&
                          (p.record !== link.record || p.strand !== link.strand)
                        )
                          reject(
                            Error(
                              "Cross-record/strand parent relation: " +
                                link.parent,
                            ),
                          );
                        else resolve();
                      };
                    }),
                ),
              );
            }
            peakEstimate = Math.max(peakEstimate, result.residentBytes);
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
            // A primary object is written once; family/TE selectors are aliases at query time.
            for (const category of new Set(
              [...temp.elements.values()].map((e) => e.category),
            )) {
              for (const e of [...temp.elements.values()]
                .filter((e) => e.category === category)
                .sort((a, b) => a.start - b.start || a.end - b.end)) {
                group.push(e);
                if (group.length === 512) await persistGroup();
              }
              await persistGroup();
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
        {
          const tx = lib.db.transaction("files", "readwrite"),
            finished = new Promise((resolve, reject) => {
              tx.oncomplete = resolve;
              tx.onerror = () => reject(tx.error);
            });
          tx.objectStore("files").delete(
            IDBKeyRange.bound(id + "/refs/", id + "/refs/\uffff"),
          );
          await finished;
        }
        task.signal.throwIfAborted();
        task.progress({ phase: "Saving annotation catalog" });
        const next = structuredClone(source.localMeta);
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
          warnings: [],
          elements: descriptors.reduce((n, d) => n + d.objects, 0),
          residentBytes: source.residentBytes,
          estimated_chromosome_workspace_bytes: peakEstimate,
          stored_bytes: stored,
          peak_staged_text_bytes: peakStage,
          peak_simultaneous_logical_payload_bytes: peakCombined,
          timings: { ...timings, total_ms: performance.now() - started },
        };
      } catch (error) {
        await lib.remove(id);
        if (error.name === "QuotaExceededError")
          throw Error(
            "Annotation storage quota exceeded; incomplete annotation was removed and genome retained.",
          );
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
              const cols = dictUnpack(await E.annotationRead(this, row))[
                attr.localAttribute.row
              ];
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
