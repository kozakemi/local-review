import { afterEach, expect, test, vi } from "vitest";
import type { MouseEvent } from "react";
import { definitionClick } from "./definitionClick";

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
  Reflect.deleteProperty(document, "caretRangeFromPoint");
});

test.each(["sensor_init", "Sensor_t", "GPIO_PIN_1"])("Ctrl+click %s uses source columns", symbol => {
  const postMessage = vi.fn();
  vi.stubGlobal("parent", { postMessage });
  history.replaceState(null, "", "/?vscode");
  const cell = document.createElement("td");
  const prefix = "\t/*中文😀*/ ";
  cell.innerHTML = '<span class="sign">+</span><span>' + prefix + '</span><span>' + symbol + '</span>';
  const range = document.createRange();
  range.setStart(cell.lastChild!.firstChild!, 2);
  document.caretRangeFromPoint = () => range;
  const click = definitionClick("repo", "main.c", 9, prefix + symbol)!;
  const event = { ctrlKey: true, button: 0, currentTarget: cell, preventDefault() {} } as MouseEvent<HTMLTableCellElement>;
  click({ ...event, ctrlKey: false });
  expect(postMessage).not.toHaveBeenCalled();
  click(event);
  expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ column: prefix.length, line: 9 }), "*");
  definitionClick("repo", "main.c", undefined, symbol)!(event);
  expect(postMessage).toHaveBeenLastCalledWith({ type: "oldSide" }, "*");
});
