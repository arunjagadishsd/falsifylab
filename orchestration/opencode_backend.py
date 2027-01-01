"""Project-local OpenCode adapter for FalsifyLab's Orchestrator workflows.

Launch only from an environment with authorized OpenCode access. This adapter
does not modify OpenCode's global configuration, credentials, or permissions.
"""

from __future__ import annotations

import argparse
import asyncio
import subprocess
from pathlib import Path

MODEL = "opencode-go/deepseek-v4.1-flash"
ROOT = Path(__file__).resolve().parent.parent
SMOKE_MARKER = "FALSIFYLAB_WORKER_READY"


def _run(command: list[str], timeout: int) -> str:
    result = subprocess.run(
        command,
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )
    if result.returncode:
        # Do not echo potentially sensitive provider or authentication errors.
        raise RuntimeError(f"OpenCode exited with code {result.returncode}.")
    return result.stdout


def verify_model() -> None:
    models = _run(["opencode", "models"], timeout=60)
    if MODEL not in {line.strip() for line in models.splitlines()}:
        raise RuntimeError(f"Required model not available: {MODEL}")


def run_worker(prompt: str, *, timeout: int = 900) -> str:
    """One non-interactive worker invocation; no model fallback or shell."""
    if not prompt.strip():
        raise ValueError("Worker prompt cannot be empty.")
    return _run(
        ["opencode", "run", "--model", MODEL, "--format", "json", "--archived", prompt],
        timeout=timeout,
    )


async def worker(prompt: str, *, timeout: int = 900) -> str:
    """Async primitive compatible with the Orchestrator's parallel/pipeline."""
    return await asyncio.to_thread(run_worker, prompt, timeout=timeout)


def smoke_test() -> None:
    verify_model()
    result = _run(
        [
            "opencode", "run", "--model", MODEL, "--archived",
            "This is a read-only connectivity check. Do not call tools or edit files. "
            f"Reply with exactly {SMOKE_MARKER} and nothing else.",
        ],
        timeout=120,
    )
    if SMOKE_MARKER not in {line.strip() for line in result.splitlines()}:
        raise RuntimeError("Worker did not return the expected smoke-test marker.")
    print(f"PASS: OpenCode returned the smoke-test marker with model requested: {MODEL}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--smoke", action="store_true", help="Run a real model connectivity check.")
    options = parser.parse_args()
    if not options.smoke:
        parser.error("Specify --smoke.")
    smoke_test()
