import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findHotkey, hotkeyGroups, isTyping, type Hotkey } from "./hotkeys";

const noop = () => {};
const bindings: Hotkey[] = [
  { group: "Camera", keys: ["A"], match: ["a"], label: "Rotate left", run: noop },
  { group: "Camera", keys: ["R", "Home"], match: ["r", "Home"], label: "Reset", run: noop },
  { group: "Look", keys: ["?"], match: ["?"], label: "Help", run: noop },
];
const press = (key: string, mods: Partial<KeyboardEvent> = {}) => ({ key, ctrlKey: false, altKey: false, metaKey: false, ...mods });

describe("hotkeys", () => {
  it("matches letters in either case and named keys", () => {
    assert.equal(findHotkey(bindings, press("A"))?.label, "Rotate left");
    assert.equal(findHotkey(bindings, press("a"))?.label, "Rotate left");
    assert.equal(findHotkey(bindings, press("Home"))?.label, "Reset");
    assert.equal(findHotkey(bindings, press("?"))?.label, "Help");
  });

  it("leaves Ctrl, Alt and Meta combinations to the browser", () => {
    assert.equal(findHotkey(bindings, press("r", { ctrlKey: true })), null);
    assert.equal(findHotkey(bindings, press("a", { metaKey: true })), null);
  });

  it("works on a slider but for the keys that move it, and not in a text field", () => {
    const input = (type: string) => ({ tagName: "INPUT", type }) as unknown as EventTarget;
    assert.equal(isTyping(input("range"), "p"), false);
    assert.equal(isTyping(input("range"), "ArrowLeft"), true);
    assert.equal(isTyping(input("search"), "p"), true);
    assert.equal(isTyping(input("checkbox"), "p"), false);
  });

  it("groups bindings for the help panel in order", () => {
    assert.deepEqual(hotkeyGroups(bindings).map((g) => [g.group, g.rows.length]), [["Camera", 2], ["Look", 1]]);
  });
});
