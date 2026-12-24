import { useSyncExternalStore } from "react";

const mobile = window.matchMedia("(max-width: 850px)");
function subscribe(callback) {
  mobile.addEventListener("change", callback);
  return () => mobile.removeEventListener("change", callback);
}

export function useNarrow() {
  return useSyncExternalStore(subscribe, () => mobile.matches);
}
