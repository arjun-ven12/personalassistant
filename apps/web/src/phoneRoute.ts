import { useSyncExternalStore } from "react";

const query = "(max-width: 800px), (pointer: coarse) and (max-height: 500px)";
function subscribe(change: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

export function usePhone() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}

// Keep native navigation on the single document allowed by both WebViews.
export function phoneRoute(value: string) {
  const url = new URL(value.startsWith("/") ? value : "/", window.location.origin);
  return url.origin === window.location.origin
    ? { pathname: url.pathname, search: url.search }
    : { pathname: "/", search: "" };
}

export function readPhoneRoute() {
  return phoneRoute(window.location.hash.slice(1));
}
