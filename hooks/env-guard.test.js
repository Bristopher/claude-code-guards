// node ~/.claude/hooks/env-guard.test.js   (reads no real file, only checks decisions)
const { spawnSync } = require("child_process");
const path = require("path");
const { check } = require("./env-guard.js");
const B = (command) => ["Bash", { command }];
const P = (command) => ["PowerShell", { command }];
const deny = [
  ["Read", { file_path: "C:\\work\\.env" }], ["Read", { file_path: "C:/work/.env.bak" }], ["Read", { file_path: "C:/x/.env.local" }],
  ["Read", { file_path: "C:/Users/me/.ssh/id_ed25519" }], ["Read", { file_path: "C:/x/server.pem" }], ["Read", { file_path: "C:/Users/me/.secrets/token.txt" }],
  ["Edit", { file_path: "C:/x/.env" }],
  ["Grep", { pattern: "KEY", path: "C:/work/.env", output_mode: "content" }], ["Grep", { pattern: "KEY", glob: "**/.env*", output_mode: "content" }],
  B("cat .env"), B("cd /x && head -5 app/.env.local | cut -c1-20"), B("grep KEY .env"), B("grep -n KEY < .env"), B("sudo cat /mnt/cache/appdata/runner/secrets.env"),
  B("sed -n 1,5p .env"), B("ssh -p 2222 root@server 'cat /mnt/user/appdata/x/.env'"), B("ssh root@h 'docker exec app printenv'; true") ,
  B("ssh server bash -s <<'EOF'\ncd /x\ncat .env\nEOF"), B("ssh server 'cat /x/.env'"),
  B("printenv"), B("env"), B("env | grep TOKEN"), B("sed 's/^/x/' .env"), B("ssh h 'cd /x; env'"), B("set | sort"), B("export -p"), B("printenv GITHUB_TOKEN"), B("bws secret get abc"), B("varlock load --show-all"),
  P("Get-Content .env"), P("gc C:\\x\\.env | sls KEY"), P("Get-ChildItem env:"), P("dir env:*TOKEN*"), P("Select-String KEY -Path .env"), P("varlock reveal FOO"),
];
const allow = [
  ["Read", { file_path: "C:/x/.env.schema" }], ["Read", { file_path: "C:/x/.env.example" }], ["Read", { file_path: "C:/Users/me/.ssh/id_ed25519.pub" }],
  ["Read", { file_path: "C:/x/src/env.ts" }], ["Read", { file_path: "C:/Users/me/.secrets/Save-ApiToken.ps1" }], ["Read", { file_path: "C:/x/monkey.md" }],
  ["Grep", { pattern: "KEY", path: "C:/x/.env", output_mode: "count" }], ["Grep", { pattern: "x", glob: "*.{ts,env.schema}", output_mode: "content" }],
  ["Grep", { pattern: "\\.env", path: "C:/x/src", output_mode: "content" }], ["Write", { file_path: "C:/x/.env.schema" }],
  B("cat .env.example"), B("cat .env.schema"), B("grep -c '^FOO=' .env"), B("grep -q FOO .env && echo set"), B("grep -rn '\\.env' src"), B("ls -la .env"),
  B("git check-ignore -v .env"), B("varlock run -- node app.js"), B("env FOO=1 node app.js"), B("FOO=1 node app.js"), B("set -euo pipefail"), B("set -u"),
  B("sed 's/=.*//' /x/.env"), B("sed -E 's/=.*/=<redacted>/' /x/a.env"), B("cut -d= -f1 .env"), B("env | grep -ci token"),
  B("python -c 'print(sorted(set(x)), (s.get(1) or env))'"), B("ssh server bash -s <<'EOF'\npython3 -c \"print(sorted(set(x)))\"\nEOF"),
  B("printenv PATH"), B("echo .env >> .gitignore"), B("grep -n '.env' README.md .gitignore"), B("git commit -m 'stop reading .env files'"),
  B("ssh server bash -s <<'EOF'\nT=$(sed -n 's/^T=//p' /x/secrets.env | tr -d '\"')\ncurl x\nEOF"), B("cat > notes.md <<'EOF'\ncat .env\nEOF"),
  P("$x = Get-Content .env"), P("Get-Content notes.txt"), P("Test-Path .env"), P("$env:PATH"), P("Get-ChildItem env:PATH"), P("Get-ChildItem -Filter .env*"),
];
let bad = 0;
for (const [want, list] of [[true, deny], [false, allow]]) for (const [tool, input] of list)
  if (!!check(tool, input) !== want) { bad++; console.log(`WRONG, wanted ${want ? "deny" : "allow"}: ${tool} ${JSON.stringify(input)}`); }
const live = (body) => spawnSync(process.execPath, [path.join(__dirname, "env-guard.js")], { input: body, encoding: "utf8" });
const a = live(JSON.stringify({ tool_name: "Bash", tool_input: { command: "cat .env" } }));
const b = live(JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } }));
const c = live("not json");
if (!/"deny"/.test(a.stdout) || b.stdout || c.stdout || a.status || b.status || c.status) { bad++; console.log("WRONG: live run"); }
console.log(bad ? `${bad} failed` : `all ${deny.length + allow.length} cases and 3 live checks pass`);
process.exit(bad ? 1 : 0);
