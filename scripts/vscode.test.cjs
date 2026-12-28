const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");

test("extension opens definitions and rejects a changed line", async () => {
  const root = path.resolve(__dirname, "..");
  const file = path.join(root, "vscode/extension.js");
  const source = fs.readFileSync(file, "utf8");
  const calls = [];
  const vscode = {
    Uri: { file: value => value },
    Position: class { constructor(line, character) { Object.assign(this, { line, character }); } },
    ViewColumn: { Beside: 2 },
    workspace: {
      openTextDocument: uri => ({ uri, lineCount: 1, lineAt: () => ({ text: "sensor_init();" }) }),
      asRelativePath: value => value
    },
    commands: {
      executeCommand(name, uri, position) {
        calls.push([name, position.line, position.character]);
        return [{ targetUri: uri, targetSelectionRange: { start: position } }];
      }
    },
    window: {
      showTextDocument: () => calls.push("open"),
      showWarningMessage: () => calls.push("warning")
    }
  };
  const navigate = vm.runInNewContext(source + "\nnavigate", {
    exports: {}, require: id => id === "vscode" ? vscode : require(id)
  });
  const click = { type: "definition", repo: path.basename(root), path: "main.go",
    line: 1, column: 0, content: "sensor_init();" };
  await navigate(root, click);
  await navigate(root, { ...click, content: "sensor_stop();" });
  assert.deepEqual(calls, [["vscode.executeDefinitionProvider", 0, 0], "open", "warning"]);
});
