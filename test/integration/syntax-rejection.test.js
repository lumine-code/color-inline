const { observeErrors } = require("../../spec/helpers/observe-errors");
const { describe, beforeEach, afterEach, it } = require("node:test");
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const path = require("node:path");
const timers = require("node:timers/promises");

describe("Color Inline rejected syntax ownership", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let execution, editor, mode, project, colorBuffer, ColorBuffer, view;
  beforeEach(async () => {
    execution = lumine.grammars.syntaxExecution;
    lumine.grammars.syntaxExecution = "worker";
    lumine.project.setPaths([]);
    await lumine.packages.activatePackage("language-css");
    const main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    project = main.getProject();
    await project.initialize();
    editor = lumine.workspace.buildTextEditor();
    editor.getBuffer().setPath(path.join(lumine.getConfigDirPath(), "owned-rejected.css"));
    editor.setText("a { color: #123; }\n");
    lumine.grammars.assignGrammar(
      editor.getBuffer(),
      lumine.grammars.grammarForScopeName("source.css"),
    );
    mode = editor.getBuffer().getLanguageMode();
    await editor.whenGrammarSettled();
    await mode.refresh();
    ColorBuffer = require("../../lib/color-buffer");
  });
  afterEach(async () => {
    if (mode) mode.service.terminalError = null;
    view?.destroy();
    colorBuffer?.destroy();
    editor?.destroy();
    await lumine.packages.deactivatePackage("color-inline");
    lumine.grammars.syntaxExecution = execution;
    colorBuffer = null;
    view = null;
  });

  it("scans immutable text without syntax work when no scope filters are configured", async (t) => {
    lumine.config.set("color-inline.ignoredScopes", []);
    project.setIgnoredScopes([]);
    const analyze = t.mock.method(editor, "analyzeSyntax");
    const scopes = t.mock.method(editor, "getScopeDescriptorsForBufferPositions");
    const text = t.mock.method(editor, "getText");
    colorBuffer = new ColorBuffer({ editor, project });
    await colorBuffer.initialize();
    assert.deepEqual(
      colorBuffer.getColorMarkers().map((marker) => marker.text),
      ["#123"],
    );
    assert.equal(analyze.mock.callCount(), 0);
    assert.equal(scopes.mock.callCount(), 0);
    assert.equal(text.mock.callCount(), 0);
  });

  it("starts candidate work for a dormant buffer on explicit request", async (t) => {
    const returnValue = { available: true, deferred: true };
    t.mock.method(editor, "getSyntaxAvailability", () => returnValue);
    const scan = t.mock.method(project.getCandidateScanner(), "scan");
    colorBuffer = new ColorBuffer({ editor, project });
    await timers.setImmediate();
    assert.equal(scan.mock.callCount(), 0);

    await colorBuffer.initialize();
    assert.ok(scan.mock.callCount() > 0);
    assert.deepEqual(
      colorBuffer.getColorMarkers().map((marker) => marker.text),
      ["#123"],
    );
  });

  it("cancels pending candidates when an available grammar changes", async (t) => {
    await lumine.packages.activatePackage("language-javascript");
    const scanner = project.getCandidateScanner();
    const scan = scanner.scan.bind(scanner);
    let oldSignal, rejectLatePacket, release;
    t.mock.method(scanner, "scan", (snapshot, options, consume) => {
      if (oldSignal) return scan(snapshot, options, consume);
      oldSignal = options.signal;
      rejectLatePacket = () =>
        consume({
          kind: "candidates",
          values: [{ index: 11, end: 15, text: "#123" }],
        });
      return new Promise((resolve) => (release = resolve));
    });
    colorBuffer = new ColorBuffer({ editor, project });
    const obsolete = colorBuffer.initialize();
    try {
      lumine.grammars.assignGrammar(
        editor.getBuffer(),
        lumine.grammars.grammarForScopeName("source.js"),
      );
      assert.equal(oldSignal.aborted, true);
      assert.throws(
        rejectLatePacket,
        (error) => error instanceof Error && /superseded/.test(error.message),
      );
      release(true);
      assert.equal(await obsolete, null);
      await colorBuffer.initialize();
      assert.deepEqual(
        colorBuffer.getColorMarkers().map((marker) => marker.text),
        ["#123"],
      );
    } finally {
      release?.(true);
    }
  });

  it("classifies filtered markers when dormant syntax first becomes ready", async (t) => {
    editor.setText("/* #123 */ a { color: #456; }");
    project.setIgnoredScopes(["\\.comment"]);
    const events = new (require("lumine").Emitter)();
    t.mock.method(editor, "onDidTokenize", (callback) => events.on("tokenize", callback));
    let deferred = true;
    t.mock.method(editor, "getSyntaxAvailability", () => ({ available: true, deferred }));
    const scopes = t.mock.method(editor, "getScopeDescriptorsForBufferPositions");
    try {
      colorBuffer = new ColorBuffer({ editor, project });
      await colorBuffer.initialize();
      assert.deepEqual(
        colorBuffer.getColorMarkers().map((marker) => marker.isIgnored()),
        [true, true],
      );
      assert.equal(scopes.mock.callCount(), 0);

      deferred = false;
      events.emit("tokenize");
      await colorBuffer.queueScopeCheck();
      assert.deepEqual(
        colorBuffer.getColorMarkers().map((marker) => marker.isIgnored()),
        [true, false],
      );
      assert.ok(scopes.mock.callCount() > 0);
    } finally {
      events.dispose();
    }
  });

  for (const phase of ["initial", "variables"])
    it(`owns ${phase} background failures while preserving explicit rejection and allowing changed-input recovery`, async (t) => {
      const failure = new Error("Owned color transport failure");
      const report = t.mock.method(console, "error", () => {});
      let calls = 0,
        reject = true;
      const scanner = project.getCandidateScanner();
      const scan = scanner.scan.bind(scanner);
      t.mock.method(scanner, "scan", (...args) => {
        calls++;
        if (reject && (phase === "initial" || calls >= 2)) return Promise.reject(failure);
        return scan(...args);
      });
      await observeErrors(async (errors) => {
        colorBuffer = new ColorBuffer({ editor, project });
        if (phase === "initial") {
          const View = require("../../lib/color-buffer-element");
          view = new View();
          globalThis.attachToDOM(lumine.views.getView(editor));
          view.setModel(colorBuffer);
        }
        if (phase === "variables") await colorBuffer.initialize();
        const pending =
          phase === "initial" ? colorBuffer.initialize() : colorBuffer.variablesAvailable();
        await assert.rejects(
          pending,
          (
            (expected) => (error) =>
              isDeepStrictEqual(error, expected)
          )(failure),
        );
        await timers.setImmediate();
        const before = calls;
        await assert.rejects(
          phase === "initial" ? colorBuffer.initialize() : colorBuffer.variablesAvailable(),
          (
            (expected) => (error) =>
              isDeepStrictEqual(error, expected)
          )(failure),
        );
        await timers.setImmediate();
        assert.equal(calls, before);
        assert.deepEqual(errors, []);
        assert.equal(report.mock.callCount(), 1);
        reject = false;
        if (phase === "initial") mode.service.invalidateConfiguration([]);
        else editor.getBuffer().append(" ");
        await colorBuffer.update();
        await colorBuffer.variablesAvailable();
        assert.equal(colorBuffer.initialized, true);
        assert.equal(colorBuffer.variableInitialized, true);
        assert.equal(colorBuffer.getColorMarkers().length, 1);
        assert.deepEqual(errors, []);
      });
    });

  it("does not start document scans or scope reads for a known failed mode and resumes after recovery", async (t) => {
    mode.error = new Error("Permanent WASM parse failure");
    const scan = t.mock.method(project.getCandidateScanner(), "scan");
    const analyze = t.mock.method(editor, "analyzeSyntax");
    const scopes = t.mock.method(editor, "getScopeDescriptorsForBufferPositions");
    const read = t.mock.method(editor, "getText");
    const report = t.mock.method(console, "error", () => {});
    colorBuffer = new ColorBuffer({ editor, project });
    for (let index = 0; index < 5; index++) {
      assert.equal(await colorBuffer.initialize(), null);
      assert.equal(await colorBuffer.variablesAvailable(), null);
      assert.equal(await colorBuffer.update(), null);
      assert.equal(await colorBuffer.queueScopeCheck(), null);
      assert.equal(await colorBuffer.scanBufferForVariables(), null);
      assert.equal(await colorBuffer.scanBufferForColors(), null);
    }
    assert.equal(scan.mock.callCount(), 0);
    assert.equal(analyze.mock.callCount(), 0);
    assert.equal(scopes.mock.callCount(), 0);
    assert.equal(read.mock.callCount(), 0);
    // The mode owns the original parser error. Dependent features do not repeat it.
    assert.equal(report.mock.callCount(), 0);
    mode.error = null;
    await colorBuffer.update();
    await colorBuffer.variablesAvailable();
    assert.ok(scan.mock.callCount() > 0);
    assert.equal(analyze.mock.callCount(), 0);
    assert.equal(colorBuffer.getColorMarkers().length, 1);
    assert.equal(colorBuffer.variableInitialized, true);
  });

  it("deduplicates one readiness error across cancellation generations of the same source", (t) => {
    colorBuffer = new ColorBuffer({ editor, project });
    const report = t.mock.method(console, "error", () => {});
    colorBuffer.reportReadinessFailure(new Error("Same failure"), colorBuffer.captureScanInput());
    colorBuffer.terminateRunningTask();
    colorBuffer.reportReadinessFailure(new Error("Same failure"), colorBuffer.captureScanInput());
    assert.equal(report.mock.callCount(), 1);
    editor.getBuffer().append(" ");
    colorBuffer.reportReadinessFailure(
      new Error("New input failure"),
      colorBuffer.captureScanInput(),
    );
    assert.equal(report.mock.callCount(), 2);
  });

  for (const phase of ["initial", "variables"])
    it(`starts fresh ${phase} readiness before the unavailable lifetime settles`, async (t) => {
      const events = new (require("lumine").Emitter)();
      let available = true,
        release,
        calls = 0;
      const old = new Promise((resolve) => {
        release = resolve;
      });
      editor.getSyntaxAvailability = () => ({
        available,
        reason: available ? undefined : "failure",
      });
      editor.onDidChangeSyntaxAvailability = (callback) => events.on("availability", callback);
      const response = [];
      t.mock.method(ColorBuffer.prototype, "scanBufferForVariables", async () => response);
      const scan = t.mock.method(ColorBuffer.prototype, "scanBufferForColors", () => {
        calls++;
        return calls === (phase === "initial" ? 1 : 2) ? old : Promise.resolve([]);
      });
      colorBuffer = new ColorBuffer({ editor, project });
      if (phase === "variables") await colorBuffer.initialize();
      const obsolete =
        phase === "initial" ? colorBuffer.initialize() : colorBuffer.variablesAvailable();
      await flushMicrotasks();
      assert.equal(calls, phase === "initial" ? 1 : 2);
      available = false;
      events.emit("availability", { available, reason: "failure" });
      assert.equal(colorBuffer.getColorMarkers(), null);
      assert.equal(await colorBuffer.update(), null);
      available = true;
      events.emit("availability", { available });
      await colorBuffer.initialize();
      await colorBuffer.variablesAvailable();
      assert.equal(colorBuffer.initialized, true);
      assert.equal(colorBuffer.variableInitialized, true);
      const before = scan.mock.callCount();
      release([]);
      assert.equal(await obsolete, null);
      await flushMicrotasks();
      assert.equal(scan.mock.callCount(), before);
      assert.equal(colorBuffer.variableInitialized, true);
      events.dispose();
    });

  for (const settlement of ["resolve", "reject"])
    it(`retires unavailable scope batches without blocking resumed work on late ${settlement}`, async (t) => {
      const events = new (require("lumine").Emitter)();
      let available = true,
        release,
        reject;
      editor.getSyntaxAvailability = () => ({ available });
      editor.onDidChangeSyntaxAvailability = (callback) => events.on("availability", callback);
      const response = [];
      t.mock.method(ColorBuffer.prototype, "scanBufferForColors", async () => response);
      project.setIgnoredScopes(["\\.comment"]);
      colorBuffer = new ColorBuffer({ editor, project });
      await colorBuffer.variablesAvailable();
      const old = new Promise((resolve, fail) => {
        release = resolve;
        reject = fail;
      });
      const report = t.mock.method(console, "error", () => {});
      t.mock.method(
        editor,
        "getScopeDescriptorsForBufferPositions",
        (
          (values) => () =>
            values.shift()
        )([old, Promise.resolve([{}])]),
      );
      const marker = () => ({
        getBufferRange: () => ({ start: [0, 0] }),
        isIgnored: () => false,
        applyScopeDescriptor: t.mock.fn(),
      });
      const obsoleteMarker = marker(),
        currentMarker = marker();
      const obsolete = colorBuffer.queueScopeCheck(obsoleteMarker);
      await flushMicrotasks();
      available = false;
      events.emit("availability", { available, reason: "failure" });
      available = true;
      events.emit("availability", { available });
      await colorBuffer.queueScopeCheck(currentMarker);
      assert.equal(currentMarker.applyScopeDescriptor.mock.callCount(), 1);
      if (settlement === "resolve") {
        release([{}]);
        await obsolete;
      } else {
        reject(new Error("Retired scope request failed"));
        await assert.rejects(obsolete);
      }
      assert.equal(obsoleteMarker.applyScopeDescriptor.mock.callCount(), 0);
      assert.equal(currentMarker.applyScopeDescriptor.mock.callCount(), 1);
      assert.equal(report.mock.callCount(), 0);
      events.dispose();
    });
});
