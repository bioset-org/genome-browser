"use strict";
((E) => {
  class Client {
    constructor() {
      this.pending = new Map();
      this.next = 0;
      this.start();
    }
    start() {
      const url = URL.createObjectURL(
        new Blob([globalThis.ExplorerWorkerSource], {
          type: "text/javascript",
        }),
      );
      this.worker = new Worker(url);
      URL.revokeObjectURL(url);
      this.worker.onmessage = ({ data }) => {
        const q = this.pending.get(data.id);
        if (data.type === "progress") {
          q?.progress?.(data.value);
          return;
        }
        if (data.type === "exportChunk") {
          Promise.resolve(q?.chunk?.(data.chunk))
            .then(() =>
              this.worker.postMessage({ type: "exportAck", id: data.id }),
            )
            .catch((error) => {
              this.cancel(data.id);
              q?.reject(error);
              this.pending.delete(data.id);
            });
          return;
        }
        if (!q) return;
        this.pending.delete(data.id);
        data.type === "error"
          ? q.reject(
              Object.assign(Error(data.error.message), {
                name: data.error.name,
                cancelled: data.error.cancelled,
                annotationQuality: data.error.annotationQuality,
              }),
            )
          : q.resolve(data.value);
      };
      this.worker.onerror = (e) => {
        for (const q of this.pending.values()) q.reject(Error(e.message));
        this.pending.clear();
      };
    }
    request(method, args = {}, options = {}) {
      const id = ++this.next,
        promise = new Promise((resolve, reject) =>
          this.pending.set(id, { resolve, reject, ...options }),
        );
      try {
        options.started?.(id);
        this.worker.postMessage({ type: "request", id, method, args });
      } catch (error) {
        this.pending.get(id)?.reject(error);
        this.pending.delete(id);
      }
      return { id, promise };
    }
    call(method, args = {}, options = {}) {
      return this.request(method, args, options).promise;
    }
    cancel(id) {
      this.worker.postMessage({ type: "cancel", id });
    }
  }
  E.Client = Client;
  E.download = (name, value, type = "text/plain") => {
    const blob = value instanceof Blob ? value : new Blob([value], { type }),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };
  E.exportFile = async (client, args, ui) => {
    const format = args.format || "tsv",
      ext = format === "fasta" ? "fa" : format,
      name = `kmeromics-${args.kind || "analysis"}.${ext}`;
    let writer = null,
      parts = [],
      size = 0,
      part = 0;
    if (globalThis.showSaveFilePicker && ui.preferFile) {
      try {
        const handle = await showSaveFilePicker({ suggestedName: name });
        writer = await handle.createWritable();
      } catch (error) {
        if (error.name === "AbortError") return;
      }
    }
    const flush = async (final) => {
      if (!size) return;
      const blob = new Blob(parts, {
        type: format === "json" ? "application/json" : "text/plain",
      });
      parts = [];
      size = 0;
      const filename =
        part || !final
          ? name + `.part-${String(++part).padStart(4, "0")}`
          : name;
      if (final && part === 0) {
        E.download(filename, blob);
        return;
      }
      await ui.savePart(filename, blob);
    };
    const request = client.request("export", args, {
      progress: ui.progress,
      chunk: async (text) => {
        if (writer) await writer.write(text);
        else {
          parts.push(text);
          size += new TextEncoder().encode(text).length;
          if (size >= 8 * 1048576) await flush(false);
        }
      },
    });
    ui.started(request.id);
    try {
      const result = await request.promise;
      if (writer) await writer.close();
      else await flush(true);
      E.download(
        name + ".metadata.json",
        JSON.stringify(result.metadata, null, 2),
        "application/json",
      );
      return result;
    } catch (error) {
      if (writer) await writer.abort();
      throw error;
    }
  };
})(Explorer);
