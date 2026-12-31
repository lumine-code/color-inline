const { ColorInlineElement, defineElement } = require("../element");
const escapeText = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

let CompositeDisposable, THEME_VARIABLES, Palette;

const getCurrentMainModule = () =>
  lumine.packages.getLoadedPackage("color-inline")?.mainModule ?? require("../main");

class PaletteElement extends ColorInlineElement {
  static content() {
    const sort = lumine.config.get("color-inline.sortPaletteColors");
    const group = lumine.config.get("color-inline.groupPaletteColors");
    const merge = lumine.config.get("color-inline.mergeColorDuplicates");
    const optAttrs = function (bool, name, attrs) {
      if (bool) {
        attrs[name] = name;
      }
      return attrs;
    };

    return this.div({ class: "color-inline-palette-panel" }, () => {
      this.div({ class: "color-inline-palette-controls" }, () => {
        return this.div({ class: "color-inline-palette-controls-wrapper" }, () => {
          this.span({ class: "input-group-inline" }, () => {
            this.label({ for: "sort-palette-colors" }, "Sort Colors");
            return this.select({ outlet: "sort", id: "sort-palette-colors" }, () => {
              this.option(optAttrs(sort === "none", "selected", { value: "none" }), "None");
              this.option(
                optAttrs(sort === "by name", "selected", { value: "by name" }),
                "By Name",
              );
              return this.option(
                optAttrs(sort === "by color", "selected", { value: "by color" }),
                "By Color",
              );
            });
          });

          this.span({ class: "input-group-inline" }, () => {
            this.label({ for: "group-palette-colors" }, "Group Colors");
            return this.select({ outlet: "group", id: "group-palette-colors" }, () => {
              this.option(optAttrs(group === "none", "selected", { value: "none" }), "None");
              return this.option(
                optAttrs(group === "by file", "selected", { value: "by file" }),
                "By File",
              );
            });
          });

          return this.span({ class: "input-group-inline" }, () => {
            this.input(
              optAttrs(merge, "checked", {
                type: "checkbox",
                class: "input-checkbox",
                id: "merge-duplicates",
                outlet: "merge",
              }),
            );
            return this.label({ for: "merge-duplicates" }, "Merge Duplicates");
          });
        });
      });

      return this.div(
        {
          class: "color-inline-palette-list native-key-bindings",
          "aria-label": "Project colors",
          outlet: "viewport",
          tabindex: -1,
        },
        () => {
          return this.ol({ outlet: "list" });
        },
      );
    });
  }

  createdCallback() {
    this.project = getCurrentMainModule().getProject();

    if (this.project != null) {
      return this.init();
    } else {
      let subscription;
      return (this.activationSubscription = subscription =
        lumine.packages.onDidActivatePackage((pkg) => {
          if (this.destroyed) return;
          if (pkg.name === "color-inline") {
            subscription.dispose();
            this.project = pkg.mainModule.getProject();
            return this.init();
          }
        }));
    }
  }

  init() {
    if (this.destroyed || this.project.isDestroyed()) {
      return;
    }

    if (CompositeDisposable == null) {
      ({ CompositeDisposable } = require("lumine"));
    }

    this.subscriptions = new CompositeDisposable();
    this.subscriptions.add(this.project.onDidDestroy(() => this.destroy()));
    this.subscriptions.add(
      this.project.onDidUpdateVariables(() => {
        if (this.palette != null) {
          this.palette.variables = this.project.getColorVariables();
          this.invalidateList();
        }
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.sortPaletteColors", (sortPaletteColors) => {
        this.sortPaletteColors = sortPaletteColors;
        this.sort.value = sortPaletteColors;
        this.invalidateList();
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.groupPaletteColors", (groupPaletteColors) => {
        this.groupPaletteColors = groupPaletteColors;
        this.group.value = groupPaletteColors;
        this.invalidateList();
      }),
    );

    this.subscriptions.add(
      lumine.config.observe("color-inline.mergeColorDuplicates", (mergeColorDuplicates) => {
        this.mergeColorDuplicates = mergeColorDuplicates;
        this.merge.checked = mergeColorDuplicates;
        this.invalidateList();
      }),
    );

    this.subscriptions.add(
      this.subscribeTo(this.sort, {
        change(e) {
          return lumine.config.set("color-inline.sortPaletteColors", e.target.value);
        },
      }),
    );

    this.subscriptions.add(
      this.subscribeTo(this.group, {
        change(e) {
          return lumine.config.set("color-inline.groupPaletteColors", e.target.value);
        },
      }),
    );

    this.subscriptions.add(
      this.subscribeTo(this.merge, {
        change(e) {
          return lumine.config.set("color-inline.mergeColorDuplicates", e.target.checked);
        },
      }),
    );

    return this.subscriptions.add(
      this.subscribeTo(this.list, "[data-variable-id]", {
        click: (e) => {
          const variableId = Number(e.target.closest("[data-variable-id]").dataset.variableId);
          const variable = this.project.getVariableById(variableId);

          if (variable) return this.project.showVariableInFile(variable);
        },
      }),
    );
  }

  getPaneElement() {
    if (!this.paneElement) {
      const host = this.ownerDocument.createElement("div");
      host.setAttribute("data-retain-pane-layout", "");
      host.appendChild(this);
      host.focus = () => this.focus();
      host.getModel = () => this.getModel();
      host.destroy = () => this.destroy();
      // Session restoration may create a palette before the package binds
      // its project. Expose the current project when that binding arrives.
      Object.defineProperty(host, "project", { get: () => this.project });
      this.paneElement = host;
    }
    return this.paneElement;
  }

  focus() {
    if (
      this.destroyed ||
      this.paneElement?.hasAttribute("data-pane-layout-inactive") ||
      this.contains(this.ownerDocument.activeElement)
    )
      return;
    this.viewport.focus({ preventScroll: true });
  }

  invalidateList() {
    this.listDirty = true;
    this.refreshList();
  }

  recordOffset = () => {
    if (!this.attached || this.paneElement?.hasAttribute("data-pane-layout-inactive")) return;
    const { scrollTop, scrollLeft } = this.viewport;
    this.lastOffset = { scrollTop, scrollLeft };
  };

  refreshList() {
    if (!this.attached || !this.palette || (!this.listDirty && !this.restoreOffset)) return;
    if (this.paneElement?.hasAttribute("data-pane-layout-inactive")) {
      if (!this.revealObserver) {
        const observer = new this.ownerDocument.defaultView.MutationObserver(() => {
          if (this.revealObserver === observer) this.refreshList();
        });
        this.revealObserver = observer;
        observer.observe(this.paneElement, { attributeFilter: ["data-pane-layout-inactive"] });
      }
      return;
    }
    this.revealObserver?.disconnect();
    this.revealObserver = null;
    if (this.listDirty) {
      this.listDirty = false;
      this.renderList();
    }
    const state = this.palette.viewState ?? this.restoreOffset;
    if (state) {
      this.viewport.scrollTop = state.scrollTop;
      this.viewport.scrollLeft = state.scrollLeft;
      this.palette.viewState = null;
      this.restoreOffset = null;
      this.recordOffset();
    }
  }

  attachedCallback() {
    if (this.destroyed) return;
    this.attached = true;
    this.navigation ??= lumine.scrollbars.bindNavigation(this.viewport, { wheel: true });
    this.viewport.addEventListener("scroll", this.recordOffset, { passive: true });
    this.refreshList();
  }

  detachedCallback() {
    this.attached = false;
    this.viewport.removeEventListener("scroll", this.recordOffset);
    this.restoreOffset = this.lastOffset;
    this.navigation?.dispose();
    this.navigation = null;
    this.revealObserver?.disconnect();
    this.revealObserver = null;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.detachedCallback();
    this.activationSubscription?.dispose();
    this.modelSubscription?.dispose();
    this.subscriptions?.dispose();
  }

  getModel() {
    return this.palette;
  }

  setModel(palette) {
    if (this.destroyed) return;
    this.modelSubscription?.dispose();
    this.lastOffset = this.restoreOffset = null;
    this.palette = palette;
    this.modelSubscription = palette.onDidDestroy(() => {
      if (this.palette === palette) this.destroy();
    });
    this.invalidateList();
  }

  getColorsList(palette) {
    switch (this.sortPaletteColors) {
      case "by color":
        return palette.sortedByColor();
      case "by name":
        return palette.sortedByName();
      default:
        return palette.variables.slice();
    }
  }

  renderList() {
    let palette;
    this.list.innerHTML = "";

    if (this.groupPaletteColors === "by file") {
      const palettes = this.getFilesPalettes();
      for (var file in palettes) {
        palette = palettes[file];
        var li = document.createElement("li");
        li.className = "color-inline-color-group";
        var ol = document.createElement("ol");

        li.appendChild(this.getGroupHeader(lumine.project.relativize(file)));
        li.appendChild(ol);
        this.buildList(ol, this.getColorsList(palette));
        this.list.appendChild(li);
      }
    } else {
      return this.buildList(this.list, this.getColorsList(this.palette));
    }
  }

  getGroupHeader(label) {
    if (THEME_VARIABLES == null) {
      ({ THEME_VARIABLES } = require("../uris"));
    }

    const header = document.createElement("div");
    header.className = "color-inline-color-group-header";

    const content = document.createElement("div");
    content.className = "color-inline-color-group-header-content";
    if (label === THEME_VARIABLES) {
      content.textContent = "Lumine Themes";
    } else {
      content.textContent = label;
    }

    header.appendChild(content);
    return header;
  }

  getFilesPalettes() {
    if (Palette == null) {
      Palette = require("./palette");
    }

    const palettes = Object.create(null);

    this.palette.eachColor((variable) => {
      const { path } = variable;

      if (palettes[path] == null) {
        palettes[path] = new Palette([]);
      }
      return palettes[path].variables.push(variable);
    });

    return palettes;
  }

  buildList(container, paletteColors) {
    if (THEME_VARIABLES == null) {
      ({ THEME_VARIABLES } = require("../uris"));
    }

    paletteColors = this.checkForDuplicates(paletteColors);
    return (() => {
      const result = [];
      for (var variables of paletteColors) {
        var li = document.createElement("li");
        li.className = "color-inline-color-item";
        var { color, isAlternate } = variables[0];

        if (isAlternate) {
          continue;
        }
        if (color.toCSS == null) {
          continue;
        }

        var html = `\
<div class="color-inline-color">
    <span class="color-inline-color-preview"
          style="background-color: ${color.toCSS()}">
    </span>
    <span class="color-inline-color-properties">
      <span class="color-inline-color-component"><strong>R:</strong> ${Math.round(color.red)}</span>
      <span class="color-inline-color-component"><strong>G:</strong> ${Math.round(color.green)}</span>
      <span class="color-inline-color-component"><strong>B:</strong> ${Math.round(color.blue)}</span>
      <span class="color-inline-color-component"><strong>A:</strong> ${Math.round(color.alpha * 1000) / 1000}</span>
    </span>
</div>
<div class="color-inline-color-details">\
`;

        for (var { name, path, line, id } of variables) {
          html += `\
<span class="color-inline-color-occurence">
      <span class="name">${escapeText(name)}</span>\
`;

          if (path !== THEME_VARIABLES) {
            html += `\
<span data-variable-id="${id}">
    <span class="path">${escapeText(lumine.project.relativize(path))}</span>
    <span class="line">at line ${line + 1}</span>
</span>\
`;
          }

          html += "</span>";
        }

        html += "</div>";

        li.innerHTML = html;

        result.push(container.appendChild(li));
      }
      return result;
    })();
  }

  checkForDuplicates(paletteColors) {
    if (!this.mergeColorDuplicates) return paletteColors.map((v) => [v]);
    // Color.isEqual uses unrounded channels. toCSS() would merge distinct
    // fractional colors that happen to render to the same RGB string.
    const Color = require("../colors/color");
    const numeric = paletteColors.every(
      ({ color }) =>
        color.isEqual === Color.prototype.isEqual &&
        [color.red, color.green, color.blue, color.alpha].every(Number.isFinite),
    );
    const groups = new Map();
    for (const variable of paletteColors) {
      const { color } = variable;
      let key = color;
      if (numeric) key = [color.red, color.green, color.blue, color.alpha].join(",");
      else {
        for (const candidate of groups.keys()) {
          if (typeof candidate.isEqual === "function" && candidate.isEqual(color)) {
            key = candidate;
            break;
          }
        }
      }
      const group = groups.get(key);
      if (group) group.push(variable);
      else groups.set(key, [variable]);
    }
    return Array.from(groups.values());
  }
}

module.exports = defineElement("color-inline-palette", PaletteElement);
