//! QueueLark's bounded disjunctive scheduler. No allocator or host imports.
#![no_std]
use core::cmp::max;

#[panic_handler]
fn trap(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

const N: usize = 16;
type Times = [u32; N];
type Edges = [Times; N];

// A single synchronous call owns the exchange buffer for its duration.
// Header, 16 tool gaps, four words per task. Output starts at word 82.
#[unsafe(no_mangle)]
pub static mut DATA: [u32; 120] = [0; 120];

struct Problem {
    n: usize,
    duration: Times,
    ready: Times,
    masks: Times,
    after: Times,
    gap: Times,
}
#[derive(Clone, Copy)]
struct Plan {
    start: Times,
    end: u32,
}
struct Search {
    best: Plan,
    floor: u32,
    visited: u32,
    limit: u32,
    cutoff: bool,
}
fn bits(mut value: u32, mut apply: impl FnMut(usize)) {
    while value != 0 {
        let b = value.trailing_zeros();
        apply(b as usize);
        value &= value - 1;
    }
}

impl Problem {
    fn shared_gap(&self, i: usize, j: usize) -> u32 {
        let mut gap = 0;
        bits(self.masks[i] & self.masks[j], |r| {
            gap = max(gap, self.gap[r])
        });
        gap
    }

    // Append the earliest available ready task. Input order breaks ties.
    fn greedy(&self) -> Option<Plan> {
        let mut free = [0; N];
        let mut done = 0u32;
        let mut start = [0; N];
        let mut end = 0;
        for _ in 0..self.n {
            let (mut chosen, mut earliest) = (N, u32::MAX);
            for i in 0..self.n {
                if done & (1 << i) != 0 || self.after[i] & !done != 0 {
                    continue;
                }
                let mut t = self.ready[i];
                bits(self.after[i], |j| t = max(t, start[j] + self.duration[j]));
                bits(self.masks[i], |r| t = max(t, free[r]));
                if t < earliest {
                    earliest = t;
                    chosen = i
                }
            }
            if chosen == N {
                return None;
            }
            start[chosen] = earliest;
            let finish = earliest + self.duration[chosen];
            end = max(end, finish);
            bits(self.masks[chosen], |r| free[r] = finish + self.gap[r]);
            done |= 1 << chosen;
        }
        Some(Plan { start, end })
    }

    // Longest paths in a precedence graph with minimum start-to-start lags.
    // Cycles are infeasible since all arcs carry a strictly positive lag.
    fn earliest(&self, edges: &Edges) -> Option<Plan> {
        let mut start = self.ready;
        let mut pending = [0u32; N];
        for (j, incoming) in pending.iter_mut().enumerate().take(self.n) {
            for (i, row) in edges.iter().enumerate().take(self.n) {
                if row[j] > 0 {
                    *incoming |= 1 << i
                }
            }
        }
        let mut done = 0u32;
        let mut end = 0;
        for _ in 0..self.n {
            let i = (0..self.n).find(|&i| done & (1 << i) == 0 && pending[i] & !done == 0)?;
            end = max(end, start[i] + self.duration[i]);
            done |= 1 << i;
            for j in 0..self.n {
                if edges[i][j] > 0 {
                    start[j] = max(start[j], start[i] + edges[i][j])
                }
            }
        }
        Some(Plan { start, end })
    }

    fn load_bound(&self, root: &Plan) -> u32 {
        let mut lower = root.end;
        for r in 0..N {
            let mut first = u32::MAX;
            let mut load = 0u32;
            for i in 0..self.n {
                if self.masks[i] & (1 << r) == 0 {
                    continue;
                }
                first = first.min(root.start[i]);
                load += self.duration[i] + self.gap[r];
            }
            if load > 0 {
                lower = max(lower, first + load - self.gap[r])
            }
        }
        lower
    }

    fn visit(&self, edges: &mut Edges, s: &mut Search) {
        if s.best.end == s.floor {
            return;
        }
        if s.visited == s.limit {
            s.cutoff = true;
            return;
        }
        s.visited += 1;
        let Some(p) = self.earliest(edges) else {
            return;
        };
        if p.end >= s.best.end {
            return;
        }
        // Choose the earliest colliding pair. Every feasible plan must put
        // one member first, even if they share more than one lock.
        let mut conflict = None;
        let mut first = u32::MAX;
        for i in 0..self.n {
            for j in i + 1..self.n {
                if self.masks[i] & self.masks[j] == 0 {
                    continue;
                }
                let g = self.shared_gap(i, j);
                let a = p.start[i];
                let b = p.start[j];
                if a + self.duration[i] + g <= b || b + self.duration[j] + g <= a {
                    continue;
                }
                if max(a, b) < first {
                    first = max(a, b);
                    conflict = Some(if a <= b { (i, j, g) } else { (j, i, g) });
                }
            }
        }
        if let Some((i, j, gap)) = conflict {
            for (a, b) in [(i, j), (j, i)] {
                let old = edges[a][b];
                edges[a][b] = self.duration[a] + gap;
                self.visit(edges, s);
                edges[a][b] = old;
                if s.cutoff || s.best.end == s.floor {
                    break;
                }
            }
        } else {
            s.best = p
        }
    }
}
#[unsafe(no_mangle)]
pub extern "C" fn solve() -> u32 {
    // No pointers from the host are dereferenced. Copy, validate and only
    // publish the result on success. No imports can re-enter the solver.
    let mut data = unsafe { DATA };
    let n = data[0] as usize;
    if !(1..=N).contains(&n) || data[1] > 1000000 {
        return 1;
    }
    let mut p = Problem {
        n,
        duration: [0; N],
        ready: [0; N],
        masks: [0; N],
        after: [0; N],
        gap: [0; N],
    };
    p.gap.copy_from_slice(&data[2..18]);
    if p.gap.iter().any(|&v| v > 1000000) {
        return 1;
    }
    let mut edges = [[0; N]; N];
    for i in 0..n {
        let a = 18 + 4 * i;
        let (d, r, mask, deps) = (data[a], data[a + 1], data[a + 2], data[a + 3]);
        if d == 0 || d > 1000000 || r > 1000000 || mask >= 1 << N || deps >= 1 << n {
            return 1;
        }
        p.duration[i] = d;
        p.ready[i] = r;
        p.masks[i] = mask;
        p.after[i] = deps;
    }
    for j in 0..n {
        bits(p.after[j], |i| edges[i][j] = p.duration[i])
    }
    let Some(base) = p.greedy() else { return 2 };
    let Some(root) = p.earliest(&edges) else {
        return 2;
    };
    let mut s = Search {
        best: base,
        floor: p.load_bound(&root),
        visited: 0,
        limit: data[1],
        cutoff: false,
    };
    p.visit(&mut edges, &mut s);
    let proven = !s.cutoff || s.best.end == s.floor;
    data[82] = base.end;
    data[83] = s.best.end;
    data[84] = if proven { s.best.end } else { s.floor };
    data[85] = s.visited;
    data[86] = u32::from(proven);
    data[87] = s.floor;
    data[88..104].copy_from_slice(&base.start);
    data[104..120].copy_from_slice(&s.best.start);
    unsafe { DATA = data };
    0
}
