//! Migration bundle codecs, integrity checks, and publication.
use super::{
    claude, configuration, hash_copy_with_buffer, is_rollout, memory, parent, parts, references,
    report_bytes, split_absolute, validate_names, workspace::Project, Agent, ExportCallback,
    ExportPreviewProgress, Result, ARTIFACT_ROOTS, CODEX_ARCHIVE_ONLY_FORMAT, SESSION_ROOTS,
};
use age::{secrecy::ExposeSecret, x25519};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, BufRead, BufReader, Read, Seek, Write},
    iter,
    path::{Path, PathBuf},
};
use tempfile::{tempfile, NamedTempFile};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

#[derive(Serialize, Deserialize)]
pub(super) struct Entry {
    pub(super) member: String,
    pub(super) sha256: String,
    pub(super) mode: u32,
    pub(super) bytes: u64,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Manifest {
    pub(super) format: u32,
    #[serde(default, skip_serializing_if = "is_codex")]
    pub(super) agent: Agent,
    #[serde(default)]
    pub(super) source_os: String,
    pub(super) codex_home: String,
    pub(super) project: Option<Project>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub(super) workspaces: Vec<Project>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub(super) knowledge: BTreeMap<String, String>,
    pub(super) files: BTreeMap<String, Entry>,
}

fn is_codex(agent: &Agent) -> bool {
    *agent == Agent::Codex
}

pub(super) struct BundleReader(pub(super) ZipArchive<fs::File>);

pub(super) struct VerifiedBundle {
    pub(super) archive: ZipArchive<fs::File>,
    pub(super) manifest: Manifest,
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

pub(super) fn export_recipient(recipient: Option<&str>) -> Result<Option<x25519::Recipient>> {
    Ok(recipient
        .map(|value| {
            value
                .parse::<x25519::Recipient>()
                .map_err(|_| "Enter a valid age public key")
        })
        .transpose()?)
}

pub(super) fn export_entry(
    file: &Path,
    name: &str,
    member: String,
    output: &mut impl Write,
    metadata: Option<&mut Vec<u8>>,
    mut report: impl FnMut(u64),
) -> Result<Entry> {
    let mut source = fs::File::open(file)?;
    let before = source.metadata()?;
    let mut buffer = vec![0; 128 * 1024];
    let (sha256, bytes) = if let Some(metadata) = metadata {
        let mut reader = BufReader::new(&mut source);
        reader
            .by_ref()
            .take(4 * 1024 * 1024)
            .read_until(b'\n', metadata)?;
        hash_copy_with_buffer(
            &mut metadata.as_slice().chain(reader),
            output,
            &mut buffer,
            &mut report,
        )?
    } else {
        hash_copy_with_buffer(&mut source, output, &mut buffer, &mut report)?
    };
    source.rewind()?;
    let (current, current_size) =
        hash_copy_with_buffer(&mut source, &mut io::sink(), &mut buffer, report)?;
    let after = source.metadata()?;
    if before.len() != bytes
        || sha256 != current
        || bytes != current_size
        || before.modified()? != after.modified()?
        || file_mode(&before) != file_mode(&after)
    {
        return Err(format!("The source file changed during export: {name}").into());
    }
    Ok(Entry {
        member,
        sha256,
        mode: file_mode(&before),
        bytes,
    })
}

pub(super) fn write(
    files: &BTreeMap<String, PathBuf>,
    mut manifest: Manifest,
    progress: &mut ExportCallback<'_>,
) -> Result<(fs::File, Manifest)> {
    // Both the archive write and the source stability check read every byte.
    let total = files.values().try_fold(0u64, |sum, path| {
        fs::metadata(path).map(|m| sum.saturating_add(m.len().saturating_mul(2)))
    })?;
    let mut report = report_bytes(total, |percent| {
        progress(ExportPreviewProgress::stage("packing", percent.into(), 100))
    });
    report(0);
    let mut archive = ZipWriter::new(tempfile()?);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    for (index, (name, file)) in files.iter().enumerate() {
        let member = format!("objects/{index}");
        archive.start_file(
            &member,
            if name.ends_with("git/project.bundle") {
                options.compression_method(zip::CompressionMethod::Stored)
            } else {
                options
            },
        )?;
        manifest.files.insert(
            name.clone(),
            export_entry(file, name, member, &mut archive, None, &mut report)?,
        );
    }
    archive.start_file("manifest.json", options)?;
    serde_json::to_writer(&mut archive, &manifest)?;
    Ok((archive.finish()?, manifest))
}

pub(super) fn copy_archive(
    mut file: fs::File,
    output: &mut impl Write,
    phase: &str,
    progress: &mut ExportCallback<'_>,
) -> Result<()> {
    file.rewind()?;
    let mut report = report_bytes(file.metadata()?.len(), |percent| {
        progress(ExportPreviewProgress::stage(phase, percent.into(), 100))
    });
    report(0);
    let mut buffer = vec![0; 256 * 1024];
    loop {
        let len = file.read(&mut buffer)?;
        if len == 0 {
            return Ok(());
        }
        output.write_all(&buffer[..len])?;
        report(len as u64);
    }
}

pub(super) fn publish(
    plaintext: fs::File,
    output: &Path,
    recipient: Option<&x25519::Recipient>,
    progress: &mut ExportCallback<'_>,
) -> Result<()> {
    let mut bundle = NamedTempFile::new_in(parent(output))?;
    if let Some(recipient) = recipient {
        let encryptor =
            age::Encryptor::with_recipients(iter::once(recipient as &dyn age::Recipient))?;
        let mut writer = encryptor.wrap_output(&mut bundle)?;
        copy_archive(plaintext, &mut writer, "encrypting", progress)?;
        writer.finish()?;
    } else {
        copy_archive(plaintext, &mut bundle, "writing", progress)?;
    }
    progress(ExportPreviewProgress::stage("finishing", 0, 0));
    bundle.as_file().sync_all()?;
    bundle.persist_noclobber(output)?;
    Ok(())
}

fn read_bundle_header(file: &mut fs::File) -> Result<bool> {
    const AGE_HEADER: &[u8] = b"age-encryption.org/v1";
    let mut header = [0; AGE_HEADER.len()];
    match file.read_exact(&mut header) {
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => {
            return Err("Invalid bundle format".into());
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
    Err("Invalid bundle format".into())
}

pub fn bundle_encrypted(bundle: PathBuf) -> Result<bool> {
    if !fs::metadata(&bundle)?.is_file() {
        return Err("Choose a regular migration bundle file.".into());
    }
    read_bundle_header(&mut fs::File::open(bundle)?)
}

fn decrypt_bundle(bundle: fs::File, key: PathBuf) -> Result<fs::File> {
    if fs::metadata(&key)?.len() > 128 * 1024 {
        return Err("Invalid receiving private key file".into());
    }
    let keys = fs::read_to_string(key)?;
    let identities = keys
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(|line| {
            line.parse::<x25519::Identity>()
                .map_err(|_| "Invalid receiving private key format")
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let decryptor = age::Decryptor::new(BufReader::new(bundle))?;
    let mut reader = decryptor
        .decrypt(identities.iter().map(|key| key as &dyn age::Identity))
        .map_err(|_| "The private key does not match or the bundle is damaged")?;
    let mut plain = tempfile()?;
    io::copy(&mut reader, &mut plain)?;
    plain.rewind()?;
    Ok(plain)
}

pub(super) fn open(mut bundle: fs::File, key: Option<PathBuf>) -> Result<BundleReader> {
    if read_bundle_header(&mut bundle)? {
        bundle = decrypt_bundle(
            bundle,
            key.ok_or("This bundle is encrypted. Provide the receiving private key.")?,
        )?;
    }
    Ok(BundleReader(ZipArchive::new(bundle)?))
}

impl BundleReader {
    pub(super) fn verify(
        self,
        mut stage_for: impl FnMut(&Manifest, &[&str]) -> Result<Option<PathBuf>>,
        mut progress: impl FnMut(Agent, u8),
    ) -> Result<VerifiedBundle> {
        let mut archive = self.0;
        let header = archive.by_name("manifest.json")?;
        if header.size() > 32 * 1024 * 1024 {
            return Err("The bundle manifest is too large".into());
        }
        let manifest: Manifest = serde_json::from_reader(header)?;
        if !matches!(
            (manifest.agent, manifest.format),
            (Agent::Codex, 1..=3 | CODEX_ARCHIVE_ONLY_FORMAT) | (Agent::ClaudeCode, 4..=6)
        ) {
            return Err("Unsupported bundle version".into());
        }
        if (!manifest.workspaces.is_empty() || !manifest.knowledge.is_empty())
            && manifest.format < 3
        {
            return Err("Unsupported bundle version".into());
        }
        if manifest.project.is_none() && !manifest.workspaces.is_empty() {
            return Err("The project files are missing metadata".into());
        }
        let mut workspace_roots = BTreeSet::new();
        for project in manifest.project.iter().chain(&manifest.workspaces) {
            if split_absolute(&project.cwd).is_none() || !workspace_roots.insert(&project.cwd) {
                return Err("Invalid workspace mapping".into());
            }
        }
        references::validate_knowledge(&manifest)?;
        validate_names(manifest.files.keys().map(String::as_str))?;
        if archive.len() != manifest.files.len() + 1 {
            return Err("The bundle contains unlisted or duplicate objects".into());
        }
        let total = manifest
            .files
            .values()
            .fold(0u64, |total, entry| total.saturating_add(entry.bytes));
        let mut report = report_bytes(total, |percent| progress(manifest.agent, percent));
        report(0);
        let mut buffer = vec![0; 128 * 1024];
        for (index, (name, entry)) in manifest.files.iter().enumerate() {
            let path = parts(name)?;
            let codex = manifest.agent == Agent::Codex;
            let allowed = match path.as_slice() {
                ["codex", "AGENTS.md"] => codex,
                ["codex", group, _, ..] if codex => {
                    ARTIFACT_ROOTS.contains(group)
                        || (manifest.format >= 2 && memory::supported(&path[1..]))
                }
                ["original", group, _, ..] if codex => {
                    SESSION_ROOTS.contains(group) && is_rollout(name)
                }
                ["shared", "skills", _, _, ..] => codex,
                ["worktree", _, ..] => true,
                ["git", "project.bundle" | "staged.diff" | "unstaged.diff"] => true,
                ["workspaces", number, "git", "project.bundle" | "staged.diff" | "unstaged.diff"] => {
                    manifest.format >= 3
                        && number.parse::<usize>().is_ok_and(|index| {
                            (1..=manifest.workspaces.len()).contains(&index)
                                && index.to_string() == *number
                        })
                }
                ["knowledge", _, _] => {
                    manifest.format >= 3 && manifest.knowledge.contains_key(name)
                }
                ["reconnect", "dependencies.json"] => manifest.format >= 3,
                ["configuration", rest @ ..] if codex => {
                    manifest.format >= 3 && configuration::supported(rest)
                }
                ["configuration", super::claude_profile::USER_CONFIG] => {
                    manifest.format == 6 && entry.bytes <= configuration::LIMIT
                }
                _ if !codex && super::claude_profile::bundle_library_file(&path) => {
                    manifest.format >= 5 && entry.bytes <= super::claude_profile::LIBRARY_LIMIT
                }
                _ => !codex && claude::allowed(&path),
            };
            if !allowed || entry.member != format!("objects/{index}") || entry.mode > 0o777 {
                return Err(format!("Unsupported bundle entry: {name}").into());
            }
            let mut data = archive.by_name(&entry.member)?;
            if data.size() != entry.bytes {
                return Err(format!("File size does not match: {name}").into());
            }
            let (checksum, bytes) = if let Some(stage) = stage_for(&manifest, &path)? {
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
                hash_copy_with_buffer(&mut data, &mut out, &mut buffer, &mut report)?
            } else {
                hash_copy_with_buffer(&mut data, &mut io::sink(), &mut buffer, &mut report)?
            };
            if checksum != entry.sha256 || bytes != entry.bytes {
                return Err(format!("File integrity check failed: {name}").into());
            }
        }
        drop(report);
        Ok(VerifiedBundle { archive, manifest })
    }
}
