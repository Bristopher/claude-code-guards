// PreToolUse guard for Bash/PowerShell: files are recycled, not deleted. v1.0 (2026-12-22)
// Answers a local delete command with the recycle command to use instead.
// Lets through: named files inside Claude Code's scratchpad folder, registry/env/variable items, bash rmdir (empty folders only).
// Not covered: deletes inside scripts, inside quoted remote commands (ssh) or by other programs.
"use strict";
const path = require("path");

const UNIX = new Set(["rm", "unlink", "shred"]);
const POSH = new Set(["remove-item", "ri", "rm", "del", "erase", "rd", "rmdir"]);
const WRAPPERS = new Set(["sudo", "env", "exec", "time", "nice", "command", "builtin", "&", "then", "do", "else", "{", "!"]);
const VALUE_FLAGS = new Set(["-erroraction", "-ea", "-include", "-exclude", "-filter", "-warningaction", "-errorvariable", "-ev", "-outvariable", "-stream"]);

// Heredoc bodies and PowerShell here-strings are data, not commands
const stripData = (cmd) =>
  cmd
    .replace(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$|\))/g, " $3\n")
    .replace(/@(['"])\r?\n[\s\S]*?\n\1@/g, "''");

// Splits a command line into simple commands: { words, piped }. Words keep a flag for quoting so '#' and flags stay readable.
function simpleCommands(cmd, posh) {
  const out = [{ words: [], piped: false }];
  let word = null;
  let quote = "";
  const last = () => out[out.length - 1];
  const end = () => { if (word !== null) last().words.push(word); word = null; };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) quote = "";
      else word += ch;
    } else if (ch === "'" || ch === '"') { quote = ch; word = word ?? ""; }
    else if (!posh && ch === "\\" && i + 1 < cmd.length) { word = (word ?? "") + (cmd[++i] === "\n" ? "" : cmd[i]); }
    else if (ch === "#" && word === null) { while (i + 1 < cmd.length && cmd[i + 1] !== "\n") i++; }
    else if (/[ \t\r]/.test(ch)) end();
    else if ("\n;|&(){}`".includes(ch)) {
      if (ch === "&" && (cmd[i - 1] === ">" || cmd[i + 1] === ">")) { word = (word ?? "") + ch; continue; } // 2>&1 and &>
      end();
      out.push({ words: [], piped: ch === "|" && cmd[i - 1] !== "|" && cmd[i + 1] !== "|" });
    } else word = (word ?? "") + ch;
  }
  end();
  return out.filter((c) => c.words.length);
}

function targetsOf(words, posh) {
  const targets = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^\d*&?>/.test(w)) { if (/>$/.test(w)) i++; continue; }
    if (posh && VALUE_FLAGS.has(w.toLowerCase())) { i++; continue; }
    if (w.startsWith("-") && w !== "-") continue;
    targets.push(...(posh ? w.split(",").filter(Boolean) : [w]));
  }
  return targets;
}

const winPath = (p) => p.replace(/^\/([a-zA-Z])(?=\/|$)/, "$1:/");

function isScratch(target, cwd, moved) {
  if (/[$*?`%\[]/.test(target)) return false; // the hook cannot tell what this names
  const t = winPath(target);
  if (!path.win32.isAbsolute(t) && moved) return false;
  const full = path.win32.resolve(winPath(cwd || "C:/"), t).toLowerCase();
  return /\\claude[^\\]*\\.*\\scratchpad\\.+/.test(full);
}

function check(tool, cmd, cwd) {
  const posh = tool === "PowerShell";
  const names = posh ? POSH : UNIX;
  let moved = false;
  for (const { words, piped } of simpleCommands(stripData(cmd), posh)) {
    let i = 0;
    while (i < words.length && (WRAPPERS.has(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]))) i++;
    let viaXargs = false;
    if (words[i] === "xargs") {
      viaXargs = true;
      while (++i < words.length && !names.has(words[i])) { /* skip xargs options */ }
    }
    const name = (words[i] || "").toLowerCase().replace(/^.*[\\/]/, "").replace(/\.exe$/, "");
    if (["cd", "pushd", "set-location", "sl"].includes(name)) moved = true;
    if (!names.has(name)) continue;
    const targets = targetsOf(words.slice(i + 1), posh);
    if (!viaXargs && !targets.length && !piped) continue; // rm --version
    if (posh && targets.length && targets.every((t) => /^(env|variable|function|alias|hkcu|hklm|cert|registry|microsoft\.powershell\.core\\registry:):?/i.test(t) && /:/.test(t))) continue;
    if (targets.length && targets.every((t) => isScratch(t, cwd, moved))) continue;
    return { name: words[i], targets };
  }
  return null;
}

function reason({ name, targets }) {
  const list = targets.length ? targets.map((t) => `"${t}"`).join(" ") : '"<path>" "<path>"';
  return (
    `Not run: \`${name}\` deletes for good. Recycle instead, so it can be undone for 30 days. Use:\n` +
    `python ~/.claude/tools/recycle.py ${list} --why "<reason>"\n` +
    "Give real paths, with wildcards and variables spelled out. Undo: --list, then --restore <id>. " +
    "This is for things you made or the user asked you to remove. " +
    "Ask the user first about anything else, and when recycle.py answers REFUSED."
  );
}

if (require.main === module) {
  let raw = "";
  process.stdin.on("data", (c) => (raw += c));
  process.stdin.on("end", () => {
    let input;
    try { input = JSON.parse(raw); } catch { process.exit(0); }
    const hit = check(input.tool_name, String((input.tool_input || {}).command || ""), input.cwd);
    if (hit) {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason(hit) },
      }));
    }
    process.exit(0);
  });
}
module.exports = { check, simpleCommands, stripData };
