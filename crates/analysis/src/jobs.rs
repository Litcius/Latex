//! Computations whose results are published, and regenerating them.

use std::collections::BTreeSet;
use std::sync::atomic::Ordering;

use base64::Engine;
use litcius_workspace::{self as ws, Document};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::datasets::{join, manifest, metadata_id, read_artifact, writable, METADATA_TYPE};
use crate::error::{cancelled, conflict, invalid, Code, Result};
use crate::worker::Session;
use crate::{tables, Analysis, Run};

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
const FIT: [&str; 9] = [
    "model",
    "y",
    "x",
    "expression",
    "parameters",
    "weights",
    "missing",
    "confidence",
    "maxEvaluations",
];
const TEST: [&str; 10] = [
    "test",
    "column",
    "columns",
    "group",
    "mu",
    "alternative",
    "equalVariances",
    "method",
    "expected",
    "confidence",
];
const FORMATS: [&str; 3] = ["svg", "png", "pgfplots"];
const MAX_FIGURE: u64 = 32 << 20;
/// A larger SVG preview stalls a window that shows it, so it gets pixels.
const MAX_PREVIEW_SVG: u64 = 2 << 20;
const PREVIEW_WIDTH_PX: f64 = 2400.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Model {
    Regression,
    Fit,
    Test,
}

impl Model {
    const ALL: [Model; 3] = [Model::Regression, Model::Fit, Model::Test];

    /// The argument that carries the parameters.
    fn key(self) -> &'static str {
        match self {
            Model::Regression => "regression",
            Model::Fit => "fit",
            Model::Test => "test",
        }
    }

    fn method(self) -> &'static str {
        match self {
            Model::Regression => "analysis.regression",
            Model::Fit => "analysis.fit",
            Model::Test => "analysis.test",
        }
    }

    fn allowed(self) -> &'static [&'static str] {
        match self {
            Model::Regression => &REGRESSION,
            Model::Fit => &FIT,
            Model::Test => &TEST,
        }
    }

    fn parameters(self, given: &Map<String, Value>) -> Map<String, Value> {
        given
            .iter()
            .filter(|(k, v)| self.allowed().contains(&k.as_str()) && !v.is_null())
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Input {
    name: String,
    artifact: String,
}

/// Output files, what to record about them and what to report.
type Rendered = (Vec<Vec<u8>>, Map<String, Value>, Value);

/// Rendered figure files (`None` where too large), record and report.
type Drawn = (Vec<Option<Vec<u8>>>, Map<String, Value>, Value);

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
    Fit {
        output_id: String,
        dataset: String,
        parameters: Map<String, Value>,
        #[serde(default)]
        values: Vec<Value>,
    },
    Test {
        output_id: String,
        dataset: String,
        parameters: Map<String, Value>,
        #[serde(default)]
        values: Vec<Value>,
    },
    Table {
        output_id: String,
        dataset: String,
        content: Map<String, Value>,
        #[serde(default)]
        layout: tables::Layout,
    },
    Figure {
        output_id: String,
        datasets: Vec<Input>,
        config: Value,
        #[serde(default)]
        formats: Vec<String>,
    },
}

struct ModelJob<'a> {
    model: Model,
    dataset: &'a str,
    parameters: &'a Map<String, Value>,
    values: &'a [Value],
}

impl Job {
    fn new_model(
        model: Model,
        output_id: String,
        dataset: String,
        given: &Map<String, Value>,
        values: Vec<Value>,
    ) -> Job {
        let parameters = model.parameters(given);
        match model {
            Model::Regression => Job::Regression {
                output_id,
                dataset,
                parameters,
                values,
            },
            Model::Fit => Job::Fit {
                output_id,
                dataset,
                parameters,
                values,
            },
            Model::Test => Job::Test {
                output_id,
                dataset,
                parameters,
                values,
            },
        }
    }

    fn model(&self) -> Option<ModelJob<'_>> {
        let (model, dataset, parameters, values) = match self {
            Job::Regression {
                dataset,
                parameters,
                values,
                ..
            } => (Model::Regression, dataset, parameters, values),
            Job::Fit {
                dataset,
                parameters,
                values,
                ..
            } => (Model::Fit, dataset, parameters, values),
            Job::Test {
                dataset,
                parameters,
                values,
                ..
            } => (Model::Test, dataset, parameters, values),
            _ => return None,
        };
        Some(ModelJob {
            model,
            dataset,
            parameters,
            values,
        })
    }

    pub(crate) fn outputs(&self) -> Vec<String> {
        match self {
            Job::Pipeline { output_id, .. } => {
                vec![output_id.clone(), metadata_id(output_id)]
            }
            Job::Regression {
                output_id, values, ..
            }
            | Job::Fit {
                output_id, values, ..
            }
            | Job::Test {
                output_id, values, ..
            } => {
                let kind = match self {
                    Job::Test { .. } => "test",
                    _ => "model",
                };
                let mut out = vec![format!("{output_id}-{kind}")];
                if !values.is_empty() {
                    out.push(format!("{output_id}-values"));
                    out.push(format!("{output_id}-macros"));
                }
                out
            }
            Job::Table { output_id, .. } => vec![output_id.clone()],
            Job::Figure {
                output_id, formats, ..
            } => [
                output_id.clone(),
                format!("{output_id}-config"),
                format!("{output_id}-data"),
            ]
            .into_iter()
            .chain(formats.iter().map(|f| format!("{output_id}-{f}")))
            .collect(),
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
            Job::Regression { dataset, .. }
            | Job::Fit { dataset, .. }
            | Job::Test { dataset, .. }
            | Job::Table { dataset, .. } => vec![dataset],
            Job::Figure { datasets, .. } => datasets.iter().map(|i| i.artifact.as_str()).collect(),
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
    /// Exactly one of `regression`, `fit` and `test`.
    #[serde(default)]
    regression: Option<Map<String, Value>>,
    #[serde(default)]
    fit: Option<Map<String, Value>>,
    #[serde(default)]
    test: Option<Map<String, Value>>,
    #[serde(default)]
    values: Vec<Value>,
    /// File name, without extension, of the values and macro files.
    #[serde(default)]
    stem: Option<String>,
    #[serde(default)]
    overwrite: bool,
}

impl Publish {
    fn job(self) -> Result<(Job, Option<String>, bool)> {
        let given = [self.regression, self.fit, self.test];
        let mut given = Model::ALL
            .into_iter()
            .zip(given)
            .filter_map(|(m, p)| Some((m, p?)));
        let (Some((model, parameters)), None) = (given.next(), given.next()) else {
            return Err(invalid("give exactly one of regression, fit and test"));
        };
        let job = Job::new_model(
            model,
            self.output_id,
            self.dataset_id,
            &parameters,
            self.values,
        );
        Ok((job, self.stem, self.overwrite))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PublishTable {
    dataset_id: String,
    output_id: String,
    content: Map<String, Value>,
    #[serde(default)]
    layout: tables::Layout,
    #[serde(default)]
    overwrite: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PublishFigure {
    #[serde(default)]
    output_id: String,
    /// The names the configuration uses, and the artifacts behind them.
    datasets: std::collections::BTreeMap<String, String>,
    config: Value,
    #[serde(default)]
    formats: Vec<String>,
    #[serde(default)]
    overwrite: bool,
}

impl PublishFigure {
    fn job(self) -> Result<(Job, bool)> {
        let mut formats = self.formats;
        formats.sort();
        formats.dedup();
        if formats.iter().any(|f| !FORMATS.contains(&f.as_str())) {
            return Err(invalid("formats are svg, png and pgfplots"));
        }
        let job = Job::Figure {
            output_id: self.output_id,
            datasets: self
                .datasets
                .into_iter()
                .map(|(name, artifact)| Input { name, artifact })
                .collect(),
            config: self.config,
            formats,
        };
        Ok((job, self.overwrite))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Read {
    artifact_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Regenerate {
    #[serde(default)]
    artifact_id: Option<String>,
}

const MAX_RESIDUALS: u64 = 5000;

/// The residual dataset, whose columns are the predictors, the response, the
/// fitted value and the residual, then any weights.
fn residual_rows(session: &mut Session<'_>, dataset: &str, predictors: usize) -> Result<Value> {
    let mut rows = Vec::new();
    let mut total = 0;
    while (rows.len() as u64) < MAX_RESIDUALS {
        let page = session.call(
            "dataset.page",
            json!({ "datasetId": dataset, "offset": rows.len(), "limit": 1000 }),
        )?;
        total = page["total"].as_u64().unwrap_or(0);
        let Some(found) = page["rows"].as_array().filter(|r| !r.is_empty()) else {
            break;
        };
        for r in found {
            let cells = r["cells"].as_array().map(Vec::as_slice).unwrap_or_default();
            let cell = |i: usize| cells.get(i).cloned().unwrap_or(Value::Null);
            rows.push(json!({
                "row": r["row"],
                "x": cells.iter().take(predictors).collect::<Vec<_>>(),
                "observed": cell(predictors), "fitted": cell(predictors + 1),
                "residual": cell(predictors + 2),
            }));
        }
    }
    rows.truncate(MAX_RESIDUALS as usize);
    let truncated = total > rows.len() as u64;
    Ok(json!({ "rows": rows, "total": total, "truncated": truncated }))
}

/// Numbers of a test result that may be published as values.
fn test_quantities(result: &Value) -> Vec<(String, f64, bool)> {
    let mut out = Vec::new();
    for key in ["statistic", "pValue", "n", "degreesOfFreedom", "estimate"] {
        if let Some(x) = result[key].as_f64() {
            out.push((key.into(), x, key == "n" || result[key].is_u64()));
        }
    }
    for effect in result["effectSizes"].as_array().into_iter().flatten() {
        if let (Some(name), Some(x)) = (effect["name"].as_str(), effect["value"].as_f64()) {
            out.push((format!("effect:{name}"), x, false));
        }
    }
    out
}

/// The worker builds values documents for models only; this is its counterpart
/// for tests.
fn test_values(result: &Value, requests: &[Value]) -> Result<ws::ValueSet> {
    let found = test_quantities(result);
    let mut values = Vec::new();
    for request in requests {
        let key = request["quantity"].as_str().unwrap_or_default();
        let (_, x, integer) = found
            .iter()
            .find(|(k, _, _)| k == key)
            .ok_or_else(|| invalid(format!("the test has no quantity {key:?}")))?;
        let digits = request["digits"].as_u64().map(|d| d.clamp(1, 17) as usize);
        let text = match digits {
            _ if *integer => format!("{x}"),
            Some(digits) => tables::significant(*x, digits),
            None => tables::shortest(*x),
        };
        let name = request["name"].as_str().unwrap_or_default();
        let mut value = ws::NumericValue::new(name, &text);
        value.description = request["description"].as_str().map(str::to_string);
        values.push(value);
    }
    Ok(ws::ValueSet::new(values))
}

/// A recorded configuration must not name files.
fn check_figure(config: &Value) -> Result<()> {
    if !config["font"]["file"].is_null() {
        return Err(invalid(
            "published figures cannot name a font file; give an installed font family",
        ));
    }
    Ok(())
}

impl Analysis {
    /// Describe, correlation, models and tests without publishing anything.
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
        let model = Model::ALL.into_iter().find(|m| m.method() == method);
        if let Some(model) = model {
            let key = model.key();
            let given = value[key]
                .as_object()
                .ok_or_else(|| invalid(format!("invalid arguments: missing {key}")))?;
            params = model.parameters(given);
            if model != Model::Test && !value["values"].is_null() {
                params.insert("values".into(), value["values"].clone());
            }
        }
        let catalog = workspace.load()?;
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let (dataset, _) = self.load_dataset(&mut session, workspace, &catalog, id)?;
        params.insert("datasetId".into(), dataset.into());
        let mut result = session.call(method, params.into())?;
        if model == Some(Model::Test) {
            let quantities: Vec<Value> = test_quantities(&result)
                .into_iter()
                .map(|(key, value, _)| json!({ "key": key, "value": value }))
                .collect();
            result["quantities"] = quantities.into();
        }
        if let Some(residuals) = result["residualsDatasetId"].as_str() {
            let residuals = residuals.to_string();
            if value["residuals"] == json!(true) {
                let predictors = match &result["x"] {
                    Value::Array(x) => x.len(),
                    _ => 1,
                };
                result["residuals"] = residual_rows(&mut session, &residuals, predictors)?;
            }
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
        let (job, stem, overwrite) = a.job()?;
        self.execute(workspace, &job, stem.as_deref(), overwrite, run)
    }

    pub(crate) fn publish_table(
        &self,
        workspace: &ws::Workspace,
        a: PublishTable,
        run: &Run,
    ) -> Result<Value> {
        let job = Job::Table {
            output_id: a.output_id,
            dataset: a.dataset_id,
            content: a.content,
            layout: a.layout,
        };
        self.execute(workspace, &job, None, a.overwrite, run)
    }

    pub(crate) fn publish_figure(
        &self,
        workspace: &ws::Workspace,
        a: PublishFigure,
        run: &Run,
    ) -> Result<Value> {
        let (job, overwrite) = a.job()?;
        self.execute(workspace, &job, None, overwrite, run)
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
            Job::Regression { output_id, .. }
            | Job::Fit { output_id, .. }
            | Job::Test { output_id, .. } => {
                let stem = stem.unwrap_or(output_id);
                ws::check_name(stem)?;
                let result = match job {
                    Job::Test { .. } => format!("{output_id}.test.json"),
                    _ => format!("{output_id}.json"),
                };
                vec![
                    ("statisticalModel", join(&dirs.models, &result), "json"),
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
            Job::Table { output_id, .. } => vec![(
                "table",
                join(&dirs.tables, &format!("{output_id}.tex")),
                "tex",
            )],
            Job::Figure {
                output_id, formats, ..
            } => {
                let at = |ext: &str| join(&dirs.figures, &format!("{output_id}.{ext}"));
                let mut places = vec![
                    ("figure", at("pdf"), "pdf"),
                    ("analysisConfiguration", at("plot.json"), "json"),
                    ("numericalResult", at("csv"), "csv"),
                ];
                places.extend(formats.iter().map(|f| match f.as_str() {
                    "svg" => ("figure", at("svg"), "svg"),
                    "png" => ("figure", at("png"), "png"),
                    _ => ("figure", at("tikz.tex"), "tex"),
                }));
                places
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
            m.dependencies = match job.model() {
                Some(_) if i == 2 => vec![outputs[1].clone()],
                _ => dependencies.clone(),
            };
            out.push(m);
        }
        Ok(out)
    }

    /// Runs a job and publishes its outputs as one generation. On failure or
    /// cancellation the previous files stay.
    pub(crate) fn execute(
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
        record_publication(workspace, &catalog, &outputs)?;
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
                // A result no larger than a confirmed input needs no second
                // question on this machine.
                let mut confirmed = 0;
                for id in std::iter::once(dataset).chain(inputs.iter().map(|i| &i.artifact)) {
                    let hash = workspace.hash_file(&manifest(catalog, id)?.path)?;
                    let cells = hash.and_then(|h| self.confirmed_cells(&h));
                    confirmed = confirmed.max(cells.unwrap_or(0));
                }
                let cells = out["rows"].as_u64().unwrap_or(0) * columns.len() as u64;
                if confirmed > 0 && cells <= confirmed {
                    let written = std::fs::read(publication.staged_path(&outputs[0])?)?;
                    self.confirm(&ws::hash_bytes(&written), cells)?;
                }
                configuration.insert("columns".into(), columns.into());
                configuration.insert("units".into(), out["record"]["units"].clone());
                configuration.insert("libraries".into(), out["record"]["libraries"].clone());
                configuration.insert("platformSensitive".into(), out["platformSensitive"].clone());
                json!({ "rows": out["rows"], "columns": out["columns"], "steps": out["steps"] })
            }
            _ => {
                let (files, record, out) =
                    self.files(&mut session, workspace, catalog, job, manifests)?;
                for (id, bytes) in outputs.iter().zip(files) {
                    publication.stage(id, &bytes)?;
                }
                configuration = record;
                out
            }
        };
        self.trim(&mut session);
        Ok((configuration, report))
    }

    /// The files of a job other than a pipeline, in the order of its outputs,
    /// what to record about them and what to report.
    fn files(
        &self,
        session: &mut Session<'_>,
        workspace: &ws::Workspace,
        catalog: &ws::Catalog,
        job: &Job,
        manifests: &[ws::Manifest],
    ) -> Result<Rendered> {
        match job {
            Job::Table {
                dataset,
                content,
                layout,
                ..
            } => {
                let (data, info) = self.load_dataset(session, workspace, catalog, dataset)?;
                let (text, record) = tables::render(session, &data, &info, content, layout)?;
                let report = json!({ "rows": record["rows"] });
                Ok((vec![text.into_bytes()], record, report))
            }
            Job::Figure {
                datasets,
                config,
                formats,
                ..
            } => {
                let mut wanted = vec!["pdf", "csv"];
                wanted.extend(formats.iter().map(String::as_str));
                let (files, record, report) = self.draw(
                    session,
                    workspace,
                    catalog,
                    datasets,
                    config,
                    (&wanted, MAX_FIGURE),
                )?;
                let mut files = files
                    .into_iter()
                    .collect::<Option<Vec<_>>>()
                    .ok_or_else(|| invalid("the figure is too large"))?;
                let csv = files.remove(1);
                files.insert(1, ws::canonical(config));
                files.insert(2, csv);
                Ok((files, record, report))
            }
            _ => {
                let job = job.model().ok_or_else(|| invalid("not a model"))?;
                let (data, _) = self.load_dataset(session, workspace, catalog, job.dataset)?;
                let mut params = job.model.parameters(job.parameters);
                params.insert("datasetId".into(), data.into());
                let test = job.model == Model::Test;
                if !test && !job.values.is_empty() {
                    params.insert("values".into(), job.values.to_vec().into());
                }
                let mut out = session.call(job.model.method(), params.into())?;
                if let Some(residuals) = out["residualsDatasetId"].as_str() {
                    session.call("dataset.close", json!({ "datasetId": residuals }))?;
                }
                let record = out["record"].take();
                let mut configuration = Map::new();
                configuration.insert("units".into(), record["units"].clone());
                configuration.insert("libraries".into(), record["libraries"].clone());
                let document = out["valuesDocument"].take();
                if let Some(object) = out.as_object_mut() {
                    for key in ["record", "valuesDocument", "residualsDatasetId"] {
                        object.remove(key);
                    }
                }
                let mut files = vec![ws::canonical(&out)];
                if !job.values.is_empty() {
                    let set = match test {
                        true => test_values(&out, job.values)?,
                        false => ws::ValueSet::from_json(&ws::canonical(&document))?,
                    };
                    files.push(set.to_json()?);
                    files.push(set.to_latex(&manifests[2].path)?.into_bytes());
                }
                Ok((files, configuration, out))
            }
        }
    }

    /// Renders a figure in the formats asked for, in that order; a file larger
    /// than `max` bytes is `None`.
    fn draw(
        &self,
        session: &mut Session<'_>,
        workspace: &ws::Workspace,
        catalog: &ws::Catalog,
        datasets: &[Input],
        config: &Value,
        (formats, max): (&[&str], u64),
    ) -> Result<Drawn> {
        check_figure(config)?;
        let mut named = Map::new();
        for input in datasets {
            let (id, _) = self.load_dataset(session, workspace, catalog, &input.artifact)?;
            named.insert(input.name.clone(), id.into());
        }
        let dir = tempfile::tempdir()?;
        let outputs: Vec<Value> = formats
            .iter()
            .map(|f| json!({ "format": f, "path": dir.path().join(f) }))
            .collect();
        let mut out = session.call(
            "plot.render",
            json!({ "config": config, "datasets": named, "outputs": outputs }),
        )?;
        let mut files = Vec::new();
        for format in formats {
            let path = dir.path().join(format);
            let fits = std::fs::metadata(&path)?.len() <= max;
            files.push(fits.then(|| std::fs::read(&path)).transpose()?);
        }
        let mut record = Map::new();
        for key in ["units", "libraries", "fonts"] {
            record.insert(key.into(), out["record"][key].clone());
        }
        let report = json!({
            "series": out["series"].take(), "fits": out["fits"].take(),
            "warnings": out["warnings"].take(),
        });
        Ok((files, record, report))
    }

    pub(crate) fn preview_model(
        &self,
        workspace: &ws::Workspace,
        a: Publish,
        run: &Run,
    ) -> Result<Value> {
        let (job, stem, _) = a.job()?;
        self.preview(workspace, &job, stem.as_deref(), run)
    }

    pub(crate) fn preview_table(
        &self,
        workspace: &ws::Workspace,
        a: PublishTable,
        run: &Run,
    ) -> Result<Value> {
        let job = Job::Table {
            output_id: a.output_id,
            dataset: a.dataset_id,
            content: a.content,
            layout: a.layout,
        };
        self.preview(workspace, &job, None, run)
    }

    /// What publishing would write, without writing it.
    fn preview(
        &self,
        workspace: &ws::Workspace,
        job: &Job,
        stem: Option<&str>,
        run: &Run,
    ) -> Result<Value> {
        let catalog = workspace.load()?;
        let manifests = self.manifests(workspace, &catalog, job, stem)?;
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let (files, _, _) = self.files(&mut session, workspace, &catalog, job, &manifests)?;
        self.trim(&mut session);
        let files: Vec<Value> = manifests
            .iter()
            .zip(files)
            .map(|(m, bytes)| {
                Ok(json!({
                    "artifactId": m.artifact_id, "path": m.path,
                    "text": String::from_utf8_lossy(&bytes),
                    "exists": workspace.resolve(&m.path)?.exists(),
                }))
            })
            .collect::<Result<_>>()?;
        Ok(json!({ "files": files }))
    }

    /// A figure as SVG, or as PNG if that is large, without publishing it.
    pub(crate) fn preview_figure(
        &self,
        workspace: &ws::Workspace,
        a: PublishFigure,
        run: &Run,
    ) -> Result<Value> {
        let (job, _) = a.job()?;
        let Job::Figure {
            datasets, config, ..
        } = &job
        else {
            return Err(invalid("not a figure"));
        };
        let catalog = workspace.load()?;
        let mut session = self.worker.session(&run.cancel, &*run.progress)?;
        let (mut files, _, mut report) = self.draw(
            &mut session,
            workspace,
            &catalog,
            datasets,
            config,
            (&["svg"], MAX_PREVIEW_SVG),
        )?;
        if let Some(svg) = files.pop().flatten() {
            report["svg"] = String::from_utf8_lossy(&svg).into();
        } else {
            let mut small = config.clone();
            let width = config["size"]["width"].as_f64().unwrap_or(600.0);
            let widest = (PREVIEW_WIDTH_PX * 25.4 / width).floor().max(50.0) as u64;
            small["dpi"] = config["dpi"].as_u64().unwrap_or(300).min(widest).into();
            let (mut files, _, _) = self.draw(
                &mut session,
                workspace,
                &catalog,
                datasets,
                &small,
                (&["png"], MAX_FIGURE),
            )?;
            let png = files.pop().flatten();
            let png = png.ok_or_else(|| invalid("the figure is too large"))?;
            report["png"] = base64::engine::general_purpose::STANDARD.encode(png).into();
        }
        self.trim(&mut session);
        Ok(report)
    }

    /// The job that published an artifact, to fill a form with again.
    pub(crate) fn recorded(&self, workspace: &ws::Workspace, a: Read) -> Result<Value> {
        let job = recorded(&manifest(&workspace.load()?, &a.artifact_id)?);
        Ok(json!({ "job": job }))
    }

    /// The text of a result file.
    pub(crate) fn read(&self, workspace: &ws::Workspace, a: Read) -> Result<Value> {
        let m = manifest(&workspace.load()?, &a.artifact_id)?;
        let text_types = [
            "numericalResult",
            "statisticalModel",
            "table",
            "analysisConfiguration",
        ];
        if !text_types.contains(&m.artifact_type.as_str()) {
            return Err(invalid(format!("{} is not a text result", a.artifact_id)));
        }
        let text = String::from_utf8(read_artifact(workspace, &m.path)?)
            .map_err(|_| invalid(format!("{} is not UTF-8 text", m.path)))?;
        Ok(json!({ "artifactId": a.artifact_id, "path": m.path, "text": text }))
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

/// Adds what a publication replaced to the audit record.
fn record_publication(
    workspace: &ws::Workspace,
    before: &ws::Catalog,
    outputs: &[String],
) -> Result<()> {
    let regenerated = outputs.iter().any(|id| before.artifacts.contains_key(id));
    let mut event = ws::AuditEvent::new(match regenerated {
        true => "regeneration",
        false => "publication",
    });
    let after = workspace.load()?;
    let hash =
        |catalog: &ws::Catalog, id: &String| catalog.artifacts.get(id)?.value.content_hash.clone();
    event.artifacts = Some(
        outputs
            .iter()
            .map(|id| ws::Change {
                artifact_id: id.clone(),
                before: hash(before, id),
                after: hash(&after, id),
                extra: Default::default(),
            })
            .collect(),
    );
    Ok(workspace.append_event(&event)?)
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
        let other = catalog.artifacts.get(&output).map(|m| recorded(&m.value));
        if other.is_some_and(|other| other.as_ref() != Some(&job)) {
            return Err(format!(
                "{output} was published again since; this is left over"
            ));
        }
        if matches!(
            state(&output),
            Some(ws::State::Conflict | ws::State::Frozen)
        ) {
            return Err(format!("{output} is frozen or was changed by hand"));
        }
    }
    Ok(job)
}
