const vscode = require("vscode");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");

async function navigate(root, message) {
  if (message?.type === "oldSide") {
    return vscode.window.showInformationMessage("请在 Diff 新版一侧跳转定义。");
  }
  const { repo, path: file, line, column, content } = message || {};
  if (message?.type !== "definition" || typeof repo !== "string" ||
      typeof file !== "string" || typeof content !== "string" ||
      !Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(column) ||
      column < 0 || column >= content.length || /[\\/:]/.test(repo) ||
      repo === ".." || !repo || file.includes(":")) return;

  const base = fs.existsSync(path.join(root, ".git")) ? root : path.join(root, repo);
  const target = await fs.promises.realpath(path.resolve(base, file));
  const relative = path.relative(await fs.promises.realpath(root), target);
  if (relative.split(path.sep)[0] === ".." || path.isAbsolute(relative)) return;
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(target));
  if (line > doc.lineCount || doc.lineAt(line - 1).text !== content) {
    return vscode.window.showWarningMessage("审查行与工作区源码不一致，请切换到对应版本并刷新。");
  }
  const position = new vscode.Position(line - 1, column);
  const results = await vscode.commands.executeCommand(
    "vscode.executeDefinitionProvider", doc.uri, position);
  if (!results?.length) {
    return vscode.window.showInformationMessage("未找到定义，请检查语言扩展和项目索引（如 clangd）。");
  }
  const choices = results.map(item => {
    const uri = item.targetUri || item.uri;
    const range = item.targetSelectionRange || item.targetRange || item.range;
    return { uri, range, label: vscode.workspace.asRelativePath(uri) + ":" + (range.start.line + 1) };
  });
  const choice = choices.length === 1 ? choices[0] :
    await vscode.window.showQuickPick(choices, { placeHolder: "选择定义" });
  if (choice) await vscode.window.showTextDocument(choice.uri, {
    selection: choice.range, viewColumn: vscode.ViewColumn.Beside, preview: true
  });
}

function page(origin) {
  const nonce = randomBytes(18).toString("hex");
  return `<!doctype html><html><head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin}; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'">
    <style nonce="${nonce}">body{padding:0;margin:0}iframe{display:block;border:0;width:100vw;height:100vh}</style>
    </head><body>
    <iframe src="${origin}/?vscode" allow="clipboard-write"></iframe>
    <script nonce="${nonce}">
      const api = acquireVsCodeApi();
      const frame = document.querySelector("iframe");
      window.addEventListener("message", e => {
        if (e.origin === "${origin}" && e.source === frame.contentWindow)
          api.postMessage(e.data);
      });
    </script></body></html>`;
}

exports.activate = context => {
  const panels = new Map();
  context.subscriptions.push(vscode.commands.registerCommand("localReview.open", async () => {
    const folders = vscode.workspace.workspaceFolders || [];
    const folder = folders.length > 1 ? await vscode.window.showWorkspaceFolderPick() : folders[0];
    if (!folder && folders.length) return;
    if (folder?.uri.scheme !== "file" || !vscode.workspace.isTrusted)
      return vscode.window.showWarningMessage("请先打开受信任的本地 Git 工作区。");
    const root = folder.uri.fsPath;
    if (panels.has(root)) return panels.get(root).reveal();
    const panel = vscode.window.createWebviewPanel("localReview", "Local Review · " + folder.name,
      vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [] });
    panels.set(root, panel);
    panel.webview.html = "<p>正在启动 Local Review…</p>";
    const child = spawn(context.asAbsolutePath("bin/local-review.exe"),
      ["-root", root, "-port", "0", "-no-open", "-retention-days", "0"],
      { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    const fail = reason => {
      if (!panels.has(root) || panels.get(root) !== panel) return;
      panel.dispose();
      vscode.window.showErrorMessage("Local Review 服务异常退出 " + reason);
    };
    let log = "";
    let ready = false;
    child.stderr.setEncoding("utf8").on("data", chunk => {
      log = (log + chunk).slice(-4096);
      const match = log.match(/listening on (http:\/\/127\.0\.0\.1:\d+)\r?\n/);
      if (match && !ready) {
        ready = true;
        panel.webview.html = page(match[1]);
      }
    });
    child.on("error", err => fail(err.message));
    child.on("close", code => fail(log || String(code)));
    panel.webview.onDidReceiveMessage(message =>
      navigate(root, message).catch(err => vscode.window.showWarningMessage("跳转失败 " + err.message)));
    panel.onDidDispose(() => {
      panels.delete(root);
      child.kill();
    });
  }), { dispose() { for (const panel of panels.values()) panel.dispose(); } });
};
