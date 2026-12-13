/* Query the live UInt64 spectrum. Keep memory independent of the page offset. */
"use strict";
((E) => {
  E.spectrumSlice = async (
    { token, order = "alphabetical", offset = 0, limit = 50, words },
    task,
  ) => {
    const { job, metadata: m } = E.liveSpectrum(token);
    E.assert(
      Number.isInteger(limit) &&
        limit > 0 &&
        limit <= 256 &&
        Number.isInteger(offset) &&
        offset >= 0 &&
        offset < m.possible,
      "Invalid page",
    );
    if (order === "alphabetical") return E.samplePage({ token, offset, limit });
    if (order === "words") {
      E.assert(words?.length > 0 && words.length <= 256, "Enter 1–256 words");
      return words.map((word) => {
        E.assert(word.length === m.k, "Each word must have length " + m.k);
        return E.samplePage({ token, offset: E.code(word), limit: 1 })[0];
      });
    }
    const detected = order === "least" || order === "top";
    const descending = order === "top" || order === "descending";
    E.assert(detected || descending || order === "ascending", "Invalid order");
    limit = Math.min(limit, (detected ? m.detected : m.possible) - offset);
    if (limit <= 0) return [];
    if (!m.starts) return E.samplePage({ token, offset, limit });
    const pairs = new Uint32Array(
      job.m.HEAPU8.buffer,
      job.countsPtr,
      m.possible * 2,
    );
    const count = (i) => pairs[i * 2] + 4294967296 * pairs[i * 2 + 1];
    const pause = async () => {
      await E.tick();
      task.signal.throwIfAborted();
    };
    // Resolve the counts at both page boundaries. Refine only buckets
    // containing a boundary rank. Ties are always in ascending word order.
    const bins = new Uint32Array(65536);
    async function locate(lo, hi, ranks) {
      if (lo === hi) return ranks.map((skip) => ({ value: lo, skip }));
      const step = Math.ceil((hi - lo + 1) / bins.length);
      bins.fill(0);
      for (let i = 0; i < m.possible; i++) {
        const v = count(i);
        if (v >= lo && v <= hi) bins[Math.floor((v - lo) / step)]++;
        if (i && !(i % 2097152)) await pause();
      }
      const found = ranks.map((rank) => {
        for (let j = 0; j < bins.length; j++) {
          const b = descending ? bins.length - 1 - j : j;
          if (rank < bins[b]) return { value: lo + b * step, skip: rank };
          rank -= bins[b];
        }
        throw Error("Spectrum rank outside available counts");
      });
      if (step === 1) return found;
      const refine = (items) =>
        locate(
          items[0].value,
          Math.min(hi, items[0].value + step - 1),
          items.map((x) => x.skip),
        );
      if (found.length === 1 || found[0].value === found[1].value)
        return refine(found);
      return [...(await refine([found[0]])), ...(await refine([found[1]]))];
    }
    const [first, last] = await locate(detected ? 1 : 0, m.starts, [
      offset,
      offset + limit - 1,
    ]);
    const codes = [],
      low = Math.min(first.value, last.value),
      high = Math.max(first.value, last.value);
    for (let i = 0; i < m.possible && codes.length < limit; i++) {
      if (i && !(i % 2097152)) await pause();
      const v = count(i);
      if (v < low || v > high) continue;
      if (v === first.value && first.skip-- > 0) continue;
      if (v === last.value && first.value !== last.value && last.skip-- <= -1)
        continue;
      codes.push(i);
    }
    E.assert(codes.length === limit, "Incomplete spectrum page");
    codes.sort(
      (a, b) => (descending ? -1 : 1) * (count(a) - count(b)) || a - b,
    );
    return codes.map((i) => E.samplePage({ token, offset: i, limit: 1 })[0]);
  };
})(Explorer);
