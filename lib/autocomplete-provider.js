const { CompositeDisposable } = require("lumine");
const { variables } = require("./colors/regexes");
const { escapeRegExp } = require("./utils");

const MAX_CONTEXT_LENGTH = 4096;
const VARIABLE_LOOKBEHIND = 64;
const variablePrefix = new RegExp(`${variables}$`);

module.exports = class ColorInlineProvider {
  constructor(colorInline) {
    this.colorInline = colorInline;
    this.subscriptions = new CompositeDisposable();
    this.scopeSelector = lumine.config.get("color-inline.autocompleteScopes").join(",");

    // Domain-expert tier: the colors and color variables this project has
    // actually collected, offered only once a matching prefix is on the line.
    // See "Ranking" in autocomplete's `docs/autocomplete.provider.md`; left
    // unset, the default of 1 put them below the language server, the snippets
    // provider and the paths provider in the very files they were parsed from.
    this.suggestionPriority = 4;
    this.inclusionPriority = 2;

    this.subscriptions.add(
      lumine.config.observe("color-inline.autocompleteScopes", (scopes) => {
        return (this.scopeSelector = scopes.join(","));
      }),
    );
    this.subscriptions.add(
      lumine.config.observe(
        "color-inline.extendAutocompleteToVariables",
        (extendAutocompleteToVariables) => {
          this.extendAutocompleteToVariables = extendAutocompleteToVariables;
        },
      ),
    );
    this.subscriptions.add(
      lumine.config.observe(
        "color-inline.extendAutocompleteToColorValue",
        (extendAutocompleteToColorValue) => {
          this.extendAutocompleteToColorValue = extendAutocompleteToColorValue;
        },
      ),
    );

    this.subscriptions.add(
      lumine.config.observe(
        "color-inline.autocompleteSuggestionsFromValue",
        (autocompleteSuggestionsFromValue) => {
          this.autocompleteSuggestionsFromValue = autocompleteSuggestionsFromValue;
        },
      ),
    );
  }

  dispose() {
    this.disposed = true;
    this.subscriptions.dispose();
    return (this.colorInline = null);
  }

  getProject() {
    if (this.disposed) {
      return;
    }
    return this.colorInline.getProject();
  }

  getSuggestions({ editor, bufferPosition, signal }) {
    if (this.disposed || signal?.aborted || editor.isDestroyed()) return;
    if (editor.getGrammar() === lumine.grammars.nullGrammar) return;
    const prefix = this.getPrefix(editor, bufferPosition);
    if (!prefix) return;
    const project = this.getProject();
    if (!project) return;
    const candidates = this.extendAutocompleteToVariables
      ? project.getVariables()
      : project.getColorVariables();
    return this.findSuggestionsForPrefix(candidates, prefix);
  }

  getPrefix(editor, bufferPosition) {
    const { row, column } = bufferPosition;
    if (!column || column > MAX_CONTEXT_LENGTH) return "";
    let line;
    if (!this.autocompleteSuggestionsFromValue && column > VARIABLE_LOOKBEHIND) {
      // Only a non-identifier character proves that the variable starts
      // inside this suffix. A longer name may still include a leading @ or $.
      const start = [row, column - VARIABLE_LOOKBEHIND];
      const tail = editor.getTextInRange([start, bufferPosition]);
      if (/[^\w-]/.test(tail)) return tail.match(variablePrefix)?.[0] ?? "";
      line = editor.getTextInRange([[row, 0], start]) + tail;
    } else {
      // Value completion also matches expressions anchored at the start of the line.
      line = editor.getTextInRange([[row, 0], bufferPosition]);
    }
    if (!this.autocompleteSuggestionsFromValue) return line.match(variablePrefix)?.[0] ?? "";
    return (
      line.match(/(?:#[a-fA-F0-9]*|rgb.+)$/)?.[0] ??
      line.match(variablePrefix)?.[0] ??
      line.match(/:\s*([^\s].+)$/)?.[1] ??
      line.match(/^\s*([^\s].+)$/)?.[1] ??
      ""
    );
  }

  findSuggestionsForPrefix(variables, prefix) {
    if (variables == null) {
      return [];
    }

    const re = new RegExp(`^${escapeRegExp(prefix).replace(/,\s*/, "\\s*,\\s*")}`);

    const suggestions = [];
    const matchesColorValue = function (v) {
      let res = re.test(v.value);
      if (v.color != null) {
        if (!res) {
          res = v.color.suggestionValues.some((s) => re.test(s));
        }
      }
      return res;
    };

    const matchedVariables = variables.filter((v) => {
      return (
        (!v.isAlternate && re.test(v.name)) ||
        (this.autocompleteSuggestionsFromValue && matchesColorValue(v))
      );
    });

    matchedVariables.forEach((v) => {
      if (v.isColor) {
        const color = v.color.alpha === 1 ? "#" + v.color.hex : v.color.toCSS();
        let rightLabelHTML = `<span class='color-suggestion-preview' style='background: ${v.color.toCSS()}'></span>`;
        if (this.extendAutocompleteToColorValue) {
          rightLabelHTML = `${color} ${rightLabelHTML}`;
        }

        return suggestions.push({
          text: v.name,
          rightLabelHTML,
          replacementPrefix: prefix,
          className: "color-suggestion",
        });
      } else {
        return suggestions.push({
          text: v.name,
          rightLabel: v.value,
          replacementPrefix: prefix,
          className: "color-inline-suggestion",
        });
      }
    });

    return suggestions;
  }
};
