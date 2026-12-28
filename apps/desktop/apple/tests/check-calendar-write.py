"""Run only the synthetic Apple calendar write fixture, offline and outside Tauri."""
from pathlib import Path
from subprocess import PIPE, Popen, run
import json
import sys
from tempfile import TemporaryDirectory

tests = Path(__file__).resolve().parent
with TemporaryDirectory(prefix="calendar-fixture-") as folder:
    root = Path(folder)
    (root / "Cargo.toml").write_text(f"""
[package]
name = "calendar-fixture"
version = "0.0.0"
edition = "2021"
publish = false
[[bin]]
name = "calendar-fixture"
path = "{tests / 'calendar_write_host.rs'}"
[dependencies]
serde = {{ version = "1", features = ["derive"] }}
serde_json = "1"
[workspace]
""")
    run(["clang++", "-fobjc-arc", "-Wall", "-Werror", "-c",
         tests.parent / "AppleCalendarWrite.mm", tests / "CalendarWriteBridge.mm"],
        cwd=root, check=True)
    run(["cargo", "rustc", "--offline", "--jobs", "1", "--target-dir", root / "target", "--",
         "-l", "framework=Foundation", "-l", "c++",
         "-C", "link-arg=AppleCalendarWrite.o", "-C", "link-arg=CalendarWriteBridge.o"],
        cwd=root, check=True)
    binary = root / "target/debug/calendar-fixture"
    if sys.argv[1:] != ["--cli"]:
        run([binary], cwd=root, check=True)
    else:
        # Terminate the writer on an ambiguous save. Each lookup starts from disk.
        writer = None
        print('{"ready":true}', flush=True)
        try:
            for line in sys.stdin:
                try:
                    message = json.loads(line)
                except ValueError:
                    message = None
                if not isinstance(message, dict):
                    print('{"error":"Rejected"}', flush=True)
                    continue
                if message.get("action") in ("recover", "legacy"):
                    response = run([binary, "cli"], cwd=root, input=line, text=True,
                                   stdout=PIPE, check=True).stdout
                else:
                    if writer is None:
                        writer = Popen([binary, "cli"], cwd=root, stdin=PIPE, stdout=PIPE, text=True)
                    writer.stdin.write(line)
                    writer.stdin.flush()
                    response = writer.stdout.readline()
                    if not response or json.loads(response).get("error") == "Unknown":
                        writer.stdin.close()
                        writer.wait()
                        writer = None
                print(response.strip() or '{"error":"Unknown"}', flush=True)
        finally:
            if writer is not None:
                writer.stdin.close()
                writer.wait()
