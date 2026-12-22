export function readLaunchSearch(): string {
  if (typeof window === "undefined") return "";
  const page = window.frameElement?.tagName === "IFRAME" ? window.parent : window;
  return page.location.search;
}
