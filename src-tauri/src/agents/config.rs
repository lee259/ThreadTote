use super::Result;
use std::{fs::File, io::Read, path::Path};

pub(crate) const LIMIT: u64 = 1024 * 1024;

pub(crate) fn read_text(path: &Path) -> Result<String> {
    let mut text = String::new();
    File::open(path)?
        .take(LIMIT + 1)
        .read_to_string(&mut text)?;
    if text.len() as u64 > LIMIT {
        return Err("A configuration file is too large".into());
    }
    Ok(text)
}

pub(crate) fn portable_https_url(raw: &str) -> Option<url::Url> {
    let url = url::Url::parse(raw).ok()?;
    let domain = url.domain()?.trim_end_matches('.');
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !domain.contains('.')
        || domain.ends_with(".localhost")
        || domain.ends_with(".local")
    {
        return None;
    }
    Some(url)
}

pub(crate) fn identifier(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && !matches!(name, "." | "..")
}
