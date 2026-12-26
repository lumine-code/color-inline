/*
 * decaffeinate suggestions:
 * DS101: Remove unnecessary use of Array.from
 * DS102: Remove unnecessary code created because of implicit returns
 * DS103: Rewrite code to no longer use __guard__, or convert again using --optional-chaining
 * DS104: Avoid inline assignments
 * DS205: Consider reworking code to avoid use of IIFEs
 * DS207: Consider shorter variations of null checks
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/main/docs/suggestions.md
 */
let [
  ColorBuffer,
  ColorSearch,
  Palette,
  VariablesCollection,
  PathsLoader,
  PathsScanner,
  Emitter,
  CompositeDisposable,
  Disposable,
  Range,
  SERIALIZE_VERSION,
  SERIALIZE_MARKERS_VERSION,
  THEME_VARIABLES,
  getThemeColorVariables,
  scopeFromFileName,
] = Array.from([]);

const { matchesAny, toNative } = require("./globs");
const nodePath = require("node:path");
const STALE_VARIABLES = Symbol("stale variables");
const OPEN_VARIABLE_SOURCE = Symbol("open variable source");
const analysisPathKey = (filePath) => {
  const normalized = nodePath.resolve(filePath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
};

const compareArray = function (a, b) {
  if (a == null || b == null) {
    return false;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    var v = a[i];
    if (v !== b[i]) {
      return false;
    }
  }
  return true;
};

module.exports = class ColorProject {
  static deserialize(state) {
    if (SERIALIZE_VERSION == null) {
      ({ SERIALIZE_VERSION, SERIALIZE_MARKERS_VERSION } = require("./versions"));
    }

    let markersVersion = SERIALIZE_MARKERS_VERSION;
    if (
      lumine.window.isDevMode() &&
      lumine.project.getPaths().some((p) => p.match(/[\\/]color-inline$/))
    ) {
      markersVersion += "-dev";
    }

    if ((state != null ? state.version : undefined) !== SERIALIZE_VERSION) {
      state = {};
    }

    if ((state != null ? state.markersVersion : undefined) !== markersVersion) {
      delete state.variables;
      delete state.buffers;
    }

    if (
      !compareArray(state.globalSourceNames, lumine.config.get("color-inline.sourceNames")) ||
      !compareArray(state.globalIgnoredNames, lumine.config.get("color-inline.ignoredNames"))
    ) {
      delete state.variables;
      delete state.buffers;
      delete state.paths;
    }

    return new ColorProject(state);
  }

  constructor(state = {}) {
    let buffers, timestamp, variables;
    if (Emitter == null) {
      ({ Emitter, CompositeDisposable, Disposable, Range } = require("lumine"));
    }
    if (VariablesCollection == null) {
      VariablesCollection = require("./variables-collection");
    }

    ({
      includeThemes: this.includeThemes,
      ignoredNames: this.ignoredNames,
      sourceNames: this.sourceNames,
      ignoredScopes: this.ignoredScopes,
      paths: this.paths,
      searchNames: this.searchNames,
      ignoreGlobalSourceNames: this.ignoreGlobalSourceNames,
      ignoreGlobalIgnoredNames: this.ignoreGlobalIgnoredNames,
      ignoreGlobalIgnoredScopes: this.ignoreGlobalIgnoredScopes,
      ignoreGlobalSearchNames: this.ignoreGlobalSearchNames,
      ignoreGlobalSupportedFiletypes: this.ignoreGlobalSupportedFiletypes,
      supportedFiletypes: this.supportedFiletypes,
      sassShadeAndTintImplementation: this.sassShadeAndTintImplementation,
      variables,
      timestamp,
      buffers,
    } = state);

    // State may have been serialized on another platform, and a path in the
    // foreign spelling matches nothing the scanner finds -- so the file is
    // taken for new, scanned again, and both spellings end up in the list.
    if (this.paths != null) this.paths = this.paths.map(toNative);

    this.emitter = new Emitter();
    this.subscriptions = new CompositeDisposable();
    this.colorBuffersByEditorId = {};
    this.detachedColorBuffers = new Set();
    this.observedBuffers = new Map();
    this.buffersByPath = new Map();
    this.liveVariableSources = new Map();
    this.bufferVariableRequests = new WeakMap();
    this.bufferStates = buffers != null ? buffers : {};
    this.variablesRevision = 0;

    this.variableExpressionsRegistry = require("./variable-expressions");
    this.colorExpressionsRegistry = require("./color-expressions");

    if (variables != null) {
      // This is nested state owned by ColorProject, not a workspace item. Going
      // through the global deserializer here re-enters this package's deferred
      // activation wrapper while `activate()` is still running. Restore it
      // directly so opening the first editor cannot recursively activate the
      // package and construct projects forever.
      this.variables = VariablesCollection.deserialize(variables);
    } else {
      this.variables = new VariablesCollection();
    }

    this.subscriptions.add(
      this.variables.onDidChange((results) => {
        this.invalidateVariables();
        return this.emitVariablesChangeEvent(results);
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.sourceNames", () => {
        return this.updatePaths();
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.ignoredNames", () => {
        return this.updatePaths();
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("core.ignoredNames", () => {
        return this.updatePaths();
      }),
    );
    this.subscriptions.add(
      lumine.project.onDidChangePaths(() => {
        if (!this.destroyed) this.updatePaths().catch((error) => console.error(error));
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.ignoredBufferNames", (ignoredBufferNames) => {
        this.ignoredBufferNames = ignoredBufferNames;
        this.ignoredBufferNamesMatcher = lumine.project.compileIgnoredNames(
          ignoredBufferNames || [],
          { useCoreIgnoredNames: false },
        );
        return this.updateColorBuffers();
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.ignoredScopes", () => {
        return this.emitter.emit("did-change-ignored-scopes", this.getIgnoredScopes());
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.supportedFiletypes", () => {
        this.updateIgnoredFiletypes();
        return this.emitter.emit("did-change-ignored-scopes", this.getIgnoredScopes());
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.ignoreVcsIgnoredPaths", () => {
        // Not before the project is initialized, the way the two observers
        // above reach the same work through `updatePaths`. `observe` calls back
        // once during this constructor, and `loadPathsAndVariables` decides
        // whether to rescan every path or only the dirty ones by asking whether
        // the collection holds any variables yet -- which, for a project being
        // restored, it does not until `onceInitialized` has run. Reaching it
        // this early rescanned the whole project over its own restored state.
        if (!this.initialized) {
          return Promise.resolve();
        }
        return this.loadPathsAndVariables();
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.sassShadeAndTintImplementation", () => {
        return this.colorExpressionsRegistry.emitter.emit("did-update-expressions", {
          registry: this.colorExpressionsRegistry,
        });
      }),
    );

    const svgColorExpression = this.colorExpressionsRegistry.getExpression(
      "color-inline:named_colors",
    );
    this.subscriptions.add(
      lumine.config.observe("color-inline.filetypesForColorWords", (scopes) => {
        svgColorExpression.scopes = scopes != null ? scopes : [];
        return this.colorExpressionsRegistry.emitter.emit("did-update-expressions", {
          name: svgColorExpression.name,
          registry: this.colorExpressionsRegistry,
        });
      }),
    );

    this.subscriptions.add(
      this.colorExpressionsRegistry.onDidUpdateExpressions(({ name }) => {
        if (this.paths == null || name === "color-inline:variables") {
          return;
        }
        this.invalidateVariables();
        return this.variables.evaluateVariables(this.variables.getVariables(), () => {
          return (() => {
            const result = [];
            for (var id in this.colorBuffersByEditorId) {
              var colorBuffer = this.colorBuffersByEditorId[id];
              result.push(colorBuffer.update({ background: true }));
            }
            return result;
          })();
        });
      }),
    );

    this.subscriptions.add(
      this.variableExpressionsRegistry.onDidUpdateExpressions(() => {
        if (this.paths == null) {
          return;
        }
        this.invalidateVariables();
        return this.reloadVariablesForPaths(this.getPaths());
      }),
    );

    if (timestamp != null) {
      this.timestamp = new Date(Date.parse(timestamp));
    }

    this.updateIgnoredFiletypes();

    if (this.paths != null) {
      this.initialize();
    }
    this.initializeBuffers();
    this.subscriptions.add(
      lumine.config.onDidChange("color-inline.maximumAnalysisLength", ({ oldValue, newValue }) => {
        const { limit } = require("./analysis-budget");
        if (limit(oldValue) === limit(newValue)) return;
        if (this.destroyed) return;
        this.invalidateVariables();
        this.pathsScanner?.terminateRunningTask();
        const paths = this.getPaths() ?? [];
        this.deleteVariablesForPaths(paths);
        this.emitter.emit("did-change-document-analysis", { budgetsChanged: true });
        if (this.initialized)
          void this.scanAndUpdateVariables(paths).catch((error) => {
            if (!this.destroyed) console.error("Unable to refresh color analysis budget", error);
          });
      }),
    );
    this.subscriptions.add(
      lumine.config.onDidChange("core.customFileTypes", ({ oldValue, newValue }) => {
        const scope = lumine.grammars.nullGrammar.scopeName;
        if (JSON.stringify(oldValue?.[scope] ?? []) === JSON.stringify(newValue?.[scope] ?? []))
          return;
        this.invalidateVariables();
        this.pathsScanner?.terminateRunningTask();
        const paths = this.getPaths() ?? [];
        this.deleteVariablesForPaths(
          paths.filter((filePath) => this.isPathAnalysisDisabled(filePath)),
        );
        this.emitter.emit("did-change-document-analysis", { associationsChanged: true });
        if (this.initialized)
          void this.scanAndUpdateVariables(paths).catch((error) => {
            if (!this.destroyed)
              console.error("Unable to refresh color source associations", error);
          });
      }),
    );
  }

  onDidInitialize(callback) {
    return this.emitter.on("did-initialize", callback);
  }

  onDidDestroy(callback) {
    return this.emitter.on("did-destroy", callback);
  }

  onDidUpdateVariables(callback) {
    return this.emitter.on("did-update-variables", callback);
  }

  onDidChangeDocumentAnalysis(callback) {
    return this.emitter.on("did-change-document-analysis", callback);
  }

  isPathAnalysisDisabled(filePath) {
    if (!filePath) return false;
    const sources = this.buffersByPath.get(analysisPathKey(filePath));
    if (sources) {
      for (const source of sources) if (!source.unavailable) return false;
      return true;
    }
    const grammar = lumine.grammars.nullGrammar;
    const patterns = lumine.config.get("core.customFileTypes")?.[grammar.scopeName];
    return !!patterns?.length && lumine.grammars.getGrammarScore(grammar, filePath, "") > 0;
  }

  onDidCreateColorBuffer(callback) {
    return this.emitter.on("did-create-color-buffer", callback);
  }

  onDidChangeIgnoredScopes(callback) {
    return this.emitter.on("did-change-ignored-scopes", callback);
  }

  onDidChangePaths(callback) {
    return this.emitter.on("did-change-paths", callback);
  }

  onDidChangeSettings(callback) {
    return this.emitter.on("did-change-settings", callback);
  }

  emitSettingsChange(key) {
    const value = this[key] == null ? undefined : structuredClone(this[key]);
    this.emitter.emit("did-change-settings", { key, value });
  }

  observeColorBuffers(callback) {
    for (var id in this.colorBuffersByEditorId) {
      var colorBuffer = this.colorBuffersByEditorId[id];
      callback(colorBuffer);
    }
    return this.onDidCreateColorBuffer(callback);
  }

  isInitialized() {
    return this.initialized;
  }

  isDestroyed() {
    return this.destroyed;
  }

  initialize() {
    if (this.isInitialized()) {
      return Promise.resolve(this.variables.getVariables());
    }
    if (this.initializePromise != null) {
      return this.initializePromise;
    }
    return (this.initializePromise = new Promise((resolve) => {
      return this.variables.onceInitialized(resolve);
    })
      .then(() => {
        return this.loadPathsAndVariables();
      })
      .then(() => {
        if (this.destroyed) return;
        if (this.includeThemes) {
          return this.includeThemesVariables();
        }
      })
      .then(() => {
        if (this.destroyed) return [];
        const paths = new Set(this.paths);
        for (const { path, unavailable } of this.observedBuffers.values()) {
          if (path && unavailable) paths.add(path);
        }
        this.deleteVariablesForPaths(
          [...paths].filter((filePath) => this.isPathAnalysisDisabled(filePath)),
        );
        this.initialized = true;

        const variables = this.variables.getVariables();
        this.emitter.emit("did-initialize", variables);
        return variables;
      }));
  }

  getCandidateScanner() {
    const CandidateScanner = require("./candidate-scanner");
    return (this.candidateScanner ??= new CandidateScanner());
  }

  destroy() {
    if (this.destroyed) {
      return;
    }

    this.destroyed = true;

    this.candidateScanner?.dispose();
    this.pathsScanner?.terminateRunningTask();
    this.pathsAbortController?.abort();
    this.variables.dispose();

    for (var id in this.colorBuffersByEditorId) {
      var buffer = this.colorBuffersByEditorId[id];
      buffer.destroy();
    }
    this.colorBuffersByEditorId = null;

    this.subscriptions.dispose();
    this.subscriptions = null;
    this.liveVariableSources.clear();

    this.emitter.emit("did-destroy", this);
    return this.emitter.dispose();
  }

  reload() {
    return this.initialize()
      .then(() => {
        this.invalidateVariables();
        this.variables.reset();
        this.paths = [];
        return this.loadPathsAndVariables();
      })
      .then(() => {
        if (lumine.config.get("color-inline.notifyReloads")) {
          return lumine.notifications.addSuccess("Color Inline successfully reloaded", {
            dismissable: lumine.config.get("color-inline.dismissableReloadNotifications"),
            description: `Found:
- **${this.paths.length}** path(s)
- **${this.getVariables().length}** variables(s) including **${this.getColorVariables().length}** color(s)\
`,
          });
        } else {
          return console.log(`Found:
- ${this.paths.length} path(s)
- ${this.getVariables().length} variables(s) including ${this.getColorVariables().length} color(s)\
`);
        }
      })
      .catch(function (reason) {
        const detail = reason.message;
        const { stack } = reason;
        lumine.notifications.addError("Color Inline couldn't be reloaded", {
          detail,
          stack,
          dismissable: true,
        });
        return console.error(reason);
      });
  }

  loadPathsAndVariables() {
    const discovery = this.loadPaths();
    const owner = this.pathsAbortController;
    const current = () =>
      !this.destroyed && this.pathsAbortController === owner && !owner.signal.aborted;
    return discovery
      .then((result) => {
        if (result == null || !current()) return null;
        const { dirtied, removed } = result;
        // We can find removed files only when there's already paths from
        // a serialized state
        if (removed.length > 0) {
          this.paths = this.paths.filter((p) => !removed.includes(p));
          this.deleteVariablesForPaths(removed);
          if (!current()) return null;
        }

        // There was serialized paths, and the initialization discovered
        // some new or dirty ones.
        if (this.paths != null && dirtied.length > 0) {
          for (var path of dirtied) {
            if (!this.paths.includes(path)) {
              this.paths.push(path);
            }
          }

          // There was also serialized variables, so we'll rescan only the
          // dirty paths
          if (this.variables.length) {
            return dirtied;
            // There was no variables, so it's probably because the markers
            // version changed, we'll rescan all the files
          } else {
            return this.paths;
          }
          // There was no serialized paths, so there's no variables neither
        } else if (this.paths == null) {
          return (this.paths = dirtied);
          // Only the markers version changed, all the paths from the serialized
          // state will be rescanned
        } else if (!this.variables.length) {
          return this.paths;
          // Nothing changed, there's no dirty paths to rescan
        } else {
          return [];
        }
      })
      .then((paths) => {
        if (paths == null || !current()) return null;
        return this.scanAndUpdateVariables(paths);
      });
  }

  findAllColors() {
    if (ColorSearch == null) {
      ColorSearch = require("./color-search");
    }

    const patterns = this.getSearchNames();
    return new ColorSearch({
      sourceNames: patterns,
      project: this,
      ignoredNames: this.getIgnoredNames(),
      context: this.getContext(),
    });
  }

  //#    ########  ##     ## ######## ######## ######## ########   ######
  //#    ##     ## ##     ## ##       ##       ##       ##     ## ##    ##
  //#    ##     ## ##     ## ##       ##       ##       ##     ## ##
  //#    ########  ##     ## ######   ######   ######   ########   ######
  //#    ##     ## ##     ## ##       ##       ##       ##   ##         ##
  //#    ##     ## ##     ## ##       ##       ##       ##    ##  ##    ##
  //#    ########   #######  ##       ##       ######## ##     ##  ######

  initializeBuffers() {
    return this.subscriptions.add(
      lumine.workspace.observeTextEditorBuffers((buffer, getEditor, getEditors) =>
        this.observeBufferAnalysis(buffer, getEditor, getEditors),
      ),
      lumine.workspace.observeTextEditors((editor) => this.refreshEditorColors(editor)),
    );
  }

  observeBufferAnalysis(buffer, getEditor, getEditors) {
    const { configuredLimit } = require("./analysis-budget");
    const state = { path: null, unavailable: false, getEditors };
    this.observedBuffers.set(buffer, state);
    const unavailable = () => {
      const grammar = buffer.getLanguageMode().getGrammar?.();
      return (
        !grammar ||
        grammar === lumine.grammars.nullGrammar ||
        buffer.getLength() > configuredLimit()
      );
    };
    const refresh = (updateViews = true) => {
      const editor = getEditor();
      if (this.destroyed || !editor) return;
      const path = buffer.getPath();
      const { path: previousPath, unavailable: wasUnavailable } = state;
      state.unavailable = unavailable();
      this.trackBufferPath(state, path);
      if (previousPath && (previousPath !== path || (!wasUnavailable && state.unavailable)))
        this.retireBufferVariables(buffer, previousPath);
      const previousDisabledPath = wasUnavailable ? previousPath : null;
      const disabledPath = state.unavailable ? path : null;
      if ((previousDisabledPath || null) !== (disabledPath || null)) {
        this.invalidateVariables();
        this.pathsScanner?.terminateRunningTask();
        if (disabledPath && this.isPathAnalysisDisabled(disabledPath))
          this.deleteVariablesForPath(disabledPath);
        this.emitter.emit("did-change-document-analysis", { editor });
      }
      if (updateViews) for (const view of getEditors()) this.refreshEditorColors(view);
    };
    const subscription = new CompositeDisposable(
      buffer.onDidChangeLanguageMode(() => refresh()),
      buffer.onDidChangePath(() => refresh()),
      buffer.onDidApplyChanges(() => {
        if (unavailable() !== state.unavailable) refresh();
      }),
      lumine.config.onDidChange("color-inline.maximumAnalysisLength", () => refresh()),
      new Disposable(() => {
        const path = state.path;
        this.observedBuffers.delete(buffer);
        this.trackBufferPath(state, null);
        if (path) this.retireBufferVariables(buffer, path);
      }),
    );
    refresh(false);
    return subscription;
  }

  trackBufferPath(state, path) {
    if (state.path === path) return;
    if (state.path) {
      const key = analysisPathKey(state.path);
      const sources = this.buffersByPath.get(key);
      sources.delete(state);
      if (!sources.size) this.buffersByPath.delete(key);
    }
    state.path = path;
    if (path) {
      const key = analysisPathKey(path);
      let sources = this.buffersByPath.get(key);
      if (!sources) this.buffersByPath.set(key, (sources = new Set()));
      sources.add(state);
    }
  }

  refreshEditorColors(editor) {
    if (this.destroyed || editor.isDestroyed()) return;
    const path = editor.getPath();
    if (this.observedBuffers.get(editor.getBuffer())?.unavailable || this.isBufferIgnored(path)) {
      this.colorBuffersByEditorId[editor.id]?.destroy();
      delete this.bufferStates[editor.id];
      return;
    }
    if (!path) return;
    const colors = this.colorBufferForEditor(editor, { observed: true });
    if (colors) {
      this.detachedColorBuffers.delete(colors);
      lumine.views.getView(colors).attach();
    }
  }

  retireBufferVariables(buffer, path) {
    if (this.bufferVariableRequests.get(buffer)?.path === path)
      this.bufferVariableRequests.delete(buffer);
    if (this.liveVariableSources.get(path) !== buffer) return;
    this.liveVariableSources.delete(path);
    if (this.destroyed) return;
    this.deleteVariablesForPath(path);
    if (this.hasPath(path) && !this.isPathAnalysisDisabled(path)) {
      void this.reloadVariablesForPath(path).catch((error) => {
        if (!this.destroyed) console.error("Unable to refresh a closed color source", error);
      });
    }
  }

  hasColorBufferForEditor(editor) {
    if (this.destroyed || editor == null) {
      return false;
    }
    return this.colorBuffersByEditorId[editor.id] != null;
  }

  colorBufferForEditor(editor, { observed = false } = {}) {
    let buffer, state, subscription;
    if (this.destroyed) {
      return;
    }
    if (
      editor == null ||
      editor.isDestroyed() ||
      editor.getGrammar() === lumine.grammars.nullGrammar ||
      editor.getBuffer().getLength() > require("./analysis-budget").configuredLimit()
    ) {
      return;
    }

    if (ColorBuffer == null) {
      ColorBuffer = require("./color-buffer");
    }

    if (this.colorBuffersByEditorId[editor.id] != null) {
      return this.colorBuffersByEditorId[editor.id];
    }

    if (this.bufferStates[editor.id] != null) {
      state = this.bufferStates[editor.id];
      state.editor = editor;
      state.project = this;
      delete this.bufferStates[editor.id];
    } else {
      state = { editor, project: this };
    }

    this.colorBuffersByEditorId[editor.id] = buffer = new ColorBuffer(state);
    if (!observed) this.detachedColorBuffers.add(buffer);

    this.subscriptions.add(
      (subscription = buffer.onDidDestroy(() => {
        this.subscriptions.remove(subscription);
        subscription.dispose();
        if (this.colorBuffersByEditorId[editor.id] === buffer)
          delete this.colorBuffersByEditorId[editor.id];
        this.detachedColorBuffers.delete(buffer);
        const source = editor.getBuffer();
        const path = editor.getPath();
        if (
          !this.destroyed &&
          this.liveVariableSources.get(path) === source &&
          !this.observedBuffers.has(source) &&
          !this.colorBufferForEditors(lumine.workspace.getTextEditorsForBuffer(source))
        )
          this.retireDetachedBufferVariables(source, path);
      })),
    );

    this.emitter.emit("did-create-color-buffer", buffer);

    return buffer;
  }

  retireDetachedBufferVariables(buffer, path) {
    for (const colors of this.detachedColorBuffers) {
      if (!colors.editor.isDestroyed() && colors.editor.getBuffer() === buffer) return;
    }
    this.retireBufferVariables(buffer, path);
  }

  colorBufferForEditors(editors) {
    for (const editor of editors) {
      const colors = this.colorBuffersByEditorId[editor.id];
      if (colors?.editor === editor && !colors.destroyed && !editor.isDestroyed()) return colors;
    }
  }

  colorBufferForPath(path) {
    if (this.destroyed || !path) return;
    const editors = lumine.workspace.getTextEditorsForPath(path, { exact: true });
    const open = this.colorBufferForEditors(editors);
    if (open) return open;
    // A transfer can temporarily remove a live editor from the pane index.
    for (const source of this.buffersByPath.get(analysisPathKey(path)) ?? []) {
      if (source.path !== path) continue;
      const colors = this.colorBufferForEditors(source.getEditors());
      if (colors) return colors;
    }
    for (const colors of this.detachedColorBuffers) {
      if (!colors.editor.isDestroyed() && colors.editor.getPath() === path) return colors;
    }
  }

  updateColorBuffers() {
    let buffer;
    for (var id in this.colorBuffersByEditorId) {
      buffer = this.colorBuffersByEditorId[id];
      if (this.isBufferIgnored(buffer.editor.getPath())) {
        buffer.destroy();
        delete this.colorBuffersByEditorId[id];
      }
    }

    try {
      if (this.colorBuffersByEditorId != null) {
        return (() => {
          const result = [];
          for (var editor of lumine.workspace.getTextEditors()) {
            if (this.hasColorBufferForEditor(editor) || this.isBufferIgnored(editor.getPath())) {
              continue;
            }

            buffer = this.colorBufferForEditor(editor, { observed: true });
            if (buffer != null) {
              var bufferElement = lumine.views.getView(buffer);
              result.push(bufferElement.attach());
            } else {
              result.push(undefined);
            }
          }
          return result;
        })();
      }
    } catch (e) {
      return console.log(e);
    }
  }

  isBufferIgnored(path) {
    if (!path) {
      return false;
    }

    path = lumine.project.relativize(path);
    return this.ignoredBufferNamesMatcher.matches(path);
  }

  //#    ########     ###    ######## ##     ##  ######
  //#    ##     ##   ## ##      ##    ##     ## ##    ##
  //#    ##     ##  ##   ##     ##    ##     ## ##
  //#    ########  ##     ##    ##    #########  ######
  //#    ##        #########    ##    ##     ##       ##
  //#    ##        ##     ##    ##    ##     ## ##    ##
  //#    ##        ##     ##    ##    ##     ##  ######

  getPaths() {
    return this.paths != null ? this.paths.slice() : undefined;
  }

  appendPath(path) {
    if (path != null && this.paths && !this.hasPath(path) && !this.isIgnoredPath(path)) {
      this.invalidateVariables();
      return this.paths.push(path);
    }
  }

  hasPath(path) {
    return (this.paths != null ? this.paths : []).includes(path);
  }

  loadPaths(noKnownPaths = false) {
    if (this.destroyed) return Promise.resolve(null);
    if (PathsLoader == null) {
      PathsLoader = require("./paths-loader");
    }

    this.pathsAbortController?.abort();
    const controller = new AbortController();
    this.pathsAbortController = controller;
    return new Promise((resolve, reject) => {
      const rootPaths = this.getRootPaths();
      const knownPaths = noKnownPaths ? [] : this.paths != null ? this.paths : [];
      const config = {
        knownPaths,
        timestamp: this.timestamp,
        ignoredNames: this.getIgnoredNames(),
        signal: controller.signal,
        paths: rootPaths,
        traverseIntoSymlinkDirectories: lumine.config.get(
          "color-inline.traverseIntoSymlinkDirectories",
        ),
        sourceNames: this.getSourceNames(),
        ignoreVcsIgnores: lumine.config.get("color-inline.ignoreVcsIgnoredPaths"),
      };
      const current = () =>
        !this.destroyed && this.pathsAbortController === controller && !controller.signal.aborted;
      return PathsLoader.loadPaths(config).then(
        (results) => {
          if (!current()) return resolve(null);
          for (var p of knownPaths) {
            var isDescendentOfRootPaths = rootPaths.some((root) => {
              const relative = nodePath.relative(root, p);
              return (
                relative === "" ||
                (!nodePath.isAbsolute(relative) &&
                  relative !== ".." &&
                  !relative.startsWith(`..${nodePath.sep}`))
              );
            });

            if (!isDescendentOfRootPaths) {
              if (results.removed == null) {
                results.removed = [];
              }
              results.removed.push(p);
            }
          }

          return resolve(results);
        },
        (error) => (current() ? reject(error) : resolve(null)),
      );
    });
  }

  updatePaths() {
    if (this.destroyed || !this.initialized) {
      return Promise.resolve();
    }

    const discovery = this.loadPaths();
    const owner = this.pathsAbortController;
    const current = () =>
      !this.destroyed && this.pathsAbortController === owner && !owner.signal.aborted;
    return discovery.then((result) => {
      if (result == null || !current()) return;
      const { dirtied, removed } = result;
      this.deleteVariablesForPaths(removed);
      if (!current()) return;

      this.paths = this.paths.filter((p) => !removed.includes(p));
      for (var p of dirtied) {
        if (!this.paths.includes(p)) {
          this.paths.push(p);
        }
      }

      this.emitter.emit("did-change-paths", this.getPaths());
      if (!current()) return;
      return this.reloadVariablesForPaths(dirtied);
    });
  }

  isVariablesSourcePath(path) {
    if (!path) {
      return false;
    }

    path = lumine.project.relativize(path);
    return matchesAny(path, this.getSourceNames());
  }

  isIgnoredPath(path) {
    if (!path) {
      return false;
    }

    path = lumine.project.relativize(path);
    return this.getIgnoredNamesMatcher().matches(path);
  }

  scopeFromFileName(path) {
    if (scopeFromFileName == null) {
      scopeFromFileName = require("./scope-from-file-name");
    }

    let scope = scopeFromFileName(path);

    if (scope === "sass" || scope === "scss") {
      scope = [scope, this.getSassScopeSuffix()].join(":");
    }

    return scope;
  }

  //#    ##     ##    ###    ########   ######
  //#    ##     ##   ## ##   ##     ## ##    ##
  //#    ##     ##  ##   ##  ##     ## ##
  //#    ##     ## ##     ## ########   ######
  //#     ##   ##  ######### ##   ##         ##
  //#      ## ##   ##     ## ##    ##  ##    ##
  //#       ###    ##     ## ##     ##  ######

  getPalette() {
    if (Palette == null) {
      Palette = require("./palette");
    }

    if (!this.isInitialized()) {
      return new Palette();
    }
    return new Palette(this.getColorVariables());
  }

  getContext() {
    return this.variables.getContext();
  }

  getVariables() {
    return this.variables.getVariables();
  }

  getVariableExpressionsRegistry() {
    return this.variableExpressionsRegistry;
  }

  getVariableById(id) {
    return this.variables.getVariableById(id);
  }

  getVariableByName(name) {
    return this.variables.getVariableByName(name);
  }

  getColorVariables() {
    return this.variables.getColorVariables();
  }

  getColorExpressionsRegistry() {
    return this.colorExpressionsRegistry;
  }

  showVariableInFile(variable) {
    return lumine.workspace.open(variable.path).then(function (editor) {
      if (Range == null) {
        ({ Emitter, CompositeDisposable, Range } = require("lumine"));
      }

      const buffer = editor.getBuffer();

      const bufferRange = Range.fromObject([
        buffer.positionForCharacterIndex(variable.range[0]),
        buffer.positionForCharacterIndex(variable.range[1]),
      ]);

      return editor.setSelectedBufferRange(bufferRange, { mode: "zone" });
    });
  }

  emitVariablesChangeEvent(results) {
    return this.emitter.emit("did-update-variables", results);
  }

  loadVariablesForPath(path) {
    return this.loadVariablesForPaths([path]);
  }

  loadVariablesForPaths(paths) {
    return this.scanPathsForVariables(paths);
  }

  invalidateVariables() {
    this.variablesRevision = (this.variablesRevision ?? 0) + 1;
  }

  updateVariablesCollection(results, paths, revision, isCurrent = () => true) {
    // Disk reloads and edits may finish in a different order. Ingestion yields
    // to input, so each project owns one queue for its collection mutations.
    const previous = this.variablesUpdatePromise || Promise.resolve();
    const update = previous.then(async () => {
      if (this.destroyed || results == null) return null;
      const source = results[OPEN_VARIABLE_SOURCE];
      const isStale = () =>
        !isCurrent() ||
        (source && !source.isCurrent()) ||
        (revision != null && revision !== (this.variablesRevision ?? 0));
      if (isStale()) return STALE_VARIABLES;
      if (source) this.liveVariableSources.set(source.path, source.buffer);
      else if (results.preEvaluated)
        // The worker returns its entire collection. Only the requested paths
        // were read from disk; other entries can still belong to open editors.
        for (const path of paths) this.liveVariableSources.delete(path);
      let stale = false;
      const result = await this.variables.updateCollectionAsync(
        results,
        results.preEvaluated ? results.paths : paths,
        {
          preEvaluated: results.preEvaluated === true,
          shouldAbort: () => {
            stale ||= isStale();
            return this.destroyed || stale;
          },
        },
      );
      return stale ? STALE_VARIABLES : result;
    });
    this.variablesUpdatePromise = update.catch(() => {});
    return update;
  }

  scanAndUpdateVariables(
    paths,
    { load = (paths) => this.loadVariablesForPaths(paths), isCurrent = () => true } = {},
  ) {
    // A worker returns a complete snapshot. Keep scanning and applying it in
    // the same queue, so the next request receives the previous request's
    // committed state instead of overwriting another source with an old copy.
    const previous = this.variableScanPromise || Promise.resolve();
    const update = previous.then(async () => {
      while (!this.destroyed && isCurrent()) {
        const revision = this.variablesRevision ?? 0;
        const currentPaths = paths.filter(
          (path) => this.paths == null || this.paths.includes(path),
        );
        const results = await (currentPaths.length
          ? load(currentPaths)
          : this.loadVariablesForPaths([]));
        if (!isCurrent()) return null;
        // Deletions, reloads and theme changes retain their synchronous APIs.
        // If one changed the input state while the worker was scanning, rebase
        // the request on that state instead of reviving its old declarations.
        if (revision !== (this.variablesRevision ?? 0)) continue;
        const result = await this.updateVariablesCollection(
          results,
          currentPaths,
          revision,
          isCurrent,
        );
        if (result !== STALE_VARIABLES) return result;
      }
      return null;
    });
    this.variableScanPromise = update.catch(() => {});
    return update;
  }

  getVariablesForPath(path) {
    return this.variables.getVariablesForPath(path);
  }

  getVariablesForPaths(paths) {
    return this.variables.getVariablesForPaths(paths);
  }

  deleteVariablesForPath(path) {
    return this.deleteVariablesForPaths([path]);
  }

  deleteVariablesForPaths(paths) {
    if (paths.length > 0) this.invalidateVariables();
    for (const path of paths) this.liveVariableSources.delete(path);
    return this.variables.deleteVariablesForPaths(paths);
  }

  reloadVariablesForPath(path, colorBuffer) {
    if (!colorBuffer) return this.reloadVariablesForPaths([path]);
    if (this.destroyed || this.isPathAnalysisDisabled(path)) return Promise.resolve(null);
    const buffer = colorBuffer.editor.getBuffer();
    const revision = buffer.getTextRevision();
    const mode = buffer.getLanguageMode();
    const previous = this.bufferVariableRequests.get(buffer);
    if (
      previous?.path === path &&
      previous.revision === revision &&
      previous.mode === mode &&
      (previous.pending || previous.projectRevision === this.variablesRevision)
    )
      return previous.promise;

    const request = {
      path,
      revision,
      mode,
      pending: true,
      projectRevision: this.variablesRevision,
    };
    const isCurrent = () =>
      this.bufferVariableRequests.get(buffer) === request &&
      !buffer.isDestroyed() &&
      buffer.getPath() === path &&
      buffer.getTextRevision() === revision &&
      buffer.getLanguageMode() === mode;
    this.bufferVariableRequests.set(buffer, request);
    request.promise = this.reloadVariablesForPaths([path], {
      load: () => this.scanOpenVariables(path, colorBuffer),
      isCurrent,
    }).then(
      (result) => {
        request.pending = false;
        if (isCurrent()) {
          if (result === null || !this.hasPath(path)) this.bufferVariableRequests.delete(buffer);
          else request.projectRevision = this.variablesRevision;
        }
        return result;
      },
      (error) => {
        if (isCurrent()) this.bufferVariableRequests.delete(buffer);
        throw error;
      },
    );
    return request.promise;
  }

  reloadVariablesForPaths(paths, options) {
    let promise = Promise.resolve();
    if (!this.isInitialized()) {
      promise = this.initialize();
    }

    return promise.then(() => {
      if (this.destroyed) return null;
      if (paths.some((path) => !this.paths.includes(path))) {
        return Promise.resolve([]);
      }

      return this.scanAndUpdateVariables(paths, options);
    });
  }

  async scanOpenVariables(path, first) {
    const buffer = first.editor.getBuffer();
    const observed = this.observedBuffers.get(buffer);
    const revision = buffer.getTextRevision();
    const mode = buffer.getLanguageMode();
    const isCurrent = () =>
      !this.destroyed &&
      !buffer.isDestroyed() &&
      buffer.getPath() === path &&
      buffer.getTextRevision() === revision &&
      buffer.getLanguageMode() === mode &&
      (observed
        ? this.observedBuffers.get(buffer) === observed && !observed.unavailable
        : !first.editor.isDestroyed());
    let source = first;
    while (source && isCurrent()) {
      const active = () => !source.destroyed && !source.editor.isDestroyed();
      const result = active() ? await source.scanBufferForVariables() : null;
      if (!isCurrent()) return null;
      if (active()) {
        if (result != null) result[OPEN_VARIABLE_SOURCE] = { path, buffer, isCurrent };
        return result;
      }
      source =
        this.colorBufferForEditors(lumine.workspace.getTextEditorsForBuffer(buffer)) ??
        this.colorBufferForEditors(observed?.getEditors() ?? []);
    }
    return null;
  }

  scanPathsForVariables(paths, callback = (results) => results) {
    paths = paths.filter((filePath) => !this.isPathAnalysisDisabled(filePath));
    if (paths.length === 0) return Promise.resolve(callback([]));
    let colorBuffer;
    if (paths.length === 1 && (colorBuffer = this.colorBufferForPath(paths[0]))) {
      return this.scanOpenVariables(paths[0], colorBuffer).then(callback);
    } else {
      if (PathsScanner == null) {
        PathsScanner = require("./paths-scanner");
      }

      this.pathsScanner ??= new PathsScanner.PathsScanner();
      return this.pathsScanner
        .scanProject(
          paths.map((p) => [p, this.scopeFromFileName(p)]),
          this.variableExpressionsRegistry,
          {
            state: this.variables.serialize(),
            colorRegistry: this.colorExpressionsRegistry,
            config: {
              maximumAnalysisLength: require("./analysis-budget").configuredLimit(),
              filetypesForColorWords: lumine.config.get("color-inline.filetypesForColorWords"),
              sassShadeAndTintImplementation: lumine.config.get(
                "color-inline.sassShadeAndTintImplementation",
              ),
            },
          },
        )
        .then((result) => {
          if (result == null || this.destroyed) return callback(null);
          if (result.omittedPaths?.length)
            lumine.notifications.addWarning("Color Inline skipped oversized project sources", {
              detail: `${result.omittedPaths.length} source(s) exceed the configured analysis input budget. Their previous color variables were removed.`,
              dismissable: true,
            });
          const results = result.variables;
          results.preEvaluated = result.preEvaluated;
          results.paths = result.paths;
          return callback(results);
        })
        .catch((error) => {
          if (error.code === "ERR_COLOR_ANALYSIS_BUDGET") this.deleteVariablesForPaths(paths);
          throw error;
        });
    }
  }

  loadThemesVariables() {
    if (THEME_VARIABLES == null) {
      ({ THEME_VARIABLES } = require("./uris"));
    }
    if (getThemeColorVariables == null) {
      getThemeColorVariables = require("./theme-variables");
    }

    let iterator = 0;
    let colorContext;
    const variables = [];
    const definitions = getThemeColorVariables();

    const div = document.createElement("div");
    div.className = "color-inline-sampler";
    div.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;";
    for (const { name } of definitions) {
      const node = document.createElement("div");
      node.style.color = `var(--${name})`;
      div.appendChild(node);
    }
    document.body.appendChild(div);

    try {
      definitions.forEach(function ({ name }, i) {
        let { color } = getComputedStyle(div.children[i]);
        // Relative colors may serialize as lch() or color(), while the palette
        // reader accepts rgb()/rgba(). Ask Chromium to convert to the sRGB bytes
        // used by the palette rather than interpreting modern color syntax here.
        if (!/^rgba?\(/i.test(color)) {
          if (!colorContext) {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            colorContext = canvas.getContext("2d", { willReadFrequently: true });
          }
          colorContext.clearRect(0, 0, 1, 1);
          colorContext.fillStyle = color;
          colorContext.fillRect(0, 0, 1, 1);
          const [red, green, blue, alpha] = colorContext.getImageData(0, 0, 1, 1).data;
          color = `rgba(${red}, ${green}, ${blue}, ${alpha / 255})`;
        }
        const end = iterator + name.length + color.length + 4;
        variables.push({
          name: `@${name}`,
          line: i,
          value: color,
          range: [iterator, end],
          path: THEME_VARIABLES,
        });
        iterator = end;
      });
    } finally {
      div.remove();
    }
    return variables;
  }

  //#     ######  ######## ######## ######## #### ##    ##  ######    ######
  //#    ##    ## ##          ##       ##     ##  ###   ## ##    ##  ##    ##
  //#    ##       ##          ##       ##     ##  ####  ## ##        ##
  //#     ######  ######      ##       ##     ##  ## ## ## ##   ####  ######
  //#          ## ##          ##       ##     ##  ##  #### ##    ##        ##
  //#    ##    ## ##          ##       ##     ##  ##   ### ##    ##  ##    ##
  //#     ######  ########    ##       ##    #### ##    ##  ######    ######

  getRootPaths() {
    return lumine.project.getPaths();
  }

  getSassScopeSuffix() {
    let left;
    return (left =
      this.sassShadeAndTintImplementation != null
        ? this.sassShadeAndTintImplementation
        : lumine.config.get("color-inline.sassShadeAndTintImplementation")) != null
      ? left
      : "compass";
  }

  setSassShadeAndTintImplementation(sassShadeAndTintImplementation) {
    this.sassShadeAndTintImplementation = sassShadeAndTintImplementation;
    this.emitSettingsChange("sassShadeAndTintImplementation");
    return this.colorExpressionsRegistry.emitter.emit("did-update-expressions", {
      registry: this.colorExpressionsRegistry,
    });
  }

  getSourceNames() {
    let names = [".color-inline"];
    names = names.concat(this.sourceNames != null ? this.sourceNames : []);
    if (!this.ignoreGlobalSourceNames) {
      let left;
      names = names.concat(
        (left = lumine.config.get("color-inline.sourceNames")) != null ? left : [],
      );
    }
    return names;
  }

  setSourceNames(sourceNames = []) {
    this.sourceNames = sourceNames;
    this.emitSettingsChange("sourceNames");
    if (this.initialized == null && this.initializePromise == null) {
      return;
    }

    return this.initialize().then(() => this.loadPathsAndVariables(true));
  }

  setIgnoreGlobalSourceNames(ignoreGlobalSourceNames) {
    this.ignoreGlobalSourceNames = ignoreGlobalSourceNames;
    this.emitSettingsChange("ignoreGlobalSourceNames");
    return this.updatePaths();
  }

  getSearchNames() {
    let names = [];
    names = names.concat(this.sourceNames != null ? this.sourceNames : []);
    names = names.concat(this.searchNames != null ? this.searchNames : []);
    if (!this.ignoreGlobalSearchNames) {
      let left, left1;
      names = names.concat(
        (left = lumine.config.get("color-inline.sourceNames")) != null ? left : [],
      );
      names = names.concat(
        (left1 = lumine.config.get("color-inline.extendedSearchNames")) != null ? left1 : [],
      );
    }
    return names;
  }

  setSearchNames(searchNames = []) {
    this.searchNames = searchNames;
    this.emitSettingsChange("searchNames");
  }

  setIgnoreGlobalSearchNames(ignoreGlobalSearchNames) {
    this.ignoreGlobalSearchNames = ignoreGlobalSearchNames;
    this.emitSettingsChange("ignoreGlobalSearchNames");
  }

  getIgnoredNames() {
    let names = this.ignoredNames != null ? this.ignoredNames : [];
    if (!this.ignoreGlobalIgnoredNames) {
      let left, left1;
      names = names.concat((left = this.getGlobalIgnoredNames()) != null ? left : []);
      names = names.concat((left1 = lumine.config.get("core.ignoredNames")) != null ? left1 : []);
    }
    return names;
  }

  getIgnoredNamesMatcher() {
    const names = this.getIgnoredNames();
    const source = names.join("\0");
    if (!this.ignoredNamesMatcher || this.ignoredNamesMatcherSource !== source) {
      this.ignoredNamesMatcherSource = source;
      this.ignoredNamesMatcher = lumine.project.compileIgnoredNames(names, {
        useCoreIgnoredNames: false,
      });
    }
    return this.ignoredNamesMatcher;
  }

  getGlobalIgnoredNames() {
    return __guard__(lumine.config.get("color-inline.ignoredNames"), (x) =>
      x.map(function (p) {
        if (/\/\*$/.test(p)) {
          return p + "*";
        } else {
          return p;
        }
      }),
    );
  }

  setIgnoredNames(ignoredNames = []) {
    this.ignoredNames = ignoredNames;
    this.emitSettingsChange("ignoredNames");
    if (this.initialized == null && this.initializePromise == null) {
      return Promise.resolve();
    }

    return this.initialize().then(() => {
      const dirtied = this.paths.filter((p) => this.isIgnoredPath(p));
      this.deleteVariablesForPaths(dirtied);

      this.paths = this.paths.filter((p) => !this.isIgnoredPath(p));
      return this.loadPathsAndVariables(true);
    });
  }

  setIgnoreGlobalIgnoredNames(ignoreGlobalIgnoredNames) {
    this.ignoreGlobalIgnoredNames = ignoreGlobalIgnoredNames;
    this.emitSettingsChange("ignoreGlobalIgnoredNames");
    return this.updatePaths();
  }

  getIgnoredScopes() {
    let scopes = this.ignoredScopes != null ? this.ignoredScopes : [];
    if (!this.ignoreGlobalIgnoredScopes) {
      let left;
      scopes = scopes.concat(
        (left = lumine.config.get("color-inline.ignoredScopes")) != null ? left : [],
      );
    }

    scopes = scopes.concat(this.ignoredFiletypes);
    return scopes;
  }

  setIgnoredScopes(ignoredScopes = []) {
    this.ignoredScopes = ignoredScopes;
    this.emitSettingsChange("ignoredScopes");
    return this.emitter.emit("did-change-ignored-scopes", this.getIgnoredScopes());
  }

  setIgnoreGlobalIgnoredScopes(ignoreGlobalIgnoredScopes) {
    this.ignoreGlobalIgnoredScopes = ignoreGlobalIgnoredScopes;
    this.emitSettingsChange("ignoreGlobalIgnoredScopes");
    return this.emitter.emit("did-change-ignored-scopes", this.getIgnoredScopes());
  }

  setSupportedFiletypes(supportedFiletypes = []) {
    this.supportedFiletypes = supportedFiletypes;
    this.emitSettingsChange("supportedFiletypes");
    this.updateIgnoredFiletypes();
    return this.emitter.emit("did-change-ignored-scopes", this.getIgnoredScopes());
  }

  updateIgnoredFiletypes() {
    return (this.ignoredFiletypes = this.getIgnoredFiletypes());
  }

  getIgnoredFiletypes() {
    let filetypes = this.supportedFiletypes != null ? this.supportedFiletypes : [];

    if (!this.ignoreGlobalSupportedFiletypes) {
      let left;
      filetypes = filetypes.concat(
        (left = lumine.config.get("color-inline.supportedFiletypes")) != null ? left : [],
      );
    }

    if (filetypes.length === 0) {
      filetypes = ["*"];
    }

    if (filetypes.some((type) => type === "*")) {
      return [];
    }

    const scopes = filetypes
      .map((ext) =>
        __guard__(lumine.grammars.selectGrammar(`file.${ext}`), (x) =>
          x.scopeName.replace(/\./g, "\\."),
        ),
      )
      .filter((scope) => scope != null);

    return [`^(?!\\.(${scopes.join("|")}))`];
  }

  setIgnoreGlobalSupportedFiletypes(ignoreGlobalSupportedFiletypes) {
    this.ignoreGlobalSupportedFiletypes = ignoreGlobalSupportedFiletypes;
    this.emitSettingsChange("ignoreGlobalSupportedFiletypes");
    this.updateIgnoredFiletypes();
    return this.emitter.emit("did-change-ignored-scopes", this.getIgnoredScopes());
  }

  themesIncluded() {
    return this.includeThemes;
  }

  setIncludeThemes(includeThemes) {
    if (includeThemes === this.includeThemes) {
      return Promise.resolve();
    }

    this.includeThemes = includeThemes;
    this.emitSettingsChange("includeThemes");
    if (this.includeThemes) {
      return this.includeThemesVariables();
    } else {
      return this.disposeThemesVariables();
    }
  }

  includeThemesVariables() {
    this.themesSubscription = lumine.themes.onDidChangeVariables(() => {
      if (!this.includeThemes) {
        return;
      }

      if (THEME_VARIABLES == null) {
        ({ THEME_VARIABLES } = require("./uris"));
      }

      const variables = this.loadThemesVariables();
      this.invalidateVariables();
      return this.variables.updatePathCollection(THEME_VARIABLES, variables);
    });

    this.subscriptions.add(this.themesSubscription);
    this.invalidateVariables();
    return this.variables.addMany(this.loadThemesVariables());
  }

  disposeThemesVariables() {
    if (THEME_VARIABLES == null) {
      ({ THEME_VARIABLES } = require("./uris"));
    }

    this.subscriptions.remove(this.themesSubscription);
    this.deleteVariablesForPaths([THEME_VARIABLES]);
    return this.themesSubscription.dispose();
  }

  getTimestamp() {
    return new Date();
  }

  serialize() {
    if (SERIALIZE_VERSION == null) {
      ({ SERIALIZE_VERSION, SERIALIZE_MARKERS_VERSION } = require("./versions"));
    }

    const data = {
      deserializer: "ColorProject",
      timestamp: this.getTimestamp(),
      version: SERIALIZE_VERSION,
      markersVersion: SERIALIZE_MARKERS_VERSION,
      globalSourceNames: lumine.config.get("color-inline.sourceNames"),
      globalIgnoredNames: lumine.config.get("color-inline.ignoredNames"),
    };

    if (this.ignoreGlobalSourceNames != null) {
      data.ignoreGlobalSourceNames = this.ignoreGlobalSourceNames;
    }
    if (this.ignoreGlobalSearchNames != null) {
      data.ignoreGlobalSearchNames = this.ignoreGlobalSearchNames;
    }
    if (this.ignoreGlobalIgnoredNames != null) {
      data.ignoreGlobalIgnoredNames = this.ignoreGlobalIgnoredNames;
    }
    if (this.ignoreGlobalIgnoredScopes != null) {
      data.ignoreGlobalIgnoredScopes = this.ignoreGlobalIgnoredScopes;
    }
    if (this.includeThemes != null) {
      data.includeThemes = this.includeThemes;
    }
    if (this.ignoredScopes != null) {
      data.ignoredScopes = this.ignoredScopes;
    }
    if (this.ignoredNames != null) {
      data.ignoredNames = this.ignoredNames;
    }
    if (this.sourceNames != null) {
      data.sourceNames = this.sourceNames;
    }
    if (this.searchNames != null) {
      data.searchNames = this.searchNames;
    }
    for (const name of [
      "supportedFiletypes",
      "ignoreGlobalSupportedFiletypes",
      "sassShadeAndTintImplementation",
    ]) {
      if (this[name] != null) data[name] = this[name];
    }

    return data;
  }

  serializeBuffers() {
    const out = {};
    for (var id in this.colorBuffersByEditorId) {
      var colorBuffer = this.colorBuffersByEditorId[id];
      out[id] = colorBuffer.serialize();
    }
    return out;
  }
};

function __guard__(value, transform) {
  return typeof value !== "undefined" && value !== null ? transform(value) : undefined;
}
