"use strict";

const MAX_SYNCHRONOUS_DECLARATIONS = 32;

function sameArray(first, second) {
  return (
    first === second ||
    (Array.isArray(first) &&
      Array.isArray(second) &&
      first.length === second.length &&
      first.every((v, index) => v === second[index]))
  );
}

function sameDeclaration(current, next) {
  if (
    current.name !== next.name ||
    current.value !== next.value ||
    current.line !== next.line ||
    current.bufferRange !== next.bufferRange ||
    Boolean(current.isColor) !== Boolean(next.isColor) ||
    !sameArray(current.range, next.range)
  )
    return false;
  return (
    !current.isColor ||
    (sameArray(current.color.serialize(), next.color) &&
      sameArray(current.color.variables ?? [], next.variables ?? next.color?.variables ?? []))
  );
}

// A worker includes untouched files and aliases that were reevaluated in
// response to another file. Keep the published objects untouched until all
// new fields and any replacement indexes are ready.
function* planWorkerUpdate(collection, groups) {
  const created = [],
    updated = [],
    destroyed = [];
  const writes = new Map();
  const activated = [];
  let reindex = false;
  for (const [path, states] of groups) {
    const retained = new Set();
    for (const state of states) {
      const [status, target] = collection.getVariableStatus(state, retained);
      if (status === "created") {
        const value = collection.workerVariable(state, true);
        created.push(value);
        if (value.isColor) activated.push(value);
      } else {
        retained.add(target);
        if (!sameDeclaration(target, state)) {
          const value = collection.workerVariable(state, false);
          const kind = Boolean(target.isColor) !== value.isColor;
          if (kind && value.isColor) activated.push(target);
          const refs = !sameArray(target.color?.variables ?? [], value.color?.variables ?? []);
          if (
            kind ||
            refs ||
            status === "updated" ||
            (value.isColor && !value.color.isEqual(target.color))
          )
            updated.push(target);
          if (
            kind ||
            refs ||
            (target.value !== value.value &&
              (collection.variableNameCounts.has(target.value) ||
                collection.variableNameCounts.has(value.value)))
          )
            reindex = true;
          writes.set(target, value);
        }
      }
      yield;
    }
    for (const target of collection.getVariablesForPath(path)) {
      if (!retained.has(target)) destroyed.push(target);
      yield;
    }
  }
  const colors =
    reindex || created.length || destroyed.length ? [collection.colorVariables, activated] : null;
  return yield* publish(collection, { created, updated, destroyed }, writes, colors);
}

// Small, local edits can finish in one turn without duplicating a large
// project. Count the affected aliases too, even if they live in other files.
function fitsOneTurn(collection, groups) {
  let remaining = MAX_SYNCHRONOUS_DECLARATIONS;
  for (const [path, incoming] of groups) {
    const current = collection.getVariablesForPath(path);
    remaining -= 1 + current.length + incoming.length;
    if (remaining < 0) return false;
    for (const entries of [current, incoming])
      for (const variable of entries) {
        for (const name of collection.dependentsByName.get(variable.name) ?? []) {
          remaining -= collection.variablesByName.get(name)?.length || 1;
          if (remaining < 0) return false;
        }
      }
  }
  return true;
}

function* planLocalUpdate(collection, groups) {
  const draft = Object.create(collection);
  draft.reset();
  draft.localRegistry = collection.copyExpressionRegistry();
  const copies = new Map();
  const originals = new Map();
  for (const variable of collection.variables) {
    const copy = { ...variable };
    copies.set(variable, copy);
    originals.set(copy, variable);
    draft.registerVariable(copy);
    yield;
  }
  for (const variable of collection.colorVariables) {
    const copy = copies.get(variable);
    draft.colorVariables.push(copy);
    draft.registerColorVariable(copy);
    yield;
  }
  for (const [name, aliases] of collection.dependentsByName) {
    draft.dependentsByName.set(name, new Set(aliases));
    yield;
  }
  const changes = yield* draft.replacePaths(groups);
  const writes = new Map();
  for (const [target, copy] of copies) {
    if (
      target.value !== copy.value ||
      target.line !== copy.line ||
      target.range !== copy.range ||
      target.scope !== copy.scope ||
      target.bufferRange !== copy.bufferRange ||
      target.color !== copy.color
    )
      writes.set(target, copy);
    yield;
  }
  for (const key of ["updated", "destroyed"]) {
    if (changes[key]) changes[key] = changes[key].map((v) => originals.get(v) ?? v);
  }
  const colors = draft.colorVariables.map((v) => originals.get(v) ?? v);
  return yield* publish(collection, changes, writes, [colors]);
}

function* replacementIndexes(collection, created, destroyed, writes, colors) {
  const indexes = Object.create(collection);
  if (!created.length && !destroyed.length) {
    // Retained handles keep their name, path and precedence. Read those
    // indexes through the prototype and stage only colors and dependencies.
    // A fresh array still invalidates updates suspended on the old snapshot.
    indexes.variables = collection.variables.slice();
    indexes.resetPaletteIndexes(collection.contextVariables);
  } else {
    indexes.reset();
    const retired = new Set(destroyed);
    for (const list of [collection.variables, created]) {
      for (const target of list) {
        if (!retired.has(target)) indexes.registerVariable(target);
        yield;
      }
    }
  }
  // Activating a color moves it to the end of the palette, even when
  // its source declaration was created earlier than the other colors.
  for (const list of colors) {
    for (const target of list) {
      if (
        indexes.variableSet.has(target) &&
        (writes.get(target) ?? target).isColor &&
        !indexes.colorVariableSet.has(target)
      ) {
        indexes.colorVariables.push(target);
        indexes.registerColorVariable(target);
      }
      yield;
    }
  }
  for (const target of indexes.variables) {
    indexes.buildDependencyGraph(writes.get(target) ?? target);
    yield;
  }
  return indexes;
}

function* publish(collection, changes, writes, colors) {
  const { created = [], destroyed = [] } = changes;
  const next = colors
    ? yield* replacementIndexes(collection, created, destroyed, writes, colors)
    : null;
  // No yield below this point. Readers see either the previous palette or
  // its entire successor, including the original handles for moved variables.
  yield writes.size > MAX_SYNCHRONOUS_DECLARATIONS ? "publish" : undefined;
  for (const [target, value] of writes) {
    target.value = value.value;
    target.range = value.range;
    target.bufferRange = value.bufferRange;
    target.line = value.line;
    if (value.scope != null) target.scope = value.scope;
    target.isColor = value.isColor;
    if (value.isColor) target.color = value.color;
    else delete target.color;
    delete target.variables;
  }
  if (next) Object.assign(collection, next);
  return changes;
}

module.exports = function* prepareUpdate(collection, states, paths, preEvaluated) {
  const groups = yield* collection.groupByPath(states, paths, preEvaluated);
  if (preEvaluated) return yield* planWorkerUpdate(collection, groups);
  if (!fitsOneTurn(collection, groups)) return yield* planLocalUpdate(collection, groups);
  return collection.replacePathsSync(groups);
};
