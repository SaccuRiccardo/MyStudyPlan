// WebExtension match patterns cannot restrict loopback ports.
if (location.port === "5173" && window === window.top) {
  document.documentElement.dataset.orbitChatCompanion = "1";
  document.addEventListener("click", async event => {
    const button = event.target.closest?.("button[data-chat-prompt]");
    if (!event.isTrusted || !button || button.disabled) return;
    let result;
    try {
      result = await browser.runtime.sendMessage({
        type: "orbit-draft",
        provider: button.dataset.provider,
        text: button.dataset.chatPrompt,
        popup: button.dataset.popup === "true",
      });
    } catch { result = "failed"; }
    // A string detail works across Firefox's isolated content script boundary.
    button.dispatchEvent(new CustomEvent("orbit-draft-result", { detail: result }));
  }, true);
}
