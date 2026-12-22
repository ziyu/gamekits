export async function exportTextFile(name: string, content: string): Promise<string> {
  const page = (window.frameElement?.tagName === "IFRAME" ? window.parent : window) as Window &
    typeof globalThis;
  const url = page.URL.createObjectURL(new Blob([content], { type: "application/json" }));
  const anchor = page.document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.hidden = true;
  page.document.body.append(anchor);
  anchor.click();
  anchor.remove();
  page.setTimeout(() => page.URL.revokeObjectURL(url), 0);
  return name;
}
