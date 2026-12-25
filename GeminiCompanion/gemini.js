// Restrict insertion to the selected chat composer. Never press Send or replace a draft.
const chatGptEditors = [
  '#prompt-textarea[contenteditable]',
  'form .ProseMirror[contenteditable]',
  '[data-testid="composer-text-input"][contenteditable]',
  'textarea#prompt-textarea',
  'textarea[name="prompt-textarea"]',
];

function composer(provider) {
  const host = location.hostname;
  if ((provider === "ChatGPT" && host !== "chatgpt.com") || (provider === "Gemini" && host !== "gemini.google.com")) return;
  const candidates = document.querySelectorAll(
    provider === "ChatGPT" ? chatGptEditors.join(",") :
    'rich-textarea .ql-editor[contenteditable="true"], rich-textarea [role="textbox"][contenteditable="true"], rich-textarea textarea, .ql-editor.textarea[contenteditable="true"], [data-placeholder][contenteditable="true"][role="textbox"]'
  );
  return [...candidates].find(field => field.getClientRects().length && !field.disabled && !field.readOnly && field.contentEditable !== "false");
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

// ProseMirror handles paste through its editor model. React-controlled textareas
// need the native setter plus an input event to update their backing state.
async function fillChatGpt(field, text) {
  const read = () => (field.value ?? field.innerText).trim();
  if (read() || field.querySelector("img,video,[contenteditable=false]")) return "occupied";
  field.focus();
  if (field.tagName === "TEXTAREA") {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    setter.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  } else {
    document.getSelection().collapse(field, 0);
    try {
      const transfer = new DataTransfer();
      transfer.setData("text/plain", text);
      field.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
    } catch { /* Some Safari versions restrict synthetic clipboard events. */ }
    if (!read()) document.execCommand("insertText", false, text);
  }
  // Check again after the page has had a chance to hydrate or replace the field.
  await new Promise(resolve => setTimeout(resolve, 200));
  const current = composer("ChatGPT");
  const normalize = value => value.trim().replace(/\s+/g, " ");
  return current && normalize(current.value ?? current.innerText) === normalize(text) ? "filled" : "check";
}

browser.runtime.onMessage.addListener(message => {
  if (message.type === "orbit-ready") return Promise.resolve(!!composer(message.provider));
  if (message.type !== "orbit-fill") return;
  const field = composer(message.provider);
  if (!field) return Promise.resolve("unavailable");
  if (message.provider === "ChatGPT") return fillChatGpt(field, message.text);
  return Promise.resolve(insert(field, message.text));
});
