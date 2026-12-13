use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
#[cfg(all(unix, feature = "cli"))]
use std::process::Stdio;
use std::{fs, path::Path, process::Command};
#[cfg(feature = "cli")]
use std::{
    fs::File,
    io::{self, Read, Seek},
};
use tempfile::NamedTempFile;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

const RELEASES_FEED: &str = "https://github.com/lee259/ThreadTote/releases.atom";
const RELEASES_PAGE: &str = "https://github.com/lee259/ThreadTote/releases";
const CHECKSUMS: &str = "SHA256SUMS";
const MAX_METADATA_BYTES: u64 = 4 * 1024 * 1024;
const MAX_PACKAGE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Status {
    Unsupported {
        current_version: String,
    },
    Current {
        current_version: String,
    },
    Unavailable {
        current_version: String,
        version: String,
    },
    Available(Offer),
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Offer {
    current_version: String,
    version: String,
    asset_name: String,
}

#[derive(Deserialize)]
struct Feed {
    #[serde(rename = "entry", default)]
    entries: Vec<Entry>,
}

#[derive(Deserialize)]
struct Entry {
    #[serde(rename = "link", default)]
    links: Vec<Link>,
}

#[derive(Deserialize)]
struct Link {
    #[serde(rename = "@href")]
    href: String,
}

fn platform_asset_name(version: &Version) -> Option<String> {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some(format!("threadtote-{version}-macos-arm64.tar.gz"))
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        Some(format!("threadtote-{version}-linux-x64.tar.gz"))
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        Some(format!("threadtote-{version}-windows-x64.zip"))
    } else {
        None
    }
}

fn select_for_asset(
    current: &Version,
    feed: Feed,
    make_asset: impl Fn(&Version) -> String,
    has_asset: impl Fn(&str) -> Result<bool>,
) -> Result<Status> {
    let current_version = current.to_string();
    let latest = feed
        .entries
        .into_iter()
        .flat_map(|entry| entry.links)
        .filter_map(|link| {
            let (releases_page, version) = link.href.split_once("/tag/v")?;
            if !releases_page.eq_ignore_ascii_case(RELEASES_PAGE) {
                return None;
            }
            Version::parse(version).ok()
        })
        .filter(|version| version > current && version.pre.is_empty() && version.build.is_empty())
        .max();
    let Some(version) = latest else {
        return Ok(Status::Current { current_version });
    };

    let asset_name = make_asset(&version);
    let base = format!("{RELEASES_PAGE}/download/v{version}");
    let version = version.to_string();
    if !has_asset(&format!("{base}/{asset_name}"))? || !has_asset(&format!("{base}/{CHECKSUMS}"))? {
        return Ok(Status::Unavailable {
            current_version,
            version,
        });
    }
    Ok(Status::Available(Offer {
        current_version,
        version,
        asset_name,
    }))
}

pub fn check() -> Result<Status> {
    let current = Version::parse(env!("CARGO_PKG_VERSION"))?;
    if platform_asset_name(&current).is_none() {
        return Ok(Status::Unsupported {
            current_version: current.to_string(),
        });
    }
    let feed = quick_xml::de::from_reader(get_metadata(RELEASES_FEED)?.as_slice())?;
    select_for_asset(
        &current,
        feed,
        |v| platform_asset_name(v).unwrap_or_default(),
        asset_exists,
    )
}

fn asset_exists(url: &str) -> Result<bool> {
    let null_sink = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let response = curl(url, MAX_PACKAGE_BYTES)
        .args([
            "--head",
            "--output",
            null_sink,
            "--write-out",
            "%{http_code}",
        ])
        .output()?;
    if response.status.success() {
        return Ok(true);
    }
    if response.stdout == b"404" {
        return Ok(false);
    }
    Err("Could not read ThreadTote release information from GitHub.".into())
}

fn curl(url: &str, max_bytes: u64) -> Command {
    let bin = if cfg!(target_os = "macos") {
        "/usr/bin/curl"
    } else if cfg!(windows) {
        "curl.exe"
    } else {
        "curl"
    };
    let mut command = Command::new(bin);
    command.args([
        "-q",
        "--fail",
        "--silent",
        "--show-error",
        "--location",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--max-redirs",
        "4",
        "--connect-timeout",
        "8",
        "--max-time",
        "90",
        "--user-agent",
        "ThreadTote",
        "--max-filesize",
    ]);
    command.arg(max_bytes.to_string()).arg(url);
    command
}

fn get_metadata(url: &str) -> Result<Vec<u8>> {
    let response = curl(url, MAX_METADATA_BYTES).output()?;
    if !response.status.success() {
        return Err("Could not read ThreadTote release information from GitHub.".into());
    }
    Ok(response.stdout)
}

fn expected_digest(manifest: &str, filename: &str) -> Result<String> {
    let mut matching = manifest.lines().filter_map(|line| {
        let (digest, name) = line.split_once(char::is_whitespace)?;
        (name.trim_start().trim_start_matches('*') == filename).then_some(digest)
    });
    let digest = matching
        .next()
        .filter(|digest| digest.len() == 64 && digest.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or("The update checksum is missing or invalid.")?;
    if matching.next().is_some() {
        return Err("The update checksum is missing or invalid.".into());
    }
    Ok(digest.to_ascii_lowercase())
}

fn fetch_package(offer: &Offer, directory: &Path) -> Result<NamedTempFile> {
    let base = format!("{RELEASES_PAGE}/download/v{}", offer.version);
    let manifest = String::from_utf8(get_metadata(&format!("{base}/{CHECKSUMS}"))?)?;
    let digest = expected_digest(&manifest, &offer.asset_name)?;
    let package = NamedTempFile::new_in(directory)?;
    let response = curl(&format!("{base}/{}", offer.asset_name), MAX_PACKAGE_BYTES)
        .arg("--output")
        .arg(package.path())
        .output()?;
    if !response.status.success() {
        return Err("Could not download the update from GitHub.".into());
    }
    verify_package(package.path(), &digest)?;
    Ok(package)
}

fn verify_package(path: &Path, digest: &str) -> Result<()> {
    let size = fs::metadata(path)?.len();
    if size == 0 || size > MAX_PACKAGE_BYTES {
        return Err("The update package size is invalid.".into());
    }
    if format!("{:x}", Sha256::digest(fs::read(path)?)) != digest {
        return Err("The update checksum did not match.".into());
    }
    Ok(())
}

#[cfg(feature = "cli")]
pub fn apply_cli() -> Result<serde_json::Value> {
    let report = check()?;
    let Status::Available(offer) = report else {
        return Ok(serde_json::to_value(report)?);
    };
    let executable = std::env::current_exe()?;
    let expected_name = if cfg!(windows) {
        "threadtote.exe"
    } else {
        "threadtote"
    };
    let matches_name = executable
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case(expected_name));
    if !matches_name || !fs::symlink_metadata(&executable)?.is_file() {
        return Err("Use a standalone threadtote executable to apply this update.".into());
    }
    let directory = executable
        .parent()
        .ok_or("Could not locate the CLI installation folder.")?;
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(directory.join(".threadtote-update.lock"))?;
    lock.try_lock()?;
    let package = fetch_package(&offer, directory)?;
    replace_cli(package.path(), &executable)?;
    Ok(serde_json::json!({
        "status": "updated",
        "previous_version": offer.current_version,
        "version": offer.version,
        "executable": executable,
    }))
}

#[cfg(all(unix, feature = "cli"))]
fn replace_cli(package: &Path, executable: &Path) -> Result<()> {
    use std::os::unix::fs::PermissionsExt;

    let directory = executable
        .parent()
        .ok_or("Could not locate the CLI installation folder.")?;
    let mut binary = NamedTempFile::new_in(directory)?;
    extract_cli(package, binary.as_file_mut())?;
    binary
        .as_file()
        .set_permissions(fs::Permissions::from_mode(0o755))?;
    #[cfg(target_os = "macos")]
    if !Command::new("/usr/bin/codesign")
        .args(["--verify", "--strict"])
        .arg(binary.path())
        .output()?
        .status
        .success()
    {
        return Err("The CLI update binary failed macOS signature verification.".into());
    }
    binary.as_file().sync_all()?;
    binary.persist(executable).map_err(|error| error.error)?;
    Ok(())
}

#[cfg(all(unix, feature = "cli"))]
fn extract_cli(package: &Path, binary: &mut File) -> Result<()> {
    let tar_bin = if cfg!(target_os = "macos") {
        "/usr/bin/tar"
    } else {
        "tar"
    };
    let mut child = Command::new(tar_bin)
        .args(["-xOzf"])
        .arg(package)
        .arg("threadtote")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()?;
    let stream = child.stdout.take().expect("tar stdout is piped");
    let written = io::copy(&mut stream.take(MAX_PACKAGE_BYTES + 1), binary);
    let status = child.wait()?;
    let written = written?;
    if !status.success() || written < 32 || written > MAX_PACKAGE_BYTES {
        return Err("The CLI update archive does not contain a usable executable.".into());
    }
    let mut header = [0; 8];
    binary.rewind()?;
    binary.read_exact(&mut header)?;
    #[cfg(target_os = "macos")]
    if header != [0xcf, 0xfa, 0xed, 0xfe, 0x0c, 0x00, 0x00, 0x01] {
        return Err("The CLI update archive does not contain an arm64 macOS executable.".into());
    }
    #[cfg(target_os = "linux")]
    if &header[..4] != b"\x7fELF" {
        return Err("The CLI update archive does not contain a Linux ELF executable.".into());
    }
    Ok(())
}

#[cfg(all(windows, feature = "cli"))]
fn replace_cli(package: &Path, executable: &Path) -> Result<()> {
    let directory = executable
        .parent()
        .ok_or("Could not locate the CLI installation folder.")?;
    let mut binary = NamedTempFile::new_in(directory)?;
    extract_cli_zip(package, binary.as_file_mut())?;
    binary.as_file().sync_all()?;
    let backup = executable.with_extension("exe.old");
    let _ = fs::remove_file(&backup);
    if executable.exists() {
        fs::rename(executable, &backup)?;
    }
    if let Err(error) = binary.persist(executable) {
        let _ = fs::rename(&backup, executable);
        return Err(Box::new(error.error));
    }
    let _ = fs::remove_file(&backup);
    Ok(())
}

#[cfg(all(windows, feature = "cli"))]
fn extract_cli_zip(package: &Path, binary: &mut File) -> Result<()> {
    let file = File::open(package)?;
    let mut archive = zip::ZipArchive::new(file)?;
    let mut entry = archive
        .by_name("threadtote.exe")
        .map_err(|_| "The CLI update zip does not contain threadtote.exe.")?;
    let written = io::copy(&mut entry.take(MAX_PACKAGE_BYTES + 1), binary)?;
    if written < 32 || written > MAX_PACKAGE_BYTES {
        return Err("The CLI update zip does not contain a usable executable.".into());
    }
    let mut header = [0; 2];
    binary.rewind()?;
    binary.read_exact(&mut header)?;
    if &header != b"MZ" {
        return Err("The CLI update archive does not contain a Windows executable.".into());
    }
    Ok(())
}

#[cfg(not(feature = "cli"))]
pub fn apply_cli() -> Result<serde_json::Value> {
    Ok(serde_json::to_value(check()?)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(tags: &[&str]) -> Feed {
        Feed {
            entries: tags
                .iter()
                .map(|tag| Entry {
                    links: vec![Link {
                        href: format!("{RELEASES_PAGE}/tag/{tag}"),
                    }],
                })
                .collect(),
        }
    }

    #[test]
    fn picks_the_highest_published_version_and_the_requested_artifact() {
        let current = Version::parse("0.2.0").unwrap();
        let make_asset = |v: &Version| format!("threadtote-{v}-macos-arm64.tar.gz");
        let asset_name = "threadtote-0.10.0-macos-arm64.tar.gz";
        let has_cli = |url: &str| Ok(url.ends_with(asset_name) || url.ends_with(CHECKSUMS));
        let status = select_for_asset(
            &current,
            feed(&["v0.9.0", "v0.10.0", "v2.0.0-beta.1"]),
            make_asset,
            has_cli,
        )
        .unwrap();
        assert_eq!(
            status,
            Status::Available(Offer {
                current_version: "0.2.0".into(),
                version: "0.10.0".into(),
                asset_name: asset_name.into(),
            })
        );
        assert_eq!(
            select_for_asset(&current, feed(&["v0.10.0"]), make_asset, |_| Ok(false)).unwrap(),
            Status::Unavailable {
                current_version: "0.2.0".into(),
                version: "0.10.0".into()
            }
        );
        assert_eq!(
            select_for_asset(&current, feed(&["v0.2.0", "v0.1.0"]), make_asset, has_cli).unwrap(),
            Status::Current {
                current_version: "0.2.0".into()
            }
        );
    }

    #[test]
    fn recognizes_release_links_with_either_repository_casing() {
        for repository in ["ThreadTote", "threadtote"] {
            let xml = format!(
                r#"<feed>
                    <entry><link rel="alternate" href="https://github.com/lee259/{repository}/releases/tag/v0.3.0"/></entry>
                    <entry><link rel="alternate" href="https://github.com/other/ThreadTote/releases/tag/v9.0.0"/></entry>
                    <entry><link rel="alternate" href="https://example.com/lee259/ThreadTote/releases/tag/v9.0.0"/></entry>
                </feed>"#
            );
            let feed = quick_xml::de::from_str(&xml).unwrap();
            let status = select_for_asset(
                &Version::parse("0.2.0").unwrap(),
                feed,
                |v| format!("threadtote-{v}-macos-arm64.tar.gz"),
                |_| Ok(true),
            )
            .unwrap();

            assert_eq!(
                status,
                Status::Available(Offer {
                    current_version: "0.2.0".into(),
                    version: "0.3.0".into(),
                    asset_name: "threadtote-0.3.0-macos-arm64.tar.gz".into(),
                }),
                "repository: {repository}",
            );
        }
    }

    #[test]
    fn verifies_only_the_exact_asset_and_rejects_corrupt_downloads() {
        let file = NamedTempFile::new().unwrap();
        fs::write(file.path(), b"sample").unwrap();
        let digest = format!("{:x}", Sha256::digest(b"sample"));
        let manifest = format!("{}  other.dmg\n{digest} *ThreadTote.dmg\n", "0".repeat(64));
        let expected = expected_digest(&manifest, "ThreadTote.dmg").unwrap();
        verify_package(file.path(), &expected).unwrap();

        assert!(expected_digest(&manifest, "Missing.dmg").is_err());
        assert!(expected_digest(&format!("{manifest}{manifest}"), "ThreadTote.dmg").is_err());
        fs::write(file.path(), b"corrupt").unwrap();
        assert!(verify_package(file.path(), &expected).is_err());
    }

    #[cfg(all(target_os = "macos", target_arch = "aarch64", feature = "cli"))]
    #[test]
    fn cli_replacement_leaves_old_file_on_failure_and_installs_a_valid_archive() {
        let sandbox = tempfile::tempdir().unwrap();
        let payload_dir = sandbox.path().join("payload");
        fs::create_dir(&payload_dir).unwrap();
        let path = sandbox.path().join("threadtote");
        let package = sandbox.path().join("update.tar.gz");
        fs::write(&path, b"old executable").unwrap();
        fs::write(&package, b"bad archive").unwrap();
        assert!(replace_cli(&package, &path).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"old executable");

        let payload = payload_dir.join("threadtote");
        // The full debug test runner can exceed the updater's 32 MiB limit.
        // Build a small real arm64 executable so codesign still verifies it.
        let source = sandbox.path().join("fixture.rs");
        fs::write(&source, "fn main() {}").unwrap();
        assert!(Command::new("rustc")
            .arg(&source)
            .arg("-o")
            .arg(&payload)
            .status()
            .unwrap()
            .success());
        let output = Command::new("/usr/bin/tar")
            .arg("-czf")
            .arg(&package)
            .arg("-C")
            .arg(&payload_dir)
            .arg("threadtote")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        replace_cli(&package, &path).unwrap();
        assert_eq!(fs::read(path).unwrap(), fs::read(payload).unwrap());
    }
}
