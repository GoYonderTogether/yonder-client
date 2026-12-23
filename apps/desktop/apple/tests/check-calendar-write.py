"""Run only the synthetic Apple calendar write fixture, offline and outside Tauri."""
from pathlib import Path
from subprocess import run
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
    run([root / "target/debug/calendar-fixture"], cwd=root, check=True)
