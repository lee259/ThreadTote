use super::{
    bundle, load_restore_report, pack_provider, parent, plan_id, preview_export_cancellable,
    publish_restore, restore_member, verify_provider, ExportCallback, ExportPreviewProgress,
};
use super::{Agent, RestoreProgress, Result, Roots, Selection};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Seek},
    path::{Path, PathBuf},
};
use tempfile::{tempdir_in, tempfile};
use zip::{write::SimpleFileOptions, ZipWriter};

const HEADER: &str = "threadtote-providers.json";
const VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProviderManifest {
    version: u32,
    providers: Vec<Agent>,
}

fn slug(agent: Agent) -> &'static str {
    match agent {
        Agent::Codex => "codex",
        Agent::ClaudeCode => "claude-code",
    }
}

fn member(agent: Agent) -> String {
    format!("{}.zip", slug(agent))
}

fn combined_id(recipient: Option<&str>, providers: &[&str], ids: &[&str]) -> Result<String> {
    plan_id(json!(["export-provider-set-v1", recipient, providers, ids]))
}

fn prepared_cancellable(
    roots: &Roots,
    selections: &[Selection],
    recipient: Option<&str>,
    cancel: &std::sync::atomic::AtomicBool,
    on_progress: &mut (dyn FnMut(super::ExportPreviewProgress) + Send),
) -> Result<(String, Vec<Value>)> {
    bundle::export_recipient(recipient)?;
    let mut providers = BTreeMap::new();
    for selection in selections {
        if providers.insert(slug(selection.agent), selection).is_some() {
            return Err("Choose each provider once.".into());
        }
    }
    let provider_total = providers.len().max(1);
    let mut previews = Vec::with_capacity(providers.len());
    for (provider_index, selection) in providers.values().enumerate() {
        if cancel.load(std::sync::atomic::Ordering::Relaxed) {
            return Err("Export preview cancelled.".into());
        }
        let mut scoped_progress = |mut event: super::ExportPreviewProgress| {
            event.provider_index = provider_index;
            event.provider_total = provider_total;
            on_progress(event);
        };
        previews.push(preview_export_cancellable(
            roots.clone(),
            (*selection).clone(),
            None,
            cancel,
            &mut scoped_progress,
        )?);
    }
    let ids = previews
        .iter()
        .map(|preview| {
            preview["plan_id"]
                .as_str()
                .ok_or("Provider export plan is missing")
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    Ok((
        combined_id(
            recipient,
            &providers.keys().copied().collect::<Vec<_>>(),
            &ids,
        )?,
        previews,
    ))
}

pub fn preview_export_set(
    roots: Roots,
    selections: Vec<Selection>,
    recipient: Option<&str>,
) -> Result<Value> {
    let mut noop = |_| {};
    preview_export_set_cancellable(
        roots,
        selections,
        recipient,
        &std::sync::atomic::AtomicBool::new(false),
        &mut noop,
    )
}

pub fn preview_export_set_cancellable(
    roots: Roots,
    selections: Vec<Selection>,
    recipient: Option<&str>,
    cancel: &std::sync::atomic::AtomicBool,
    on_progress: &mut (dyn FnMut(super::ExportPreviewProgress) + Send),
) -> Result<Value> {
    if selections.len() <= 1 {
        let selection = selections
            .into_iter()
            .next()
            .ok_or("Choose at least one provider to export.")?;
        return preview_export_cancellable(roots, selection, recipient, cancel, on_progress);
    }
    let (id, providers) =
        prepared_cancellable(&roots, &selections, recipient, cancel, on_progress)?;
    Ok(json!({
        "plan_id": id,
        "providers": providers,
        "encrypted": recipient.is_some(),
        "files": [],
        "project": null,
        "project_tracked_files": [],
        "project_tracked_changes": [],
    }))
}

pub fn export_set(
    roots: Roots,
    selections: Vec<Selection>,
    recipient: Option<&str>,
    output: PathBuf,
    approval: &str,
) -> Result<Value> {
    export_set_with_progress(roots, selections, recipient, output, approval, &mut |_| {})
}

pub fn export_set_with_progress(
    roots: Roots,
    mut selections: Vec<Selection>,
    recipient: Option<&str>,
    output: PathBuf,
    approval: &str,
    progress: &mut ExportCallback<'_>,
) -> Result<Value> {
    let key = bundle::export_recipient(recipient)?;
    let stale = "The export inputs changed. Refresh the preview.";
    if selections.len() == 1 {
        let (file, manifest, id) =
            pack_provider(roots, selections.remove(0), key.as_ref(), progress)?;
        if id != approval {
            return Err(stale.into());
        }
        bundle::publish(file, &output, key.as_ref(), progress)?;
        return Ok(json!({
            "agent": manifest.agent, "bundle": output, "files": manifest.files.keys().collect::<Vec<_>>(),
            "memory_files": super::memory_files(&manifest.files),
            "bundle_bytes": fs::metadata(&output).ok().map(|metadata| metadata.len()),
        }));
    }
    if selections.is_empty() {
        return Err("Choose at least one provider to export.".into());
    }
    selections.sort_by_key(|selection| slug(selection.agent));
    let providers: Vec<_> = selections.iter().map(|s| slug(s.agent)).collect();
    if providers.windows(2).any(|pair| pair[0] == pair[1]) {
        return Err("Choose each provider once.".into());
    }
    let mut archive = ZipWriter::new(tempfile()?);
    // Each member is already a ZIP. Deflating it again wastes CPU on Git packs.
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .large_file(true);
    archive.start_file(HEADER, options)?;
    serde_json::to_writer(
        &mut archive,
        &ProviderManifest {
            version: VERSION,
            providers: selections.iter().map(|s| s.agent).collect(),
        },
    )?;
    let mut results = Vec::new();
    let mut ids = Vec::new();
    for (index, selection) in selections.into_iter().enumerate() {
        let mut scoped = |mut event: ExportPreviewProgress| {
            event.provider_index = index;
            event.provider_total = providers.len();
            progress(event);
        };
        let (file, manifest, id) = pack_provider(roots.clone(), selection, None, &mut scoped)?;
        ids.push(id);
        results.push(
            json!({"agent": manifest.agent, "files": manifest.files.keys().collect::<Vec<_>>()}),
        );
        archive.start_file(member(manifest.agent), options)?;
        bundle::copy_archive(file, &mut archive, "combining", &mut scoped)?;
    }
    // Verify the actual archived inputs against the original preview before publication.
    let ids = ids.iter().map(String::as_str).collect::<Vec<_>>();
    if combined_id(recipient, &providers, &ids)? != approval {
        return Err(stale.into());
    }
    bundle::publish(archive.finish()?, &output, key.as_ref(), progress)?;
    Ok(json!({
        "bundle": output,
        "providers": results,
        "bundle_bytes": fs::metadata(&output).ok().map(|metadata| metadata.len()),
    }))
}

pub(super) fn providers(reader: &mut bundle::BundleReader) -> Result<Option<Vec<Agent>>> {
    let archive = &mut reader.0;
    let manifest: ProviderManifest = match archive.by_name(HEADER) {
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        result => {
            let header = result?;
            if header.size() > 4096 {
                return Err("Invalid provider bundle manifest.".into());
            }
            serde_json::from_reader(header)?
        }
    };
    if manifest.version != VERSION
        || manifest.providers.len() != 2
        || manifest.providers[0] == manifest.providers[1]
        || archive.len() != manifest.providers.len() + 1
        || manifest
            .providers
            .iter()
            .any(|&agent| archive.index_for_name(&member(agent)).is_none())
    {
        return Err("Invalid or unsupported provider bundle.".into());
    }
    Ok(Some(manifest.providers))
}

pub(super) fn open_member(
    reader: &mut bundle::BundleReader,
    agent: Agent,
) -> Result<bundle::BundleReader> {
    let mut file = tempfile()?;
    io::copy(&mut reader.0.by_name(&member(agent))?, &mut file)?;
    file.rewind()?;
    bundle::open(file, None)
}

pub(super) fn restore(
    mut reader: bundle::BundleReader,
    providers: Vec<Agent>,
    dest: PathBuf,
    source: &Path,
    digest: &str,
    approval: Option<&str>,
    progress: &mut dyn FnMut(RestoreProgress),
) -> Result<Value> {
    let id = plan_id(json!(["restore-provider-set-v1", source, dest, digest]))?;
    if approval.is_some_and(|approved| approved != id) {
        return Err("The bundle or restore destination changed. Refresh the preview.".into());
    }
    let stage = approval
        .is_some()
        .then(|| tempdir_in(parent(&dest)))
        .transpose()?;
    let mut reports = Vec::new();
    for agent in providers {
        progress(RestoreProgress::Opening);
        let member_stage = stage
            .as_ref()
            .map(|root| tempdir_in(root.path()))
            .transpose()?;
        let provider = restore_member(
            open_member(&mut reader, agent)?,
            &dest.join(slug(agent)),
            id.clone(),
            member_stage.as_ref(),
            parent(&dest),
            BTreeMap::new(),
            None,
            Some(agent),
            progress,
        )?;
        if let (Some(root), Some(member_stage)) = (&stage, member_stage) {
            publish_restore(&member_stage, &root.path().join(slug(agent)))?;
        }
        reports.push(provider);
    }
    let report =
        json!({"plan_id": id, "destination": dest, "providers": reports, "selected_files": []});
    if let Some(stage) = stage {
        fs::write(
            stage.path().join("restore-report.json"),
            serde_json::to_vec_pretty(&report)?,
        )?;
        publish_restore(&stage, &dest)?;
    }
    Ok(report)
}

pub(super) fn verify(
    dest: &Path,
    providers: &[Value],
    codex_bin: Option<PathBuf>,
) -> Result<Value> {
    let agents = providers
        .iter()
        .map(|report| serde_json::from_value::<Agent>(report["agent"].clone()))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    if agents.len() != 2 || agents[0] == agents[1] {
        return Err("Invalid provider list in the combined restore report.".into());
    }

    let reports = agents.into_iter().map(|agent| {
        let folder = dest.join(slug(agent));
        let checked = (|| -> Result<Value> {
            if folder.canonicalize()? != folder {
                return Err("The provider folder no longer matches the combined restore.".into());
            }
            let report = load_restore_report(&folder)?;
            if report["agent"] != slug(agent) || report["providers"].is_array() {
                return Err("The provider report does not match the combined restore.".into());
            }
            verify_provider(folder.clone(), &report, codex_bin.clone())
        })();
        match checked {
            Ok(result) => json!({ "agent": agent, "destination": folder, "result": result }),
            Err(error) => json!({ "agent": agent, "destination": folder, "verification_error": error.to_string() }),
        }
    }).collect::<Vec<_>>();
    Ok(json!({ "destination": dest, "providers": reports }))
}
