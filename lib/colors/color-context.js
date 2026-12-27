const nativePath = require("node:path");

let Color, ColorParser, ColorExpression, split, clamp, clampInt, scopeFromFileName;

function lookup(index, key) {
  return index && Object.hasOwn(index, key) ? index[key] : undefined;
}

module.exports = class ColorContext {
  constructor(options = {}) {
    let variables, colorVariables;
    this.sortPaths = this.sortPaths.bind(this);
    if (Color == null) {
      Color = require("./color");
      ColorExpression = require("../color-expression");
      const patterns = require("./regexes");
      Object.assign(ColorContext.prototype, {
        Color,
        SVGColors: require("./svg-colors"),
        DVIPnames: require("./dvipnames"),
        BlendModes: require("./blend-modes"),
        int: patterns.int,
        float: patterns.float,
        percent: patterns.percent,
        optionalPercent: patterns.optionalPercent,
        intOrPercent: patterns.intOrPercent,
        floatOrPercent: patterns.floatOrPercent,
        comma: patterns.comma,
        notQuote: patterns.notQuote,
        hexadecimal: patterns.hexadecimal,
        ps: patterns.ps,
        pe: patterns.pe,
        variablesRE: patterns.variables,
        namePrefixes: patterns.namePrefixes,
      });
    }

    ({
      variables,
      colorVariables,
      referenceVariable: this.referenceVariable,
      referencePath: this.referencePath,
      rootPaths: this.rootPaths,
      parser: this.parser,
      colorVars: this.colorVars,
      vars: this.vars,
      defaultVars: this.defaultVars,
      defaultColorVars: this.defaultColorVars,
      registry: this.registry,
      sassScopeSuffix: this.sassScopeSuffix,
      sorted: this.sorted,
      scope: this.scope,
    } = options);

    if (variables == null) {
      variables = [];
    }
    if (colorVariables == null) {
      colorVariables = [];
    }
    if (this.rootPaths == null) {
      this.rootPaths = [];
    }
    if (this.sassScopeSuffix == null) {
      this.sassScopeSuffix =
        (typeof lumine !== "undefined"
          ? lumine.config?.get("color-inline.sassShadeAndTintImplementation")
          : undefined) ?? "compass";
    }
    if (this.referenceVariable != null) {
      if (this.referencePath == null) {
        this.referencePath = this.referenceVariable.path;
      }
    }

    if (this.sorted) {
      this.variables = variables;
      this.colorVariables = colorVariables;
    } else {
      this.variables = variables.slice().sort(this.sortPaths);
      this.colorVariables = colorVariables.slice().sort(this.sortPaths);
    }

    if (this.vars == null) {
      let v;
      this.vars = Object.create(null);
      this.colorVars = Object.create(null);
      this.defaultVars = Object.create(null);
      this.defaultColorVars = Object.create(null);

      for (v of this.variables) {
        if (!v.default) {
          this.vars[v.name] = v;
        }
        if (v.default) {
          this.defaultVars[v.name] = v;
        }
      }

      for (v of this.colorVariables) {
        if (!v.default) {
          this.colorVars[v.name] = v;
        }
        if (v.default) {
          this.defaultColorVars[v.name] = v;
        }
      }
    }

    if (
      this.registry.getExpression("color-inline:variables") == null &&
      this.colorVariables.length > 0
    ) {
      const expr = ColorExpression.colorExpressionForColorVariables(this.colorVariables);
      this.registry.addExpression(expr);
    }

    if (this.parser == null) {
      if (ColorParser == null) {
        ColorParser = require("./color-parser");
      }
      this.parser = new ColorParser(this.registry, this);
    }

    this.usedVariables = [];
    this.resolvedVariables = [];
  }

  sortPaths(a, b) {
    if (this.referencePath != null) {
      if (a.path === b.path) {
        return 0;
      }
      if (a.path === this.referencePath) {
        return 1;
      }
      if (b.path === this.referencePath) {
        return -1;
      }

      const rootReference = this.rootPathForPath(this.referencePath);
      const rootA = this.rootPathForPath(a.path);
      const rootB = this.rootPathForPath(b.path);

      if (rootA === rootB) {
        return 0;
      }
      if (rootA === rootReference) {
        return 1;
      }
      if (rootB === rootReference) {
        return -1;
      }

      return 0;
    } else {
      return 0;
    }
  }

  rootPathForPath(path) {
    if (typeof path !== "string") return;
    for (const root of this.rootPaths) {
      const relative = nativePath.relative(root, path);
      if (
        !nativePath.isAbsolute(relative) &&
        relative !== ".." &&
        !relative.startsWith(`..${nativePath.sep}`)
      ) {
        return root;
      }
    }
  }

  clone() {
    return new ColorContext({
      variables: this.variables,
      colorVariables: this.colorVariables,
      referenceVariable: this.referenceVariable,
      parser: this.parser,
      vars: this.vars,
      colorVars: this.colorVars,
      defaultVars: this.defaultVars,
      defaultColorVars: this.defaultColorVars,
      referencePath: this.referencePath,
      rootPaths: this.rootPaths,
      registry: this.registry,
      sassScopeSuffix: this.sassScopeSuffix,
      scope: this.scope,
      sorted: true,
    });
  }

  containsVariable(variableName) {
    return Object.hasOwn(this.vars, variableName);
  }

  hasColorVariables() {
    return this.colorVariables.length > 0;
  }

  getVariables() {
    return this.variables;
  }

  getColorVariables() {
    return this.colorVariables;
  }

  getVariablesNames() {
    return (this.varNames ??= Object.keys(this.vars));
  }

  getVariablesCount() {
    return this.getVariablesNames().length;
  }

  readUsedVariables() {
    const usedVariables = [...new Set(this.usedVariables)];
    this.usedVariables = [];
    this.resolvedVariables = [];
    return usedVariables;
  }

  getValue(value) {
    let lastValue;
    const visited = new Set([value]);
    while (true) {
      const next = lookup(this.vars, value)?.value;
      if (visited.has(next)) return;
      if (!next) return lastValue;
      this.usedVariables.push(value);
      visited.add(next);
      lastValue = value = next;
    }
  }

  readColorExpression(value) {
    const definition = lookup(this.colorVars, value) ?? lookup(this.defaultColorVars, value);
    if (!definition) return value;
    this.usedVariables.push(value);
    return definition.value;
  }

  readColor(value, keepAllVariables = false, forcedScope) {
    if (this.usedVariables.includes(value) && !this.resolvedVariables.includes(value)) {
      return;
    }

    const realValue = this.readColorExpression(value);

    if (realValue == null || this.usedVariables.includes(realValue)) {
      return;
    }

    const definition = lookup(this.colorVars, value);
    const scope =
      forcedScope ??
      (definition != null
        ? (definition.scope ?? this.scopeFromFileName(definition.path))
        : (this.activeScope ?? this.scope ?? "*"));

    this.usedVariables = this.usedVariables.filter((v) => v !== realValue);
    let result;
    const previousScope = this.activeScope;
    this.activeScope = scope;
    try {
      // Functions can contain further functions with the same spelling in
      // several languages. Nested values inherit the declaration's language
      // rather than falling back to whichever expression was registered first.
      result = this.parser.parse(realValue, scope, false);
    } finally {
      this.activeScope = previousScope;
    }

    if (result != null) {
      if (result.invalid && lookup(this.defaultColorVars, realValue) != null) {
        result = this.readColor(this.defaultColorVars[realValue].value);
        value = realValue;
      }
    } else if (lookup(this.defaultColorVars, value) != null) {
      this.usedVariables.push(value);
      result = this.readColor(this.defaultColorVars[value].value);
    } else {
      if (lookup(this.vars, value) != null) {
        this.usedVariables.push(value);
      }
    }

    if (result != null) {
      this.resolvedVariables.push(value);
      if (keepAllVariables || !this.usedVariables.includes(value)) {
        result.variables = (result.variables != null ? result.variables : []).concat(
          this.readUsedVariables(),
        );
      }
    }

    return result;
  }

  scopeFromFileName(path) {
    if (scopeFromFileName == null) {
      scopeFromFileName = require("../scanning/scope-from-file-name");
    }

    let scope = scopeFromFileName(path);

    // The defaults file has no source language. Its color words and functions
    // remain available even when those expressions are limited to file types.
    if (scope === "color-inline") return "*";

    if (scope === "sass" || scope === "scss") {
      scope = [scope, this.sassScopeSuffix].join(":");
    }

    return scope;
  }

  readFloat(value) {
    return this.resolveNumber(value, parseFloat);
  }

  readInt(value, base = 10) {
    return this.resolveNumber(value, (literal) => parseInt(literal, base));
  }

  readPercent(value) {
    return this.resolveNumber(
      value,
      (literal) => Math.round(parseFloat(literal) * 2.55),
      (alias) => !/\d+/.test(alias),
    );
  }

  readIntOrPercent(value) {
    return this.resolveNumber(
      value,
      (literal) => {
        if (literal == null) return NaN;
        if (typeof literal === "number") return literal;
        return literal.indexOf("%") !== -1
          ? Math.round(parseFloat(literal) * 2.55)
          : parseInt(literal);
      },
      (alias) => !/\d+/.test(alias),
    );
  }

  readFloatOrPercent(value) {
    return this.resolveNumber(
      value,
      (literal) => {
        if (literal == null) return NaN;
        if (typeof literal === "number") return literal;
        const result = parseFloat(literal);
        return literal.indexOf("%") !== -1 || result > 1 ? result / 100 : result;
      },
      (alias) => !/\d+/.test(alias),
    );
  }

  resolveNumber(value, parse, canResolve = () => true) {
    // Walk declarations before converting the terminal literal. A conversion
    // must happen once, and aliases must retain the caller's integer base.
    const frameFor = (value, definition) => ({
      value,
      definition,
      result: parse(value),
      source: 0,
    });
    const stack = [frameFor(value)];
    const active = new Set();
    const resolved = new Map();
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (!Number.isNaN(frame.result) || frame.source === 2 || !canResolve(frame.value)) {
        stack.pop();
        if (frame.definition) {
          active.delete(frame.definition);
          resolved.set(frame.definition, frame.result);
        }
        if (!stack.length) return frame.result;
        stack[stack.length - 1].result = frame.result;
        continue;
      }
      const source = frame.source++ === 0 ? this.vars : this.defaultVars;
      if (!Object.hasOwn(source, frame.value)) continue;
      const definition = source[frame.value];
      this.usedVariables.push(frame.value);
      if (active.has(definition)) continue;
      if (resolved.has(definition)) {
        frame.result = resolved.get(definition);
      } else {
        active.add(definition);
        stack.push(frameFor(definition.value, definition));
      }
    }
  }

  split(value) {
    if (split == null) {
      ({ split, clamp, clampInt } = require("../utils"));
    }
    return split(value);
  }

  clamp(value) {
    if (clamp == null) {
      ({ split, clamp, clampInt } = require("../utils"));
    }
    return clamp(value);
  }

  clampInt(value) {
    if (clampInt == null) {
      ({ split, clamp, clampInt } = require("../utils"));
    }
    return clampInt(value);
  }

  isInvalid(color) {
    return !Color.isValid(color);
  }

  readParam(param, block) {
    const re = new RegExp(`\\$(\\w+):\\s*((-?${this.float})|${this.variablesRE})`);
    const match = re.exec(param);
    if (match) return block(match[1], match[2]);
  }

  contrast(base, dark = new Color("black"), light = new Color("white"), threshold = 0.43) {
    if (dark.luma > light.luma) {
      [light, dark] = [dark, light];
    }

    return base.luma > threshold ? dark : light;
  }

  mixColors(color1, color2, amount = 0.5, round = Math.floor) {
    if (color1 == null || color2 == null || !!isNaN(amount)) {
      return new Color(NaN, NaN, NaN, NaN);
    }

    const inverse = 1 - amount;
    const color = new Color();

    color.rgba = [
      round(color1.red * amount + color2.red * inverse),
      round(color1.green * amount + color2.green * inverse),
      round(color1.blue * amount + color2.blue * inverse),
      color1.alpha * amount + color2.alpha * inverse,
    ];

    return color;
  }
};
