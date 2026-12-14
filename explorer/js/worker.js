"use strict";
const service = new Explorer.Engine();
let queue = Promise.resolve();
const cancelled = new Set();
function taskFor(id) {
  const controller = new AbortController();
  if (cancelled.has(id)) controller.abort();
  return {
    id,
    controller,
    signal: controller.signal,
    started: performance.now(),
    timings: { prepare_ms: 0, mask_ms: 0, compute_ms: 0, total_ms: 0 },
    progress: Explorer.progressReporter((value) =>
      postMessage({ type: "progress", id, value }),
    ),
  };
}
async function handle(method, args, task) {
  switch (method) {
    case "sampleSpectrum":
      return Explorer.sampleSpectrum(service, args, task);
    case "spectrumSlice":
      return Explorer.spectrumSlice(args, task);
    case "samplePage":
      return Explorer.samplePage(args);
    case "closeSpectrum":
      return Explorer.closeSpectrum(args.token);
    case "releaseCore":
      Explorer.closeSpectrum?.();
      return service.releaseCore();
    case "libraryList": {
      const lib = await Explorer.Library.open(args);
      await lib.clean();
      return {
        info: await lib.info(),
        genomes: (await lib.catalog())
          .filter((m) => m.status === "ready" && m.sourceId)
          .map(
            ({ files, annotationShards, annotationAttributeGroups, ...m }) => m,
          ),
      };
    }
    case "libraryDelete": {
      const lib = await Explorer.Library.open();
      const m = await lib.meta(args.id);
      await lib.deleteGenome(args.id);
      for (const [id, r] of service.results)
        if (r.sourceId === m.sourceId) service.drop(id);
      service.sources.delete(m.sourceId);
      return true;
    }
    case "libraryVerify":
      return (await Explorer.Library.open()).verify(
        args.id,
        task.signal,
        task.progress,
      );
    case "libraryRename": {
      const lib = await Explorer.Library.open();
      return lib.atomic(async () => {
        const m = await lib.meta(args.id);
        Explorer.assert(
          m?.status === "ready" && args.name?.trim(),
          "Enter a dataset name",
        );
        m.name = args.name.trim();
        await lib.save(m);
        const s = service.sources.get(m.sourceId);
        if (s) s.name = m.name;
        return m;
      });
    }
    case "libraryRemoveAnnotations": {
      const lib = await Explorer.Library.open();
      const m = await lib.removeAnnotations(args.id);
      for (const [id, r] of service.results)
        if (r.sourceId === m.sourceId) service.drop(id);
      service.sources.delete(m.sourceId);
      return m;
    }
    case "rename": {
      const source = service.source(args.id);
      Explorer.assert(
        typeof args.name === "string" &&
          args.name.trim().length > 0 &&
          args.name.length <= 240,
        "Dataset display name must contain 1–240 characters",
      );
      source.name = args.name.trim();
      if (source.prepared) await source.persist();
      return source.descriptor();
    }
    case "load":
      if (args.kind === "refseq")
        return Explorer.importRefSeq(service, args, task);
      return service.load(args, task);
    case "annotationIssues":
      return Explorer.annotationIssues(
        service.source(args.sourceId),
        args,
        task,
      );
    case "annotate":
      return service.annotate(args.sourceId, args.files, args.options, task);
    case "run":
      return service.run(args.context, args.module, task);
    case "spectrumView":
      return service.spectrumView(args.id, args, task);
    case "windowAt":
      return service.windowAt(args.id, args.record, args.coordinate);
    case "page":
      return service.page(args.id, args.options, task);
    case "result":
      return service.summary(service.result(args.id), true);
    case "plot":
      return service.plotData(args.id, args);
    case "elementPlots":
      return service.elementPlots(args.id, args);
    case "elementPage":
      return service.elementPage(args.id, args);
    case "windows": {
      const r = service.result(args.id);
      return {
        rows: r.windows.slice(
          args.offset || 0,
          (args.offset || 0) + (args.limit || 100),
        ),
        total: r.windows.length,
        metadata: r.metadata,
      };
    }
    case "drop":
      service.drop(args.id);
      return true;
    case "pin":
      args.pinned
        ? service.pinned.add(args.id)
        : service.pinned.delete(args.id);
      return true;
    case "source":
      return service.source(args.id).descriptor();
    case "manifest":
      return service.source(args.id).manifest || null;
    case "map":
      return service.map(args, task);
    case "geneCatalog":
      if (args.kind && args.kind !== "genes")
        return Explorer.associatedCatalog(
          service.source(args.id),
          args.kind,
          task,
        );
      return Explorer.geneCatalog(service.source(args.id), task);
    case "elements":
      return service.elementStats(args.context, task);
    case "comparison":
      return service.compare(args.ids, args, task);
    case "export":
      return service.export(args, task);
    default:
      throw Error("Unknown worker method " + method);
  }
}
onmessage = ({ data }) => {
  if (data.type === "cancel") {
    cancelled.add(data.id);
    if (service.active?.id === data.id) service.active.controller.abort();
    return;
  }
  if (data.type === "exportAck") {
    globalThis.__exportAcks?.get(data.id)?.();
    return;
  }
  if (data.type !== "request") return;
  queue = queue.then(async () => {
    const task = taskFor(data.id);
    service.active = task;
    try {
      task.signal.throwIfAborted();
      task.progress({ phase: "Preparing data" });
      const value = await handle(data.method, data.args, task);
      task.progress({ phase: "Preparing results" });
      task.signal.throwIfAborted();
      postMessage({ type: "response", id: data.id, value });
    } catch (error) {
      postMessage({
        type: "error",
        id: data.id,
        error: {
          name: error.name,
          message: error.message,
          cancelled: task.signal.aborted,
          annotationQuality: error.annotationQuality,
        },
      });
    } finally {
      service.active = null;
      cancelled.delete(data.id);
    }
  });
};
