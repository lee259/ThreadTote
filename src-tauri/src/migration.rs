use age::{secrecy::ExposeSecret, x25519};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    io::{self, BufRead, BufReader, Read, Seek, Write},
    iter,
    path::{Path, PathBuf},
    process::Command,
};
use tempfile::{tempdir_in, tempfile, NamedTempFile, TempDir};
use unicode_normalization::UnicodeNormalization;
use walkdir::WalkDir;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

mod continuation;
mod item_preview;
mod session_sync;
mod session_verification;
pub use continuation::restored_project_directory;
pub use item_preview::{preview_item, PreviewCategory};
pub use session_sync::sync_sessions;
pub use session_verification::verify_restored_sessions;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const SESSION_ROOTS: [&str; 2] = ["sessions", "archived_sessions"];
const ARTIFACT_ROOTS: [&str; 2] = ["attachments", "generated_images"];

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub sessions: Vec<String>,
    pub artifacts: Vec<String>,
    pub skills: Vec<String>,
    pub guidance: bool,
    pub project: Option<PathBuf>,
    pub project_files: Vec<String>,
}

pub struct Roots {
    codex: PathBuf,
    skills: PathBuf,
}

impl Roots {
    pub fn new(home: &Path) -> Self {
        Self {
            codex: env::var_os("CODEX_HOME").map_or_else(|| home.join(".codex"), PathBuf::from),
            skills: home.join(".agents/skills"),
        }
    }

    pub fn with_overrides(mut self, codex: Option<PathBuf>, skills: Option<PathBuf>) -> Self {
        if let Some(codex) = codex {
            self.codex = codex;
        }
        if let Some(skills) = skills {
            self.skills = skills;
        }
        self
    }
}

#[derive(Serialize, Deserialize)]
struct Project {
    cwd: String,
    head: String,
    branch: String,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    member: String,
    sha256: String,
    mode: u32,
    bytes: u64,
}

#[derive(Serialize, Deserialize)]
struct Manifest {
    format: u32,
    codex_home: String,
    project: Option<Project>,
    files: BTreeMap<String, Entry>,
}

fn parts(name: &str) -> Result<Vec<&str>> {
    name.split('/')
        .map(|part| {
            let device = part
                .split('.')
                .next()
                .unwrap_or("")
                .trim_end()
                .to_uppercase();
            let numbered_device = ["COM", "LPT"].into_iter().any(|prefix| {
                device
                    .strip_prefix(prefix)
                    .is_some_and(|n| n.chars().count() == 1 && "123456789¹²³".contains(n))
            });
            if part.is_empty()
                || matches!(part, "." | "..")
                || part.eq_ignore_ascii_case(".git")
                || part.ends_with(['.', ' '])
                || part
                    .chars()
                    .any(|ch| ch.is_control() || "<>:\"\\|?*".contains(ch))
                || matches!(
                    device.as_str(),
                    "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
                )
                || numbered_device
            {
                return Err(format!("路径不能跨系统安全恢复：{name}").into());
            }
            Ok(part)
        })
        .collect()
}

fn validate_names<'a>(items: impl IntoIterator<Item = &'a str>) -> Result<()> {
    let mut prefixes = BTreeMap::new();
    let mut files = BTreeSet::new();
    for item in items {
        let path = parts(item)?;
        let key: Vec<_> = path
            .iter()
            .map(|component| component.nfc().collect::<String>().to_lowercase())
            .collect();
        if !files.insert(key.clone()) {
            return Err(format!("文件路径冲突：{item}").into());
        }
        for i in 1..=key.len() {
            let prefix = path[..i].join("/");
            let other = prefixes
                .entry(key[..i].to_vec())
                .or_insert_with(|| prefix.clone());
            if other != &prefix {
                return Err(format!("大小写或 Unicode 路径冲突：{item}").into());
            }
        }
    }
    if files
        .iter()
        .any(|key| (1..key.len()).any(|i| files.contains(&key[..i])))
    {
        return Err("文件和目录路径重叠".into());
    }
    Ok(())
}

fn path_name(path: &Path) -> Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| "文件路径不是 UTF-8".into())
}

fn relative_name(path: &Path, base: &Path) -> Result<String> {
    path.strip_prefix(base)?
        .iter()
        .map(|part| part.to_str().ok_or("文件路径不是 UTF-8"))
        .collect::<std::result::Result<Vec<_>, _>>()
        .map(|parts| parts.join("/"))
        .map_err(Into::into)
}

fn disk_file(base: &Path, name: &str) -> Result<PathBuf> {
    let path = parts(name)?
        .iter()
        .fold(base.to_path_buf(), |path, part| path.join(part));
    if !path.is_file() || path.canonicalize()? != path {
        return Err(format!("所选路径必须是根目录内的常规文件：{name}").into());
    }
    Ok(path)
}

fn discover(base: &Path, folders: &[&str], session: bool) -> Result<Vec<String>> {
    let mut paths = Vec::new();
    for folder in folders {
        let root = base.join(folder);
        if !root.is_dir() {
            continue;
        }
        for file in WalkDir::new(root)
            .follow_links(false)
            .follow_root_links(false)
        {
            let file = file?;
            if file.file_type().is_file() {
                let name = relative_name(file.path(), base)?;
                if !session || is_rollout(&name) {
                    paths.push(name);
                }
            }
        }
    }
    paths.sort();
    Ok(paths)
}

pub fn inventory(roots: Roots) -> Result<Value> {
    let mut skills = Vec::new();
    if roots.skills.is_dir() {
        for skill in fs::read_dir(&roots.skills)? {
            let skill = skill?;
            if skill.path().join("SKILL.md").is_file() {
                skills.push(
                    skill
                        .file_name()
                        .into_string()
                        .map_err(|_| "Skill 名称不是 UTF-8")?,
                );
            }
        }
    }
    skills.sort();
    let sessions = discover(&roots.codex, &SESSION_ROOTS, true)?;
    let state = local_project_state(&roots.codex).unwrap_or_default();
    let mut project_for_cwd = BTreeMap::new();
    let mut groups: BTreeMap<Option<String>, Vec<&str>> = BTreeMap::new();
    for session in &sessions {
        let project = session_meta(&roots.codex.join(session))
            .ok()
            .map(|(id, cwd)| {
                let assignment = &state["thread-project-assignments"][&id];
                if assignment["projectKind"] == "local" {
                    if let Some(root) = assignment["projectId"].as_str().and_then(|id| {
                        state["local-projects"][id]["rootPaths"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(Value::as_str)
                            .find(|root| split_absolute(root).is_some())
                    }) {
                        return root.to_owned();
                    }
                }
                project_for_cwd
                    .entry(cwd.clone())
                    .or_insert_with(|| {
                        Path::new(&cwd)
                            .canonicalize()
                            .ok()
                            .and_then(|path| {
                                path.ancestors()
                                    .find(|ancestor| ancestor.join(".git").exists())
                                    .and_then(|root| path_name(root).ok())
                            })
                            .unwrap_or(cwd)
                    })
                    .clone()
            });
        groups.entry(project).or_default().push(session);
    }
    let session_projects = groups
        .into_iter()
        .map(|(project, sessions)| json!({ "project": project, "sessions": sessions }))
        .collect::<Vec<_>>();
    Ok(json!({
        "skills": skills,
        "sessions": sessions,
        "session_projects": session_projects,
        "artifacts": discover(&roots.codex, &ARTIFACT_ROOTS, false)?,
        "guidance": if roots.codex.join("AGENTS.md").is_file() { vec!["AGENTS.md"] } else { vec![] },
    }))
}

fn local_project_state(codex: &Path) -> Result<Value> {
    let root = codex.canonicalize()?;
    let path = disk_file(&root, ".codex-global-state.json")?;
    let file = fs::File::open(path)?;
    Ok(serde_json::from_reader(BufReader::new(
        file.take(8 * 1024 * 1024),
    ))?)
}

fn is_rollout(name: &str) -> bool {
    let file = name.rsplit('/').next().unwrap_or("");
    file.starts_with("rollout-") && file.ends_with(".jsonl")
}

fn session_meta(file: &Path) -> Result<(String, String)> {
    let mut line = String::new();
    BufReader::new(fs::File::open(file)?).read_line(&mut line)?;
    let record: Value = serde_json::from_str(&line)?;
    session_meta_record(file, &record)
}

fn session_meta_record(file: &Path, record: &Value) -> Result<(String, String)> {
    let entry = &record["payload"];
    let id = entry["id"].as_str().ok_or("会话缺少 ID")?;
    uuid::Uuid::parse_str(id)?;
    let cwd = entry["cwd"]
        .as_str()
        .filter(|cwd| split_absolute(cwd).is_some())
        .ok_or("会话缺少绝对工作目录")?;
    if record["type"] != "session_meta"
        || !file
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|name| name.ends_with(&format!("-{id}.jsonl")))
    {
        return Err("会话文件名、类型或 ID 不匹配".into());
    }
    Ok((id.into(), cwd.into()))
}

fn skill_directory(root: &Path, name: &str) -> Result<PathBuf> {
    if parts(name)?.len() != 1 {
        return Err("请选择单个 Skill".into());
    }
    let skill = root.join(name).canonicalize()?;
    if !skill.join("SKILL.md").is_file() {
        return Err(format!("Skill 不存在：{name}").into());
    }
    Ok(skill)
}

struct Selected {
    files: BTreeMap<String, PathBuf>,
    project: Option<PathBuf>,
    codex: PathBuf,
}

fn select(roots: Roots, chosen: Selection) -> Result<Selected> {
    let codex = if roots.codex.is_dir() {
        roots.codex.canonicalize()?
    } else {
        roots.codex
    };
    let project = chosen.project.map(fs::canonicalize).transpose()?;
    let mut files = BTreeMap::new();
    for name in chosen.sessions {
        if !SESSION_ROOTS.contains(&parts(&name)?[0]) || !is_rollout(&name) {
            return Err(format!("不支持的会话路径：{name}").into());
        }
        let file = disk_file(&codex, &name)?;
        session_meta(&file)?;
        files.insert(format!("original/{name}"), file);
    }
    for name in chosen.artifacts {
        if !ARTIFACT_ROOTS.contains(&parts(&name)?[0]) {
            return Err(format!("不支持的附件路径：{name}").into());
        }
        files.insert(format!("codex/{name}"), disk_file(&codex, &name)?);
    }
    if chosen.guidance {
        files.insert("codex/AGENTS.md".into(), disk_file(&codex, "AGENTS.md")?);
    }
    for name in chosen.project_files {
        let repo = project
            .as_ref()
            .ok_or("请选择 Git 项目后再选择未跟踪文件")?;
        let path = disk_file(repo, &name)?;
        if !git(repo, &["--literal-pathspecs", "ls-files", "--", &name])?.is_empty() {
            return Err(format!("额外文件必须是未跟踪文件：{name}").into());
        }
        files.insert(format!("worktree/{name}"), path);
    }
    for name in chosen.skills {
        let skill = skill_directory(&roots.skills, &name)?;
        for entry in WalkDir::new(&skill).follow_links(false) {
            let entry = entry?;
            if entry.path_is_symlink() {
                return Err(format!("Skill 内的链接需要单独处理：{name}").into());
            }
            if entry.file_type().is_file() {
                let relative = relative_name(entry.path(), &skill)?;
                files.insert(
                    format!("shared/skills/{name}/{relative}"),
                    disk_file(&skill, &relative)?,
                );
            }
        }
    }
    if files.is_empty() && project.is_none() {
        return Err("请明确选择至少一项，默认导出为空".into());
    }
    validate_names(files.keys().map(String::as_str))?;
    if let Some(project) = &project {
        let top = PathBuf::from(
            String::from_utf8(git(project, &["rev-parse", "--show-toplevel"])?)?.trim(),
        );
        if top.canonicalize()? != *project {
            return Err("请选择 Git 工作区根目录".into());
        }
    }
    Ok(Selected {
        files,
        project,
        codex,
    })
}

fn git(repo: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let mut git = Command::new("git");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        git.creation_flags(0x08000000);
    }
    for (key, _) in env::vars_os() {
        if key.to_string_lossy().starts_with("GIT_") {
            git.env_remove(key);
        }
    }
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let output = git
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", null)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args([
            "-c",
            &format!("core.hooksPath={null}"),
            "-c",
            "core.autocrlf=false",
            "-c",
            "core.protectNTFS=true",
            "-c",
            "core.protectHFS=true",
            "-c",
            "core.fsmonitor=false",
        ])
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .map_err(|error| format!("无法运行 Git：{error}"))?;
    if !output.status.success() {
        return Err(format!(
            "Git 操作失败：{}",
            String::from_utf8_lossy(&output.stderr).trim()
        )
        .into());
    }
    Ok(output.stdout)
}

fn tracked(project: &Path) -> Result<Vec<String>> {
    let list = String::from_utf8(git(project, &["ls-files", "-z"])?)?;
    Ok(list.split_terminator('\0').map(str::to_owned).collect())
}

fn changes(project: &Path) -> Result<String> {
    Ok(String::from_utf8(git(
        project,
        &["status", "--porcelain=v1", "--untracked-files=no"],
    )?)?)
}

pub fn preview_export(roots: Roots, chosen: Selection) -> Result<Value> {
    let selected = select(roots, chosen)?;
    let session_plan = continuation::export_sessions(&selected)?;
    let (files, status) = if let Some(project) = &selected.project {
        (tracked(project)?, changes(project)?)
    } else {
        (vec![], String::new())
    };
    Ok(json!({
        "files": selected.files.keys().collect::<Vec<_>>(),
        "project": selected.project,
        "project_tracked_files": files,
        "project_tracked_changes": status.lines().collect::<Vec<_>>(),
        "session_plan": session_plan,
    }))
}

fn snapshot(
    project: &Path,
    temp: &TempDir,
    files: &mut BTreeMap<String, PathBuf>,
) -> Result<Project> {
    let stage = git(project, &["ls-files", "-z", "--stage"])?;
    if !git(project, &["ls-files", "-u"])?.is_empty() {
        return Err("请先解决项目合并冲突".into());
    }
    if stage
        .split(|v| *v == 0)
        .any(|line| line.starts_with(b"160000 "))
    {
        return Err("该版本尚不能恢复含子模块的项目".into());
    }
    validate_names(tracked(project)?.iter().map(String::as_str))?;
    let read_head = || -> Result<String> {
        Ok(String::from_utf8(git(project, &["rev-parse", "HEAD"])?)?
            .trim()
            .into())
    };
    let head = read_head()?;
    let branch = String::from_utf8(git(project, &["rev-parse", "--abbrev-ref", "HEAD"])?)?
        .trim()
        .to_owned();
    let status = changes(project)?;
    let bundle = temp.path().join("project.bundle");
    git(project, &["bundle", "create", &path_name(&bundle)?, "HEAD"])?;
    files.insert("git/project.bundle".into(), bundle);
    let patches = [
        (
            "staged",
            vec![
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--binary",
                "--full-index",
                "--cached",
                head.as_str(),
            ],
        ),
        (
            "unstaged",
            vec![
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--binary",
                "--full-index",
            ],
        ),
    ];
    for (name, args) in &patches {
        let patch = temp.path().join(format!("{name}.diff"));
        fs::write(&patch, git(project, args)?)?;
        files.insert(format!("git/{name}.diff"), patch);
    }
    for (name, args) in &patches {
        if fs::read(temp.path().join(format!("{name}.diff")))? != git(project, args)? {
            return Err("打包期间项目改动发生变化，请重试".into());
        }
    }
    if head != read_head()? || status != changes(project)? {
        return Err("打包期间项目发生变化，请重试".into());
    }
    Ok(Project {
        cwd: path_name(project)?,
        head,
        branch,
    })
}

fn hash_copy(from: &mut impl Read, to: &mut impl Write) -> Result<(String, u64)> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 128 * 1024];
    let mut total = 0;
    loop {
        let len = from.read(&mut buffer)?;
        if len == 0 {
            break;
        }
        hash.update(&buffer[..len]);
        to.write_all(&buffer[..len])?;
        total += len as u64;
    }
    Ok((format!("{:x}", hash.finalize()), total))
}

fn parent(path: &Path) -> &Path {
    path.parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

fn file_mode(metadata: &fs::Metadata) -> u32 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o777
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        0o600
    }
}

pub fn generate_key(path: PathBuf) -> Result<Value> {
    let identity = x25519::Identity::generate();
    let mut key = NamedTempFile::new_in(parent(&path))?;
    writeln!(key, "{}", identity.to_string().expose_secret())?;
    key.as_file().sync_all()?;
    key.persist_noclobber(&path)?;
    Ok(json!({ "identity": path, "recipient": identity.to_public().to_string() }))
}

pub fn export(
    roots: Roots,
    chosen: Selection,
    recipient: Option<&str>,
    output: PathBuf,
) -> Result<Value> {
    let recipient = recipient
        .map(|value| {
            value
                .parse::<x25519::Recipient>()
                .map_err(|_| "请输入有效的 age 公钥")
        })
        .transpose()?;
    let mut selected = select(roots, chosen)?;
    let cache = tempdir_in(parent(&output))?;
    let project = selected
        .project
        .as_ref()
        .map(|repo| snapshot(repo, &cache, &mut selected.files))
        .transpose()?;
    let mut manifest = Manifest {
        format: 1,
        codex_home: path_name(&selected.codex)?,
        project,
        files: BTreeMap::new(),
    };
    let mut bundle = NamedTempFile::new_in(parent(&output))?;
    let mut archive = ZipWriter::new(match recipient {
        Some(_) => tempfile()?,
        None => bundle.reopen()?,
    });
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    for (index, (name, file)) in selected.files.iter().enumerate() {
        let member = format!("objects/{index}");
        archive.start_file(&member, options)?;
        let mut source = fs::File::open(file)?;
        let before = source.metadata()?;
        let (sha256, bytes) = hash_copy(&mut source, &mut archive)?;
        source.rewind()?;
        let (current, current_size) = hash_copy(&mut source, &mut io::sink())?;
        if before.len() != bytes
            || sha256 != current
            || bytes != current_size
            || before.modified()? != source.metadata()?.modified()?
        {
            return Err(format!("打包期间源文件发生变化：{name}").into());
        }
        manifest.files.insert(
            name.clone(),
            Entry {
                member,
                sha256,
                mode: file_mode(&before),
                bytes,
            },
        );
    }
    archive.start_file("manifest.json", options)?;
    serde_json::to_writer(&mut archive, &manifest)?;
    let mut plaintext = archive.finish()?;
    if let Some(recipient) = recipient {
        plaintext.rewind()?;
        let encryptor =
            age::Encryptor::with_recipients(iter::once(&recipient as &dyn age::Recipient))?;
        let mut writer = encryptor.wrap_output(&mut bundle)?;
        io::copy(&mut plaintext, &mut writer)?;
        writer.finish()?;
    }
    drop(plaintext);
    bundle.as_file().sync_all()?;
    bundle.persist_noclobber(&output)?;
    Ok(json!({ "bundle": output, "files": manifest.files.keys().collect::<Vec<_>>() }))
}

fn verify(archive: &mut ZipArchive<fs::File>, stage: Option<&Path>) -> Result<Manifest> {
    let header = archive.by_name("manifest.json")?;
    if header.size() > 32 * 1024 * 1024 {
        return Err("迁移清单过大".into());
    }
    let manifest: Manifest = serde_json::from_reader(header)?;
    if manifest.format != 1 {
        return Err("不支持的迁移包版本".into());
    }
    validate_names(manifest.files.keys().map(String::as_str))?;
    if archive.len() != manifest.files.len() + 1 {
        return Err("迁移包含未登记或重复对象".into());
    }
    for (index, (name, entry)) in manifest.files.iter().enumerate() {
        let path = parts(name)?;
        let allowed = match path.as_slice() {
            ["codex", "AGENTS.md"] => true,
            ["codex", group, _, ..] => ARTIFACT_ROOTS.contains(group),
            ["original", group, _, ..] => SESSION_ROOTS.contains(group) && is_rollout(name),
            ["shared", "skills", _, _, ..] | ["worktree", _, ..] => true,
            ["git", "project.bundle" | "staged.diff" | "unstaged.diff"] => true,
            _ => false,
        };
        if !allowed || entry.member != format!("objects/{index}") || entry.mode > 0o777 {
            return Err(format!("迁移记录不受支持：{name}").into());
        }
        let mut data = archive.by_name(&entry.member)?;
        if data.size() != entry.bytes {
            return Err(format!("文件大小不匹配：{name}").into());
        }
        let (checksum, bytes) = if let Some(stage) = stage {
            let target = stage.join(name);
            fs::create_dir_all(parent(&target))?;
            let mut out = fs::File::options()
                .write(true)
                .create_new(true)
                .open(target)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                out.set_permissions(fs::Permissions::from_mode(entry.mode))?;
            }
            hash_copy(&mut data, &mut out)?
        } else {
            hash_copy(&mut data, &mut io::sink())?
        };
        if checksum != entry.sha256 || bytes != entry.bytes {
            return Err(format!("文件完整性校验失败：{name}").into());
        }
    }
    Ok(manifest)
}

fn restore_project(stage: &Path, project: Option<&Project>) -> Result<()> {
    let bundle = stage.join("git/project.bundle");
    let extra = stage.join("worktree");
    let Some(project) = project else {
        if stage.join("git").exists() || extra.exists() {
            return Err("项目文件缺少元数据".into());
        }
        return Ok(());
    };
    if !matches!(project.head.len(), 40 | 64)
        || !project.head.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("Git 提交 ID 无效".into());
    }
    let repo = stage.join("project");
    git(
        stage,
        &[
            "clone",
            "--no-checkout",
            "--no-local",
            "--template=",
            &path_name(&bundle)?,
            &path_name(&repo)?,
        ],
    )?;
    git(&repo, &["remote", "remove", "origin"])?;
    let tree = String::from_utf8(git(
        &repo,
        &["ls-tree", "-r", "--name-only", "-z", &project.head],
    )?)?;
    validate_names(tree.split_terminator('\0'))?;
    git(&repo, &["checkout", "--detach", &project.head])?;
    if project.branch != "HEAD" {
        if project.branch.starts_with('-') {
            return Err("Git 分支名无效".into());
        }
        git(
            &repo,
            &[
                "check-ref-format",
                &format!("refs/heads/{}", project.branch),
            ],
        )?;
        git(&repo, &["switch", "-c", &project.branch])?;
    }
    for (file, staged) in [("staged.diff", true), ("unstaged.diff", false)] {
        let patch = stage.join("git").join(file);
        if patch.metadata()?.len() != 0 {
            let name = path_name(&patch)?;
            let mut args = vec!["apply"];
            if staged {
                args.push("--index");
            }
            args.extend(["--", &name]);
            git(&repo, &args)?;
        }
    }
    validate_names(tracked(&repo)?.iter().map(String::as_str))?;
    if extra.exists() {
        let repo = repo.canonicalize()?;
        for entry in WalkDir::new(&extra).follow_links(false) {
            let entry = entry?;
            if entry.file_type().is_file() {
                let relative = entry.path().strip_prefix(&extra)?;
                let destination = repo.join(relative);
                let mut current = repo.clone();
                for component in relative.parent().unwrap_or(Path::new("")).components() {
                    current.push(component);
                    if current.exists() {
                        if current.canonicalize()? != current || !current.is_dir() {
                            return Err("项目目录与检出内容冲突".into());
                        }
                    } else {
                        fs::create_dir(&current)?;
                    }
                }
                if fs::symlink_metadata(&destination).is_ok() {
                    return Err(format!("项目文件冲突：{}", relative.display()).into());
                }
                fs::rename(entry.path(), destination)?;
            }
        }
        fs::remove_dir_all(extra)?;
    }
    fs::remove_dir_all(stage.join("git"))?;
    Ok(())
}

fn split_absolute(path: &str) -> Option<(bool, Vec<&str>)> {
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    let windows = path.starts_with("\\\\") || path.as_bytes().get(1) == Some(&b':');
    if !windows && !path.starts_with('/') {
        return None;
    }
    if windows && !path.starts_with("\\\\") && !matches!(path.as_bytes().get(2), Some(b'/' | b'\\'))
    {
        return None;
    }
    Some((
        windows,
        path.split(|ch| ch == '/' || (windows && ch == '\\'))
            .filter(|p| !p.is_empty())
            .collect(),
    ))
}

fn rebase_path(value: &str, old: &str, new: &Path) -> Option<String> {
    let (windows, path) = split_absolute(value)?;
    let (old_windows, prefix) = split_absolute(old)?;
    if windows != old_windows
        || path.len() < prefix.len()
        || !path.iter().zip(prefix.iter()).all(|(a, b)| {
            if windows {
                a.to_lowercase() == b.to_lowercase()
            } else {
                a == b
            }
        })
    {
        return None;
    }
    let mut dest = new.to_path_buf();
    for component in &path[prefix.len()..] {
        if matches!(*component, "." | "..") || component.contains(['\\', ':']) {
            return None;
        }
        dest.push(component);
    }
    path_name(&dest).ok()
}

fn restore_sessions(stage: &Path, dest: &Path, manifest: &Manifest) -> Result<()> {
    let codex = dest.join("codex");
    let project = dest.join("project");
    let original = stage.join("original");
    for relative in discover(&original, &SESSION_ROOTS, true)? {
        let source = original.join(&relative);
        let target = stage.join("codex").join(relative);
        rewrite_session(
            &source,
            &target,
            &manifest.codex_home,
            manifest
                .project
                .as_ref()
                .map(|project| project.cwd.as_str()),
            &codex,
            &project,
        )?;
    }
    Ok(())
}

fn rewrite_session(
    source: &Path,
    target: &Path,
    source_codex: &str,
    source_project: Option<&str>,
    codex: &Path,
    project: &Path,
) -> Result<(String, bool)> {
    let map = |path: &str| {
        continuation::map_session_cwd(path, source_codex, source_project, codex, project)
    };
    let (id, cwd) = session_meta(source)?;
    if map(&cwd).is_none() {
        return Ok((id, false));
    }
    fs::create_dir_all(parent(target))?;
    let mut output = fs::File::create(target)?;
    let mut input = BufReader::new(fs::File::open(source)?);
    let mut line = Vec::new();
    while input.read_until(b'\n', &mut line)? > 0 {
        let mut record: Value = serde_json::from_slice(&line)?;
        let mut changed = false;
        if matches!(
            record["type"].as_str(),
            Some("session_meta" | "turn_context")
        ) {
            let payload = &mut record["payload"];
            if let Some(mapped) = payload["cwd"].as_str().and_then(map) {
                payload["cwd"] = mapped.into();
                changed = true;
            }
            if let Some(items) = payload["runtime_workspace_roots"].as_array_mut() {
                for item in items {
                    if let Some(mapped) = item.as_str().and_then(map) {
                        *item = mapped.into();
                        changed = true;
                    }
                }
            }
        }
        if changed {
            serde_json::to_writer(&mut output, &record)?;
            output.write_all(b"\n")?;
        } else {
            output.write_all(&line)?;
        }
        line.clear();
    }
    Ok((id, true))
}

fn restore_skills(stage: &Path, report: &mut Value) -> Result<()> {
    let root = stage.join("shared/skills");
    let mut missing = Vec::new();
    if root.is_dir() {
        for skill in fs::read_dir(root)? {
            let name = skill?.file_name();
            let path = stage.join("codex/skills").join(&name);
            fs::create_dir_all(parent(&path))?;
            let relative = Path::new("../../shared/skills").join(&name);
            #[cfg(unix)]
            let result = std::os::unix::fs::symlink(relative, path);
            #[cfg(windows)]
            let result = std::os::windows::fs::symlink_dir(relative, path);
            if result.is_err() {
                missing.push(name.to_string_lossy().into_owned());
            }
        }
    }
    report["skills_need_link"] = json!(missing);
    Ok(())
}

fn read_bundle_header(file: &mut fs::File) -> Result<bool> {
    const AGE_HEADER: &[u8] = b"age-encryption.org/v1";
    let mut header = [0; AGE_HEADER.len()];
    match file.read_exact(&mut header) {
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => {
            return Err("迁移包格式无效".into());
        }
        result => result?,
    }
    file.rewind()?;
    if header.starts_with(b"PK\x03\x04") {
        return Ok(false);
    }
    if header == AGE_HEADER {
        return Ok(true);
    }
    Err("迁移包格式无效".into())
}

pub fn bundle_encrypted(bundle: PathBuf) -> Result<bool> {
    read_bundle_header(&mut fs::File::open(bundle)?)
}

fn decrypt_bundle(bundle: fs::File, key: PathBuf) -> Result<fs::File> {
    if fs::metadata(&key)?.len() > 128 * 1024 {
        return Err("接收私钥文件无效".into());
    }
    let keys = fs::read_to_string(key)?;
    let identities = keys
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(|line| {
            line.parse::<x25519::Identity>()
                .map_err(|_| "接收私钥格式无效")
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let decryptor = age::Decryptor::new(BufReader::new(bundle))?;
    let mut reader = decryptor
        .decrypt(identities.iter().map(|key| key as &dyn age::Identity))
        .map_err(|_| "私钥不匹配，或者迁移包已损坏")?;
    let mut plain = tempfile()?;
    io::copy(&mut reader, &mut plain)?;
    plain.rewind()?;
    Ok(plain)
}

fn open_bundle(bundle: PathBuf, key: Option<PathBuf>) -> Result<ZipArchive<fs::File>> {
    let mut bundle = fs::File::open(bundle)?;
    if read_bundle_header(&mut bundle)? {
        bundle = decrypt_bundle(bundle, key.ok_or("此迁移包已加密，请提供接收设备的私钥")?)?;
    }
    Ok(ZipArchive::new(bundle)?)
}

pub fn restore(bundle: PathBuf, key: Option<PathBuf>, dest: PathBuf, apply: bool) -> Result<Value> {
    let leaf = dest.file_name().ok_or("请选择新的恢复目录")?;
    let base = parent(&dest).canonicalize()?;
    let dest = base.join(leaf);
    if fs::symlink_metadata(&dest).is_ok() {
        return Err("目标目录已存在，请选择新目录".into());
    }
    let mut archive = open_bundle(bundle, key)?;
    let stage = apply.then(|| tempdir_in(&base)).transpose()?;
    let manifest = verify(&mut archive, stage.as_ref().map(TempDir::path))?;
    let (native_candidates, archive_only) =
        continuation::bundle_sessions(&mut archive, &manifest, &dest)?;
    let codex_home = dest.join("codex");
    let project_directory = manifest.project.as_ref().map(|_| dest.join("project"));
    let mut report = json!({
        "destination": dest, "selected_files": manifest.files.keys().collect::<Vec<_>>(),
        "project": manifest.project.as_ref().map(|repo| &repo.head),
        "source_project": manifest.project.as_ref().map(|repo| &repo.cwd),
        "session_status": if !native_candidates.is_empty() { "pending_native_verification" }
            else if !archive_only.is_empty() { "archive_only" }
            else { "no_sessions" },
        "native_candidates": native_candidates,
        "archive_only": archive_only,
        "codex_home": codex_home,
        "project_directory": project_directory,
        "command_shell": if cfg!(windows) { "powershell" } else { "posix" },
    });
    if let Some(stage) = stage {
        restore_project(stage.path(), manifest.project.as_ref())?;
        let command = continuation::codex_command(
            &codex_home,
            project_directory.as_deref().unwrap_or(&dest),
            None,
            None,
        )?;
        report["continue_command"] = json!(command);
        fs::create_dir_all(stage.path().join("codex"))?;
        restore_sessions(stage.path(), &dest, &manifest)?;
        restore_skills(stage.path(), &mut report)?;
        fs::write(
            stage.path().join("restore-report.json"),
            serde_json::to_vec_pretty(&report)?,
        )?;
        #[cfg(unix)]
        fs::create_dir(&dest)?;
        if let Err(error) = fs::rename(stage.path(), &dest) {
            #[cfg(unix)]
            let _ = fs::remove_dir(&dest);
            return Err(error.into());
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn rejects_platform_collisions() {
        for invalid in [
            "../escape",
            "C:/escape",
            "x/NUL.txt",
            "folder/end.",
            "a/.GIT/b",
        ] {
            assert!(parts(invalid).is_err());
        }
        assert!(validate_names(["Skill/one", "skill/two"]).is_err());
        assert!(validate_names(["one", "one/two"]).is_err());
    }

    #[test]
    fn rebases_paths_in_both_directions() {
        assert_eq!(
            rebase_path(
                r"d:\Work\old\src",
                r"D:\WORK\old",
                Path::new("/Users/new/project")
            )
            .unwrap(),
            Path::new("/Users/new/project")
                .join("src")
                .to_string_lossy(),
        );
        assert_eq!(
            rebase_path(
                "/Users/old/project/src",
                "/Users/old/project",
                Path::new(r"D:\Work\new")
            )
            .unwrap(),
            Path::new(r"D:\Work\new").join("src").to_string_lossy(),
        );
        assert!(rebase_path(
            "/Users/old/project-copy",
            "/Users/old/project",
            Path::new("/new")
        )
        .is_none());
    }

    fn fixtures(temp: &Path) -> Result<Roots> {
        let codex = temp.join("source/.codex");
        let skills = temp.join("source/skills");
        for name in ["keep", "skip"] {
            fs::create_dir_all(skills.join(name))?;
            fs::write(skills.join(name).join("SKILL.md"), name)?;
        }
        fs::create_dir_all(codex.join("generated_images"))?;
        fs::write(
            codex.join("generated_images/skipped.txt"),
            "unselected artifact",
        )?;
        fs::write(codex.join("auth.json"), "unselected credentials")?;
        Ok(Roots { codex, skills })
    }

    fn recipient(key: &Path) -> Result<String> {
        Ok(generate_key(key.into())?["recipient"]
            .as_str()
            .unwrap()
            .to_owned())
    }

    #[test]
    fn one_explicit_skill_and_wrong_key() -> Result<()> {
        let temp = tempdir()?;
        let root = temp.path().canonicalize()?;
        let key = root.join("correct.key");
        let wrong = root.join("wrong.key");
        let encrypted = root.join("selected.age");
        let restored = root.join("restored");
        let pubkey = recipient(&key)?;
        recipient(&wrong)?;
        assert!(preview_export(fixtures(&root)?, Selection::default()).is_err());
        let selection = || Selection {
            skills: vec!["keep".into()],
            ..Selection::default()
        };
        let preview = preview_export(fixtures(&root)?, selection())?;
        assert_eq!(preview["files"], json!(["shared/skills/keep/SKILL.md"]));
        assert!(!encrypted.exists());
        export(
            fixtures(&root)?,
            selection(),
            Some(&pubkey),
            encrypted.clone(),
        )?;
        assert!(restore(encrypted.clone(), Some(wrong), restored.clone(), true).is_err());
        assert!(!restored.exists());
        assert_eq!(
            restore(
                encrypted.clone(),
                Some(key.clone()),
                restored.clone(),
                false
            )?["selected_files"],
            preview["files"]
        );
        assert!(!restored.exists());
        restore(encrypted.clone(), Some(key.clone()), restored.clone(), true)?;
        assert_eq!(
            fs::read_to_string(restored.join("shared/skills/keep/SKILL.md"))?,
            "keep"
        );
        assert!(!restored.join("shared/skills/skip").exists());
        assert!(!restored.join("codex/auth.json").exists());
        assert!(!restored.join("codex/generated_images").exists());
        assert!(restore(encrypted.clone(), Some(key.clone()), restored.clone(), true).is_err());
        let mut bytes = fs::read(&encrypted)?;
        *bytes.last_mut().unwrap() ^= 1;
        fs::write(&encrypted, bytes)?;
        let failed = root.join("tampered");
        assert!(restore(encrypted, Some(key), failed.clone(), true).is_err());
        assert!(!failed.exists());
        Ok(())
    }

    #[test]
    fn restores_git_index_worktree_and_session() -> Result<()> {
        let temp = tempdir()?;
        let root = temp.path().canonicalize()?;
        let roots = fixtures(&root)?;
        let project = root.join("source/project");
        fs::create_dir(&project)?;
        git(&project, &["init", "-b", "topic"])?;
        let tracked = project.join("tracked.txt");
        fs::write(&tracked, "base\n")?;
        git(&project, &["add", "tracked.txt"])?;
        git(
            &project,
            &[
                "-c",
                "user.name=test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "-m",
                "base",
            ],
        )?;
        fs::write(&tracked, "staged\n")?;
        git(&project, &["add", "tracked.txt"])?;
        fs::write(&tracked, "working\n")?;
        fs::write(project.join("selected.md"), b"notes")?;
        fs::write(project.join(".env"), b"private")?;
        let id = "e3417d2f-71cd-4ce5-945f-16d85085e129";
        let rollout = format!("sessions/2026/12/03/rollout-2026-12-03T00-00-00-{id}.jsonl");
        let source = roots.codex.join(&rollout);
        fs::create_dir_all(parent(&source))?;
        let timestamp = "2026-12-03T00:00:00Z";
        let raw = format!(
            "{}\n{}\n",
            json!({"timestamp":timestamp,"type":"session_meta","payload":{
                "id":id,"cwd":project,"timestamp":timestamp,"originator":"codex_cli_rs",
                "cli_version":"0.1.0","source":"cli","model_provider":"openai"
            }}),
            json!({"timestamp":timestamp,"type":"response_item","payload":{
                "type":"message","role":"user","content":[{"type":"input_text","text":project}]
            }})
        );
        fs::write(source, &raw)?;
        let inventory_roots = || Roots {
            codex: roots.codex.clone(),
            skills: roots.skills.clone(),
        };
        assert_eq!(
            inventory(inventory_roots())?["session_projects"][0]["project"],
            path_name(&project)?
        );
        let assigned = root.join("assigned-project");
        fs::write(
            roots.codex.join(".codex-global-state.json"),
            serde_json::to_vec(&json!({
                "thread-project-assignments": { id: { "projectId": "assigned", "projectKind": "local" } },
                "local-projects": { "assigned": { "rootPaths": [assigned] } },
            }))?,
        )?;
        assert_eq!(
            inventory(inventory_roots())?["session_projects"],
            json!([{ "project": assigned, "sessions": [rollout] }])
        );
        let key = root.join("key");
        let bundle = root.join("work.age");
        let restored = root.join("restored");
        export(
            roots,
            Selection {
                project: Some(project.clone()),
                project_files: vec!["selected.md".into()],
                sessions: vec![rollout.clone()],
                ..Selection::default()
            },
            Some(&recipient(&key)?),
            bundle.clone(),
        )?;
        let report = restore(bundle, Some(key), restored.clone(), true)?;
        assert_eq!(report["native_candidates"], json!([id]));
        let new_project = restored.join("project");
        assert_eq!(git(&new_project, &["show", ":tracked.txt"])?, b"staged\n");
        assert_eq!(
            git(&new_project, &["branch", "--show-current"])?,
            b"topic\n"
        );
        assert_eq!(fs::read(new_project.join("tracked.txt"))?, b"working\n");
        assert_eq!(fs::read(new_project.join("selected.md"))?, b"notes");
        assert!(!new_project.join(".env").exists());
        assert_eq!(
            fs::read_to_string(restored.join("original").join(&rollout))?,
            raw
        );
        let resumed = fs::read_to_string(restored.join("codex").join(rollout))?;
        let mut lines = resumed.lines();
        let meta: Value = serde_json::from_str(lines.next().unwrap())?;
        let message: Value = serde_json::from_str(lines.next().unwrap())?;
        assert_eq!(meta["payload"]["cwd"], json!(new_project));
        assert_eq!(message["payload"]["content"][0]["text"], json!(project));
        if env::var_os("AGENT_MIGRATION_NATIVE_VERIFY").is_some() {
            verify_codex_resume(&restored, id)?;
        }
        Ok(())
    }

    fn verify_codex_resume(home: &Path, id: &str) -> Result<()> {
        use std::{process::Stdio, sync::mpsc, thread, time::Duration};
        let project = home.join("project");
        let mut child = Command::new("codex")
            .arg("app-server")
            .env("CODEX_HOME", home.join("codex"))
            .current_dir(&project)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let (send, receive) = mpsc::channel();
        let mut input = child.stdin.take().ok_or("Codex stdin unavailable")?;
        let output = child.stdout.take().ok_or("Codex stdout unavailable")?;
        let reader = thread::spawn(move || {
            for line in BufReader::new(output)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if let Ok(message) = serde_json::from_str::<Value>(&line) {
                    if message.get("id").is_some() && send.send(message).is_err() {
                        break;
                    }
                }
            }
        });
        let result = (|| -> Result<()> {
            for request in [
                json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
                    "clientInfo":{"name":"migration-smoke","version":"0.1.0"}
                }}),
                json!({"jsonrpc":"2.0","method":"initialized","params":{}}),
                json!({"jsonrpc":"2.0","id":2,"method":"thread/read","params":{"threadId":id,"includeTurns":false}}),
                json!({"jsonrpc":"2.0","id":3,"method":"thread/resume","params":{"threadId":id,"cwd":project}}),
            ] {
                writeln!(input, "{request}")?;
                if request.get("id").is_none() {
                    continue;
                }
                let response = receive.recv_timeout(Duration::from_secs(10))?;
                if response.get("error").is_some() || response["id"] != request["id"] {
                    return Err(format!("Codex app-server 验证失败：{}", request["method"]).into());
                }
                if request["id"] != 1 {
                    let thread = &response["result"]["thread"];
                    if thread["id"] != id || thread["cwd"] != json!(project) {
                        return Err("Codex 宿主返回的会话 ID 或工作目录不匹配".into());
                    }
                }
            }
            Ok(())
        })();
        let _ = child.kill();
        let _ = child.wait();
        let _ = reader.join();
        result
    }
}
