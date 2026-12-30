"""Job queue for the server: priority first, one GPU worker by default.

A job is: decode the segment -> check the mix (solo or band) -> separate the phin when needed (Demucs,
CUDA when available) -> transcribe. Clients submit, then poll ``status()`` for queue position and step.
Every finished job appends a line to ``<data>/joblog.jsonl`` (timings, device) for capacity and cost.
"""

from __future__ import annotations

import heapq
import itertools
import json
import logging
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger("melodify.jobs")


class JobError(RuntimeError):
    """A failure whose message is written for the user; any other exception text stays in the log."""


STEP_TH = {
    "queued": "รอคิว",
    "decode": "อ่านเสียง",
    "check": "ตรวจเสียงก่อนถอด",
    "separate": "แยกเสียงพิณออกจากวง",
    "transcribe": "ถอดโน้ต",
    "done": "เสร็จแล้ว",
    "error": "ไม่สำเร็จ",
}


@dataclass
class Job:
    id: str
    priority: int
    owner: str | None
    params: dict
    submission_id: str | None = None
    created: float = field(default_factory=time.time)
    status: str = "queued"  # queued | running | done | error
    step: str = "queued"
    started: float | None = None
    finished: float | None = None
    result: dict | None = None
    error: str | None = None
    timings: dict = field(default_factory=dict)
    cancel_requested: bool = False
    result_committed: bool = False

    def public(self, position: int | None, eta_s: float | None) -> dict:
        out = {
            "id": self.id,
            "status": self.status,
            "step": self.step,
            "step_th": STEP_TH.get(self.step, self.step),
            "position": position,  # 1 = next to run; None when running/finished
            "eta_s": None if eta_s is None else round(eta_s, 1),
        }
        if self.status == "done":
            out["result"] = self.result
        if self.status == "error":
            out["error"] = self.error
        return out


Runner = Callable[[Job, Callable[[str], None]], dict]


class JobQueue:
    """Thread-based priority queue. ``runner(job, set_step)`` does the work and returns the result dict."""

    def __init__(
        self,
        runner: Runner,
        workers: int = 1,
        log_path: Path | None = None,
        keep_s: float = 3600,
        timeout_s: float = 0.0,
    ):
        self.runner = runner
        self.log_path = log_path
        self.keep_s = keep_s
        self.timeout_s = max(0.0, float(timeout_s))
        self._heap: list[tuple[int, int, str]] = []
        self._seq = itertools.count()
        self._jobs: dict[str, Job] = {}
        self._detached_running: dict[str, Job] = {}
        self._cv = threading.Condition()
        self._avg_s = 6.0  # running average job time, for /api/health
        # Work per second of audio, for the ETA; jobs that may separate are far slower, so they are tracked apart.
        self._rate = {True: 0.2, False: 0.2}
        self._threads = [threading.Thread(target=self._loop, name=f"melodify-worker-{i}", daemon=True) for i in range(workers)]
        for t in self._threads:
            t.start()

    # ------------------------------------------------------------ public

    def submit(self, params: dict, priority: int = 1, owner: str | None = None,
               submission_id: str | None = None, before_create: Callable[[], None] | None = None) -> Job:
        with self._cv:
            if submission_id is not None:
                existing = next((j for j in self._jobs.values()
                                 if j.owner == owner and j.submission_id == submission_id), None)
                if existing is not None:
                    return existing
            if before_create is not None:
                before_create()
            job = Job(id=uuid.uuid4().hex, priority=priority, owner=owner, params=params, submission_id=submission_id)
            self._jobs[job.id] = job
            heapq.heappush(self._heap, (priority, next(self._seq), job.id))
            self._cv.notify()
        return job

    def get(self, job_id: str) -> Job | None:
        with self._cv:
            return self._jobs.get(job_id)

    def find_submission(self, owner: str, submission_id: str) -> Job | None:
        with self._cv:
            return next((j for j in self._jobs.values()
                           if j.owner == owner and j.submission_id == submission_id), None)

    def active_count(self, owner: str) -> int:
        """Return count of queued and running jobs owned by ``owner``."""
        with self._cv:
            return sum(1 for j in self._jobs.values() if j.owner == owner and j.status in ("queued", "running"))

    def active_uploads(self, exclude_job_id: str | None = None) -> set[tuple[str, str]]:
        """Return uploaded audio keys still referenced by queued/running work."""
        with self._cv:
            referenced = list(self._jobs.values()) + list(self._detached_running.values())
            return {
                (str(job.params["sha"]), str(job.params["ext"]))
                for job in referenced
                if job.id != exclude_job_id and job.status in ("queued", "running")
                and job.params.get("sha") and job.params.get("ext")
            }

    def unless_active(self, sha: str, action: Callable[[], None], exclude_job_id: str | None = None) -> None:
        """Run action unless queued/running work uses sha; nothing can be queued in between."""
        with self._cv:
            if all(sha != active for active, _ext in self.active_uploads(exclude_job_id)):
                action()

    def cancel_owner(self, owner: str) -> int:
        """Cancel queued jobs for an owner and request cancellation for their running jobs."""
        now = time.time()
        cancelled: list[Job] = []
        affected = 0
        with self._cv:
            for job in list(self._jobs.values()):
                if job.owner != owner:
                    continue
                affected += 1
                if job.status == "queued":
                    job.status, job.step, job.error, job.finished = "error", "error", "งานถูกยกเลิกตามคำขอลบบัญชี", now
                    cancelled.append(job)
                    self._jobs.pop(job.id, None)
                elif job.status == "running":
                    job.cancel_requested = True
                    self._detached_running[job.id] = job
                    self._jobs.pop(job.id, None)
                else:
                    self._jobs.pop(job.id, None)
            if cancelled:
                self._heap = [entry for entry in self._heap if entry[2] not in {job.id for job in cancelled}]
                heapq.heapify(self._heap)
            self._cv.notify_all()
        for job in cancelled:
            self._log(job)
        return affected

    def cancel(self, job_id: str, owner: str) -> bool | None:
        with self._cv:
            job = self._jobs.get(job_id)
            if job is None or job.owner != owner:
                return None
            if job.cancel_requested:
                return True
            if job.status not in ("queued", "running") or job.result_committed:
                return False
            job.cancel_requested = True
            if job.status == "running":
                return True
            self._heap = [entry for entry in self._heap if entry[2] != job_id]
            heapq.heapify(self._heap)
            job.status, job.step, job.finished = "error", "cancelled", time.time()
            self._cv.notify_all()
        self._log(job)
        return True

    def forget_result_job(self, result_job_id: int, owner: str) -> int:
        """Forget completed queue records that point at a deleted persisted job."""
        with self._cv:
            ids = [jid for jid, job in self._jobs.items()
                   if job.owner == owner and isinstance(job.result, dict)
                   and job.result.get("job_id") == result_job_id]
            for jid in ids:
                self._jobs.pop(jid, None)
            return len(ids)

    def status(self, job_id: str) -> dict | None:
        with self._cv:
            job = self._jobs.get(job_id)
            if job is None:
                return None
            position = None
            eta = None
            if job.status == "queued":
                ahead = sorted(self._heap)
                position = next((i + 1 for i, (_, _, jid) in enumerate(ahead) if jid == job_id), None)
                if position is not None:
                    ahead_s = sum(self._estimate(self._jobs[jid]) for _, _, jid in ahead[:position - 1] if jid in self._jobs)
                    ahead_s += sum(self._left(j) for j in self._jobs.values() if j.status == "running")
                    eta = ahead_s / len(self._threads) + self._estimate(job)
            elif job.status == "running":
                eta = self._left(job)
            return job.public(position, eta)

    def wait(self, job_id: str, timeout: float | None = None) -> Job:
        """Block until the job finishes (for the local synchronous endpoint)."""
        deadline = None if timeout is None else time.time() + timeout
        with self._cv:
            while True:
                job = self._jobs[job_id]
                if job.status in ("done", "error"):
                    return job
                left = None if deadline is None else deadline - time.time()
                if left is not None and left <= 0:
                    return job
                self._cv.wait(timeout=left if left is not None else 1.0)

    def stats(self) -> dict:
        with self._cv:
            return {
                "queued": len(self._heap),
                "running": sum(1 for j in self._jobs.values() if j.status == "running"),
                "workers": len(self._threads),
                "avg_job_s": round(self._avg_s, 2),
            }

    # ------------------------------------------------------------ worker

    def _loop(self) -> None:
        while True:
            with self._cv:
                while not self._heap:
                    self._cv.wait()
                _, _, job_id = heapq.heappop(self._heap)
                job = self._jobs[job_id]
                job.status, job.started = "running", time.time()
            self._run(job)
            self._cleanup()

    @staticmethod
    def _seconds(job: Job) -> float:
        """Length of the selected audio, at least 30 s (also the guess when it is not known)."""
        try:
            return max(30.0, float(job.params["end"]) - float(job.params.get("start") or 0.0))
        except (KeyError, TypeError, ValueError):
            return 30.0

    def _estimate(self, job: Job) -> float:
        return self._rate[job.params.get("separation") != "none"] * self._seconds(job)

    def _left(self, job: Job) -> float:
        return max(0.5, self._estimate(job) - (time.time() - (job.started or time.time())))

    def _job_timeout(self, job: Job) -> float:
        """timeout_s is the budget for 30 s of audio; longer selections get proportionally more."""
        return self.timeout_s * (self._seconds(job) / 30.0)

    def _run(self, job: Job) -> None:
        started_mono = time.monotonic()
        limit = self._job_timeout(job)

        def set_step(step: str) -> None:
            if limit > 0 and (time.monotonic() - started_mono) > limit:
                raise JobError("งานใช้เวลานานเกินกำหนด")
            with self._cv:
                if job.cancel_requested:
                    raise RuntimeError("Job cancelled")
                job.step = step

        try:
            result = self.runner(job, set_step)
            with self._cv:
                if job.cancel_requested:
                    raise RuntimeError("Job cancelled")
                job.result, job.status, job.step = result, "done", "done"
        except Exception as e:  # noqa: BLE001 - reported to the client, logged here
            with self._cv:
                job.status = "error"
                job.step = "cancelled" if job.cancel_requested else "error"
                job.error = None if job.cancel_requested else _friendly(e)
            if not job.cancel_requested:
                log.exception("job %s failed", job.id)
        finally:
            with self._cv:
                job.finished = time.time()
                took = job.finished - (job.started or job.finished)
                if job.status == "done":
                    self._avg_s = 0.8 * self._avg_s + 0.2 * took
                    kind = job.params.get("separation") != "none"
                    self._rate[kind] = 0.8 * self._rate[kind] + 0.2 * took / self._seconds(job)
                self._cv.notify_all()
            self._log(job)
            with self._cv:
                self._detached_running.pop(job.id, None)

    def _log(self, job: Job) -> None:
        if not self.log_path:
            return
        line = {
            "id": job.id,
            "created": round(job.created, 3),
            "wait_s": round((job.started or job.created) - job.created, 3),
            "run_s": round((job.finished or 0) - (job.started or 0), 3),
            "status": job.status,
            "priority": job.priority,
            "timings": job.timings,
        }
        try:
            with open(self.log_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(line, ensure_ascii=False) + "\n")
        except OSError:
            log.warning("could not write %s", self.log_path)

    def _cleanup(self) -> None:
        """Forget finished jobs after keep_s (results are also cached on disk)."""
        cutoff = time.time() - self.keep_s
        with self._cv:
            for jid in [j.id for j in self._jobs.values() if j.finished and j.finished < cutoff]:
                del self._jobs[jid]


def _friendly(e: Exception) -> str:
    import subprocess

    if isinstance(e, subprocess.CalledProcessError):
        return "อ่านไฟล์เสียงไม่ได้ ลองไฟล์ mp3, m4a, wav หรือ mp4"
    return str(e) if isinstance(e, JobError) else "ถอดเสียงไม่สำเร็จ ลองใหม่อีกครั้ง"
