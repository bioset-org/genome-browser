/* Auxiliary shell only: the existing browser sources and scientific readers stay unchanged. */
"use strict";
(() => {
  const pending = new Map();
  let next = 0,
    sourceId = null,
    target = null,
    dynamic = null;
  const rpc = (method, args) =>
    new Promise((resolve, reject) => {
      const id = ++next,
        signal = args.find((x) => x instanceof AbortSignal);
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const abort = () => {
        pending.delete(id);
        parent.postMessage({ type: "map-cancel", id }, "*");
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", abort, { once: true });
      pending.set(id, {
        resolve: (v) => {
          signal?.removeEventListener("abort", abort);
          resolve(v);
        },
        reject: (e) => {
          signal?.removeEventListener("abort", abort);
          reject(e);
        },
      });
      parent.postMessage(
        {
          type: "map-request",
          id,
          sourceId,
          method,
          args: args.map((x) => (x instanceof AbortSignal ? null : x)),
        },
        "*",
      );
    });
  function navigate() {
    const state = Kmeromics.state,
      p = state.panels[0];
    if (!p) return false;
    if (target) {
      p.sp = target.species;
      p.ch = target.chromosome;
      p.makeHead();
      p.navigate(target.start, Math.max(target.start + 1, target.end));
      target = null;
    }
    return true;
  }
  addEventListener("message", async (event) => {
    if (event.source !== parent) return;
    const d = event.data;
    if (d.type === "map-response") {
      const p = pending.get(d.id);
      if (p) {
        pending.delete(d.id);
        d.error ? p.reject(Error(d.error)) : p.resolve(d.value);
      }
      return;
    }
    if (d.type !== "explorer-map-init") return;
    sourceId = d.sourceId;
    target = d.target;
    dynamic = d.dynamic;
    const manifest = d.manifest;
    if (!manifest.species?.[0]?.chromosomes?.length) {
      document.querySelector("#notice").textContent =
        "No nonempty coordinate records available.";
      return;
    }
    const proxy = {
      manifest,
      capabilities: (id, sp) => GenomeProfiles.capability(manifest, id, sp),
    };
    for (const method of [
      "blocks",
      "profiles",
      "sequence",
      "search",
      "metadata",
      "catalogObject",
      "catalogRelations",
      "catalogFamily",
      "catalogFamilyMembers",
      "catalogFamilyAlignments",
    ])
      proxy[method] = (...args) => rpc(method, args);
    const svgOption = document.querySelector(
      "#export-format option[value=svg]",
    );
    if (svgOption) svgOption.textContent = "SVG wrapper · raster image";
    const original = KmerData.Package;
    KmerData.Package = class {
      async init() {
        return proxy;
      }
    };
    const dt = new DataTransfer();
    dt.items.add(new File([JSON.stringify(manifest)], "manifest.json"));
    const input = document.querySelector("#folder");
    input.files = dt.files;
    input.dispatchEvent(new Event("change"));
    KmerData.Package = original;
    document.querySelector(".sourcebar").style.display = "none";
    document.querySelector("header").style.display = "none";
    document.querySelector("#rules").textContent =
      "Auxiliary map · genomic coordinates unchanged · analytical filters are controlled in Explorer.";
    const timer = setInterval(() => {
      if (navigate()) {
        clearInterval(timer);
        if (
          dynamic &&
          !Kmeromics.state.tracks.some((t) => t.id === "explorer-kmers")
        )
          Kmeromics.registerTrack({
            id: "explorer-kmers",
            label:
              "Dynamic k-mers · " +
              dynamic.label +
              (dynamic.preview_truncated ? " · preview only" : ""),
            render({ ctx, start, end, x, y, height, panel }) {
              const key = panel.sp + "|" + panel.ch,
                rows = dynamic.windows.filter(
                  (w) =>
                    w && w.record === key && w.start < end && w.end > start,
                ),
                metric = dynamic.normalization,
                words = [
                  ...new Set(rows.flatMap((w) => w.rows.map((r) => r.word))),
                ],
                max = Math.max(
                  1e-30,
                  ...rows.flatMap((w) =>
                    w.rows
                      .map((r) =>
                        metric === "count" ? Number(r.count) : r[metric],
                      )
                      .filter((v) => v !== null),
                  ),
                );
              if (!rows.length) {
                ctx.fillStyle = "#61736d";
                ctx.fillText(
                  "No computed windows in this viewport (scope or preview limit)",
                  x(start),
                  y + 20,
                );
                return;
              }
              ctx.save();
              ctx.beginPath();
              ctx.rect(x(start), y, Math.max(1, x(end) - x(start)), height);
              ctx.clip();
              words.forEach((word, i) => {
                ctx.strokeStyle = ["#137c68", "#8c5db3", "#cc7a30", "#307caf"][
                  i % 4
                ];
                ctx.beginPath();
                let last = false;
                for (const w of rows) {
                  const r = w.rows.find((v) => v.word === word),
                    value = metric === "count" ? Number(r.count) : r[metric];
                  if (value === null) {
                    last = false;
                    continue;
                  }
                  const xx = x(Math.max(start, w.start)),
                    yy = y + height - 8 - (value / max) * (height - 15);
                  last ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy);
                  ctx.lineTo(x(Math.min(end, w.end)), yy);
                  last = true;
                }
                ctx.stroke();
              });
              ctx.restore();
            },
          });
      }
    }, 30);
    setTimeout(() => clearInterval(timer), 10000);
  });
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) {
      const p = Kmeromics.state.active;
      parent.postMessage(
        {
          type: "map-export-metadata",
          filename: this.download,
          viewport: p
            ? { species: p.sp, chromosome: p.ch, start: p.a, end: p.b }
            : null,
        },
        "*",
      );
    }
    return originalClick.call(this);
  };
  parent.postMessage({ type: "map-ready" }, "*");
})();
