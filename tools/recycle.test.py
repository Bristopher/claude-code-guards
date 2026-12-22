"""Tests for recycle.py. Everything happens in one temp folder with its own fake home and store."""
import json, os, pathlib, subprocess, sys, tempfile, unittest

TOOL = pathlib.Path(__file__).with_name("recycle.py")


class Recycle(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name).resolve()
        self.home, self.store, self.work = (self.root / n for n in ("home", "store", "work"))
        (self.home / ".claude" / "projects").mkdir(parents=True)
        self.work.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *args):
        env = dict(os.environ, RECYCLE_HOME=str(self.home), RECYCLE_STORES=str(self.store))
        return subprocess.run([sys.executable, str(TOOL), *map(str, args)], capture_output=True, text=True, env=env)

    def file(self, rel, text="x", base=None):
        p = (base or self.work) / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)
        return p

    def boxes(self):
        return sorted(p for p in self.store.iterdir() if p.is_dir()) if self.store.is_dir() else []

    def test_recycle_and_restore_folder(self):
        f = self.file("a/b/c.txt", "hello")
        self.assertEqual(self.run_tool(self.work / "a", "--why", "test").returncode, 0)
        self.assertFalse((self.work / "a").exists())
        self.assertIn("test", self.run_tool("--list").stdout)
        self.assertEqual(self.run_tool("--restore", self.boxes()[0].name).returncode, 0)
        self.assertEqual(f.read_text(), "hello")
        self.assertEqual(self.boxes(), [])

    def test_restore_never_overwrites(self):
        f = self.file("a.txt", "old")
        self.run_tool(f)
        f.write_text("new")
        self.assertEqual(self.run_tool("--restore", self.boxes()[0].name).returncode, 1)
        self.assertEqual(f.read_text(), "new")
        self.assertEqual(len(self.boxes()), 1)

    def test_refusals(self):
        chat = self.file(".claude/projects/p/x.jsonl", base=self.home)
        photo = self.file("shoot/DSCF1.RAF")
        git = self.file("repo/.git/HEAD")
        for p in (self.root.anchor, self.home, self.home / ".claude", chat, chat.parent, photo, photo.parent, git.parent, self.root):
            r = self.run_tool(p)
            self.assertEqual(r.returncode, 1, p)
            self.assertIn("REFUSED", r.stderr)
        self.assertTrue(chat.exists() and photo.exists() and git.exists())
        self.assertEqual(self.boxes(), [])

    def test_junction_target_is_untouched(self):
        real = self.file("real/keep.txt")
        self.file("bundle/own.txt")
        link = self.work / "bundle" / "link"
        subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(real.parent)], check=True, capture_output=True)
        self.assertEqual(self.run_tool(self.work / "bundle").returncode, 0)
        self.age(self.boxes()[0], 31)
        self.run_tool("--purge")
        self.assertEqual(self.boxes(), [])
        self.assertTrue(real.exists())

    def age(self, box, days):
        import datetime as dt
        m = json.loads((box / "item.json").read_text())
        m["recycled"] = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)).isoformat()
        (box / "item.json").write_text(json.dumps(m))

    def test_purge_only_expired_items(self):
        for n in ("old.txt", "young.txt"):
            os.chmod(self.file(n), 0o444)  # read-only files must still expire
            self.run_tool(self.work / n)
        old = next(b for b in self.boxes() if (b / "data" / "old.txt").exists())
        self.age(old, 31)
        young = next(b for b in self.boxes() if b != old)
        self.age(young, 29)
        stranger = self.store / "not-ours"
        stranger.mkdir()
        self.assertIn("would delete", self.run_tool("--purge", "--dry-run").stdout)
        self.assertTrue(old.exists())
        self.run_tool("--purge")
        self.assertEqual(self.boxes(), sorted([young, stranger]))

    def test_missing_path(self):
        self.assertEqual(self.run_tool(self.work / "nope").returncode, 1)


if __name__ == "__main__":
    unittest.main()
