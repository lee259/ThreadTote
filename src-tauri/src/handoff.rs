use std::path::{Path, PathBuf};
use url::Url;

const RESTORE_URL: &str = "threadtote://restore";

fn has_bundle_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            ["zip", "age"]
                .iter()
                .any(|kind| extension.eq_ignore_ascii_case(kind))
        })
}

pub fn restore_url(path: &Path) -> Option<Url> {
    if !path.is_absolute() || !has_bundle_extension(path) {
        return None;
    }
    let file = Url::from_file_path(path).ok()?;
    let mut url = Url::parse(RESTORE_URL).ok()?;
    url.query_pairs_mut().append_pair("bundle", file.as_str());
    Some(url)
}

pub fn bundle_path(url: &Url) -> Option<PathBuf> {
    let mut base = url.clone();
    base.set_query(None);
    if base.as_str() != RESTORE_URL {
        return None;
    }
    let mut pairs = url.query_pairs();
    let (key, value) = pairs.next()?;
    if key != "bundle" || pairs.next().is_some() {
        return None;
    }
    let file = Url::parse(&value).ok()?;
    if file.scheme() != "file"
        || file.host().is_some()
        || file.query().is_some()
        || file.fragment().is_some()
    {
        return None;
    }
    let path = file.to_file_path().ok()?;
    (path.is_absolute() && has_bundle_extension(&path)).then_some(path)
}

pub fn open_bundle(path: PathBuf) -> crate::migration::Result<serde_json::Value> {
    if !cfg!(target_os = "macos") {
        return Err("Opening ThreadTote Desktop from the CLI is available on macOS.".into());
    }
    let path = path.canonicalize()?;
    let url = restore_url(&path).ok_or("Choose a .zip or .age migration bundle.")?;
    if !path.is_file() {
        return Err("Choose a regular migration bundle file.".into());
    }
    crate::migration::bundle_encrypted(path.clone())?;
    let status = std::process::Command::new("/usr/bin/open")
        .args(["-b", "dev.agentmigration.desktop", url.as_str()])
        .status()?;
    if !status.success() {
        return Err("Could not open ThreadTote Desktop. Install a version that supports bundle handoff, or choose the bundle in the app.".into());
    }
    Ok(serde_json::json!({ "status": "open_requested", "bundle": path }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn preserves_special_characters_in_local_bundle_paths() {
        let path = Path::new("/tmp/项目 A #1 & more %.ZIP");
        let url = restore_url(path).unwrap();
        assert_eq!(bundle_path(&url).as_deref(), Some(path));
    }

    #[test]
    fn accepts_only_the_restore_intent_and_one_local_bundle() {
        for invalid in [
            "https://restore?bundle=file:///tmp/work.zip",
            "threadtote://restore/extra?bundle=file:///tmp/work.zip",
            "threadtote://restore?bundle=https://example.com/work.zip",
            "threadtote://restore?bundle=file://remote/tmp/work.zip",
            "threadtote://restore?bundle=file:///tmp/work.txt",
            "threadtote://restore?bundle=file:///tmp/work.zip&apply=true",
            "threadtote://restore?bundle=file:///tmp/work.zip&bundle=file:///tmp/other.zip",
        ] {
            assert_eq!(
                bundle_path(&Url::parse(invalid).unwrap()),
                None,
                "{invalid}"
            );
        }
    }
}
