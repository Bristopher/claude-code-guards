# claude-code-guards

Two hooks for [Claude Code](https://code.claude.com) that stop common accidents before they happen:

- **recycle-guard**: when Claude runs `rm`, `Remove-Item`, `del` and the like, the command is stopped and Claude is told to use
  `recycle.py` instead. The files move to a separate recycle folder and can be restored for 30 days.
- **env-guard**: Claude cannot open `.env` files, private keys or credential files, or dump the environment, so secrets do not end
  up in a transcript. `.env.example` and `.env.schema` stay readable.

Blocking alone makes an agent try the next variation of the same command. These hooks answer with the command that *is* allowed, so
the work goes on.

## Install

Needs Node 18+ and Python 3.12+. No packages.

```
node install.js
```

This copies three files into `~/.claude`, registers the hooks in `settings.json` (with a backup) and takes effect in new sessions.
Remove the hooks with `node install.js --undo`.

## Recycling

```
python ~/.claude/tools/recycle.py build/old --why "replaced by the new build"
python ~/.claude/tools/recycle.py --list
python ~/.claude/tools/recycle.py --restore 20261222-141503-9f3a
```

Each item records where it was, why it was removed and which chat did it. It refuses drive roots, your home folder, `.git` folders,
Claude's own chat transcripts, and folders holding camera originals. Restoring never overwrites.

Items go to `~/.claude/recycled`. Set `RECYCLE_STORES` to a list of folders, one per drive, to avoid copying between drives.

## How it decides

The hooks split the command line into simple commands, with quotes, pipes, heredocs and PowerShell here-strings handled, so
`echo "rm -rf /"` or a commit message about `.env` files is not a false alarm.

## Limits

These are guard rails against accidents, not a sandbox. A script that deletes files or reads `.env` by itself is not seen, and if a
hook gets input it cannot read, it lets the command through. Developed and tested on Windows 11 with Git Bash and PowerShell; not
yet tested on macOS or Linux.

## Tests

```
node hooks/recycle-guard.test.js
node hooks/env-guard.test.js
python tools/recycle.test.py
```

MIT license.
