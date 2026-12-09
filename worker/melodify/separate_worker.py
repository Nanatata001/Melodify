"""Isolated source-separation process used by the server job queue."""
import json
import sys
from pathlib import Path

from . import separate


def main() -> None:
    src, cache, method, start, end, device, result_file = sys.argv[1:]
    output = separate.isolate(Path(src), Path(cache), method,
                              float(start) if start else None,
                              float(end) if end else None, device)
    Path(result_file).write_text(json.dumps({"output": output.name, "info": separate.last_run_info()}), encoding="utf-8")


if __name__ == "__main__":
    main()
