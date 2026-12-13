/* Worker adapter. Preserve source IDs, object boundaries and assembly scope. */
"use strict";
Explorer.geneCatalog = async (source, task) => {
  const E = Explorer,
    id = source.geneSelector || "gene";
  const category = source.categories.get(id);
  E.assert(
    category,
    "Gene annotation unavailable. Add a gene annotation in Overview.",
  );
  const rows = [],
    seen = new Set(),
    unavailable = [],
    partial = [];
  const available =
    category.availableRecords && new Set(category.availableRecords);
  const attributes = new Map(),
    started = performance.now();
  const metrics = {
    attribute_pages: 0,
    cached_shards: 0,
    cache_bytes_written: 0,
  };
  attributes.metrics = metrics;
  let index = 0;
  for (const r of source.records) {
    task.signal.throwIfAborted();
    if (index % 100 === 0 || source.records.length < 100) {
      task.progress({
        phase: "Reading gene properties",
        record: r.id,
        done: index,
        total: source.records.length,
      });
      await E.tick();
    }
    index++;
    const ranges =
      source.kind === "compact"
        ? r.analyzed
        : available && !available.has(r.key)
          ? []
          : category.availableRanges?.[r.key] || [[0, r.length]];
    if (!ranges.length) {
      unavailable.push(r.key);
      continue;
    }
    if (!E.complete(ranges, 0, r.length)) partial.push(r.key);
    for (const [a, b] of ranges) {
      const objects = source.prepared
        ? source.annotationObjects(
            id,
            r.key,
            a,
            b,
            task.signal,
            "geneView",
            attributes,
          )
        : source.kind === "compact"
          ? await source.objects(id, r.key, a, b, task.signal)
          : category.elements.get(r.key) || [];
      for await (const o of objects) {
        if (o.start >= b || o.end <= a) continue;
        const key = JSON.stringify([r.key, o.id, o.strand]);
        if (seen.has(key)) continue;
        seen.add(key);
        const evidence = o.metadata?.evidence;
        const data =
          o.attributes?.[0] ||
          (typeof evidence?.attributes === "string" &&
          evidence.attributes.includes("=")
            ? E.gffAttributes(evidence.attributes)
            : evidence || {});
        const properties =
          source.prepared && data.localAttribute && data.geneView
            ? data.geneView
            : E.geneProperties(data);
        rows.push({
          key,
          id: o.scientificId || o.id,
          record: r.key,
          reference: r.id,
          name: properties.name || o.metadata?.label || "",
          evidence: data.inference
            ? "Inferred span"
            : source.kind === "compact"
              ? "Package"
              : "Annotated",
          strand: o.strand || ".",
          biotype: properties.biotype,
          start: o.start,
          end: o.end,
          length: o.end - o.start,
          segments: o.segments,
        });
      }
    }
  }
  metrics.lookup_ms = performance.now() - started;
  return { rows, unavailable, partial, metrics };
};

// Build a disposable projection from the accepted annotation objects, one reference at a time.
((E) => {
  const types = ["transcripts", "exons", "introns", "cds", "utr5", "utr3"];
  const transcript = /^(?:transcript|primary_transcript|[a-z_]*rna)$/i;
  const lengths = (parts) => parts.reduce((s, [a, b]) => s + b - a, 0);
  const ordered = (a, b) => a[0] - b[0] || a[1] - b[1];
  const overlap = (parts) => parts.some(([a], i) => i && a < parts[i - 1][1]);
  const unique = (a) => [...new Set(a)];
  const raw = (id) => id.slice(id.indexOf(":") + 1);
  const common = (
    r,
    id,
    key,
    strand,
    parts,
    start = parts[0][0],
    end = parts.at(-1)[1],
  ) => ({
    record: r.key,
    reference: r.id,
    id,
    key,
    strand,
    segments: parts,
    start,
    end,
    span: end - start,
    length: parts.length ? lengths(parts) : null,
    name: "",
    evidence: "Annotated",
    geneKeys: [],
    txKeys: [],
  });
  function properties(row, o) {
    const a = o.attributes?.[0] || {};
    row.name = a.Name || a.transcript_name || a.exon_name || "";
    row.biotype =
      a.transcript_biotype || a.transcript_type || a.biotype || a.gene_biotype;
    if (a.inference) row.evidence = "Inferred span";
    return row;
  }
  E.associatedRows = async (source, r, task) => {
    const result = Object.fromEntries(types.map((t) => [t, []])),
      models = new Map(),
      exonRows = new Map(),
      gaps = new Map(),
      pages = new Map(),
      issues = {};
    function issue(key) {
      issues[key] = (issues[key] || 0) + 1;
    }
    async function* read(id) {
      const category = source.categories.get(id);
      if (!category) return;
      const objects = source.prepared
        ? source.annotationObjects(
            id,
            r.key,
            0,
            r.length,
            task.signal,
            true,
            pages,
          )
        : category.elements?.get(r.key) || [];
      for await (const o of objects) {
        task.signal.throwIfAborted();
        yield o;
      }
    }
    // Circular GFF3 features can use virtual coordinates beyond the origin.
    const normalize = ([a, b]) =>
      a >= r.length
        ? [[a - r.length, b - r.length]]
        : b > r.length
          ? [
              [a, r.length],
              [0, b - r.length],
            ]
          : [[a, b]];
    function circular(row) {
      if (row.end > r.length) {
        row.spanSegments = normalize([row.start, row.end]);
        row.segments = row.segments.flatMap(normalize);
        row.start = row.spanSegments[0][0];
        row.end = row.spanSegments.at(-1)[1];
      }
    }
    const namespace = (o) => o.id.slice(0, o.id.indexOf(":") + 1);
    for (const id of source.categories.keys())
      if (transcript.test(id)) {
        for await (const o of read(id)) {
          const a = o.attributes?.[0] || {};
          const parents = a.gene_id && !a.ID ? [a.gene_id] : o.parents || [];
          const row = properties(
            common(
              r,
              o.scientificId || raw(o.id),
              o.id,
              o.strand,
              [],
              o.start,
              o.end,
            ),
            o,
          );
          row.geneKeys = parents
            .filter((p) => namespace(o) + p !== o.id)
            .map((p) => namespace(o) + p);
          const cols = o.sourceRows?.[0];
          if (cols && +cols[4] > r.length) {
            row.start = +cols[3] - 1;
            row.end = +cols[4];
            row.span = row.end - row.start;
          }
          models.set(o.id, {
            row,
            trans: /trans-splicing/i.test(a.exception || ""),
            exons: [],
            cds: [],
            utr5: [],
            utr3: [],
            utr: [],
            partial:
              a.partial === "true" ||
              a.start_range ||
              a.end_range ||
              a.exception,
          });
        }
      }
    for (const id of [
      "exon",
      "cds",
      "five_prime_utr",
      "three_prime_utr",
      "utr",
    ]) {
      for await (const o of read(id)) {
        const ns = namespace(o),
          ids = unique((o.parents || []).map((p) => ns + p));
        const parents = ids.filter(
          (p) =>
            models.has(p) &&
            (models.get(p).trans || models.get(p).row.strand === o.strand),
        );
        if (!parents.length) issue(id + " without resolved transcript");
        if (
          !parents.length &&
          ["five_prime_utr", "three_prime_utr"].includes(id)
        ) {
          // A typed orphan is still a valid interval, never infer a transcript by proximity.
          const row = properties(
            common(r, o.scientificId || raw(o.id), o.id, o.strand, o.segments),
            o,
          );
          row.evidence = "Annotated · unassigned";
          result[id === "five_prime_utr" ? "utr5" : "utr3"].push(row);
        }
        if (id === "exon") {
          const identity = ns + o.segments.join(";") + ":" + o.strand;
          let row = exonRows.get(identity);
          if (!row) {
            row = properties(
              common(
                r,
                o.scientificId || raw(o.id),
                identity,
                o.strand,
                o.segments,
              ),
              o,
            );
            row.aliases = [];
            row.ordinals = [];
            exonRows.set(identity, row);
            result.exons.push(row);
            if (o.segments.length > 1) {
              row.spanSegments = o.segments;
              row.span = row.length;
            }
          }
          row.aliases = unique([...row.aliases, ...(o.memberIds || [row.id])]);
          row.geneKeys = unique([
            ...row.geneKeys,
            ...ids.filter((p) => !models.has(p)),
          ]);
          for (const p of parents) {
            if (row.txKeys.includes(p)) continue;
            row.txKeys.push(p);
            const m = models.get(p),
              shift =
                m.row.end > r.length && row.start < m.row.start ? r.length : 0;
            m.exons.push(
              shift
                ? { ...row, start: row.start + shift, end: row.end + shift }
                : row,
            );
          }
        } else
          for (const p of parents) {
            const m = models.get(p);
            if (id === "cds") {
              const parts = o.sourceRows?.length
                ? o.sourceRows.map((c) => [+c[3] - 1, +c[4], c[7]])
                : E.codingParts.get(o) || o.segments.map(([a, b]) => [a, b, o.phase]);
              m.cds.push(...parts);
              m.coding = o;
              if (
                o.attributes?.some(
                  (a) =>
                    a.partial === "true" ||
                    a.exception ||
                    a.start_range ||
                    a.end_range ||
                    a.pseudo === "true",
                )
              )
                m.partial = true;
            } else
              m[
                id === "five_prime_utr"
                  ? "utr5"
                  : id === "three_prime_utr"
                    ? "utr3"
                    : "utr"
              ].push(o);
          }
      }
    }
    for (const [key, m] of models) {
      const t = m.row,
        reverse = t.strand === "-",
        oriented = reverse || t.strand === "+";
      const ex = m.exons.sort((a, b) => a.start - b.start),
        segments = ex.map((e) => [e.start, e.end]);
      const valid =
        !m.trans &&
        ex.length &&
        !overlap(segments) &&
        ex.every((e) => e.start >= t.start && e.end <= t.end);
      if (valid) {
        t.segments = segments;
        t.length = lengths(segments);
        t.exonCount = ex.length;
        t.intronCount = 0;
        for (let i = 0; i < ex.length; i++) {
          const e = ex[i];
          if (oriented) e.ordinals.push([key, reverse ? ex.length - i : i + 1]);
          if (!i || ex[i - 1].end === e.start) continue;
          const a = ex[i - 1].end,
            b = e.start,
            k =
              key.slice(0, key.indexOf(":") + 1) + a + ":" + b + ":" + t.strand;
          if (!gaps.has(k))
            gaps.set(k, {
              ...common(r, raw(k), k, t.strand, [[a, b]]),
              ordinals: [],
              evidence: "Reconstructed",
            });
          const gap = gaps.get(k);
          gap.txKeys.push(key);
          t.intronCount++;
        }
        let rank = 0;
        for (let i = 1; i < ex.length; i++) {
          const a = ex[i - 1].end,
            b = ex[i].start;
          if (a === b || !oriented) continue;
          const gap = gaps.get(
            key.slice(0, key.indexOf(":") + 1) + a + ":" + b + ":" + t.strand,
          );
          gap.ordinals.push([key, reverse ? t.intronCount - rank : rank + 1]);
          rank++;
        }
      } else issue("Transcript without unambiguous exon chain");
      if (m.trans) {
        t.unresolved = true;
        t.span = null;
        issue("Trans-splicing · order unresolved");
      }
      result.transcripts.push(t);
      const build = (kind, parts, objects) => {
        const row = common(
          r,
          objects?.[0].scientificId || t.id,
          key,
          t.strand,
          parts,
        );
        row.txKeys = [key];
        row.geneKeys = t.geneKeys;
        if (objects) {
          properties(row, objects[0]);
          row.aliases = unique(
            objects.flatMap((o) => o.memberIds || [o.scientificId]),
          );
        } else row.evidence = "Reconstructed";
        result[kind].push(row);
        return row;
      };
      const cds = m.cds.sort(ordered);
      if (overlap(cds)) {
        issue("Overlapping CDS segments");
        continue;
      }
      if (cds.length) {
        const row = build(
          "cds",
          cds.map(([a, b]) => [a, b]),
          [m.coding],
        );
        row.phases = cds.map((p) => p[2]);
        if (m.trans) {
          row.unresolved = true;
          row.span = null;
          row.length = null;
        }
      }
      const left = cds[0]?.[0],
        right = cds.at(-1)?.[1];
      const safe =
        valid &&
        !m.coding?.attributes?.some((a) => a.transcript_id && !a.ID) &&
        oriented &&
        !m.partial &&
        cds.length &&
        cds.every(([a, b]) => ex.some((e) => a >= e.start && b <= e.end)) &&
        lengths(cds) ===
          lengths(
            segments.map(([a, b]) => [
              Math.max(a, left),
              Math.max(Math.max(a, left), Math.min(b, right)),
            ]),
          );
      for (const u of m.utr) {
        if (!oriented || !cds.length || !(u.end <= left || u.start >= right)) {
          issue("Unresolved UTR polarity");
          m.partial = true;
          continue;
        }
        m[u.end <= left !== reverse ? "utr5" : "utr3"].push(u);
      }
      for (const kind of ["utr5", "utr3"]) {
        const before = (kind === "utr5") !== reverse;
        if (m[kind].length) {
          const parts = E.union(m[kind].flatMap((o) => o.segments));
          if (
            (valid &&
              !parts.every(([a, b]) =>
                ex.some((e) => a >= e.start && b <= e.end),
              )) ||
            (oriented &&
              cds.length &&
              !parts.every(([a, b]) => (before ? b <= left : a >= right)))
          ) {
            issue("Conflicting UTR");
            continue;
          }
          build(kind, parts, m[kind]);
        } else if (safe && !m.partial) {
          const parts = segments
            .map(([a, b]) =>
              before ? [a, Math.min(b, left)] : [Math.max(a, right), b],
            )
            .filter(([a, b]) => b > a);
          if (parts.length) build(kind, parts, null);
        } else if (cds.length) issue("Unresolved " + kind);
      }
    }
    result.introns = [...gaps.values()];
    for (const rows of Object.values(result))
      for (const row of rows) {
        circular(row);
        if (row.ordinals) {
          row.geneKeys = unique([
            ...row.geneKeys,
            ...row.txKeys.flatMap((p) => models.get(p).row.geneKeys),
          ]);
          row.ordinal = unique(row.ordinals.map(([, n]) => String(n)));
        }
        row.parentGene = row.geneKeys.map(raw);
        row.parentTranscript = row.txKeys.map(raw);
      }
    return { result, issues };
  };
  E.associatedCatalog = async (source, kind, task) => {
    E.assert(types.includes(kind), "Unknown element type");
    E.assert(
      source.kind !== "compact",
      "Transcript relationships require a local GFF3/GTF annotation.",
    );
    const started = performance.now(),
      rows = [],
      partial = [],
      unavailable = [],
      metrics = { cached_shards: 0, cache_bytes_written: 0 },
      issues = {};

    for (const [i, r] of source.records.entries()) {
      task.signal.throwIfAborted();
      task.progress({
        phase: "Opening associated elements",
        record: r.id,
        done: i,
        total: source.records.length,
        unit: "references",
      });
      const container = source.localMeta?.annotationShards?.find(
        (s) => s.record === r.key,
      )?.container;
      const path = "view/associated-v3/" + source.fingerprint + "/" + i + "/";
      let data;
      if (container)
        try {
          const blob = await source.lib.get(
            container,
            path + kind,
            "indexeddb",
          );
          const bytes = new Uint8Array(await blob.slice(64).arrayBuffer());
          if (E.localDigest(bytes) === (await blob.slice(0, 64).text())) {
            data = JSON.parse(
              await new Response(
                new Blob([bytes])
                  .stream()
                  .pipeThrough(new DecompressionStream("gzip")),
              ).text(),
            );
            metrics.cached_shards++;
          }
        } catch {
          /* Missing or damaged disposable projection. */
        }
      if (!data) {
        const built = await E.associatedRows(source, r, task);
        data = { rows: built.result[kind], issues: built.issues };
        if (container && globalThis.CompressionStream)
          for (const type of types) {
            task.signal.throwIfAborted();
            try {
              const bytes = new Uint8Array(
                await new Response(
                  new Blob([
                    JSON.stringify({
                      rows: built.result[type],
                      issues: built.issues,
                    }),
                  ])
                    .stream()
                    .pipeThrough(new CompressionStream("gzip")),
                ).arrayBuffer(),
              );
              metrics.cache_bytes_written += await source.lib.put(
                container,
                path + type,
                new Blob([E.localDigest(bytes), bytes]),
                "indexeddb",
              );
            } catch {
              metrics.cache_write_failures =
                (metrics.cache_write_failures || 0) + 1;
            }
          }
      }
      if (!data.rows.length) unavailable.push(r.key);
      if (Object.keys(data.issues).length) {
        partial.push(r.key);
        issues[r.id] = data.issues;
      }
      for (const row of data.rows) {
        row.key = JSON.stringify([r.key, row.key, row.strand]);
        rows.push(row);
      }
    }
    metrics.lookup_ms = performance.now() - started;
    return { rows, partial, unavailable, metrics, issues };
  };
})(Explorer);
