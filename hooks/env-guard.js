// PreToolUse guard (Read, Edit, Grep, Bash, PowerShell): Claude does not open .env and key files or dump the environment. v1.0 (2026-12-22)
// Pairs well with a tool that hides keys in output, such as hushout.
// Stays allowed: .env.schema, .env.example and similar, public keys, reading into a variable, grep -c/-l/-q, running apps through varlock.
// Not covered: programs and scripts that open such a file themselves (python, node), recursive searches, docker inspect. Fails open.
"use strict";
const { simpleCommands, stripData } = require("./recycle-guard.js");

const TEMPLATE = /\.(schema|example|sample|template|dist|defaults?)$/i;
const SECRET = [
  /^\.env(\..+)?$/i, /^[\w.-]+\.env$/i, /\.(pem|key|pfx|p12|ppk|dpapi)$/i, /^id_(rsa|dsa|ecdsa|ed25519)[\w-]*$/i,
  /^\.credentials\.json$/i, /^\.(npmrc|pypirc|netrc|pgpass|git-credentials)$/i,
];
const READERS = new Set(["cat", "bat", "head", "tail", "less", "more", "sed", "awk", "gawk", "grep", "egrep", "fgrep", "rg", "cut", "sort", "uniq", "strings",
  "xxd", "od", "hexdump", "base64", "nl", "tac", "diff", "paste", "jq", "yq", "type", "get-content", "gc", "select-string", "sls", "import-csv", "format-hex"]);
const PATTERN_FIRST = new Set(["grep", "egrep", "fgrep", "rg", "sed", "awk", "gawk", "jq", "yq", "select-string", "sls"]);
const REMOTE = new Set(["ssh", "wsl", "bash", "sh", "pwsh", "powershell", "docker", "python", "python3", "cmd"]);

function isSecretFile(p) {
  const clean = String(p).replace(/^['"]|['"]$/g, "").replace(/\\/g, "/").replace(/[*?]+$/, "");
  const base = clean.split("/").pop();
  if (!base || TEMPLATE.test(base)) return false;
  if (/(^|\/)\.secrets\//i.test(clean) && !/\.(ps1|py|js|sh|md)$/i.test(base)) return true;
  return SECRET.some((re) => re.test(base));
}

function checkCommand(cmd, posh, depth = 0) {
  // `V=$(sed ... .env)` keeps the value in a variable: nothing is printed
  const text = cmd.replace(/\b[A-Za-z_]\w*="?\$\([^()]*\)"?/g, "V=x");
  for (const { words } of simpleCommands(text, posh)) {
    let i = 0;
    while (i < words.length && (["sudo", "exec", "time", "command", "&", "then", "do", "else", "{", "!"].includes(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]))) i++;
    const name = (words[i] || "").toLowerCase().replace(/^.*[\\/]/, "").replace(/\.exe$/, "");
    const args = words.slice(i + 1);
    const plain = args.filter((a) => !/^\d*&?>/.test(a) && a !== "/dev/null");
    if (name === "printenv" && (!plain.length || plain.some((a) => /KEY|TOKEN|SECRET|PASS/i.test(a)))) return "printenv";
    // Only as a whole command, so set(...) in Python code is not mistaken for it; counting (env | grep -c) shows nothing
    if (!posh && ["env", "set"].includes(name) && !plain.length && new RegExp(`(^|[\\n;|&]|\\bdo|\\bthen)[ \\t]*${name}[ \\t]*($|[\\n;&>]|\\|(?!\\s*grep -[a-zA-Z]*[cq]))`).test(text)) return name;
    if (!posh && name === "export" && plain[0] === "-p") return "export -p";
    if (["get-childitem", "gci", "dir", "ls", "get-item", "gi"].includes(name) && plain.some((a) => /^env:[\\/]?(\*|.*(KEY|TOKEN|SECRET|PASS).*)?$/i.test(a))) return "env: listing";
    if (name === "varlock" && (plain[0] === "reveal" || plain.includes("--show-all"))) return "varlock reveal";
    if (name === "bws" && plain[0] === "secret" && plain[1] === "get") return "bws secret get";
    if (READERS.has(name)) {
      const quiet = /^(e|f)?grep$|^rg$/.test(name) && args.some((a) => /^-[a-zA-Z]*[clLq][a-zA-Z]*$/.test(a) || ["--count", "--quiet", "--files-with-matches"].includes(a));
      // The first plain word of grep, sed and the like is the pattern, not a file
      const own = args.some((a) => /^-(e|f|-regexp|-file)/.test(a)) && !posh;
      const skip = !PATTERN_FIRST.has(name) || own || (posh && args[0]?.startsWith("-")) ? -1 : args.findIndex((a) => !a.startsWith("-"));
      // Names only: sed 's/=.*//' or cut -d= -f1
      const namesOnly = (name === "sed" && args.some((a) => /^s(.)=\.\*\1[^&\\]*\1$/.test(a))) || (name === "cut" && args.join(" ").startsWith("-d= -f1 "));
      const hit = !quiet && !namesOnly && args.filter((_, n) => n !== skip).flatMap((a) => (posh ? a.split(",") : [a])).map((a) => a.replace(/^\d*</, "")).find((a) => !a.startsWith("-") && !/\s/.test(a) && isSecretFile(a));
      if (hit) return hit;
    }
    if (depth < 2 && (name === "ssh" || name === "docker")) {
      const j = args.findIndex((a) => READERS.has(a) || a === "printenv" || a === "env");
      const hit = j >= 0 && checkCommand(args.slice(j).join(" "), false, depth + 1);
      if (hit) return hit;
    }
    // A quoted command handed to another shell or machine
    if (depth < 2 && REMOTE.has(name) && !name.startsWith("python")) for (const a of args) if (/\s/.test(a)) {
      const hit = checkCommand(a, /^(pwsh|powershell)$/.test(name), depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function check(tool, input) {
  const i = input || {};
  if (tool === "Read" || tool === "Edit") return isSecretFile(i.file_path || "") ? i.file_path : null;
  if (tool === "Grep") {
    if (i.output_mode !== "content") return null;
    if (isSecretFile(i.path || "")) return i.path;
    return String(i.glob || "").split(/[\s,{}]+/).find((g) => g && isSecretFile(g)) || null;
  }
  if (tool !== "Bash" && tool !== "PowerShell") return null;
  const cmd = String(i.command || "");
  const posh = tool === "PowerShell";
  const hit = checkCommand(stripData(cmd), posh);
  if (hit) return hit;
  // A script sent to another machine as a heredoc runs there, so its body counts
  if (/\bssh\b/.test(cmd)) for (const m of cmd.matchAll(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1[^\n]*\n([\s\S]*?)\n\s*\2(?=\s|$|\))/g)) {
    const inner = checkCommand(m[3], false);
    if (inner) return inner;
  }
  return null;
}

const reason = (what) =>
  `Not run: this would show secret values (${what}). Claude should never see a value.\n` +
  "Instead: read .env.schema or .env.example for the variable names, check that one is set with `grep -c '^NAME=' <file>`, " +
  "and run programs that need the values through `varlock run -- <command>`. " +
  "If the task truly needs the file opened, ask the user to do it; do not try another way to read it.";

if (require.main === module) {
  let raw = "";
  process.stdin.on("data", (c) => (raw += c));
  process.stdin.on("end", () => {
    let hit = null;
    try { const p = JSON.parse(raw); hit = check(p.tool_name, p.tool_input); } catch { process.exit(0); }
    if (hit) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason(hit) } }));
    process.exit(0);
  });
}
module.exports = { check, isSecretFile };
