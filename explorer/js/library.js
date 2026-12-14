/* Device-only, transactional library. OPFS payloads; IndexedDB catalog/fallback. */
"use strict";
((E) => {
  const dbName = "kmeromics-explorer-local-v1";
  const req = (q) =>
    new Promise((resolve, reject) => {
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
  const done = (tx) =>
    new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () =>
        reject(tx.error || Error("Storage transaction aborted"));
    });
  const digest = (b) => new E.SHA256().update(b).digest();
  E.localDigest = digest;
  E.validateLocalMeta = (m) => {
    E.assert(
      m?.schema_version === "local-1" &&
        m.status === "ready" &&
        Array.isArray(m.records) &&
        m.records.length,
      "Incomplete or unsupported local genome catalog. Reimport this genome.",
    );
    let length = 0,
      blocks = 0;
    const ids = new Set();
    for (const r of m.records) {
      E.assert(
        typeof r.id === "string" &&
          !ids.has(r.id) &&
          Number.isSafeInteger(r.length) &&
          r.length >= 0,
        "Invalid local sequence catalog",
      );
      ids.add(r.id);
      length += r.length;
      blocks += Math.ceil(r.length / E.CHUNK);
    }
    E.assert(
      Number.isSafeInteger(length) &&
        length === m.totalLength &&
        m.files.filter((f) => f.kind === "sequence").length === blocks,
      "Incomplete local sequence index. Reimport this genome.",
    );
    const index = new Set();
    for (const f of m.files) {
      E.assert(
        Number.isSafeInteger(f.bytes) &&
          f.bytes >= 0 &&
          /^[a-f0-9]{64}$/.test(f.sha256),
        "Invalid local file checksum index",
      );
      const key = (f.container || m.id) + "/" + f.path;
      E.assert(!index.has(key), "Duplicate local file index");
      index.add(key);
    }
    for (let i = 0; i < m.records.length; i++)
      for (let j = 0; j < Math.ceil(m.records[i].length / E.CHUNK); j++)
        E.assert(
          index.has(m.id + `/seq/${i}-${j}.bin`),
          "Missing local sequence block index",
        );
    const fingerprint = E.hashText(
      E.stable(
        m.annotationFiles?.length
          ? {
              reference: m.referenceFingerprint,
              assembly: m.assembly,
              annotations: m.annotationFiles,
            }
          : { reference: m.referenceFingerprint, assembly: m.assembly },
      ),
    );
    E.assert(
      fingerprint === m.fingerprint,
      "Local dataset fingerprint is inconsistent. Reimport this genome.",
    );
  };
  class Library {
    static async open(options = {}) {
      E.assert(
        globalThis.indexedDB,
        "Local storage unavailable. Use temporary streaming mode.",
      );
      const q = indexedDB.open(dbName, 1);
      q.onupgradeneeded = () => {
        q.result.createObjectStore("catalog", { keyPath: "id" });
        q.result.createObjectStore("files");
      };
      const lib = new Library();
      lib.db = await req(q);
      lib.backend = "indexeddb";
      if (!options.forceIDB)
        try {
          lib.root = await (
            await navigator.storage.getDirectory()
          ).getDirectoryHandle("kmeromics-explorer-v1", { create: true });
          lib.backend = "opfs";
        } catch {}
      return lib;
    }
    async atomic(fn) {
      return globalThis.navigator?.locks
        ? navigator.locks.request(dbName, fn)
        : fn();
    }
    async catalog() {
      return req(
        this.db.transaction("catalog").objectStore("catalog").getAll(),
      );
    }
    async meta(id) {
      return req(this.db.transaction("catalog").objectStore("catalog").get(id));
    }
    async save(meta) {
      const tx = this.db.transaction("catalog", "readwrite"),
        finished = done(tx);
      tx.objectStore("catalog").put(meta);
      await finished;
    }
    async info() {
      const estimate =
        (await globalThis.navigator?.storage?.estimate?.()) || {};
      return {
        backend: this.backend,
        usage: estimate.usage ?? null,
        quota: estimate.quota ?? null,
        logical_bytes: (await this.catalog())
          .filter((x) => x.status === "ready")
          .reduce((n, x) => n + (x.bytes || 0), 0),
      };
    }
    async path(id, path, create = false) {
      E.assert(
        /^[a-zA-Z0-9_-]+$/.test(id) &&
          !path.split("/").some((x) => !x || x === "." || x === ".."),
        "Unsafe local path",
      );
      const parts = path.split("/");
      let dir = await this.root.getDirectoryHandle(id, { create });
      for (const p of parts.slice(0, -1))
        dir = await dir.getDirectoryHandle(p, { create });
      return dir.getFileHandle(parts.at(-1), { create });
    }
    async put(id, path, data, backend = this.backend) {
      if (!(data instanceof Blob)) data = new Blob([data]);
      if (backend === "opfs") {
        const h = await this.path(id, path, true),
          w = await h.createWritable();
        try {
          await w.write(data);
          await w.close();
        } catch (e) {
          await w.abort().catch(() => {});
          throw e;
        }
      } else {
        const tx = this.db.transaction("files", "readwrite"),
          finished = done(tx);
        tx.objectStore("files").put(data, id + "/" + path);
        await finished;
      }
      return data.size;
    }
    async get(id, path, backend = this.backend) {
      let data;
      if (backend === "opfs") {
        E.assert(
          this.root,
          "OPFS data is unavailable in this browser context. Reopen using the original HTTPS origin or reimport.",
        );
        data = await (await this.path(id, path)).getFile();
      } else
        data = await req(
          this.db
            .transaction("files")
            .objectStore("files")
            .get(id + "/" + path),
        );
      E.assert(data, "Missing local data: " + path);
      return data;
    }
    async remove(id, backend = this.backend) {
      if (backend === "opfs")
        await this.root.removeEntry(id, { recursive: true }).catch((e) => {
          if (e.name !== "NotFoundError") throw e;
        });
      const tx = this.db.transaction(["files", "catalog"], "readwrite"),
        finished = done(tx);
      tx.objectStore("files").delete(
        IDBKeyRange.bound(id + "/", id + "/\uffff"),
      );
      tx.objectStore("catalog").delete(id);
      await finished;
    }
    async clean() {
      // Never mistake another tab's active staging for an abandoned import.
      if (!globalThis.navigator?.locks) return;
      return this.atomic(async () => {
        const all = await this.catalog();
        for (const m of all) {
          if (m.backend === "opfs" && !this.root) continue;
          if (m.status === "deleting") {
            for (const c of new Set(
              (m.files || []).map((f) => f.container).filter(Boolean),
            ))
              await this.remove(c, (await this.meta(c))?.backend || m.backend);
            await this.remove(m.id, m.backend);
          } else if (
            ["staging", "payload"].includes(m.status) &&
            !all.some(
              (x) =>
                x.status === "ready" &&
                x.files?.some((f) => f.container === m.id),
            )
          )
            await this.remove(m.id, m.backend);
        }
      });
    }
    async checked(id, row, backend) {
      E.assert(row, "Local block index is incomplete. Reimport this genome.");
      const bytes = new Uint8Array(
        await (
          await this.get(row.container || id, row.path, row.backend || backend)
        ).arrayBuffer(),
      );
      E.assert(
        bytes.length === row.bytes && digest(bytes) === row.sha256,
        "Local data corrupt: " +
          row.path +
          ". Delete and reimport this genome.",
      );
      return bytes;
    }
    async verify(id, signal, progress = () => {}) {
      const m = await this.meta(id);
      E.assert(m?.status === "ready", "Incomplete local genome");
      E.validateLocalMeta(m);
      let n = 0;
      for (const row of m.files) {
        signal?.throwIfAborted();
        await this.checked(id, row, m.backend);
        progress({
          phase: "Checking local integrity",
          done: ++n,
          total: m.files.length,
          unit: "files",
        });
      }
      return { files: n, bytes: m.bytes, passed: true };
    }
  }
  E.Library = Library;
  // UCSC packing (T=0,C=1,A=2,G=3), with lossless block-local masks.
  E.encodeLocalBlock = (bytes) => {
    const packed = new Uint8Array(Math.ceil(bytes.length / 4)),
      unknown = [],
      soft = [],
      iupac = [];
    const runs = (out, test, value) => {
      let start = -1,
        last = null;
      for (let i = 0; i <= bytes.length; i++) {
        const v = i < bytes.length ? value(bytes[i]) : null,
          yes = i < bytes.length && test(bytes[i]);
        if (start >= 0 && (!yes || v !== last)) {
          out.push([start, i, last]);
          start = -1;
        }
        if (yes && start < 0) {
          start = i;
          last = v;
        }
      }
    };
    for (let i = 0; i < bytes.length; i++) {
      const c = String.fromCharCode(bytes[i]).toUpperCase(),
        code = { T: 0, C: 1, A: 2, G: 3 }[c] ?? 0;
      packed[i >> 2] |= code << (6 - 2 * (i & 3));
    }
    runs(
      unknown,
      (c) => !"ACGTacgt".includes(String.fromCharCode(c)),
      () => 0,
    );
    runs(
      soft,
      (c) => c >= 97 && c <= 122,
      () => 0,
    );
    runs(
      iupac,
      (c) => !"ACGTNacgtn".includes(String.fromCharCode(c)),
      (c) => String.fromCharCode(c).toUpperCase().charCodeAt(0),
    );
    const size =
        24 +
        packed.length +
        unknown.length * 8 +
        soft.length * 8 +
        iupac.length * 12,
      buffer = new ArrayBuffer(size),
      v = new DataView(buffer);
    [
      0x314c504b,
      bytes.length,
      packed.length,
      unknown.length,
      soft.length,
      iupac.length,
    ].forEach((x, i) => v.setUint32(i * 4, x, true));
    new Uint8Array(buffer, 24, packed.length).set(packed);
    let at = 24 + packed.length;
    for (const [rows, n] of [
      [unknown, 2],
      [soft, 2],
      [iupac, 3],
    ])
      for (const row of rows)
        for (let j = 0; j < n; j++) {
          v.setUint32(at, row[j], true);
          at += 4;
        }
    return new Uint8Array(buffer);
  };
  E.decodeLocalBlock = (bytes, start, a, b) => {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    E.assert(
      v.getUint32(0, true) === 0x314c504b,
      "Invalid local sequence block",
    );
    const length = v.getUint32(4, true),
      n = v.getUint32(8, true),
      counts = [12, 16, 20].map((x) => v.getUint32(x, true));
    E.assert(
      n === Math.ceil(length / 4) &&
        24 + n + counts[0] * 8 + counts[1] * 8 + counts[2] * 12 ===
          bytes.length,
      "Invalid local block lengths",
    );
    let at = 24 + n;
    const runs = counts.map((count, i) => {
      // Each run table is disjoint and sorted by the streaming encoder.
      // Pass only runs touching this slice, retaining their absolute bounds.
      const rows = [], width = i === 2 ? 12 : 8;
      let left = 0, right = count;
      while (left < right) {
        const mid = (left + right) >>> 1;
        if (v.getUint32(at + mid * width + 4, true) + start <= a)
          left = mid + 1;
        else right = mid;
      }
      for (let x = left; x < count; x++) {
        const offset = at + x * width,
          lo = v.getUint32(offset, true) + start;
        if (lo >= b) break;
        const hi = v.getUint32(offset + 4, true) + start;
        rows.push(
          i === 2
            ? [lo, hi, String.fromCharCode(v.getUint32(offset + 8, true))]
            : [lo, hi],
        );
      }
      at += count * width;
      return rows;
    });
    return {
      packed: bytes.subarray(
        24 + Math.floor((a - start) / 4),
        24 + Math.ceil((b - start) / 4),
      ),
      start: a,
      length: b - a,
      baseOffset: (a - start) % 4,
      unknown: runs[0],
      soft: runs[1],
      iupac: runs[2],
    };
  };
  class PreparedSource extends E.LocalSource {
    constructor(lib, meta) {
      super(
        { name: meta.originalFileName, size: meta.originalBytes },
        meta.name,
        meta.assembly,
      );
      E.validateLocalMeta(meta);
      this.lib = lib;
      this.localMeta = meta;
      this.localId = meta.id;
      this.records = meta.records;
      this.id = meta.sourceId;
      this.fingerprint = meta.fingerprint;
      this.referenceFingerprint = meta.referenceFingerprint;
      this.annotationFiles = meta.annotationFiles || [];
      this.categories = new Map((meta.categories || []).map((x) => [x.id, x]));
      this.prepared = true;
      this.diagnostics = { reopened: true };
      this.residentBytes = JSON.stringify(meta).length * 2;
      this.blockIndex = new Map(
        meta.files.filter((x) => x.kind === "sequence").map((x) => [x.path, x]),
      );
    }
    descriptor() {
      return {
        ...super.descriptor(),
        annotationReports: (this.localMeta.annotationReports || []).map(
          ({ pages, unknown, ...r }) => ({
            ...r,
            unknown_regions: unknown?.length || 0,
          }),
        ),
        prepared: true,
        refseq: this.localMeta.refseq,
        localId: this.localId,
        organism: this.localMeta.organism || "",
        localBytes: this.localMeta.bytes,
        importedAt: this.localMeta.importedAt,
        backend: this.localMeta.backend,
        originalImportTimings: this.localMeta.importTimings,
        referenceSourceId: this.localMeta.referenceSourceId,
      };
    }
    async *chunks(key, a, b, signal, task = {}) {
      const r = this.records.find((x) => x.key === key);
      E.assert(
        r && a >= 0 && a <= b && b <= r.length,
        "Invalid local genome range",
      );
      const ri = this.records.indexOf(r);
      for (let x = Math.floor(a / E.CHUNK) * E.CHUNK; x < b; x += E.CHUNK) {
        signal?.throwIfAborted();
        const path = `seq/${ri}-${x / E.CHUNK}.bin`;
        let bytes = this.cache.get(path);
        if (!bytes) {
          const at = performance.now();
          bytes = await this.lib.checked(
            this.localId,
            this.blockIndex.get(path),
            this.localMeta.backend,
          );
          E.addTiming(
            task.timings,
            "local_block_read_ms",
            performance.now() - at,
          );
          while (
            this.cacheBytes + bytes.length > 4 * 1048576 &&
            this.cache.size
          ) {
            const first = this.cache.keys().next().value;
            this.cacheBytes -= this.cache.get(first).length;
            this.cache.delete(first);
          }
          this.cache.set(path, bytes);
          this.cacheBytes += bytes.length;
        } else {
          this.cache.delete(path);
          this.cache.set(path, bytes);
        }
        yield E.decodeLocalBlock(
          bytes,
          x,
          Math.max(x, a),
          Math.min(x + E.CHUNK, b),
        );
      }
    }
    async persist() {
      this.localMeta.name = this.name;
      this.localMeta.categories = [...this.categories.values()].map(
        ({ elements, ...c }) => c,
      );
      this.localMeta.annotationFiles = this.annotationFiles;
      this.localMeta.fingerprint = this.fingerprint;
      await this.lib.save(this.localMeta);
    }
  }
  E.PreparedSource = PreparedSource;
  E.prepareLocal = async (spec, task) => {
    const lib = await Library.open(spec.storageOptions);
    return lib.atomic(async () => {
      const id = "g_" + crypto.randomUUID().replaceAll("-", ""),
        meta = {
          id,
          schema_version: "local-1",
          backend: lib.backend,
          status: "staging",
          name: spec.name || spec.file.name,
          assembly: spec.assembly || "User supplied; assembly unspecified",
          organism: spec.organism || "",
          refseq: spec.refseq,
          originalFileName: spec.file.name,
          originalBytes: spec.file.size,
          importedAt: new Date().toISOString(),
          files: [],
          records: [],
          bytes: 0,
        };
      await lib.save(meta);
      const started = performance.now(),
        hash = new E.SHA256();
      let ri = -1,
        total = 0;
      const metrics = {},
        recordIds = new Set();
      let catalogBytes = 0;
      try {
        for await (const event of E.scanFasta(spec.file, {
          signal: task.signal,
          hash,
          metrics,
          progress: task.progress,
        })) {
          task.signal.throwIfAborted();
          if (event.type === "record") {
            E.assert(
              !recordIds.has(event.id),
              "Duplicate FASTA identifier " + event.id,
            );
            catalogBytes += event.header.length * 2 + 256;
            recordIds.add(event.id);
            E.assert(
              catalogBytes < 8 * 1048576,
              "Sequence catalog exceeds 8 MiB; use fewer records per dataset",
            );
            ri++;
            meta.records.push({
              id: event.id,
              header: event.header,
              key: "user|" + event.id,
              species: "user",
              assembly: meta.assembly,
              length: 0,
              available: [],
              analyzed: null,
            });
          }
          if (event.type === "end") {
            meta.records[ri].length = event.length;
            meta.records[ri].available = [[0, event.length]];
            total += event.length;
            E.assert(
              Number.isSafeInteger(total),
              "Combined lengths exceed safe browser coordinates",
            );
          }
          if (event.type === "data") {
            task.progress({
              phase: "Encoding twoBit block",
              record: event.record,
              bases: total + event.start + event.bytes.length,
            });
            const at = performance.now(),
              data = E.encodeLocalBlock(event.bytes);
            E.addTiming(metrics, "two_bit_encode_ms", performance.now() - at);
            const path = `seq/${ri}-${event.start / E.CHUNK}.bin`;
            task.progress({
              phase: "Writing local sequence blocks",
              record: event.record,
              bases: total + event.start + event.bytes.length,
            });
            const before = performance.now();
            await lib.put(id, path, data, meta.backend);
            E.addTiming(metrics, "local_write_ms", performance.now() - before);
            meta.files.push({
              path,
              kind: "sequence",
              bytes: data.length,
              sha256: digest(data),
            });
            meta.bytes += data.length;
            await E.tick();
          }
        }
        E.assert(meta.records.length, "No FASTA records");
        task.signal.throwIfAborted();
        task.progress({ phase: "Preparing local catalog" });
        meta.referenceFingerprint = hash.digest();
        meta.fingerprint = E.hashText(
          E.stable({
            reference: meta.referenceFingerprint,
            assembly: meta.assembly,
          }),
        );
        meta.referenceSourceId = "local-" + meta.fingerprint.slice(0, 16);
        meta.sourceId = meta.referenceSourceId + ":" + id;
        meta.status = "ready";
        metrics.load_total_ms = performance.now() - started;
        meta.importTimings = { ...metrics };
        meta.totalLength = total;
        meta.annotationFiles = [];
        meta.categories = [];
        await lib.save(meta);
        const source = new PreparedSource(lib, meta);
        source.diagnostics = metrics;
        return source;
      } catch (error) {
        await lib.remove(id, meta.backend);
        if (error.name === "QuotaExceededError")
          throw Error(
            "Local storage quota exceeded. Incomplete import was removed. Free space or choose temporary streaming mode.",
          );
        throw error;
      }
    });
  };
})(Explorer);
/* Catalog mutations publish the new owning manifest before reclaiming payloads. */
Explorer.Library.prototype.deleteGenome = async function (id) {
  return this.atomic(async () => {
    const m = await this.meta(id);
    Explorer.assert(m?.status === "ready", "Local genome missing");
    m.status = "deleting";
    await this.save(m);
    for (const container of new Set(
      m.files.map((f) => f.container).filter(Boolean),
    ))
      await this.remove(
        container,
        (await this.meta(container))?.backend || m.backend,
      );
    await this.remove(id, m.backend);
    return true;
  });
};
Explorer.Library.prototype.removeAnnotations = async function (id) {
  return this.atomic(async () => {
    const m = await this.meta(id);
    Explorer.assert(m?.status === "ready", "Local genome missing");
    const containers = [
      ...new Set(
        m.files.filter((f) => f.kind !== "sequence").map((f) => f.container),
      ),
    ];
    m.files = m.files.filter((f) => f.kind === "sequence");
    m.bytes = m.files.reduce((n, f) => n + f.bytes, 0);
    m.annotationFiles = [];
    m.annotationShards = [];
    m.annotationAttributeGroups = {};
    m.annotationReports = [];
    m.categories = [];
    m.fingerprint = Explorer.hashText(
      Explorer.stable({
        reference: m.referenceFingerprint,
        assembly: m.assembly,
      }),
    );
    await this.save(m);
    for (const c of containers)
      await this.remove(c, (await this.meta(c))?.backend || m.backend);
    return m;
  });
};
Explorer.remoteFile = async function (url, signal) {
  const parsed = new URL(url);
  Explorer.assert(
    /^https?:$/.test(parsed.protocol),
    "FASTA URL must use HTTP or HTTPS",
  );
  let initial = await fetch(parsed, { signal });
  Explorer.assert(initial.ok, "Source URL returned HTTP " + initial.status);
  const encoding = initial.headers.get("Content-Encoding") || "",
    file = {
      name:
        decodeURIComponent(parsed.pathname.split("/").at(-1)) || "remote.fa",
      size:
        !encoding && initial.headers.get("Content-Length")
          ? Number(initial.headers.get("Content-Length"))
          : null,
      streamOnly: true,
    };
  file.isGzip =
    (/\.gz$/i.test(file.name) ||
      (initial.headers.get("Content-Type") || "").includes("gzip")) &&
    !encoding.includes("gzip");
  const stream = (a, b) => {
    const ctrl = new AbortController();
    let reader,
      position = a || 0,
      skip = 0;
    return new ReadableStream(
      {
        async pull(c) {
          try {
            if (!reader) {
              let response;
              if (a === undefined && initial) {
                response = initial;
                initial = null;
              } else
                response = await fetch(parsed, {
                  signal: ctrl.signal,
                  headers:
                    a === undefined ? {} : { Range: `bytes=${a}-${b - 1}` },
                });
              Explorer.assert(
                response.ok,
                "Source URL returned HTTP " + response.status,
              );
              if (a !== undefined && response.status !== 206) skip = a;
              reader = response.body.getReader();
            }
            for (;;) {
              const { value, done } = await reader.read();
              if (done) {
                c.close();
                return;
              }
              let bytes = value;
              if (skip) {
                const n = Math.min(skip, bytes.length);
                skip -= n;
                bytes = bytes.subarray(n);
              }
              if (b !== undefined)
                bytes = bytes.subarray(0, Math.max(0, b - position));
              if (bytes.length) {
                position += bytes.length;
                c.enqueue(bytes);
                if (b !== undefined && position >= b) {
                  await reader.cancel();
                  c.close();
                }
                return;
              }
            }
          } catch (e) {
            c.error(
              Error(
                "Cannot read source URL. Check CORS/access permissions or download the file and load it locally. " +
                  e.message,
              ),
            );
          }
        },
        async cancel() {
          ctrl.abort();
          await reader?.cancel();
        },
      },
      { highWaterMark: 0 },
    );
  };
  file.stream = () => stream();
  file.slice = (a, b) => ({ stream: () => stream(a, b) });
  return file;
};
