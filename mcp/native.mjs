import { registerHooks } from "node:module";
import { existsSync } from "node:fs";

// Resolve the same extensionless imports as Overseer's Bun build, only in src/.
const base = new URL("../src/", import.meta.url).href;
registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.startsWith(base) && name.startsWith("./")) {
      const url = new URL(name + ".ts", context.parentURL);
      if (existsSync(url)) return { url: url.href, shortCircuit: true };
    }
    return next(name, context);
  }
});
export const instance = await import("../src/instance.ts");
export const profiles = await import("../src/profiles.ts");
export const mods = await import("../src/mods.ts");
export const plugins = await import("../src/plugins.ts");
export const { gameById } = await import("../src/games.ts");
export const { isOfficial } = await import("../src/gamefiles.ts");
export const { sortByMasters } = await import("../src/sort.ts");
