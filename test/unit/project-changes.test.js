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

it("preserves bucket order and removes each declaration only once for repeated paths", () => {
  const collection = Object.create(VariablesCollection.prototype);
  collection.reset();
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
  const collection = Object.create(VariablesCollection.prototype);
  collection.reset();
  collection.updateDependencies = (changes) => changes;
  collection.emitChangeEvent = (changes) => changes;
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
