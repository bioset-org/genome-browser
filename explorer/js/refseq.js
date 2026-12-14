/* Public RefSeq discovery and local import. Only explicit actions contact NCBI. */
"use strict";
((E) => {
  const accession = /^GCF_\d{9}\.\d+$/;
  const api = "https://api.ncbi.nlm.nih.gov/datasets/v2/genome/";
  const featured = [
    ["Arabidopsis thaliana", "GCF_000001735.4", "TAIR10.1", 119146348],
    ["Arabidopsis lyrata subsp. lyrata", "GCF_000004255.2", "v.1.0", 206667935],
    ["Oryza sativa Japonica Group", "GCF_001433935.1", "IRGSP-1.0", 373795655],
    ["Zea mays", "GCF_902167145.1", "Zm-B73-REFERENCE-NAM-5.0", 2182075994],
    ["Saccharomyces cerevisiae S288C", "GCF_000146045.2", "R64", 12071326],
    [
      "Drosophila melanogaster",
      "GCF_000001215.4",
      "Release 6 plus ISO1 MT",
      143706478,
    ],
    ["Caenorhabditis elegans", "GCF_000002985.6", "WBcel235", 100272607],
    ["Homo sapiens", "GCF_000001405.40", "GRCh38.p14", 3099441038],
    ["Mus musculus", "GCF_000001635.27", "GRCm39", 2728206152],
    [
      "Escherichia coli str. K-12 substr. MG1655",
      "GCF_000005845.2",
      "ASM584v2",
      4641652,
    ],
  ].map(([organism, id, name, bp]) => ({ organism, id, name, bp }));

  function paths({ id, name }) {
    if (!accession.test(id) || !name || /[\\/]/.test(name))
      throw Error("Invalid RefSeq assembly name or accession.");
    const stem = id + "_" + encodeURIComponent(name.replace(/ /g, "_"));
    const prefix =
      "https://ftp.ncbi.nlm.nih.gov/genomes/all/GCF/" +
      id.slice(4, 13).match(/.../g).join("/") +
      "/" +
      stem +
      "/" +
      stem +
      "_genomic.";
    return { fasta: prefix + "fna.gz", gff: prefix + "gff.gz" };
  }

  async function search(q, token, signal) {
    const byId = accession.test(q.toUpperCase());
    if (
      !byId &&
      (!q ||
        q.length > 150 ||
        /^(?:GCA|GCF)_/i.test(q) ||
        !/[\p{L}\d]/u.test(q) ||
        /[\\/]/.test(q))
    )
      throw Error(
        "Enter a species, Taxonomy ID or versioned RefSeq accession such as GCF_000001735.4.",
      );
    const url = new URL(
      api +
        (byId
          ? "accession/" + q.toUpperCase()
          : "taxon/" + encodeURIComponent(q)) +
        "/dataset_report",
    );
    if (!byId) {
      url.searchParams.set("filters.assembly_source", "refseq");
      url.searchParams.set("page_size", "10");
      if (token) url.searchParams.set("page_token", token);
    }
    const res = await fetch(url, {
      signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (res.status === 404) return { rows: [] };
    if (!res.ok)
      throw Error(
        res.status === 429
          ? "NCBI rate limit reached. Wait and retry."
          : "NCBI search failed (HTTP " +
              res.status +
              "). Check the name or Taxonomy ID.",
      );
    const data = await res.json();
    const rows = (data.reports || [])
      .filter(
        (x) =>
          accession.test(x.accession) &&
          x.assembly_info?.assembly_name &&
          (!byId || x.accession === q.toUpperCase()),
      )
      .map((x) => ({
        id: x.accession,
        organism: x.organism.organism_name,
        name: x.assembly_info.assembly_name,
        bp: Number(x.assembly_stats?.total_sequence_length) || null,
        level: x.assembly_info.assembly_level,
        annotation: x.annotation_info?.name,
        release: x.annotation_info?.release_date,
      }));
    return { rows, next: data.next_page_token };
  }

  E.importRefSeq = async (engine, { assembly, annotation }, task) => {
    const { id, name, organism } = assembly,
      urls = paths(assembly);
    const lib = await E.Library.open();
    const prior = (await lib.catalog()).find(
      (m) => m.status === "ready" && m.refseq?.id === id,
    );
    let d;
    if (prior) d = await engine.load({ kind: "saved", id: prior.id }, task);
    else {
      E.assert(
        engine.sources.size < 6,
        "Reload to release open genomes before importing another assembly.",
      );
      task.progress({ phase: "Downloading RefSeq FASTA · " + id });
      d = await engine.load(
        {
          kind: "url",
          url: urls.fasta,
          name: organism,
          organism,
          assembly: id + " · " + name,
          refseq: { ...assembly, ...urls },
          persist: true,
        },
        task,
      );
    }
    if (!annotation || d.annotationFiles?.length) return d;
    try {
      task.signal.throwIfAborted();
      task.progress({ phase: "Downloading RefSeq GFF3 · " + id });
      const file = await E.remoteFile(urls.gff, task.signal);
      const result = await engine.annotate(
        d.id,
        [file],
        { mode: "resilient", annotationMiB: 128 },
        task,
      );
      return result.source;
    } catch (e) {
      if (task.signal.aborted) throw e;
      throw Error(
        "Genome saved. GFF3 import failed. Select this assembly to retry the annotation only. " +
          e.message,
      );
    }
  };
  if (typeof document === "undefined") return;

  E.refseqPanel = (app, { node, button, note, div, field }) => {
    const panel = node("details", null, "km-import refseq"),
      form = node("form"),
      input = node("input"),
      list = node("div"),
      msg = note(""),
      head = node("summary", "Download from NCBI RefSeq");
    let ctrl;
    input.type = "search";
    input.placeholder = "Species, taxon ID or GCF";
    input.setAttribute("aria-label", "Search RefSeq");
    input.maxLength = 150;
    input.required = true;
    const submit = node("button", "Search", "primary");
    submit.type = "submit";
    const popular = button("Popular genomes", () => {
      input.value = "";
      render(featured);
    });
    const cancel = button("Cancel search", () => {
      ctrl?.abort();
      render(featured);
    });
    cancel.hidden = true;
    form.append(input, submit, popular, cancel);
    msg.setAttribute("role", "status");
    panel.append(
      head,
      note(
        "Search public assemblies at NCBI. Downloads are imported into this browser. Local files stay on this device.",
      ),
      form,
      msg,
      list,
    );
    const mb = (n) =>
      n
        ? (n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 }) +
          " MB"
        : "size unknown";
    function busy(text) {
      ctrl?.abort();
      ctrl = new AbortController();
      msg.textContent = text;
      cancel.hidden = false;
      list.replaceChildren();
      return ctrl.signal;
    }
    async function query(q, token) {
      const signal = busy("Searching RefSeq…");
      try {
        const { rows, next } = await search(q, token, signal);
        if (!signal.aborted) render(rows, q, next);
      } catch (e) {
        if (!signal.aborted) {
          cancel.hidden = true;
          msg.textContent = e.message + " Try again or open Popular genomes.";
        }
      }
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      query(input.value.trim());
    };
    function render(rows, q, next) {
      ctrl?.abort();
      cancel.hidden = true;
      msg.textContent = q
        ? rows.length
          ? "RefSeq results · " + q
          : "No RefSeq assemblies found. Try the scientific name or Taxonomy ID."
        : "Featured assemblies";
      list.replaceChildren();
      for (const a of rows) {
        const row = node("article");
        const description = node("div");
        description.append(
          node("strong", a.organism),
          note([a.name, a.id, a.level].filter(Boolean).join(" · ")),
        );
        row.append(
          description,
          button("Select", () => review(a, rows, q, next)),
        );
        list.append(row);
      }
      if (next) list.append(button("Next assemblies", () => query(q, next)));
    }
    async function review(a, rows, q, next) {
      const signal = busy("Checking files and local storage…");
      panel.scrollIntoView({ block: "start" });
      const back = button("Back to list", () => render(rows, q, next));
      try {
        const urls = paths(a);
        const probe = async (url) => {
          try {
            const res = await fetch(url, {
              method: "HEAD",
              signal,
              credentials: "omit",
              referrerPolicy: "no-referrer",
            });
            return res.status === 404
              ? -1
              : res.ok
                ? Number(res.headers.get("content-length"))
                : 0;
          } catch {
            return 0;
          }
        };
        const [{ genomes, info }, fa, gff] = await Promise.all([
          app.client.call("libraryList"),
          probe(urls.fasta),
          probe(urls.gff),
        ]);
        if (signal.aborted) return;
        let existing = genomes.find((m) => m.refseq?.id === a.id);
        const annotated = existing?.annotationFiles?.length;
        cancel.hidden = true;
        msg.textContent = a.organism;
        const choice = node("input");
        choice.type = "checkbox";
        choice.checked = gff !== -1 && !annotated;
        const label = field(
          "Include gene annotation · GFF3.gz · " + mb(gff),
          choice,
        );
        label.prepend(choice);
        const free =
          info.quota != null && info.usage != null
            ? info.quota - info.usage
            : null;
        const run = button(
          "",
          async () => {
            if (app.state.currentTask)
              throw Error("Wait for the active operation or cancel it first.");
            form.hidden = true;
            back.disabled = choice.disabled = run.disabled = true;
            try {
              const d = await app.load({
                kind: "refseq",
                assembly: a,
                annotation: choice.checked,
              });
              if (!d) {
                msg.textContent = document.getElementById("status").textContent;
                await app.refreshLibrary();
                const saved = (
                  await app.client.call("libraryList")
                ).genomes.find((m) => m.refseq?.id === a.id);
                if (saved && !saved.annotationFiles?.length) {
                  existing = saved;
                  update();
                  list.append(
                    note(
                      "Sequence saved in My genomes. Retry GFF3 or uncheck annotation to open it.",
                    ),
                  );
                }
              }
            } finally {
              form.hidden = false;
              back.disabled = choice.disabled = run.disabled = false;
            }
          },
          true,
        );
        const update = () => {
          run.textContent = existing
            ? choice.checked
              ? "Import annotation"
              : "Open genome"
            : "Download and import";
        };
        choice.onchange = update;
        update();
        list.append(
          node("strong", a.id + " · " + a.name),
          note(
            [
              a.bp
                ? a.bp.toLocaleString("en-US") + " bp reported by NCBI"
                : null,
              a.annotation,
              a.release,
            ]
              .filter(Boolean)
              .join(" · "),
          ),
          note(existing ? "Already in My genomes" : "FASTA.gz · " + mb(fa)),
        );
        if (a.id === "GCF_000004255.2")
          list.append(
            note(
              "RefSeq v.1.0 has different coordinates from the MN47_v2 research assembly (GCA_944990045.1).",
            ),
          );
        if (annotated)
          list.append(
            note(
              "Local annotations already present. Open Annotations to manage them.",
            ),
          );
        else if (gff === -1)
          list.append(note("GFF3 unavailable. Sequence only."));
        else list.append(label);
        if (free !== null)
          list.append(note("Estimated browser space available · " + mb(free)));
        if (!existing && a.bp > 500000000)
          list.append(
            note(
              "Large assembly. Use Wi-Fi and allow extra space for annotations. Mobile memory may be insufficient.",
            ),
          );
        if (!existing && (fa === -1 || (free !== null && a.bp / 4 > free))) {
          run.disabled = true;
          list.append(
            note(
              fa === -1
                ? "RefSeq FASTA unavailable. Try another assembly."
                : "Insufficient space for packed DNA.",
            ),
          );
        }
        list.append(div(run, back));
      } catch (e) {
        if (!signal.aborted) {
          cancel.hidden = true;
          msg.textContent = "Cannot prepare this import. " + e.message;
          list.append(back);
        }
      }
    }
    render(featured);
    return panel;
  };
})(Explorer);
