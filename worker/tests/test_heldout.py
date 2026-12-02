import json

from melodify.heldout import load_manifest, main, validate


def _row(clip, split="dev", source=None, category="solo", instrument="phin"):
    return {
        "clip": clip,
        "instrument": instrument,
        "source": source or f"https://example.com/{clip}",
        "split": split,
        "category": category,
    }


def _write_json(path, rows):
    path.write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
    return path


def test_valid_manifest_has_no_errors(tmp_path):
    rows = [_row("a", "dev"), _row("b", "test", category="solo")]
    errors, _ = validate(rows)
    assert errors == []


def test_missing_split_is_error(tmp_path):
    row = _row("a")
    del row["split"]
    errors, _ = validate([row])
    assert any("missing 'split'" in e for e in errors)


def test_empty_split_is_error(tmp_path):
    errors, _ = validate([_row("a", split="")])
    assert any("missing 'split'" in e for e in errors)


def test_bad_split_value_is_error(tmp_path):
    errors, _ = validate([_row("a", split="train")])
    assert any("dev or test" in e for e in errors)


def test_same_source_in_dev_and_test_is_refused(tmp_path):
    rows = [
        _row("a", "dev", source="https://example.com/video1"),
        _row("b", "test", source="https://example.com/video1"),
    ]
    errors, _ = validate(rows)
    assert any("both dev and test" in e and "video1" in e for e in errors)


def test_same_source_within_one_split_is_allowed(tmp_path):
    rows = [
        _row("a", "dev", source="v1"),
        _row("b", "dev", source="v1"),
        _row("c", "test", source="v2"),
    ]
    errors, _ = validate(rows)
    assert errors == []


def test_duplicate_clip_is_error(tmp_path):
    errors, _ = validate([_row("a"), _row("a", "test")])
    assert any("duplicate" in e for e in errors)


def test_unknown_category_is_error(tmp_path):
    errors, _ = validate([_row("a", "test", category="jazz")])
    assert any("unknown category" in e for e in errors)


def test_cli_missing_split_exits_1(tmp_path):
    row = _row("a")
    del row["split"]
    path = _write_json(tmp_path / "m.json", [row])
    assert main([str(path)]) == 1


def test_cli_overlap_exits_1(tmp_path):
    path = _write_json(
        tmp_path / "m.json",
        [_row("a", "dev", source="v1"), _row("b", "test", source="v1")],
    )
    assert main([str(path)]) == 1


def test_cli_short_test_set_warns_and_strict_exits_2(tmp_path, capsys):
    path = _write_json(tmp_path / "m.json", [_row("a", "dev"), _row("b", "test", category="solo")])
    assert main([str(path)]) == 0
    out = capsys.readouterr().out
    assert "solo" in out and "1/4" in out
    assert main([str(path), "--strict"]) == 2


def test_csv_manifest_is_read(tmp_path):
    path = tmp_path / "m.csv"
    path.write_text(
        "clip,instrument,source,split,category\n"
        "a,phin,v1,dev,solo\n"
        "b,phin,v2,test,slow\n",
        encoding="utf-8",
    )
    rows = load_manifest(path)
    assert [r["split"] for r in rows] == ["dev", "test"]
    errors, _ = validate(rows)
    assert errors == []


def test_csv_without_split_column_is_error(tmp_path):
    path = tmp_path / "m.csv"
    path.write_text("clip,instrument,source,category\na,phin,v1,solo\n", encoding="utf-8")
    errors, _ = validate(load_manifest(path))
    assert any("missing 'split'" in e for e in errors)


def test_json_wrapped_in_clips_key(tmp_path):
    path = tmp_path / "m.json"
    path.write_text(json.dumps({"clips": [_row("a", "test")]}), encoding="utf-8")
    assert [r["clip"] for r in load_manifest(path)] == ["a"]


def test_unreadable_manifest_exits_1(tmp_path):
    path = tmp_path / "bad.json"
    path.write_text("{not json", encoding="utf-8")
    assert main([str(path)]) == 1
