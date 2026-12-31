import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { bookLabel, labelled } from "../../bookLabel.server";

const PAGE = "<head><title>Stamp Book</title></head><body></body>";

function folder(git: "folder" | "file", config?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "book-"));
  if (git === "file") fs.writeFileSync(path.join(dir, ".git"), "gitdir: elsewhere");
  else fs.mkdirSync(path.join(dir, ".git"));
  if (config !== undefined) fs.writeFileSync(path.join(dir, "stamp.config.json"), config);
  return dir;
}

describe("the book's name and port", () => {
  it("come from stamp.config.json", () => {
    const label = bookLabel(folder("file", '{"viewer": {"name": "Private", "port": 5179, "color": "#112233"}}'));
    assert.deepEqual(label, { name: "Private", port: 5179, color: "#112233" });
  });

  it("leave a plain clone as it is", () => {
    const label = bookLabel(folder("folder"));
    assert.equal(label.name, null);
    assert.equal(label.port, null);
    assert.equal(labelled(PAGE, label), PAGE);
  });

  it("call a worktree by its folder", () => {
    const dir = folder("file", "{}");
    assert.equal(bookLabel(dir).name, `Work copy: ${path.basename(dir)}`);
  });

  it("pass over settings that make no sense", () => {
    assert.deepEqual(bookLabel(folder("folder", '{"viewer": {"name": 3, "port": "5179", "color": "red;"}}')).port, null);
    assert.match(bookLabel(folder("folder", '{"viewer": {"name": "A", "color": "red;"}}')).color, /^#[0-9a-f]{6}$/);
    assert.equal(bookLabel(folder("folder", "not json")).name, null);
  });

  it("show in the tab and on the page, with the name written safely", () => {
    const html = labelled(PAGE, { name: "Mine & <b>", port: null, color: "#112233" });
    assert.match(html, /<title>Mine &amp; &lt;b&gt; · Stamp Book<\/title>/);
    assert.match(html, /<div id="book-label" style="--label: #112233"><b>Mine &amp; &lt;b&gt;<\/b><\/div>/);
    assert.match(html, /rel="icon"/);
  });
});
