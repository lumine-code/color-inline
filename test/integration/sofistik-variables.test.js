const { test, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

let editor;
afterEach(async () => {
  editor?.destroy();
  await lumine.packages.deactivatePackage("color-inline");
});

for (const [file, scope] of [
  ["loads.dat", "source.sofistik"],
  ["lfd.include", "source.sofistik.include.sofiload"],
]) {
  test(`keeps CADINP variables out of colour previews in ${file}`, async () => {
    await lumine.packages.activatePackage("language-sofistik");
    const main = (await lumine.packages.activatePackage("color-inline")).mainModule;
    const project = main.getProject();
    await project.initialize();
    editor = lumine.workspace.buildTextEditor();
    editor.getBuffer().setPath(path.join(lumine.getConfigDirPath(), file));
    const body = "copy 1 fact $$\n  #fac*(#mass(1)+#mass(2))\n! colour #fac\n";
    editor.setText(file.endsWith(".dat") ? `+prog sofiload\n${body}end\n` : body);
    const useGrammar = async (name) => {
      lumine.grammars.assignGrammar(editor.getBuffer(), lumine.grammars.grammarForScopeName(name));
      await editor.whenGrammarSettled();
    };
    await useGrammar(scope);
    const buffer = project.colorBufferForEditor(editor);
    await buffer.variablesAvailable();
    const view = lumine.views.getView(buffer);
    const previews = () => {
      view.update();
      return Object.values(view.decorationByMarkerId).map((decoration) =>
        decoration.getMarker().getBufferRange().start.toArray(),
      );
    };
    const commentRow = file.endsWith(".dat") ? 3 : 2;
    assert.deepEqual(previews(), [[commentRow, 9]]);

    await lumine.packages.activatePackage("language-css");
    await useGrammar("source.css");
    await buffer.variablesAvailable();
    assert.deepEqual(previews(), [
      [commentRow - 1, 2],
      [commentRow, 9],
    ]);

    await useGrammar(scope);
    await buffer.variablesAvailable();
    assert.deepEqual(previews(), [[commentRow, 9]]);
  });
}
