/* User annotations: explicit format semantics, shared identity and genomic segments. */
"use strict";
((E) => {
  // Temporary annotations have no stored source pages. Retain per-part phase
  // inside the Worker without changing the public annotation object.
  E.codingParts = new WeakMap();
  const canonical = (type) =>
    ({
      gene: "gene",
      pseudogene: "pseudogene",
      exon: "exon",
      cds: "cds",
      intron: "intron",
      five_prime_utr: "five_prime_utr",
      three_prime_utr: "three_prime_utr",
      utr: "utr",
      mrna: "transcript",
      transcript: "transcript",
      ncrna: "ncrna",
    })[type.toLowerCase()] || type.toLowerCase();
  E.gffAttributes = (text) =>
    text === "."
      ? {}
      : Object.fromEntries(
          text
            .split(";")
            .filter(Boolean)
            .map((part) => {
              const i = part.indexOf("=");
              E.assert(i >= 0, "GFF3 attributes require key=value");
              return [part.slice(0, i), decodeURIComponent(part.slice(i + 1))];
            }),
        );
  E.gtfAttributes = (text) => {
    const out = {};
    let at = 0;
    while (at < text.length) {
      while (/[\s;]/.test(text[at] || "") && at < text.length) at++;
      if (at === text.length) break;
      const key = /^[^\s;]+/.exec(text.slice(at));
      E.assert(key, "Invalid GTF attribute");
      at += key[0].length;
      while (/\s/.test(text[at] || "") && at < text.length) at++;
      let value = "";
      if (text[at] === '"') {
        at++;
        let closed = false;
        while (at < text.length) {
          let c = text[at++];
          if (c === "\\") {
            E.assert(at < text.length, "Invalid GTF escape");
            value += text[at++];
          } else if (c === '"') {
            closed = true;
            break;
          } else value += c;
        }
        E.assert(closed, "Unclosed GTF quote");
      } else {
        while (at < text.length && text[at] !== ";") value += text[at++];
        value = value.trim();
      }
      while (/\s/.test(text[at] || "") && at < text.length) at++;
      E.assert(
        at === text.length || text[at] === ";",
        "Invalid GTF attribute separator",
      );
      out[key[0]] = value;
      if (text[at] === ";") at++;
    }
    return out;
  };
  E.identityElements = (rows, category) => {
    const groups = new Map();
    for (const e of rows) {
      const attrs =
          typeof e.metadata?.evidence?.attributes === "string" &&
          e.metadata.evidence.attributes.includes("=")
            ? E.gffAttributes(e.metadata.evidence.attributes)
            : {},
        feature = canonical(category),
        identity = [
          "exon",
          "intron",
          "utr",
          "five_prime_utr",
          "three_prime_utr",
        ].includes(feature)
          ? `${e.record}:${e.strand}:${e.start}:${e.end}`
          : attrs.ID || attrs.gene_id || e.id;
      const key = e.record + "|" + e.strand + "|" + identity;
      let target = groups.get(key);
      if (target && ["gene", "pseudogene"].includes(feature))
        E.assert(
          target.start === e.start && target.end === e.end,
          "Conflicting gene spans for one identifier",
        );
      if (!target) {
        target = {
          ...e,
          id: identity,
          segments: [],
          memberIds: [],
          metadata: e.metadata,
        };
        groups.set(key, target);
      }
      target.segments.push(...e.segments);
      target.memberIds.push(e.originalId || e.id);
      target.start = Math.min(target.start, e.start);
      target.end = Math.max(target.end, e.end);
    }
    for (const e of groups.values()) e.segments = E.union(e.segments);
    return [...groups.values()];
  };
  E.importAnnotations = async (
    source,
    files,
    options = {},
    signal,
    progress = () => {},
  ) => {
    const descriptors = [],
      all = [];
    let parsedEstimate = 0;
    let memory = 0,
      currentRecords = new Set(),
      currentRanges = new Map();
    const warnings = [],
      recordById = new Map(source.records.map((r) => [r.id, r])),
      aliases = options.aliases || {},
      bedCategory = options.bedCategory || "intervals";
    const checkedRecord = (id, a, b) => {
      id = aliases[id] || id;
      const r = recordById.get(id);
      E.assert(r, "Annotation sequence identifier is absent from FASTA: " + id);
      E.assert(
        Number.isSafeInteger(a) &&
          Number.isSafeInteger(b) &&
          0 <= a &&
          a < b &&
          b <= r.length,
        `Annotation outside ${id} [0,${r.length}): [${a},${b})`,
      );
      currentRecords.add(r.key);
      return r;
    };
    async function emit(e) {
      if (options.emitObject) {
        await options.emitObject(e);
        return;
      }
      memory += 384 + JSON.stringify(e).length * 2;
      E.assert(
        memory < (options.annotationMiB ?? 64) * 1048576,
        `Annotation result estimate ${(memory / 1048576).toFixed(1)} MiB exceeds resident allowance ${options.annotationMiB ?? 64} MiB; use a smaller annotation scope or local storage.`,
      );
      all.push(e);
    }
    for (const file of files) {
      currentRecords = new Set();
      currentRanges = new Map();
      const displayName = file.originalName || file.name;
      const hash = new E.SHA256(),
        fileRows = [],
        models = new Map(),
        filename = file.name.replace(/\.gz$/i, ""),
        format = /\.gtf$/i.test(filename)
          ? "gtf"
          : /\.gff3?$/i.test(filename)
            ? "gff3"
            : /\.bed$/i.test(filename)
              ? "bed"
              : /\.out$/i.test(filename)
                ? "repeatmasker"
                : null;
      E.assert(
        format,
        "Use .gtf, .gff/.gff3, .bed or RepeatMasker .out (optional .gz)",
      );
      let ordinal = 0,
        embedded = false;
      for await (const line of E.lines(
        file,
        signal,
        file.sourceSha ? null : hash,
      )) {
        ordinal++;
        if (file.sourceSha && line.startsWith("#@original-line=")) {
          ordinal = Number(line.slice(16)) - 1;
          continue;
        }
        if (line.startsWith("##sequence-region ")) {
          const [, id, a, b] = line.trim().split(/\s+/);
          const r = checkedRecord(id, Number(a) - 1, Number(b));
          currentRanges.set(
            r.key,
            E.union([
              ...(currentRanges.get(r.key) || []),
              [Number(a) - 1, Number(b)],
            ]),
          );
        }
        if (line === "##FASTA") {
          embedded = true;
          continue;
        }
        if (embedded) continue;
        E.assert(
          (options.staged ? memory : ordinal * 512) <
            (options.annotationMiB ?? 64) * 1048576,
          `Annotation parser workspace estimate ${((options.staged ? memory : ordinal * 512) / 1048576).toFixed(1)} MiB exceeds allowance ${options.annotationMiB ?? 64} MiB. Save the genome locally for bounded annotation import.`,
        );
        if (
          !line.trim() ||
          line.startsWith("#") ||
          /^(track|browser)\s/.test(line)
        )
          continue;
        if (line === "##FASTA") break;
        if (format === "bed") {
          const v = line.split("\t");
          E.assert(
            v.length >= 3,
            "BED requires at least 3 tab-separated fields",
          );
          const a = Number(v[1]),
            b = Number(v[2]),
            r = checkedRecord(v[0], a, b),
            strand = v[5] || ".";
          let segments = [[a, b]];
          if (v.length >= 12) {
            const n = Number(v[9]),
              sizes = v[10].split(",").filter(Boolean).map(Number),
              starts = v[11].split(",").filter(Boolean).map(Number);
            E.assert(
              n === sizes.length && n === starts.length,
              "BED12 block count mismatch",
            );
            segments = sizes.map((length, i) => {
              E.assert(
                Number.isSafeInteger(length) &&
                  length > 0 &&
                  Number.isSafeInteger(starts[i]) &&
                  starts[i] >= 0 &&
                  a + starts[i] + length <= b,
                "Invalid BED12 block",
              );
              return [a + starts[i], a + starts[i] + length];
            });
          }
          fileRows.push({
            id: v[3] || `BED:${ordinal}`,
            record: r.key,
            start: a,
            end: b,
            segments,
            category: bedCategory,
            strand,
            attributes: options.attributeStore
              ? await options.attributeStore({ columns: v.slice(3) }, v)
              : { columns: v.slice(3) },
            provenance: displayName,
          });
          continue;
        }
        if (format === "repeatmasker") {
          const v = line.trim().split(/\s+/);
          if (!/^\d+$/.test(v[0]) || v.length < 14) continue;
          const a = Number(v[5]) - 1,
            b = Number(v[6]),
            r = checkedRecord(v[4], a, b),
            parts = v[10].split("/"),
            strand = v[8] === "C" ? "-" : "+";
          fileRows.push({
            id: `RM:${v[14] || ordinal}`,
            record: r.key,
            start: a,
            end: b,
            segments: [[a, b]],
            strand,
            category: "repeatmasker",
            family: v[9],
            repeatClass: parts[0],
            repeatSubclass: parts.slice(1).join("/"),
            attributes: options.attributeStore
              ? await options.attributeStore({ fields: v }, v)
              : { fields: v },
            provenance: displayName,
          });
          continue;
        }
        const v = line.split("\t");
        E.assert(
          v.length === 9,
          `${format} line ${ordinal}: expected 9 fields`,
        );
        const a = Number(v[3]) - 1,
          b = Number(v[4]),
          r = checkedRecord(v[0], a, b),
          attrs = options.attributeStore
            ? await options.attributeStore(
                format === "gtf"
                  ? E.gtfAttributes(v[8])
                  : E.gffAttributes(v[8]),
                v,
              )
            : format === "gtf"
              ? E.gtfAttributes(v[8])
              : E.gffAttributes(v[8]),
          category = canonical(v[2]);
        E.assert(
          ["+", "-", ".", "?"].includes(v[6]),
          "Invalid annotation strand",
        );
        E.assert([".", "0", "1", "2"].includes(v[7]), "Invalid CDS phase");
        const id =
            attrs.ID ||
            (category === "gene"
              ? attrs.gene_id
              : category === "transcript"
                ? attrs.transcript_id
                : null) ||
            `${category}:${ordinal}`,
          parents =
            format === "gtf"
              ? [attrs.transcript_id || attrs.gene_id].filter(Boolean)
              : (
                  v[8]
                    .split(";")
                    .find((part) => part.startsWith("Parent="))
                    ?.slice(7) || ""
                )
                  .split(",")
                  .filter(Boolean)
                  .map(decodeURIComponent),
          gene = attrs.gene_id || (category === "gene" ? id : null),
          e = {
            id,
            record: r.key,
            start: a,
            end: b,
            segments: [[a, b]],
            strand: v[6],
            category,
            parents,
            gene,
            attributes: attrs,
            phase: v[7],
            provenance: displayName,
          };
        fileRows.push(e);
        memory +=
          (options.staged ? JSON.stringify(attrs).length : v[8].length) * 2 +
          128;
        E.assert(
          memory < (options.annotationMiB ?? 64) * 1048576,
          `Annotation model workspace estimate ${(memory / 1048576).toFixed(1)} MiB exceeds allowance ${options.annotationMiB ?? 64} MiB. Save the genome locally for chromosome-wise import, or use a smaller annotation scope.`,
        );
        if (ordinal % 1000 === 0) {
          progress({
            phase: "Parsing annotation",
            file: file.name,
            lines: ordinal,
          });
          await E.tick();
        }
      }
      const sha = file.sourceSha || hash.digest(),
        namespace = sha.slice(0, 16);
      E.assert(
        ![...source.annotationFiles, ...descriptors].some(
          (d) => d.sha256 === sha,
        ),
        "This annotation file is already imported; duplicate imports would duplicate biological elements",
      );
      descriptors.push({
        name: displayName,
        format,
        sha256: sha,
        bytes: file.size,
        scope_records: [...currentRecords],
        scope_ranges: Object.fromEntries(
          [...currentRecords].map((key) => [
            key,
            currentRanges.get(key) || [
              [0, source.records.find((r) => r.key === key).length],
            ],
          ]),
        ),
        import_options: {
          aliases,
          bedCategory,
          coordinate_policy:
            "GFF/GTF/RepeatMasker 1-based inclusive to zero-based half-open; BED unchanged",
          identity_policy_version: 1,
        },
      });
      // Transcript-parent relationships are interpreted within each input, never by labels alone.
      const known = new Map(fileRows.map((e) => [e.id, e]));
      for (const e of fileRows)
        if (e.category === "transcript") {
          const key = e.record + "|" + e.id;
          models.set(key, {
            id: e.id,
            record: e.record,
            strand: e.strand,
            gene: e.gene || e.parents[0],
            start: e.start,
            end: e.end,
            exons: [],
            cds: [],
            utrs: [],
          });
        }
      for (const e of fileRows) {
        for (const parent of e.parents || []) {
          const target = known.get(parent);
          if (target)
            E.assert(
              target.record === e.record && target.strand === e.strand,
              "Cross-record/strand parent relation",
            );
          if (target?.category === "gene" && e.category !== "transcript")
            continue;
          const key = e.record + "|" + parent;
          let model = models.get(key);
          if (!model) {
            model = {
              id: parent,
              record: e.record,
              strand: e.strand,
              gene: e.gene,
              start: e.start,
              end: e.end,
              exons: [],
              cds: [],
              utrs: [],
            };
            models.set(key, model);
          }
          E.assert(model.strand === e.strand, "Conflicting transcript strand");
          model.start = Math.min(model.start, e.start);
          model.end = Math.max(model.end, e.end);
          if (e.category === "exon") model.exons.push(e);
          if (e.category === "cds") model.cds.push(e);
          if (e.category.includes("utr")) model.utrs.push(e);
        }
      }
      const existingGenes = new Set(
          fileRows
            .filter((e) => e.category === "gene")
            .map((e) => e.record + "|" + e.id),
        ),
        geneGroups = new Map();
      for (const model of models.values())
        if (model.gene && !existingGenes.has(model.record + "|" + model.gene)) {
          const key = model.record + "|" + model.gene;
          let g = geneGroups.get(key);
          if (!g) {
            g = {
              id: model.gene,
              record: model.record,
              strand: model.strand,
              category: "gene",
              start: model.start,
              end: model.end,
              segments: [],
              attributes: {
                inference:
                  "span from supplied transcript/child annotation; ends may be incomplete",
              },
              provenance: displayName,
            };
            geneGroups.set(key, g);
          }
          E.assert(g.strand === model.strand, "Conflicting gene strands");
          g.start = Math.min(g.start, model.start);
          g.end = Math.max(g.end, model.end);
        }
      for (const g of geneGroups.values()) {
        g.segments = [[g.start, g.end]];
        fileRows.push(g);
      }
      const suppliedTranscripts = new Set(
        fileRows.filter((e) => e.category === "transcript").map((e) => e.id),
      );
      for (const model of models.values()) {
        if (!suppliedTranscripts.has(model.id) && !known.has(model.id))
          fileRows.push({
            id: model.id,
            record: model.record,
            strand: model.strand,
            start: model.start,
            end: model.end,
            segments: [[model.start, model.end]],
            category: "transcript",
            parents: model.gene ? [model.gene] : [],
            attributes: {
              inference:
                "genomic span from supplied children; not a spliced sequence",
            },
            provenance: displayName,
          });
        const exons = E.union(model.exons.map((e) => [e.start, e.end]));
        for (let i = 1; i < exons.length; i++)
          if (exons[i - 1][1] < exons[i][0])
            fileRows.push({
              id: `${model.id}:intron:${i}`,
              record: model.record,
              strand: model.strand,
              start: exons[i - 1][1],
              end: exons[i][0],
              segments: [[exons[i - 1][1], exons[i][0]]],
              category: "intron",
              parents: [model.id],
              attributes: {
                transcript: model.id,
                inference: "between exons of this transcript",
              },
              provenance: displayName,
            });
        if (model.cds.length) {
          const lo = Math.min(...model.cds.map((e) => e.start)),
            hi = Math.max(...model.cds.map((e) => e.end));
          for (const u of model.utrs)
            if (u.category === "utr") {
              if (u.end <= lo)
                u.category =
                  model.strand === "-" ? "three_prime_utr" : "five_prime_utr";
              else if (u.start >= hi)
                u.category =
                  model.strand === "-" ? "five_prime_utr" : "three_prime_utr";
            }
        }
      }
      parsedEstimate = Math.max(parsedEstimate, memory);
      const objects = new Map();
      const inputEmpty = fileRows.length === 0;
      models.clear();
      known.clear();
      geneGroups.clear();
      existingGenes.clear();
      // Release each parsed row after all transcript inference has completed.
      // The reducer and its biological identities are unchanged.
      const expanded = (function* () {
        for (let i = 0; i < fileRows.length; i++) {
          const e = fileRows[i];
          fileRows[i] = null;
          if (e.category === "cds" && e.parents?.length > 1)
            for (const parent of e.parents) yield { ...e, parents: [parent] };
          else yield e;
        }
      })();
      let mergedRows = 0;
      for (const e of expanded) {
        if (++mergedRows % 2048 === 0) {
          signal?.throwIfAborted();
          progress({
            phase: "Grouping biological elements",
            records: mergedRows,
          });
          await E.tick();
        }
        const intervalIdentity = [
            "exon",
            "intron",
            "utr",
            "five_prime_utr",
            "three_prime_utr",
          ].includes(e.category),
          identity = intervalIdentity
            ? `${e.start}:${e.end}:${e.strand}`
            : e.category === "cds"
              ? e.parents?.[0] || e.id
              : e.id,
          key = [namespace, e.record, e.category, identity, e.strand].join("|");
        let object = objects.get(key);
        if (object && e.category === "gene")
          E.assert(
            object.start === e.start && object.end === e.end,
            "Conflicting gene spans for one gene ID",
          );
        if (!object) {
          object = {
            ...e,
            id: `${namespace}:${identity}`,
            scientificId: e.id,
            segments: [],
            memberIds: [],
            attributes: [],
          };
          objects.set(key, object);
        }
        object.start = Math.min(object.start, e.start);
        object.end = Math.max(object.end, e.end);
        object.segments.push(...e.segments);
        if (e.category === "cds" && !options.attributeStore) {
          if (!E.codingParts.has(object)) E.codingParts.set(object, []);
          E.codingParts.get(object).push([e.start, e.end, e.phase]);
        }
        object.parents = [
          ...new Set([...(object.parents || []), ...(e.parents || [])]),
        ];
        object.memberIds.push(e.id);
        object.attributes.push(e.attributes);
      }
      fileRows.length = 0;
      memory = 0; // Intermediate and final model estimates are distinct stages.
      for (const [key, object] of objects) {
        object.segments = E.union(object.segments);
        await emit(object);
        objects.delete(key);
      }
      if (format === "bed" && inputEmpty)
        descriptors.at(-1).emptyCategory = bedCategory;
    }
    // Publish atomically only after all identifiers and bounds have passed.
    const cats = new Map(source.categories),
      elements = new Map(source.elements);
    function category(id, label = id) {
      if (!cats.has(id))
        cats.set(id, {
          id,
          label,
          kind: "annotation",
          provenance: "User supplied annotation",
          elements: new Map(),
        });
      return cats.get(id);
    }
    for (const e of all) {
      const memberships = [e.category];
      if (e.category === "repeatmasker") {
        if (
          ["DNA", "LINE", "SINE", "LTR", "RC", "Retroposon"].includes(
            e.repeatClass,
          )
        )
          memberships.push("te");
        if (e.family)
          memberships.push("family:" + e.id.split(":")[0] + ":" + e.family);
      }
      elements.set(e.id + "|" + e.record + "|" + e.category, e);
      for (const id of memberships) {
        const c = category(
          id,
          id.startsWith("family:")
            ? id
            : {
                gene: "Genes",
                cds: "CDS",
                exon: "Exons",
                intron: "Introns",
                five_prime_utr: "5′-UTR",
                three_prime_utr: "3′-UTR",
                utr: "UTR (polarity unavailable)",
                te: "Mobile genetic element annotations",
                repeatmasker: "RepeatMasker elements",
              }[id] || id,
        );
        const descriptor = descriptors.find((d) =>
          e.id.startsWith(d.sha256.slice(0, 16) + ":"),
        );
        c.availableRecords = [
          ...new Set([
            ...(c.availableRecords || []),
            ...(descriptor?.scope_records || [e.record]),
          ]),
        ];
        c.availableRanges ||= {};
        for (const [key, ranges] of Object.entries(
          descriptor?.scope_ranges || {},
        ))
          c.availableRanges[key] = E.union([
            ...(c.availableRanges[key] || []),
            ...ranges,
          ]);
        if (!c.elements.has(e.record)) c.elements.set(e.record, []);
        c.elements.get(e.record).push(e);
      }
    }
    for (const d of descriptors)
      if (d.emptyCategory)
        category(d.emptyCategory).availableRecords = source.records.map(
          (r) => r.key,
        );
    if (cats.has("gene"))
      cats.set("intergenic", {
        id: "intergenic",
        label: "Intergenic (annotation-defined)",
        kind: "derived",
        elements: new Map(),
        provenance:
          "Complement of supplied gene/pseudogene spans; not a biological completeness claim",
      });
    source.categories = cats;
    source.elements = elements;
    source.annotationFiles.push(...descriptors);
    source.residentBytes += memory;
    source.fingerprint = E.hashText(
      E.stable({
        reference: source.referenceFingerprint,
        assembly: source.assembly,
        annotations: source.annotationFiles,
      }),
    );
    return {
      estimated_parsed_workspace_bytes: parsedEstimate,
      files: descriptors,
      warnings,
      elements: all.length,
      residentBytes: memory,
    };
  };
})(Explorer);
