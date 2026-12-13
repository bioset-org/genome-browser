/* Shared contracts and interval expressions; no DNA counting implementation. */
"use strict";
globalThis.Explorer = globalThis.Explorer || {};
((E) => {
  E.VERSION = "0.3.3-preview";
  E.CORE = "0.1.0";
  E.CORE_REV = "b42e491c6ea5d5abb6420c0087ac6297c87610b4";
  // Match half-open histogram edges using their actual floating-point values.
  E.histogramBin = (value, bins) => {
    let lo = 0,
      hi = bins.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bins[mid].start <= value) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, Math.min(bins.length - 1, lo - 1));
  };
  E.assert = (v, m) => {
    if (!v) throw Error(m);
  };
  // A finished stage alone may display 100%. Keep raw counters intact.
  E.progressPercent = ({ done, total }) =>
    Number.isFinite(done) && Number.isFinite(total) && total > 0
      ? done >= total
        ? 100
        : Math.max(0, Math.min(99, Math.floor((100 * done) / total)))
      : null;

  // Suppress redundant messages before they cross the Worker boundary.
  // Leave the computation's yield and cancellation checks independent.
  E.progressReporter = (send, now = () => performance.now()) => {
    let last, previousPercent, sentAt;
    return (value) => {
      const percent = E.progressPercent(value);
      const time = now();
      if (
        last &&
        value.phase === last.phase &&
        value.record === last.record &&
        value.total === last.total &&
        value.unit === last.unit &&
        (percent === null) === (previousPercent === null)
      ) {
        if (percent === null) {
          if (time - sentAt < 500) return;
        } else if (
          percent === previousPercent ||
          (percent < 100 && time - sentAt < 250)
        ) return;
      }
      last = value;
      previousPercent = percent;
      sentAt = time;
      send(value);
    };
  };
  E.tick = () => new Promise((r) => setTimeout(r, 0));
  E.stable = (x) =>
    JSON.stringify(x, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
          )
        : v,
    );
  E.word = (code, k) => {
    let s = "";
    for (let i = 0; i < k; i++) {
      s = "ACGT"[code % 4] + s;
      code = Math.floor(code / 4);
    }
    return s;
  };
  E.code = (s) => {
    E.assert(/^[ACGT]+$/i.test(s), "Words must contain A/C/G/T");
    return [...s.toUpperCase()].reduce((n, c) => 4 * n + "ACGT".indexOf(c), 0);
  };
  E.rcCode = (code, k) => {
    let out = 0;
    for (let i = 0; i < k; i++) {
      out = out * 4 + 3 - (code % 4);
      code = Math.floor(code / 4);
    }
    return out;
  };
  E.rc = (s) =>
    [...s.toUpperCase()]
      .reverse()
      .map(
        (c) =>
          ({
            A: "T",
            C: "G",
            G: "C",
            T: "A",
            N: "N",
            R: "Y",
            Y: "R",
            S: "S",
            W: "W",
            K: "M",
            M: "K",
            B: "V",
            V: "B",
            D: "H",
            H: "D",
          })[c] || "N",
      )
      .join("");
  E.union = (spans) => {
    const a = spans
        .filter(([a, b]) => a < b)
        .map((p) => [...p])
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
      out = [];
    for (const [x, y] of a) {
      const p = out.at(-1);
      if (p && x <= p[1]) p[1] = Math.max(y, p[1]);
      else out.push([x, y]);
    }
    return out;
  };
  E.intersect = (a, b) => {
    const out = [];
    let i = 0,
      j = 0;
    while (i < a.length && j < b.length) {
      const lo = Math.max(a[i][0], b[j][0]),
        hi = Math.min(a[i][1], b[j][1]);
      if (lo < hi) out.push([lo, hi]);
      if (a[i][1] < b[j][1]) i++;
      else j++;
    }
    return out;
  };
  E.subtract = (a, b) => {
    const out = [];
    let j = 0;
    for (const [lo, hi] of a) {
      let x = lo;
      while (j < b.length && b[j][1] <= x) j++;
      for (let q = j; q < b.length && b[q][0] < hi; q++) {
        if (b[q][0] > x) out.push([x, Math.min(hi, b[q][0])]);
        x = Math.max(x, b[q][1]);
        if (x >= hi) break;
      }
      if (x < hi) out.push([x, hi]);
    }
    return out;
  };
  E.covered = (spans, a, b) =>
    E.intersect(E.union(spans), [[a, b]]).reduce((n, [a, b]) => n + b - a, 0);
  E.complete = (spans, a, b) => a === b || E.covered(spans, a, b) === b - a;
  E.parseExpression = (text) => {
    const tokens =
      String(text || "ALL").match(
        /"(?:[^"\\]|\\.)*"|'[^']*'|\(|\)|\bAND\b|\bOR\b|\bNOT\b|[^\s()]+/gi,
      ) || [];
    let at = 0;
    const take = () => tokens[at++],
      peek = () => tokens[at]?.toUpperCase();
    function atom() {
      if (peek() === "NOT") {
        take();
        return { op: "NOT", arg: atom() };
      }
      if (peek() === "(") {
        take();
        const x = or();
        E.assert(take() === ")", "Unclosed filter group");
        return x;
      }
      const value = take();
      E.assert(
        value && ![")", "AND", "OR"].includes(value.toUpperCase()),
        "Expected category",
      );
      return {
        op: "category",
        id:
          value[0] === '"'
            ? JSON.parse(value)
            : value[0] === "'"
              ? value.slice(1, -1)
              : value,
      };
    }
    function and() {
      let x = atom();
      while (peek() === "AND") {
        take();
        x = { op: "AND", left: x, right: atom() };
      }
      return x;
    }
    function or() {
      let x = and();
      while (peek() === "OR") {
        take();
        x = { op: "OR", left: x, right: and() };
      }
      return x;
    }
    const ast = or();
    E.assert(at === tokens.length, "Unexpected filter token " + tokens[at]);
    return ast;
  };
  E.formatExpression = (ast) =>
    ast.op === "category"
      ? JSON.stringify(ast.id)
      : ast.op === "NOT"
        ? `NOT (${E.formatExpression(ast.arg)})`
        : `(${E.formatExpression(ast.left)} ${ast.op} ${E.formatExpression(ast.right)})`;
  E.evaluateMask = async (ast, resolve, range) => {
    if (ast.op === "category")
      return ast.id.toUpperCase() === "ALL"
        ? range[0] < range[1]
          ? [range]
          : []
        : E.intersect(E.union(await resolve(ast.id)), [range]);
    if (ast.op === "NOT")
      return E.subtract([range], await E.evaluateMask(ast.arg, resolve, range));
    const a = await E.evaluateMask(ast.left, resolve, range),
      b = await E.evaluateMask(ast.right, resolve, range);
    return ast.op === "AND" ? E.intersect(a, b) : E.union([...a, ...b]);
  };
  E.admit = (c, resident = 0, pooled = true) => {
    E.assert(Number.isInteger(c.k) && c.k >= 0 && c.k <= 12, "k must be 0..12");
    const limit = (c.memoryMiB ?? 256) * 1048576;
    const bins = c.words?.length || (c.k ? 4 ** c.k : 0),
      strands = c.strand === 3 ? 2 : 1,
      counters = 8 * bins * strands;
    const estimate =
      resident +
      32 * 1048576 +
      counters * (pooled ? 2 : 1) +
      (c.window
        ? counters + 8 * Math.min(c.window, c.maxRange ?? c.window)
        : 0);
    E.assert(
      limit >= 32 * 1048576 && limit <= 448 * 1048576,
      "Memory allowance must be 32..448 MiB",
    );
    E.assert(
      estimate <= limit,
      `Estimated working allocation ${(estimate / 1048576).toFixed(1)} MiB exceeds ${limit / 1048576} MiB. Reduce k, range/window, strand arrays or choose specific words.`,
    );
    return { bytes: estimate, limit, counters, resident };
  };
  E.newContext = (source) => ({
    sourceId: source.id,
    sourceFingerprint: source.fingerprint,
    records: source.records.slice(0, 1).map((r) => r.key),
    rangeStart: 0,
    rangeEnd: null,
    k: 4,
    words: ["AAAA", "ACGT"],
    strand: 0,
    expression: "ALL",
    window: 1000,
    step: 1000,
    normalization: "frequency_selected",
    memoryMiB: 256,
    maskMode: "interval",
    module: {
      search: { query: "ACGT", bothStrands: true },
      elements: { category: "gene", mode: "pooled" },
      distribution: { view: "lines", scale: "shared", contextTrack: "" },
    },
  });
  E.signature = (ctx, module) =>
    E.stable({
      source: ctx.sourceId,
      fingerprint: ctx.sourceFingerprint,
      records: ctx.records,
      start: ctx.rangeStart,
      end: ctx.rangeEnd,
      k: ctx.k,
      words: module === "spectrum" ? undefined : ctx.words,
      strand: ctx.strand,
      expression: E.formatExpression(E.parseExpression(ctx.expression)),
      window: module === "distribution" || module === "search" ? ctx.window : 0,
      step: module === "distribution" || module === "search" ? ctx.step : 0,
      extra:
        module === "search"
          ? ctx.module.search
          : module === "elements"
            ? ctx.module.elements
            : null,
    });
})(Explorer);
if (typeof module !== "undefined") module.exports = Explorer;
