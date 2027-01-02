import assert from "node:assert/strict";
import { test } from "node:test";
import { tidyTag } from "./tagEditor";

test("a typed tag is kept as lower case words with one space between them", () => {
  assert.equal(tidyTag("  Market_Stall! "), "market stall");
  assert.equal(tidyTag("crane-load"), "crane load");
  assert.equal(tidyTag("Château  2"), "château 2");
  assert.equal(tidyTag(" -- "), "");
});
