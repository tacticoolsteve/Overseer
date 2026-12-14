// Make the GitHub release for the version in package.json.
// It uploads the update zip, latest.json and the setup file.
// Run after `bun run dist` and `bun run manifest`:
//   bun run release
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { execSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
const REPO = "tacticoolsteve/vault-tec-manager";
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const version = String(pkg.version);

const token =
  execSync("printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill", {
    encoding: "utf8",
  })
    .split("\n")
    .find((line) => line.startsWith("password="))
    ?.slice("password=".length) ?? "";
if (!token) {
  console.error("No GitHub token in the credential store.");
  process.exit(1);
}

const zip = join(ROOT, "dist", "update", `Vault-Tec-Manager-${version}.zip`);
const manifest = join(ROOT, "dist", "update", "latest.json");
const setup = join(ROOT, "dist", `Vault-Tec-Manager-${version}-Setup.exe`);

const missing = [zip, manifest, setup].filter((one) => !existsSync(one));
if (missing.length) {
  console.error(`Missing files:\n${missing.join("\n")}\nRun "bun run dist" and "bun run manifest" first.`);
  process.exit(1);
}

const notes = readFileSync(join(ROOT, "release-notes.md"), "utf8");
const section =
  notes
    .split(/\n(?=# )/)
    .find((one) => one.startsWith(`# ${version}`))
    ?.replace(/^# [\d.]+\n+/, "")
    .trim() ?? "";

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
};

const created = await fetch(`https://api.github.com/repos/${REPO}/releases`, {
  method: "POST",
  headers: { ...headers, "Content-Type": "application/json" },
  body: JSON.stringify({
    tag_name: `v${version}`,
    name: `Vault-Tec Manager ${version}`,
    body: section,
    draft: false,
    prerelease: false,
  }),
});
const info = (await created.json()) as { id?: number; message?: string };
if (!created.ok || !info.id) {
  console.error(`Release failed: ${info.message ?? created.status}`);
  process.exit(1);
}
console.log("release id", info.id);

// A name with hyphens is easier to read on the release page.
for (const file of [zip, manifest, setup]) {
  const name = file.split(/[\\/]/).pop() ?? "";
  const upload = await fetch(
    `https://uploads.github.com/repos/${REPO}/releases/${info.id}/assets?name=${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/octet-stream" },
      body: readFileSync(file),
    },
  );
  const done = (await upload.json()) as { name?: string; message?: string; size?: number };
  if (!upload.ok) {
    console.error(`Upload of ${name} failed: ${done.message ?? upload.status}`);
    process.exit(1);
  }
  console.log("uploaded", done.name, done.size, "bytes");
}

console.log("zip bytes", statSync(zip).size);
