/* One live WASM job for paging/export. No entries in the analysis result cache. */
"use strict";
((E) => {
  let current;
  E.closeSpectrum = (token) => {
    if (current && (!token || token === current.token)) {
      current.job?.free();
      current = null;
    }
  };
  E.liveSpectrum = (token) => {
    E.assert(
      current && current.token === token,
      "Spectrum expired. Run again.",
    );
    return current;
  };
  E.samplePage = ({ token, offset = 0, limit = 50 }) => {
    const { job, metadata: m } = E.liveSpectrum(token);
    E.assert(
      Number.isInteger(offset) &&
        offset >= 0 &&
        offset < m.possible &&
        Number.isInteger(limit) &&
        limit > 0 &&
        limit <= 256,
      "Invalid spectrum page",
    );
    const rows = [];
    for (let i = offset; i < Math.min(offset + limit, m.possible); i++) {
      const count = job ? Number(job.m.HEAPU64[job.countsPtr / 8 + i]) : 0;
      rows.push([E.word(i, m.k), count, m.starts ? count / m.starts : null]);
    }
    return rows;
  };

  async function reference(engine, s) {
    // Frozen members carry their own annotation revision. Only the matching
    // reference is read, even if the live annotation or filters have changed.
    const matches = (d) =>
      d.referenceFingerprint === s.reference && d.assembly === s.assembly;
    E.assert(s.reference, "Missing reference fingerprint");
    const loaded = [...engine.sources.values()].find(matches);
    if (loaded) return loaded;
    const lib = await E.Library.open();
    const meta = (await lib.catalog()).find(
      (d) => d.status === "ready" && d.sourceId && matches(d),
    );
    E.assert(
      meta,
      "Matching genome unavailable. Reopen the original genome in Genomes.",
    );
    return new E.PreparedSource(lib, meta);
  }

  E.sampleSpectrum = async (
    engine,
    { id, version, k, orientation, token, selection, representation },
    task,
  ) => {
    E.closeSpectrum();
    E.assert(
      Number.isInteger(k) &&
        k >= 1 &&
        k <= 12 &&
        ["reference", "feature"].includes(orientation),
      "Invalid spectrum settings",
    );
    // A live selection is scoped to this request and never published as a sample.
    const s = selection ?? (await KM.open(id, version));
    if (selection) {
      const source = engine.source(selection.sourceId);
      E.assert(
        source.fingerprint === selection.fingerprint &&
          source.referenceFingerprint === selection.reference &&
          source.assembly === selection.assembly,
        "Selection changed. Reopen the element page.",
      );
      id =
        "current-" +
        E.hashText(JSON.stringify([s.fingerprint, s.kind, s.members]));
      version = 0;
    }
    E.assert(s?.members?.length, "Select a non-empty saved sample");
    E.assert(
      orientation === "reference" || s.kind !== "sequences",
      "Sequences have no annotated strand",
    );
    const source = selection
      ? engine.source(selection.sourceId)
      : await reference(engine, s);
    const lengths = new Map(source.records.map((r) => [r.key, r.length]));
    const compound = KM.types[s.kind]?.compound;
    representation = compound ? (representation ?? "spliced") : "genomic";
    E.assert(
      ["spliced", "genomic"].includes(representation),
      "Invalid representation",
    );
    let missing = 0;
    const pieces = [];
    let skipped = 0,
      bases = 0;
    for (const o of s.members) {
      const strand =
        orientation === "reference" ? "+" : E.featureOrientation(o);
      if (!strand) {
        skipped++;
        continue;
      }
      if (o.unresolved) {
        missing++;
        continue;
      }
      let segments =
        compound && representation === "genomic"
          ? (o.spanSegments ?? [[o.start, o.end]])
          : (o.segments ?? [[o.start, o.end]]);
      if (!segments.length && compound) {
        missing++;
        continue;
      }
      if (strand === "-" && (compound || o.spanSegments))
        segments = segments.slice().reverse();
      let first = true;
      E.assert(segments.length, "Missing sample segments");
      for (const [a, b] of segments) {
        E.assert(
          Number.isSafeInteger(a) &&
            Number.isSafeInteger(b) &&
            a >= 0 &&
            a < b &&
            b <= lengths.get(o.record),
          "Sample coordinates do not match the reference",
        );
        pieces.push({
          record: o.record,
          a,
          b,
          strand,
          boundary: first || (!compound && !o.spanSegments),
        });
        first = false;
        bases += b - a;
      }
    }
    E.assert(
      Number.isSafeInteger(bases),
      "Sample length exceeds exact integer range",
    );
    const t = task.timings,
      possible = 4 ** k;
    let job,
      starts = 0,
      detected = 0;
    try {
      if (bases) {
        await engine.module();
        const init = performance.now();
        job = new E.Session(engine, {
          start: 0,
          end: bases,
          k,
          strand: 0,
          memoryBytes: 448 * 1048576,
        });
        t.init_ms = performance.now() - init;
        let last = 0;
        for (const { record, a, b, strand, boundary } of pieces) {
          task.signal.throwIfAborted();
          if (boundary) job.m._kcw_break(job.ptr);
          for await (const block of engine.featureBlocks(
            source,
            record,
            a,
            b,
            strand,
            task,
          )) {
            job.feed(block, t);
            if (performance.now() - last > 100) {
              last = performance.now();
              task.progress({
                phase: "Counting sample k-mers",
                record,
                done: Number(job.snapshot().length),
                total: bases,
              });
              await E.tick();
              task.signal.throwIfAborted();
            }
          }
        }
        const stats = job.finish(t);
        starts = Number(stats.selected_starts);
        E.assert(Number(stats.length) === bases, "Incomplete sample sequence");
        const summary = performance.now();
        // Test both halves of each uint64 without allocating another spectrum.
        const words = new Uint32Array(
          job.m.HEAPU8.buffer,
          job.countsPtr,
          possible * 2,
        );
        for (let i = 0; i < words.length; i += 2) {
          if (words[i] || words[i + 1]) detected++;
          if (i && !(i % 4194304)) {
            task.progress({
              phase: "Summarizing spectrum",
              unit: "words",
              done: i / 2,
              total: possible,
            });
            await E.tick();
            task.signal.throwIfAborted();
          }
        }
        t.summary_ms = performance.now() - summary;
      }
      t.total_ms = performance.now() - task.started;
      t.compute_ms =
        (t.init_ms || 0) + (t.wasm_feed_ms || 0) + (t.wasm_finish_ms || 0);
      t.prepare_ms = t.total_ms - t.compute_ms - (t.summary_ms || 0);
      const metadata = {
        core: E.CORE_REV,
        sample: id,
        version,
        name: s.name,
        kind: s.kind,
        assembly: s.assembly,
        reference: s.reference,
        fingerprint: s.fingerprint,
        k,
        orientation,
        possible,
        detected,
        absent: possible - detected,
        elements: s.members.length - skipped - missing,
        representation,
        missing,
        skipped,
        bases,
        starts,
        frequency: "count / eligible starts across independent elements",
        timings: t,
        core_bytes: job?.memory || 0,
        wasm_heap_bytes: job?.m.HEAPU8.byteLength || 0,
      };
      current = { token, job, metadata };
      return { metadata, rows: E.samplePage({ token }) };
    } catch (e) {
      job?.free();
      current = null;
      throw e;
    }
  };
})(Explorer);
