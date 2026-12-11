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
    // Recompose only the auxiliary shell; original Browser sources are untouched.
    if (!document.querySelector("#explorer-map-style")) {
      const style = document.createElement("style");
      style.id = "explorer-map-style";
      style.textContent = `main{display:block!important}.workspace{padding:8px!important}.workspace-title{display:none}.explorer-disclosure{border:1px solid #dce4e0;background:white;border-radius:5px;margin:6px 0}.explorer-disclosure>summary{padding:8px 10px;cursor:pointer;font-size:13px}.explorer-disclosure>div{padding:8px}.explorer-disclosure aside{display:block!important;position:static!important;width:auto!important;padding:8px!important}.panel-head{font-size:13px;gap:5px!important}.panel-head input,.panel-head select{font-size:13px;padding:5px;max-width:100%}.panel-controls button{font-size:12px;padding:5px 8px}.header-actions{display:flex;flex-wrap:wrap;font-size:13px}.profile-settings{margin:0;border:0}.details{padding:10px!important}.profile-settings select{min-width:0}.explorer-selected-value{display:block;max-width:100%;flex-basis:100%;font-size:11px;color:#61736d;overflow-wrap:anywhere}`;
      document.head.append(style);
      const mirror = () => {
        for (const select of document.querySelectorAll("select")) {
          if (!select.dataset.explorerMirror) {
            select.dataset.explorerMirror = "1";
            select.addEventListener("change", mirror);
          }
          const text = select.selectedOptions[0]?.textContent || "";
          let value = select.nextElementSibling;
          if (!value?.classList.contains("explorer-selected-value")) {
            if (text.length < 24) continue;
            value = document.createElement("span");
            value.className = "explorer-selected-value";
            value.setAttribute("aria-hidden", "true");
            select.after(value);
          }
          if (value.textContent !== text) value.textContent = text;
          value.hidden = text.length < 24;
        }
      };
      new MutationObserver(mirror).observe(document.querySelector("#panels"), {
        childList: true,
        subtree: true,
      });
      mirror();
      const workspace = document.querySelector(".workspace");
      const fold = (element, title, parent, before) => {
        const detail = document.createElement("details"),
          summary = document.createElement("summary"),
          body = document.createElement("div");
        detail.className = "explorer-disclosure";
        summary.textContent = title;
        detail.append(summary, body);
        parent.insertBefore(detail, before || null);
        body.append(element);
        return detail;
      };
      fold(
        document.querySelector(".header-actions"),
        "Map tools",
        workspace,
        document.querySelector("#profile-settings"),
      );
      fold(
        document.querySelector("#profile-settings"),
        "Profile settings",
        workspace,
        document.querySelector("#panels"),
      );
      const categories = fold(
        document.querySelector(".settings"),
        "Tracks and categories",
        workspace,
      );
      document
        .querySelector("#choose-categories")
        .addEventListener("click", () => {
          categories.open = true;
          categories.scrollIntoView({ block: "nearest" });
        });
      const provenance = fold(
        document.querySelector("#notice"),
        "Dataset provenance",
        workspace,
      );
      const badge = document.querySelector("#version");
      if (badge) provenance.lastElementChild.append(badge);
      const details = fold(
        document.querySelector("aside.details"),
        "Structural element details",
        workspace,
      );
      new MutationObserver(() => {
        if (
          document.querySelector("#details h2")?.textContent !==
          "Explore a region"
        )
          details.open = true;
      }).observe(document.querySelector("#details"), {
        childList: true,
        subtree: true,
      });
    }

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
