"""Score a transcription system on the eval set.

    worker\\.venv\\Scripts\\python.exe eval\\run.py --system baseline            # dev set
    worker\\.venv\\Scripts\\python.exe eval\\run.py --system baseline --split test

See eval/README.md.
"""

import sys

from melodify.evalrun import run

if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")  # Thai output even when piped
    sys.exit(run())
