use super::{store, Job, Result, MIB};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

pub(super) fn binary() -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let paths = &["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"];
    #[cfg(target_os = "linux")]
    let paths = &["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"];
    #[cfg(target_os = "windows")]
    let paths = &[r"C:\Program Files\ffmpeg\bin\ffmpeg.exe"];
    #[cfg(mobile)]
    let paths: &[&str] = &[];
    paths.iter().map(PathBuf::from).find(|p| p.is_file())
}
fn timestamp(s: f64) -> String {
    let ms = (s * 1000.).round() as u64;
    format!(
        "{:02}:{:02}:{:02},{:03}",
        ms / 3600000,
        ms / 60000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}
fn parse_time(s: &str) -> Option<f64> {
    let mut n = 0.;
    for part in s.replace(',', ".").split(':') {
        n = n * 60. + part.parse::<f64>().ok()?
    }
    Some(n)
}
fn subtitles(data: &str, start: f64, end: f64) -> Result<String> {
    use std::fmt::Write;
    let mut result = String::new();
    let mut count = 0;
    let mut cue = |a: f64, b: f64, text: &str| {
        if a >= 0. && b <= 604800. && a < b && a < end && b > start && !text.trim().is_empty() {
            count += 1;
            let _ = writeln!(
                result,
                "{count}\n{} --> {}\n{}\n",
                timestamp(a),
                timestamp(b),
                text.trim()
            );
        }
    };
    let data = data.trim_start_matches('\u{feff}').trim();
    if data.starts_with('{') {
        let obj: Value = serde_json::from_str(data).map_err(|_| "conversion_failed")?;
        for item in obj["body"].as_array().ok_or("conversion_failed")? {
            if let (Some(a), Some(b), Some(s)) = (
                item["from"].as_f64(),
                item["to"].as_f64(),
                item["content"].as_str(),
            ) {
                cue(a, b, s)
            }
        }
    } else {
        for block in data.replace("\r\n", "\n").split("\n\n") {
            let mut lines = block.lines();
            let Some(title) = lines.find(|l| l.contains("-->")) else {
                continue;
            };
            let Some((a, b)) = title.split_once("-->") else {
                continue;
            };
            if let (Some(a), Some(b)) = (
                parse_time(a.trim()),
                b.split_whitespace().next().and_then(parse_time),
            ) {
                cue(a, b, &lines.collect::<Vec<_>>().join("\n"))
            }
        }
    }
    if result.is_empty() {
        Err("conversion_failed")
    } else {
        Ok(result)
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn process(
    src: &Path,
    audio: Option<&Path>,
    action: &str,
    start: f64,
    end: Option<f64>,
    job: &Job,
) -> Result<Value> {
    let dir = src.parent().ok_or("file_unavailable")?;
    let work = tempfile::tempdir_in(dir).map_err(|_| "file_unavailable")?;
    let until = end.unwrap_or(86400.);
    if !(0.0..until).contains(&start) || until > 86400. || !until.is_finite() {
        return Err("invalid_input");
    }
    let ext = src
        .extension()
        .and_then(|v| v.to_str())
        .ok_or("invalid_input")?;
    if action == "subtitles" {
        if src.metadata().map_err(|_| "file_unavailable")?.len() > 2 * MIB {
            return Err("too_large");
        }
        let text = subtitles(
            &fs::read_to_string(src).map_err(|_| "conversion_failed")?,
            start,
            until,
        )?;
        let out = work.path().join("subtitles.srt");
        fs::write(&out, &text).map_err(|_| "file_unavailable")?;
        let mut result = store::save(dir, &out, "srt", job)?;
        result["text"] = Value::String(text);
        return Ok(result);
    }
    if matches!(
        (action, ext),
        ("video", "mp4" | "webm")
            | ("image", "jpg" | "png" | "webp" | "gif" | "avif")
            | ("audio", "m4a" | "mp3" | "ogg" | "wav" | "aac")
    ) && audio.is_none()
    {
        return store::describe(src, ext);
    }
    if matches!(action, "video" | "image") && audio.is_none() {
        return Err("conversion_failed");
    }
    let output_ext = match action {
        "clip" if end.is_some() && until - start <= 600. => "mp4",
        "video" if audio.is_some() => "mp4",
        "frame" => "jpg",
        "audio" => "m4a",
        _ => return Err("invalid_input"),
    };
    let output = work.path().join(format!("media.{output_ext}"));
    #[cfg(mobile)]
    {
        job.mobile(serde_json::json!({"action":action,"source":src,"audio":audio,"output":output,"start":start,"end":until}))?;
        store::save(dir, &output, output_ext, job)
    }
    #[cfg(desktop)]
    {
        let mut cmd = std::process::Command::new(binary().ok_or("media_unavailable")?);
        use std::process::Stdio;
        cmd.env_clear()
            .current_dir(work.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.args([
            "-nostdin",
            "-xerror",
            "-abort_on",
            "empty_output",
            "-max_alloc",
            "67108864",
            "-filter_threads",
            "1",
        ]);
        let separate = audio.is_some() && matches!(action, "clip" | "video");
        for file in std::iter::once(src).chain(audio.filter(|_| separate)) {
            cmd.args([
                "-protocol_whitelist",
                "file",
                "-format_whitelist",
                "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,flv,aac,wav,mp3,ogg",
                "-threads",
                "1",
                "-max_pixels",
                "12582912",
            ]);
            if matches!(action, "clip" | "frame") {
                cmd.arg("-ss").arg(start.to_string());
            }
            cmd.arg("-i").arg(file);
        }
        cmd.args([
            "-threads",
            "1",
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-sn",
            "-dn",
        ]);
        match action {
            "frame" => {
                cmd.args([
                    "-map",
                    "0:v:0",
                    "-frames:v",
                    "1",
                    "-vf",
                    "scale='min(2048,iw)':-2",
                    "-q:v",
                    "3",
                ]);
            }
            "audio" => {
                cmd.args(["-map", "0:a:0", "-c:a", "aac", "-b:a", "128k", "-ac", "2"]);
            }
            _ => {
                cmd.args([
                    "-map",
                    "0:v:0",
                    "-map",
                    if separate { "1:a:0" } else { "0:a:0?" },
                ]);
                if action == "clip" {
                    cmd.arg("-t").arg((until-start).to_string()).args(["-c:v","libx264","-preset","veryfast","-pix_fmt","yuv420p","-vf","scale='min(1920,iw)':'min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2","-c:a","aac"]);
                } else {
                    cmd.args(["-c", "copy"]);
                }
            }
        }
        let mut child = cmd
            .arg("-fs")
            .arg((301 * MIB).to_string())
            .arg(&output)
            .spawn()
            .map_err(|_| "media_unavailable")?;
        loop {
            if let Err(e) = job.check() {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e);
            }
            match child.try_wait() {
                Ok(Some(status)) if status.success() => break,
                Ok(None) => std::thread::sleep(Duration::from_millis(60)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("conversion_failed");
                }
            }
        }
        store::save(dir, &output, output_ext, job)
    }
}
