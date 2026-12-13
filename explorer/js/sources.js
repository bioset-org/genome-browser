/* Streaming source adapters reuse Compact Schema 2 readers without changing packages. */
"use strict";
((E) => {
  E.CHUNK = 65536;
  E.addTiming = (metrics, key, amount) => {
    if (metrics) metrics[key] = (metrics[key] || 0) + amount;
  };
  E.fileStream = (file, hash, { metrics, progress, signal } = {}) => {
    const input = file.stream().getReader();
    const gzip = file.isGzip ?? /\.gz$/i.test(file.name);
    // A native decompressor can enqueue all output from one input write.
    // Limit compressed writes even when Blob.stream() returns a large buffer.
    const limit = gzip ? 4096 : 65536;
    let read = 0,
      last = -Infinity,
      pending = null,
      offset = 0;
    const abort = () => {
      input.cancel().catch(() => {});
    };
    signal?.addEventListener("abort", abort, { once: true });
    let stream = new ReadableStream(
      {
        async pull(controller) {
          try {
            signal?.throwIfAborted();
            if (!pending) {
              const before = performance.now(),
                { value, done } = await input.read();
              E.addTiming(
                metrics,
                "file_read_wait_ms",
                performance.now() - before,
              );
              signal?.throwIfAborted();
              if (done) {
                signal?.removeEventListener("abort", abort);
                controller.close();
                return;
              }
              pending = value;
              offset = 0;
              read += value.length;
              E.addTiming(metrics, "file_bytes_read", value.length);
              if (metrics)
                metrics.max_file_read_chunk_bytes = Math.max(
                  metrics.max_file_read_chunk_bytes || 0,
                  value.length,
                );
              if (hash) {
                const at = performance.now();
                hash.update(value);
                E.addTiming(metrics, "fingerprint_ms", performance.now() - at);
              }
              if (performance.now() - last > 100) {
                progress?.({
                  phase: gzip
                    ? "Reading file / decompressing (compressed input bytes)"
                    : "Reading file (input bytes)",
                  done: read,
                  total: file.size,
                  unit: "bytes",
                });
                last = performance.now();
              }
            }
            const end = Math.min(pending.length, offset + limit),
              piece = pending.subarray(offset, end);
            offset = end;
            controller.enqueue(piece);
            if (offset === pending.length) pending = null;
          } catch (error) {
            signal?.removeEventListener("abort", abort);
            controller.error(error);
          }
        },
        async cancel() {
          signal?.removeEventListener("abort", abort);
          pending = null;
          await input.cancel();
        },
      },
      { highWaterMark: 0 },
    );
    if (file.isGzip ?? /\.gz$/i.test(file.name)) {
      E.assert(
        globalThis.DecompressionStream,
        "FASTA.gz needs DecompressionStream support",
      );
      E.addTiming(metrics, "gzip_scans", 1);
      stream = stream.pipeThrough(new DecompressionStream("gzip"));
    }
    return stream;
  };
  E.lines = async function* (file, signal, hash, options = {}) {
    const reader = E.fileStream(file, hash, { signal, ...options }).getReader(),
      decoder = new TextDecoder();
    let tail = "";
    try {
      for (;;) {
        signal?.throwIfAborted();
        const at = performance.now();
        const { value, done } = await reader.read();
        E.addTiming(
          options.metrics,
          /\.gz$/i.test(file.name)
            ? "decompression_pipeline_wait_ms"
            : "sequence_read_wait_ms",
          performance.now() - at,
        );
        if (done) break;
        E.addTiming(options.metrics, "decoded_bytes", value.length);
        tail += decoder.decode(value, { stream: true });
        E.assert(
          tail.length < 4 * 1048576,
          "Annotation line exceeds 4 MiB safety limit",
        );
        const rows = tail.split(/\r?\n/);
        tail = rows.pop();
        yield* rows;
      }
      tail += decoder.decode();
      if (tail) yield tail;
    } finally {
      await reader.cancel();
    }
  };
  E.scanFasta = async function* (
    file,
    { signal, hash, onAnchor, metrics, progress } = {},
  ) {
    const reader = E.fileStream(file, hash, {
      signal,
      metrics,
      progress,
    }).getReader();
    const abort = () => {
      reader.cancel().catch(() => {});
    };
    signal?.addEventListener("abort", abort, { once: true });
    let parseAt = performance.now();
    function* emit(event) {
      E.addTiming(metrics, "fasta_parse_ms", performance.now() - parseAt);
      yield event;
      parseAt = performance.now();
    }
    let header = null,
      record = null,
      lineStart = true,
      offset = 0,
      buffer = new Uint8Array(E.CHUNK),
      used = 0,
      position = 0,
      lastAnchor = -Infinity;
    const flush = () => {
      const out = {
        type: "data",
        record: record?.id,
        start: position - used,
        bytes: buffer.subarray(0, used),
      };
      buffer = new Uint8Array(E.CHUNK);
      used = 0;
      return out;
    };
    try {
      for (;;) {
        signal?.throwIfAborted();
        E.addTiming(metrics, "fasta_parse_ms", performance.now() - parseAt);
        const beforeRead = performance.now();
        const { value, done } = await reader.read();
        E.addTiming(
          metrics,
          (file.isGzip ?? /\.gz$/i.test(file.name))
            ? "decompression_pipeline_wait_ms"
            : "sequence_read_wait_ms",
          performance.now() - beforeRead,
        );
        parseAt = performance.now();
        signal?.throwIfAborted();
        if (done) break;
        for (let i = 0; i < value.length; i++) {
          const c = value[i],
            byte = offset + i;
          if (header !== null) {
            if (c === 10 || c === 13) {
              const rawHeader = new TextDecoder().decode(
                  Uint8Array.from(header),
                ),
                full = rawHeader.trim(),
                id = full.split(/\s+/)[0];
              E.assert(id, "Empty FASTA identifier");
              record = { id, header: rawHeader, byteStart: byte + 1 };
              position = 0;
              lastAnchor = -Infinity;
              header = null;
              lineStart = true;
              yield* emit({ type: "record", ...record });
            } else {
              E.assert(header.length < 65536, "FASTA header exceeds 64 KiB");
              header.push(c);
            }
            continue;
          }
          if (c === 62 && lineStart) {
            if (used) yield* emit(flush());
            if (record)
              yield* emit({
                type: "end",
                record: record.id,
                length: position,
                byteEnd: byte,
              });
            header = [];
            continue;
          }
          if (c === 10 || c === 13) {
            lineStart = true;
            continue;
          }
          if (c === 32 || c === 9) continue;
          E.assert(record, "FASTA sequence before a header");
          E.assert(
            "ACGTNRYSWKMBDHVacgtnryswkmbdhv".includes(String.fromCharCode(c)),
            "Invalid FASTA alphabet at byte " + byte,
          );
          lineStart = false;
          if (position - lastAnchor >= E.CHUNK) {
            onAnchor?.(record.id, position, byte);
            lastAnchor = position;
          }
          buffer[used++] = c;
          position++;
          E.assert(
            Number.isSafeInteger(position),
            "Sequence exceeds safe browser offsets",
          );
          if (used === buffer.length) yield* emit(flush());
        }
        offset += value.length;
      }
      if (header !== null) {
        const rawHeader = new TextDecoder().decode(Uint8Array.from(header)),
          full = rawHeader.trim(),
          id = full.split(/\s+/)[0];
        E.assert(id, "Empty FASTA identifier");
        record = { id, header: rawHeader, byteStart: offset };
        position = 0;
        yield* emit({ type: "record", ...record });
      }
      if (used) yield* emit(flush());
      if (record)
        yield* emit({
          type: "end",
          record: record.id,
          length: position,
          byteEnd: offset,
        });
    } finally {
      signal?.removeEventListener("abort", abort);
      await reader.cancel();
    }
  };
  class LocalSource {
    constructor(file, name, assembly) {
      this.file = file;
      this.name = name || file.name;
      this.assembly = assembly || "User supplied; assembly unspecified";
      this.kind = "local";
      this.records = [];
      this.categories = new Map();
      this.elements = new Map();
      this.residentBytes = 0;
      this.annotationFiles = [];
      this.cache = new Map();
      this.cacheBytes = 0;
      this.diagnostics = {};
    }
    async init(signal, progress = () => {}) {
      const started = performance.now();
      progress({ phase: "Reading file / preparing FASTA" });
      const hash = new E.SHA256(),
        anchors = new Map();
      let record = null,
        nextProgress = 0,
        total = 0,
        metadata = 0;
      for await (const event of E.scanFasta(this.file, {
        signal,
        hash,
        metrics: this.diagnostics,
        progress,
        onAnchor: (id, base, offset) => anchors.get(id)?.push({ base, offset }),
      })) {
        if (event.type === "record") {
          E.assert(
            !anchors.has(event.id),
            "Duplicate FASTA identifier " + event.id,
          );
          metadata += event.header.length * 2 + 256;
          E.assert(
            metadata < 8 * 1048576,
            "FASTA record metadata exceeds 8 MiB; use fewer records",
          );
          anchors.set(event.id, []);
          record = {
            key: "user|" + event.id,
            id: event.id,
            header: event.header,
            species: "user",
            assembly: this.assembly,
            length: 0,
            available: [],
            analyzed: null,
            anchors: anchors.get(event.id),
          };
          this.records.push(record);
        }
        if (event.type === "end") {
          record.length = event.length;
          record.byteEnd = event.byteEnd;
          record.available = [[0, event.length]];
          total += event.length;
          E.assert(
            Number.isSafeInteger(total),
            "Combined lengths exceed browser integer limits",
          );
        }
        if (event.type === "data") {
          if (
            this.file.streamOnly ||
            (this.file.isGzip ?? /\.gz$/i.test(this.file.name))
          )
            this.remember("user|" + event.record, event.start, event.bytes);
          // Assemblies can contain thousands of short records per input block.
          if (performance.now() >= nextProgress) {
            progress({
              phase: "Processing FASTA / identifying sequences",
              record: event.record,
              bases: total + event.start + event.bytes.length,
            });
            await E.tick();
            signal?.throwIfAborted();
            nextProgress = performance.now() + 32;
          }
        }
      }
      E.assert(this.records.length, "No FASTA records");
      progress({ phase: "Preparing dataset" });
      this.diagnostics.load_total_ms = performance.now() - started;
      this.referenceFingerprint = hash.digest();
      this.fingerprint = E.hashText(
        E.stable({
          reference: this.referenceFingerprint,
          assembly: this.assembly,
        }),
      );
      this.id = "local-" + this.fingerprint.slice(0, 16);
      this.residentBytes =
        metadata + this.records.reduce((n, r) => n + r.anchors.length * 24, 0);
      return this;
    }
    descriptor() {
      return {
        id: this.id,
        kind: this.kind,
        name: this.name,
        assembly: this.assembly,
        fingerprint: this.fingerprint,
        referenceFingerprint: this.referenceFingerprint,
        originalFileName: this.file.name,
        records: this.records.map(({ anchors, byteEnd, ...r }) => r),
        categories: [...this.categories.values()].map(
          ({ elements, ...c }) => c,
        ),
        annotationFiles: this.annotationFiles,
        annotationReports: (this.annotationReports || []).map(
          ({ pages, unknown, ...r }) => ({
            ...r,
            unknown_regions: unknown?.length || 0,
          }),
        ),
        residentBytes: this.residentBytes,
        diagnostics: { ...this.diagnostics },
      };
    }
    remember(key, start, input) {
      const id = key + "/" + start;
      if (this.cache.has(id)) this.cacheBytes -= this.cache.get(id).length;
      this.cache.delete(id);
      const bytes =
        input.byteLength === input.buffer.byteLength ? input : input.slice();
      while (this.cacheBytes + bytes.length > 4 * 1048576 && this.cache.size) {
        const first = this.cache.keys().next().value;
        this.cacheBytes -= this.cache.get(first).length;
        this.cache.delete(first);
      }
      this.cache.set(id, bytes);
      this.cacheBytes += bytes.length;
    }
    async *chunks(key, a, b, signal, operation = {}) {
      if (
        this.file.streamOnly ||
        (this.file.isGzip ?? /\.gz$/i.test(this.file.name))
      ) {
        const record = this.records.find((r) => r.key === key);
        E.assert(
          record && 0 <= a && a <= b && b <= record.length,
          "Invalid FASTA range",
        );
        let cached = true;
        for (let x = Math.floor(a / E.CHUNK) * E.CHUNK; x < b; x += E.CHUNK)
          if (!this.cache.has(key + "/" + x)) {
            cached = false;
            break;
          }
        if (!cached) {
          yield* this.uncachedChunks(key, a, b, signal, operation);
          return;
        }
        operation.progress?.({ phase: "Reading cached sequence", record: key });
        for (let x = Math.floor(a / E.CHUNK) * E.CHUNK; x < b; x += E.CHUNK) {
          signal?.throwIfAborted();
          const id = key + "/" + x,
            bytes = this.cache.get(id);
          this.cache.delete(id);
          this.cache.set(id, bytes);
          const lo = Math.max(0, a - x),
            hi = Math.min(bytes.length, b - x);
          E.addTiming(
            operation.timings || this.diagnostics,
            "sequence_cache_hit_bases",
            hi - lo,
          );
          yield { start: x + lo, bytes: bytes.subarray(lo, hi) };
        }
        return;
      }
      const record = this.records.find((r) => r.key === key);
      E.assert(
        record && 0 <= a && a <= b && b <= record.length,
        "Invalid FASTA range",
      );
      for (
        let start = Math.floor(a / E.CHUNK) * E.CHUNK;
        start < b;
        start += E.CHUNK
      ) {
        signal?.throwIfAborted();
        const end = Math.min(record.length, start + E.CHUNK),
          cacheKey = key + "/" + start;
        let bytes = this.cache.get(cacheKey);
        if (bytes) {
          this.cache.delete(cacheKey);
          this.cache.set(cacheKey, bytes);
        } else {
          bytes = new Uint8Array(end - start);
          for await (const block of this.uncachedChunks(
            key,
            start,
            end,
            signal,
            operation,
          ))
            bytes.set(block.bytes, block.start - start);
          while (
            this.cacheBytes + bytes.length > 4 * 1048576 &&
            this.cache.size
          ) {
            const first = this.cache.keys().next().value;
            this.cacheBytes -= this.cache.get(first).length;
            this.cache.delete(first);
          }
          this.cache.set(cacheKey, bytes);
          this.cacheBytes += bytes.length;
        }
        const lo = Math.max(a, start),
          hi = Math.min(b, end);
        yield { start: lo, bytes: bytes.subarray(lo - start, hi - start) };
      }
    }
    async *uncachedChunks(key, a, b, signal, operation = {}) {
      const record = this.records.find((r) => r.key === key);
      E.assert(
        record && 0 <= a && a <= b && b <= record.length,
        "Invalid local record/range",
      );
      if (a === b) return;
      if (
        this.file.streamOnly ||
        (this.file.isGzip ?? /\.gz$/i.test(this.file.name))
      ) {
        for await (const e of E.scanFasta(this.file, {
          signal,
          metrics: operation.timings || this.diagnostics,
          progress: operation.progress,
        })) {
          if (e.type !== "data" || e.record !== record.id) continue;
          this.remember(key, e.start, e.bytes);
          const lo = Math.max(0, a - e.start),
            hi = Math.min(e.bytes.length, b - e.start);
          if (lo < hi)
            yield { start: e.start + lo, bytes: e.bytes.subarray(lo, hi) };
          if (e.start + e.bytes.length >= b) return;
        }
        return;
      }
      let lo = 0,
        hi = record.anchors.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (record.anchors[m].base <= a) lo = m + 1;
        else hi = m;
      }
      const anchor = record.anchors[Math.max(0, lo - 1)];
      E.assert(anchor, "Missing FASTA range checkpoint");
      operation.progress?.({ phase: "Reading sequence", record: key });
      const reader = E.fileStream(
        this.file.slice(anchor.offset, record.byteEnd),
        null,
        { signal, metrics: operation.timings },
      ).getReader();
      const abort = () => {
        reader.cancel().catch(() => {});
      };
      signal?.addEventListener("abort", abort, { once: true });
      let position = anchor.base,
        out = new Uint8Array(E.CHUNK),
        n = 0,
        start = a;
      try {
        while (position < b) {
          signal?.throwIfAborted();
          const at = performance.now();
          const { value, done } = await reader.read();
          E.addTiming(
            operation.timings,
            "sequence_read_wait_ms",
            performance.now() - at,
          );
          signal?.throwIfAborted();
          if (done) break;
          for (const c of value) {
            if (c === 10 || c === 13 || c === 32 || c === 9) continue;
            if (position >= a && position < b) {
              out[n++] = c;
              if (n === out.length) {
                yield { start, bytes: out };
                start += n;
                n = 0;
                out = new Uint8Array(E.CHUNK);
              }
            }
            position++;
            if (position >= b) break;
          }
        }
        if (n) yield { start, bytes: out.subarray(0, n) };
        E.assert(position >= b, "Truncated FASTA range");
      } finally {
        signal?.removeEventListener("abort", abort);
        await reader.cancel();
      }
    }
    async category(id, record, a, b) {
      if (id === "intergenic") {
        const genes = await this.category("gene", record, a, b);
        const pseudo = this.categories.has("pseudogene")
          ? await this.category("pseudogene", record, a, b)
          : [];
        return E.subtract([[a, b]], E.union([...genes, ...pseudo]));
      }
      const cat = this.categories.get(id);
      E.assert(cat, "Annotation unavailable: " + id);
      E.assert(
        !cat.availableRanges?.[record] ||
          E.complete(cat.availableRanges[record], a, b),
        "Annotation unavailable outside declared sequence-region for " + record,
      );
      E.assert(
        !cat.availableRecords || cat.availableRecords.includes(record),
        "Annotation unavailable for " +
          record +
          " in category " +
          id +
          "; missing data is not zero coverage",
      );
      return (cat.elements.get(record) || []).flatMap((e) => e.segments);
    }
    async objects(id, record, a, b) {
      const cat = this.categories.get(id);
      if (id === "intergenic")
        return (await this.category(id, record, a, b)).map(
          ([start, end], i) => ({
            id: `intergenic:${record}:${start}-${end}`,
            category: id,
            record,
            start,
            end,
            segments: [[start, end]],
            strand: ".",
            provenance:
              "Complement of supplied gene/pseudogene spans; annotation-defined",
          }),
        );
      E.assert(cat, "Annotation unavailable: " + id);
      E.assert(
        !cat.availableRanges?.[record] ||
          E.complete(cat.availableRanges[record], a, b),
        "Annotation unavailable outside declared sequence-region for " + record,
      );
      E.assert(
        !cat.availableRecords || cat.availableRecords.includes(record),
        "Annotation unavailable for " +
          record +
          " in category " +
          id +
          "; missing data is not zero coverage",
      );
      return (cat.elements.get(record) || []).filter(
        (e) => e.start < b && e.end > a,
      );
    }
  }
  E.LocalSource = LocalSource;
  E.makePackageSource = async (spec) =>
    spec.kind === "http"
      ? new KmerData.HTTPSource(spec.url)
      : spec.kind === "zip"
        ? await new KmerData.ZIPSource(spec.file).init()
        : new KmerData.FolderSource(
            spec.files.map(({ path, file }) => ({
              name: file.name,
              webkitRelativePath: path,
              size: file.size,
              slice: (...args) => file.slice(...args),
              text: () => file.text(),
            })),
          );
  class CompactSource {
    constructor(spec) {
      this.spec = spec;
      this.kind = "compact";
      this.categories = new Map();
      this.maskCache = new Map();
      this.maskBytes = 0;
      this.elements = new Map();
      this.residentBytes = 0;
      this.references = new Map();
    }
    async init(signal) {
      signal?.throwIfAborted();
      this.source = await E.makePackageSource(this.spec);
      const raw = await this.source.read("manifest.json", signal);
      this.fingerprint = E.hashText(raw);
      this.referenceFingerprint = this.fingerprint;
      const parsed = JSON.parse(raw),
        lengths = new Map();
      for (const d of Object.values(parsed.references || {})) {
        if (d.path) lengths.set(d.path, d.size);
        else
          for (let i = 0; i < Math.ceil(d.size / d.part_size); i++)
            lengths.set(
              `${d.parts}/${String(i).padStart(5, "0")}.part`,
              Math.min(d.part_size, d.size - i * d.part_size),
            );
      }
      const original = this.source,
        cache = new Map();
      let bytes = 0;
      this.source = {
        read: (path, requestSignal) =>
          original.read(path, requestSignal || signal),
        bytes: async (path, a, b, signal) => {
          if (a === undefined || !lengths.has(path))
            return original.bytes(path, a, b, signal);
          const out = new Uint8Array(b - a),
            length = lengths.get(path);
          for (
            let at = Math.floor(a / E.CHUNK) * E.CHUNK;
            at < b;
            at += E.CHUNK
          ) {
            const key = path + "/" + at,
              end = Math.min(length, at + E.CHUNK);
            let data = cache.get(key);
            if (!data) {
              data = new Uint8Array(
                await original.bytes(path, at, end, signal),
              );
              E.assert(
                data.length === end - at,
                "Truncated reference cache block",
              );
              while (bytes + data.length > 8 * 1048576 && cache.size) {
                const first = cache.keys().next().value;
                bytes -= cache.get(first).length;
                cache.delete(first);
              }
              cache.set(key, data);
              bytes += data.length;
            } else {
              cache.delete(key);
              cache.set(key, data);
            }
            const lo = Math.max(a, at),
              hi = Math.min(b, end);
            out.set(data.subarray(lo - at, hi - at), lo - a);
          }
          return out.buffer;
        },
      };
      this.data = await new KmerData.Package(this.source).init();
      this.data.limit = 8 * 1048576;
      this.manifest = this.data.manifest;
      E.assert(
        this.manifest.schema_version === "2.0.0",
        "Explorer expects Compact Schema 2",
      );
      this.id = "compact-" + this.fingerprint.slice(0, 16);
      this.name = this.manifest.dataset_version;
      this.assembly = this.manifest.species
        .map((s) => `${s.id}: ${s.assembly}`)
        .join("; ");
      this.records = [];
      for (const sp of this.manifest.species) {
        const d = this.manifest.references[sp.id];
        for (const c of sp.chromosomes) {
          const available = E.union(
            Object.values(d.sequences)
              .filter((s) => s.chromosome === c.id)
              .map((s) => [s.start, s.end]),
          );
          this.records.push({
            key: sp.id + "|" + c.id,
            id: c.id,
            species: sp.id,
            assembly: sp.assembly,
            length: c.length,
            available,
            analyzed: sp.analyzed_chromosomes.includes(c.id)
              ? this.manifest.coverage_regions[sp.id]?.[c.id] || []
              : [],
            analysisScope: sp.analyzed_chromosomes.includes(c.id)
              ? "primary analyzed scope"
              : "not analyzed",
          });
        }
        this.references.set(sp.id, new GenomeSequence.TwoBit(this.source, d));
      }
      for (const [sid, s] of Object.entries(this.manifest.selectors)) {
        this.categories.set(sid, {
          id: sid,
          label: s.kind === "total" ? "Total · " + s.label : s.label,
          kind: s.kind,
          role: s.role,
          scientificFamily: s.scientific_family_id || null,
          provenance: "Compact selector; source classifications unchanged",
        });
      }
      this.geneSelector = [...this.categories.keys()].find(
        (k) => this.categories.get(k).label === "gene",
      );
      if (this.geneSelector)
        this.categories.set("intergenic", {
          id: "intergenic",
          label: "Intergenic (annotation-defined)",
          kind: "derived",
          provenance:
            "Complement of gene/pseudogene annotation within known analysis scope",
        });
      this.residentBytes = raw.length * 3;
      return this;
    }
    descriptor() {
      return {
        id: this.id,
        kind: this.kind,
        name: this.name,
        assembly: this.assembly,
        fingerprint: this.fingerprint,
        referenceFingerprint: this.referenceFingerprint,
        records: this.records,
        categories: [...this.categories.values()],
        annotationFiles: [],
        residentBytes: this.residentBytes,
        subset: this.manifest.subset,
        synthetic: this.manifest.synthetic,
        sourceHashes: this.manifest.source_hashes,
      };
    }
    async *chunks(key, a, b, signal, operation = {}) {
      operation.progress?.({
        phase: "Reading packed reference / decoding requested blocks",
        record: key,
      });
      const r = this.records.find((r) => r.key === key);
      E.assert(
        r && E.complete(r.available, a, b),
        "Reference unavailable outside exported sequence segments; choose an available range",
      );
      const reader = this.references.get(r.species);
      if (!reader.checked) await reader.initialize(signal);
      const segments = Object.values(reader.d.sequences)
        .filter((s) => s.chromosome === r.id && s.start < b && s.end > a)
        .sort((x, y) => x.start - y.start);
      let cursor = a;
      for (const segment of segments) {
        await reader.record(segment, signal);
        let at = Math.max(cursor, segment.start);
        const end = Math.min(b, segment.end);
        while (at < end) {
          signal?.throwIfAborted();
          const stop = Math.min(end, at + E.CHUNK),
            x = at - segment.start,
            y = stop - segment.start,
            packed = await reader.range(
              segment.packed_offset + Math.floor(x / 4),
              segment.packed_offset + Math.ceil(y / 4),
              signal,
            ),
            unknown = (await reader.masks(segment.n, x, y, signal)).map(
              ([s, n]) => [s + segment.start, s + n + segment.start],
            ),
            soft = (await reader.masks(segment.mask, x, y, signal)).map(
              ([s, n]) => [s + segment.start, s + n + segment.start],
            ),
            iupac = [];
          for (const page of segment.iupac_chunks || []) {
            if (page.first >= y || page.end <= x) continue;
            const bytes = await this.source.bytes(
                page.path,
                undefined,
                undefined,
                signal,
              ),
              v = new DataView(bytes),
              n = v.getUint32(0, true);
            for (let i = 0; i < n; i++) {
              const s = v.getUint32(4 + 4 * i, true) + segment.start,
                length = v.getUint32(4 + 4 * n + 4 * i, true);
              if (s < stop && s + length > at)
                iupac.push([
                  s,
                  s + length,
                  String.fromCharCode(v.getUint8(4 + 8 * n + i)),
                ]);
            }
          }
          yield {
            start: at,
            packed,
            length: stop - at,
            baseOffset: x % 4,
            unknown,
            soft,
            iupac,
          };
          at = stop;
        }
        cursor = Math.max(cursor, end);
      }
      E.assert(cursor >= b, "Missing reference segment");
    }
    selector(id) {
      if (this.categories.has(id)) return id;
      const found = [...this.categories.values()].filter(
        (c) => c.label.toLowerCase() === id.toLowerCase(),
      );
      E.assert(
        found.length === 1,
        "Unknown or ambiguous structural category: " + id,
      );
      return found[0].id;
    }
    async category(id, key, a, b, signal) {
      id = this.selector(id);
      const r = this.records.find((r) => r.key === key);
      E.assert(
        E.complete(r.analyzed, a, b),
        "Annotation not available throughout this range (missing/subset/not analyzed), not zero coverage",
      );
      if (id === "intergenic") {
        const genes = await this.category(this.geneSelector, key, a, b, signal),
          pseudo = [...this.categories.values()].find(
            (c) => c.label === "pseudogene",
          );
        return E.subtract(
          [[a, b]],
          E.union([
            ...genes,
            ...(pseudo
              ? await this.category(pseudo.id, key, a, b, signal)
              : []),
          ]),
        );
      }
      const cacheKey = id + "/" + key + "/" + a + "/" + b;
      if (this.maskCache.has(cacheKey)) {
        const v = this.maskCache.get(cacheKey);
        this.maskCache.delete(cacheKey);
        this.maskCache.set(cacheKey, v);
        return v;
      }
      const selector = this.manifest.selectors[id];
      E.assert(selector, "Annotation selector unavailable");
      if (selector.scientific_family_id) {
        const out = [];
        for await (const hit of this.data.postings(
          selector.query_term || selector.scientific_family_id,
          signal,
        )) {
          if (hit.track.species !== r.species || hit.ch !== r.id) continue;
          const row = await this.data.locate(hit, signal);
          out.push([row.start, row.end]);
          E.assert(
            out.length < 250000,
            "Family interval admission exceeded; narrow the family",
          );
        }
        return E.union(out);
      }
      const members = selector.members.filter(
        (m) => this.manifest.tracks[m.track].species === r.species,
      );
      E.assert(members.length, "Category is unavailable for this species");
      const out = [];
      for (const member of members) {
        const t = this.manifest.tracks[member.track];
        for (const chunk of t.chunks[r.id] || []) {
          if (chunk.first >= b || chunk.max_end <= a) continue;
          signal?.throwIfAborted();
          const c = await this.data.core(t, r.id, chunk, signal),
            start = c.column(0),
            end = c.column(1),
            cls = c.column(3),
            flags = c.column(8),
            totals = c.column(9);
          for (let i = 0; i < c.n; i++) {
            const match =
              member.total_mask !== undefined
                ? totals[i] & member.total_mask
                : member.mask != null
                  ? flags[i] & member.mask
                  : member.column !== undefined
                    ? c.column(member.column)[i] === member.value
                    : cls[i] === member.class_id;
            if (match && start[i] < b && end[i] > a)
              out.push([Math.max(a, start[i]), Math.min(b, end[i])]);
          }
          E.assert(
            out.length * 64 < 32 * 1048576,
            "Mask exceeds bounded interval workspace; use a smaller record or prepared category",
          );
          await E.tick();
        }
      }
      const union = E.union(out),
        bytes = union.length * 64;
      while (this.maskBytes + bytes > 16 * 1048576 && this.maskCache.size) {
        const k = this.maskCache.keys().next().value;
        this.maskBytes -= this.maskCache.get(k).length * 64;
        this.maskCache.delete(k);
      }
      if (bytes <= 16 * 1048576) {
        this.maskCache.set(cacheKey, union);
        this.maskBytes += bytes;
      }
      return union;
    }
    async objects(id, key, a, b, signal) {
      id = this.selector(id);
      if (id === "intergenic")
        return (await this.category(id, key, a, b, signal)).map(
          ([start, end]) => ({
            id: `intergenic:${key}:${start}-${end}`,
            record: key,
            start,
            end,
            segments: [[start, end]],
            strand: ".",
            category: id,
            provenance: "Reference gene/pseudogene complement",
          }),
        );
      const r = this.records.find((r) => r.key === key);
      E.assert(
        E.complete(r.analyzed, a, b),
        "Element annotation unavailable outside analyzed scope",
      );
      const selector = this.manifest.selectors[id],
        out = [];
      if (selector.scientific_family_id) {
        let cursor = 0;
        const seen = new Set();
        do {
          const page = await this.data.catalogFamilyMembers(
            selector.scientific_family_id,
            cursor,
            signal,
          );
          E.assert(
            page.status === "available",
            "Scientific family membership unavailable",
          );
          for (const member of page.rows) {
            if (seen.has(member.object_id)) continue;
            seen.add(member.object_id);
            const object = await this.data.catalogObject(
              member.object_id,
              signal,
            );
            if (
              object.species === r.species &&
              object.chromosome === r.id &&
              object.start < b &&
              object.end > a &&
              !object.kind.startsWith("coverage_run")
            )
              out.push({
                id: object.scientific_id,
                scientificId: object.scientific_id,
                record: key,
                start: object.start,
                end: object.end,
                segments: [[object.start, object.end]],
                strand: object.orientation,
                category: id,
                provenance:
                  "Catalog " +
                  object.kind +
                  " genomic footprint; not a validated repeat-copy count",
                metadata: object,
              });
          }
          cursor = page.next;
          E.assert(out.length < 50000, "Family element admission exceeded");
          await E.tick();
        } while (cursor !== null);
        return out;
      }
      E.assert(
        selector.kind !== "total",
        "Total coverage unions are not individual biological elements; use union mode",
      );
      for (const member of selector.members.filter(
        (m) => this.manifest.tracks[m.track].species === r.species,
      )) {
        const t = this.manifest.tracks[member.track];
        E.assert(
          t.countable || t.source.role === "annotation",
          "Coverage runs/envelopes do not define biological element counts",
        );
        for (const chunk of t.chunks[r.id] || []) {
          if (chunk.first >= b || chunk.max_end <= a) continue;
          const c = await this.data.core(t, r.id, chunk, signal);
          for (let i = 0; i < c.n; i++) {
            const match =
              member.column !== undefined
                ? c.column(member.column)[i] === member.value
                : member.mask != null
                  ? c.column(8)[i] & member.mask
                  : c.column(3)[i] === member.class_id;
            if (c.column(0)[i] >= b || c.column(1)[i] <= a || !match) continue;
            let row = await this.data.row(t, r.id, chunk, i, signal);
            row = await this.data.metadata(row, signal);
            const label = this.categories.get(id).label.toLowerCase(),
              gene = ["gene", "pseudogene"].includes(label),
              genePart = [
                "exon",
                "exon_raw",
                "intron",
                "cds",
                "utr",
                "ncrna",
                "five_prime_utr",
                "three_prime_utr",
              ].includes(label);
            if (!gene && !genePart && !t.countable)
              throw Error(
                "This annotation contains coverage footprints, not verified original elements; use union mode.",
              );
            if (t.source.format === "repeatmasker")
              E.assert(
                row.evidence.rm_id,
                "RepeatMasker insertion ID unavailable; use union mode instead of fragment counts",
              );
            const identity =
              t.source.format === "repeatmasker"
                ? `${t.id}:${row.evidence.rm_id}:${row.orientation}`
                : row.evidence.scientific_id ||
                  (gene ? row.label : null) ||
                  row.id;
            out.push({
              id: identity,
              originalId: row.id,
              record: key,
              start: row.start,
              end: row.end,
              segments: [[row.start, row.end]],
              strand: row.orientation,
              category: id,
              provenance: row.source_dataset,
              metadata: row,
            });
            E.assert(
              out.length < 50000,
              "Element detail admission limit: narrow range",
            );
          }
          await E.tick();
        }
      }
      return E.identityElements(out, this.categories.get(id).label);
    }
  }
  E.CompactSource = CompactSource;
})(Explorer);
