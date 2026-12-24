import { useLayoutEffect, useRef } from "react";

/** @brief Keep keyboard focus inside a modal and return it to the previous control on close. */
export function useDialog(ref, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useLayoutEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    if (!dialog) return;
    // Exclude the background from keyboard and assistive navigation, including
    // dialogs rendered inside a page instead of at the workspace root.
    const background = [];
    for (let node = dialog; node?.parentElement && node.id !== "root"; node = node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (!sibling.inert && sibling !== node && !sibling.matches(".toast")) {
          sibling.inert = true;
          background.push(sibling);
        }
      }
    }
    const controls = () =>
      [
        ...dialog.querySelectorAll(
          "button, input, select, textarea, summary, a[href], [tabindex]",
        ),
      ].filter(
        (element) =>
          !element.matches(":disabled") && !element.closest("[inert]") &&
          element.tabIndex >= 0 &&
          element.getClientRects().length,
      );
    controls()[0]?.focus();
    function handleKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key !== "Tab") return;
      const items = controls();
      const first = items[0],
        last = items.at(-1);
      if (!first) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    dialog.addEventListener("keydown", handleKey);
    return () => {
      dialog.removeEventListener("keydown", handleKey);
      for (const element of background) element.inert = false;
      if (previous?.isConnected) previous.focus();
    };
  }, [ref]);
}
