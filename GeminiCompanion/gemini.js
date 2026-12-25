// Restrict insertion to a visible Gemini composer. Never press Send or replace a draft.
function composer() {
  const candidates = document.querySelectorAll(
    'rich-textarea .ql-editor[contenteditable="true"], rich-textarea [role="textbox"][contenteditable="true"], rich-textarea textarea, .ql-editor.textarea[contenteditable="true"], [data-placeholder][contenteditable="true"][role="textbox"]'
  );
  return [...candidates].find(field => field.getClientRects().length && !field.disabled && !field.readOnly);
}

function insert(field, text) {
  const value = () => field.value ?? field.innerText;
  if (value().trim() || field.querySelector("img,video,[contenteditable=false]")) return "occupied";
  field.focus();
  if (field.isContentEditable) {
    const range = document.createRange();
    range.selectNodeContents(field);
    range.collapse(true);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }
  // Native editing emits an input event for Gemini's rich text editor.
  const inserted = document.execCommand("insertText", false, text);
  if (!inserted && !value().trim() && field.isContentEditable) {
    // Let rich-text editors handle a paste using only the supplied prompt.
    const data = new DataTransfer();
    data.setData("text/plain", text);
    field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
  }
  const normalize = str => str.trim().replace(/\s+/g, " ");
  return normalize(value()) === normalize(text) ? "filled" : "check";
}

browser.runtime.onMessage.addListener(message => {
  if (message.type === "orbit-ready") return Promise.resolve(!!composer());
  if (message.type !== "orbit-fill") return;
  const field = composer();
  return Promise.resolve(field ? insert(field, message.text) : "unavailable");
});
