import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";

/**
 * Read the FOMOD installer of a mod archive and pick the files the user wants.
 * Dependencies, condition flags and module dependencies are ignored on purpose:
 * they only hide a few options that most Fallout 4 mods do not use.
 */

export type FomodOption = {
  /** "<step>/<group>/<plugin>" with 0-based numbers. */
  id: string;
  name: string;
  description: string;
  /** The option starts ticked. */
  selected: boolean;
  /** The option can not be unticked. */
  required: boolean;
  /** NotUsable: the option shows greyed out and can not be picked. */
  disabled: boolean;
};

export type FomodGroup = { title: string; type: string; options: FomodOption[] };
export type FomodStep = { title: string; groups: FomodGroup[] };
export type FomodPlan = { title: string; steps: FomodStep[] };

type XmlNode = {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
};

type RawFile = {
  source: string;
  destination: string;
  priority: number;
  folder: boolean;
};

type RawPlugin = {
  id: string;
  name: string;
  description: string;
  kind: string;
  files: RawFile[];
  /** Flags the option sets when it is picked. Conditional file blocks read them. */
  flags: Record<string, string>;
};

type RawGroup = { title: string; type: string; plugins: RawPlugin[] };
type RawStep = { title: string; groups: RawGroup[] };

type RawDependency =
  | { kind: "flag"; flag: string; value: string }
  | { kind: "all" | "any"; children: RawDependency[] }
  | { kind: "unknown" };

type RawPattern = { dependencies: RawDependency; files: RawFile[] };

// ---------- XML ----------

function decodeText(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16) || 63),
    )
    .replace(/&#(\d+);/g, (_match, dec: string) => String.fromCodePoint(Number(dec) || 63))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function readAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    const name = match[1].toLowerCase();
    attrs[name] = decodeText(match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function tagEnd(source: string, from: number): number {
  let quote = "";
  for (let index = from; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === ">") return index;
  }
  return -1;
}

/** A small reader for the tags ModuleConfig.xml uses. */
function parseXml(source: string): XmlNode | null {
  const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  let index = 0;

  const current = (): XmlNode => stack[stack.length - 1];

  while (index < source.length) {
    const open = source.indexOf("<", index);
    if (open < 0) {
      current().text += decodeText(source.slice(index));
      break;
    }
    if (open > index) current().text += decodeText(source.slice(index, open));

    if (source.startsWith("<!--", open)) {
      const end = source.indexOf("-->", open + 4);
      if (end < 0) return null;
      index = end + 3;
      continue;
    }
    if (source.startsWith("<![CDATA[", open)) {
      const end = source.indexOf("]]>", open + 9);
      if (end < 0) return null;
      current().text += source.slice(open + 9, end);
      index = end + 3;
      continue;
    }
    if (source.startsWith("<?", open) || source.startsWith("<!", open)) {
      const end = source.indexOf(">", open + 2);
      if (end < 0) return null;
      index = end + 1;
      continue;
    }

    const closing = source[open + 1] === "/";
    const end = tagEnd(source, open + 1);
    if (end < 0) return null;

    const inside = source.slice(open + (closing ? 2 : 1), end).trim();
    index = end + 1;

    if (closing) {
      const name = inside.split(/\s/)[0].toLowerCase();
      for (let depth = stack.length - 1; depth > 0; depth -= 1) {
        if (stack[depth].name === name) {
          stack.length = depth;
          break;
        }
      }
      continue;
    }

    const selfClosing = inside.endsWith("/");
    const body = selfClosing ? inside.slice(0, -1) : inside;
    const name = body.split(/\s/)[0].toLowerCase();
    if (!name) return null;

    const node: XmlNode = { name, attrs: readAttrs(body.slice(name.length)), children: [], text: "" };
    current().children.push(node);
    if (!selfClosing) stack.push(node);
  }

  // A cut-off file leaves tags open. Treat it as broken.
  if (stack.length !== 1) return null;
  return root;
}

function child(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((entry) => entry.name === name);
}

function childrenNamed(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((entry) => entry.name === name);
}

function textOf(node: XmlNode | undefined): string {
  if (!node) return "";
  let text = node.text;
  for (const entry of node.children) text += ` ${textOf(entry)}`;
  return text.replace(/\s+/g, " ").trim();
}

// ---------- the config file ----------

const CONFIG_NAME = /^moduleconfig\.xml$/i;

function configIn(dir: string): string {
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^fomod$/i.test(entry.name)) continue;
      const inner = join(dir, entry.name);
      for (const file of readdirSync(inner, { withFileTypes: true })) {
        if (file.isFile() && CONFIG_NAME.test(file.name)) return join(inner, file.name);
      }
    }
  } catch {
    /* unreadable folder */
  }
  return "";
}

function findConfig(rootDir: string, depth = 0): string {
  if (!rootDir) return "";
  const direct = configIn(rootDir);
  if (direct) return direct;

  const data = join(rootDir, "Data");
  if (existsSync(data)) {
    const found = configIn(data);
    if (found) return found;
  }

  if (depth >= 3) return "";
  let entries: string[] = [];
  try {
    entries = readdirSync(rootDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !/^fomod$/i.test(entry.name))
      .map((entry) => entry.name);
  } catch {
    return "";
  }
  for (const name of entries) {
    const found = findConfig(join(rootDir, name), depth + 1);
    if (found) return found;
  }
  return "";
}

// ---------- the plan ----------

function cleanPath(value: string): string {
  return value
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/{2,}/g, "/")
    .trim();
}

function kindOf(plugin: XmlNode): string {
  const descriptor = child(plugin, "typedescriptor");
  const type = descriptor ? child(descriptor, "type") : undefined;
  const name = (type?.attrs.name ?? "").toLowerCase().replace(/\s+/g, "");
  if (name === "required") return "Required";
  if (name === "recommended") return "Recommended";
  if (name === "notusable") return "NotUsable";
  if (name === "couldbeusable") return "CouldBeUsable";
  return "Optional";
}

function typeOf(group: XmlNode): string {
  const value = (group.attrs.type ?? "").toLowerCase().replace(/\s+/g, "");
  if (value === "selectexactlyone") return "SelectExactlyOne";
  if (value === "selectatmostone") return "SelectAtMostOne";
  if (value === "selectatleastone") return "SelectAtLeastOne";
  if (value === "selectall") return "SelectAll";
  if (value === "selectany") return "SelectAny";
  return "SelectAny";
}

function filesOf(plugin: XmlNode): RawFile[] {
  const list = child(plugin, "files");
  if (!list) return [];
  return readFiles(list);
}

/** <conditionFlags><flag name="x">On</flag></conditionFlags> */
function flagsOf(plugin: XmlNode): Record<string, string> {
  const block = child(plugin, "conditionflags");
  const flags: Record<string, string> = {};
  if (!block) return flags;
  for (const flag of childrenNamed(block, "flag")) {
    const name = (flag.attrs.name ?? "").trim();
    if (name) flags[name] = textOf(flag) || (flag.attrs.value ?? "");
  }
  return flags;
}

/** The dependency tree of one conditional file block. */
function dependencyOf(node: XmlNode): RawDependency {
  if (node.name === "flagdependency") {
    return {
      kind: "flag",
      flag: (node.attrs.flag ?? "").trim(),
      value: (node.attrs.value ?? "").trim(),
    };
  }
  if (node.name === "dependencies") {
    const operator = (node.attrs.operator ?? "And").trim().toLowerCase();
    const children: RawDependency[] = [];
    for (const inner of node.children) {
      if (inner.name === "dependencies" || /dependency$/.test(inner.name)) {
        children.push(dependencyOf(inner));
      }
    }
    return { kind: operator === "or" ? "any" : "all", children };
  }
  // A file, game, version or FOMOD dependency needs the game folder, which we do not have here.
  return { kind: "unknown" };
}

function testDependency(dependency: RawDependency, flags: Map<string, string>): boolean {
  if (dependency.kind === "flag") {
    const value = flags.get(dependency.flag.toLowerCase()) ?? "";
    return value.toLowerCase() === dependency.value.toLowerCase();
  }
  if (dependency.kind === "all") return dependency.children.every((one) => testDependency(one, flags));
  if (dependency.kind === "any") return dependency.children.some((one) => testDependency(one, flags));
  return false;
}

function readFiles(list: XmlNode): RawFile[] {
  const out: RawFile[] = [];
  for (const entry of list.children) {
    if (entry.name !== "file" && entry.name !== "folder") continue;
    const source = cleanPath(entry.attrs.source ?? "");
    if (!source) continue;
    out.push({
      source,
      destination: cleanPath(entry.attrs.destination ?? ""),
      priority: Number(entry.attrs.priority ?? 0) || 0,
      folder: entry.name === "folder",
    });
  }
  return out;
}

/** Read the steps, groups and plugins of the config file. */
function readRaw(
  rootDir: string,
): { title: string; steps: RawStep[]; always: RawFile[]; patterns: RawPattern[] } | null {
  const file = findConfig(rootDir);
  if (!file) return null;

  let tree: XmlNode | null;
  try {
    if (statSync(file).size > 4_000_000) return null;
    tree = parseXml(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (!tree) return null;

  const config = child(tree, "config");
  if (!config) return null;

  const title = textOf(child(config, "modulename")) || "Install options";
  // Both spellings are in use: installSteps/optionalFileGroups and steps/groups.
  const stepsNode =
    child(config, "installsteps") ?? child(config, "steps") ?? child(config, "installsteps");
  const alwaysNode = child(config, "requiredinstallfiles");
  const always = alwaysNode ? readFiles(alwaysNode) : [];
  const steps: RawStep[] = [];

      // The schema calls a page "installStep". A few old mods write "step".
    const named = childrenNamed(stepsNode ?? config, "installstep");
    const stepNodes = named.length ? named : childrenNamed(stepsNode ?? config, "step");
    for (const [stepIndex, stepNode] of stepNodes.entries()) {
    const stepTitle = (stepNode.attrs.name ?? "").trim() || `Step ${stepIndex + 1}`;
    const groupsNode = child(stepNode, "optionalfilegroups") ?? child(stepNode, "groups");
    const groups: RawGroup[] = [];

    for (const [groupIndex, groupNode] of childrenNamed(groupsNode ?? stepNode, "group").entries()) {
      const pluginsNode = child(groupNode, "plugins");
      const plugins: RawPlugin[] = [];
      for (const [pluginIndex, pluginNode] of childrenNamed(
        pluginsNode ?? groupNode,
        "plugin",
      ).entries()) {
        const name = (pluginNode.attrs.name ?? "").trim();
        if (!name) continue;
        plugins.push({
          id: `${stepIndex}/${groupIndex}/${pluginIndex}`,
          name,
          description: textOf(child(pluginNode, "description")),
          kind: kindOf(pluginNode),
          files: filesOf(pluginNode),
          flags: flagsOf(pluginNode),
        });
      }
      groups.push({
        title: (groupNode.attrs.name ?? "").trim(),
        type: typeOf(groupNode),
        plugins,
      });
    }

    steps.push({ title: stepTitle, groups });
  }

  // Conditional blocks install extra files when the picked options set the right flags.
  const conditional = child(config, "conditionalfileinstalls");
  const patternsNode = conditional ? child(conditional, "patterns") : undefined;
  const patterns: RawPattern[] = [];
  for (const patternNode of childrenNamed(patternsNode ?? conditional ?? config, "pattern")) {
    const dependencies = child(patternNode, "dependencies");
    const files = child(patternNode, "files");
    patterns.push({
      dependencies: dependencies
        ? dependencyOf(dependencies)
        : { kind: "all", children: [] as RawDependency[] },
      files: files ? readFiles(files) : [],
    });
  }

  return { title, steps, always, patterns };
}

function defaultsFor(group: RawGroup): Set<string> {
  const selected = new Set<string>();
  const usable = group.plugins.filter((plugin) => plugin.kind !== "NotUsable");
  const required = usable.filter((plugin) => plugin.kind === "Required");
  const recommended = usable.filter((plugin) => plugin.kind === "Recommended");

  for (const plugin of required) selected.add(plugin.id);

  if (group.type === "SelectAll") {
    for (const plugin of usable) selected.add(plugin.id);
    return selected;
  }

  if (group.type === "SelectAtMostOne") {
    if (required.length) return selected;
    if (recommended.length) selected.add(recommended[0].id);
    return selected;
  }

  if (group.type === "SelectExactlyOne") {
    if (required.length) return selected;
    const pick = recommended[0] ?? usable[0];
    if (pick) selected.add(pick.id);
    return selected;
  }

  // SelectAny and SelectAtLeastOne.
  for (const plugin of recommended) selected.add(plugin.id);
  if (!selected.size && usable.length) selected.add(usable[0].id);
  return selected;
}

export function planFromArchive(rootDir: string): FomodPlan | null {
  const raw = readRaw(rootDir);
  if (!raw) return null;

  const steps: FomodStep[] = raw.steps.map((step) => ({
    title: step.title,
    groups: step.groups.map((group) => {
      const selected = defaultsFor(group);
      return {
        title: group.title,
        type: group.type,
        options: group.plugins.map((plugin) => ({
          id: plugin.id,
          name: plugin.name,
          description: plugin.description,
          selected: selected.has(plugin.id),
          required: plugin.kind === "Required",
          disabled: plugin.kind === "NotUsable",
        })),
      };
    }),
  }));

  return { title: raw.title, steps };
}

// ---------- file picking ----------

function globRegExp(pattern: string): RegExp {
  let out = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        if (pattern[index + 1] === "/") {
          index += 1;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      out += "[^/]";
      continue;
    }
    out += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, "i");
}

function hasWildcard(value: string): boolean {
  return /[*?]/.test(value);
}

/** Every file of the unpacked archive, relative to its root. The installer files stay out. */
function listFiles(rootDir: string): string[] {
  const out: string[] = [];

  const walk = (dir: string, base: string, depth: number): void => {
    if (depth > 12) return;
    let entries: { name: string; isDir: boolean }[] = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true }).map((entry) => ({
        name: entry.name,
        isDir: entry.isDirectory(),
      }));
    } catch {
      return;
    }
    for (const entry of entries) {
      const rel = base ? `${base}/${entry.name}` : entry.name;
      if (entry.isDir) {
        if (/^fomod$/i.test(entry.name)) continue;
        walk(join(dir, entry.name), rel, depth + 1);
        continue;
      }
      if (/^(thumbs\.db|desktop\.ini|\.ds_store)$/i.test(entry.name)) continue;
      out.push(rel);
    }
  };

  walk(rootDir, "", 0);
  return out;
}

function directoryMatches(pattern: string, file: string): string {
  const parts = file.split("/");
  const regex = globRegExp(pattern.replace(/\/+$/, ""));
  for (let index = 1; index < parts.length; index += 1) {
    const dir = parts.slice(0, index).join("/");
    if (regex.test(dir)) return dir;
  }
  return "";
}

function expand(entry: RawFile, files: string[]): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  const source = cleanPath(entry.source).replace(/\/+$/, "");
  const destination = cleanPath(entry.destination).replace(/\/+$/, "");
  if (!source) return out;

  if (entry.folder) {
    if (source === "." || source === "") {
      for (const file of files) {
        out.push({ from: file, to: destination ? `${destination}/${file}` : file });
      }
      return out;
    }
    if (!hasWildcard(source)) {
      const prefix = `${source.toLowerCase()}/`;
      for (const file of files) {
        if (!file.toLowerCase().startsWith(prefix)) continue;
        const rest = file.slice(prefix.length);
        // An empty destination puts the folder contents at the mod root, not the folder itself.
        out.push({ from: file, to: destination ? `${destination}/${rest}` : rest });
      }
      return out;
    }
    for (const file of files) {
      const dir = directoryMatches(source, file);
      if (!dir) continue;
      const rest = file.slice(dir.length + 1);
      out.push({ from: file, to: destination ? `${destination}/${rest}` : rest });
    }
    return out;
  }

  if (!hasWildcard(source)) {
    const match = files.find((file) => file.toLowerCase() === source.toLowerCase());
    if (match) out.push({ from: match, to: destination || match });
    return out;
  }

  const regex = globRegExp(source);
  for (const file of files) {
    if (!regex.test(file)) continue;
    const name = basename(file);
    out.push({ from: file, to: destination ? `${destination}/${name}` : file });
  }
  return out;
}

export function filesFor(rootDir: string, picks: string[]): { from: string; to: string }[] {
  const raw = readRaw(rootDir);
  if (!raw) return [];

  const wanted = new Set(picks.map((id) => String(id)));
  // The files sit next to the fomod folder, which is not always the folder we were given.
  const config = findConfig(rootDir);
  const content = (config ? join(config, "..", "..") : rootDir).replace(/\\/g, "/");
  const start = rootDir.replace(/\\/g, "/").replace(/\/+$/, "");
  const inside = content.toLowerCase() === start.toLowerCase();
  const prefix =
    inside || !content.toLowerCase().startsWith(`${start.toLowerCase()}/`)
      ? ""
      : content.slice(start.length).replace(/^\/+/, "");
  // Sources are written from the content folder, so match there and add the prefix after.
  const files = listFiles(content);
  const full = (pair: { from: string; to: string }): { from: string; to: string } => ({
    from: prefix ? `${prefix}/${pair.from}` : pair.from,
    to: pair.to,
  });
  const chosen = new Map<string, { from: string; to: string; priority: number }>();

  const add = (entry: RawFile): void => {
    for (const pair of expand(entry, files)) {
      const item = full(pair);
      const key = item.to.toLowerCase();
      const seen = chosen.get(key);
      if (seen && seen.priority > entry.priority) continue;
      chosen.set(key, { ...item, priority: entry.priority });
    }
  };

  for (const entry of raw.always) add(entry);

  // Flags of every picked option, for the conditional file blocks.
  const flags = new Map<string, string>();
  for (const step of raw.steps) {
    for (const group of step.groups) {
      for (const plugin of group.plugins) {
        if (plugin.kind === "NotUsable") continue;
        if (plugin.kind !== "Required" && !wanted.has(plugin.id)) continue;
        for (const [name, value] of Object.entries(plugin.flags)) {
          flags.set(name.toLowerCase(), value);
        }
      }
    }
  }

  for (const pattern of raw.patterns) {
    if (!testDependency(pattern.dependencies, flags)) continue;
    for (const entry of pattern.files) add(entry);
  }

  for (const step of raw.steps) {
    for (const group of step.groups) {
      for (const plugin of group.plugins) {
        if (plugin.kind === "NotUsable") continue;
        if (plugin.kind !== "Required" && !wanted.has(plugin.id)) continue;
        for (const entry of plugin.files) add(entry);
      }
    }
  }

  return [...chosen.values()].map((entry) => ({ from: entry.from, to: entry.to }));
}
