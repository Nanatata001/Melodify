import sqlite3
from contextlib import closing
from pathlib import Path

from melodify import d1_migrate, d1_sessions

SCHEMA = Path(d1_sessions.__file__).with_name("d1_session_schema.sql").read_text(encoding="utf-8")


def make_db(path: Path, rows: list[tuple[str, str]], *, unique: bool = True) -> Path:
    owner = "owner text unique not null" if unique else "owner text not null"
    with closing(sqlite3.connect(path)) as db:
        db.execute(f"create table google_members (subject text primary key, {owner})")
        db.executemany("insert into google_members values (?, ?)", rows)
        db.commit()
    return path


def export(tmp_path: Path, rows: list[tuple[str, str]], *args: str, unique: bool = True) -> tuple[int, Path]:
    db = make_db(tmp_path / "sessions.sqlite", rows, unique=unique)
    out = tmp_path / "members.sql"
    return d1_migrate.main(["--db", str(db), "--out", str(out), *args]), out


def imported(sql: str) -> dict[str, str]:
    with closing(sqlite3.connect(":memory:")) as db:
        db.executescript(SCHEMA)
        db.executescript(sql)
        return dict(db.execute("select subject, owner from auth_members"))


def test_google_and_email_owners_preserved(tmp_path):
    rows = [("sub-2", "student@msu.ac.th"), ("sub-1", "google:sub-1")]
    code, out = export(tmp_path, rows)
    assert code == 0
    assert imported(out.read_text(encoding="utf-8")) == {"sub-1": "google:sub-1", "sub-2": "student@msu.ac.th"}


def test_single_quotes_are_escaped(tmp_path):
    code, out = export(tmp_path, [("sub-1", "o'brien@msu.ac.th")])
    text = out.read_text(encoding="utf-8")
    assert code == 0
    assert "'o''brien@msu.ac.th'" in text
    assert imported(text) == {"sub-1": "o'brien@msu.ac.th"}


def test_invalid_subject_is_skipped(tmp_path, capsys):
    rows = [("good-1", "google:good-1"), ("bad subject", "google:bad"), ("", "empty@msu.ac.th")]
    code, out = export(tmp_path, rows)
    assert code == 0
    assert imported(out.read_text(encoding="utf-8")) == {"good-1": "google:good-1"}
    assert "invalid: 2" in capsys.readouterr().out


def test_duplicate_owner_exits_non_zero(tmp_path, capsys):
    rows = [("sub-1", "dup@msu.ac.th"), ("sub-2", "dup@msu.ac.th")]
    code, _ = export(tmp_path, rows, unique=False)
    assert code != 0
    assert "duplicates: 1" in capsys.readouterr().out


def test_output_is_deterministic_and_sorted(tmp_path):
    db = make_db(tmp_path / "sessions.sqlite", [("zeta", "google:zeta"), ("alpha", "a@msu.ac.th"), ("mid", "google:mid")])
    first, second = tmp_path / "first.sql", tmp_path / "second.sql"
    assert d1_migrate.main(["--db", str(db), "--out", str(first)]) == 0
    assert d1_migrate.main(["--db", str(db), "--out", str(second)]) == 0
    assert first.read_bytes() == second.read_bytes()
    text = first.read_text(encoding="utf-8")
    assert "\r" not in text
    subjects = [line.split("VALUES('", 1)[1].split("'", 1)[0] for line in text.splitlines()]
    assert subjects == ["alpha", "mid", "zeta"]


def test_stdout_contains_only_counts(tmp_path, capsys):
    code, _ = export(tmp_path, [("sub-1", "student@msu.ac.th"), ("sub-2", "google:sub-2")])
    assert code == 0
    out = capsys.readouterr().out
    assert out == "rows: 2\nwritten: 2\ninvalid: 0\nduplicates: 0\n"


def test_dry_run_writes_nothing(tmp_path, capsys):
    code, out = export(tmp_path, [("sub-1", "google:sub-1")], "--dry-run")
    assert code == 0
    assert not out.exists()
    assert "written: 1" in capsys.readouterr().out


def test_missing_database_fails_cleanly(tmp_path, capsys):
    out = tmp_path / "members.sql"
    assert d1_migrate.main(["--db", str(tmp_path / "missing.sqlite"), "--out", str(out)]) == 2
    assert not out.exists()
    assert capsys.readouterr().out == ""
