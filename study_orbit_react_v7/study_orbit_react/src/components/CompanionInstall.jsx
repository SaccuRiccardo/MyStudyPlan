import { useState } from "react";

export default function CompanionInstall({ open, setOpen }) {
  const [browser, setBrowser] = useState(() => /Macintosh/.test(navigator.userAgent) && !/Firefox/.test(navigator.userAgent) ? "safari" : "firefox");
  return <section className="companion-install">
    <button type="button" className="secondary-button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? "Hide setup" : "Set up Companion"}
    </button>
    {open && <div>
      <select aria-label="Extension browser" value={browser} onChange={event => setBrowser(event.target.value)}>
        <option value="firefox">Firefox</option><option value="safari">Safari</option>
      </select>
      <a href={`/companion/${browser}.zip`} download="GeminiCompanion.zip">Download setup</a>
      {browser === "firefox" ? <p>Open <code>about:debugging#/runtime/this-firefox</code>. Choose <b>Load Temporary Add-on</b> and select the ZIP.</p>
        : <p>In Safari’s developer settings, choose <b>Add Temporary Extension</b> if available. Select <b>GeminiCompanion</b>. For Xcode setup, use the ZIP.</p>}
      <button type="button" className="secondary-button" onClick={() => window.location.reload()}>Reload after setup</button>
    </div>}
  </section>;
}
