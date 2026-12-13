/* KMeromics v2. Membership is independent of view ordering and pagination. */
"use strict";
globalThis.KM = (() => {
  const properties = {
    span: { unit: "bp", origin: "reference", value: (o) => o.span },
    length: {
      unit: "bp",
      origin: "element segments",
      value: (o) => o.length,
    },
    strand: { origin: "annotation" },
    biotype: { origin: "annotation" },
    group: { origin: "reference metadata" },
  };
  const relations = {
    onReference: { parent: "sequences", parentKey: (o) => o.record },
  };
  const types = {
    sequences: { label: "Sequences", parent: null },
    genes: { label: "Genes", ...relations.onReference },
  };
  types.transcripts = { label: "Transcripts", parent: "genes", compound: true };
  for (const [kind, label] of Object.entries({
    exons: "Exons",
    introns: "Introns",
    cds: "CDS",
    utr5: "5′ UTR",
    utr3: "3′ UTR",
  }))
    types[kind] = {
      label,
      parent: "transcripts",
      compound: !["exons", "introns"].includes(kind),
    };
  function ancestors(kind) {
    const result = [];
    for (let k = kind; k; k = types[k].parent) result.unshift(k);
    return result;
  }
  function restricted(f) {
    return Object.entries(f).some(
      ([key, v]) => !["sort", "desc"].includes(key) && v != null && v !== "",
    );
  }
  function descendants(rows, allowed, property) {
    return rows.filter((o) =>
      o[property].some((id) =>
        allowed.has(JSON.stringify([o.record, id, o.strand])),
      ),
    );
  }
  const groups = [
    "Nuclear chromosomes",
    "Scaffolds",
    "Contigs",
    "Organellar sequences",
    "Unclassified",
  ];
  function classify(record) {
    const text = [
      record.role,
      record.type,
      record.molecule,
      record.header || record.id,
    ].join(" ");
    if (/\b(mitochondri\w*|chloroplast\w*|plastid\w*|apicoplast)\b/i.test(text))
      return groups[3];
    if (/\bscaffold(?:s|[_:-]?\d+)?\b/i.test(text)) return groups[1];
    if (/\bcontig(?:s|[_:-]?\d+)?\b/i.test(text)) return groups[2];
    if (
      /\bchromosome\s+(?:unknown|unplaced|unlocalized|unassigned)\b/i.test(text)
    )
      return groups[4];
    if (/\bchromosome\b/i.test(text) || /^chr(?:\d+|X|Y|W|Z)$/i.test(record.id))
      return groups[0];
    return groups[4];
  }
  function sequences(source) {
    return source.records.map((r) => ({
      key: r.key,
      id: r.id,
      name: r.header || r.id,
      group: classify(r),
      reference: r.id,
      record: r.key,
      start: 0,
      end: r.length,
      length: r.length,
      assembly: r.assembly,
    }));
  }
  const blank = () => ({
    query: "",
    spanMin: "",
    spanMax: "",
    min: "",
    max: "",
    strand: null,
    biotype: null,
    evidence: null,
    group: null,
    ids: null,
    sort: "id",
    desc: false,
  });
  // Glob matching without a user-supplied regular expression.
  function matches(s, pattern) {
    if (!pattern.includes("*") && !pattern.includes("?"))
      return s.includes(pattern);
    let i = 0,
      j = 0,
      star = -1,
      retry = 0;
    while (i < s.length) {
      if (pattern[j] === "*") {
        star = j++;
        retry = i;
      } else if (pattern[j] === "?" || pattern[j] === s[i]) {
        i++;
        j++;
      } else if (star >= 0) {
        i = ++retry;
        j = star + 1;
      } else return false;
    }
    while (pattern[j] === "*") j++;
    return j === pattern.length;
  }
  function category(row, key) {
    if (key === "strand" && !["+", "-"].includes(row.strand)) return "Unknown";
    return row[key] === "" ? "Unknown" : (row[key] ?? "Unknown");
  }
  function values(o, k) {
    const v = category(o, k);
    return Array.isArray(v) ? (v.length ? v : ["Unknown"]) : [String(v)];
  }
  function choices(f, key) {
    const value = f[key];
    if (Array.isArray(value)) return value;
    // Legacy selections used scalar values and a sequence preset.
    if (value)
      return [key === "strand" && value === "unknown" ? "Unknown" : value];
    if (key === "group" && f.preset === "both") return groups.slice(0, 2);
    if (key === "group" && groups.includes(f.preset)) return [f.preset];
    return null;
  }
  function select(rows, f, parent = null, relation = null) {
    const selected = f.ids === null ? null : new Set(f.ids),
      q = f.query.trim().toLowerCase();
    const permitted =
      parent === null ? null : new Set(parent.map((o) => o.key));
    const available =
      permitted === null
        ? rows
        : rows.filter((o) => permitted.has(relation(o)));
    const restrictions = [];
    for (const key of [
      "strand",
      "biotype",
      "evidence",
      "group",
      "ordinal",
      "exonCount",
      "intronCount",
    ]) {
      const values = choices(f, key);
      if (values !== null) restrictions.push([key, new Set(values)]);
    }
    const visible = available.filter(
      (o) =>
        (!q ||
          [o.id, o.name, ...(o.aliases || [])].some((v) =>
            matches(v.toLowerCase(), q),
          )) &&
        (!f.spanMin || (o.span != null && o.span >= +f.spanMin)) &&
        (!f.spanMax || (o.span != null && o.span <= +f.spanMax)) &&
        (f.min === "" || (o.length != null && o.length >= Number(f.min))) &&
        (f.max === "" || (o.length != null && o.length <= Number(f.max))) &&
        restrictions.every(([key, allowed]) =>
          values(o, key).some((v) => allowed.has(v)),
        ),
    );
    const members =
      selected === null ? visible : visible.filter((o) => selected.has(o.key));
    return { available, visible, members };
  }
  function stats(rows) {
    const sorted = rows
        .map((o) => o.length)
        .filter(Number.isFinite)
        .sort((a, b) => a - b),
      n = sorted.length,
      total = sorted.reduce((a, b) => a + b, 0);
    return {
      n: rows.length,
      missing: rows.length - n,
      total,
      mean: n ? total / n : null,
      median: n ? (sorted[(n - 1) >> 1] + sorted[n >> 1]) / 2 : null,
      min: sorted[0] ?? null,
      max: sorted.at(-1) ?? null,
    };
  }
  function histogram(rows, max) {
    const width = Math.max(1, Math.ceil((max + 1) / 10)),
      bins = Array(Math.floor(max / width) + 1).fill(0);
    for (const row of rows)
      if (row.length != null) bins[Math.floor(row.length / width)]++;
    return bins.map((count, i) => [
      i * width,
      Math.min(max, (i + 1) * width - 1),
      count,
    ]);
  }
  const compatible = (a, b) =>
    a.kind === b.kind &&
    a.fingerprint === b.fingerprint &&
    a.assembly === b.assembly;
  const matching = { elementId: (o) => o.key };
  function combine(a, b, operation, criterion = "elementId") {
    if (!compatible(a, b))
      throw Error(
        "Set operations require the same assembly, annotation fingerprint and element type.",
      );
    if (!Object.hasOwn(matching, criterion))
      throw Error("Unsupported matching rule");
    const key = matching[criterion],
      right = new Set(b.members.map(key));
    if (operation === "Union")
      return [
        ...new Map(
          [...a.members, ...b.members].map((o) => [key(o), o]),
        ).values(),
      ];
    if (operation === "Intersection")
      return a.members.filter((o) => right.has(key(o)));
    if (operation === "Difference")
      return a.members.filter((o) => !right.has(key(o)));
    throw Error("Unknown set operation");
  }
  let db;
  const connect = () =>
    (db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open("kmeromics-samples-v1", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("heads");
        r.result.createObjectStore("versions");
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  async function read(store, key) {
    const d = await connect();
    return new Promise((resolve, reject) => {
      const s = d.transaction(store).objectStore(store),
        r = key === undefined ? s.getAll() : s.get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  // Compare and publish the head and immutable membership in one transaction.
  async function publish(sample, remove = false) {
    const d = await connect(),
      { members, ...meta } = sample;
    const expected = sample.version || 0,
      head = {
        ...meta,
        version: expected + 1,
        updated: new Date().toISOString(),
      };
    if (!remove) head.stats = stats(members);
    return new Promise((resolve, reject) => {
      const tx = d.transaction(["heads", "versions"], "readwrite"),
        heads = tx.objectStore("heads"),
        versions = tx.objectStore("versions");
      tx.oncomplete = () => resolve(head);
      tx.onabort = () =>
        reject(
          tx.error ||
            Error("Sample changed in another tab. Reopen before editing."),
        );
      const q = heads.get(head.id);
      q.onsuccess = () => {
        if ((q.result?.version ?? 0) !== expected) return tx.abort();
        try {
          if (remove) {
            heads.delete(head.id);
            versions.delete(
              IDBKeyRange.bound([head.id, 1], [head.id, expected]),
            );
          } else {
            versions.add({ ...head, members }, [head.id, head.version]);
            heads.put(head, head.id);
          }
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
    });
  }
  const list = () => read("heads");
  const open = (id, version) => read("versions", [id, version]);
  function snapshot(name, description, data) {
    return {
      ...data,
      id: crypto.randomUUID(),
      name,
      description,
      version: 0,
      created: new Date().toISOString(),
    };
  }
  const modules = new Map();
  function register(name, output, compute) {
    if (modules.has(name)) throw Error("Duplicate module " + name);
    modules.set(name, { output, compute });
  }
  register("summary", "property", stats);
  register("lengthDistribution", "property", histogram);
  register("setOperation", "elements", combine);
  return {
    modules,
    register,
    properties,
    ancestors,
    restricted,
    descendants,
    values,
    relations,
    types,
    groups,
    sequences,
    blank,
    category,
    choices,
    select,
    stats,
    histogram,
    combine,
    compatible,
    list,
    open,
    publish,
    snapshot,
  };
})();
