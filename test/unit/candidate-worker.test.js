"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const CandidateScanner = require("../../lib/candidate-scanner");

function setup(t, start) {
  const scanner = new CandidateScanner(start);
  t.after(() => scanner.dispose());
  return scanner;
}

function simulate(t) {
  const threads = [];
  const scanner = setup(t, () => {
    const worker = { postMessage: t.mock.fn(), terminate: t.mock.fn() };
    const thread = { worker, release: t.mock.fn(), send: (data) => worker.onmessage({ data }) };
    threads.push(thread);
    return thread;
  });
  return { scanner, threads };
}

test("scans in a Node worker, keeps warm state and accepts the remainder of an excerpt", async (t) => {
  const scanner = setup(t);
  const hits = [];
  for (const text of ["α 😀 blue", "blue\r\nblue"]) {
    assert.equal(
      await scanner.scan(text, { source: "blue" }, (packet) => {
        hits.push(...packet.values.map((v) => v.index));
        return packet.values.at(-1).end;
      }),
      true,
    );
  }
  assert.deepEqual(hits, [5, 0, 6]);
  assert.equal(scanner.sequence, 2);
  assert.ok(scanner.record.ready);
  await assert.rejects(
    scanner.scan("too long", { source: "blue", maximumAnalysisLength: 4 }, assert.fail),
    { code: "ERR_COLOR_ANALYSIS_BUDGET" },
  );
  await assert.rejects(scanner.scan("blue", { source: "[" }, assert.fail), /regular expression/i);
  await assert.rejects(
    scanner.scan("blue", { source: "blue" }, () => 0),
    /acknowledgement/,
  );
  assert.equal(await scanner.scan("blue", { source: "other" }, assert.fail), true);
});

test("separates startup from packet progress and retires a stalled worker once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { scanner, threads } = simulate(t);
  const cold = scanner.scan("red", { source: "red" }, assert.fail);
  const warm = scanner.scan("green", { source: "green" }, assert.fail);
  const timeout = assert.rejects(cold, /startup/);
  t.mock.timers.tick(30000);
  await timeout;
  const [first, second] = threads;
  first.send({ type: "ready" });
  first.worker.onerror({ message: "late error" });
  assert.equal(second.worker.postMessage.mock.callCount(), 0);
  t.mock.timers.tick(29999);
  second.send({ type: "ready" });
  t.mock.timers.tick(59999);
  second.send({ type: "packet", id: 2, packet: { kind: "source", offset: 0, size: 5 } });
  assert.equal(second.worker.postMessage.mock.calls[1].arguments[0].next, "green");
  t.mock.timers.tick(11000);
  second.send({ type: "done", id: 2 });
  assert.equal(await warm, true);
  const retry = scanner.scan("purple", { source: "purple" }, assert.fail);
  assert.equal(threads.length, 2);
  second.send({ type: "done", id: 2 });
  const stopped = assert.rejects(retry, /responding/);
  t.mock.timers.tick(60000);
  await stopped;
  for (const record of threads) {
    assert.equal(record.worker.terminate.mock.callCount(), 1);
    assert.equal(record.release.mock.callCount(), 1);
  }
});

test("cancels a queued request and a cold startup and ignores late replies after disposal", async (t) => {
  const { scanner, threads } = simulate(t);
  const a = new AbortController(),
    b = new AbortController();
  const first = scanner.scan("one", { source: "one", signal: a.signal }, assert.fail);
  const next = scanner.scan("two", { source: "two", signal: b.signal }, assert.fail);
  const last = scanner.scan("three", { source: "three" }, assert.fail);
  b.abort();
  a.abort();
  threads[0].send({ type: "ready" });
  assert.equal(await first, null);
  assert.equal(await next, null);
  assert.equal(threads.length, 2);
  assert.equal(threads[1].worker.postMessage.mock.callCount(), 0);
  scanner.dispose();
  threads[1].send({ type: "ready" });
  assert.equal(await last, null);
  assert.equal(await scanner.scan("three", { source: "three" }, assert.fail), null);
  for (const record of threads) assert.equal(record.release.mock.callCount(), 1);
});

test("recovers from bad messages and startup faults and releases the idle worker", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { scanner, threads } = simulate(t);
  for (const action of ["error", "bad", "send", "receive"]) {
    const scan = scanner.scan("green", { source: "green" }, assert.fail);
    const thread = threads.at(-1);
    if (action === "error") thread.worker.onerror({ message: "failed" });
    else if (action === "bad") thread.send({ type: "done", id: scanner.sequence });
    else if (action === "send") {
      thread.worker.postMessage = () => {
        throw new Error("blocked");
      };
      thread.send({ type: "ready" });
    } else thread.worker.onmessageerror({});
    await assert.rejects(scan, /failed|startup|blocked|read/);
    assert.equal(thread.release.mock.callCount(), 1);
  }
  const done = scanner.scan("green", { source: "blue" }, assert.fail);
  const thread = threads.at(-1);
  thread.send({ type: "ready" });
  thread.send({ type: "done", id: scanner.sequence });
  assert.equal(await done, true);
  t.mock.timers.tick(5000);
  assert.equal(thread.worker.terminate.mock.callCount(), 1);
  assert.equal(thread.release.mock.callCount(), 1);
  assert.equal(scanner.record, null);
});
