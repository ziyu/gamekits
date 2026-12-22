import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

// NSH freezes Number.prototype and Array.prototype. Keep Koota's entity functions on
// a module-private table and define query methods on each result Array instead.
// Only the locked GameKits adapter calls these methods; never patch the JS realm.
export function isolatedKoota() {
  const adapter = resolve("packages/world-koota/src/adapter/create-koota-world.ts");
  const chunk = resolve(dirname(createRequire(adapter).resolve("koota")), "chunk-ZWIGMIL4.js");
  const locked = (file, expected) => {
    const text = readFileSync(file, "utf8");
    if (createHash("sha256").update(text).digest("hex") !== expected)
      throw Error(`Review frozen-intrinsics adapter before upgrading ${file}`);
    return text;
  };
  return {
    name: "koota-local-entity-methods",
    setup(build) {
      build.onLoad({ filter: /\/koota\/dist\/chunk-ZWIGMIL4\.js$/ }, ({ path }) => ({
        contents:
          "export const entityMethods = Object.create(null);\nfunction ownMethods(target,methods){return Object.defineProperties(target,Object.getOwnPropertyDescriptors(methods));}\n" +
          locked(path, "bbc3fef6a0258031714bb9cca84dabec2fc6fd484ecf1360d092ea6d15903091")
            .replaceAll("Number.prototype.", "entityMethods.")
            .replace(/Object\.assign\((entities|\[\]),/g, "ownMethods($1,")
            .replace(
              "structuredClone(ctx.entityMasks)",
              "ctx.entityMasks.map(mask => mask.slice())"
            ),
        loader: "js"
      }));
      build.onLoad(
        { filter: /\/world-koota\/src\/adapter\/create-koota-world\.ts$/ },
        ({ path }) => ({
          contents:
            `import {entityMethods} from ${JSON.stringify(chunk)};\n` +
            locked(
              path,
              "54cd94c4740625d30c6615ea39a49000f9b89c7da86900949e47c352cc7dd47d"
            ).replace(
              /entity\.(destroy|add|get|set|has|remove)\(/g,
              "entityMethods.$1.call(entity,"
            ),
          loader: "ts"
        })
      );
    }
  };
}
