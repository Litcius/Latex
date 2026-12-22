//! Computations whose results are published, and regenerating them.

use std::collections::BTreeSet;
use std::sync::atomic::Ordering;

use litcius_workspace::{self as ws, Document};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::datasets::{join, manifest, metadata_id, read_artifact, writable, METADATA_TYPE};
use crate::error::{cancelled, conflict, invalid, Code, Result};
use crate::{Analysis, Run};

const GENERATOR: &str = "litcius-analysis";
/// The only regression parameters that are recorded and replayed.
const REGRESSION: [&str; 8] = [
    "model",
    "y",
    "x",
    "degree",
    "intercept",
    "weights",
    "missing",
    "confidence",
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Input {
    name: String,
    artifact: String,
}

/// Everything needed to run a computation again. It is stored in the manifests
/// it produced and names no file and no program, only artifacts and parameters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Job {
    Pipeline {
        output_id: String,
        dataset: String,
        pipeline: String,
        #[serde(default)]
        inputs: Vec<Input>,
    },
    Regression {
        output_id: String,
        dataset: String,
        parameters: Map<String, Value>,
        #[serde(default)]
        values: Vec<Value>,
    },
}

impl Job {
    fn outputs(&self) -> Vec<String> {
        match self {
            Job::Pipeline { output_id, .. } => {
                vec![output_id.clone(), metadata_id(output_id)]
            }
            Job::Regression {
                output_id, values, ..
            } => {
                let mut out = vec![format!("{output_id}-model")];
                if !values.is_empty() {
                    out.push(format!("{output_id}-values"));
                    out.push(format!("{output_id}-macros"));
                }
                out
            }
        }
    }

    /// The artifacts read, without their metadata.
    fn sources(&self) -> Vec<&str> {
        match self {
            Job::Pipeline {
                dataset,
                pipeline,
                inputs,
                ..
            } => [dataset.as_str(), pipeline.as_str()]
                .into_iter()
                .chain(inputs.iter().map(|i| i.artifact.as_str()))
                .collect(),
            Job::Regression { dataset, .. } => vec![dataset],
        }
    }

    fn dependencies(&self, catalog: &ws::Catalog) -> Vec<String> {
        let mut out = Vec::new();
        for source in self.sources() {
            out.push(source.to_string());
            let metadata = metadata_id(source);
            if catalog.artifacts.contains_key(&metadata) {
                out.push(metadata);
            }
        }
        let mut seen = BTreeSet::new();
        out.retain(|id| seen.insert(id.clone()));
        out
    }
}

/// The job recorded in a manifest this crate wrote.
pub(crate) fn recorded(manifest: &ws::Manifest) -> Option<Job> {
    let generation = manifest.generation.as_ref()?;
    if generation.generator.as_ref()?.name != GENERATOR {
        return None;
    }
    let job: Job =
        serde_json::from_value(generation.configuration.as_ref()?.get("job")?.clone()).ok()?;
    job.outputs().contains(&manifest.artifact_id).then_some(job)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunPipeline {
    dataset_id: String,
    pipeline_id: String,
    output_id: String,
    #[serde(default)]
    inputs: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    overwrite: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Publish {
    dataset_id: String,
    output_id: String,
    regression: Map<String, Value>,
    #[serde(default)]
    values: Vec<Value>,
    /// File name, without extension, of the values and macro files.
    #[serde(default)]
    stem: Option<String>,
    #[serde(default)]
    overwrite: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Regenerate {
    #[serde(default)]
    artifact_id: Option<String>,
}

fn regression_parameters(given: &Map<String, Value>) -> Map<String, Value> {
    given
        .iter()
        .filter(|(k, v)| REGRESSION.contains(&k.as_str()) && !v.is_null())
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

impl Analysis {
    /// Describe, correlation and regression without publishing anything.
    pub(crate) fn explore(
        &self,
        workspace: &ws::Workspace,
        method: &str,
        value: Value,
        run: &Run,
    ) -> Result<Value> {
        let allowed: &[&str] = match method {
            "analysis.describe" => &["columns", "ddof", "confidence", "quantiles"],
            "analysis.correlation" => &["columns", "method"],
            _ => &[],
        };
        let id = value["datasetId"]
            .as_str()
            .ok_or_else(|| invalid("invalid arguments: missing datasetId"))?;
        let mut params = Map::new();
        for key in allowed {
            if !value[*key].is_null() {
                params.insert((*key).into(), value[*key].clone());
            }
        }
        if method == "analysis.regression" {
            let given = value["regression"]
                .as_object()
                .ok_or_else(|| invalid("invalid arguments: missing regression"))?;
            params = regression_parameters(given);
            if !value["values"].is_null() {
                params.insert("values".into(), value["values"].clone());
            }
        }
        let catalog = workspace.load()?;
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let (dataset, _) = self.load_dataset(&mut session, workspace, &catalog, id)?;
        params.insert("datasetId".into(), dataset.into());
        let mut result = session.call(method, params.into())?;
        if let Some(residuals) = result["residualsDatasetId"].as_str() {
            session.call("dataset.close", json!({ "datasetId": residuals }))?;
            result
                .as_object_mut()
                .map(|o| o.remove("residualsDatasetId"));
        }
        self.trim(&mut session);
        Ok(result)
    }

    pub(crate) fn run_pipeline(
        &self,
        workspace: &ws::Workspace,
        a: RunPipeline,
        run: &Run,
    ) -> Result<Value> {
        let job = Job::Pipeline {
            output_id: a.output_id,
            dataset: a.dataset_id,
            pipeline: a.pipeline_id,
            inputs: a
                .inputs
                .into_iter()
                .map(|(name, artifact)| Input { name, artifact })
                .collect(),
        };
        self.execute(workspace, &job, None, a.overwrite, run)
    }

    pub(crate) fn publish(
        &self,
        workspace: &ws::Workspace,
        a: Publish,
        run: &Run,
    ) -> Result<Value> {
        let job = Job::Regression {
            output_id: a.output_id,
            dataset: a.dataset_id,
            parameters: regression_parameters(&a.regression),
            values: a.values,
        };
        self.execute(workspace, &job, a.stem.as_deref(), a.overwrite, run)
    }

    /// The manifests a job publishes: the existing ones, or new ones at the
    /// default places.
    fn manifests(
        &self,
        workspace: &ws::Workspace,
        catalog: &ws::Catalog,
        job: &Job,
        stem: Option<&str>,
    ) -> Result<Vec<ws::Manifest>> {
        let dirs = &workspace.config().directories;
        let outputs = job.outputs();
        let places: Vec<(&str, String, &str)> = match job {
            Job::Pipeline { output_id, .. } => vec![
                (
                    "processedDataset",
                    join(&dirs.processed_data, &format!("{output_id}.csv")),
                    "csv",
                ),
                (
                    METADATA_TYPE,
                    join(&dirs.metadata, &format!("{output_id}.json")),
                    "json",
                ),
            ],
            Job::Regression { output_id, .. } => {
                let stem = stem.unwrap_or(output_id);
                ws::check_name(stem)?;
                vec![
                    (
                        "statisticalModel",
                        join(&dirs.models, &format!("{output_id}.json")),
                        "json",
                    ),
                    (
                        "numericalResult",
                        join(&dirs.values, &format!("{stem}.values.json")),
                        "json",
                    ),
                    (
                        "numericalResult",
                        join(&dirs.values, &format!("{stem}.tex")),
                        "tex",
                    ),
                ]
            }
        };
        let dependencies = job.dependencies(catalog);
        for id in &dependencies {
            if outputs.contains(id) {
                return Err(invalid(format!("{id} cannot be computed from itself")));
            }
        }
        let mut out = Vec::new();
        for (i, (id, (kind, path, format))) in outputs.iter().zip(places).enumerate() {
            ws::check_id(id)?;
            let mut m = match catalog.artifacts.get(id) {
                Some(found) if found.value.artifact_type != kind => {
                    return Err(conflict(format!("{id} is a {}", found.value.artifact_type)));
                }
                Some(found) => found.value.clone(),
                None => {
                    let mut m = ws::Manifest::new(id, kind, &path);
                    m.format = Some(format.into());
                    m
                }
            };
            // The macro file follows the value set it is made from.
            m.dependencies = match job {
                Job::Regression { .. } if i == 2 => vec![outputs[1].clone()],
                _ => dependencies.clone(),
            };
            out.push(m);
        }
        Ok(out)
    }

    /// Runs a job and publishes its outputs as one generation. On failure or
    /// cancellation the previous files stay.
    fn execute(
        &self,
        workspace: &ws::Workspace,
        job: &Job,
        stem: Option<&str>,
        overwrite: bool,
        run: &Run,
    ) -> Result<Value> {
        writable(workspace)?;
        let catalog = workspace.load()?;
        let report = workspace.status()?;
        for source in job.dependencies(&catalog) {
            let state = report.artifacts.get(&source).map(|s| s.state);
            if matches!(
                state,
                None | Some(ws::State::Missing | ws::State::Conflict | ws::State::Processing)
            ) {
                return Err(conflict(format!("the input {source} is not usable")));
            }
        }
        let mut manifests = self.manifests(workspace, &catalog, job, stem)?;
        for m in &mut manifests {
            m.generation = Some(ws::Generation {
                generator: Some(ws::Generator {
                    name: GENERATOR.into(),
                    version: Some(env!("CARGO_PKG_VERSION").into()),
                    ..Default::default()
                }),
                ..Default::default()
            });
        }
        let paths: Vec<String> = manifests.iter().map(|m| m.path.clone()).collect();
        let outputs = job.outputs();
        let mut publication = workspace.begin(manifests.clone())?;
        if overwrite {
            publication.allow_overwrite();
        }
        let produced = self.produce(workspace, &catalog, job, &publication, &manifests, run);
        let produced = produced.and_then(|done| {
            if run.cancel.load(Ordering::SeqCst) {
                return Err(cancelled());
            }
            Ok(done)
        });
        let (mut configuration, result) = match produced {
            Ok(done) => done,
            // Cancelling is not a failure of the artifact.
            Err(e) if e.code == Code::Cancelled => return Err(e),
            Err(e) => {
                publication.fail(&e.message)?;
                return Err(e);
            }
        };
        configuration.insert(
            "job".into(),
            serde_json::to_value(job).map_err(|e| invalid(e.to_string()))?,
        );
        for id in &outputs {
            publication.set_configuration(id, configuration.clone())?;
        }
        let generation = publication.commit()?;
        Ok(json!({
            "generationId": generation,
            "artifacts": outputs.iter().zip(&paths)
                .map(|(id, path)| json!({ "artifactId": id, "path": path }))
                .collect::<Vec<_>>(),
            "result": result,
        }))
    }

    /// Computes the outputs into the publication's staging files. Returns what
    /// to record besides the job, and what to report.
    fn produce(
        &self,
        workspace: &ws::Workspace,
        catalog: &ws::Catalog,
        job: &Job,
        publication: &ws::Publication<'_>,
        manifests: &[ws::Manifest],
        run: &Run,
    ) -> Result<(Map<String, Value>, Value)> {
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let mut configuration = Map::new();
        let outputs = job.outputs();
        let report = match job {
            Job::Pipeline {
                dataset,
                pipeline,
                inputs,
                ..
            } => {
                let source = manifest(catalog, pipeline)?;
                let steps: Value = serde_json::from_slice(&read_artifact(workspace, &source.path)?)
                    .map_err(|e| invalid(format!("the pipeline is not JSON: {e}")))?;
                let (data, _) = self.load_dataset(&mut session, workspace, catalog, dataset)?;
                let mut named = Map::new();
                for input in inputs {
                    let (id, _) =
                        self.load_dataset(&mut session, workspace, catalog, &input.artifact)?;
                    named.insert(input.name.clone(), id.into());
                }
                let out = session.call(
                    "pipeline.run",
                    json!({
                        "datasetId": data, "pipeline": steps, "inputs": named,
                        "outputPath": publication.staged_path(&outputs[0])?,
                    }),
                )?;
                session.call("dataset.close", json!({ "datasetId": out["datasetId"] }))?;
                let metadata = ws::canonical(&out["metadata"]);
                ws::DatasetMetadata::from_json(&metadata)?;
                publication.stage(&outputs[1], &metadata)?;
                let columns: Vec<Value> = out["columns"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|c| json!({ "name": c["name"], "type": c["type"] }))
                    .collect();
                configuration.insert("columns".into(), columns.into());
                configuration.insert("units".into(), out["record"]["units"].clone());
                configuration.insert("libraries".into(), out["record"]["libraries"].clone());
                configuration.insert("platformSensitive".into(), out["platformSensitive"].clone());
                json!({ "rows": out["rows"], "columns": out["columns"], "steps": out["steps"] })
            }
            Job::Regression {
                dataset,
                parameters,
                values,
                ..
            } => {
                let (data, _) = self.load_dataset(&mut session, workspace, catalog, dataset)?;
                let mut params = regression_parameters(parameters);
                params.insert("datasetId".into(), data.into());
                if !values.is_empty() {
                    params.insert("values".into(), values.clone().into());
                }
                let mut out = session.call("analysis.regression", params.into())?;
                if let Some(residuals) = out["residualsDatasetId"].as_str() {
                    session.call("dataset.close", json!({ "datasetId": residuals }))?;
                }
                let record = out["record"].take();
                configuration.insert("units".into(), record["units"].clone());
                configuration.insert("libraries".into(), record["libraries"].clone());
                let document = out["valuesDocument"].take();
                if let Some(object) = out.as_object_mut() {
                    for key in ["record", "valuesDocument", "residualsDatasetId"] {
                        object.remove(key);
                    }
                }
                publication.stage(&outputs[0], &ws::canonical(&out))?;
                if !values.is_empty() {
                    let set = ws::ValueSet::from_json(&ws::canonical(&document))?;
                    publication.stage(&outputs[1], &set.to_json()?)?;
                    publication.stage(&outputs[2], set.to_latex(&manifests[2].path)?.as_bytes())?;
                }
                out
            }
        };
        self.trim(&mut session);
        Ok((configuration, report))
    }

    /// One artifact, or everything stale in dependency order, only by running
    /// recorded jobs again.
    pub(crate) fn regenerate(
        &self,
        workspace: &ws::Workspace,
        a: Regenerate,
        run: &Run,
    ) -> Result<Value> {
        writable(workspace)?;
        let order = match &a.artifact_id {
            Some(id) => vec![id.clone()],
            None => workspace
                .status()?
                .to_regenerate()
                .map_err(|e| conflict(e.to_string()))?,
        };
        let (mut done, mut failed, mut skipped) = (Vec::new(), Vec::new(), Vec::new());
        // Outputs of jobs already run, successfully or not.
        let mut tried = BTreeSet::new();
        for id in order {
            if tried.contains(&id) {
                continue;
            }
            if run.cancel.load(Ordering::SeqCst) {
                return Err(cancelled());
            }
            // Read again: an earlier job changes what later ones see.
            let catalog = workspace.load()?;
            let report = workspace.status()?;
            // An upstream job may have produced the same bytes as before.
            let current = report.artifacts.get(&id).map(|s| s.state) == Some(ws::State::Current);
            if current && a.artifact_id.is_none() {
                continue;
            }
            let job = match runnable(&catalog, &report, &manifest(&catalog, &id)?) {
                Ok(job) => job,
                Err(reason) if a.artifact_id.is_some() => {
                    return Err(conflict(format!("{id} cannot be regenerated: {reason}")));
                }
                Err(reason) => {
                    skipped.push(json!({ "artifactId": id, "reason": reason }));
                    continue;
                }
            };
            tried.extend(job.outputs());
            match self.execute(workspace, &job, None, false, run) {
                Ok(_) => done.extend(job.outputs()),
                Err(e) if a.artifact_id.is_some() || e.code == Code::Cancelled => return Err(e),
                Err(e) => failed.push(json!({ "artifactId": id, "error": e })),
            }
        }
        Ok(json!({ "regenerated": done, "failed": failed, "skipped": skipped }))
    }
}

/// The recorded job of an artifact, if it may run now.
fn runnable(
    catalog: &ws::Catalog,
    report: &ws::Report,
    manifest: &ws::Manifest,
) -> std::result::Result<Job, String> {
    let job = recorded(manifest).ok_or("it was not generated by Litcius Data Analysis")?;
    let state = |id: &str| report.artifacts.get(id).map(|s| s.state);
    for input in job.dependencies(catalog) {
        let usable = matches!(
            state(&input),
            Some(ws::State::Current | ws::State::Frozen | ws::State::Unknown)
        );
        if !usable {
            return Err(format!("the input {input} is not current"));
        }
    }
    for output in job.outputs() {
        if matches!(
            state(&output),
            Some(ws::State::Conflict | ws::State::Frozen)
        ) {
            return Err(format!("{output} is frozen or was changed by hand"));
        }
    }
    Ok(job)
}
