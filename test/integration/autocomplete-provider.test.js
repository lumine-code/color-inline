const { describe, beforeEach, it } = require("node:test");
const assert = require("node:assert/strict");
const typeText = (editor, text) =>
  editor.dispatchTextInput({ kind: "insert", text }, () => editor.insertText(text));

const path = require("path");
const AUTOCOMPLETE_PATH = path.join(__dirname, "../../..", "autocomplete");

// A request can publish several partial lists before its final list is ready.
async function waitForCurrentColorRequest(manager, editor, colors) {
  let request, completion;
  await conditionPromise(() => {
    const current = manager.getSuggestionsFromProviders.mock.calls.at(-1);
    if (
      current?.arguments[0]?.editor !== editor ||
      !current.arguments[0].bufferPosition.isEqual(editor.getCursorBufferPosition()) ||
      typeof current.result?.then !== "function"
    )
      return false;
    if (current !== request) {
      request = current;
      const observed = (completion = { settled: false });
      Promise.resolve(request.result).then(
        () => (observed.settled = true),
        (error) => {
          observed.error = error;
          observed.rejected = true;
          observed.settled = true;
        },
      );
    }
    if (completion.rejected) throw completion.error;
    return completion.settled;
  });
  await request.result;
  assert.equal(manager.getSuggestionsFromProviders.mock.calls.at(-1), request);
  assert.equal(manager.editor, editor);
  assert.equal(manager.suggestionContext.isCurrent(), true);
  const colorRequest = colors.autocompleteProviderValue.getSuggestions.mock.calls.at(-1);
  assert.equal(colorRequest?.arguments[0]?.editor, editor);
  assert.deepEqual(colorRequest?.arguments[0]?.bufferPosition, editor.getCursorBufferPosition());
  if (Array.isArray(colorRequest?.result) && colorRequest.result.length) {
    assert.equal(
      manager.suggestionList.items.some((item) => item.provider === colors.autocompleteProvider),
      true,
    );
  }
}

describe("autocomplete provider for CSS-like files", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let [editor, editorView, colors, autocompleteMain, autocompleteManager, testContent, project] =
    Array.from([]);

  beforeEach(async function (testContext) {
    {
      testContent = document.body.querySelector("#test-content");

      lumine.config.set("color-inline.autocompleteScopes", ["*"]);
      lumine.config.set("color-inline.sourceNames", ["**/*.styl", "**/*.less"]);
      // The only `@`-prefixed variables in the fixtures are in a LESS file
      // under a `vendor` directory, which the default ignores -- that fixture
      // is what the ignore specs are about. Nothing here is testing the
      // ignores, so they are turned off rather than worked around.
      lumine.config.set("color-inline.ignoredNames", []);

      // Set to live completion
      lumine.config.set("autocomplete.enableAutoActivation", true);
      lumine.config.set("autocomplete.autoActivationDelay", 100);
      const workspaceElement = lumine.views.getView(lumine.workspace);

      testContent.appendChild(workspaceElement);
    }

    await lumine.packages
      .activatePackage(AUTOCOMPLETE_PATH)
      .then((pkg) => (autocompleteMain = pkg.mainModule));

    await lumine.packages.activatePackage("color-inline").then((pkg) => (colors = pkg.mainModule));

    testContext.mock.method(autocompleteMain, "consumeAutocomplete");
    testContext.mock.method(colors, "provideAutocomplete");

    await lumine.workspace.open("sample.styl").then(function (e) {
      editor = e;
      editor.setText("");
      return (editorView = lumine.views.getView(editor));
    });

    project = colors.getProject();
    await project.initialize();

    ({ autocompleteManager } = autocompleteMain);
    testContext.mock.method(autocompleteManager, "findSuggestions");
    testContext.mock.method(autocompleteManager, "getSuggestionsFromProviders");
    testContext.mock.method(colors.autocompleteProviderValue, "getSuggestions");
    testContext.mock.method(autocompleteManager, "displaySuggestions");
  });

  describe("writing the name of a color", function () {
    it("returns suggestions for the matching colors", async function () {
      assert.ok(!(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement));

      editor.moveToBottom();
      editor.insertText("border: 1px solid ");
      editor.moveToBottom();
      typeText(editor, "b");
      typeText(editor, "a");

      await waitForCurrentColorRequest(autocompleteManager, editor, colors);

      await conditionPromise(
        () => editorView.querySelector("autocomplete-suggestion-list li") != null,
      );

      {
        const popup = editorView.querySelector("autocomplete-suggestion-list");
        assert.ok(popup instanceof HTMLElement);
        assert.deepEqual(popup.querySelector("span.word").textContent, "base-color");

        const preview = popup.querySelector(".color-suggestion-preview");
        assert.ok(preview instanceof HTMLElement);
        assert.deepEqual(preview.style.background, "rgb(255, 255, 255)");
      }
    });

    it("replaces the prefix even when it contains a @", async function (testContext) {
      const provider = colors.autocompleteProviderValue;
      const providerRequests = provider?.getSuggestions;
      const requests = autocompleteManager.getSuggestionsFromProviders;
      const displayCalls = autocompleteManager.displaySuggestions.mock;
      const findCalls = autocompleteManager.findSuggestions.mock;
      const snapshots = [];
      let stage = "typing";
      const snapshot = (label) => {
        const preparation = autocompleteManager.completionPreparation;
        snapshots.push({
          label,
          at: performance.now(),
          text: editor.getText(),
          cursor: editor.getCursorBufferPosition().toArray(),
          managerHasEditor: autocompleteManager.editor === editor,
          workspaceHasEditor: lumine.workspace.getActiveTextEditor() === editor,
          focusedEditor: document.activeElement?.closest("lumine-text-editor") === editorView,
          focusedTag: document.activeElement?.tagName,
          connected: editorView.isConnected,
          documentFocused: document.hasFocus(),
          mode: editor.getBuffer().getLanguageMode().constructor.name,
          grammar: editor.getGrammar().scopeName,
          displayCalls: displayCalls.callCount(),
          findCalls: findCalls.callCount(),
          generation: autocompleteManager.suggestionGeneration,
          bufferGeneration: autocompleteManager.bufferChangeGeneration,
          shouldDisplay: autocompleteManager.shouldDisplaySuggestions,
          delayPending: autocompleteManager.delayTimeout != null,
          hidePending: autocompleteManager.hideTimeout != null,
          requestPending: autocompleteManager.currentSuggestionsPromise != null,
          contextCurrent: autocompleteManager.suggestionContext?.isCurrent?.(),
          coldInput: Boolean(autocompleteManager.coldBufferInput),
          preparation: preparation && {
            index: preparation.index,
            ready: Boolean(preparation.value),
            pending: Boolean(preparation.promise),
            urgent: preparation.urgent,
          },
          popupItems: editorView.querySelectorAll("autocomplete-suggestion-list li").length,
        });
      };
      try {
        snapshot("before typing");
        assert.ok(
          !(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement),
        );

        editor.moveToBottom();
        typeText(editor, "@");
        typeText(editor, "b");
        typeText(editor, "a");

        snapshot("after typing");
        stage = "current completion request published";
        await waitForCurrentColorRequest(autocompleteManager, editor, colors);

        stage = "popup items";
        await conditionPromise(
          () => editorView.querySelector("autocomplete-suggestion-list li") != null,
        );

        stage = "confirm";
        {
          const selected = autocompleteManager.suggestionList.items[0];
          assert.equal(selected.provider, colors.autocompleteProvider);
          const confirmation = testContext.mock.method(autocompleteManager, "confirm");
          lumine.commands.dispatch(editorView, "autocomplete:confirm");
          assert.equal(confirmation.mock.callCount(), 1);
          await confirmation.mock.calls.at(-1).result;
          assert.equal(editor.getText(), selected.text);
          assert.ok(!editor.getText().includes("@@"));
        }
      } catch (error) {
        try {
          snapshot("failure");
          const options = (request) => ({
            prefix: request?.prefix,
            position: request?.bufferPosition?.toArray(),
            scopes: request?.scopeDescriptor?.scopes,
          });
          console.error(
            "COLOR_INLINE_AT_PREFIX_DIAGNOSTIC " +
              JSON.stringify({
                stage,
                snapshots,
                providerObserved: Boolean(providerRequests),
                providerGenerationUnchanged: colors.autocompleteProviderValue === provider,
                requests: requests.mock.calls
                  .map((call) => call.arguments)
                  .map(([request]) => options(request)),
                providerRequests: providerRequests?.mock.calls.map((call) => ({
                  ...options(call.arguments[0]),
                  returned: Array.isArray(call.result)
                    ? call.result.map((suggestion) => suggestion.text)
                    : typeof call.result,
                })),
                displays: displayCalls.calls.map(({ arguments: [suggestions, request] }) => ({
                  ...options(request),
                  suggestions: suggestions.map((suggestion) => suggestion.text),
                })),
              }),
          );
        } catch (diagnosticError) {
          console.error("COLOR_INLINE_AT_PREFIX_DIAGNOSTIC_ERROR " + String(diagnosticError));
        }
        throw error;
      }
    });

    it("replaces the prefix even when it contains a $", async function () {
      assert.ok(!(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement));

      editor.moveToBottom();
      typeText(editor, "$");
      typeText(editor, "o");
      typeText(editor, "t");

      await waitForCurrentColorRequest(autocompleteManager, editor, colors);

      await conditionPromise(
        () => editorView.querySelector("autocomplete-suggestion-list li") != null,
      );

      lumine.commands.dispatch(editorView, "autocomplete:confirm");
      assert.ok(editor.getText().includes("$other-color"));
      assert.ok(!editor.getText().includes("$$"));
    });

    return describe("when the extendAutocompleteToColorValue setting is enabled", function () {
      beforeEach(async () =>
        lumine.config.set("color-inline.extendAutocompleteToColorValue", true),
      );

      describe("with an opaque color", () =>
        it("displays the color hexadecimal code in the completion item", async function () {
          assert.ok(
            !(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement),
          );

          editor.moveToBottom();
          typeText(editor, "b");
          typeText(editor, "a");
          typeText(editor, "s");

          await waitForCurrentColorRequest(autocompleteManager, editor, colors);

          await conditionPromise(
            () => editorView.querySelector("autocomplete-suggestion-list li") != null,
          );

          {
            const popup = editorView.querySelector("autocomplete-suggestion-list");
            assert.ok(popup instanceof HTMLElement);
            assert.deepEqual(popup.querySelector("span.word").textContent, "base-color");

            assert.ok(popup.querySelector("span.right-label").textContent.includes("#ffffff"));
          }
        }));

      describe("when the autocompleteSuggestionsFromValue setting is enabled", function () {
        beforeEach(async () =>
          lumine.config.set("color-inline.autocompleteSuggestionsFromValue", true),
        );

        it("suggests color variables from hexadecimal values", async function () {
          assert.ok(
            !(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement),
          );

          editor.moveToBottom();
          typeText(editor, "#");
          typeText(editor, "f");
          typeText(editor, "f");

          await waitForCurrentColorRequest(autocompleteManager, editor, colors);

          await conditionPromise(
            () => editorView.querySelector("autocomplete-suggestion-list li") != null,
          );

          {
            const popup = editorView.querySelector("autocomplete-suggestion-list");
            assert.ok(popup instanceof HTMLElement);
            assert.deepEqual(popup.querySelector("span.word").textContent, "var1");

            assert.ok(popup.querySelector("span.right-label").textContent.includes("#ffffff"));
          }
        });

        it("suggests color variables from hexadecimal values when in a CSS expression", async function () {
          assert.ok(
            !(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement),
          );

          editor.moveToBottom();
          editor.insertText("border: 1px solid ");
          editor.moveToBottom();
          typeText(editor, "#");
          typeText(editor, "f");
          typeText(editor, "f");

          await waitForCurrentColorRequest(autocompleteManager, editor, colors);

          await conditionPromise(
            () => editorView.querySelector("autocomplete-suggestion-list li") != null,
          );

          {
            const popup = editorView.querySelector("autocomplete-suggestion-list");
            assert.ok(popup instanceof HTMLElement);
            assert.deepEqual(popup.querySelector("span.word").textContent, "var1");

            assert.ok(popup.querySelector("span.right-label").textContent.includes("#ffffff"));
          }
        });

        it("suggests color variables from rgb values", async function () {
          assert.ok(
            !(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement),
          );

          editor.moveToBottom();
          editor.insertText("border: 1px solid ");
          editor.moveToBottom();
          typeText(editor, "r");
          typeText(editor, "g");
          typeText(editor, "b");
          typeText(editor, "(");
          typeText(editor, "2");
          typeText(editor, "5");
          typeText(editor, "5");
          typeText(editor, ",");
          typeText(editor, " ");

          await waitForCurrentColorRequest(autocompleteManager, editor, colors);

          await conditionPromise(
            () => editorView.querySelector("autocomplete-suggestion-list li") != null,
          );

          {
            const popup = editorView.querySelector("autocomplete-suggestion-list");
            assert.ok(popup instanceof HTMLElement);
            assert.deepEqual(popup.querySelector("span.word").textContent, "var1");

            assert.ok(popup.querySelector("span.right-label").textContent.includes("#ffffff"));
          }
        });

        return describe("and when extendAutocompleteToVariables is true", function () {
          beforeEach(async () =>
            lumine.config.set("color-inline.extendAutocompleteToVariables", true),
          );

          return it("returns suggestions for the matching variable value", async function () {
            assert.ok(
              !(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement),
            );

            editor.moveToBottom();
            editor.insertText("border: ");
            editor.moveToBottom();
            typeText(editor, "6");
            typeText(editor, "p");
            typeText(editor, "x");
            typeText(editor, " ");

            await waitForCurrentColorRequest(autocompleteManager, editor, colors);

            await conditionPromise(
              () => editorView.querySelector("autocomplete-suggestion-list li") != null,
            );

            {
              const popup = editorView.querySelector("autocomplete-suggestion-list");
              assert.ok(popup instanceof HTMLElement);
              assert.deepEqual(popup.querySelector("span.word").textContent, "button-padding");

              assert.deepEqual(popup.querySelector("span.right-label").textContent, "6px 8px");
            }
          });
        });
      });

      return describe("with a transparent color", () =>
        it("displays the color hexadecimal code in the completion item", async function () {
          assert.ok(
            !(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement),
          );

          editor.moveToBottom();
          typeText(editor, "$");
          typeText(editor, "o");
          typeText(editor, "t");

          await waitForCurrentColorRequest(autocompleteManager, editor, colors);

          await conditionPromise(
            () => editorView.querySelector("autocomplete-suggestion-list li") != null,
          );

          {
            const popup = editorView.querySelector("autocomplete-suggestion-list");
            assert.ok(popup instanceof HTMLElement);
            assert.deepEqual(popup.querySelector("span.word").textContent, "$other-color");

            assert.ok(
              popup.querySelector("span.right-label").textContent.includes("rgba(255,0,0,0.5)"),
            );
          }
        }));
    });
  });

  describe("writing the name of a non-color variable", () =>
    it("returns suggestions for the matching variable", async function () {
      lumine.config.set("color-inline.extendAutocompleteToVariables", false);
      assert.ok(!(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement));

      editor.moveToBottom();
      typeText(editor, "f");
      typeText(editor, "o");
      typeText(editor, "o");

      await waitForCurrentColorRequest(autocompleteManager, editor, colors);

      assert.ok(!(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement));
    }));

  return describe("when extendAutocompleteToVariables is true", function () {
    beforeEach(async () => lumine.config.set("color-inline.extendAutocompleteToVariables", true));

    return describe("writing the name of a non-color variable", () =>
      it("returns suggestions for the matching variable", async function () {
        assert.ok(
          !(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement),
        );

        editor.moveToBottom();
        typeText(editor, "b");
        typeText(editor, "u");
        typeText(editor, "t");
        typeText(editor, "t");
        typeText(editor, "o");
        typeText(editor, "n");
        typeText(editor, "-");
        typeText(editor, "p");

        await waitForCurrentColorRequest(autocompleteManager, editor, colors);

        await conditionPromise(
          () => editorView.querySelector("autocomplete-suggestion-list li") != null,
        );

        {
          const popup = editorView.querySelector("autocomplete-suggestion-list");
          assert.ok(popup instanceof HTMLElement);
          assert.deepEqual(popup.querySelector("span.word").textContent, "button-padding");

          assert.deepEqual(popup.querySelector("span.right-label").textContent, "6px 8px");
        }
      }));
  });
});

describe("autocomplete provider for Sass files", function () {
  // Processing fixtures use a real grammar; None deliberately disables this package.
  beforeEach(async () => {
    await lumine.packages.activatePackage("language-text");
  });

  let [editor, editorView, colors, autocompleteMain, autocompleteManager, testContent, project] =
    Array.from([]);

  return describe("for sass files", function () {
    beforeEach(async function (testContext) {
      {
        testContent = document.body.querySelector("#test-content");

        lumine.config.set("color-inline.autocompleteScopes", ["*"]);
        lumine.config.set("color-inline.sourceNames", ["**/*.sass", "**/*.scss"]);

        // Set to live completion
        lumine.config.set("autocomplete.enableAutoActivation", true);
        lumine.config.set("autocomplete.autoActivationDelay", 100);
        const workspaceElement = lumine.views.getView(lumine.workspace);

        testContent.appendChild(workspaceElement);
      }

      await lumine.packages
        .activatePackage(AUTOCOMPLETE_PATH)
        .then((pkg) => (autocompleteMain = pkg.mainModule));

      await lumine.packages
        .activatePackage("color-inline")
        .then((pkg) => (colors = pkg.mainModule));

      testContext.mock.method(autocompleteMain, "consumeAutocomplete");
      testContext.mock.method(colors, "provideAutocomplete");

      await lumine.workspace.open("sample.styl").then(function (e) {
        editor = e;
        return (editorView = lumine.views.getView(editor));
      });

      project = colors.getProject();
      await project.initialize();

      ({ autocompleteManager } = autocompleteMain);
      testContext.mock.method(autocompleteManager, "findSuggestions");
      testContext.mock.method(autocompleteManager, "getSuggestionsFromProviders");
      testContext.mock.method(colors.autocompleteProviderValue, "getSuggestions");
      testContext.mock.method(autocompleteManager, "displaySuggestions");
    });

    return it("does not display the alternate sass version", async function () {
      assert.ok(!(editorView.querySelector("autocomplete-suggestion-list") instanceof HTMLElement));

      editor.moveToBottom();
      typeText(editor, "$");
      typeText(editor, "b");
      typeText(editor, "a");

      await waitForCurrentColorRequest(autocompleteManager, editor, colors);

      await conditionPromise(
        () => editorView.querySelector("autocomplete-suggestion-list li") != null,
        "autocomplete lis",
      );

      {
        const lis = editorView.querySelectorAll("autocomplete-suggestion-list li");
        const hasAlternate = Array.prototype.some.call(
          lis,
          (li) => li.querySelector("span.word").textContent === "$base_color",
        );

        assert.ok(!hasAlternate);
      }
    });
  });
});
