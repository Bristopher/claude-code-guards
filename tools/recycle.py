"""Claude's own recycle folder, kept apart from the Windows Recycle Bin. v1.1 (2026-12-22)

  recycle.py <path>... [--why "text"]   move files or folders here instead of deleting them
  recycle.py --list                     what is in here, newest first
  recycle.py --restore <id>             put one item back where it was (never overwrites)
  recycle.py --purge [--dry-run]        delete items older than KEEP_DAYS (also runs after every recycle)

An item stays on its own drive when that drive has a store, otherwise it is copied, checked, then removed.
Refuses: drive roots, the home and .claude folders, chat transcripts and their backups, .git folders, photo and video originals.
"""
import argparse, datetime as dt, json, os, pathlib, re, secrets, shutil, stat, sys

KEEP_DAYS = 30
HOME = pathlib.Path(os.environ.get("RECYCLE_HOME") or pathlib.Path.home())  # RECYCLE_STORES: one folder per drive avoids copying
_stores = os.environ.get("RECYCLE_STORES")
STORES = [pathlib.Path(p) for p in _stores.split(os.pathsep)] if _stores else [HOME / ".claude" / "recycled"]
MEDIA = {".raf", ".arw", ".dng", ".cr2", ".cr3", ".nef", ".lrcat", ".lrdata", ".mov", ".mts", ".braw", ".insv"}
ID = re.compile(r"^\d{8}-\d{6}-[0-9a-f]{4}$")
now = lambda: dt.datetime.now(dt.timezone.utc)
is_link = lambda p: os.path.islink(p) or os.path.isjunction(p)


def inside(child, parent):
    c, p = (os.path.normcase(os.path.abspath(x)) for x in (child, parent))
    return c == p or c.startswith(p.rstrip("\\/") + os.sep)


def walk(path):
    """Every file and link below path, without following links."""
    if is_link(path) or not os.path.isdir(path):
        yield path
        return
    for root, dirs, files in os.walk(path):
        for d in list(dirs):
            if is_link(os.path.join(root, d)):
                dirs.remove(d)
                yield os.path.join(root, d)
        for f in files:
            yield os.path.join(root, f)


def refuse_reason(path):
    chats = [HOME / ".claude" / "projects"]
    if path.parent == path:
        return "it is a drive root"
    for keep in [HOME, HOME / ".claude", *STORES, *chats]:
        if inside(keep, path):
            return f"it is, or holds, {keep}"
    for keep in [*STORES, *chats]:
        if inside(path, keep):
            return f"it is inside {keep}"
    if path.name.lower() == ".git":
        return "it is a git history"
    for f in walk(path):
        if os.path.splitext(f)[1].lower() in MEDIA:
            return f"it holds a photo or video original ({os.path.basename(f)})"
    return None


def tally(path):
    files = list(walk(path))
    return len(files), sum(os.lstat(f).st_size for f in files)


def remove(path):
    """Delete for good. Links are removed, never followed."""
    def writable(func, p, _):
        os.chmod(p, stat.S_IWRITE)
        func(p)
    shutil.rmtree(path, onexc=writable)


def items():
    for store in STORES:
        for d in store.iterdir() if store.is_dir() else []:
            if ID.match(d.name) and (d / "item.json").is_file():
                yield d, json.loads((d / "item.json").read_text("utf-8"))


def recycle(raw, why):
    path = pathlib.Path(os.path.abspath(raw))
    if not os.path.lexists(path):
        return f"not found: {path}"
    reason = refuse_reason(path)
    if reason:
        return f"REFUSED {path}: {reason}. Ask the user."
    same = [s for s in STORES if s.drive.lower() == path.drive.lower()]
    store = (same or STORES)[0]
    count, size = tally(path)
    if not same and any(is_link(f) for f in walk(path)):
        return f"REFUSED {path}: it holds links and would have to change drives. Ask the user."
    ident = f"{now():%Y%m%d-%H%M%S}-{secrets.token_hex(2)}"
    box = store / ident
    if not same and shutil.disk_usage(store.anchor).free < size + 5 * 2**30:
        return f"REFUSED {path}: not enough room on {store.anchor}"
    (box / "data").mkdir(parents=True)
    if not (store / ".gitignore").exists():
        (store / ".gitignore").write_text("*\n")  # never into a git repo
    # Written first, so an interrupted move still says where things belong
    (box / "item.json").write_text(json.dumps({
        "original": str(path), "recycled": now().isoformat(timespec="seconds"), "files": count, "bytes": size,
        "why": why, "session": os.environ.get("CLAUDE_CODE_SESSION_ID", ""), "pc": os.environ.get("COMPUTERNAME", ""),
    }, indent=1), "utf-8")
    dest = box / "data" / path.name
    try:
        if same:
            os.rename(path, dest)
        else:
            (shutil.copytree if path.is_dir() else shutil.copy2)(path, dest)
            if tally(dest) != (count, size):
                return f"FAILED {path}: the copy does not match, original left alone (partial copy in {box})"
            remove(path) if path.is_dir() else os.remove(path)
    except OSError as e:
        if same and not os.path.lexists(dest):
            remove(box)
        return f"FAILED {path}: {e}"
    print(f"recycled {ident}  {count} files, {size / 2**20:.1f} MB  {path}")
    return None


def restore(ident):
    for d, m in items():
        if d.name == ident:
            target = pathlib.Path(m["original"])
            if os.path.lexists(target):
                return f"not restored: {target} exists already"
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(d / "data" / target.name, target)
            remove(d)
            print(f"restored {target}")
            return None
    return f"no item {ident}"


def purge(dry):
    for d, m in list(items()):
        if now() - dt.datetime.fromisoformat(m["recycled"]) > dt.timedelta(days=KEEP_DAYS):
            print(f"{'would delete' if dry else 'expired, deleted'} {d.name}  {m['original']}")
            if not dry:
                remove(d)


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("paths", nargs="*")
    a.add_argument("--why", default="")
    a.add_argument("--list", action="store_true")
    a.add_argument("--restore", metavar="ID")
    a.add_argument("--purge", action="store_true")
    a.add_argument("--dry-run", action="store_true")
    o = a.parse_args()
    if o.list:
        for d, m in sorted(items(), key=lambda x: x[0].name, reverse=True):
            print(f"{d.name}  {m['bytes'] / 2**20:8.1f} MB  {m['original']}  | {m['why']} | chat {m['session'][:8] or '?'}")
        return 0
    if o.restore or o.purge:
        errors = [restore(o.restore)] if o.restore else [purge(o.dry_run)]
    elif o.paths:
        errors = [recycle(p, o.why) for p in o.paths]
        purge(False)
    else:
        a.error("give a path, --list, --restore or --purge")
    errors = [e for e in errors if e]
    for e in errors:
        print(e, file=sys.stderr)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
