export async function fetchPackageMetadata(registry, name) {
  const base = registry.endsWith("/") ? registry : `${registry}/`;
  const response = await fetch(`${base}${encodeURIComponent(name)}`, {
    headers: { Accept: "application/json", "Cache-Control": "no-cache" }
  });
  if (response.status === 200) return response.json();
  if (response.status === 404) return undefined;
  throw new Error(
    `Unable to read ${name} metadata: HTTP ${response.status}: ${await response.text()}`
  );
}
