const escapeText = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Escapes a value for use inside a double-quoted HTML attribute.
const escapeAttribute = (value) => escapeText(value).replace(/"/g, "&quot;");

const { Range, CompositeDisposable } = require("lumine");

const { ColorInlineElement, defineElement } = require("../element");

const removeLeadingWhitespace = (string) => string.replace(/^\s+/, "");

function sameMatches(a, b) {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((match, index) => {
        const other = b[index];
        return (
          match.matchText === other.matchText &&
          match.lineText === other.lineText &&
          match.lineTextOffset === other.lineTextOffset &&
          match.color.isEqual(other.color) &&
          Range.fromObject(match.range).isEqual(other.range)
        );
      }))
  );
}

class ColorResultsElement extends ColorInlineElement {
  static content() {
    return this.tag("lumine-panel", { outlet: "pane", class: "preview-pane pane-item" }, () => {
      this.div({ class: "panel-heading" }, () => {
        this.span({ outlet: "previewCount", class: "preview-count inline-block", role: "status" });
      });

      return this.ol({
        outlet: "resultsList",
        "aria-label": "Color search results",
        "data-scroll-hover-scope": "local",
        class:
          "search-color-inline-results results-view list-tree focusable-panel has-collapsable-children native-key-bindings",
        tabindex: 0,
      });
    });
  }

  getPaneElement() {
    if (!this.paneElement) {
      // The pane can retain the complete, searchable DOM while this tab
      // is inactive. Keep keyboard focus on the list inside the host.
      const host = this.ownerDocument.createElement("div");
      host.setAttribute("data-retain-pane-layout", "");
      host.append(this);
      host.focus = () => {
        if (this.destroyed || host.hasAttribute("data-pane-layout-inactive")) return;
        const saved = this.selection;
        this.selection = null;
        this.resultsList.focus({ preventScroll: true });
        if (!saved) return;
        const selection = this.ownerDocument.getSelection();
        if (
          selection &&
          (!selection.rangeCount || selection.getRangeAt(0).collapsed) &&
          this.ownerDocument.activeElement === this.resultsList &&
          this.resultsList.contains(saved[0]) &&
          this.resultsList.contains(saved[2])
        )
          selection.setBaseAndExtent(...saved);
      };
      this.paneElement = host;
    }
    return this.paneElement;
  }

  createdCallback() {
    this.subscriptions = new CompositeDisposable();
    this.iconSubscriptions = new CompositeDisposable();
    this.groups = new Map();

    this.files = 0;
    this.colors = 0;

    return this.bindDOMEvents();
  }

  bindDOMEvents() {
    const subscriptions = (this.eventSubscriptions = new CompositeDisposable());

    // Scrolling can deliver pointerover on a different row at the same
    // position. Move only the highlight, and only on real pointer motion.
    let x, y;
    const track = (event) => {
      if (event.pointerType === "touch" || (event.clientX === x && event.clientY === y)) return;
      x = event.clientX;
      y = event.clientY;
      this.highlight(event.target.closest(".search-result"));
    };
    // Chromium sends click before collapsing a previously selected word.
    // Suppress a click ending a selection, but let a fresh click open it.
    const selectedRange = () => {
      const selected = this.ownerDocument.getSelection();
      const range = selected?.rangeCount && selected.getRangeAt(0);
      return range && !range.collapsed ? range : null;
    };
    let pressedRange;
    const clearPress = () => {
      pressedRange = null;
    };
    subscriptions.add(
      this.subscribeTo(this.resultsList, {
        pointerdown: (event) => {
          pressedRange = event.button === 0 && !event.shiftKey ? selectedRange() : null;
        },
        selectstart: clearPress,
        dragstart: clearPress,
        pointercancel: clearPress,
        pointerover: track,
        pointermove: track,
        pointerleave: (event) => {
          clearPress();
          if (event.pointerType === "touch") return;
          x = y = null;
          this.highlight(null);
        },
        blur: () => {
          clearPress();
          // Editor focus can clear the native selection. Save only endpoints
          // owned by these result rows, in their original direction.
          const selected = this.ownerDocument.getSelection();
          this.selection =
            selected &&
            this.resultsList.contains(selected.anchorNode) &&
            this.resultsList.contains(selected.focusNode) &&
            !selected.getRangeAt(0).collapsed
              ? [
                  selected.anchorNode,
                  selected.anchorOffset,
                  selected.focusNode,
                  selected.focusOffset,
                ]
              : null;
        },
      }),
    );

    subscriptions.add(
      this.subscribeTo(this, ".list-nested-item > .list-item", {
        click(e) {
          e.stopPropagation();
          const fileItem = e.target.closest(".list-nested-item");
          return fileItem.classList.toggle("collapsed");
        },
      }),
    );

    return subscriptions.add(
      this.subscribeTo(this, ".search-result", {
        click: (e) => {
          if (this.destroyed || this.paneElement?.hasAttribute("data-pane-layout-inactive")) return;
          e.stopPropagation();
          const matchItem = e.target.closest(".search-result");
          const previous = pressedRange;
          clearPress();
          const range = e.detail && selectedRange();
          if (range && range !== previous && range.intersectsNode(matchItem)) return;
          return this.openMatch(matchItem);
        },
      }),
    );
  }

  highlight(row) {
    if (row === this.hoveredResult) return;
    this.hoveredResult?.removeAttribute("data-color-result-hover");
    this.hoveredResult = row;
    row?.setAttribute("data-color-result-hover", "");
  }

  cancelOpen() {
    const previous = this.opening;
    this.opening = null;
    previous?.abort();
  }

  async openMatch(match) {
    const file = match.closest(".list-nested-item");
    const group = this.groups.get(file?.dataset.path);
    if (!group || group.element !== file) return;
    if (this.refreshing && !this.colorSearch.fileResults.includes(group.result)) return;
    const source = group.result.matches[match.dataset.matchIndex];
    if (!source) return;
    const range = Range.fromObject(source.range);
    const expected = source.matchText;
    const previous = this.opening;
    const request = (this.opening = new AbortController());
    previous?.abort();
    if (this.opening !== request) return;
    const workspace = lumine.workspace;
    const pane = this.colorSearch && workspace.paneForItem(this.colorSearch);
    const active = pane?.getContainer()?.getActivePane();
    const activation = active && workspace.capturePaneActivation(active);
    try {
      const editor = await workspace.open(group.result.filePath, {
        opener: "text-editor",
        pane,
        searchAllPanes: pane ? "window" : true,
        activation,
        signal: request.signal,
      });
      const current = () =>
        this.opening === request &&
        !this.destroyed &&
        !editor.isDestroyed() &&
        (!pane ||
          (workspace.paneForItem(this.colorSearch) === pane &&
            pane.getContainer()?.getActivePane()?.getActiveItem() === editor));
      if (!workspace.isTextEditor(editor) || !current()) return;
      // Opening the file with grammar None can itself retire this row.
      // A newer search cancels the request. Otherwise verify its source
      // before selecting anything in a potentially edited document.
      if (editor.getTextInBufferRange(range) !== expected) return;
      editor.unfoldBufferRow(range.start.row);
      if (current() && editor.getTextInBufferRange(range) === expected)
        editor.setSelectedBufferRange(range, { mode: "zone" });
    } catch (error) {
      if (!request.signal.aborted)
        lumine.notifications.addError("Unable to open the color search result", {
          detail: error.message,
        });
    } finally {
      activation?.dispose();
      if (this.opening === request) this.opening = null;
    }
  }

  setModel(colorSearch) {
    if (this.destroyed) return;
    const previous = this.subscriptions;
    const subscriptions = (this.subscriptions = new CompositeDisposable());
    this.colorSearch = colorSearch;
    this.copyScrollRestore = null;
    previous.dispose();
    const current = () =>
      !this.destroyed && this.subscriptions === subscriptions && this.colorSearch === colorSearch;
    if (!current()) return;
    this.resetResults();
    if (!current()) return;
    subscriptions.add(
      colorSearch.onDidFindMatches((result) => {
        if (current()) return this.addFileResult(result);
      }),
    );

    subscriptions.add(
      colorSearch.onDidCompleteSearch(() => {
        if (current()) return this.searchComplete(colorSearch.fileResults);
      }),
      colorSearch.onDidStartSearch(() => {
        if (!current()) return;
        this.cancelOpen();
        if (!current()) return;
        this.refreshing = this.groups.size > 0;
        this.resultsList.ariaBusy = "true";
        this.previewCount.textContent = this.refreshing
          ? "Refreshing colors…"
          : "Searching for colors…";
        this.clearEmptyMessage();
      }),
      colorSearch.onDidDestroy(() => {
        if (current()) this.destroy();
      }),
    );

    if (colorSearch.snapshot) {
      for (const result of colorSearch.snapshot) this.addFileResult(result);
      this.searchComplete();
      const state = colorSearch.viewState;
      if (state) {
        const collapsed = new Set(state.collapsedPaths);
        for (const element of this.resultsList.querySelectorAll(".list-nested-item")) {
          element.classList.toggle("collapsed", collapsed.has(element.dataset.path));
        }
        const scrollTop = this.resultsList.scrollTop;
        const restore = (this.copyScrollRestore = { scrollTop, desiredScrollTop: state.scrollTop });
        this.scrollRestoreUpdate?.dispose();
        this.scrollRestoreUpdate = lumine.views.updateDocument(() => {
          this.scrollRestoreUpdate = null;
          if (this.copyScrollRestore !== restore) return;
          if (current() && this.resultsList.scrollTop === scrollTop)
            this.resultsList.scrollTop = state.scrollTop;
          this.copyScrollRestore = null;
        });
      }
      return;
    }
    return colorSearch.search();
  }

  resetResults() {
    const subscriptions = this.subscriptions;
    this.cancelOpen();
    if (this.destroyed || this.subscriptions !== subscriptions) return;
    this.refreshing = false;
    this.selection = null;
    this.highlight(null);
    this.resultsList.ariaBusy = "false";
    this.copyScrollRestore = null;
    this.scrollRestoreUpdate?.dispose();
    this.scrollRestoreUpdate = null;
    const icons = this.iconSubscriptions;
    this.iconSubscriptions = new CompositeDisposable();
    this.groups.clear();
    this.files = this.colors = 0;
    this.resultsList.replaceChildren();
    this.clearEmptyMessage();
    icons.dispose();
    this.updateMessage();
  }

  clearEmptyMessage() {
    this.emptyMessage?.remove();
    this.emptyMessage = null;
    this.pane.classList.remove("no-results");
  }

  addFileResult(result) {
    if (this.destroyed) return;
    const previous = this.groups.get(result.filePath);
    // Keep an unchanged group in place while a repeat scan streams in.
    // It may still own a text selection, a folded file and the scroll anchor.
    if (previous && sameMatches(previous.result.matches, result.matches)) {
      previous.result = result;
      return;
    }
    const owner = this.iconSubscriptions;
    const html = this.createFileResult(result);
    let element;
    if (previous) {
      previous.element.insertAdjacentHTML("afterend", html);
      element = previous.element.nextElementSibling;
      element.classList.toggle("collapsed", previous.element.classList.contains("collapsed"));
      this.removeGroup(previous);
      if (this.destroyed || this.iconSubscriptions !== owner) return;
    } else {
      this.resultsList.insertAdjacentHTML("beforeend", html);
      element = this.resultsList.lastElementChild;
    }
    const group = { result, element };
    this.groups.set(result.filePath, group);
    this.files++;
    this.colors += result.matches.length;
    const icon = element.querySelector(".color-result-file-icon");
    if (icon) {
      const resource = lumine.icons.applyTo(
        icon,
        { path: result.filePath, context: "color-inline", hints: { directory: false } },
        { setData: false },
      );
      if (
        this.destroyed ||
        this.iconSubscriptions !== owner ||
        owner.disposed ||
        this.groups.get(result.filePath) !== group
      ) {
        resource.dispose();
        return;
      }
      group.icon = resource;
      owner.add(resource);
    }
    return this.updateMessage();
  }

  removeGroup({ result, element, icon }) {
    if (element.contains(this.hoveredResult)) this.highlight(null);
    if (
      this.selection &&
      (element.contains(this.selection[0]) ||
        element.contains(this.selection[2]) ||
        this.selection[0] === this.resultsList ||
        this.selection[2] === this.resultsList)
    )
      this.selection = null;
    this.groups.delete(result.filePath);
    this.files--;
    this.colors -= result.matches.length;
    element.remove();
    if (icon) {
      this.iconSubscriptions.remove(icon);
      icon.dispose();
    }
  }

  detachedCallback() {
    this.highlight(null);
    this.cancelOpen();
    this.eventSubscriptions.dispose();
    this.navigation = null;
  }

  attachedCallback() {
    if (this.destroyed) return;
    if (this.eventSubscriptions.disposed) this.bindDOMEvents();
    if (!this.navigation) {
      this.navigation = lumine.scrollbars.bindNavigation(this.resultsList, { wheel: true });
      this.eventSubscriptions.add(this.navigation);
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.selection = null;
    this.highlight(null);
    this.cancelOpen();
    this.groups.clear();
    this.scrollRestoreUpdate?.dispose();
    this.eventSubscriptions.dispose();
    this.subscriptions.dispose();
    this.iconSubscriptions.dispose();
  }

  searchComplete(results) {
    if (this.destroyed) return;
    // Analysis limits and grammar changes can retire a subset of files
    // without starting another scan. Never leave their old links active.
    if (results && (this.refreshing || results.length !== this.groups.size)) {
      const owner = this.iconSubscriptions;
      const current = new Set(results);
      for (const group of this.groups.values()) {
        if (current.has(group.result)) continue;
        this.removeGroup(group);
        if (this.destroyed || this.iconSubscriptions !== owner) return;
      }
      let before = this.resultsList.firstElementChild;
      for (const result of results) {
        const element = this.groups.get(result.filePath)?.element;
        if (!element) continue;
        if (element === before) before = before.nextElementSibling;
        else this.resultsList.moveBefore(element, before);
      }
    }
    this.refreshing = false;
    this.resultsList.ariaBusy = "false";
    this.updateMessage();

    if (this.colors === 0 && !this.emptyMessage) {
      this.pane.classList.add("no-results");
      const overlay = (this.emptyMessage = this.ownerDocument.createElement("ul"));
      overlay.className = "centered background-message no-results-overlay";
      const message = this.ownerDocument.createElement("li");
      message.textContent = "No Results";
      overlay.appendChild(message);
      return this.pane.appendChild(overlay);
    }
  }

  updateMessage() {
    if (this.resultsList.ariaBusy === "true") return;
    const filesString = this.files === 1 ? "file" : "files";

    return (this.previewCount.innerHTML =
      this.colors > 0
        ? `\
<span class='text-info'>
  ${this.colors} colors
</span>
found in
<span class='text-info'>
  ${this.files} ${filesString}
</span>\
`
        : `No colors found in ${this.files} ${filesString}`);
  }

  createFileResult(fileResult) {
    const { filePath, matches } = fileResult;
    const pathAttribute = escapeAttribute(filePath);
    const pathName = lumine.project.relativize(filePath);

    return `\
<li class="path list-nested-item" data-path="${pathAttribute}">
  <div class="path-details list-item">
    <span class="disclosure-arrow"></span>
    <span class="color-result-file-icon"></span>
    <span class="path-name bright">${escapeText(pathName)}</span>
    <span class="path-match-number">(${matches.length})</span>
  </div>
  <ul class="matches list-tree">
    ${matches.map((match, index) => this.createMatchResult(match, index)).join("")}
  </ul>
</li>`;
  }

  createMatchResult(match, index) {
    const textColor = match.color.luma > 0.43 ? "black" : "white";

    let { range } = match;

    range = Range.fromObject(range);
    const matchStart = range.start.column - match.lineTextOffset;
    const matchEnd = matchStart + match.matchText.length;
    const prefix = removeLeadingWhitespace(match.lineText.slice(0, matchStart));
    const suffix = match.lineText.slice(matchEnd);
    const lineNumber = range.start.row + 1;
    let style = "";
    style += `background: ${match.color.toCSS()};`;
    style += `color: ${textColor};`;

    return `\
<li class="search-result list-item" data-match-index="${index}">
  <span class="line-number text-subtle">${lineNumber}</span>
  <span class="preview">${escapeText(prefix)}<span class='match color-match' style='${style}'>${escapeText(match.matchText)}</span>${escapeText(suffix)}</span>
</li>\
`;
  }
}

module.exports = defineElement("color-inline-color-results", ColorResultsElement);
