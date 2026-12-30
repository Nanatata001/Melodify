"""Uploads survive a sweep that runs while they arrive; the length limit follows the server's memory."""

import threading

import pytest

from melodify import config
from melodify.jobs import JobQueue
from melodify.server import Store

SHA = "a" * 64


def test_sweep_keeps_an_upload_queued_after_it_started(tmp_path, monkeypatch):
    store = Store(tmp_path)
    upload = store.upload_path(SHA, ".wav")
    upload.write_bytes(b"x")  # left from an earlier job, so the sweep means to delete it
    release = threading.Event()
    queue = JobQueue(lambda job, set_step: release.wait(5) and {}, workers=1)
    real = queue.unless_active

    def submit_first(*args):  # someone sends the same audio between listing and deleting
        queue.submit({"sha": SHA, "ext": ".wav"}, before_create=lambda: upload.write_bytes(b"x"))
        real(*args)

    monkeypatch.setattr(queue, "unless_active", submit_first)
    try:
        assert store.sweep_expired_audio(queue) == 0
        assert upload.is_file()
    finally:
        release.set()


@pytest.mark.parametrize("memory_mb, seconds", [(256, 30), (512, 120), (1024, 450), (2048, 600), (None, 600)])
def test_length_limit_follows_memory(memory_mb, seconds):
    assert config.safe_segment_s(memory_mb) == seconds


def test_render_without_a_readable_limit_is_treated_as_the_smallest_plan(monkeypatch):
    monkeypatch.setattr(config.Path, "read_text", lambda self, *a, **k: "max")
    monkeypatch.setenv("RENDER", "true")
    assert config._memory_limit_mb() == 512
    monkeypatch.delenv("RENDER")
    assert config._memory_limit_mb() is None
