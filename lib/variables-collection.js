"use strict";

const { toNative } = require("./globs");

let Emitter, ColorExpression, ColorContext, Color, registry;

let nextId = 0;

function complete(steps) {
  let step;
  do step = steps.next();
  while (!step.done);
  return step.value;
}

module.exports = class VariablesCollection {
  get length() {
    return this.variables.length;
  }

  static deserialize(state) {
    return new VariablesCollection(state);
  }

  constructor(state) {
    if (Emitter == null) {
      ({ Emitter } = require("lumine"));
    }

    this.emitter = new Emitter();
    this.disposed = false;

    this.reset();
    this.initialize(state?.content);
  }

  onDidChange(callback) {
    return this.emitter.on("did-change", callback);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.emitter.dispose();
  }

  onceInitialized(callback) {
    if (callback == null || this.disposed) return;
    if (this.initialized) return callback();
    const subscription = this.emitter.on("did-initialize", () => {
      subscription.dispose();
      callback();
    });
    return subscription;
  }

  // Restored variables are bucketed by their `path`, and a rescan replaces a
  // bucket by looking it up under the path the scanner reports -- this
  // platform's spelling. State written elsewhere would leave its variables in
  // a bucket nothing ever replaces, so they survive alongside the rescanned
  // ones.
  initialize(content = []) {
    let index = 0;
    const iteration = (cb) => {
      if (this.disposed) return;
      const start = Date.now();

      // Deserializing a large project runs in the renderer. Yield often
      // enough to let it paint and handle input instead of making package
      // reactivation look like a hung editor. The old loop captured its end
      // time before it started, so this condition was permanently true and
      // every saved variable was restored in one blocking pass.
      while (!this.disposed && index < content.length && Date.now() - start < 16) {
        this.restoreVariable(content[index++]);
      }
      if (this.disposed) return;

      if (index < content.length) {
        return lumine.views.updateDocument(() => iteration(cb));
      } else {
        return typeof cb === "function" ? cb() : undefined;
      }
    };

    return iteration(() => {
      this.initialized = true;
      return this.emitter.emit("did-initialize");
    });
  }

  reset() {
    this.variables = [];
    this.variableNames = [];
    this.variableNameCounts = new Map();
    this.colorVariables = [];
    this.variablesByPath = Object.create(null);
    this.variablesByName = new Map();
    this.variablesByPathAndName = new Map();
    this.colorVariablesByName = new Map();
    this.variableSet = new Set();
    this.colorVariableSet = new Set();
    this.contextVariables = {
      vars: Object.create(null),
      defaultVars: Object.create(null),
      colorVars: Object.create(null),
      defaultColorVars: Object.create(null),
    };
    this.dependentsByName = new Map();
  }

  getVariables() {
    return this.variables.slice();
  }

  getNonColorVariables() {
    return this.variables.filter((v) => !v.isColor);
  }

  getVariablesForPath(path) {
    return this.variablesByPath[path] ?? [];
  }

  getVariableByName(name) {
    return this.variablesByName.get(name)?.at(-1);
  }

  getVariableById(id) {
    return this.variables.find((v) => v.id === id);
  }

  getVariablesForPaths(paths) {
    const variables = [];
    for (const path of paths) {
      if (!Object.hasOwn(this.variablesByPath, path)) continue;
      for (const variable of this.variablesByPath[path]) variables.push(variable);
    }
    return variables;
  }

  getColorVariables() {
    return this.colorVariables.slice();
  }

  find(properties) {
    return this.findAll(properties)?.[0];
  }

  findAll(properties = {}) {
    const keys = Object.keys(properties);
    if (keys.length === 0) {
      return null;
    }

    return this.variables.filter((v) =>
      keys.every((key) => {
        const current = v[key],
          wanted = properties[key];
        if (current?.isEqual) return current.isEqual(wanted);
        if (Array.isArray(wanted))
          return (
            Array.isArray(current) &&
            current.length === wanted.length &&
            current.every((value) => wanted.includes(value))
          );
        return current === wanted;
      }),
    );
  }

  updateCollection(collection, paths) {
    if (this.disposed) return null;
    return complete(this.updateCollectionSteps(collection, paths));
  }

  async updateCollectionAsync(
    collection,
    paths,
    { shouldAbort = () => false, preEvaluated = false } = {},
  ) {
    const steps = this.updateCollectionSteps(collection, paths, preEvaluated);
    let start = Date.now();
    while (!this.disposed && !shouldAbort()) {
      const step = steps.next();
      if (step.done) return step.value;
      if (Date.now() - start >= 8) {
        // Timers keep progressing when the editor is hidden, unlike frames.
        await new Promise((resolve) => setTimeout(resolve, 0));
        start = Date.now();
      }
    }
    steps.return();
    return null;
  }

  *updateCollectionSteps(collection, paths, preEvaluated = false) {
    const pathsCollection = new Map();
    for (const state of collection) {
      const variable =
        preEvaluated && typeof state.path === "string"
          ? { ...state, path: toNative(state.path) }
          : state;
      let bucket = pathsCollection.get(variable.path);
      if (bucket == null) pathsCollection.set(variable.path, (bucket = []));
      bucket.push(variable);
      yield;
    }
    if (paths != null) {
      for (const path of paths) {
        if (!pathsCollection.has(path)) pathsCollection.set(path, []);
        yield;
      }
    }

    let results = { created: [], updated: [], destroyed: [] };
    for (const [path, variables] of pathsCollection) {
      const previous = this.getVariablesForPath(path).slice();
      const names = new Map();
      for (const variable of variables) {
        let bucket = names.get(variable.name);
        if (bucket == null) names.set(variable.name, (bucket = []));
        bucket.push(variable);
        const added = preEvaluated ? this.addEvaluatedVariable(variable) : this.add(variable, true);
        if (added != null) results[added[0]].push(added[1]);
        yield;
      }
      for (const variable of previous) {
        const [status] = this.getVariableStatusInCollection(
          variable,
          names.get(variable.name) || [],
        );
        if (status === "created") results.destroyed.push(variable);
        yield;
      }
    }
    const destroyed = results.destroyed;
    let completed = false;
    try {
      yield* this.removeVariablesSteps(destroyed);
      // A worker returns the complete evaluated collection, including aliases
      // affected by a changed declaration. Mirroring it must not parse every
      // expression again in the renderer.
      if (!preEvaluated) results = yield* this.updateDependenciesSteps(results);
      yield* this.releaseReferences(destroyed);
      for (const status of ["created", "updated", "destroyed"]) {
        if (results[status]?.length === 0) delete results[status];
      }
      completed = true;
      return this.emitChangeEvent(results);
    } finally {
      if (!completed) {
        // A project revision can change while removal yields. Finish its
        // reference cleanup before a retry reads this collection's state.
        this.removeVariables(destroyed);
        complete(this.releaseReferences(destroyed));
      }
    }
  }

  updatePathCollection(path, collection, batch = false) {
    const pathCollection = this.getVariablesForPath(path).slice();

    let results = this.addMany(collection, true);

    const destroyed = [];
    const names = new Map();
    for (const v of collection) {
      let bucket = names.get(v.name);
      if (bucket == null) names.set(v.name, (bucket = []));
      bucket.push(v);
    }
    for (const v of pathCollection) {
      const [status] = this.getVariableStatusInCollection(v, names.get(v.name) || []);
      if (status === "created") {
        destroyed.push(v);
      }
    }
    this.removeVariables(destroyed);

    if (destroyed.length > 0) {
      results.destroyed = destroyed;
    }

    if (batch) {
      return results;
    } else {
      results = this.updateDependencies(results);
      complete(this.releaseReferences(destroyed));
      return this.emitChangeEvent(results);
    }
  }

  add(variable, batch = false) {
    const [status, previousVariable] = this.getVariableStatus(variable);
    if (status !== "created") {
      if (variable.scope != null) previousVariable.scope = variable.scope;
      // A later edit with a different value and range is matched by line.
      if (variable.line != null) previousVariable.line = variable.line;
    }

    if (!variable.default) {
      // Either separator, and an escaped dot: as written this matched no
      // Windows path at all, so a variable from the defaults file was never
      // flagged as a default.
      variable.default = variable.path.match(/[\\/]\.color-inline$/);
    }

    switch (status) {
      case "moved":
        previousVariable.range = variable.range;
        previousVariable.bufferRange = variable.bufferRange;
        return undefined;
      case "updated":
        return this.updateVariable(previousVariable, variable, batch);
      case "created":
        return this.createVariable(variable, batch);
    }
  }

  addMany(variables, batch = false) {
    const results = {};

    for (const variable of variables) {
      const res = this.add(variable, true);
      if (res != null) {
        const [status, v] = res;

        if (results[status] == null) {
          results[status] = [];
        }
        results[status].push(v);
      }
    }

    if (batch) {
      return results;
    } else {
      return this.emitChangeEvent(this.updateDependencies(results));
    }
  }

  remove(variable, batch = false) {
    if (!this.variableSet.has(variable)) variable = this.find(variable);

    if (variable == null) {
      return;
    }

    this.removeVariables([variable]);

    if (batch) {
      return variable;
    } else {
      const results = this.updateDependencies({ destroyed: [variable] });

      complete(this.releaseReferences([variable]));
      return this.emitChangeEvent(results);
    }
  }

  removeMany(variables, batch = false) {
    const unique = new Set();
    for (const candidate of variables) {
      const variable = this.variableSet.has(candidate) ? candidate : this.find(candidate);
      if (variable != null) unique.add(variable);
    }
    const destroyed = [...unique];
    this.removeVariables(destroyed);

    let results = { destroyed };

    if (batch) {
      return results;
    } else {
      results = this.updateDependencies(results);
      complete(this.releaseReferences(destroyed));
      return this.emitChangeEvent(results);
    }
  }

  deleteVariablesForPaths(paths) {
    return this.removeMany(this.getVariablesForPaths(paths));
  }

  // A rescan can retire thousands of declarations from a single file or
  // across many roots. Compact each affected bucket and the names list once.
  *releaseReferences(variables) {
    if (!variables.length) return;
    const removed = new Set(variables);
    const paths = new Set(variables.map((variable) => variable.path));
    const names = this.variableNames;
    const counts = new Map();
    try {
      for (const path of paths) {
        const bucket = this.variablesByPath[path];
        if (!bucket) continue;
        let next = 0;
        for (const variable of bucket) {
          if (!removed.has(variable)) {
            bucket[next++] = variable;
            continue;
          }
          const { name } = variable;
          this.removeDependencies(name, this.getVariableDependencies(variable));
          counts.set(name, (counts.get(name) ?? 0) + 1);
          const remaining = this.variableNameCounts.get(name) - 1;
          if (remaining > 0) this.variableNameCounts.set(name, remaining);
          else {
            this.variableNameCounts.delete(name);
            this.dependentsByName.delete(name);
          }
        }
        bucket.length = next;
        if (!next) delete this.variablesByPath[path];
        yield;
      }
    } finally {
      // Cancellation can reenter this cleanup. Only names whose objects
      // were still present in their original bucket were removed above.
      if (counts.size) {
        let next = 0;
        for (const name of names) {
          const count = counts.get(name);
          if (count) counts.set(name, count - 1);
          else names[next++] = name;
        }
        names.length = next;
      }
    }
  }

  getContext(indexed = false) {
    if (ColorContext == null) {
      ColorContext = require("./color-context");
    }
    if (registry == null) {
      registry = require("./color-expressions");
    }

    return new ColorContext({
      variables: this.variables,
      colorVariables: this.colorVariables,
      registry,
      sassScopeSuffix: this.sassScopeSuffix,
      ...(indexed ? { ...this.contextVariables, sorted: true } : {}),
    });
  }

  evaluateVariables(variables, callback) {
    if (this.disposed) return;
    const updated = [];
    const remainingVariables = variables.slice();
    let index = 0;

    const iteration = (cb) => {
      if (this.disposed) return;
      const start = Date.now();

      // Re-evaluating restored variables runs in the renderer too. Check the
      // budget on every variable, including those whose colour status stays
      // unchanged, and use an index so a large collection is not repeatedly
      // shifted.
      while (!this.disposed && index < remainingVariables.length && Date.now() - start < 16) {
        const v = remainingVariables[index++];
        const wasColor = v.isColor;
        this.evaluateVariableColor(v, wasColor);
        const { isColor } = v;

        if (isColor !== wasColor) {
          updated.push(v);
          if (isColor) {
            this.buildDependencyGraph(v);
          }
        }
      }
      if (this.disposed) return;

      if (index < remainingVariables.length) {
        return lumine.views.updateDocument(() => iteration(cb));
      } else {
        return typeof cb === "function" ? cb() : undefined;
      }
    };

    return iteration(() => {
      if (updated.length > 0) {
        this.emitChangeEvent(this.updateDependencies({ updated }));
      }
      return typeof callback === "function" ? callback(updated) : undefined;
    });
  }

  updateVariable(previousVariable, variable, batch) {
    const previousDependencies = this.getVariableDependencies(previousVariable);
    previousVariable.value = variable.value;
    previousVariable.range = variable.range;
    previousVariable.bufferRange = variable.bufferRange;

    this.evaluateVariableColor(previousVariable, previousVariable.isColor);
    const newDependencies = this.getVariableDependencies(previousVariable);

    const { removed, added } = this.diffArrays(previousDependencies, newDependencies);
    this.removeDependencies(variable.name, removed);
    this.addDependencies(variable.name, added);

    if (batch) {
      return ["updated", previousVariable];
    } else {
      return this.emitChangeEvent(this.updateDependencies({ updated: [previousVariable] }));
    }
  }

  addEvaluatedVariable(state) {
    if (Color == null) Color = require("./color");
    const variable = { ...state };
    if (typeof variable.path === "string") variable.path = toNative(variable.path);
    const [status, previous] = this.getVariableStatus(variable);
    const created = status === "created";
    const target = created ? variable : previous;
    const dependencies = created ? [] : this.getVariableDependencies(target);
    const wasColor = !created && Boolean(target.isColor);
    const previousColor = created ? undefined : target.color;

    if (created) {
      this.registerVariable(target);
      target.id = nextId++;
    } else {
      target.value = variable.value;
      target.range = variable.range;
      target.bufferRange = variable.bufferRange;
      target.line = variable.line;
    }

    const isColor = Boolean(state.isColor);
    let colorChanged = wasColor !== isColor;
    if (isColor) {
      const color = new Color(state.color);
      const references = state.variables ?? state.color?.variables ?? [];
      color.variables = Array.isArray(references) ? references.slice() : references;
      colorChanged ||= !previousColor?.isEqual(color);
      target.color = color;
      target.isColor = true;
      if (!this.colorVariableSet.has(target)) {
        this.colorVariables.push(target);
        this.registerColorVariable(target);
      }
    } else {
      delete target.color;
      target.isColor = false;
      if (this.colorVariableSet.has(target)) {
        this.colorVariables = this.colorVariables.filter((v) => v !== target);
        this.unregisterColorVariable(target);
      }
    }
    delete target.variables;

    const { removed, added } = this.diffArrays(dependencies, this.getVariableDependencies(target));
    this.removeDependencies(target.name, removed);
    this.addDependencies(target.name, added);
    if (created) return ["created", target];
    if (status === "updated" || colorChanged || removed.length > 0 || added.length > 0) {
      return ["updated", target];
    }
  }

  restoreVariable(state) {
    if (Color == null) {
      Color = require("./color");
    }

    // Package state can be deserialized more than once in one renderer.
    // Keep the serialized object reusable instead of replacing its color
    // array with a live Color and deleting `variables`.
    const variable = { ...state };
    if (typeof variable.path === "string") variable.path = toNative(variable.path);

    this.registerVariable(variable);
    variable.id = nextId++;

    if (variable.isColor) {
      const references = variable.variables ?? variable.color?.variables;
      variable.color = new Color(variable.color);
      if (references != null) {
        variable.color.variables = Array.isArray(references) ? references.slice() : references;
      }
      this.colorVariables.push(variable);
      this.registerColorVariable(variable);
      delete variable.variables;
    }

    return this.buildDependencyGraph(variable);
  }

  createVariable(variable, batch) {
    this.registerVariable(variable);
    variable.id = nextId++;

    this.evaluateVariableColor(variable);
    this.buildDependencyGraph(variable);

    if (batch) {
      return ["created", variable];
    } else {
      return this.emitChangeEvent(this.updateDependencies({ created: [variable] }));
    }
  }

  evaluateVariableColor(variable, wasColor = false) {
    if (this.disposed) return false;
    // Evaluation is immediate and has no path preference. Rebuilding and
    // sorting the complete context for each declaration made project loading
    // quadratic. The indexes follow the same last-definition precedence.
    const context = this.getContext(true);
    const declaredScope = variable.scope ?? context.scopeFromFileName(variable.path);
    const scope = declaredScope === "color-inline" ? "*" : declaredScope;
    const color = context.readColor(variable.value, true, scope || "*");

    if (color != null) {
      if (wasColor && color.isEqual(variable.color)) {
        // Equal channels can still come from different declarations. Keep
        // the fresh references so changing an alias does not retain the old
        // dependency merely because both names currently have the same color.
        variable.color = color;
        return false;
      }

      variable.color = color;
      variable.isColor = true;

      if (!this.colorVariableSet.has(variable)) {
        this.colorVariables.push(variable);
        this.registerColorVariable(variable);
      }
      return true;
    } else if (wasColor) {
      delete variable.color;
      variable.isColor = false;
      this.colorVariables = this.colorVariables.filter((v) => v !== variable);
      this.unregisterColorVariable(variable);
      return true;
    }
  }

  getVariableStatus(variable) {
    const byName = this.variablesByPathAndName.get(variable.path);
    return this.getVariableStatusInCollection(variable, byName?.get(variable.name) || []);
  }

  getVariableStatusInCollection(variable, collection) {
    for (const v of collection) {
      const status = this.compareVariables(v, variable);

      switch (status) {
        case "identical":
          return ["unchanged", v];
        case "move":
          return ["moved", v];
        case "update":
          return ["updated", v];
      }
    }

    return ["created", variable];
  }

  compareVariables(v1, v2) {
    const sameName = v1.name === v2.name;
    const sameValue = v1.value === v2.value;
    const sameLine = v1.line === v2.line;
    let sameRange = v1.range[0] === v2.range[0] && v1.range[1] === v2.range[1];

    if (v1.bufferRange != null && v2.bufferRange != null) {
      if (sameRange) {
        sameRange = v1.bufferRange.isEqual(v2.bufferRange);
      }
    }

    if (sameName && sameValue) {
      if (sameRange) {
        return "identical";
      } else {
        return "move";
      }
    } else if (sameName) {
      if (sameRange || sameLine) {
        return "update";
      } else {
        return "different";
      }
    }
  }

  // A snapshot keeps the public object of arrays separate from the live index.
  get dependencyGraph() {
    return Object.fromEntries(
      Array.from(this.dependentsByName, ([name, aliases]) => [name, [...aliases]]),
    );
  }

  buildDependencyGraph(variable) {
    this.addDependencies(variable.name, this.getVariableDependencies(variable));
  }

  addVariableName(name) {
    this.variableNames.push(name);
    this.variableNameCounts.set(name, (this.variableNameCounts.get(name) || 0) + 1);
  }

  registerVariable(variable) {
    this.addVariableName(variable.name);
    this.variables.push(variable);
    this.variableSet.add(variable);
    if (this.variablesByPath[variable.path] == null) this.variablesByPath[variable.path] = [];
    this.variablesByPath[variable.path].push(variable);
    this.addToNameIndex(this.variablesByName, variable);
    let byName = this.variablesByPathAndName.get(variable.path);
    if (byName == null) this.variablesByPathAndName.set(variable.path, (byName = new Map()));
    this.addToNameIndex(byName, variable);
    const vars = variable.default ? this.contextVariables.defaultVars : this.contextVariables.vars;
    vars[variable.name] = variable;
  }

  registerColorVariable(variable) {
    this.colorVariableSet.add(variable);
    this.addToNameIndex(this.colorVariablesByName, variable);
    const vars = variable.default
      ? this.contextVariables.defaultColorVars
      : this.contextVariables.colorVars;
    vars[variable.name] = variable;
  }

  unregisterColorVariable(variable, removal) {
    this.colorVariableSet.delete(variable);
    this.removeFromNameIndex(this.colorVariablesByName, variable, removal);
    this.refreshContextVariable(variable, this.colorVariablesByName, true);
  }

  addToNameIndex(index, variable) {
    let variables = index.get(variable.name);
    if (variables == null) index.set(variable.name, (variables = []));
    variables.push(variable);
  }

  removeFromNameIndex(index, variable, removal) {
    const bucket = index?.get(variable.name);
    if (!bucket) return;
    if (bucket.length === 1) {
      if (bucket[0] === variable) index.delete(variable.name);
      return;
    }
    if (!removal) {
      const position = bucket.indexOf(variable);
      if (position >= 0) bucket.splice(position, 1);
      return;
    }
    // A repeated name across roots shares this list. Filtering once keeps
    // the remaining definitions in precedence order.
    if (removal.compacted.has(bucket)) return;
    removal.compacted.add(bucket);
    let keep = 0;
    for (const entry of bucket) if (!removal.removed.has(entry)) bucket[keep++] = entry;
    bucket.length = keep;
    if (!keep) index.delete(variable.name);
  }

  refreshContextVariable(variable, index, color = false) {
    const key = color
      ? variable.default
        ? "defaultColorVars"
        : "colorVars"
      : variable.default
        ? "defaultVars"
        : "vars";
    const vars = this.contextVariables[key];
    if (vars[variable.name] !== variable) return;
    delete vars[variable.name];
    const variables = index.get(variable.name) || [];
    for (let position = variables.length - 1; position >= 0; position--) {
      const candidate = variables[position];
      if (Boolean(candidate.default) === Boolean(variable.default)) {
        vars[variable.name] = candidate;
        return;
      }
    }
  }

  removeVariables(variables) {
    complete(this.removeVariablesSteps(variables));
  }

  *removeVariablesSteps(variables) {
    if (variables.length === 0) return;
    const removed = new Set(variables);
    const removal = removed.size > 1 ? { removed, compacted: new Set() } : null;
    this.variables = this.variables.filter((v) => !removed.has(v));
    this.colorVariables = this.colorVariables.filter((v) => !removed.has(v));
    for (const variable of removed) {
      this.variableSet.delete(variable);
      this.removeFromNameIndex(this.variablesByName, variable, removal);
      const locals = this.variablesByPathAndName.get(variable.path);
      this.removeFromNameIndex(locals, variable, removal);
      if (locals?.size === 0) this.variablesByPathAndName.delete(variable.path);
      this.refreshContextVariable(variable, this.variablesByName);
      if (this.colorVariableSet.has(variable)) this.unregisterColorVariable(variable, removal);
      yield;
    }
  }

  getVariableDependencies(variable) {
    const dependencies = [];
    // Most values are literals, so a linear lookup for every restored
    // variable made a large saved index quadratic. Counts retain a name
    // until its last definition disappears from the collection.
    if (this.variableNameCounts.has(variable.value)) {
      dependencies.push(variable.value);
    }

    if (variable.color?.variables?.length) {
      const { variables } = variable.color;

      for (const v of variables) {
        if (!dependencies.includes(v)) {
          dependencies.push(v);
        }
      }
    }

    return dependencies;
  }

  collectVariablesByName(names) {
    if (names.size === 0) return [];
    const variables = [];
    const wanted = new Set(names);
    for (const v of this.variables) {
      if (wanted.has(v.name)) {
        variables.push(v);
      }
    }
    return variables;
  }

  removeDependencies(from, to) {
    for (const name of to) {
      const aliases = this.dependentsByName.get(name);
      if (!aliases?.has(from)) continue;
      // Two files can define the same alias. Its edge belongs to both.
      if (
        this.variablesByName.get(from)?.some((v) => this.getVariableDependencies(v).includes(name))
      )
        continue;
      aliases.delete(from);
      if (aliases.size === 0) this.dependentsByName.delete(name);
    }
  }

  addDependencies(from, to) {
    for (const name of to) {
      let aliases = this.dependentsByName.get(name);
      if (!aliases) this.dependentsByName.set(name, (aliases = new Set()));
      aliases.add(from);
    }
  }

  updateDependencies(results) {
    return complete(this.updateDependenciesSteps(results));
  }

  *updateDependenciesSteps({ created, updated, destroyed }) {
    this.updateColorVariablesExpression();
    const createdNames = new Set(created?.map((v) => v.name));
    const dirtyVariableNames = new Set();
    for (const changes of [created, updated, destroyed]) {
      for (const variable of changes ?? []) {
        if (!variable) continue;
        const dependencies = this.dependentsByName.get(variable.name);
        if (dependencies)
          for (const name of dependencies) {
            if (!createdNames.has(name)) dirtyVariableNames.add(name);
          }
        yield;
      }
    }

    const dirtyVariables = this.collectVariablesByName(dirtyVariableNames);

    for (const variable of dirtyVariables) {
      if (this.evaluateVariableColor(variable, variable.isColor)) {
        if (updated == null) {
          updated = [];
        }
        updated.push(variable);
      }
      yield;
    }

    return { created, destroyed, updated };
  }

  emitChangeEvent({ created, destroyed, updated }) {
    if (this.disposed) return;
    if (created?.length || destroyed?.length || updated?.length) {
      this.updateColorVariablesExpression();
      return this.emitter.emit("did-change", { created, destroyed, updated });
    }
  }

  updateColorVariablesExpression() {
    if (this.disposed) return;
    if (registry == null) {
      registry = require("./color-expressions");
    }

    const colorVariables = this.colorVariables;
    if (colorVariables.length > 0) {
      if (ColorExpression == null) {
        ColorExpression = require("./color-expression");
      }

      return registry.addExpression(
        ColorExpression.colorExpressionForColorVariables(colorVariables),
      );
    } else {
      return registry.removeExpression("color-inline:variables");
    }
  }

  diffArrays(a, b) {
    let v;
    const removed = [];
    const added = [];

    for (v of a) {
      if (!b.includes(v)) {
        removed.push(v);
      }
    }
    for (v of b) {
      if (!a.includes(v)) {
        added.push(v);
      }
    }

    return { removed, added };
  }

  serialize() {
    return {
      deserializer: "VariablesCollection",
      content: this.variables.map((v) => {
        const res = {
          name: v.name,
          value: v.value,
          path: v.path,
          range: v.range,
          line: v.line,
        };

        if (v.isAlternate) {
          res.isAlternate = true;
        }
        if (v.noNamePrefix) {
          res.noNamePrefix = true;
        }
        if (v.default) {
          res.default = true;
        }

        if (v.isColor) {
          res.isColor = true;
          res.color = v.color.serialize();
          if (v.color.variables != null) {
            res.variables = v.color.variables;
          }
        }

        return res;
      }),
    };
  }
};
