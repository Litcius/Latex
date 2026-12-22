use serde_json::{json, Value};

#[derive(Debug, Clone)]
pub enum CoreEvent {
    FsChanged {
        project_id: String,
        paths: Vec<String>,
    },
    BuildOutput {
        project_id: String,
        build_id: String,
        chunk: String,
    },
}

impl CoreEvent {
    pub fn name(&self) -> &'static str {
        match self {
            CoreEvent::FsChanged { .. } => "fsChanged",
            CoreEvent::BuildOutput { .. } => "buildOutput",
        }
    }
    pub fn payload(&self) -> Value {
        match self {
            CoreEvent::FsChanged { project_id, paths } => {
                json!({ "projectId": project_id, "paths": paths })
            }
            CoreEvent::BuildOutput {
                project_id,
                build_id,
                chunk,
            } => {
                json!({ "projectId": project_id, "buildId": build_id, "chunk": chunk })
            }
        }
    }
}

pub trait EventSink: Send + Sync {
    fn emit(&self, event: CoreEvent);
}

impl<F: Fn(CoreEvent) + Send + Sync> EventSink for F {
    fn emit(&self, event: CoreEvent) {
        self(event)
    }
}
