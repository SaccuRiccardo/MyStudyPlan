import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Copy, Download, ExternalLink, X } from "lucide-react";
import { defaultQuestion, slidePrompt, slideText } from "../lib/slidePrompt.js";
import { openChatWindow } from "../lib/chatWindow.js";
import CompanionInstall from "./CompanionInstall.jsx";
import { SlideImage } from "./SlideImage.jsx";
import "./slideQuestion.css";

const chats = [
  ["ChatGPT", "https://chatgpt.com/"],
  ["Claude", "https://claude.ai/new"],
  ["Gemini", "https://gemini.google.com/app"],
  ["Copilot", "https://copilot.microsoft.com/"],
  ["Perplexity", "https://www.perplexity.ai/"],
];
const draftResults = {
  occupied: "The chat already has a draft. Send or clear it first.",
  noAccess: "Allow Companion on the chat site, reload that page, then retry.",
  unavailable: "Open a conversation with an editable message box, then retry.",
  check: "Check the draft in your chat.",
  failed: "Reload the reader and chat, then try again.",
};
const preference = "study-orbit:slides:chat";

function preferredChat() {
  try {
    const saved = localStorage.getItem(preference);
    return chats.find(([name]) => name === saved) || chats[0];
  } catch { return chats[0]; }
}

export default function SlideQuestion({ pdf, page, selection, name, url, onClose }) {
  const dialog = useRef(null);
  const title = useId();
  const draftButton = useRef(null);
  const [filling, setFilling] = useState(false);
  const [[chat, href], setChat] = useState(preferredChat);
  const [smallWindow, setSmallWindow] = useState(() => {
    try { return localStorage.getItem(preference + ":window") !== "false"; } catch { return true; }
  });
  const detected = () => document.documentElement.dataset.orbitChatCompanion === "1" ? "current"
    : document.documentElement.dataset.orbitGemini === "1" ? "legacy" : "missing";
  const [connected, setConnected] = useState(detected);
  useEffect(() => {
    const observer = new MutationObserver(() => setConnected(detected()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-orbit-chat-companion", "data-orbit-gemini"] });
    setConnected(detected());
    return () => observer.disconnect();
  }, []);
  const supportsFill = chat === "Gemini" || chat === "ChatGPT";
  const legacy = connected === "legacy" && chat === "Gemini";
  const companion = supportsFill && (connected === "current" || legacy);
  const [setupOpen, setSetupOpen] = useState(false);
  const [source, setSource] = useState(selection ? "selection" : "page");
  const [excerpt, setExcerpt] = useState(selection?.text || "");
  const [text, setText] = useState(null);
  const [question, setQuestion] = useState("");
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState(false);
  const location = source === "selection" ? selection.location : `page ${page}`;
  const context = source === "selection" ? excerpt : source === "page" ? text : null;
  const attachment = source === "pdf" || source === "image";
  const canCopy = attachment || !!context?.trim();
  const prompt = slidePrompt({ question, location, source, text: context ?? "" });
  const loading = source === "page" && text === null;

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    let active = true;
    slideText(pdf, page).catch(() => "").then(value => {
      if (active) setText(value);
    });
    return () => { active = false; };
  }, [pdf, page]);

  useEffect(() => {
    const button = draftButton.current;
    if (!button || !companion) return;
    const finish = event => {
      setFilling(false);
      if (event.detail === "filled") onClose();
      else setStatus(draftResults[event.detail] || draftResults.failed);
    };
    button.addEventListener("orbit-draft-result", finish);
    return () => button.removeEventListener("orbit-draft-result", finish);
  }, [companion, onClose]);

  useEffect(() => {
    if (!filling) return;
    const timer = setTimeout(() => { setFilling(false); setStatus(draftResults.failed); }, 25000);
    return () => clearTimeout(timer);
  }, [filling]);

  async function copy(open) {
    // Safari can drop user activation across an await. Start both operations
    // directly in the click handler, even if clipboard permission is missing.
    let writing;
    try { writing = navigator.clipboard?.writeText?.(prompt); } catch { /* Offer manual copy below. */ }
    if (open && !smallWindow) window.open(href, "_blank", "noopener,noreferrer");
    const opened = open && smallWindow && openChatWindow(href);
    try {
      if (!writing) throw new Error("Clipboard unavailable");
      await writing;
    } catch {
      setManual(true);
      setStatus("Clipboard access is unavailable. Copy the selected prompt manually.");
      return;
    }
    setManual(false);
    if (opened) onClose();
    else if (open && smallWindow) setStatus("Prompt copied. The chat window was blocked. Use the link to open a tab.");
    else setStatus("Prompt copied. Paste it into your chat." + (attachment ? " Attach the file before sending." : ""));
  }

  return <dialog className="slide-question" ref={dialog} aria-labelledby={title} onCancel={onClose}
    onKeyDown={event => event.stopPropagation()}
    onChange={() => { setStatus(""); setManual(false); }}>
    <header>
      <h2 id={title}>Ask AI about {location}</h2>
      <button type="button" className="icon-button" aria-label="Close question" onClick={onClose}><X size={18} /></button>
    </header>
    <fieldset disabled={filling}>
      <div className="slide-question-options">
        <label>Use
          <select value={source} onChange={event => setSource(event.target.value)}>
            {selection && <option value="selection">Selected text</option>}
            <option value="page">Page {page} text</option>
            <option value="image">Page {page} image</option>
            <option value="pdf">Whole PDF</option>
          </select>
        </label>
        <label>Open in
          <select value={chat} onChange={event => {
            const value = event.target.value;
            setChat(chats.find(([name]) => name === value));
            try { localStorage.setItem(preference, value); } catch { /* Optional preference. */ }
          }}>
            {chats.map(([name]) => <option key={name}>{name}</option>)}
          </select>
        </label>
      </div>
      {source === "pdf" ? <div className="slide-attachment">
        <a href={url} download={name}><Download size={15} /> Download PDF</a>
        <p>Attach <strong>{name}</strong> in your chat. The prompt will point to page {page}.</p>
      </div> : source === "image" ? <div className="slide-attachment">
        <SlideImage pdf={pdf} page={page} download />
        <p>Attach the PNG in your chat to include diagrams and formulas.</p>
      </div> : <label>Slide text
        <textarea rows={5} disabled={loading} value={context ?? ""}
          placeholder={loading ? "Reading the slide…" : "Paste text here or choose the page image for a scan or diagram."}
          onChange={event => (source === "selection" ? setExcerpt : setText)(event.target.value)} />
      </label>}
      <label>Your question
        <textarea rows={2} value={question} onChange={event => setQuestion(event.target.value)}
          placeholder={defaultQuestion} />
      </label>
      <label className="slide-chat-window">
        <input type="checkbox" checked={smallWindow} onChange={event => {
          setSmallWindow(event.target.checked);
          try { localStorage.setItem(preference + ":window", String(event.target.checked)); } catch { /* Optional preference. */ }
        }} />
        Open chat in a small window
      </label>
    </fieldset>
    {companion && <p>Review in {chat} before sending.</p>}
    {supportsFill && !companion && <>
      <p role="status">{connected === "legacy" ? "Update Companion for ChatGPT." : "Enable Companion on this site."} Allow access to {new URL(href).hostname}.</p>
      <CompanionInstall open={setupOpen} setOpen={setSetupOpen} />
    </>}
    <footer>
      <button type="button" className="secondary-button" disabled={!canCopy}
        onClick={() => copy(false)}><Copy size={15} /> Copy prompt</button>
      {supportsFill ? <button type="button" className="primary-button" ref={draftButton}
        disabled={(companion && !canCopy) || filling} data-gemini-prompt={legacy ? prompt : undefined}
        data-chat-prompt={connected === "current" ? prompt : undefined} data-provider={chat} data-popup={smallWindow}
        onClick={() => { if (!companion) { setSetupOpen(true); return; } setFilling(true); setStatus(""); setManual(false); }}>
        <ExternalLink size={15} /> {filling ? "Opening…" : `Fill ${chat} draft`}
      </button> : <button type="button" className="primary-button" disabled={!canCopy}
        onClick={() => copy(true)}><ExternalLink size={15} /> Copy &amp; open {chat}</button>}
    </footer>
    <div role="status">{status && <p>{status} <a href={href} target="_blank" rel="noopener noreferrer">Open {chat}</a></p>}</div>
    {manual && <textarea aria-label="Prompt to copy" rows={5} readOnly value={prompt} autoFocus onFocus={event => event.target.select()} />}
  </dialog>;
}
