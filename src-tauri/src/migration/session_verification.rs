use super::{
    continuation::codex_command, discover, disk_file, parent, session_meta, Result, SESSION_ROOTS,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
struct RestoreSessions {
    #[serde(default)]
    native_candidates: Vec<String>,
    #[serde(default)]
    archive_only: Vec<String>,
}

pub fn verify_restored_sessions(dest: PathBuf, codex_bin: Option<PathBuf>) -> Result<Value> {
    let dest = dest.canonicalize()?;
    let report = disk_file(&dest, "restore-report.json")?;
    let report: RestoreSessions = serde_json::from_reader(fs::File::open(report)?)?;
    verify_sessions(
        &dest,
        report.native_candidates,
        report.archive_only,
        codex_bin,
    )
}

pub(super) fn verify_sessions(
    dest: &Path,
    native_candidates: Vec<String>,
    archive_only: Vec<String>,
    codex_bin: Option<PathBuf>,
) -> Result<Value> {
    let mut verified = Vec::new();
    let mut failed = Vec::new();
    if !native_candidates.is_empty() {
        let codex = dest.join("codex");
        let mut files = BTreeMap::<_, Vec<_>>::new();
        for path in discover(&codex, &SESSION_ROOTS, true)? {
            let file = disk_file(dest, &format!("codex/{path}"))?;
            if let Ok((id, cwd)) = session_meta(&file) {
                files.entry(id).or_default().push((path, file, cwd));
            }
        }

        // Keep the app server's indexes and logs out of both the live and restored Codex homes.
        let scratch = tempfile::tempdir()?;
        let home = scratch.path().canonicalize()?;
        let mut candidates = Vec::new();
        for id in native_candidates {
            match files.remove(&id).as_deref() {
                Some([(relative, file, cwd)]) => {
                    let cwd = Path::new(cwd);
                    if !cwd.is_dir() || !cwd.canonicalize().is_ok_and(|path| path.starts_with(dest))
                    {
                        failed.push(json!({ "id": id, "reason": "The session working directory was not restored or has moved", "cwd": cwd }));
                        continue;
                    }
                    let target = home.join(relative);
                    fs::create_dir_all(parent(&target))?;
                    fs::copy(file, &target)?;
                    candidates.push((id, target, cwd.to_path_buf()));
                }
                _ => {
                    failed.push(json!({ "id": id, "reason": "The restored session file is missing, invalid, or has a duplicate ID" }))
                }
            }
        }
        if !candidates.is_empty() {
            let executable = codex_bin.map(fs::canonicalize).transpose()?;
            let mut server = AppServer::start(&home, executable.as_deref())?;
            for (id, target, cwd) in candidates {
                let response = server.request(
                    "thread/read",
                    json!({ "threadId": id, "includeTurns": true }),
                )?;
                let item = &response["result"]["thread"];
                let matches_file = item["path"]
                    .as_str()
                    .and_then(|file| Path::new(file).canonicalize().ok())
                    .is_some_and(|file| file == target);
                match item["turns"].as_array() {
                    Some(turns) if item["id"] == id && matches_file => {
                        let resume_command =
                            codex_command(&codex, &cwd, Some(&id), executable.as_deref())?;
                        verified.push(json!({ "id": id, "turns": turns.len(), "cwd": cwd, "resume_command": resume_command }));
                    }
                    _ => failed.push(json!({
                        "id": id,
                        "reason": response["error"]["message"].as_str()
                            .unwrap_or("Codex returned a different session or no history")
                    })),
                }
            }
        }
    }
    Ok(json!({ "verified": verified, "failed": failed, "archive_only": archive_only }))
}

struct AppServer {
    child: Child,
    input: ChildStdin,
    output: Receiver<std::io::Result<String>>,
    next_id: u64,
}

impl AppServer {
    fn start(home: &Path, codex_bin: Option<&Path>) -> Result<Self> {
        let executable = codex_bin.unwrap_or_else(|| Path::new("codex"));
        let mut child = Command::new(executable)
            .arg("app-server")
            .env("CODEX_HOME", home)
            .current_dir(home)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("Could not start Codex CLI: {error}"))?;
        let input = child.stdin.take().expect("piped stdin");
        let output = child.stdout.take().expect("piped stdout");
        let (sender, output_rx) = mpsc::sync_channel(8);
        thread::spawn(move || {
            for line in BufReader::new(output).lines() {
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
        let mut server = Self {
            child,
            input,
            output: output_rx,
            next_id: 0,
        };
        let response = server.request(
            "initialize",
            json!({
                "clientInfo": { "name": "threadtote", "version": env!("CARGO_PKG_VERSION") },
            }),
        )?;
        let reported_home = response["result"]["codexHome"]
            .as_str()
            .and_then(|path| Path::new(path).canonicalize().ok());
        if reported_home.as_deref() != Some(home) {
            return Err("Codex did not confirm the isolated verification directory".into());
        }
        server.send(json!({ "method": "initialized" }))?;
        Ok(server)
    }

    fn send(&mut self, message: Value) -> Result<()> {
        serde_json::to_writer(&mut self.input, &message)?;
        self.input.write_all(b"\n")?;
        self.input.flush()?;
        Ok(())
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value> {
        self.next_id += 1;
        let id = self.next_id;
        self.send(json!({ "id": id, "method": method, "params": params }))?;
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            let line = self
                .output
                .recv_timeout(remaining)
                .map_err(|error| match error {
                    mpsc::RecvTimeoutError::Timeout => "Timed out waiting for Codex",
                    mpsc::RecvTimeoutError::Disconnected => {
                        "Codex exited before verification completed"
                    }
                })??;
            let response: Value = serde_json::from_str(&line)?;
            if response["id"] == id {
                return Ok(response);
            }
        }
    }
}

impl Drop for AppServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
