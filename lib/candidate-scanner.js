const timers = require("node:timers");

function createWorker() {
  const entry = require.resolve("./scanning/candidate-worker");
  if (process.type !== "renderer") {
    const { Worker } = require("node:worker_threads");
    return { worker: new Worker(entry) };
  }

  // Starting a process for each cold scan can stall the renderer. Only the
  // fixed module path goes into the bootstrap. Patterns travel as data.
  const source = "require(" + JSON.stringify(entry) + ").connect(self)";
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  try {
    // eslint-disable-next-line n/no-unsupported-features/node-builtins -- Chromium worker in Electron.
    return { worker: new window.Worker(url), release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

// Only one scan can own the worker. Contributed handlers stay here and
// acknowledge the consumed prefix of each packet before scanning resumes.
module.exports = class CandidateScanner {
  constructor(start = createWorker) {
    this.start = start;
    this.queue = [];
    this.sequence = 0;
  }

  scan(snapshot, { source, maximumAnalysisLength, signal }, consume) {
    if (this.disposed || signal?.aborted || globalThis.lumine?.unloading)
      return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const job = { snapshot, source, maximumAnalysisLength, signal, consume, resolve, reject };
      job.abort = () => {
        if (this.active === job) this.finish(job, null);
        else {
          const index = this.queue.indexOf(job);
          if (index === -1) return;
          this.queue.splice(index, 1);
          signal.removeEventListener("abort", job.abort);
          resolve(null);
        }
      };
      signal?.addEventListener("abort", job.abort, { once: true });
      this.queue.push(job);
      this.runNext();
    });
  }

  runNext() {
    if (this.disposed || this.active) return;
    const job = this.queue.shift();
    if (!job) {
      if (this.record && !this.idleTimer)
        this.idleTimer = timers.setTimeout(() => this.terminateWorker(), 5000);
      return;
    }
    timers.clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.active = job;
    job.id = ++this.sequence;
    try {
      if (this.record) this.begin(job);
      else this.launch();
    } catch (error) {
      this.finish(job, null, error);
    }
  }

  launch() {
    const record = (this.record = this.start());
    const { worker } = record;
    const fail = (error) => {
      if (record !== this.record) return;
      if (this.active) this.finish(this.active, null, error);
      else this.terminateWorker();
    };
    const receive = (message) => {
      if (record !== this.record || !this.active) return;
      const job = this.active;
      try {
        this.receive(job, message);
      } catch (error) {
        this.finish(job, null, error?.name === "AbortError" ? null : error);
      }
    };
    const unreadable = () => fail(new Error("Cannot read color scan reply"));
    if (worker.on) {
      worker.on("message", receive);
      worker.on("error", fail);
      worker.on("messageerror", unreadable);
      worker.on("exit", () => fail(new Error("Color scan worker exited")));
    } else {
      worker.onmessage = ({ data }) => receive(data);
      worker.onmessageerror = unreadable;
      worker.onerror = (event) => {
        event.preventDefault?.();
        fail(new Error(event.message || "Color scan worker failed"));
      };
    }
    this.timer = timers.setTimeout(() => {
      if (!record.ready) fail(new Error("Color scan worker startup timed out"));
    }, 30000);
  }

  watch(job) {
    timers.clearTimeout(this.timer);
    this.timer = timers.setTimeout(
      () => this.finish(job, null, new Error("Color scan stopped responding")),
      60000,
    );
  }

  begin(job) {
    this.watch(job);
    this.record.worker.postMessage({
      type: "scan",
      id: job.id,
      length: job.snapshot.length,
      source: job.source,
      maximumAnalysisLength: job.maximumAnalysisLength,
    });
  }

  receive(job, message) {
    if (!this.record.ready) {
      if (message?.type !== "ready") throw new Error("Invalid color scan startup");
      this.record.ready = true;
      this.begin(job);
      return;
    }
    if (message?.id !== job.id) return;
    if (message.type === "done") return this.finish(job, true);
    if (message.type === "error")
      throw Object.assign(new Error(message.error), { code: message.code });
    if (message.type !== "packet") throw new Error("Invalid color scan reply");
    const { packet } = message;
    const next =
      packet.kind === "source"
        ? job.snapshot.slice(packet.offset, packet.offset + packet.size)
        : job.consume(packet);
    if (this.active !== job) return;
    // Each acknowledged packet renews the progress timeout. A large
    // document may legitimately take longer than a single exchange.
    this.watch(job);
    this.record.worker.postMessage({ type: "reply", id: job.id, next });
  }

  finish(job, result, error) {
    if (this.active !== job) return;
    job.signal?.removeEventListener("abort", job.abort);
    timers.clearTimeout(this.timer);
    this.timer = null;
    this.active = null;
    if (result === null) this.terminateWorker();
    if (error) job.reject(error);
    else job.resolve(result);
    this.runNext();
  }

  terminateWorker() {
    timers.clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const record = this.record;
    this.record = null;
    record?.worker.terminate();
    record?.release?.();
  }

  dispose() {
    this.disposed = true;
    for (const job of this.queue.splice(0)) {
      job.signal?.removeEventListener("abort", job.abort);
      job.resolve(null);
    }
    if (this.active) this.finish(this.active, null);
    else this.terminateWorker();
  }
};
