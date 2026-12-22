use litcius_workspace::Graph;
use std::collections::BTreeSet;

struct Random(u64);

impl Random {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

/// A random acyclic graph: edges only go from a lower to a higher number.
fn random_dag(random: &mut Random) -> (Graph, Vec<(String, String)>, Vec<String>) {
    let n = 2 + random.below(25);
    // Shuffled names, so that name order is unrelated to dependency order.
    let mut names: Vec<String> = (0..n).map(|i| format!("n{i:02}")).collect();
    for i in (1..n as usize).rev() {
        names.swap(i, random.below(i as u64 + 1) as usize);
    }
    let mut graph = Graph::new();
    let mut edges = Vec::new();
    names.iter().for_each(|id| graph.add_node(id));
    for j in 0..n as usize {
        for i in 0..j {
            if random.below(6) == 0 {
                graph.add_edge(&names[i], &names[j]);
                edges.push((names[i].clone(), names[j].clone()));
            }
        }
    }
    (graph, edges, names)
}

fn reach(edges: &[(String, String)], from: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    loop {
        let before = out.len();
        for (a, b) in edges {
            if a == from || out.contains(a) {
                out.insert(b.clone());
            }
        }
        if out.len() == before {
            return out;
        }
    }
}

#[test]
fn closures_and_orders_hold_on_random_graphs() {
    let mut random = Random(0x9e37_79b9_7f4a_7c15);
    for case in 0..500 {
        let (graph, edges, names) = random_dag(&mut random);
        assert!(graph.find_cycle().is_none(), "{case}");
        for id in &names {
            let down = graph.downstream(id);
            assert_eq!(down, reach(&edges, id), "{case}");
            for other in &down {
                assert!(graph.upstream(other).contains(id));
            }
            let order = graph.regeneration_order([id.as_str()]).unwrap();
            assert_eq!(order.iter().cloned().collect::<BTreeSet<_>>(), down);
            for (a, b) in &edges {
                let at = |x: &String| order.iter().position(|o| o == x);
                if let (Some(a), Some(b)) = (at(a), at(b)) {
                    assert!(a < b, "{case}: order breaks an edge");
                }
            }
        }
    }
}

#[test]
fn a_back_edge_is_reported_as_the_cycle_it_closes() {
    let mut random = Random(42);
    let mut cycles = 0;
    for case in 0..500 {
        let (mut graph, mut edges, _) = random_dag(&mut random);
        let Some((a, _)) = edges.first().cloned() else {
            continue;
        };
        let reachable: Vec<String> = graph.downstream(&a).into_iter().collect();
        let end = &reachable[random.below(reachable.len() as u64) as usize];
        graph.add_edge(end, &a);
        edges.push((end.clone(), a.clone()));
        let cycle = graph.find_cycle().expect("cycle").0;
        assert!(cycle.len() > 1 && cycle.first() == cycle.last(), "{case}");
        for pair in cycle.windows(2) {
            // Each element depends on the next.
            assert!(
                edges.contains(&(pair[1].clone(), pair[0].clone())),
                "{case}: {cycle:?}"
            );
        }
        assert!(graph.regeneration_order([a.as_str()]).is_err());
        cycles += 1;
    }
    assert!(cycles > 400);
}

#[test]
fn missing_nodes_self_loops_and_long_chains() {
    let mut graph = Graph::new();
    graph.add_node("b");
    graph.add_edge("a", "b");
    assert_eq!(graph.missing(), ["a"]);
    assert_eq!(graph.regeneration_order(["a"]).unwrap(), ["b"]);
    graph.add_edge("b", "b");
    assert_eq!(graph.find_cycle().unwrap().0, ["b", "b"]);
    let mut chain = Graph::new();
    for i in 0..5_000 {
        chain.add_node(&i.to_string());
        if i > 0 {
            chain.add_edge(&(i - 1).to_string(), &i.to_string());
        }
    }
    assert_eq!(chain.regeneration_order(["0"]).unwrap().len(), 4_999);
}
