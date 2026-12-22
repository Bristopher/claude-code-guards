// Copies the guards into ~/.claude and registers them as PreToolUse hooks. Safe to run again.
//   node install.js          install or update
//   node install.js --undo   remove the hooks from settings.json (files and recycled items stay)
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = process.env.CLAUDE_HOME || path.join(os.homedir(), ".claude");
const settings = path.join(root, "settings.json");
const undo = process.argv.includes("--undo");
const HOOKS = { "recycle-guard.js": "Bash|PowerShell", "env-guard.js": "Read|Edit|Grep|Bash|PowerShell" };
const command = (file) => `node "${path.join(root, "hooks", file).replace(/\\/g, "/")}"`;

if (!undo) {
  for (const file of ["hooks/recycle-guard.js", "hooks/env-guard.js", "tools/recycle.py"]) {
    const to = path.join(root, file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(__dirname, file), to);
  }
}

let text = "{}";
if (fs.existsSync(settings)) text = fs.readFileSync(settings, "utf8").replace(/^\uFEFF/, "");
let config;
try { config = JSON.parse(text); } catch {
  console.error(`${settings} is not valid JSON, so it was left alone.`);
  process.exit(1);
}
const ours = Object.keys(HOOKS).map(command);
const before = JSON.stringify(config);
config.hooks = config.hooks || {};
const kept = (config.hooks.PreToolUse || [])
  .map((b) => ({ ...b, hooks: (b.hooks || []).filter((h) => !ours.includes(h.command)) }))
  .filter((b) => b.hooks.length);
if (!undo) for (const [file, matcher] of Object.entries(HOOKS)) kept.push({ matcher, hooks: [{ type: "command", command: command(file), timeout: 6 }] });
config.hooks.PreToolUse = kept;

if (JSON.stringify(config) === before) console.log("Settings already up to date.");
else {
  if (fs.existsSync(settings)) fs.copyFileSync(settings, `${settings}.bak-${Date.now()}`);
  fs.writeFileSync(`${settings}.tmp`, JSON.stringify(config, null, 2) + "\n");
  fs.renameSync(`${settings}.tmp`, settings);
  console.log(`Hooks ${undo ? "removed" : "registered"}. A backup of settings.json is next to it. Takes effect in new sessions.`);
}
