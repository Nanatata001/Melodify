"""30-user concurrent priority-queue load test for Melodify.

Usage (from worker/):
    .venv\\Scripts\\python.exe scripts\\load_test.py --local
    .venv\\Scripts\\python.exe scripts\\load_test.py --url https://staging.example.com --token <bearer>
    .venv\\Scripts\\python.exe scripts\\load_test.py --url https://staging.example.com --token <bearer> --submit
"""

from __future__ import annotations

import argparse
import io
import itertools
import json
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
import wave
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

WORKER_ROOT = Path(__file__).resolve().parents[1]
if str(WORKER_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKER_ROOT))

from melodify.config import Settings  # noqa: E402
from melodify.jobs import Job, JobQueue  # noqa: E402


@dataclass
class JobRecord:
    user: str
    is_priority: bool
    priority: int
    status: str
    wait_ms: float
    run_ms: float
    total_ms: float
    enqueued_pc: float
    started_pc: float | None
    finished_pc: float | None
    start_seq: int | None
    error: str | None = None


def _stats(values: list[float]) -> tuple[float, float]:
    if not values:
        return 0.0, 0.0
    return sum(values) / len(values), max(values)


def _print_summary(
    mode: str,
    records: list[JobRecord],
    wall_ms: float,
    verdict_ok: bool,
    reasons: list[str],
    extra_lines: list[str] | None = None,
) -> None:
    total = len(records)
    succeeded = sum(1 for r in records if r.status == "done")
    failed = total - succeeded
    prio = [r for r in records if r.is_priority]
    norm = [r for r in records if not r.is_priority]
    prio_avg_wait, prio_max_wait = _stats([r.wait_ms for r in prio])
    norm_avg_wait, norm_max_wait = _stats([r.wait_ms for r in norm])
    prio_avg_tot, _ = _stats([r.total_ms for r in prio])
    norm_avg_tot, _ = _stats([r.total_ms for r in norm])

    print(f"=== Melodify Load Test ({mode}) ===")
    if extra_lines:
        for line in extra_lines:
            print(line)
    print(f"Total jobs      : {total} (priority={len(prio)}, normal={len(norm)})")
    print(f"Succeeded/Failed: {succeeded} succeeded / {failed} failed")
    if prio:
        print(f"Priority wait   : avg={prio_avg_wait:.1f} ms  max={prio_max_wait:.1f} ms  (avg total={prio_avg_tot:.1f} ms)")
    if norm:
        print(f"Normal wait     : avg={norm_avg_wait:.1f} ms  max={norm_max_wait:.1f} ms  (avg total={norm_avg_tot:.1f} ms)")
    print(f"Total wall time : {wall_ms:.1f} ms")
    verdict = "PASS" if verdict_ok else "FAIL"
    print(f"Verdict         : {verdict}")
    for reason in reasons:
        print(f"  - {reason}")


def run_local(
    users: int,
    priority_users: int,
    job_ms: float,
    workers: int,
    timeout_s: float,
) -> int:
    """Run an in-process concurrent burst against JobQueue and verify priority ordering."""
    if users < 1 or workers < 1 or priority_users < 0 or priority_users > users or job_ms < 0:
        print("Invalid parameters: require users>=1, workers>=1, 0<=priority_users<=users, job_ms>=0")
        return 1

    priority_emails = frozenset(f"priority-{i}@msu.ac.th" for i in range(priority_users))
    cfg = Settings(priority_emails=priority_emails)

    # Put normal users first in thread creation order so priority threads do not benefit from spawn order.
    emails = [f"user-{i}@msu.ac.th" for i in range(users - priority_users)] + sorted(priority_emails)

    timing_lock = threading.Lock()
    seq_counter = itertools.count()
    run_meta: dict[str, dict[str, float | int]] = {}
    job_s = job_ms / 1000.0

    def runner(job: Job, set_step) -> dict:
        started_pc = time.perf_counter()
        order = next(seq_counter)
        with timing_lock:
            run_meta[job.id] = {"started_pc": started_pc, "start_seq": order}
        set_step("decode")
        if job_s > 0:
            time.sleep(job_s / 3)
        set_step("transcribe")
        if job_s > 0:
            time.sleep(2 * job_s / 3)
        finished_pc = time.perf_counter()
        with timing_lock:
            run_meta[job.id]["finished_pc"] = finished_pc
        return {"ok": True, "user": job.owner}

    queue = JobQueue(runner, workers=workers)
    barrier = threading.Barrier(users)
    records: list[JobRecord] = []
    rec_lock = threading.Lock()
    submit_errors: list[str] = []

    def client_task(idx: int, email: str) -> None:
        try:
            barrier.wait(timeout=timeout_s)
        except threading.BrokenBarrierError as exc:
            with rec_lock:
                submit_errors.append(f"{email}: barrier timeout ({exc})")
            return

        prio = cfg.priority_of(email)
        t_submit = time.perf_counter()
        job = queue.submit({"client_idx": idx, "user": email}, priority=prio, owner=email)
        enqueued_pc = time.perf_counter()
        done = queue.wait(job.id, timeout=timeout_s)
        done_pc = time.perf_counter()

        with timing_lock:
            meta = run_meta.get(job.id, {})
        started_pc = float(meta["started_pc"]) if "started_pc" in meta else None
        finished_pc = float(meta["finished_pc"]) if "finished_pc" in meta else None
        start_seq = int(meta["start_seq"]) if "start_seq" in meta else None

        wait_ms = ((started_pc - t_submit) * 1000.0) if started_pc is not None else (done_pc - t_submit) * 1000.0
        run_ms = ((finished_pc - started_pc) * 1000.0) if (started_pc is not None and finished_pc is not None) else 0.0
        total_ms = (done_pc - t_submit) * 1000.0

        rec = JobRecord(
            user=email,
            is_priority=(prio == 0),
            priority=prio,
            status=done.status,
            wait_ms=wait_ms,
            run_ms=run_ms,
            total_ms=total_ms,
            enqueued_pc=enqueued_pc,
            started_pc=started_pc,
            finished_pc=finished_pc,
            start_seq=start_seq,
            error=done.error,
        )
        with rec_lock:
            records.append(rec)

    wall_start = time.perf_counter()
    threads = [threading.Thread(target=client_task, args=(i, email), daemon=True) for i, email in enumerate(emails)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=timeout_s + 5.0)
    wall_ms = (time.perf_counter() - wall_start) * 1000.0

    reasons: list[str] = []
    verdict_ok = True

    if submit_errors:
        verdict_ok = False
        reasons.extend(submit_errors)
    if len(records) != users:
        verdict_ok = False
        reasons.append(f"Expected {users} completed records, got {len(records)}")

    failed = [r for r in records if r.status != "done"]
    if failed:
        verdict_ok = False
        reasons.append(f"{len(failed)} job(s) failed (first error: {failed[0].error})")

    prio_recs = [r for r in records if r.is_priority]
    norm_recs = [r for r in records if not r.is_priority]

    # Verify queue priority: no normal job popped after a priority job entered the queue may start before it.
    inversions = 0
    for p in prio_recs:
        for n in norm_recs:
            if p.start_seq is None or n.start_seq is None or n.started_pc is None:
                continue
            if n.started_pc > p.enqueued_pc and n.start_seq < p.start_seq:
                inversions += 1

    if inversions > 0:
        verdict_ok = False
        reasons.append(f"Detected {inversions} priority inversion(s) among queued jobs")

    # Verify completion ordering relative to queued normal jobs (excluding at most `workers` already-running jobs).
    if prio_recs and norm_recs and all(r.finished_pc is not None and r.started_pc is not None for r in records):
        last_prio_finished = max(r.finished_pc for r in prio_recs if r.finished_pc is not None)
        normal_started_before_prio_done = [r for r in norm_recs if (r.started_pc or 0.0) < last_prio_finished]
        if len(normal_started_before_prio_done) > workers:
            verdict_ok = False
            reasons.append(
                f"{len(normal_started_before_prio_done)} normal jobs started before all priority jobs finished "
                f"(expected <= {workers} initial worker slot(s))"
            )

    if prio_recs and norm_recs and job_ms > 0 and users > priority_users + workers:
        prio_avg, _ = _stats([r.wait_ms for r in prio_recs])
        norm_avg, _ = _stats([r.wait_ms for r in norm_recs])
        if prio_avg >= norm_avg:
            verdict_ok = False
            reasons.append(f"Priority avg wait ({prio_avg:.1f} ms) was not faster than normal avg wait ({norm_avg:.1f} ms)")

    if verdict_ok:
        reasons.append("All jobs succeeded; priority jobs jumped ahead of queued normal jobs.")

    _print_summary(
        mode=f"local, workers={workers}, job_ms={job_ms:.0f}",
        records=records,
        wall_ms=wall_ms,
        verdict_ok=verdict_ok,
        reasons=reasons,
    )
    return 0 if verdict_ok else 1


def _silent_wav_bytes(duration_s: float = 0.5, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    n_frames = max(1, int(duration_s * sample_rate))
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x00\x00" * n_frames)
    return buf.getvalue()


def _encode_multipart(fields: dict[str, str], file_field: tuple[str, str, bytes, str]) -> tuple[bytes, str]:
    boundary = f"----MelodifyLoadTest{uuid.uuid4().hex}"
    parts: list[bytes] = []
    for k, v in fields.items():
        parts.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{k}"\r\n\r\n'
                f"{v}\r\n"
            ).encode("utf-8")
        )
    name, filename, content, content_type = file_field
    parts.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8")
        + content
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def _http_json(
    url: str,
    method: str = "GET",
    token: str | None = None,
    body: bytes | None = None,
    content_type: str | None = None,
    timeout_s: float = 15.0,
) -> tuple[int, dict]:
    headers: dict[str, str] = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if content_type:
        headers["Content-Type"] = content_type
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            payload = {"detail": raw[:300]}
        return err.code, payload


def run_live(
    base_url: str,
    token: str | None,
    priority_token: str | None,
    submit_load: bool,
    users: int,
    priority_users: int,
    timeout_s: float,
) -> int:
    """Check /api/health on a staging server and optionally submit concurrent queue load."""
    base = base_url.rstrip("/")
    health_url = f"{base}/api/health"
    t0 = time.perf_counter()
    try:
        code, health = _http_json(health_url, timeout_s=timeout_s)
    except (urllib.error.URLError, OSError) as exc:
        print(f"=== Melodify Load Test (live: {base}) ===")
        print(f"Health check    : FAIL ({exc})")
        print("Verdict         : FAIL")
        return 1

    health_ms = (time.perf_counter() - t0) * 1000.0
    health_ok = code == 200 and bool(health.get("ok"))
    health_line = f"Health check    : {'OK' if health_ok else 'FAIL'} (HTTP {code}, {health_ms:.1f} ms, payload={health})"

    if not submit_load or not health_ok:
        print(f"=== Melodify Load Test (live: {base}) ===")
        print(health_line)
        print(f"Verdict         : {'PASS' if health_ok else 'FAIL'}")
        return 0 if health_ok else 1

    wav_bytes = _silent_wav_bytes()
    barrier = threading.Barrier(users)
    records: list[JobRecord] = []
    rec_lock = threading.Lock()
    prio_count = priority_users if priority_token else 0

    def submit_and_poll(idx: int, is_prio: bool) -> None:
        tok = priority_token if is_prio else token
        user_label = f"{'priority' if is_prio else 'user'}-{idx}"
        try:
            barrier.wait(timeout=timeout_s)
        except threading.BrokenBarrierError as exc:
            with rec_lock:
                records.append(
                    JobRecord(user_label, is_prio, 0 if is_prio else 1, "error", 0.0, 0.0, 0.0, 0.0, None, None, None, str(exc))
                )
            return

        t_submit = time.perf_counter()
        fields = {
            "instrument": "phin",
            "separation": "none",
            "consent_audio": "true",
            "consent_store_audio": "false",
            "consent_version": "load-test",
            "consent_at": datetime.now(timezone.utc).isoformat(),
        }
        body, ctype = _encode_multipart(fields, ("file", f"load-{idx}.wav", wav_bytes, "audio/wav"))
        try:
            status_code, payload = _http_json(
                f"{base}/api/queue/jobs",
                method="POST",
                token=tok,
                body=body,
                content_type=ctype,
                timeout_s=timeout_s,
            )
        except (urllib.error.URLError, OSError) as exc:
            with rec_lock:
                records.append(
                    JobRecord(user_label, is_prio, 0 if is_prio else 1, "error", 0.0, 0.0, (time.perf_counter() - t_submit) * 1000.0, 0.0, None, None, None, str(exc))
                )
            return

        if status_code != 200 or "id" not in payload:
            with rec_lock:
                records.append(
                    JobRecord(
                        user_label,
                        is_prio,
                        0 if is_prio else 1,
                        "error",
                        0.0,
                        0.0,
                        (time.perf_counter() - t_submit) * 1000.0,
                        0.0,
                        None,
                        None,
                        None,
                        f"HTTP {status_code}: {payload}",
                    )
                )
            return

        qid = str(payload["id"])
        started_pc: float | None = None
        deadline = time.perf_counter() + timeout_s
        final_status = "error"
        err_msg: str | None = "poll timeout"

        while time.perf_counter() < deadline:
            try:
                p_code, p_data = _http_json(f"{base}/api/queue/jobs/{qid}", token=tok, timeout_s=timeout_s)
            except (urllib.error.URLError, OSError) as exc:
                err_msg = str(exc)
                break
            if p_code != 200:
                err_msg = f"poll HTTP {p_code}: {p_data}"
                break
            st = p_data.get("status")
            if st == "running" and started_pc is None:
                started_pc = time.perf_counter()
            if st in ("done", "error"):
                final_status = str(st)
                err_msg = p_data.get("error")
                break
            time.sleep(0.2)

        done_pc = time.perf_counter()
        wait_ms = ((started_pc - t_submit) * 1000.0) if started_pc is not None else (done_pc - t_submit) * 1000.0
        total_ms = (done_pc - t_submit) * 1000.0
        with rec_lock:
            records.append(
                JobRecord(
                    user=user_label,
                    is_priority=is_prio,
                    priority=0 if is_prio else 1,
                    status=final_status,
                    wait_ms=wait_ms,
                    run_ms=max(0.0, total_ms - wait_ms),
                    total_ms=total_ms,
                    enqueued_pc=t_submit,
                    started_pc=started_pc,
                    finished_pc=done_pc,
                    start_seq=None,
                    error=err_msg,
                )
            )

    wall_start = time.perf_counter()
    threads = [
        threading.Thread(target=submit_and_poll, args=(i, i >= users - prio_count), daemon=True)
        for i in range(users)
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=timeout_s + 5.0)
    wall_ms = (time.perf_counter() - wall_start) * 1000.0

    failed = [r for r in records if r.status != "done"]
    verdict_ok = health_ok and len(records) == users and not failed
    reasons: list[str] = []
    if failed:
        reasons.append(f"{len(failed)} live job(s) failed (first: {failed[0].error})")
    if verdict_ok:
        reasons.append("Live health check and concurrent queue submissions succeeded.")

    _print_summary(
        mode=f"live: {base}",
        records=records,
        wall_ms=wall_ms,
        verdict_ok=verdict_ok,
        reasons=reasons,
        extra_lines=[health_line],
    )
    return 0 if verdict_ok else 1


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description="30-user concurrent priority-queue load test for Melodify")
    ap.add_argument("--local", action="store_true", help="Run in-process JobQueue simulation (default when --url is omitted)")
    ap.add_argument("--url", type=str, default=None, help="Staging server base URL for live check")
    ap.add_argument("--token", type=str, default=None, help="Bearer token for live mode")
    ap.add_argument("--priority-token", type=str, default=None, help="Optional priority user Bearer token for live --submit mode")
    ap.add_argument("--submit", action="store_true", help="In --url mode, also submit concurrent test jobs to /api/queue/jobs")
    ap.add_argument("--users", type=int, default=30, help="Concurrent simulated users (default: 30)")
    ap.add_argument("--priority-users", type=int, default=2, help="Number of priority users in burst (default: 2)")
    ap.add_argument("--job-ms", type=float, default=60.0, help="Simulated per-job duration in ms for --local (default: 60)")
    ap.add_argument("--workers", type=int, default=1, help="Worker thread count for --local (default: 1)")
    ap.add_argument("--timeout", type=float, default=30.0, help="Timeout in seconds for jobs/requests (default: 30)")
    return ap


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.url and not args.local:
        return run_live(
            base_url=args.url,
            token=args.token,
            priority_token=args.priority_token,
            submit_load=args.submit,
            users=args.users,
            priority_users=args.priority_users,
            timeout_s=args.timeout,
        )
    return run_local(
        users=args.users,
        priority_users=args.priority_users,
        job_ms=args.job_ms,
        workers=args.workers,
        timeout_s=args.timeout,
    )


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
