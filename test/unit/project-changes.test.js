const { it } = require("node:test");
const assert = require("node:assert/strict");
const ColorProject = require("../../lib/color-project");
const VariablesCollection = require("../../lib/variables-collection");

function projectWithPaths(paths) {
  return Object.assign(Object.create(ColorProject.prototype), {
    initialized: true,
    paths,
    emitter: { emit() {} },
    loadVariablesForPaths: async (current) => current,
    updateVariablesCollection: (result) => result,
  });
}

it("keeps surviving paths in order and appends recreated and new paths once", async () => {
  const project = projectWithPaths(["old", "keep", "remove", "other"]);
  const removed = ["remove", "old"];
  const dirtied = ["other", "old", "new", "new"];
  project.loadPaths = async () => {
    project.pathsAbortController = new AbortController();
    return { dirtied, removed };
  };
  project.deleteVariablesForPaths = (paths) => assert.deepEqual(paths, removed);
  await project.updatePaths();
  assert.deepEqual(project.getPaths(), ["keep", "other", "old", "new"]);
});

it("rebases a queued scan after a removal without changing its original request", async () => {
  const project = projectWithPaths(["one", "two", "three"]);
  const request = project.paths;
  const scans = [];
  const result = await project.scanAndUpdateVariables(request, {
    load: async (paths) => {
      scans.push(paths);
      if (scans.length === 1) {
        project.paths = ["three", "two", "new"];
        project.invalidateVariables();
      }
      return paths;
    },
  });
  assert.deepEqual(scans, [
    ["one", "two", "three"],
    ["two", "three"],
  ]);
  assert.notEqual(scans[0], request);
  assert.deepEqual(result, ["two", "three"]);
  assert.deepEqual(await project.reloadVariablesForPaths(["one", "two"]), []);
});

it("scans a full path list without searching the same array once per path", async () => {
  const paths = Array.from({ length: 1000 }, (_, index) => `styles/${index}.css`);
  const expected = paths.slice();
  paths.includes = () => assert.fail("linear search over the project for a batch");
  const project = projectWithPaths(paths);
  assert.deepEqual(await project.reloadVariablesForPaths(paths), expected);
  assert.deepEqual(await project.reloadVariablesForPaths(expected), expected);
});

function emptyCollection() {
  const collection = Object.create(VariablesCollection.prototype);
  collection.reset();
  collection.updateDependencies = (changes) => changes;
  collection.emitChangeEvent = (changes) => changes;
  return collection;
}

it("preserves bucket order and removes each declaration only once for repeated paths", () => {
  const collection = emptyCollection();
  const a = { name: "red", path: "a.css" };
  const b = { name: "blue", path: "b.css" };
  const c = { name: "green", path: "a.css" };
  for (const variable of [a, b, c]) collection.registerVariable(variable);
  const variables = collection.getVariablesForPaths(["a.css", "missing.css", "b.css", "a.css"]);
  assert.deepEqual(variables, [a, c, b, a, c]);
  assert.deepEqual(collection.removeMany(variables, true).destroyed, [a, c, b]);
  assert.deepEqual(collection.getVariables(), []);
});

it("removes duplicate names in bulk without dropping another root's definitions", () => {
  const collection = emptyCollection();
  const keep = { name: "shade", path: "other/keep.css" };
  const first = { name: "shade", path: "project/first.css" };
  const second = { name: "shade", path: "project/second.css" };
  for (const variable of [first, keep, second]) collection.registerVariable(variable);
  const names = collection.variableNames;
  const result = collection.deleteVariablesForPaths([second.path, first.path, first.path]);
  assert.deepEqual(result.destroyed, [second, first]);
  assert.deepEqual(names, ["shade"]);
  assert.equal(collection.variableNameCounts.get("shade"), 1);
  assert.equal(collection.getVariableByName("shade"), keep);
  assert.deepEqual(collection.getVariablesForPath(first.path), []);
});

it("keeps a moved declaration's identity when the next edit changes its length", () => {
  const collection = emptyCollection();
  const declaration = {
    name: "spacing",
    value: "10px",
    line: 1,
    range: [8, 23],
    path: "layout.styl",
  };
  collection.add({ ...declaration });
  const first = collection.getVariableByName("spacing");

  collection.add({ ...declaration, line: 6, range: [58, 73] });
  assert.equal(first.line, 6);
  collection.add({ ...declaration, line: 6, range: [58, 74], value: "120px" });
  assert.equal(collection.getVariableByName("spacing"), first);
  assert.equal(first.value, "120px");
  assert.equal(collection.length, 1);
});

it("indexes aliases with ordinary method names and retires empty path buckets", async () => {
  const collection = emptyCollection();
  const file = "palette.styl";
  const entries = ["constructor", "toString"].flatMap((key, i) => [
    { name: key, value: "3px", path: file, line: 2 * i, range: [20 * i, 20 * i + 8] },
    {
      name: "accent" + i,
      value: key,
      path: file,
      line: 2 * i + 1,
      range: [20 * i + 9, 20 * i + 18],
    },
  ]);
  await collection.updateCollectionAsync(entries, [file], { preEvaluated: true });
  assert.deepEqual(collection.dependencyGraph, { constructor: ["accent0"], toString: ["accent1"] });
  await collection.updateCollectionAsync([], [file], { preEvaluated: true });
  assert.equal(collection.variablesByPathAndName.size, 0);
  assert.deepEqual(Object.keys(collection.variablesByPath), []);
  assert.deepEqual(collection.dependencyGraph, {});
});

it("preserves precedence and a single alias across a large partial removal", async () => {
  const collection = emptyCollection();
  const base = { name: "accent", value: "1px", path: "theme.styl", line: 1, range: [0, 12] };
  const aliases = Array.from({ length: 500 }, (_, i) => ({
    name: "tone",
    value: "accent",
    path: "file-" + i + ".styl",
    line: 1,
    range: [1, 14],
  }));
  const entries = [base, ...aliases];
  await collection.updateCollectionAsync(entries, undefined, { preEvaluated: true });
  const survivors = collection.getVariablesForPaths([aliases[9].path, aliases[118].path]);
  collection.deleteVariablesForPaths(
    aliases.filter((_, i) => i !== 9 && i !== 118).map((v) => v.path),
  );
  assert.deepEqual(collection.getVariables().slice(1), survivors);
  assert.equal(collection.getVariableByName("tone"), survivors[1]);
  assert.equal(collection.variablesByPathAndName.size, 3);
  assert.deepEqual(collection.dependencyGraph.accent, ["tone"]);
  collection.deleteVariablesForPaths(survivors.map((v) => v.path));
  assert.deepEqual(collection.dependencyGraph, {});
  assert.deepEqual(collection.variableNames, ["accent"]);
});
