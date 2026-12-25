const providers = new Map([["Gemini", "https://gemini.google.com/app"], ["ChatGPT", "https://chatgpt.com/"]]);
// Keep only the companion tab ID in memory. Never choose an unrelated open chat.
const companionTabs = new Map();

async function getTarget(popup, url) {
  const companionId = companionTabs.get(url);
  if (!popup) return browser.tabs.create({ url });
  if (companionId != null) {
    const tab = await browser.tabs.get(companionId).catch(() => null);
    if (tab?.url?.startsWith(new URL(url).origin + "/")) {
      await browser.tabs.update(tab.id, { active: true });
      await browser.windows.update(tab.windowId, { focused: true });
      return tab;
    }
  }
  let win;
  try {
    win = await browser.windows.create({ type: "popup", url, width: 460, height: 680 });
  } catch {
    // Safari can restrict popup creation.
    return browser.tabs.create({ url });
  }
  const [tab] = win.tabs || await browser.tabs.query({ windowId: win.id, active: true });
  companionTabs.set(url, tab.id);
  return tab;
}

async function fill({ text, popup, provider }) {
  const tab = await getTarget(popup, providers.get(provider));
  // Wait for the content script before handing it the prompt, exactly once.
  let reachedChat = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    const ready = await browser.tabs.sendMessage(tab.id, { type: "orbit-ready", provider }).catch(() => undefined);
    if (typeof ready === "boolean") reachedChat = true;
    if (ready) return browser.tabs.sendMessage(tab.id, { type: "orbit-fill", provider, text });
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  return reachedChat ? "unavailable" : "noAccess";
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (!sender.tab || (sender.frameId != null && sender.frameId !== 0) || !(sender.url || sender.tab.url) ||
      !["http://127.0.0.1:5173", "http://localhost:5173"].includes(new URL(sender.url || sender.tab.url).origin) ||
      message?.type !== "orbit-draft" || !providers.has(message.provider) || typeof message.text !== "string" || !message.text.trim()) return;
  return fill(message).catch(() => "failed");
});
