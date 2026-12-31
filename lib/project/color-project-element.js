const { ColorInlineElement, defineElement } = require("../element");
let CompositeDisposable = null;
let Emitter = null;

const capitalize = (s) => s.replace(/^./, (m) => m.toUpperCase());

class ColorProjectElement extends ColorInlineElement {
  static content() {
    const arrayField = (name, label, setting) => {
      const settingName = `color-inline.${name}`;

      return this.div({ class: "control-group array" }, () => {
        return this.div({ class: "controls" }, () => {
          this.label({ class: "control-label" }, () => {
            return this.span({ class: "setting-title" }, label);
          });

          return this.div({ class: "control-wrapper" }, () => {
            this.tag("lumine-text-editor", {
              mini: true,
              outlet: name,
              "aria-label": label,
              type: "array",
              property: name,
            });
            return this.div({ class: "setting-description" }, () => {
              this.div(() => {
                const values = lumine.config.get(setting ?? settingName);
                if (!values.length) return this.text("No global values");
                this.text("Global value ");
                this.tag("code", values.join(", "));
              });

              return booleanField(`ignoreGlobal${capitalize(name)}`, "Ignore global", null, label);
            });
          });
        });
      });
    };

    const selectField = (name, label, { options, description }) => {
      const settingName = `color-inline.${name}`;

      return this.div({ class: "control-group array" }, () => {
        return this.div({ class: "controls" }, () => {
          this.label({ class: "control-label", for: `color-inline-${name}` }, () => {
            return this.span({ class: "setting-title" }, label);
          });

          return this.div({ class: "control-wrapper" }, () => {
            this.select({ outlet: name, id: `color-inline-${name}`, class: "form-control" }, () => {
              return options.forEach((option) => {
                if (option === "") {
                  return this.option({ value: option }, "Use global config");
                } else {
                  return this.option({ value: option }, capitalize(option));
                }
              });
            });

            return this.div({ class: "setting-description" }, () => {
              this.div(() => {
                this.text("Global value ");
                this.tag("code", lumine.config.get(settingName));
                if (description) this.p(description);
              });
            });
          });
        });
      });
    };

    const booleanField = (name, label, description, field) => {
      return this.div({ class: "control-group boolean" }, () => {
        return this.div({ class: "controls" }, () => {
          this.input({
            type: "checkbox",
            id: `color-inline-${name}`,
            class: "input-checkbox",
            "aria-label": field && `Ignore global ${field.toLowerCase()}`,
            outlet: name,
          });
          this.label({ class: "control-label", for: `color-inline-${name}` }, () => {
            return this.span({ class: field ? "setting-description" : "setting-title" }, label);
          });

          if (description) return this.div({ class: "setting-description" }, description);
        });
      });
    };

    return this.section(
      {
        outlet: "viewport",
        class: "color-inline-project-settings native-key-bindings",
        tabindex: -1,
        "aria-label": "Project color settings",
      },
      () => {
        return this.div({ class: "settings-wrapper" }, () => {
          this.div({ class: "header" }, () => {
            this.h2("Project color settings");
            return this.p(
              { class: "setting-description" },
              "Override Color Inline preferences for this project.",
            );
          });

          return this.div({ class: "fields" }, () => {
            arrayField("sourceNames", "Source names");
            arrayField("ignoredNames", "Ignored names");
            arrayField("supportedFiletypes", "Supported file types");
            arrayField("ignoredScopes", "Ignored scopes");
            arrayField("searchNames", "Extended search names", "color-inline.extendedSearchNames");
            selectField("sassShadeAndTintImplementation", "Sass shade and tint", {
              options: ["", "compass", "bourbon"],
              description:
                "Choose how to calculate shade and tint in Sass. Compass and Bourbon use different formulas.",
            });

            return booleanField(
              "includeThemes",
              "Include theme colors",
              "Add variables from the active themes to the project palette.",
            );
          });
        });
      },
    );
  }

  createdCallback() {
    if (CompositeDisposable == null) {
      ({ CompositeDisposable, Emitter } = require("lumine"));
    }

    this.emitter = new Emitter();
    return (this.subscriptions = new CompositeDisposable());
  }

  attachedCallback() {
    if (!this.destroyed)
      this.navigation ??= lumine.scrollbars.bindNavigation(this.viewport, { wheel: true });
  }

  detachedCallback() {
    this.navigation?.dispose();
    this.navigation = null;
  }

  focus() {
    if (!this.destroyed && !this.contains(this.ownerDocument.activeElement))
      this.viewport.focus({ preventScroll: true });
  }

  setModel(project) {
    if (this.destroyed) return;
    this.project = project;
    this.subscriptions.add(project.onDidDestroy(() => this.destroy()));
    return this.initializeBindings();
  }

  initializeBindings() {
    const grammar = lumine.grammars.grammarForScopeName("source.regexp");
    if (grammar?.type === "tree-sitter") {
      this.ignoredScopes.getModel().setGrammar(grammar);
    }

    this.initializeTextEditor("sourceNames");
    this.initializeTextEditor("searchNames");
    this.initializeTextEditor("ignoredNames");
    this.initializeTextEditor("ignoredScopes");
    this.initializeTextEditor("supportedFiletypes");
    this.initializeCheckbox("includeThemes");
    this.initializeCheckbox("ignoreGlobalSourceNames");
    this.initializeCheckbox("ignoreGlobalIgnoredNames");
    this.initializeCheckbox("ignoreGlobalIgnoredScopes");
    this.initializeCheckbox("ignoreGlobalSearchNames");
    this.initializeCheckbox("ignoreGlobalSupportedFiletypes");
    this.initializeSelect("sassShadeAndTintImplementation");
    this.subscriptions.add(this.project.onDidChangeSettings(() => this.refreshSettings()));
  }

  refreshSettings() {
    for (const name of [
      "sourceNames",
      "searchNames",
      "ignoredNames",
      "ignoredScopes",
      "supportedFiletypes",
    ])
      this[name].getModel().setText((this.project[name] ?? []).join(", "));
    for (const name of [
      "includeThemes",
      "ignoreGlobalSourceNames",
      "ignoreGlobalIgnoredNames",
      "ignoreGlobalIgnoredScopes",
      "ignoreGlobalSearchNames",
      "ignoreGlobalSupportedFiletypes",
    ])
      this[name].checked = Boolean(this.project[name]);
    this.sassShadeAndTintImplementation.value = this.project.sassShadeAndTintImplementation ?? "";
  }

  initializeTextEditor(name) {
    const capitalizedName = capitalize(name);
    const editor = this[name].getModel();

    editor.setText((this.project[name] != null ? this.project[name] : []).join(", "));

    return this.subscriptions.add(
      editor.onDidStopChanging(() => {
        if (this.destroyed) return;
        const array = editor
          .getText()
          .split(/\s*,\s*/g)
          .filter((s) => s.length > 0);
        return this.project[`set${capitalizedName}`](array);
      }),
    );
  }

  initializeSelect(name) {
    const capitalizedName = capitalize(name);
    const select = this[name];
    const optionValues = [].slice.call(select.querySelectorAll("option")).map((o) => o.value);

    if (this.project[name]) {
      select.selectedIndex = optionValues.indexOf(this.project[name]);
    }

    return this.subscriptions.add(
      this.subscribeTo(select, {
        change: () => {
          if (this.destroyed) return;
          const value =
            select.selectedOptions[0] != null ? select.selectedOptions[0].value : undefined;
          return this.project[`set${capitalizedName}`](value === "" ? null : value);
        },
      }),
    );
  }

  initializeCheckbox(name) {
    const capitalizedName = capitalize(name);
    const checkbox = this[name];
    checkbox.checked = this.project[name];

    return this.subscriptions.add(
      this.subscribeTo(checkbox, {
        change: () => {
          if (this.destroyed) return;
          return this.project[`set${capitalizedName}`](checkbox.checked);
        },
      }),
    );
  }

  getTitle() {
    return "Project Settings";
  }

  canCopy() {
    return false;
  }

  getSingletonKey() {
    return "color-inline:project-settings";
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.detachedCallback();
    this.subscriptions.dispose();
    for (const element of this.querySelectorAll("lumine-text-editor[mini]"))
      element.getModel().destroy();
    this.emitter.emit("did-destroy");
    this.emitter.dispose();
  }

  onDidDestroy(callback) {
    return this.emitter.on("did-destroy", callback);
  }

  getURI() {
    return "color-inline://settings";
  }

  getIconName() {
    return "color-inline";
  }

  serialize() {
    return { deserializer: "ColorProjectElement" };
  }
}

module.exports = defineElement("color-inline-color-project", ColorProjectElement);
