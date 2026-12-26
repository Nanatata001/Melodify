import threading
import time

import pytest

from melodify import config
from melodify.config import Settings
from melodify.jobs import Job, JobError, JobQueue


def test_submission_id_is_atomic_scoped_and_forgotten():
    from concurrent.futures import ThreadPoolExecutor

    q = JobQueue(lambda job, step: {}, workers=0)
    with ThreadPoolExecutor(max_workers=12) as pool:
        jobs = list(pool.map(lambda _: q.submit({}, owner="alice", submission_id="same-id-1"), range(30)))
    assert len({job.id for job in jobs}) == 1
    assert q.submit({}, owner="bob", submission_id="same-id-1").id != jobs[0].id
    assert q.cancel(jobs[0].id, "alice")
    assert q.submit({}, owner="alice", submission_id="same-id-1").id == jobs[0].id
    q.cancel_owner("alice")
    assert q.submit({}, owner="alice", submission_id="same-id-1").id != jobs[0].id


def test_priority_jumps_the_queue():
    gate = threading.Event()
    order: list[str] = []

    def runner(job, set_step):
        if job.params["name"] == "first":
            gate.wait(5)  # keep the single worker busy while the others queue
        order.append(job.params["name"])
        return {"ok": True}

    q = JobQueue(runner, workers=1)
    a = q.submit({"name": "first"}, priority=1)
    time.sleep(0.05)
    b = q.submit({"name": "student"}, priority=1)
    c = q.submit({"name": "presenter"}, priority=0)
    assert q.status(b.id)["position"] == 2
    assert q.status(c.id)["position"] == 1
    gate.set()
    for j in (a, b, c):
        assert q.wait(j.id, timeout=5).status == "done"
    assert order == ["first", "presenter", "student"]


def test_errors_are_reported_not_raised():
    def runner(job, set_step):
        set_step("transcribe")
        raise JobError("boom") if job.params else ValueError("/srv/private/path")

    q = JobQueue(runner, workers=1)
    shown = q.submit({"ours": True})
    assert q.wait(shown.id, timeout=5).status == "error"
    assert q.status(shown.id)["error"] == "boom"
    hidden = q.submit({})
    assert q.wait(hidden.id, timeout=5).status == "error"
    assert "private" not in q.status(hidden.id)["error"]


def test_settings_priority_and_demo_mode():
    s = Settings(priority_emails=frozenset({"me@msu.ac.th"}), demo_only=True)
    assert s.priority_of("ME@msu.ac.th") == 0
    assert s.priority_of("other@msu.ac.th") == 1
    assert s.may_submit("me@msu.ac.th")
    assert not s.may_submit("other@msu.ac.th")
    assert Settings().may_submit("anyone@msu.ac.th")


def test_active_count_tracks_queued_and_running_per_owner():
    gate = threading.Event()
    started = threading.Event()

    def runner(job, set_step):
        started.set()
        gate.wait(5)
        return {"ok": True}

    q = JobQueue(runner, workers=1)
    a1 = q.submit({"n": 1}, owner="alice@msu.ac.th")
    assert started.wait(2)
    a2 = q.submit({"n": 2}, owner="alice@msu.ac.th")
    b1 = q.submit({"n": 3}, owner="bob@msu.ac.th")
    assert q.active_count("alice@msu.ac.th") == 2
    assert q.active_count("bob@msu.ac.th") == 1
    assert q.active_count("other@msu.ac.th") == 0
    gate.set()
    for job in (a1, a2, b1):
        assert q.wait(job.id, timeout=5).status == "done"
    assert q.active_count("alice@msu.ac.th") == 0
    assert q.active_count("bob@msu.ac.th") == 0


def test_job_timeout_fails_during_set_step():
    continued = False

    def step_runner(job, set_step):
        nonlocal continued
        time.sleep(0.08)
        set_step("transcribe")
        continued = True
        return {"stale": True}

    q1 = JobQueue(step_runner, workers=1, timeout_s=0.03)
    j1 = q1.submit({})
    done1 = q1.wait(j1.id, timeout=5)
    assert done1.status == "error"
    assert done1.error == "งานใช้เวลานานเกินกำหนด"
    assert done1.result is None
    assert continued is False


def test_job_timeout_keeps_completed_result():
    def return_runner(job, set_step):
        time.sleep(0.08)
        return {"ok": True}

    q = JobQueue(return_runner, workers=1, timeout_s=0.03)
    done = q.wait(q.submit({}).id, timeout=5)
    assert done.status == "done"
    assert done.result == {"ok": True}


def test_job_timeout_scales_with_selected_length():
    def runner(job, set_step):
        time.sleep(0.08)
        set_step("transcribe")
        return {"ok": True}

    q = JobQueue(runner, workers=1, timeout_s=0.03)
    # 30 s of audio keeps the base budget and times out; 150 s gets 5x (0.15 s) and finishes.
    short = q.wait(q.submit({"start": 0, "end": 30}).id, timeout=5)
    long = q.wait(q.submit({"start": 10, "end": 160}).id, timeout=5)
    assert short.status == "error"
    assert long.status == "done"
    # A bare Job, not q.submit(): a queued job would time out after the test and log into the next one.
    assert q._job_timeout(Job(id="x", priority=0, owner=None, params={"start": "x", "end": None})) == 0.03


def test_settings_limits_and_hmac_env(monkeypatch):
    monkeypatch.setattr(config, "load_env_file", lambda *_args, **_kw: None)
    for var in (
        "MELODIFY_MAX_UPLOAD_MB",
        "MELODIFY_MAX_SEGMENT_S",
        "MELODIFY_MAX_ACTIVE_PER_USER",
        "MELODIFY_RATE_LIMIT_PER_MIN",
        "MELODIFY_JOB_TIMEOUT_S",
        "MELODIFY_HMAC_SECRET",
    ):
        monkeypatch.delenv(var, raising=False)
    defaults = config.settings()
    assert defaults.max_upload_mb == 120
    assert defaults.max_segment_s == 600.0
    assert defaults.max_active_per_user == 3
    assert defaults.rate_limit_per_min == 12
    assert defaults.job_timeout_s == 180.0
    assert defaults.hmac_secret == ""

    monkeypatch.setenv("MELODIFY_MAX_UPLOAD_MB", "0")
    monkeypatch.setenv("MELODIFY_MAX_SEGMENT_S", "0.2")
    monkeypatch.setenv("MELODIFY_MAX_ACTIVE_PER_USER", "0")
    monkeypatch.setenv("MELODIFY_RATE_LIMIT_PER_MIN", "0")
    monkeypatch.setenv("MELODIFY_JOB_TIMEOUT_S", "0")
    monkeypatch.setenv("MELODIFY_HMAC_SECRET", "  my-secret  ")
    clamped = config.settings()
    assert clamped.max_upload_mb == 1
    assert clamped.max_segment_s == 1.0
    assert clamped.max_active_per_user == 0
    assert clamped.rate_limit_per_min == 0
    assert clamped.job_timeout_s == 0.0
    assert clamped.hmac_secret == "my-secret"


def test_eta_grows_with_clip_length_and_tracks_separation_apart():
    release = threading.Event()
    q = JobQueue(lambda job, set_step: release.wait(5) and {}, workers=1)
    q._rate = {True: 2.0, False: 0.1}
    running = q.submit({"start": 0, "end": 60, "separation": "none"})
    while q.status(running.id)["status"] != "running":
        time.sleep(0.01)
    solo = q.submit({"start": 0, "end": 60, "separation": "none"})
    band = q.submit({"start": 10, "end": 70, "separation": "auto"})
    assert q.status(running.id)["eta_s"] == pytest.approx(6, abs=1)
    assert q.status(solo.id)["eta_s"] == pytest.approx(12, abs=1)
    assert q.status(band.id)["eta_s"] == pytest.approx(132, abs=1)
    release.set()
    q.wait(band.id, timeout=5)
    assert q._rate[False] < 0.1  # the fast solo jobs only moved their own average
    assert q._rate[True] == pytest.approx(1.6, abs=0.05)
