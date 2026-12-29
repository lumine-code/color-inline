/*
 * decaffeinate suggestions:
 * DS101: Remove unnecessary use of Array.from
 * DS102: Remove unnecessary code created because of implicit returns
 * DS207: Consider shorter variations of null checks
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/main/docs/suggestions.md
 */
let [Emitter, CompositeDisposable, ColorContext] = Array.from([]);
const {
  configuredLimit,
  assertCount,
  createTransferBudget,
} = require("../scanning/analysis-budget");

// Offsets at which each line of `text` begins, so a match offset can be turned
// into a row and column without re-scanning the file per match.
function offsetsOfLineStarts(text) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

function rowForOffset(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (lineStarts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
}

module.exports = class ColorSearch {
  static deserialize(state) {
    return new ColorSearch(state.options);
  }

  constructor(options = {}) {
    this.options = options;
    this.uri = options.uri || `color-inline://search/${require("node:crypto").randomUUID()}`;
    this.fileResults = [];
    ({
      sourceNames: this.sourceNames,
      ignoredNames: this.ignoredNameSources,
      context: this.context,
      project: this.project,
    } = this.options);
    if (Emitter == null) {
      ({ Emitter, CompositeDisposable } = require("lumine"));
    }
    this.emitter = new Emitter();
    this.subscriptions = new CompositeDisposable();

    if (this.project != null) {
      this.init();
    } else {
      var subscription = lumine.packages.onDidActivatePackage((pkg) => {
        if (this.destroyed) return;
        if (pkg.name === "color-inline") {
          subscription.dispose();
          this.project = pkg.mainModule.getProject();
          return this.init();
        }
      });
      this.subscriptions.add(subscription);
    }
  }

  init() {
    if (this.destroyed || this.project.isDestroyed()) return;
    this.subscriptions.add(this.project.onDidDestroy(() => this.destroy()));
    this.subscriptions.add(
      this.project.onDidChangeDocumentAnalysis(
        ({ editor, associationsChanged, budgetsChanged }) => {
          if (
            !budgetsChanged &&
            !associationsChanged &&
            !this.project.isPathAnalysisDisabled(editor.getPath())
          )
            return;
          this.request?.controller.abort();
          this.fileResults = this.fileResults.filter(
            ({ filePath }) => !budgetsChanged && !this.project.isPathAnalysisDisabled(filePath),
          );
          this.results = this.fileResults.flatMap(({ matches }) => matches);
          this.emitter.emit("did-complete-search", this.results);
        },
      ),
    );
    if (ColorContext == null) {
      ColorContext = require("../colors/color-context");
    }

    if (this.context == null) {
      this.context = new ColorContext({ registry: this.project.getColorExpressionsRegistry() });
    }

    this.parser = this.context.parser;
    this.variables = this.context.getVariables();
    if (this.sourceNames == null) {
      this.sourceNames = [];
    }
    if (this.ignoredNameSources == null) {
      this.ignoredNameSources = [];
    }

    this.matchesIgnoredName = lumine.project.compileIgnoredNames(this.ignoredNameSources, {
      useCoreIgnoredNames: false,
    });

    if (this.searchRequested) {
      return this.search();
    }
  }

  getTitle() {
    return "Color Inline Find Results";
  }

  canCopy() {
    return false;
  }

  getSingletonKey() {
    return this.getURI();
  }

  getURI() {
    return this.uri;
  }

  getIconName() {
    return "color-inline";
  }

  onDidFindMatches(callback) {
    return this.emitter.on("did-find-matches", callback);
  }

  onDidCompleteSearch(callback) {
    return this.emitter.on("did-complete-search", callback);
  }

  onDidStartSearch(callback) {
    return this.emitter.on("did-start-search", callback);
  }

  onDidDestroy(callback) {
    return this.emitter.on("did-destroy", callback);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    const request = this.request;
    this.request = null;
    request?.controller.abort();
    this.subscriptions.dispose();
    this.emitter.emit("did-destroy");
    this.emitter.dispose();
  }

  // Scans the project's stylesheets for colours.
  //
  // This used to hand the combined colour expression to `workspace.scan`. That
  // search is ripgrep-backed now, and ripgrep's regex engine has no look-around
  // at all -- almost every colour expression ends in a `(?!...)` guard, so the
  // search failed outright with a regex parse error rather than finding
  // anything. Files are read and matched here instead, with the same engine
  // that marks colours in an open buffer, so the two can never disagree.
  async search() {
    if (this.destroyed) return;
    if (this.project == null) {
      this.searchRequested = true;
      return undefined;
    }

    const readAnalysisFile = require("../scanning/read-analysis-file");
    const ColorScanner = require("../buffers/color-scanner");
    const { loadPaths } = require("../scanning/paths-loader");
    const previous = this.request;
    const request = (this.request = { controller: new AbortController() });
    const project = this.project;
    const current = () =>
      !this.destroyed &&
      this.request === request &&
      !request.controller.signal.aborted &&
      this.project === project &&
      !project.isDestroyed();
    previous?.controller.abort();
    if (!current()) return;
    this.results = [];
    this.fileResults = [];
    this.emitter.emit("did-start-search");
    if (!current()) return;

    try {
      const { dirtied: paths } = await loadPaths({
        paths: lumine.project.getPaths().slice(),
        sourceNames: this.sourceNames.slice(),
        ignoreVcsIgnores: Boolean(lumine.config.get("color-inline.ignoreVcsIgnoredPaths")),
        signal: request.controller.signal,
      });
      if (!current()) return;

      const scanner = new ColorScanner({ context: this.context });
      const results = [];
      const account = createTransferBudget();

      for (const filePath of paths) {
        if (!current()) return;
        if (project.isPathAnalysisDisabled(filePath)) continue;
        const relativePath = lumine.project.relativize(filePath);
        if (this.isIgnored(relativePath)) continue;

        let text;
        try {
          text = await readAnalysisFile(filePath, configuredLimit(), request.controller.signal);
        } catch (error) {
          if (!current()) return;
          if (error.code === "ERR_COLOR_ANALYSIS_BUDGET") throw error;
          continue;
        }
        if (!current()) return;
        if (project.isPathAnalysisDisabled(filePath)) continue;

        const scope = project.scopeFromFileName(relativePath);
        const lineStarts = offsetsOfLineStarts(text);
        const matches = [];
        let lastIndex = 0;
        let found;

        while ((found = scanner.search(text, scope, lastIndex))) {
          if (!current()) return;
          ({ lastIndex } = found);
          if (!found.color?.isValid()) continue;

          const start = found.range[0];
          const row = rowForOffset(lineStarts, start);
          const lineStart = lineStarts[row];
          // A colour function may span multiple lines. Use the same UTF-16
          // offsets for its preview and its endpoint in the open editor.
          const end = found.range[1];
          const endRow =
            end >= (lineStarts[row + 1] ?? Infinity) ? rowForOffset(lineStarts, end) : row;
          let lineEnd = endRow + 1 < lineStarts.length ? lineStarts[endRow + 1] - 1 : text.length;
          if (text[lineEnd - 1] === "\r") lineEnd--;
          const column = start - lineStart;

          const match = {
            matchText: found.match,
            color: found.color,
            lineText: text.slice(lineStart, lineEnd),
            lineTextOffset: 0,
            range: [
              [row, column],
              [endRow, end - lineStarts[endRow]],
            ],
          };
          assertCount(results.length + matches.length + 1);
          account(match);
          matches.push(match);
        }

        if (matches.length === 0) continue;
        for (const match of matches) results.push(match);
        const fileResult = { filePath, matches };
        this.fileResults.push(fileResult);
        this.emitter.emit("did-find-matches", fileResult);
        if (!current()) return;
      }

      this.results = results;
      return this.emitter.emit("did-complete-search", results);
    } catch (error) {
      if (current()) {
        this.results = [];
        this.fileResults = [];
        this.emitter.emit("did-complete-search", []);
        throw error;
      }
    } finally {
      if (this.request === request) this.request = null;
    }
  }

  isIgnored(relativePath) {
    return this.matchesIgnoredName.matches(relativePath);
  }

  serialize() {
    return {
      deserializer: "ColorSearch",
      options: {
        uri: this.uri,
        sourceNames: this.sourceNames,
        ignoredNames: this.ignoredNameSources,
      },
    };
  }
};
