const path = require("node:path");
const timers = require("node:timers/promises");

describe("Color Inline rejected syntax ownership", () => {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let execution, editor, mode, project, colorBuffer, ColorBuffer, view;
  beforeEach(async () => {
    jasmine.useRealClock();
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
    ColorBuffer = require("../lib/color-buffer");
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

  it("scans immutable text without syntax work when no scope filters are configured", async () => {
    lumine.config.set("color-inline.ignoredScopes", []);
    project.setIgnoredScopes([]);
    const analyze = spyOn(editor, "analyzeSyntax").and.callThrough();
    const scopes = spyOn(editor, "getScopeDescriptorsForBufferPositions").and.callThrough();
    const text = spyOn(editor, "getText").and.callThrough();
    colorBuffer = new ColorBuffer({ editor, project });
    await colorBuffer.initialize();
    expect(colorBuffer.getColorMarkers().map((marker) => marker.text)).toEqual(["#123"]);
    expect(analyze).not.toHaveBeenCalled();
    expect(scopes).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
  });

  it("starts candidate work for a dormant buffer on explicit request", async () => {
    spyOn(editor, "getSyntaxAvailability").and.returnValue({ available: true, deferred: true });
    const scan = spyOn(project.getCandidateScanner(), "scan").and.callThrough();
    colorBuffer = new ColorBuffer({ editor, project });
    await timers.setImmediate();
    expect(scan).not.toHaveBeenCalled();

    await colorBuffer.initialize();
    expect(scan).toHaveBeenCalled();
    expect(colorBuffer.getColorMarkers().map((marker) => marker.text)).toEqual(["#123"]);
  });

  it("cancels pending candidates when an available grammar changes", async () => {
    await lumine.packages.activatePackage("language-javascript");
    const scanner = project.getCandidateScanner();
    const scan = scanner.scan.bind(scanner);
    let oldSignal, rejectLatePacket, release;
    spyOn(scanner, "scan").and.callFake((snapshot, options, consume) => {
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
      expect(oldSignal.aborted).toBeTrue();
      expect(rejectLatePacket).toThrowError(/superseded/);
      release(true);
      expect(await obsolete).toBeNull();
      await colorBuffer.initialize();
      expect(colorBuffer.getColorMarkers().map((marker) => marker.text)).toEqual(["#123"]);
    } finally {
      release?.(true);
    }
  });

  it("classifies filtered markers when dormant syntax first becomes ready", async () => {
    editor.setText("/* #123 */ a { color: #456; }");
    project.setIgnoredScopes(["\\.comment"]);
    const events = new (require("lumine").Emitter)();
    spyOn(editor, "onDidTokenize").and.callFake((callback) => events.on("tokenize", callback));
    let deferred = true;
    spyOn(editor, "getSyntaxAvailability").and.callFake(() => ({ available: true, deferred }));
    const scopes = spyOn(editor, "getScopeDescriptorsForBufferPositions").and.callThrough();
    try {
      colorBuffer = new ColorBuffer({ editor, project });
      await colorBuffer.initialize();
      expect(colorBuffer.getColorMarkers().map((marker) => marker.isIgnored())).toEqual([
        true,
        true,
      ]);
      expect(scopes).not.toHaveBeenCalled();

      deferred = false;
      events.emit("tokenize");
      await colorBuffer.queueScopeCheck();
      expect(colorBuffer.getColorMarkers().map((marker) => marker.isIgnored())).toEqual([
        true,
        false,
      ]);
      expect(scopes).toHaveBeenCalled();
    } finally {
      events.dispose();
    }
  });

  for (const phase of ["initial", "variables"])
    it(`owns ${phase} background failures while preserving explicit rejection and allowing changed-input recovery`, async () => {
      const failure = new Error("Owned color transport failure");
      const report = spyOn(console, "error");
      let calls = 0,
        reject = true;
      const scanner = project.getCandidateScanner();
      const scan = scanner.scan.bind(scanner);
      spyOn(scanner, "scan").and.callFake((...args) => {
        calls++;
        if (reject && (phase === "initial" || calls >= 2)) return Promise.reject(failure);
        return scan(...args);
      });
      await jasmine.spyOnGlobalErrorsAsync(async (errors) => {
        colorBuffer = new ColorBuffer({ editor, project });
        if (phase === "initial") {
          const View = require("../lib/color-buffer-element");
          view = new View();
          jasmine.attachToDOM(lumine.views.getView(editor));
          view.setModel(colorBuffer);
        }
        if (phase === "variables") await colorBuffer.initialize();
        const pending =
          phase === "initial" ? colorBuffer.initialize() : colorBuffer.variablesAvailable();
        await expectAsync(pending).toBeRejectedWith(failure);
        await timers.setImmediate();
        const before = calls;
        await expectAsync(
          phase === "initial" ? colorBuffer.initialize() : colorBuffer.variablesAvailable(),
        ).toBeRejectedWith(failure);
        await timers.setImmediate();
        expect(calls).toBe(before);
        expect(errors).not.toHaveBeenCalled();
        expect(report).toHaveBeenCalledTimes(1);
        reject = false;
        if (phase === "initial") mode.service.invalidateConfiguration([]);
        else editor.getBuffer().append(" ");
        await colorBuffer.update();
        await colorBuffer.variablesAvailable();
        expect(colorBuffer.initialized).toBeTrue();
        expect(colorBuffer.variableInitialized).toBeTrue();
        expect(colorBuffer.getColorMarkers().length).toBe(1);
        expect(errors).not.toHaveBeenCalled();
      });
    });

  it("does not start document scans or scope reads for a known failed mode and resumes after recovery", async () => {
    mode.error = new Error("Permanent WASM parse failure");
    const scan = spyOn(project.getCandidateScanner(), "scan").and.callThrough();
    const analyze = spyOn(editor, "analyzeSyntax").and.callThrough();
    const scopes = spyOn(editor, "getScopeDescriptorsForBufferPositions").and.callThrough();
    const read = spyOn(editor, "getText").and.callThrough();
    const report = spyOn(console, "error");
    colorBuffer = new ColorBuffer({ editor, project });
    for (let index = 0; index < 5; index++) {
      expect(await colorBuffer.initialize()).toBeNull();
      expect(await colorBuffer.variablesAvailable()).toBeNull();
      expect(await colorBuffer.update()).toBeNull();
      expect(await colorBuffer.queueScopeCheck()).toBeNull();
      expect(await colorBuffer.scanBufferForVariables()).toBeNull();
      expect(await colorBuffer.scanBufferForColors()).toBeNull();
    }
    expect(scan).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    expect(scopes).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    // The mode owns the original parser error. Dependent features do not repeat it.
    expect(report).not.toHaveBeenCalled();
    mode.error = null;
    await colorBuffer.update();
    await colorBuffer.variablesAvailable();
    expect(scan).toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    expect(colorBuffer.getColorMarkers().length).toBe(1);
    expect(colorBuffer.variableInitialized).toBeTrue();
  });

  it("deduplicates one readiness error across cancellation generations of the same source", () => {
    colorBuffer = new ColorBuffer({ editor, project });
    const report = spyOn(console, "error");
    colorBuffer.reportReadinessFailure(new Error("Same failure"), colorBuffer.captureScanInput());
    colorBuffer.terminateRunningTask();
    colorBuffer.reportReadinessFailure(new Error("Same failure"), colorBuffer.captureScanInput());
    expect(report).toHaveBeenCalledTimes(1);
    editor.getBuffer().append(" ");
    colorBuffer.reportReadinessFailure(
      new Error("New input failure"),
      colorBuffer.captureScanInput(),
    );
    expect(report).toHaveBeenCalledTimes(2);
  });

  for (const phase of ["initial", "variables"])
    it(`starts fresh ${phase} readiness before the unavailable lifetime settles`, async () => {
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
      spyOn(ColorBuffer.prototype, "scanBufferForVariables").and.resolveTo([]);
      const scan = spyOn(ColorBuffer.prototype, "scanBufferForColors").and.callFake(() => {
        calls++;
        return calls === (phase === "initial" ? 1 : 2) ? old : Promise.resolve([]);
      });
      colorBuffer = new ColorBuffer({ editor, project });
      if (phase === "variables") await colorBuffer.initialize();
      const obsolete =
        phase === "initial" ? colorBuffer.initialize() : colorBuffer.variablesAvailable();
      await flushMicrotasks();
      expect(calls).toBe(phase === "initial" ? 1 : 2);
      available = false;
      events.emit("availability", { available, reason: "failure" });
      expect(colorBuffer.getColorMarkers()).toBeNull();
      expect(await colorBuffer.update()).toBeNull();
      available = true;
      events.emit("availability", { available });
      await colorBuffer.initialize();
      await colorBuffer.variablesAvailable();
      expect(colorBuffer.initialized).toBeTrue();
      expect(colorBuffer.variableInitialized).toBeTrue();
      const before = scan.calls.count();
      release([]);
      expect(await obsolete).toBeNull();
      await flushMicrotasks();
      expect(scan.calls.count()).toBe(before);
      expect(colorBuffer.variableInitialized).toBeTrue();
      events.dispose();
    });

  for (const settlement of ["resolve", "reject"])
    it(`retires unavailable scope batches without blocking resumed work on late ${settlement}`, async () => {
      const events = new (require("lumine").Emitter)();
      let available = true,
        release,
        reject;
      editor.getSyntaxAvailability = () => ({ available });
      editor.onDidChangeSyntaxAvailability = (callback) => events.on("availability", callback);
      spyOn(ColorBuffer.prototype, "scanBufferForColors").and.resolveTo([]);
      project.setIgnoredScopes(["\\.comment"]);
      colorBuffer = new ColorBuffer({ editor, project });
      await colorBuffer.variablesAvailable();
      const old = new Promise((resolve, fail) => {
        release = resolve;
        reject = fail;
      });
      const report = spyOn(console, "error");
      spyOn(editor, "getScopeDescriptorsForBufferPositions").and.returnValues(
        old,
        Promise.resolve([{}]),
      );
      const marker = () => ({
        getBufferRange: () => ({ start: [0, 0] }),
        isIgnored: () => false,
        applyScopeDescriptor: jasmine.createSpy("apply current scope"),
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
      expect(currentMarker.applyScopeDescriptor).toHaveBeenCalledTimes(1);
      if (settlement === "resolve") {
        release([{}]);
        await obsolete;
      } else {
        reject(new Error("Retired scope request failed"));
        await expectAsync(obsolete).toBeRejected();
      }
      expect(obsoleteMarker.applyScopeDescriptor).not.toHaveBeenCalled();
      expect(currentMarker.applyScopeDescriptor).toHaveBeenCalledTimes(1);
      expect(report).not.toHaveBeenCalled();
      events.dispose();
    });
});
