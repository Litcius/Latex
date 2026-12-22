//! The dependency graph over artifact ids. All traversals are iterative.
use std::collections::{BTreeMap, BTreeSet};

type Ids = BTreeSet<String>;

/// A dependency cycle: each element depends on the next, and the first is
/// repeated at the end.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cycle(pub Vec<String>);

impl std::fmt::Display for Cycle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "dependency cycle: {}", self.0.join(" -> "))
    }
}

impl std::error::Error for Cycle {}

#[derive(Debug, Clone, Default)]
pub struct Graph {
    defined: Ids,
    up: BTreeMap<String, Ids>,
    down: BTreeMap<String, Ids>,
}

impl Graph {
    pub fn new() -> Self {
        Self::default()
    }

    /// Declares an artifact that exists.
    pub fn add_node(&mut self, id: &str) {
        self.defined.insert(id.into());
        self.up.entry(id.into()).or_default();
        self.down.entry(id.into()).or_default();
    }

    /// Records that `dependent` uses `dependency`.
    pub fn add_edge(&mut self, dependency: &str, dependent: &str) {
        for id in [dependency, dependent] {
            self.up.entry(id.into()).or_default();
            self.down.entry(id.into()).or_default();
        }
        self.up
            .entry(dependent.into())
            .or_default()
            .insert(dependency.into());
        self.down
            .entry(dependency.into())
            .or_default()
            .insert(dependent.into());
    }

    pub fn nodes(&self) -> impl Iterator<Item = &str> {
        self.up.keys().map(String::as_str)
    }

    pub fn dependencies(&self, id: &str) -> impl Iterator<Item = &str> {
        self.up.get(id).into_iter().flatten().map(String::as_str)
    }

    pub fn dependents(&self, id: &str) -> impl Iterator<Item = &str> {
        self.down.get(id).into_iter().flatten().map(String::as_str)
    }

    /// Ids that are referenced but not defined.
    pub fn missing(&self) -> Vec<&str> {
        self.nodes()
            .filter(|n| !self.defined.contains(*n))
            .collect()
    }

    fn closure(map: &BTreeMap<String, Ids>, start: &str) -> Ids {
        let mut seen = Ids::new();
        let mut stack = vec![start];
        while let Some(id) = stack.pop() {
            for next in map.get(id).into_iter().flatten() {
                if seen.insert(next.clone()) {
                    stack.push(next);
                }
            }
        }
        seen
    }

    /// Everything `id` depends on, directly or not.
    pub fn upstream(&self, id: &str) -> Ids {
        Self::closure(&self.up, id)
    }

    /// Everything that depends on `id`, directly or not.
    pub fn downstream(&self, id: &str) -> Ids {
        Self::closure(&self.down, id)
    }

    /// Kahn's algorithm: the sorted nodes, and those on or behind a cycle.
    pub(crate) fn sort(&self) -> (Vec<String>, Ids) {
        let mut waiting: BTreeMap<&str, usize> = self
            .up
            .iter()
            .map(|(id, deps)| (id.as_str(), deps.len()))
            .collect();
        let mut ready: BTreeSet<&str> = waiting
            .iter()
            .filter(|(_, n)| **n == 0)
            .map(|(id, _)| *id)
            .collect();
        let mut order = Vec::with_capacity(waiting.len());
        while let Some(id) = ready.pop_first() {
            order.push(id.to_string());
            waiting.remove(id);
            for next in self.dependents(id) {
                if let Some(n) = waiting.get_mut(next) {
                    *n -= 1;
                    if *n == 0 {
                        ready.insert(next);
                    }
                }
            }
        }
        (order, waiting.keys().map(|s| s.to_string()).collect())
    }

    /// One cycle, if there is any.
    pub fn find_cycle(&self) -> Option<Cycle> {
        let stuck = self.sort().1;
        // Every stuck node has a stuck dependency, so walking them must repeat.
        let mut current = stuck.first()?.as_str();
        let mut path: Vec<&str> = Vec::new();
        let mut seen: BTreeMap<&str, usize> = BTreeMap::new();
        loop {
            if let Some(&start) = seen.get(current) {
                let mut cycle: Vec<String> = path[start..].iter().map(|s| s.to_string()).collect();
                cycle.push(current.into());
                return Some(Cycle(cycle));
            }
            seen.insert(current, path.len());
            path.push(current);
            current = self.dependencies(current).find(|d| stuck.contains(*d))?;
        }
    }

    /// Nodes that are part of a cycle.
    pub(crate) fn cyclic(&self) -> Ids {
        self.sort()
            .1
            .into_iter()
            .filter(|id| self.upstream(id).contains(id))
            .collect()
    }

    /// The order to regenerate after `changed` changed: every defined artifact
    /// downstream of them, dependencies before dependents.
    pub fn regeneration_order<'a>(
        &self,
        changed: impl IntoIterator<Item = &'a str>,
    ) -> Result<Vec<String>, Cycle> {
        let affected: Ids = changed
            .into_iter()
            .flat_map(|id| self.downstream(id))
            .collect();
        self.order(&affected)
    }

    /// Sorts `ids` (defined ones only) so that dependencies come first.
    pub fn order(&self, ids: &BTreeSet<String>) -> Result<Vec<String>, Cycle> {
        let (sorted, stuck) = self.sort();
        if ids.iter().any(|id| stuck.contains(id)) {
            if let Some(cycle) = self.find_cycle() {
                return Err(cycle);
            }
        }
        Ok(sorted
            .into_iter()
            .filter(|id| ids.contains(id) && self.defined.contains(id))
            .collect())
    }
}
