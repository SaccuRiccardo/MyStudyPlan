// Only use a selection wholly inside this document, never text elsewhere in the app.
export function readSlideSelection(viewer, selection) {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!viewer.contains(range.startContainer) || !viewer.contains(range.endContainer)) return null;
  const pageOf = node => (node.nodeType === 1 ? node : node.parentElement)?.closest(".page")?.dataset.pageNumber;
  const first = pageOf(range.startContainer), last = pageOf(range.endContainer);
  const text = selection.toString().trim();
  if (!text || !first || !last) return null;
  return { text, location: first === last ? `page ${first}` : `pages ${first}–${last}` };
}

export async function slideText(pdf, page) {
  const slide = await pdf.getPage(page);
  const { items } = await slide.getTextContent();
  // PDF.js includes spaces as text items and can split one word across runs.
  return items.map(item => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join("").trim();
}

export const defaultQuestion = "Explain this in simple terms and give me a concrete example.";

export function slidePrompt({ question, location, source, text }) {
  const request = question.trim() || defaultQuestion;
  if (source === "pdf") return `${request}\n\nFocus on ${location} of the attached PDF.`;
  if (source === "image") return `${request}\n\nThe attached image shows ${location} of my slides.`;
  return `${request}\n\nFrom ${location}:\n${text.trim()}`;
}
