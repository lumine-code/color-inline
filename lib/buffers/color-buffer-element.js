/*
 * decaffeinate suggestions:
 * DS101: Remove unnecessary use of Array.from
 * DS102: Remove unnecessary code created because of implicit returns
 * DS103: Rewrite code to no longer use __guard__, or convert again using --optional-chaining
 * DS205: Consider reworking code to avoid use of IIFEs
 * DS206: Consider reworking classes to avoid initClass
 * DS207: Consider shorter variations of null checks
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/main/docs/suggestions.md
 */

const { ColorInlineElement, defineElement } = require("../element");
const Color = require("../colors/color");

let AnimationFrame, Emitter, CompositeDisposable;

let nextHighlightId = 0;
const GUTTER_MARK_WIDTH = 14;
const GUTTER_WINDOW_THRESHOLD = 256;
const GUTTER_MARGIN = 12;
const MIN_INDEXED_SWATCHES = 64;
// Deleting a CSS rule can shift the entire remaining list. Keep the number
// of those shifts bounded even for a palette with thousands of colors.
const MAX_INCREMENTAL_RULE_EDITS = 32;

// Keep the precise legacy RGB path, and let the browser convert modern color
// spaces to the sRGB channels the color model uses for compositing and contrast.
const COMPUTED_RGB =
  /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i;

function parseComputedColor(value) {
  const text = String(value).trim();
  const match = COMPUTED_RGB.exec(text);
  if (match != null) {
    const [, red, green, blue, alpha] = match;
    return new Color(
      parseFloat(red),
      parseFloat(green),
      parseFloat(blue),
      alpha == null ? 1 : parseFloat(alpha) / (alpha.endsWith("%") ? 100 : 1),
    );
  }

  if (!CSS.supports("color", text)) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
  if (context == null) return null;
  context.fillStyle = text;
  context.fillRect(0, 0, 1, 1);
  const channels = context.getImageData(0, 0, 1, 1).data;

  return new Color(channels[0], channels[1], channels[2], channels[3] / 255);
}

class ColorBufferElement extends ColorInlineElement {
  createdCallback() {
    if (Emitter == null) {
      ({ AnimationFrame, Emitter, CompositeDisposable } = require("lumine"));
    }

    [this.editorScrollLeft, this.editorScrollTop] = Array.from([0, 0]);
    this.emitter = new Emitter();
    this.dotDecorationsOffsetsFrame = new AnimationFrame();
    this.subscriptions = new CompositeDisposable(this.dotDecorationsOffsetsFrame);
    this.displayedMarkers = [];
    this.selectedMarkers = new Set();
    this.selectionGeneration = 0;
  }

  attachedCallback() {
    if (this.destroyed) return;
    this.attached = true;
    return this.update({ refreshContrast: true });
  }

  detachedCallback() {
    this.selectionGeneration++;
    this.cancelGutterLayout();
    // Reconnecting a style, including after adoption in another window,
    // rebuilds its CSSOM from the text. Flush any incremental edits first.
    if (this.highlightTextStale && !this.destroyed) {
      this.highlightSheet.textContent = Array.from(
        this.highlightRules.values(),
        (rule) => rule.textContent,
      ).join("\n");
      this.highlightTextStale = false;
    }
    return (this.attached = false);
  }

  onDidUpdate(callback) {
    return this.emitter.on("did-update", callback);
  }

  getModel() {
    return this.colorBuffer;
  }

  setModel(colorBuffer) {
    if (this.destroyed) return;
    this.colorBuffer = colorBuffer;
    ({ editor: this.editor } = this.colorBuffer);
    if (this.editor.isDestroyed()) {
      return;
    }
    this.editorElement = lumine.views.getView(this.editor);

    // The model reports readiness failures; this detached view task must own
    // its rejection too, while explicit model callers still receive the error.
    this.colorBuffer.initialize({ background: true }).then(
      () => this.update(),
      () => undefined,
    );

    this.subscriptions.add(this.colorBuffer.onDidUpdateColorMarkers(() => this.update()));
    this.subscriptions.add(this.colorBuffer.onDidDestroy(() => this.destroy()));

    this.subscriptions.add(
      this.editor.onDidChange((changes) => {
        if (Array.isArray(changes) && changes.every((change) => change.origin === "highlight"))
          return;
        return this.requestSelectionUpdate();
      }),
    );

    this.subscriptions.add(
      this.editor.onDidChangeDisplaySelection(() => this.requestSelectionUpdate()),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.maxDecorationsInGutter", () => {
        return this.update();
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.markerType", (type) => {
        if (this.destroyed) return;
        this.initializeNativeDecorations(type);
        return (this.previousType = type);
      }),
    );

    // A background marker takes its text color from the editor background it is
    // composited against, so the markers already on screen are stale once that
    // background changes.
    this.subscriptions.add(
      lumine.themes.onDidChangeVariables(() => {
        if (this.destroyed) return;
        if (this.isDotType()) return this.scheduleDotDecorationsOffsetsUpdate();
        if (this.previousType === "background" && this.highlightRules?.size) {
          this.syncHighlightSheet("background", true);
          this.emitter.emit("did-update");
        }
      }),
    );

    this.subscriptions.add(this.editorElement.onDidAttach(() => this.attach()));
    this.subscriptions.add(
      this.editorElement.onDidChangeVisibility((visible) => {
        if (!visible || !this.pendingVisibleGeometry || this.destroyed) return;
        if (this.isGutterType()) this.updateGutterDecorations();
        else this.updateSelections();
      }),
    );
    return this.subscriptions.add(this.editorElement.onDidDetach(() => this.detach()));
  }

  attach() {
    if (this.destroyed) return;
    if (this.parentNode != null) {
      return;
    }
    if (this.editorElement == null) {
      return;
    }
    return __guard__(this.getEditorRoot().querySelector(".lines"), (x) => x.appendChild(this));
  }

  detach() {
    this.cancelGutterLayout();
    this.selectionUpdate?.dispose();
    this.selectionUpdate = null;
    this.updateRequested = false;
    if (this.parentNode == null) {
      return;
    }

    return this.parentNode.removeChild(this);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.detach();
    this.subscriptions.dispose();
    this.destroyNativeDecorations();

    return (this.colorBuffer = null);
  }

  update({ refreshContrast = false } = {}) {
    if (this.destroyed) return;
    if (this.isGutterType()) {
      return this.updateGutterDecorations();
    } else {
      return this.updateHighlightDecorations(this.previousType, refreshContrast);
    }
  }

  getEditorRoot() {
    return this.editorElement;
  }

  // Returns the opaque {Color} the editor paints behind its text, or `null`
  // when it cannot be read — a detached editor has no computed style. Themes
  // leave the background on `lumine-text-editor` more often than not, but not
  // always, so an element painting nothing hands the question to its parent.
  getEditorBackgroundColor() {
    let backdrop = null;
    let element = this.editorElement;

    while (element != null) {
      const layer = parseComputedColor(
        element.ownerDocument.defaultView.getComputedStyle(element).backgroundColor,
      );

      if (layer != null && layer.alpha > 0) {
        backdrop = backdrop != null ? backdrop.over(layer) : layer;

        if (backdrop.alpha >= 1) {
          return backdrop;
        }
      }

      element = element.parentElement;
    }

    return null;
  }

  isGutterType(type = this.previousType) {
    return ["gutter", "dot", "square-dot"].includes(type);
  }

  isDotType(type = this.previousType) {
    return ["dot", "square-dot"].includes(type);
  }

  initializeNativeDecorations(type) {
    if (this.destroyed) return;
    this.destroyNativeDecorations();

    if (this.isGutterType(type)) {
      return this.initializeGutter(type);
    } else {
      return this.updateHighlightDecorations(type);
    }
  }

  destroyNativeDecorations() {
    this.selectionGeneration++;
    this.selectedMarkers.clear();
    if (this.isGutterType()) {
      return this.destroyGutter();
    } else {
      return this.destroyHighlightDecorations();
    }
  }

  //#   ##     ## ##  ######   ##     ## ##       ##  ######   ##     ## ########
  //#   ##     ## ## ##    ##  ##     ## ##       ## ##    ##  ##     ##    ##
  //#   ##     ## ## ##        ##     ## ##       ## ##        ##     ##    ##
  //#   ######### ## ##   #### ######### ##       ## ##   #### #########    ##
  //#   ##     ## ## ##    ##  ##     ## ##       ## ##    ##  ##     ##    ##
  //#   ##     ## ## ##    ##  ##     ## ##       ## ##    ##  ##     ##    ##
  //#   ##     ## ##  ######   ##     ## ######## ##  ######   ##     ##    ##

  updateHighlightDecorations(type, refreshContrast = false) {
    if (!type || this.editor.isDestroyed() || !this.colorBuffer) return;

    this.highlightRules ??= new Map();
    this.styleByMarkerId ??= {};
    this.decorationByMarkerId ??= {};
    const markers = this.colorBuffer.getValidColorMarkers();
    const currentMarkers = new Set(markers);
    let changed = false;
    for (const previous of this.displayedMarkers) {
      if (currentMarkers.has(previous)) continue;
      const { id } = previous;
      this.selectedMarkers.delete(previous);
      this.decorationByMarkerId[id].destroy();
      delete this.decorationByMarkerId[id];
      if (--this.styleByMarkerId[id].users === 0) changed = true;
      delete this.styleByMarkerId[id];
    }

    // Markers are immutable until the scanner replaces them. Keep one rule
    // per exact RGBA value in this view. Rounding to CSS bytes before computing
    // contrast could give two translucent colors the wrong shared foreground.
    for (const { id, marker, color } of markers) {
      if (this.styleByMarkerId[id]) continue;
      const rgba = color.serialize();
      const key = rgba.join(",");
      let rule = this.highlightRules.get(key);
      if (!rule) {
        rule = {
          className: `color-inline-highlight-${nextHighlightId++}`,
          color: new Color(rgba),
          users: 0,
        };
        this.highlightRules.set(key, rule);
        changed = true;
      }
      rule.users++;
      this.styleByMarkerId[id] = rule;
      this.decorationByMarkerId[id] = this.editor.decorateMarker(marker, {
        type: type === "background" ? "text" : "highlight",
        class: `color-inline-${type} ${rule.className}`,
      });
    }

    if (changed || (refreshContrast && type === "background"))
      this.syncHighlightSheet(type, refreshContrast);
    this.displayedMarkers = markers;
    this.updateSelections();
    return this.emitter.emit("did-update");
  }

  syncHighlightSheet(type, refreshContrast) {
    let backdrop;
    const removals = [];
    let additions = 0;
    let recolored = false;
    const source = [];
    for (const [key, rule] of this.highlightRules) {
      // Retire only after new markers have had a chance to reuse this color.
      if (!rule.users) {
        this.highlightRules.delete(key);
        removals.push(source.length);
        continue;
      }
      if (!rule.textContent || refreshContrast) {
        if (type === "background" && backdrop === undefined)
          backdrop = this.getEditorBackgroundColor();
        const css = this.getHighlightDecorationCSS(rule, type, backdrop);
        if (css !== rule.textContent) {
          if (rule.textContent) recolored = true;
          else additions++;
          rule.textContent = css;
        }
      }
      source.push(rule.textContent);
    }
    if (!removals.length && !additions && !recolored) return;
    if (!source.length) {
      this.highlightSheet?.remove();
      this.highlightSheet = null;
      this.highlightTextStale = false;
      return;
    }

    // Map order mirrors rule order. Each removal index already excludes
    // earlier removals, and new colors always append after surviving ones.
    // A one-color edit needn't reparse thousands of unrelated rules.
    const style = (this.highlightSheet ??= this.ownerDocument.createElement("style"));
    const sheet = style.sheet;
    const edits = removals.length + additions;
    if (sheet && !recolored && edits < source.length && edits <= MAX_INCREMENTAL_RULE_EDITS) {
      for (const index of removals) sheet.deleteRule(index);
      for (let i = source.length - additions; i < source.length; i++)
        sheet.insertRule(source[i], i);
      this.highlightTextStale = true;
    } else {
      style.textContent = source.join("\n");
      this.highlightTextStale = false;
      if (!style.parentNode) this.appendChild(style);
    }
  }

  destroyHighlightDecorations() {
    this.highlightSheet?.remove();
    this.highlightSheet = null;
    this.highlightTextStale = false;
    this.highlightRules = null;
    for (const id in this.decorationByMarkerId) this.decorationByMarkerId[id].destroy();
    delete this.decorationByMarkerId;
    delete this.styleByMarkerId;
    this.displayedMarkers = [];
  }

  getHighlightDecorationCSS({ className, color }, type, backdrop) {
    const css = color.toCSS();
    const opaque = color.alpha === 1;

    // An opaque color has no transparency to reveal, so a solid background
    // avoids rasterizing a hidden checkerboard for every visible marker. A
    // translucent color is painted once over that checkerboard: painting it as
    // the background color as well would composite it twice, so a color at half
    // alpha would cover three quarters of whatever was behind it.
    if (type === "background") {
      // The text sits on top of the marker, so what decides its color is what
      // the marker composites to on this editor, not the color on its own: at a
      // low alpha the glyphs really sit on the editor's background. The
      // checkerboard in the translucent branch is faint for the same reason —
      // it has text over it.
      const l = color.over(backdrop).luma;

      return opaque
        ? `\
.${className} {
  background-color: ${css};
  color: ${l > 0.43 ? "black" : "white"};
}\
`
        : `\
.${className} {
  background-image:
    linear-gradient(to bottom, ${css} 0%, ${css} 100%),
    repeating-conic-gradient(rgba(128, 128, 128, 0.18) 0% 25%, transparent 0% 50%);
  background-size: auto, 6px 6px;
  color: ${l > 0.43 ? "black" : "white"};
}\
`;
    } else if (type === "underline") {
      return opaque
        ? `\
.${className} .region {
  background-color: ${css};
}\
`
        : `\
.${className} .region {
  background-image:
    linear-gradient(to bottom, ${css} 0%, ${css} 100%),
    repeating-conic-gradient(rgba(128, 128, 128, 0.45) 0% 25%, transparent 0% 50%);
  background-size: auto, 10px 10px;
}\
`;
    } else if (type === "outline") {
      return `\
.${className} .region {
  border-color: ${css};
}\
`;
    }
  }

  //#     ######   ##     ## ######## ######## ######## ########
  //#    ##    ##  ##     ##    ##       ##    ##       ##     ##
  //#    ##        ##     ##    ##       ##    ##       ##     ##
  //#    ##   #### ##     ##    ##       ##    ######   ########
  //#    ##    ##  ##     ##    ##       ##    ##       ##   ##
  //#    ##    ##  ##     ##    ##       ##    ##       ##    ##
  //#     ######    #######     ##       ##    ######## ##     ##

  initializeGutter(type) {
    const options = { name: `color-inline-${type}` };
    if (type !== "gutter") {
      options.priority = 1000;
    }

    this.gutter = this.editor.addGutter(options);
    this.displayedMarkers = [];
    if (this.decorationByMarkerId == null) {
      this.decorationByMarkerId = {};
    }
    const gutterContainer = this.getEditorRoot().querySelector(".gutter-container");
    this.gutterSubscription = new CompositeDisposable();

    this.gutterSubscription.add(
      this.subscribeTo(gutterContainer, {
        mousedown: (e) => {
          if (e.button === 1) return;
          let targetDecoration = e.target;

          if (!targetDecoration.matches("span")) {
            targetDecoration = targetDecoration.querySelector("span");
          }

          if (targetDecoration == null) {
            return;
          }

          const { markerId } = targetDecoration.dataset;
          const colorMarker = this.displayedMarkers[this.gutterOrder?.get(Number(markerId))];

          if (colorMarker == null || colorMarker.destroyed || this.colorBuffer == null) {
            return;
          }

          return this.colorBuffer.selectColorMarker(colorMarker);
        },
      }),
    );

    this.gutterSubscription.add(
      this.editorElement.onDidChangeScrollTop(() => this.gutterDidScroll()),
      this.editorElement.onDidChangeScrollGeometry(() =>
        this.scheduleDotDecorationsOffsetsUpdate(),
      ),
      this.editor.onDidChange((changes) => {
        if (Array.isArray(changes) && changes.every((change) => change.origin === "highlight"))
          return;
        this.scheduleDotDecorationsOffsetsUpdate();
      }),
    );
    if (this.isDotType(type)) {
      this.gutterSubscription.add(
        this.editorElement.onDidChangeScrollLeft(() =>
          this.scheduleDotDecorationsOffsetsUpdate({ scroll: true }),
        ),
      );
    }
    return this.updateGutterDecorations(type);
  }

  cancelGutterLayout() {
    this.dotDecorationsOffsetsFrame.cancel();
    this.pendingDotScroll = null;
  }

  gutterDidScroll() {
    if (this.destroyed || this.attached === false) return;
    if (!this.editorElement.isVisible()) {
      this.pendingVisibleGeometry = true;
      return;
    }
    const first = this.editorElement.getFirstVisibleScreenRow();
    const last = this.editorElement.getLastVisibleScreenRow();
    if (this.windowedGutter) this.syncGutterWindow(this.previousType, first, last);
    if (this.isDotType() && (first !== this.dotFirstRow || last !== this.dotLastRow))
      this.scheduleDotDecorationsOffsetsUpdate({ scroll: true });
  }

  destroyGutter() {
    this.cancelGutterLayout();
    try {
      this.gutter.destroy();
    } catch {
      // Already destroyed with the editor.
    }
    this.gutterSubscription.dispose();
    this.displayedMarkers = [];
    this.gutterOrder = null;
    this.windowedGutter = false;
    this.mountedGutterMarkers = null;
    this.dotRowWidths = null;
    this.dotFirstRow = this.dotLastRow = null;
    for (var id in this.decorationByMarkerId) {
      var decoration = this.decorationByMarkerId[id];
      decoration.destroy();
    }
    delete this.decorationByMarkerId;
    return delete this.gutterSubscription;
  }

  updateGutterDecorations(type = this.previousType) {
    if (this.editor.isDestroyed() || !this.colorBuffer) return;
    const markers = this.colorBuffer.getValidColorMarkers();
    const order = new Map();
    for (let i = 0; i < markers.length; i++) order.set(markers[i].id, i);
    this.gutterOrder = order;
    this.displayedMarkers = markers;
    this.windowedGutter = markers.length > GUTTER_WINDOW_THRESHOLD;
    this.cancelGutterLayout();
    this.dotRowWidths = null;
    if (this.editorElement.isVisible()) {
      if (type !== "gutter") lumine.views.getView(this.gutter).style.width = "0px";
      const first = this.editorElement.getFirstVisibleScreenRow();
      const last = this.editorElement.getLastVisibleScreenRow();
      this.syncGutterWindow(type, first, last, true);
      if (this.isDotType(type)) this.updateDotDecorationsOffsets(first, last);
    } else {
      this.replaceGutterMarkers(this.windowedGutter ? [] : markers);
      this.pendingVisibleGeometry = true;
    }
    return this.emitter.emit("did-update");
  }

  replaceGutterMarkers(markers) {
    const keep = new Set(markers);
    for (const previous of this.mountedGutterMarkers ?? []) {
      if (keep.has(previous)) continue;
      this.decorationByMarkerId[previous.id]?.destroy();
      delete this.decorationByMarkerId[previous.id];
    }
    for (const marker of markers) {
      if (this.decorationByMarkerId[marker.id]) continue;
      this.decorationByMarkerId[marker.id] = this.gutter.decorateMarker(marker.marker, {
        type: "gutter",
        class: "color-inline-gutter-marker",
        item: this.getGutterDecorationItem(marker),
      });
    }
    this.mountedGutterMarkers = markers;
  }

  // setScrollTop publishes before the gutter paints. Supply the entire new
  // window now, including selection state, so even a jump across the document
  // cannot reveal an empty frame. Small reversals stay inside the margin.
  syncGutterWindow(type, first, last, rebuild = false) {
    if (!Number.isFinite(first) || !Number.isFinite(last)) return;
    if (!rebuild && first >= this.gutterStart && last <= this.gutterEnd) return;
    this.gutterStart = Math.max(0, first - GUTTER_MARGIN);
    this.gutterEnd = last + GUTTER_MARGIN;
    const markers = this.windowedGutter
      ? this.markersInScreenRows(this.gutterStart, this.gutterEnd)
      : this.displayedMarkers;
    this.editor.batchDecorations(() => {
      this.replaceGutterMarkers(markers);
      this.updateSelections();
    });
    if (type === "gutter") this.updateGutterWidth(rebuild);
  }

  markersInScreenRows(first, last) {
    const order = this.gutterOrder;
    return this.colorBuffer
      .findColorMarkers({
        startsInScreenRange: [
          [first, 0],
          [last, Infinity],
        ],
      })
      .filter((marker) => marker.marker && this.displayedMarkers[order.get(marker.id)] === marker)
      .sort((a, b) => order.get(a.id) - order.get(b.id));
  }

  // Unlike inline dots, the gutter reserves a stable width for the widest
  // row in the document, even when that row has scrolled out of view.
  updateGutterWidth(full) {
    const counts = new Map();
    const limit = lumine.config.get("color-inline.maxDecorationsInGutter");
    const scrollLeft = this.editorElement.getScrollLeft();
    let widest = 0;
    for (const marker of full ? this.displayedMarkers : this.mountedGutterMarkers) {
      if (!marker.marker) continue;
      const { row } = marker.marker.getStartScreenPosition();
      const index = counts.get(row) ?? 0;
      if (index >= limit) continue;
      counts.set(row, index + 1);
      widest = Math.max(widest, index + 1);
      const item = this.decorationByMarkerId[marker.id]?.getProperties()?.item;
      if (!item) continue;
      const left = `${index * GUTTER_MARK_WIDTH - scrollLeft}px`;
      if (item.style.left !== left) item.style.left = left;
    }
    if (full) lumine.views.getView(this.gutter).style.minWidth = `${widest * GUTTER_MARK_WIDTH}px`;
  }

  scheduleDotDecorationsOffsetsUpdate({ scroll = false } = {}) {
    if (this.destroyed || this.attached === false || !(this.isDotType() || this.windowedGutter))
      return;
    if (!scroll) this.dotRowWidths = null;
    if (!this.editorElement.isVisible()) {
      this.pendingVisibleGeometry = true;
      this.cancelGutterLayout();
      return;
    }

    const ownerWindow = this.editorElement.ownerDocument.defaultView;
    const update = () => {
      if (
        !(this.isDotType() || this.windowedGutter) ||
        this.editor.isDestroyed() ||
        this.decorationByMarkerId == null ||
        this.editorElement.ownerDocument.defaultView !== ownerWindow
      ) {
        return;
      }
      if (!this.editorElement.isVisible()) {
        this.pendingVisibleGeometry = true;
        return;
      }

      const first = this.editorElement.getFirstVisibleScreenRow();
      const last = this.editorElement.getLastVisibleScreenRow();
      if (this.windowedGutter && !scroll)
        this.syncGutterWindow(this.previousType, first, last, true);
      if (this.isDotType()) this.updateDotDecorationsOffsets(first, last);
    };

    if (this.windowedGutter && scroll) {
      // A smooth scroll may already run in an animation frame. Coalesce its
      // offsets after the editor moves its tiles, before the same paint.
      if (this.pendingDotScroll) return;
      this.pendingDotScroll = update;
      queueMicrotask(() => {
        if (this.pendingDotScroll !== update) return;
        this.pendingDotScroll = null;
        update();
      });
    } else {
      this.dotDecorationsOffsetsFrame.schedule(ownerWindow, update);
    }
  }

  updateDotDecorationsOffsets(rowStart, rowEnd) {
    if (
      !Number.isFinite(rowStart) ||
      !Number.isFinite(rowEnd) ||
      this.editor.isDestroyed() ||
      this.decorationByMarkerId == null
    ) {
      return;
    }

    const firstRow = Math.min(rowStart, rowEnd);
    const lastRow = Math.max(rowStart, rowEnd);
    this.dotFirstRow = firstRow;
    this.dotLastRow = lastRow;
    const markersByRows = {};
    // End-of-line measurements can force synchronous editor layout. A
    // scroll changes the offset but not the widths of overlapping rows.
    // Drop everything outside this viewport and invalidate on edits, layout
    // changes, theme changes and marker refreshes.
    const previousWidths = this.dotRowWidths;
    const rowLengths = new Map();
    this.dotRowWidths = rowLengths;
    const scrollLeft = this.editorElement.getScrollLeft();
    const maxDecorationsInGutter = lumine.config.get("color-inline.maxDecorationsInGutter");
    let updated = 0;

    // The marker layer indexes the current buffer, including edits and folds.
    // Preserve the display order when old and new marks share a row.
    const markers = this.markersInScreenRows(firstRow, lastRow);
    for (const marker of markers) {
      if (!marker.marker) {
        continue;
      }
      const row = marker.marker.getStartScreenPosition().row;
      if (row < firstRow || row > lastRow) {
        continue;
      }

      if (markersByRows[row] == null) {
        markersByRows[row] = 0;
      }
      if (markersByRows[row] >= maxDecorationsInGutter) {
        continue;
      }

      const item = this.decorationByMarkerId[marker.id]?.getProperties?.().item;
      if (item == null) {
        continue;
      }

      let rowLength = rowLengths.get(row) ?? previousWidths?.get(row);
      if (rowLength == null) {
        try {
          rowLength = this.editorElement.pixelPositionForScreenPosition([row, Infinity]).left;
        } catch {
          return updated;
        }
      }

      rowLengths.set(row, rowLength);
      const left = `${rowLength + markersByRows[row] * GUTTER_MARK_WIDTH - scrollLeft}px`;
      if (item.style.left !== left) item.style.left = left;
      markersByRows[row]++;
      updated++;
    }

    return updated;
  }

  getGutterDecorationItem(marker) {
    const div = document.createElement("div");
    const span = document.createElement("span");
    const css = marker.color.toCSS();

    if (marker.color.alpha === 1) {
      span.style.backgroundColor = css;
    } else {
      span.style.backgroundImage = `linear-gradient(to bottom, ${css} 0%, ${css} 100%), repeating-conic-gradient(rgba(128, 128, 128, 0.45) 0% 25%, transparent 0% 50%)`;
      span.style.backgroundSize = "auto, 10px 10px";
    }

    span.dataset.markerId = marker.id;
    div.appendChild(span);
    return div;
  }

  //#     ######  ######## ##       ########  ######  ########
  //#    ##    ## ##       ##       ##       ##    ##    ##
  //#    ##       ##       ##       ##       ##          ##
  //#     ######  ######   ##       ######   ##          ##
  //#          ## ##       ##       ##       ##          ##
  //#    ##    ## ##       ##       ##       ##    ##    ##
  //#     ######  ######## ######## ########  ######     ##

  requestSelectionUpdate() {
    // Publishing the first decoration also applies the current selection.
    if (this.destroyed || this.updateRequested || !this.displayedMarkers.length) return;
    if (!this.editorElement.isVisible()) {
      this.pendingVisibleGeometry = true;
      return;
    }

    this.updateRequested = true;
    return (this.selectionUpdate = lumine.views.updateDocument(() => {
      this.selectionUpdate = null;
      this.updateRequested = false;
      if (this.destroyed || this.editor.getBuffer().isDestroyed()) {
        return;
      }
      return this.updateSelections();
    }));
  }

  selectionCandidates() {
    // The gutter already has a bounded window. A column preview may include
    // retained selections that the committed cursor ranges do not describe.
    if (this.mountedGutterMarkers) return this.mountedGutterMarkers;
    const markers = this.displayedMarkers;
    if (
      markers.length < MIN_INDEXED_SWATCHES ||
      this.selectedMarkers.size * 2 >= markers.length ||
      this.editor.getSelectionPreviewRows() ||
      this.editor.getCursorCount() * 8 >= markers.length
    )
      return markers;

    // A swatch can only change state if it was selected or now intersects a
    // cursor or selection. Keep the actual marker identities across edits.
    const candidates = new Set(this.selectedMarkers);
    for (const range of this.editor.getSelectedBufferRanges()) {
      for (const marker of this.colorBuffer.findColorMarkers({ intersectsBufferRange: range }))
        candidates.add(marker);
    }
    return candidates;
  }

  updateSelections() {
    if (this.destroyed || this.editor.isDestroyed()) return;
    const generation = ++this.selectionGeneration;
    if (!this.editorElement.isVisible()) {
      // Keep native marker memberships current while hidden without projecting
      // selections or swatches into a display mapping that has not been painted.
      this.pendingVisibleGeometry = true;
      return;
    }
    this.pendingVisibleGeometry = false;
    for (const marker of this.selectionCandidates()) {
      // Publishing a class can synchronously switch modes, close the editor
      // or trigger another selection update. Let the new owner finish.
      if (this.selectionGeneration !== generation) return;
      const decoration = this.decorationByMarkerId[marker.id];
      if (!decoration || marker.destroyed || decoration.getMarker() !== marker.marker) continue;
      const selected = this.editor.selectionIntersectsBufferRange(marker.getBufferRange(), {
        includePreview: true,
      });
      const props = decoration.getProperties();
      if (/^\S+-in-selection(?:\s|$)/.test(props.class) === selected) continue;
      if (!this.mountedGutterMarkers) {
        if (selected) this.selectedMarkers.add(marker);
        else this.selectedMarkers.delete(marker);
      }
      const className = selected
        ? props.class.replace(/^\S+/, "$&-in-selection")
        : props.class.replace(/-in-selection(?=\s|$)/, "");
      decoration.setProperties({ ...props, class: className });
    }
  }

  //#     ######   #######  ##    ## ######## ######## ##     ## ########
  //#    ##    ## ##     ## ###   ##    ##    ##        ##   ##     ##
  //#    ##       ##     ## ####  ##    ##    ##         ## ##      ##
  //#    ##       ##     ## ## ## ##    ##    ######      ###       ##
  //#    ##       ##     ## ##  ####    ##    ##         ## ##      ##
  //#    ##    ## ##     ## ##   ###    ##    ##        ##   ##     ##
  //#     ######   #######  ##    ##    ##    ######## ##     ##    ##
  //#
  //#    ##     ## ######## ##    ## ##     ##
  //#    ###   ### ##       ###   ## ##     ##
  //#    #### #### ##       ####  ## ##     ##
  //#    ## ### ## ######   ## ## ## ##     ##
  //#    ##     ## ##       ##  #### ##     ##
  //#    ##     ## ##       ##   ### ##     ##
  //#    ##     ## ######## ##    ##  #######

  colorMarkerForMouseEvent(event) {
    const position = this.screenPositionForMouseEvent(event);

    if (position == null) {
      return;
    }

    const bufferPosition = this.colorBuffer.editor.bufferPositionForScreenPosition(position);

    return this.colorBuffer.getColorMarkerAtBufferPosition(bufferPosition);
  }

  screenPositionForMouseEvent(event) {
    const pixelPosition = this.pixelPositionForMouseEvent(event);

    if (pixelPosition == null) {
      return;
    }

    if (this.editorElement.screenPositionForPixelPosition != null) {
      return this.editorElement.screenPositionForPixelPosition(pixelPosition);
    } else {
      return this.editor.screenPositionForPixelPosition(pixelPosition);
    }
  }

  pixelPositionForMouseEvent(event) {
    const { clientX, clientY } = event;

    const scrollTarget = this.editorElement.getScrollTop != null ? this.editorElement : this.editor;

    const rootElement = this.getEditorRoot();

    if (rootElement.querySelector(".lines") == null) {
      return;
    }

    let { top, left } = rootElement.querySelector(".lines").getBoundingClientRect();
    top = clientY - top + scrollTarget.getScrollTop();
    left = clientX - left + scrollTarget.getScrollLeft();
    return { top, left };
  }
}

module.exports = defineElement("color-inline-markers", ColorBufferElement);

function __guard__(value, transform) {
  return typeof value !== "undefined" && value !== null ? transform(value) : undefined;
}
