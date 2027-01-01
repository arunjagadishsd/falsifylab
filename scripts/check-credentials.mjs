import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const key = process.env.GEMINI_API_KEY?.trim();
if (!key) {
  console.error("A configured key is required for the exact-value scan.");
  process.exit(1);
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).split("\0").filter(Boolean);
const tracked = git("ls-files", "-z");
const files = new Set(git("ls-files", "-c", "-o", "--exclude-standard", "-z"));

function includeDirectory(path) {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) includeDirectory(child);
    else if (entry.isFile()) files.add(child);
  }
}

for (const directory of [".next/static", ".next/server"]) {
  if (existsSync(directory)) includeDirectory(directory);
}

const privateTracked = tracked.filter((file) => /(^|\/)\.env/.test(file) && file !== ".env.example");
const needle = Buffer.from(key);
const matches = [...files].filter((file) => existsSync(file) && readFileSync(file).includes(needle));
if (privateTracked.length || matches.length) {
  console.error(JSON.stringify({ trackedPrivateFiles: privateTracked, filesContainingConfiguredKey: matches }));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ scannedFiles: files.size, privateEnvFilesTracked: 0, configuredKeyMatches: 0 }));
}
