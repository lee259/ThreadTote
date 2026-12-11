use super::{
    disk_file, parts, rebase_source_path, session_meta_record, split_absolute, Manifest, Result,
};
use regex::{Captures, Regex};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{BufRead, Read, Write},
    path::{Path, PathBuf},
    sync::LazyLock,
};
use url::Url;
use zip::ZipArchive;

const DOCUMENT_LIMIT: u64 = 2 * 1024 * 1024;

static LINKS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\]\(<?([^\r\n<>\)]+)>?\)").expect("valid link expression"));

pub(super) fn collect_knowledge(
    paths: Vec<PathBuf>,
    knowledge: &mut BTreeMap<String, String>,
    files: &mut BTreeMap<String, PathBuf>,
) -> Result<()> {
    let mut selected = BTreeSet::new();
    for path in paths {
        let absolute = path.canonicalize()?;
        if !absolute.is_file() {
            return Err("Choose an individual knowledge file".into());
        }
        selected.insert(absolute);
    }
    for (index, path) in selected.into_iter().enumerate() {
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("The file path is not UTF-8")?;
        let member = format!("knowledge/{}/{name}", index + 1);
        parts(&member)?;
        knowledge.insert(member.clone(), super::path_name(&path)?);
        files.insert(member, path);
    }
    Ok(())
}

pub(super) fn validate_knowledge(manifest: &Manifest) -> Result<()> {
    for (member, source) in &manifest.knowledge {
        if !matches!(parts(member)?.as_slice(), ["knowledge", index, _] if index.parse::<usize>().is_ok())
            || split_absolute(source).is_none()
            || !manifest.files.contains_key(member)
        {
            return Err("Invalid knowledge file mapping".into());
        }
    }
    Ok(())
}

#[derive(Default)]
pub(super) struct Targets {
    files: BTreeMap<String, PathBuf>,
    artifacts: BTreeSet<String>,
    codex: String,
    source_os: String,
    destination: PathBuf,
}

impl Targets {
    pub(super) fn new(
        manifest: &Manifest,
        destination: &Path,
        relinks: BTreeMap<String, PathBuf>,
    ) -> Self {
        let mut files = relinks;
        for (member, source) in &manifest.knowledge {
            files
                .entry(source.clone())
                .or_insert_with(|| destination.join(member));
        }
        let artifacts = manifest
            .files
            .keys()
            .filter_map(|name| {
                let path = name.strip_prefix("codex/")?;
                super::ARTIFACT_ROOTS
                    .contains(&path.split('/').next()?)
                    .then(|| path.to_owned())
            })
            .collect();
        Self {
            files,
            artifacts,
            codex: manifest.codex_home.clone(),
            source_os: manifest.source_os.clone(),
            destination: destination.to_path_buf(),
        }
    }

    pub(super) fn from_report(report: &Value, dest: &Path) -> Option<Self> {
        let codex = report["reference_source_home"].as_str()?;
        let files =
            serde_json::from_value::<BTreeMap<String, PathBuf>>(report["reference_files"].clone())
                .unwrap_or_default()
                .into_iter()
                .filter(|(_, path)| path.is_file())
                .collect();
        let artifacts = report["selected_files"]
            .as_array()?
            .iter()
            .filter_map(|item| {
                let path = item.as_str()?.strip_prefix("codex/")?;
                super::ARTIFACT_ROOTS
                    .contains(&path.split('/').next()?)
                    .then_some(path)
                    .filter(|path| disk_file(dest, &format!("codex/{path}")).is_ok())
                    .map(str::to_owned)
            })
            .collect();
        Some(Self {
            files,
            artifacts,
            codex: codex.into(),
            source_os: report["reference_source_os"]
                .as_str()
                .unwrap_or_default()
                .into(),
            destination: dest.to_path_buf(),
        })
    }

    pub(super) fn files(&self) -> &BTreeMap<String, PathBuf> {
        &self.files
    }

    fn destination(&self, path: &str) -> Option<PathBuf> {
        if let Some(target) = self.files.get(path) {
            return Some(target.clone());
        }
        if self.source_os == "windows" {
            // File URLs can omit the verbatim prefix used by paths in the manifest.
            if let Some(target) = self.files.iter().find_map(|(source, target)| {
                rebase_source_path(path, source, Path::new(""), &self.source_os)
                    .is_some_and(|relative| relative.is_empty())
                    .then(|| target.clone())
            }) {
                return Some(target);
            }
        }
        let relative = rebase_source_path(path, &self.codex, Path::new(""), &self.source_os)?
            .replace('\\', "/");
        self.artifacts
            .get(&relative)
            .map(|name| self.destination.join("codex").join(name))
    }

    pub(super) fn rewrite(&self, record: &mut Value) -> bool {
        visit(record, |path| self.destination(path))
    }

    fn documents<'a>(&self, manifest: &'a Manifest) -> Vec<(&'a str, String)> {
        let mut docs = manifest
            .knowledge
            .iter()
            .filter(|(path, _)| path.ends_with(".md"))
            .map(|(path, source)| (path.as_str(), source.clone()))
            .collect::<Vec<_>>();
        if manifest.files.contains_key("codex/AGENTS.md") {
            docs.push((
                "codex/AGENTS.md",
                format!(
                    "{}/AGENTS.md",
                    manifest.codex_home.trim_end_matches(['/', '\\'])
                ),
            ));
        }
        docs
    }

    pub(super) fn restore_documents(&self, stage: &Path, manifest: &Manifest) -> Result<()> {
        for (member, source) in self.documents(manifest) {
            let path = disk_file(stage, member)?;
            let Some(text) = read_document(File::open(&path)?)? else {
                continue;
            };
            let updated = rewrite_markdown(&text, Some(&source), |source| self.destination(source));
            if updated != text {
                let original = stage.join("original/documents").join(member);
                fs::create_dir_all(super::parent(&original))?;
                fs::copy(&path, original)?;
                let mut copy = tempfile::NamedTempFile::new_in(super::parent(&path))?;
                copy.write_all(updated.as_bytes())?;
                copy.as_file()
                    .set_permissions(fs::metadata(&path)?.permissions())?;
                copy.persist(path)?;
            }
        }
        Ok(())
    }

    pub(super) fn report(
        &self,
        archive: &mut ZipArchive<File>,
        manifest: &Manifest,
        native: &[String],
    ) -> Result<Vec<Value>> {
        let mut references = Vec::new();
        for (name, entry) in &manifest.files {
            let Some(session_path) = name.strip_prefix("original/") else {
                continue;
            };
            if !super::is_rollout(session_path) {
                continue;
            }
            let mut lines = super::open_session_reader_from_read(
                session_path,
                archive.by_name(&entry.member)?,
            )?
            .lines();
            let Some(line) = lines.next().transpose()? else {
                continue;
            };
            let (id, _) = session_meta_record(&serde_json::from_str(&line)?)?;
            let mapped =
                super::session_id_matches(Path::new(session_path), &id) && native.contains(&id);
            let mut paths = BTreeSet::new();
            for line in lines {
                let Ok(mut record) = serde_json::from_str::<Value>(&line?) else {
                    continue;
                };
                visit(&mut record, |source| {
                    paths.insert(source.to_owned());
                    None
                });
            }
            references.extend(paths.into_iter().map(|source| {
                let target = mapped.then(|| self.destination(&source)).flatten();
                json!({"session_id": id, "source": source, "target": target,
                    "status": if !mapped { "archive_only" } else if target.is_some() { "linked" } else { "missing" }})
            }));
        }
        for (member, source_file) in self.documents(manifest) {
            let entry = &manifest.files[member];
            let Some(text) = read_document(archive.by_name(&entry.member)?)? else {
                continue;
            };
            let mut paths = BTreeSet::new();
            rewrite_markdown(&text, Some(&source_file), |source| {
                paths.insert(source.to_owned());
                None
            });
            references.extend(paths.into_iter().map(|source| {
                let target = self.destination(&source);
                json!({"source_file": source_file, "source": source, "target": target,
                    "status": if target.is_some() { "linked" } else { "missing" }})
            }));
        }
        Ok(references)
    }
}

pub(super) fn resolve_relinks(
    relinks: &BTreeMap<String, PathBuf>,
) -> Result<BTreeMap<String, PathBuf>> {
    relinks
        .iter()
        .map(|(source, target)| {
            if split_absolute(source).is_none() {
                return Err("A reference source must be an absolute path".into());
            }
            let target = fs::canonicalize(target)?;
            if !target.is_file() {
                return Err("A reference destination must be a file".into());
            }
            Ok((source.clone(), target))
        })
        .collect()
}

fn local_path(value: &str) -> Option<String> {
    if let Ok(url) = Url::parse(value) {
        if url.scheme() == "file" {
            // Preserve foreign Windows and UNC paths too.
            let decoded = percent_encoding::percent_decode_str(url.path())
                .decode_utf8()
                .ok()?;
            if let Some(host) = url.host_str().filter(|host| *host != "localhost") {
                return Some(format!("//{host}{decoded}"));
            }
            if decoded.as_bytes().get(2) == Some(&b':') {
                return Some(decoded[1..].to_owned());
            }
            return Some(decoded.into_owned());
        }
    }
    split_absolute(value).map(|_| value.to_owned())
}

fn read_document(reader: impl Read) -> Result<Option<String>> {
    let mut bytes = Vec::new();
    reader.take(DOCUMENT_LIMIT + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > DOCUMENT_LIMIT {
        return Ok(None);
    }
    Ok(String::from_utf8(bytes).ok())
}

fn document_url(path: &str) -> Option<Url> {
    Url::from_file_path(path).ok().or_else(|| {
        let (windows, _) = split_absolute(path)?;
        if !windows {
            return None;
        }
        let path = path
            .strip_prefix(r"\\?\")
            .unwrap_or(path)
            .replace('\\', "/");
        let mut url = Url::parse("file:///").ok()?;
        if let Some((host, rest)) = path
            .strip_prefix("//")
            .and_then(|path| path.split_once('/'))
        {
            url.set_host(Some(host)).ok()?;
            url.set_path(&format!("/{rest}"));
        } else {
            url.set_path(&format!("/{path}"));
        }
        Some(url)
    })
}

fn rewrite_markdown<'a>(
    text: &'a str,
    origin: Option<&str>,
    mut target: impl FnMut(&str) -> Option<PathBuf>,
) -> std::borrow::Cow<'a, str> {
    LINKS.replace_all(text, |link: &Captures| {
        let raw = &link[1];
        let (value, fragment) = raw
            .split_once('#')
            .map_or((raw, None), |(path, fragment)| (path, Some(fragment)));
        let source = local_path(value).or_else(|| {
            if value.is_empty() || value.contains(':') {
                return None;
            }
            let url = document_url(origin?)?.join(value).ok()?;
            local_path(url.as_str())
        });
        let replacement = source.and_then(|path| target(&path)).and_then(|path| {
            let mut url = Url::from_file_path(path).ok()?;
            url.set_fragment(fragment);
            Some(format!(
                "]({})",
                url.as_str().replace('(', "%28").replace(')', "%29")
            ))
        });
        replacement.unwrap_or_else(|| link[0].to_owned())
    })
}

fn visit(record: &mut Value, mut target: impl FnMut(&str) -> Option<PathBuf>) -> bool {
    let mut changed = false;
    let replace = |value: &str,
                   uri: bool,
                   target: &mut dyn FnMut(&str) -> Option<PathBuf>|
     -> Option<String> {
        let path = local_path(value)?;
        let path = target(&path)?;
        if uri {
            Url::from_file_path(path).ok().map(|url| url.to_string())
        } else {
            path.to_str().map(str::to_owned)
        }
    };
    if record["type"] == "response_item" && record["payload"]["type"] == "message" {
        if let Some(content) = record
            .pointer_mut("/payload/content")
            .and_then(Value::as_array_mut)
        {
            for item in content {
                match item["type"].as_str() {
                    Some("input_text" | "output_text") => {
                        if let Some(text) = item["text"].as_str() {
                            let rewritten = rewrite_markdown(text, None, |path| target(path));
                            if let std::borrow::Cow::Owned(text) = rewritten {
                                if item["text"] != text {
                                    item["text"] = text.into();
                                    changed = true;
                                }
                            }
                        }
                    }
                    Some("input_image") => {
                        if let Some(url) = item["image_url"]
                            .as_str()
                            .and_then(|value| replace(value, true, &mut target))
                        {
                            item["image_url"] = url.into();
                            changed = true;
                        }
                    }
                    _ => {}
                }
            }
        }
    }
    if record["type"] == "event_msg" && record["payload"]["type"] == "user_message" {
        for field in ["images", "local_images"] {
            if let Some(images) = record["payload"]
                .get_mut(field)
                .and_then(Value::as_array_mut)
            {
                for item in images {
                    if let Some(path) = item
                        .as_str()
                        .and_then(|value| replace(value, field == "images", &mut target))
                    {
                        *item = path.into();
                        changed = true;
                    }
                }
            }
        }
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_relative_links_to_selected_windows_files_with_verbatim_paths() -> Result<()> {
        let destination = tempfile::tempdir()?;
        let reference = destination.path().canonicalize()?.join("Reference.md");
        let targets = Targets {
            files: BTreeMap::from([(r"\\?\C:\workspace\Reference.md".into(), reference.clone())]),
            source_os: "windows".into(),
            ..Targets::default()
        };
        let updated = rewrite_markdown(
            "[reference](Reference.md#details)",
            Some(r"\\?\C:\workspace\Project knowledge.md"),
            |path| targets.destination(path),
        );
        let mut expected = Url::from_file_path(reference).map_err(|_| "Invalid test path")?;
        expected.set_fragment(Some("details"));
        assert_eq!(updated, format!("[reference]({expected})"));
        assert!(targets
            .destination("C:/workspace/Reference.md.bak")
            .is_none());
        Ok(())
    }
}
