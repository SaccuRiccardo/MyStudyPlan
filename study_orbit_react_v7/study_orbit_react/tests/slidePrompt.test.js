import test from "node:test";
import assert from "node:assert/strict";
import { readSlideSelection, slidePrompt, slideText } from "../src/lib/slidePrompt.js";
import { openChatWindow } from "../src/lib/chatWindow.js";

test("selection requires both ends in this PDF and uses the selected page range", () => {
  const node = pageNumber => ({ parentElement: { closest: () => ({ dataset: { pageNumber } }) } });
  const startContainer = node("2"), endContainer = node("3");
  const viewer = { contains: node => node === startContainer || node === endContainer };
  const selection = {
    rangeCount: 1, toString: () => "  just this  ",
    getRangeAt: () => ({ startContainer, endContainer }),
  };
  assert.deepEqual(readSlideSelection(viewer, selection), { text: "just this", location: "pages 2–3" });
  selection.getRangeAt = () => ({ startContainer, endContainer: node("4") });
  assert.equal(readSlideSelection(viewer, selection), null);
  assert.equal(readSlideSelection(viewer, null), null);
});

test("extract only the requested page, preserving split words and line endings", async () => {
  const pdf = { async getPage(number) {
    assert.equal(number, 4);
    return { async getTextContent() {
      return { items: [{ str: "Grav" }, { str: "ity", hasEOL: true }, { type: "beginMarkedContent" }, { str: "A force" }] };
    } };
  } };
  assert.equal(await slideText(pdf, 4), "Gravity\nA force");
});

test("prompts include the chosen text or attachment reference, never both", () => {
  const options = { location: "page 3", question: " Why? ", text: "excerpt" };
  assert.equal(slidePrompt({ ...options, source: "selection" }), "Why?\n\nFrom page 3:\nexcerpt");
  assert.match(slidePrompt({ ...options, question: "", source: "page" }), /^Explain.*example\./);
  assert.equal(slidePrompt({ ...options, source: "pdf" }), "Why?\n\nFocus on page 3 of the attached PDF.");
  assert.equal(slidePrompt({ ...options, source: "image" }), "Why?\n\nThe attached image shows page 3 of my slides.");
});

test("chat window handles blocked popups and refocuses a conversation without navigating again", () => {
  const url = "https://example.test/";
  const host = { outerWidth: 1200, outerHeight: 900, screenX: 0, screenY: 0, open: () => null };
  assert.equal(openChatWindow(url, host), false);
  let visits = 0, focused = 0;
  const link = { click() { visits++; } };
  const popup = { focus() { focused++; }, document: { createElement: () => link } };
  host.open = () => popup;
  assert.equal(openChatWindow(url, host), true);
  assert.equal(popup.opener, null);
  assert.equal(link.href, url);
  assert.equal(link.rel, "noreferrer");
  assert.equal(openChatWindow(url, host), true);
  assert.equal(visits, 1);
  assert.equal(focused, 1);
  popup.closed = true;
  host.open = () => null;
  assert.equal(openChatWindow(url, host), false);
});
