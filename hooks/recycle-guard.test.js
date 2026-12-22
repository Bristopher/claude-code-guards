// node ~/.claude/hooks/recycle-guard.test.js   (parses command text only, runs and deletes nothing)
const { check } = require("./recycle-guard.js");
const assert = require("assert");
const { spawnSync } = require("child_process");
const path = require("path");

const SCRATCH = "C:\\Temp\\Claude-Workspace\\claude\\s\\1\\scratchpad";
const cases = [
  // tool, command, blocked, cwd
  ["Bash", "rm -rf build", true],
  ["Bash", "rm -f notes.txt", true],
  ["Bash", "cd /c/work && rm -rf out", true],
  ["Bash", "sudo rm x", true],
  ["Bash", "FOO=1 rm x", true],
  ["Bash", "/usr/bin/rm x", true],
  ["Bash", "ls *.tmp | xargs rm -f", true],
  ["Bash", "if [ -f x ]; then rm x; fi", true],
  ["Bash", "for f in a b; do rm \"$f\"; done", true],
  ["Bash", "echo hi\nrm x", true],
  ["Bash", "echo $(rm x)", true],
  ["Bash", "unlink x", true],
  ["PowerShell", "Remove-Item -Recurse -Force .\\dist", true],
  ["PowerShell", "remove-item 'C:\\a b\\c.txt'", true],
  ["PowerShell", "Get-ChildItem *.log | Remove-Item", true],
  ["PowerShell", "if ($x) { Remove-Item $x }", true],
  ["PowerShell", "del a.txt; rd b", true],
  // scratch files may be deleted when named exactly
  ["Bash", `rm "${SCRATCH.replace(/\\/g, "/")}/a.txt"`, false],
  ["Bash", "rm -f a.txt", false, SCRATCH],
  ["Bash", "rm -f /c/Temp/Claude-Workspace/claude/s/1/scratchpad/a.txt 2>/dev/null", false],
  ["Bash", "rm -rf ../../../../../Notes", true, SCRATCH],
  ["Bash", "cd /c/work && rm a.txt", true, SCRATCH],
  ["Bash", "rm -rf $DIR", true, SCRATCH],
  ["Bash", "rm *.txt", true, SCRATCH],
  ["Bash", "rm a.txt /h/Claude/b.txt", true, SCRATCH],
  // not deletes of local files
  ["Bash", "git rm --cached x", false],
  ["Bash", "docker run --rm alpine ls", false],
  ["Bash", "docker rm old", false],
  ["Bash", "echo 'rm -rf x'", false],
  ["Bash", "git commit -m \"rm old files; rm more\"", false],
  ["Bash", "grep -n 'rm ' f | head", false],
  ["Bash", "rmdir empty", false],
  ["Bash", "echo done # rm x", false],
  ["Bash", "python ~/.claude/tools/recycle.py \"a\" --why \"rm not allowed\"", false],
  ["Bash", "ssh server bash -s <<'EOF'\nrm /tmp/x\nEOF", false],
  ["Bash", "cat > a.sh <<'EOF'\nrm x\nEOF\nrm b", true],
  ["Bash", "make 2>&1 | tail", false],
  ["PowerShell", "Remove-Item Env:\\FOO", false],
  ["PowerShell", "Remove-Item HKCU:\\Software\\X -Recurse", false],
  ["PowerShell", "$t = @'\nRemove-Item x\n'@\n$t.Length", false],
  ["PowerShell", "Get-Content removed-items.txt", false],
];
let bad = 0;
for (const [tool, cmd, want, cwd] of cases) {
  const got = !!check(tool, cmd, cwd || "C:\\work");
  if (got !== want) { bad++; console.log(`FAIL want ${want ? "block" : "allow"}: ${tool} ${JSON.stringify(cmd)}`); }
}
const run = (o) => spawnSync(process.execPath, [path.join(__dirname, "recycle-guard.js")], { input: typeof o === "string" ? o : JSON.stringify(o), encoding: "utf8" });
const deny = JSON.parse(run({ tool_name: "Bash", tool_input: { command: "rm -rf 'my dir' b" }, cwd: "C:\\work" }).stdout).hookSpecificOutput;
assert.equal(deny.permissionDecision, "deny");
assert.ok(deny.permissionDecisionReason.includes('recycle.py "my dir" "b"'));
assert.equal(run({ tool_name: "Bash", tool_input: { command: "ls" } }).stdout, "");
assert.equal(run("not json").status, 0);
console.log(bad ? `${bad} of ${cases.length} failed` : `all ${cases.length} cases and 4 live checks pass`);
process.exit(bad ? 1 : 0);
