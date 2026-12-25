// WebExtension match patterns cannot restrict loopback ports.
if (location.port === "5173" && window === window.top) {
  document.documentElement.dataset.orbitGemini = "1";
  document.addEventListener("click", async event => {
    const button = event.target.closest?.("button[data-gemini-prompt]");
    if (!event.isTrusted || !button || button.disabled) return;
    let result;
    try {
      result = await browser.runtime.sendMessage({
        type: "orbit-draft",
        text: button.dataset.geminiPrompt,
        popup: button.dataset.popup === "true",
      });
    } catch { result = "failed"; }
    // A string detail works across Firefox's isolated content script boundary.
    button.dispatchEvent(new CustomEvent("orbit-draft-result", { detail: result }));
  }, true);
}
