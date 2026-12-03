"""Local schema checks; these do not stand in for remote D1 testing."""

from pathlib import Path
import sqlite3
import unittest


class SchemaTest(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.execute("PRAGMA foreign_keys=ON")
        self.db.executescript(Path(__file__).with_name("001_accounts_projects.sql").read_text(encoding="utf-8"))
        self.db.execute("INSERT INTO accounts(owner, google_subject, email, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)",
                        ("google:1", "1", "one@example.test", "2026-01-01", "2026-01-01"))
        self.db.execute("INSERT INTO projects_v2(id, owner, name, instrument, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                        ("p1", "google:1", "Test", "phin", "2026-01-01", "2026-01-01"))

    def tearDown(self):
        self.db.close()

    def add_section(self, **overrides):
        value = {"id": "s1", "project_id": "p1", "position": 0, "name": "Part", "start_s": 0,
                 "end_s": 10, "speed": 1, "loop_start_s": None, "loop_end_s": None,
                 "content_json": "{}", "created_at": "2026-01-01", "updated_at": "2026-01-01"}
        value.update(overrides)
        keys = ", ".join(value)
        marks = ", ".join("?" for _ in value)
        self.db.execute(f"INSERT INTO project_sections_v2 ({keys}) VALUES ({marks})", tuple(value.values()))

    def test_account_deletion_cascades_private_records(self):
        self.add_section()
        self.db.execute("INSERT INTO account_sessions VALUES (?, ?, ?, ?)", ("digest", "google:1", 200, 100))
        self.db.execute("DELETE FROM accounts WHERE owner = ?", ("google:1",))
        for table in ("projects_v2", "project_sections_v2", "account_sessions"):
            self.assertEqual(self.db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)

    def test_invalid_snapshot_and_loop_rejected(self):
        for values in ({"content_json": "invalid"}, {"loop_start_s": 3},
                       {"loop_start_s": 3, "loop_end_s": 11}, {"end_s": 601}):
            with self.subTest(values=values), self.assertRaises(sqlite3.IntegrityError):
                self.add_section(**values)

    def test_duplicate_order_and_unknown_owner_rejected(self):
        self.add_section()
        with self.assertRaises(sqlite3.IntegrityError):
            self.add_section(id="s2")
        with self.assertRaises(sqlite3.IntegrityError):
            self.db.execute("INSERT INTO projects_v2(id, owner, name, instrument, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                            ("p2", "unknown", "Test", "phin", "2026", "2026"))


if __name__ == "__main__":
    unittest.main()
