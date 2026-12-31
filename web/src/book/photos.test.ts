import assert from "node:assert/strict";
import { test } from "node:test";
import { photoTime, picturesOf } from "./photos";
import { hydrateCatalog, takeNewPhotos, type CatalogEntry } from "./stampBook";

const entry: CatalogEntry = { id: "ring-tide", category: "rings", name: "Tide" };

test("photos replace the drawn pictures, with one drawn picture kept at the end", () => {
  assert.deepEqual(picturesOf("/library/a/b", 2), { previews: ["/library/a/b/preview_0.png", "/library/a/b/preview_1.png"], thumb: "/library/a/b/thumb.webp" });
  assert.deepEqual(picturesOf("/library/a/b", 4, [2, 7]), {
    previews: ["/library/a/b/photo_0.webp?v=7", "/library/a/b/photo_1.webp?v=7", "/library/a/b/preview_0.png"],
    cover: "/library/a/b/photo_0.webp?v=7",
    thumb: "/library/a/b/photo_thumb.webp?v=7",
  });
});

test("photos made while the page is open are taken over once", () => {
  const { stamps } = hydrateCatalog({ categories: ["rings"], stamps: [entry] });
  assert.equal(stamps[0].thumb, "/library/rings/ring-tide/thumb.webp");
  assert.equal(takeNewPhotos(stamps, [entry]), false);
  const now = [{ ...entry, photos: [3, 9] as [number, number] }];
  assert.equal(takeNewPhotos(stamps, now), true);
  assert.equal(stamps[0].previews[0], "/library/rings/ring-tide/photo_0.webp?v=9");
  assert.equal(takeNewPhotos(stamps, now), false);
});

test("the time is said in minutes", () => {
  assert.equal(photoTime(1), "about 2 minutes");
  assert.equal(photoTime(45), "about 10 minutes");
});
