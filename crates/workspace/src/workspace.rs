//! Opening a workspace and reading and writing its metadata.
use crate::error::{Code, Error, Result};
use crate::fsio::{self, HashCache, Lock};
use crate::json::{self, MAX_MANIFEST, MAX_METADATA};
use crate::model::*;
use crate::{paths, validate, values::ValueSet};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize};
use std::sync::Mutex;
use std::time::Duration;

const DOT: &str = ".litcius";
const MAX_MANIFESTS: usize = 10_000;
const PATIENCE: Duration = Duration::from_secs(10);

/// Content hash of a metadata file as read, for compare-and-swap.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Revision(pub String);

/// A document and the revision it was read at.
#[derive(Debug, Clone)]
pub struct Versioned<T> {
    pub value: T,
    pub revision: Revision,
}

/// Something wrong in the workspace that did not stop it from opening.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
    /// Workspace-relative file concerned.
    pub path: String,
    /// The artifact concerned, if known.
    pub artifact: Option<String>,
    pub message: String,
}

/// Every manifest and declared edge, as found on disk.
#[derive(Debug, Default)]
pub struct Catalog {
    pub artifacts: BTreeMap<String, Versioned<Manifest>>,
    pub declared: Vec<Edge>,
    pub problems: Vec<Problem>,
}

impl Catalog {
    /// The graph of manifest dependencies and declared edges.
    pub fn graph(&self) -> crate::Graph {
        let mut graph = crate::Graph::new();
        for (id, m) in &self.artifacts {
            graph.add_node(id);
            for dep in &m.value.dependencies {
                graph.add_edge(dep, id);
            }
        }
        for edge in &self.declared {
            graph.add_edge(&edge.dependency, &edge.dependent);
        }
        graph
    }

    /// Direct dependencies of `id` from its manifest and the declared edges.
    pub(crate) fn inputs_of(&self, id: &str, manifest: &Manifest) -> Vec<String> {
        let declared = self
            .declared
            .iter()
            .filter(|e| e.dependent == id)
            .map(|e| e.dependency.clone());
        let mut all: Vec<String> = manifest
            .dependencies
            .iter()
            .cloned()
            .chain(declared)
            .collect();
        all.sort();
        all.dedup();
        all
    }
}

pub struct Workspace {
    pub(crate) root: PathBuf,
    config: WorkspaceConfig,
    read_only: bool,
    initialized: bool,
    pub(crate) cache: HashCache,
    pub(crate) crash_after: AtomicUsize,
    pub(crate) fail_commit: AtomicBool,
    /// Parsed manifests by file, valid while the revision is unchanged.
    manifests: Mutex<HashMap<PathBuf, Versioned<Manifest>>>,
}

impl Workspace {
    /// Opens a folder. A folder without `.litcius` opens with the default
    /// layout. Nothing is created or modified.
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        let root = std::fs::canonicalize(root.as_ref())?;
        if !root.is_dir() {
            return Err(Error::path("a workspace is a folder"));
        }
        let mut ws = Self {
            root,
            config: WorkspaceConfig::default(),
            read_only: false,
            initialized: false,
            cache: HashCache::default(),
            crash_after: AtomicUsize::new(usize::MAX),
            fail_commit: AtomicBool::new(false),
            manifests: Mutex::default(),
        };
        if let Some(found) =
            ws.read_document::<WorkspaceConfig>(&ws.config_path()?, MAX_METADATA)?
        {
            ws.read_only = json::version_of(&serde_json::json!({
                "schemaVersion": found.value.schema_version
            }))?
            .0 > json::MAJOR;
            ws.config = found.value;
            ws.initialized = true;
        }
        Ok(ws)
    }

    /// Creates `.litcius/workspace.json` (and its ignore file) in a folder,
    /// moving nothing. Opens the workspace if one already exists.
    pub fn init(root: impl AsRef<Path>, config: WorkspaceConfig) -> Result<Self> {
        let ws = Self::open(root.as_ref())?;
        if ws.initialized {
            return Ok(ws);
        }
        let bytes = config.to_json()?;
        let dot = ws.internal("")?;
        {
            let _lock = ws.lock()?;
            let ignore = dot.join(".gitignore");
            if !ignore.exists() {
                fsio::atomic_write(&ignore, b"lock\njournal/\nstaging/\nruns/\nhistory/\n")?;
            }
            let path = dot.join("workspace.json");
            if !path.exists() {
                fsio::atomic_write(&path, &bytes)?;
            }
        }
        Self::open(root)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }
    pub fn config(&self) -> &WorkspaceConfig {
        &self.config
    }
    /// Whether `.litcius/workspace.json` exists.
    pub fn is_initialized(&self) -> bool {
        self.initialized
    }
    /// True when the workspace was written by a newer major version.
    pub fn is_read_only(&self) -> bool {
        self.read_only
    }

    /// Creates the configured folders that do not exist yet.
    pub fn create_layout(&self) -> Result<()> {
        self.writable()?;
        for dir in self.config.directories.all() {
            std::fs::create_dir_all(self.dir(dir)?)?;
        }
        Ok(())
    }

    /// The absolute path of a workspace-relative one, refusing escapes.
    pub fn resolve(&self, rel: &str) -> Result<PathBuf> {
        paths::resolve(&self.root, rel)
    }

    /// `sha256:<hex>` of a file, or `None` if it does not exist.
    pub fn hash_file(&self, rel: &str) -> Result<Option<String>> {
        fsio::hash_if_present(&self.resolve(rel)?)
    }

    /// Like [`Self::hash_file`], not reading a file again while its size and
    /// times are unchanged. For display; publishing always rehashes.
    pub fn cached_hash_file(&self, rel: &str) -> Result<Option<String>> {
        self.cache.hash(&self.resolve(rel)?)
    }

    fn dir(&self, rel: &str) -> Result<PathBuf> {
        if rel == "." {
            Ok(self.root.clone())
        } else {
            self.resolve(rel)
        }
    }

    /// A folder or file under `.litcius`, which must not involve links.
    pub(crate) fn internal(&self, rel: &str) -> Result<PathBuf> {
        let mut path = self.root.join(DOT);
        let mut parts = rel.split('/').filter(|p| !p.is_empty()).peekable();
        loop {
            match std::fs::symlink_metadata(&path) {
                Ok(m) if m.file_type().is_symlink() => {
                    return Err(Error::path(".litcius must not contain links"))
                }
                _ => {}
            }
            let Some(part) = parts.next() else {
                return Ok(path);
            };
            path.push(part);
        }
    }

    /// Like [`Self::internal`] for a folder, creating it.
    pub(crate) fn internal_dir(&self, rel: &str) -> Result<PathBuf> {
        let path = self.internal(rel)?;
        std::fs::create_dir_all(&path)?;
        Ok(path)
    }

    fn config_path(&self) -> Result<PathBuf> {
        self.internal("workspace.json")
    }

    pub(crate) fn writable(&self) -> Result<()> {
        if self.read_only {
            return Err(Error::new(
                Code::Unsupported,
                "workspace was written by a newer version and is read-only",
            ));
        }
        if !self.initialized {
            return Err(Error::new(
                Code::NotFound,
                "not initialized: no .litcius/workspace.json",
            ));
        }
        Ok(())
    }

    /// The lock every metadata write holds.
    pub(crate) fn lock(&self) -> Result<Lock> {
        std::fs::create_dir_all(self.internal("")?)?;
        fsio::lock(&self.internal("lock")?, PATIENCE)
    }

    pub(crate) fn read_document<T: Document>(
        &self,
        path: &Path,
        max: u64,
    ) -> Result<Option<Versioned<T>>> {
        let bytes = match fsio::read_limited(path, max) {
            Ok(b) => b,
            Err(e) if e.code == Code::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        Ok(Some(Versioned {
            value: T::from_json(&bytes)?,
            revision: Revision(fsio::hash_bytes(&bytes)),
        }))
    }

    /// Compare-and-swap under the lock: `expected` is the revision read earlier,
    /// or `None` if the file must not exist yet.
    pub(crate) fn write_document<T: Document>(
        &self,
        path: &Path,
        value: &T,
        expected: Option<&Revision>,
    ) -> Result<Revision> {
        self.writable()?;
        let bytes = value.to_json()?;
        let _lock = self.lock()?;
        self.check_revision(path, expected)?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        fsio::atomic_write(path, &bytes)?;
        Ok(Revision(fsio::hash_bytes(&bytes)))
    }

    pub(crate) fn check_revision(&self, path: &Path, expected: Option<&Revision>) -> Result<()> {
        let current = match fsio::read_limited(path, MAX_METADATA) {
            Ok(b) => Some(b),
            Err(e) if e.code == Code::NotFound => None,
            Err(e) => return Err(e),
        };
        if current.as_deref().map(fsio::hash_bytes).as_deref() != expected.map(|r| r.0.as_str()) {
            return Err(Error::conflict(format!(
                "{path:?} changed since it was read"
            )));
        }
        let newer = current
            .and_then(|b| json::parse(&b).ok())
            .and_then(|v| json::version_of(&v).ok())
            .is_some_and(|(major, _)| major > json::MAJOR);
        if newer {
            return Err(Error::new(
                Code::Unsupported,
                format!("{path:?} was written by a newer version and is read-only"),
            ));
        }
        Ok(())
    }

    pub(crate) fn manifest_rel(&self, id: &str) -> Result<String> {
        validate::check_id(id)?;
        let dir = &self.config.directories.manifests;
        Ok(if dir == "." {
            format!("{id}.json")
        } else {
            format!("{dir}/{id}.json")
        })
    }

    pub fn manifest(&self, id: &str) -> Result<Option<Versioned<Manifest>>> {
        let path = self.resolve(&self.manifest_rel(id)?)?;
        let found = self.read_document::<Manifest>(&path, MAX_MANIFEST)?;
        if found.as_ref().is_some_and(|m| m.value.artifact_id != id) {
            return Err(Error::input(format!("{path:?} describes another artifact")));
        }
        Ok(found)
    }

    /// Writes one manifest; see [`Versioned`] for `expected`. The artifact's
    /// file is not touched.
    pub fn save_manifest(
        &self,
        manifest: &Manifest,
        expected: Option<&Revision>,
    ) -> Result<Revision> {
        self.writable()?;
        let rel = self.manifest_rel(&manifest.artifact_id)?;
        let path = paths::resolve_for_write(&self.root, &rel)?;
        self.write_document(&path, manifest, expected)
    }

    /// Creates a manifest for a file that already exists, recording its hash.
    pub fn register(&self, mut manifest: Manifest) -> Result<Versioned<Manifest>> {
        let hash = self.hash_file(&manifest.path)?.ok_or_else(|| {
            Error::new(
                Code::NotFound,
                format!("{:?} does not exist", manifest.path),
            )
        })?;
        manifest.content_hash = Some(hash);
        manifest.created_at.get_or_insert_with(fsio::now);
        let revision = self.save_manifest(&manifest, None)?;
        Ok(Versioned {
            value: manifest,
            revision,
        })
    }

    pub fn declared_dependencies(&self) -> Result<Option<Versioned<DeclaredDependencies>>> {
        self.read_document(&self.internal("dependencies.json")?, MAX_METADATA)
    }

    pub fn save_declared_dependencies(
        &self,
        value: &DeclaredDependencies,
        expected: Option<&Revision>,
    ) -> Result<Revision> {
        self.write_document(&self.internal("dependencies.json")?, value, expected)
    }

    pub fn settings(&self) -> Result<Option<Versioned<Settings>>> {
        self.read_document(&self.internal("settings.json")?, MAX_METADATA)
    }

    pub fn save_settings(&self, value: &Settings, expected: Option<&Revision>) -> Result<Revision> {
        self.write_document(&self.internal("settings.json")?, value, expected)
    }

    /// Reads every manifest. Unreadable or misnamed files become [`Problem`]s.
    pub fn load(&self) -> Result<Catalog> {
        let mut catalog = Catalog::default();
        match self.declared_dependencies() {
            Ok(found) => catalog.declared = found.map(|d| d.value.edges).unwrap_or_default(),
            Err(e) => catalog.problems.push(Problem {
                path: format!("{DOT}/dependencies.json"),
                artifact: None,
                message: e.message,
            }),
        }
        let dir = self.dir(&self.config.directories.manifests)?;
        let entries = match std::fs::read_dir(&dir) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(catalog),
            Err(e) => return Err(e.into()),
        };
        let mut names: Vec<String> = entries
            .filter_map(|e| e.ok()?.file_name().into_string().ok())
            .filter(|n| n.ends_with(".json") && !n.starts_with(fsio::TEMP_PREFIX))
            .collect();
        names.sort();
        if names.len() > MAX_MANIFESTS {
            return Err(Error::input("too many manifests"));
        }
        for name in names {
            let stem = name.trim_end_matches(".json");
            let rel = match self.config.directories.manifests.as_str() {
                "." => name.clone(),
                d => format!("{d}/{name}"),
            };
            let mut problem = |artifact: Option<String>, message: String| {
                catalog.problems.push(Problem {
                    path: rel.clone(),
                    artifact,
                    message,
                })
            };
            // Listed above, so only a link needs resolving (which lists the folder).
            let listed = dir.join(&name);
            let link = std::fs::symlink_metadata(&listed).is_ok_and(|m| m.file_type().is_symlink());
            let read = if link { self.resolve(&rel) } else { Ok(listed) }
                .and_then(|p| self.cached_manifest(&p));
            match read {
                Ok(Some(m)) if m.value.artifact_id == stem => {
                    catalog.artifacts.insert(stem.into(), m);
                }
                Ok(Some(m)) => problem(
                    Some(m.value.artifact_id.clone()),
                    "file name does not match artifactId (sync conflict copy?)".into(),
                ),
                Ok(None) => {}
                // With "." the folder may hold unrelated JSON files.
                Err(e) => problem(
                    validate::check_id(stem).ok().map(|()| stem.into()),
                    e.message,
                ),
            }
        }
        Ok(catalog)
    }

    /// Parses a manifest again only if its content changed.
    fn cached_manifest(&self, path: &Path) -> Result<Option<Versioned<Manifest>>> {
        match std::fs::metadata(path) {
            Ok(m) if m.len() <= MAX_MANIFEST => {}
            _ => return self.read_document(path, MAX_MANIFEST),
        }
        let revision = self.cache.hash(path)?;
        let mut cached = self.manifests.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(found) = cached.get(path) {
            if Some(&found.revision.0) == revision.as_ref() {
                return Ok(Some(found.clone()));
            }
        }
        let found = self.read_document::<Manifest>(path, MAX_MANIFEST)?;
        match &found {
            Some(m) => cached.insert(path.to_path_buf(), m.clone()),
            None => cached.remove(path),
        };
        Ok(found)
    }

    /// Every `*.values.json` artifact that can be read.
    pub(crate) fn value_sets(&self, catalog: &Catalog) -> Vec<(String, ValueSet)> {
        catalog
            .artifacts
            .iter()
            .filter(|(_, m)| m.value.path.ends_with(".values.json"))
            .filter_map(|(id, m)| {
                let path = self.resolve(&m.value.path).ok()?;
                let bytes = fsio::read_limited(&path, MAX_METADATA).ok()?;
                Some((id.clone(), ValueSet::from_json(&bytes).ok()?))
            })
            .collect()
    }
}
