"""Run the Service Usage Dashboard API and Vite development server together."""

from __future__ import annotations

import argparse
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parent
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
IS_WINDOWS = os.name == "nt"


def get_backend_python() -> Path:
    """Return the project virtualenv interpreter for the current platform."""
    relative_path = (
        Path("Scripts") / "python.exe" if IS_WINDOWS else Path("bin") / "python"
    )
    interpreter = BACKEND / ".venv" / relative_path
    if not interpreter.is_file():
        raise FileNotFoundError(
            f"Backend virtual environment not found at {interpreter}. "
            "Create backend/.venv and install backend/requirements.txt first."
        )
    return interpreter


def get_vite_command() -> list[str]:
    """Run Vite's installed CLI directly, avoiding shell-specific npm wrappers."""
    node_path = shutil.which("node")
    if node_path is None:
        raise FileNotFoundError("Node.js was not found. Install Node.js and npm first.")
    vite_cli = FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"
    if not vite_cli.is_file():
        raise FileNotFoundError(
            f"Vite was not found at {vite_cli}. Run npm ci in the frontend directory first."
        )
    return [node_path, str(vite_cli), "--host", "127.0.0.1"]


def stop_processes(processes: list[subprocess.Popen[bytes]]) -> None:
    """Stop both launched process trees, with a forceful fallback if needed."""
    for process in processes:
        if process.poll() is not None:
            continue
        try:
            if IS_WINDOWS:
                process.send_signal(signal.CTRL_BREAK_EVENT)
            else:
                os.killpg(process.pid, signal.SIGTERM)
        except (OSError, ProcessLookupError):
            pass

    deadline = time.monotonic() + 4
    for process in processes:
        remaining = max(0.0, deadline - time.monotonic())
        try:
            process.wait(timeout=remaining)
        except subprocess.TimeoutExpired:
            if IS_WINDOWS:
                subprocess.run(
                    ["taskkill", "/PID", str(process.pid), "/T", "/F"],
                    check=False,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            else:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except (OSError, ProcessLookupError):
                    pass
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def handle_shutdown_signal(_signum: int, _frame: object | None) -> None:
    """Turn termination signals into a normal exit so child cleanup runs."""
    raise KeyboardInterrupt


def main() -> int:
    parser = argparse.ArgumentParser(description="Run both dashboard development servers.")
    parser.add_argument(
        "--api-port",
        type=int,
        default=8000,
        help="FastAPI port (default: 8000)",
    )
    args = parser.parse_args()
    if not 1 <= args.api_port <= 65535:
        parser.error("--api-port must be between 1 and 65535")

    shutdown_signals = [signal.SIGINT, signal.SIGTERM]
    if hasattr(signal, "SIGBREAK"):
        shutdown_signals.append(signal.SIGBREAK)
    for shutdown_signal in shutdown_signals:
        signal.signal(shutdown_signal, handle_shutdown_signal)

    try:
        backend_python = get_backend_python()
        vite_command = get_vite_command()
    except FileNotFoundError as exc:
        print(f"Startup error: {exc}", file=sys.stderr)
        return 1

    commands = [
        (
            "FastAPI",
            [
                str(backend_python),
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                str(args.api_port),
            ],
            BACKEND,
            None,
        ),
        ("Vite", vite_command, FRONTEND, {
            **os.environ,
            "VITE_API_BASE": f"http://127.0.0.1:{args.api_port}",
        }),
    ]
    creation_flags = subprocess.CREATE_NEW_PROCESS_GROUP if IS_WINDOWS else 0
    processes: list[subprocess.Popen[bytes]] = []

    try:
        for name, command, working_directory, environment in commands:
            print(f"Starting {name}...", flush=True)
            process = subprocess.Popen(
                command,
                cwd=working_directory,
                env=environment,
                creationflags=creation_flags,
                start_new_session=not IS_WINDOWS,
            )
            processes.append(process)

        print("\nDashboard: http://127.0.0.1:5173", flush=True)
        print(f"API docs:  http://127.0.0.1:{args.api_port}/docs", flush=True)
        print("Press Ctrl+C to stop both servers.\n", flush=True)

        while True:
            for process in processes:
                return_code = process.poll()
                if return_code is not None:
                    return return_code
            time.sleep(0.25)
    except KeyboardInterrupt:
        print("\nStopping dashboard servers...", flush=True)
        return 0
    except OSError as exc:
        print(f"Startup error: {exc}", file=sys.stderr)
        return 1
    finally:
        stop_processes(processes)


if __name__ == "__main__":
    raise SystemExit(main())
