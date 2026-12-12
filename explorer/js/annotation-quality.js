/* Format-aware validation and conservative dependency quarantine, independent of UI/storage. */
"use strict";
((E) => {
  E.annotationKind = (t) =>
    ({
      mrna: "transcript",
      transcript: "transcript",
      cds: "cds",
      five_prime_utr: "five_prime_utr",
      three_prime_utr: "three_prime_utr",
    })[String(t).toLowerCase()] || String(t).toLowerCase();
  E.annotationFormat = (name) => {
    const ext = name
      .replace(/\.gz$/i, "")
      .match(/\.(gff3?|gtf|bed|out)$/i)?.[1]
      ?.toLowerCase();
    return ext === "gff" ? "gff3" : ext === "out" ? "repeatmasker" : ext;
  };
  const own = (map, key) =>
    Object.prototype.hasOwnProperty.call(map || {}, key) ? map[key] : key;
  const related = [
    "gene",
    "transcript",
    "exon",
    "intron",
    "cds",
    "utr",
    "five_prime_utr",
    "three_prime_utr",
  ];
  E.inspectAnnotation = (raw, line, format, records, options = {}) => {
    if (!raw.trim() || raw.startsWith("#") || /^(track|browser)\s/.test(raw))
      return null;
    const r = {
      line,
      rawId: null,
      parents: [],
      format,
      category: "unknown",
      reference: null,
      record: null,
      start: null,
      end: null,
      strand: ".",
      phase: ".",
      documented: false,
      part: null,
      errors: [],
      signature: options.light ? null : E.hashText(raw),
    };
    const fail = (code, message) => r.errors.push({ code, message });
    try {
      const v =
        format === "repeatmasker" ? raw.trim().split(/\s+/) : raw.split("\t");
      if (format === "repeatmasker" && !/^\d+$/.test(v[0])) return null;
      r.reference = v[format === "repeatmasker" ? 4 : 0] || null;
      const record = records.get(own(options.aliases, r.reference));
      r.record = record?.key || null;
      if (!record)
        fail(
          "UNKNOWN_REFERENCE",
          "Reference identifier is absent from FASTA: " + r.reference,
        );
      if (format === "gff3" || format === "gtf") {
        r.category = E.annotationKind(v[2] || "unknown");
        r.strand = v[6] || ".";
        r.phase = v[7] || ".";
        r.start = Number(v[3]) - 1;
        r.end = Number(v[4]);
        if (v.length !== 9) throw Error("Expected nine tab-separated fields");
        const attrs =
          format === "gtf" ? E.gtfAttributes(v[8]) : E.gffAttributes(v[8]);
        r.rawId =
          attrs.ID ||
          (r.category === "gene"
            ? attrs.gene_id
            : r.category === "transcript"
              ? attrs.transcript_id
              : null) ||
          null;
        r.documented = String(attrs.exception || "").includes("trans-splicing");
        r.part = attrs.part || null;
        r.gene = attrs.gene_id || null;
        r.transcript = attrs.transcript_id || null;
        r.parents =
          format === "gtf"
            ? r.category === "gene"
              ? []
              : [
                  r.category === "transcript"
                    ? attrs.gene_id
                    : attrs.transcript_id || attrs.gene_id,
                ].filter(Boolean)
            : (
                v[8]
                  .split(";")
                  .find((s) => s.startsWith("Parent="))
                  ?.slice(7) || ""
              )
                .split(",")
                .filter(Boolean)
                .map(decodeURIComponent);
        if (![".", "0", "1", "2"].includes(r.phase))
          fail("INVALID_PHASE", "Invalid CDS phase: " + r.phase);
      } else if (format === "bed") {
        if (v.length < 3)
          throw Error("BED requires at least three tab-separated fields");
        r.category = options.bedCategory || "intervals";
        r.start = Number(v[1]);
        r.end = Number(v[2]);
        r.strand = v[5] || ".";
        r.rawId = v[3] && v[3] !== "." ? v[3] : null;
        if (v.length >= 12) {
          const n = Number(v[9]),
            sizes = v[10].split(",").filter(Boolean).map(Number),
            offsets = v[11].split(",").filter(Boolean).map(Number);
          if (
            n !== sizes.length ||
            n !== offsets.length ||
            !sizes.every(
              (size, i) =>
                Number.isSafeInteger(size) &&
                size > 0 &&
                Number.isSafeInteger(offsets[i]) &&
                offsets[i] >= 0 &&
                r.start + offsets[i] + size <= r.end,
            )
          )
            fail("INVALID_BLOCKS", "Invalid BED12 blocks");
        }
      } else if (format === "repeatmasker") {
        r.category = "repeatmasker";
        r.start = Number(v[5]) - 1;
        r.end = Number(v[6]);
        r.strand = v[8] === "C" ? "-" : v[8];
        r.rawId = "RM:" + (v[14] || line);
      } else throw Error("Unsupported annotation format");
      if (!["+", "-", ".", "?"].includes(r.strand))
        fail("INVALID_STRAND", "Invalid orientation: " + r.strand);
      if (
        record &&
        options.circular?.has(record.id) &&
        Number.isSafeInteger(r.start) &&
        Number.isSafeInteger(r.end) &&
        r.start >= 0 &&
        r.start < r.end &&
        r.end > record.length &&
        r.end <= 2 * record.length
      ) {
        r.circular = true;
        r.originalCoordinates = [r.start, r.end];
        r.segments =
          r.start >= record.length
            ? [[r.start - record.length, r.end - record.length]]
            : [
                [r.start, record.length],
                [0, r.end - record.length],
              ];
      }
      if (
        !Number.isSafeInteger(r.start) ||
        !Number.isSafeInteger(r.end) ||
        r.start < 0 ||
        r.start >= r.end ||
        (record && r.end > record.length && !r.circular)
      )
        fail(
          "INVALID_COORDINATES",
          "Coordinates cannot be used without changing the source record",
        );
    } catch (error) {
      fail("MALFORMED_RECORD", error.message);
    }
    r.key = ["bed", "repeatmasker"].includes(format)
      ? "@" + line
      : format === "gtf"
        ? r.category === "gene"
          ? "gene:" + r.rawId
          : r.category === "transcript"
            ? "tx:" + r.rawId
            : "@" + line
        : r.rawId || "@" + line;
    r.parentKeys = r.parents.map((id) =>
      format === "gtf"
        ? (r.category === "transcript" ? "gene:" : "tx:") + id
        : id,
    );
    return r;
  };
  E.AnnotationGraph = class {
    constructor(records, options = {}) {
      this.records = records;
      this.options = options;
      this.rows = [];
      this.nodes = new Map();
      this.skip = new Set();
      this.special = new Set();
      this.decisions = new Map();
      this.byLine = new Map();
      this.unknown = [];
      this.duplicates = new Map();
      this.normalized = new Set();
    }
    decision(
      row,
      code,
      message,
      severity = "error",
      decision = "quarantined",
      impact = "Related structural membership is unknown",
    ) {
      const entry = {
        normalized_segments: row.circular ? row.segments : undefined,
        normalization: row.circular
          ? "NCBI circular virtual coordinates to reference intervals; source preserved"
          : undefined,
        code,
        message,
        severity,
        decision,
        impact,
        line: row.line,
        identifier: row.rawId,
        category: row.category,
        reference: row.reference,
        record: row.record,
        start: row.start,
        end: row.end,
        strand: row.strand,
        parents: row.parents,
      };
      if (!this.decisions.has(row.line)) this.decisions.set(row.line, []);
      if (!this.decisions.get(row.line).some((x) => x.code === code))
        this.decisions.get(row.line).push(entry);
    }
    add(row) {
      if (!row) return;
      this.rows.push(row);
      this.byLine.set(row.line, row);
      if (this.duplicates.has(row.signature)) {
        row.duplicateOf = this.duplicates.get(row.signature);
        row.node = this.byLine.get(row.duplicateOf)?.node;
        row.node?.rows.push(row);
        this.skip.add(row.line);
        this.normalized.add(row.line);
        this.decision(
          row,
          "IDENTICAL_DUPLICATE",
          "Identical source record retained in diagnostics, represented once",
          "warning",
          "deduplicated",
          "No loss of feature membership",
        );
        return;
      }
      this.duplicates.set(row.signature, row.line);
      let node = this.nodes.get(row.key);
      if (!node) {
        node = {
          id: row.key,
          rows: [],
          parents: new Set(),
          children: new Set(),
          bad: false,
        };
        this.nodes.set(row.key, node);
      }
      node.rows.push(row);
      row.node = node;
      for (const p of row.parentKeys) node.parents.add(p);
      if (row.errors.length) {
        node.bad = true;
        for (const e of row.errors) this.decision(row, e.code, e.message);
      }
    }
    finish() {
      // GTF commonly omits transcript/gene rows; these identities are explicitly supplied by attributes.
      for (const row of this.rows)
        if (row.format === "gtf" && row.transcript) {
          const tx = "tx:" + row.transcript,
            gene = row.gene ? "gene:" + row.gene : null;
          if (!this.nodes.has(tx))
            this.nodes.set(tx, {
              id: tx,
              rows: [],
              parents: new Set(gene ? [gene] : []),
              children: new Set(),
              virtual: true,
              bad: false,
            });
          if (gene && !this.nodes.has(gene))
            this.nodes.set(gene, {
              id: gene,
              rows: [],
              parents: new Set(),
              children: new Set(),
              virtual: true,
              bad: false,
            });
        }
      for (const node of this.nodes.values()) {
        const rows = node.rows,
          types = new Set(rows.map((r) => r.category)),
          strands = new Set(
            rows.map((r) => r.strand).filter((s) => s === "+" || s === "-"),
          );
        if (types.size > 1) {
          node.bad = true;
          for (const r of rows)
            this.decision(
              r,
              "ID_TYPE_CONFLICT",
              "One source identifier denotes incompatible feature types",
            );
        }
        if (strands.size > 1 && !rows.every((r) => r.documented)) {
          node.bad = true;
          for (const r of rows)
            this.decision(
              r,
              "STRAND_CONFLICT",
              "Incompatible known orientations without documented trans-splicing",
            );
        }
        node.multipart =
          rows.some((r) => r.documented || r.circular) ||
          (rows.length > 1 &&
            rows[0] &&
            ["gene", "transcript"].includes(rows[0].category) &&
            new Set(rows.map((r) => r.start + ":" + r.end)).size > 1);
        if (
          node.multipart &&
          rows.some((r) => r.format === "gtf") &&
          rows.length > 1
        ) {
          node.bad = true;
          for (const r of rows)
            this.decision(
              r,
              "ID_SPAN_CONFLICT",
              "Conflicting explicit GTF feature spans; no discontinuous interpretation assumed",
            );
        }
        for (const parent of node.parents) {
          const p = this.nodes.get(parent);
          if (!p) {
            node.bad = true;
            for (const r of rows)
              this.decision(
                r,
                "MISSING_PARENT",
                "Parent not found after reading the complete source: " + parent,
              );
          } else {
            p.children.add(node.id);
            const knownA = new Set(
                rows.map((r) => r.strand).filter((s) => s === "+" || s === "-"),
              ),
              knownB = new Set(
                p.rows
                  .map((r) => r.strand)
                  .filter((s) => s === "+" || s === "-"),
              );
            if (
              knownA.size === 1 &&
              knownB.size === 1 &&
              [...knownA][0] !== [...knownB][0] &&
              !rows.some((r) => r.documented) &&
              !p.rows.some((r) => r.documented)
            ) {
              node.bad = true;
              for (const r of rows)
                this.decision(
                  r,
                  "PARENT_STRAND_CONFLICT",
                  "Parent and child have incompatible known orientations",
                );
            }
          }
        }
      }
      const color = new Map();
      for (const root of this.nodes.values())
        if (!color.has(root.id)) {
          const stack = [[root, false]];
          while (stack.length) {
            const [node, exit] = stack.pop();
            if (exit) {
              color.set(node.id, 2);
              continue;
            }
            if (color.get(node.id) === 2) continue;
            if (color.get(node.id) === 1) {
              node.bad = true;
              for (const r of node.rows)
                this.decision(r, "PARENT_CYCLE", "Cyclic parent dependency");
              continue;
            }
            color.set(node.id, 1);
            stack.push([node, true]);
            for (const id of node.parents) {
              const p = this.nodes.get(id);
              if (p) {
                if (color.get(id) === 1) {
                  node.bad = p.bad = true;
                  for (const r of [...node.rows, ...p.rows])
                    this.decision(
                      r,
                      "PARENT_CYCLE",
                      "Cyclic parent dependency",
                    );
                } else if (!color.has(id)) stack.push([p, false]);
              }
            }
          }
        }
      const visited = new Set();
      for (const root of this.nodes.values())
        if (!visited.has(root.id)) {
          const component = [],
            queue = [root];
          visited.add(root.id);
          while (queue.length) {
            const n = queue.pop();
            component.push(n);
            for (const id of [...n.parents, ...n.children])
              if (this.nodes.has(id) && !visited.has(id)) {
                visited.add(id);
                queue.push(this.nodes.get(id));
              }
          }
          const bad = component.some((n) => n.bad),
            special =
              !bad &&
              component.some(
                (n) =>
                  n.multipart ||
                  n.rows.some(
                    (r) =>
                      ["gff3", "gtf"].includes(r.format) &&
                      ["?", "."].includes(r.strand) &&
                      component.some((n) => n.parents.size),
                  ),
              ),
            all = component.flatMap((n) => n.rows);
          if (bad) {
            for (const row of all) {
              this.skip.add(row.line);
              if (
                !(this.decisions.get(row.line) || []).some(
                  (e) => e.severity === "error",
                )
              )
                this.decision(
                  row,
                  "DEPENDENT_ELEMENT",
                  "Connected feature group depends on an unresolved structural error",
                  "error",
                  "quarantined",
                  "Derived features are not reconstructed",
                );
              this.markUnknown(row, [row.category]);
            }
            const seq = all.find((r) => r.record)?.record;
            this.unknown.push({
              record: seq || null,
              categories: related,
              spans: this.envelope(all),
              reason:
                "Unresolved connected feature group; derived membership is incomplete",
            });
          }
          if (special) {
            for (const row of all) {
              this.special.add(row.line);
              this.normalized.add(row.line);
              this.decision(
                row,
                "DOCUMENTED_MULTIPART",
                "Explicit discontinuous/trans-spliced parts retained without synthesizing introns across gaps",
                "warning",
                "preserved explicit parts",
                "Inferred intron/UTR membership remains unknown",
              );
            }
            this.unknown.push({
              record: all.find((r) => r.record)?.record || null,
              categories: [
                "intron",
                "utr",
                "five_prime_utr",
                "three_prime_utr",
              ],
              spans: this.envelope(all),
              reason: "No unsupported inference between discontinuous parts",
            });
          }
        }
      return this;
    }
    envelope(rows) {
      if (
        rows.some((r) => r.errors.some((e) => e.code === "INVALID_COORDINATES"))
      )
        return null;
      const valid = rows.filter(
        (r) => r.start >= 0 && r.end > r.start && Number.isSafeInteger(r.end),
      );
      return valid.length
        ? [
            [
              valid.reduce((n, r) => Math.min(n, r.start), Infinity),
              valid.reduce((n, r) => Math.max(n, r.end), -Infinity),
            ],
          ]
        : null;
    }
    markUnknown(row, categories) {
      const ref =
        this.records.get(row.reference) ||
        [...this.records.values()].find((r) => r.key === row.record);
      const valid =
        ref && row.start >= 0 && row.end > row.start && row.end <= ref.length;
      this.unknown.push({
        record: row.record,
        categories,
        spans: valid ? [[row.start, row.end]] : null,
        reason: "Quarantined source record",
      });
    }
  };
  E.evaluateTruth = async (ast, resolve, range) => {
    const universe = range[0] < range[1] ? [range] : [];
    if (ast.op === "category") {
      if (ast.id.toUpperCase() === "ALL")
        return { yes: universe, no: [], unknown: [] };
      const r = await resolve(ast.id);
      const yes = E.intersect(E.union(r.yes || []), universe),
        unknown = E.subtract(
          E.intersect(E.union(r.unknown || []), universe),
          yes,
        );
      return {
        yes,
        unknown,
        no: E.subtract(universe, E.union([...yes, ...unknown])),
      };
    }
    if (ast.op === "NOT") {
      const a = await E.evaluateTruth(ast.arg, resolve, range);
      return { yes: a.no, no: a.yes, unknown: a.unknown };
    }
    const a = await E.evaluateTruth(ast.left, resolve, range),
      b = await E.evaluateTruth(ast.right, resolve, range),
      yes =
        ast.op === "AND"
          ? E.intersect(a.yes, b.yes)
          : E.union([...a.yes, ...b.yes]),
      no =
        ast.op === "AND"
          ? E.union([...a.no, ...b.no])
          : E.intersect(a.no, b.no);
    return { yes, no, unknown: E.subtract(universe, E.union([...yes, ...no])) };
  };
})(Explorer);
((E) => {
  E.AnnotationReport = class {
    constructor(source, mode, save) {
      this.source = source;
      this.save = save;
      this.summary = {
        id: "quality-" + crypto.randomUUID(),
        version: 1,
        mode: mode || "resilient",
        status: "Import in progress",
        read_records: 0,
        accepted_records: 0,
        formed_objects: 0,
        normalized_records: 0,
        problematic_records: 0,
        excluded_records: 0,
        affected_dependent_records: 0,
        issue_entries: 0,
        by_reference: {},
        by_category: {},
        pages: [],
        unknown: [],
        files: [],
        started_at: new Date().toISOString(),
        published: false,
        identifier_policy:
          "Source + reference + original ID; original identifiers are never renamed",
      };
      this.started = performance.now();
      this.batch = [];
      this.batchBytes = 0;
      this.preview = [];
      this.unknownMap = new Map();
    }
    async issue(entry) {
      entry = { annotation_source: this.currentFile, ...entry };
      this.summary.issue_entries++;
      for (const [field, key] of [
        ["by_reference", entry.reference || "unknown"],
        ["by_category", entry.category || "unknown"],
      ])
        this.summary[field][key] = (this.summary[field][key] || 0) + 1;
      this.batch.push(entry);
      this.batchBytes += JSON.stringify(entry).length * 2;
      if (this.preview.length < 10) this.preview.push(entry);
      if (this.batch.length >= 128 || this.batchBytes >= 128 * 1024)
        await this.flush();
    }
    async flush() {
      if (!this.batch.length) return;
      const first = this.summary.pages.reduce((n, p) => n + p.count, 0),
        rows = this.batch;
      this.batch = [];
      this.batchBytes = 0;
      if (this.save) {
        const row = await this.save(
          "issues/" + this.summary.pages.length + ".bin",
          E.annotationDictPack(rows),
          "annotation_issues",
          {
            reportId: this.summary.id,
            first,
            count: rows.length,
            codes: [...new Set(rows.map((r) => r.code))],
            references: [...new Set(rows.map((r) => r.reference))],
            categories: [...new Set(rows.map((r) => r.category))],
          },
        );
        this.summary.pages.push(row);
      } else {
        this.summary.pages.push({ first, count: rows.length, rows });
        E.assert(
          JSON.stringify(this.summary.pages).length * 2 < 8 * 1048576,
          "Diagnostic workspace exceeds 8 MiB; save the genome locally for disk-backed diagnostics",
        );
      }
    }
    unknown(value) {
      for (const category of value.categories) {
        const key = (value.record || "*") + "|" + category;
        let item = this.unknownMap.get(key);
        if (!item) {
          item = { record: value.record, category, spans: [], reasons: [] };
          this.unknownMap.set(key, item);
        }
        if (value.spans === null) item.spans = null;
        else if (item.spans !== null) {
          item.spans.push(...value.spans);
          if (item.spans.length > 4096) item.spans = E.union(item.spans);
        }
        if (!item.reasons.includes(value.reason))
          item.reasons.push(value.reason);
      }
    }
    async finalize(status) {
      await this.flush();
      this.summary.unknown = [...this.unknownMap.values()].map((r) => ({
        ...r,
        spans: r.spans === null ? null : E.union(r.spans),
      }));
      this.summary.duration_ms = performance.now() - this.started;
      this.summary.status =
        status ||
        (this.summary.excluded_records || this.summary.unknown.length
          ? "Partial annotation imported"
          : this.summary.issue_entries
            ? "Import completed with warnings"
            : "Import completed");
      this.summary.partial =
        this.summary.status === "Partial annotation imported";
      return this.summary;
    }
  };
  E.sourceTruth = async (source, id, key, a, b, signal) => {
    if (id === "intergenic") {
      const gene = await E.sourceTruth(source, "gene", key, a, b, signal),
        pseudo = source.categories.has("pseudogene")
          ? await E.sourceTruth(source, "pseudogene", key, a, b, signal)
          : { yes: [], unknown: [] };
      const combined = await E.evaluateTruth(
        {
          op: "OR",
          left: { op: "category", id: "g" },
          right: { op: "category", id: "p" },
        },
        async (x) => (x === "g" ? gene : pseudo),
        [a, b],
      );
      return { yes: combined.no, unknown: combined.unknown };
    }
    let yes = [],
      unknown = [];
    const category = source.categories.get(id),
      full = [[a, b]];
    if (!category) unknown = full;
    else {
      const scope =
        category.availableRanges?.[key] ||
        (category.availableRecords && !category.availableRecords.includes(key)
          ? []
          : full);
      unknown = E.subtract(full, E.union(scope));
      const admitted = E.intersect(E.union(scope), full);
      for (const [x, y] of admitted)
        yes.push(...(await source.category(id, key, x, y, signal)));
    }
    for (const report of source.localMeta?.annotationReports ||
      source.annotationReports ||
      []) {
      if (
        !report.partial &&
        !["Import completed", "Import completed with warnings"].includes(
          report.status,
        )
      )
        continue;
      for (const item of report.unknown || [])
        if (
          (!item.record || item.record === key) &&
          (item.category === id || item.category === "unknown")
        )
          unknown.push(...(item.spans || full));
    }
    return {
      yes: E.intersect(E.union(yes), full),
      unknown: E.intersect(E.union(unknown), full),
    };
  };
  E.specialAnnotationObject = (row, attrs) => {
    const segments = row.segments || [[row.start, row.end]];
    return {
      id: row.rawId || "feature:" + row.line,
      scientificId: row.rawId || null,
      record: row.record,
      start: Math.min(...segments.map((x) => x[0])),
      end: Math.max(...segments.map((x) => x[1])),
      segments,
      strand: row.strand,
      category: row.category,
      parents: row.parents,
      attributes: [attrs],
      memberIds: [row.rawId || "feature:" + row.line],
      phase: row.phase,
      sourceParts: [
        {
          line: row.line,
          original_start: row.start,
          original_end: row.end,
          strand: row.strand,
          phase: row.phase,
          part: row.part,
        },
      ],
      genomic_analysis:
        "Explicit genomic parts only; no mature transcript reconstruction",
    };
  };
  E.addSpecialObject = (temp, row, attrs, namespace, provenance) => {
    const object = E.specialAnnotationObject(row, attrs),
      identity = row.rawId || "feature:" + row.line,
      key = namespace + "|" + row.record + "|" + row.category + "|" + identity;
    let e = temp.elements.get(key);
    if (e) {
      e.segments = E.union([...e.segments, ...object.segments]);
      e.start = Math.min(e.start, object.start);
      e.end = Math.max(e.end, object.end);
      e.attributes.push(...object.attributes);
      e.memberIds.push(...object.memberIds);
      e.sourceParts.push(...object.sourceParts);
      if (e.strand !== object.strand) e.strand = "?";
    } else {
      e = {
        ...object,
        id: namespace + ":" + identity,
        internal_id: key,
        provenance,
      };
      temp.elements.set(key, e);
      if (!temp.categories.has(row.category))
        temp.categories.set(row.category, {
          id: row.category,
          label: row.category,
          kind: "annotation",
          elements: new Map(),
        });
      const cat = temp.categories.get(row.category);
      cat.elements ||= new Map();
      if (!cat.elements.has(row.record)) cat.elements.set(row.record, []);
      cat.elements.get(row.record).push(e);
    }
  };
})(Explorer);
((E) => {
  E.annotationIssues = async (source, args, task) => {
    const report = (
      source.localMeta?.annotationReports ||
      source.annotationReports ||
      []
    ).find((r) => r.id === args.reportId);
    E.assert(report, "Annotation quality report not found");
    const offset = Math.max(0, Number(args.offset) || 0),
      limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
    let total = 0;
    const rows = [];
    for (const page of report.pages) {
      task.signal.throwIfAborted();
      if (args.code && !page.rows && !page.codes.includes(args.code)) continue;
      if (
        args.reference &&
        !page.rows &&
        !page.references.includes(args.reference)
      )
        continue;
      if (
        args.category &&
        !page.rows &&
        !page.categories.includes(args.category)
      )
        continue;
      const entries =
        page.rows ||
        E.annotationDictUnpack(await E.annotationRead(source, page));
      for (const entry of entries) {
        if (
          (args.code && entry.code !== args.code) ||
          (args.reference && entry.reference !== args.reference) ||
          (args.category && entry.category !== args.category)
        )
          continue;
        if (total >= offset && rows.length < limit) rows.push(entry);
        total++;
      }
    }
    return {
      rows,
      total,
      offset,
      limit,
      report: { ...report, pages: undefined },
    };
  };
  // Temporary mode deliberately retains its existing bounded-memory admission. Disk-backed
  // chromosome staging is used when the genome is in My genomes.
  E.importTemporaryAnnotations = async (source, files, options, task) => {
    const report = new E.AnnotationReport(source, options.mode),
      temp = new E.LocalSource(source.file, source.name, source.assembly);
    temp.records = source.records;
    temp.referenceFingerprint = source.referenceFingerprint;
    temp.elements = new Map(source.elements);
    temp.categories = new Map(
      [...source.categories].map(([k, c]) => [
        k,
        {
          ...c,
          elements: new Map(
            [...(c.elements || [])].map(([r, es]) => [r, [...es]]),
          ),
        },
      ]),
    );
    temp.annotationFiles = [...source.annotationFiles];
    const records = new Map(source.records.map((r) => [r.id, r]));
    try {
      for (const file of files) {
        const format = E.annotationFormat(file.name);
        E.assert(format, "Use GFF3, GTF, BED or RepeatMasker .out");
        const graph = new E.AnnotationGraph(records, options),
          raws = new Map(),
          circular = new Set(),
          hash = new E.SHA256();
        let line = 0,
          bytes = 0,
          embedded = false;
        for await (const raw of E.lines(file, task.signal, hash)) {
          line++;
          if (raw === "##FASTA") {
            embedded = true;
            continue;
          }
          if (embedded) continue;
          const cols = raw.split("\t");
          if (
            format === "gff3" &&
            cols[2] === "region" &&
            /(?:^|;)Is_circular=true(?:;|$)/.test(cols[8])
          )
            circular.add((options.aliases || {})[cols[0]] || cols[0]);
          const row = E.inspectAnnotation(raw, line, format, records, {
            ...options,
            circular,
          });
          if (!row) continue;
          report.summary.read_records++;
          graph.add(row);
          raws.set(line, raw);
          bytes += raw.length * 2 + 512;
          E.assert(
            bytes < ((options.annotationMiB || 64) * 1048576) / 2,
            "Temporary annotation workspace exceeds allowance; save the genome in My genomes for disk-backed import",
          );
          if (line % 1000 === 0) {
            task.progress({ phase: "Validating annotation", lines: line });
            await E.tick();
          }
        }
        graph.finish();
        for (const item of graph.unknown) report.unknown(item);
        for (const row of graph.rows) {
          for (const entry of graph.decisions.get(row.line) || [])
            await report.issue({ ...entry, raw_record: raws.get(row.line) });
          if (graph.skip.has(row.line) && !graph.normalized.has(row.line)) {
            report.summary.excluded_records++;
            report.summary.problematic_records++;
            if (
              (graph.decisions.get(row.line) || []).some(
                (e) => e.code === "DEPENDENT_ELEMENT",
              )
            )
              report.summary.affected_dependent_records++;
          } else if (!graph.skip.has(row.line))
            report.summary.accepted_records++;
          if (graph.normalized.has(row.line))
            report.summary.normalized_records++;
        }
        if (
          options.mode === "strict" &&
          [...graph.nodes.values()].some((n) => n.bad)
        )
          throw Error(
            "Structural contradiction: " + JSON.stringify(report.preview[0]),
          );
        const sha = hash.digest(),
          parts = [];
        for (const row of graph.rows)
          if (!graph.skip.has(row.line) && !graph.special.has(row.line))
            parts.push(
              "#@original-line=" + row.line + "\n" + raws.get(row.line) + "\n",
            );
        const clean = new File(parts, file.name.replace(/\.gz$/i, ""));
        clean.sourceSha = sha;
        clean.originalName = file.name;
        await E.importAnnotations(
          temp,
          [clean],
          options,
          task.signal,
          task.progress,
        );
        for (const row of graph.rows)
          if (graph.special.has(row.line) && !graph.skip.has(row.line))
            E.addSpecialObject(
              temp,
              row,
              format === "gtf"
                ? E.gtfAttributes(raws.get(row.line).split("\t")[8])
                : E.gffAttributes(raws.get(row.line).split("\t")[8]),
              sha.slice(0, 16),
              file.name,
            );
      }
      report.summary.formed_objects = temp.elements.size - source.elements.size;
      const quality = await report.finalize();
      for (const key of [
        "elements",
        "categories",
        "annotationFiles",
        "fingerprint",
        "residentBytes",
      ])
        source[key] = temp[key];
      source.annotationReports = [...(source.annotationReports || []), quality];
      source.fingerprint = E.hashText(
        E.stable({
          reference: source.referenceFingerprint,
          assembly: source.assembly,
          annotations: source.annotationFiles,
        }),
      );
      return {
        elements: quality.formed_objects,
        files: source.annotationFiles,
        quality,
        residentBytes: source.residentBytes,
      };
    } catch (error) {
      error.annotationQuality = await report.finalize(
        task.signal.aborted ? "Import cancelled" : "Import failed",
      );
      throw error;
    }
  };
})(Explorer);
