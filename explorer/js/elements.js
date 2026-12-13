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
  const attributes = new Map();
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
            true,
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
        rows.push({
          key,
          id: o.scientificId || o.id,
          record: r.key,
          reference: r.id,
          name:
            data.Name || data.gene_name || data.gene || o.metadata?.label || "",
          evidence: data.inference
            ? "Inferred span"
            : source.kind === "compact"
              ? "Package"
              : "Annotated",
          strand: o.strand || ".",
          biotype:
            data.gene_biotype || data.gene_type || data.biotype || "Unknown",
          start: o.start,
          end: o.end,
          length: o.end - o.start,
          segments: o.segments,
        });
      }
    }
  }
  return { rows, unavailable, partial };
};
