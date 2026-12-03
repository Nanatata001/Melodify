import json

from melodify.job_metrics import summarize


def test_aggregates_without_exposing_ids_or_other_sensitive_values():
    lines = [json.dumps({"id": "private-job", "created": 0, "status": "done", "wait_s": 5,
                         "run_s": 34, "email": "person@example.com", "filename": "private.wav"}),
             json.dumps({"id": "another", "created": 10, "status": "done", "wait_s": 12, "run_s": 65}),
             json.dumps({"created": 10, "status": "error", "wait_s": None, "run_s": -1}),
             "not json", json.dumps({"created": 0, "status": "running"})]
    report = summarize(lines)
    assert report == {"days": [
        {"date_utc": "1970-01-01", "status": "done", "count": 2, "wait_under_10s": 1,
         "run_30_to_60s": 1, "wait_10_to_30s": 1, "run_60s_or_more": 1},
        {"date_utc": "1970-01-01", "status": "error", "count": 1, "wait_unknown": 1, "run_unknown": 1},
    ], "skipped_records": 2}
    assert "private" not in json.dumps(report)
    assert "person@example.com" not in json.dumps(report)


def test_rejects_unbounded_or_invalid_dates():
    assert summarize([json.dumps({"created": 1e100, "status": "done"}),
                      json.dumps({"created": True, "status": "done"})]) == {"days": [], "skipped_records": 2}
