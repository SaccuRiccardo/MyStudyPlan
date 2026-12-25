// Some providers isolate their tabs (COOP), which makes an existing handle
// appear closed. In that case the browser needs to open a new window.
const windows = new Map();

export function openChatWindow(href, host = window) {
  const existing = windows.get(href);
  if (existing && !existing.closed) {
    existing.focus();
    return true;
  }
  const width = Math.min(440, host.outerWidth);
  const height = Math.min(680, host.outerHeight);
  const left = host.screenX + host.outerWidth - width;
  const top = host.screenY + Math.max(0, Math.round((host.outerHeight - height) / 2));
  const popup = host.open("", "_blank", `popup,width=${width},height=${height},left=${left},top=${top}`);
  if (!popup) return false;

  // Keep our handle for focus, but give the external site no opener or referrer.
  popup.opener = null;
  const link = popup.document.createElement("a");
  link.href = href;
  link.rel = "noreferrer";
  link.click();
  windows.set(href, popup);
  return true;
}
