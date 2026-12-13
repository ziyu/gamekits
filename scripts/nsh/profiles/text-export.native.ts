import { mkdir, writeFile } from "fs/promises";

const exportDirectory = "${dataDir}/sandbox/exports";

export async function exportTextFile(name: string, content: string): Promise<string> {
  if (!/^[a-z0-9-]+\.json$/i.test(name)) throw new Error(`Invalid export filename: ${name}`);
  await mkdir(exportDirectory, { recursive: true });
  await writeFile(`${exportDirectory}/${name}`, content);
  return `exports/${name}`;
}
