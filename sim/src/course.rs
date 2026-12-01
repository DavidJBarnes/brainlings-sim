//! Course geometry for objectives and practice: blocked grid cells, walking-distance fields, and a
//! seeded generator of random, solvable courses.

use crate::rng::Pcg32;
use crate::world::{EditOp, ObjectKind, World};

/// Cells per side of the placement grid.
pub const GRID: usize = 20;
/// Distance reported for unreachable cells.
pub const UNREACHABLE: f32 = 99.0;

/// One flag per grid cell.
pub type Grid = [[bool; GRID]; GRID];
/// One walking distance per grid cell.
pub type Field = [[f32; GRID]; GRID];

/// Lower-left coordinate of a cell index.
#[allow(clippy::cast_precision_loss)] // Indices are below 20.
fn coord(i: usize) -> f32 {
    i as f32
}

/// Cells that a wall or spooky block overlaps (touching edges do not count).
#[must_use]
pub fn blocked_cells(world: &World) -> Grid {
    let mut blocked = [[false; GRID]; GRID];
    for o in world
        .objects
        .iter()
        .filter(|o| matches!(o.kind, ObjectKind::Wall | ObjectKind::Spooky))
    {
        for (cx, column) in blocked.iter_mut().enumerate() {
            for (cz, cell) in column.iter_mut().enumerate() {
                let (x0, z0) = (coord(cx), coord(cz));
                let overlap_x = (o.x - 0.5).max(x0) < (o.x + 0.5).min(x0 + 1.0);
                let overlap_z = (o.z - 0.5).max(z0) < (o.z + 0.5).min(z0 + 1.0);
                *cell |= overlap_x && overlap_z;
            }
        }
    }
    blocked
}

/// The cell containing a point, clamped into the arena.
#[must_use]
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // Clamped to 0..20 first.
pub fn cell_of(x: f32, z: f32) -> (usize, usize) {
    let c = |v: f32| libm::floorf(v.clamp(0.0, 19.999)) as usize;
    (c(x), c(z))
}

/// Walking distance in cells (4-way moves) from every cell to `target`.
#[must_use]
pub fn distance_field(blocked: &Grid, target: (usize, usize)) -> Field {
    let mut dist = [[UNREACHABLE; GRID]; GRID];
    let mut queue = std::collections::VecDeque::from([target]);
    dist[target.0][target.1] = 0.0;
    while let Some((x, z)) = queue.pop_front() {
        let next = dist[x][z] + 1.0;
        let neighbours = [
            (x.checked_sub(1), Some(z)),
            (Some(x + 1).filter(|v| *v < GRID), Some(z)),
            (Some(x), z.checked_sub(1)),
            (Some(x), Some(z + 1).filter(|v| *v < GRID)),
        ];
        for (nx, nz) in neighbours {
            let (Some(nx), Some(nz)) = (nx, nz) else { continue };
            if !blocked[nx][nz] && dist[nx][nz] > next {
                dist[nx][nz] = next;
                queue.push_back((nx, nz));
            }
        }
    }
    dist
}

/// A random grid cell.
#[allow(clippy::cast_possible_wrap)] // Values are below 20.
fn random_cell(rng: &mut Pcg32) -> (i32, i32) {
    (rng.below(20) as i32, rng.below(20) as i32)
}

/// Manhattan distance between two cells.
fn manhattan(a: (i32, i32), b: (i32, i32)) -> i32 {
    (a.0 - b.0).abs() + (a.1 - b.1).abs()
}

/// Converts an in-arena cell to grid indices.
#[allow(clippy::cast_sign_loss)] // Cells come from `random_cell`.
fn index(c: (i32, i32)) -> (usize, usize) {
    (c.0 as usize, c.1 as usize)
}

/// One generation attempt; `None` when the layout is invalid or unsolvable.
#[allow(clippy::cast_precision_loss)] // Cells are below 20.
fn try_generate(rng: &mut Pcg32) -> Option<World> {
    let mut w = World::default();
    w.edit(&EditOp::MoveAvatar { x: 1.0, z: 19.0 }).ok()?;
    for _ in 0..3 + rng.below(5) {
        let (mut x, mut z) = random_cell(rng);
        let (dx, dz) = if rng.next_f32() < 0.5 { (1, 0) } else { (0, 1) };
        for _ in 0..2 + rng.below(5) {
            let _ = w.edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x,
                z,
                colour: crate::world::Colour::Red,
                symbol: crate::world::Symbol::Star,
            });
            x += dx;
            z += dz;
        }
    }
    for _ in 0..rng.below(4) {
        let (x, z) = random_cell(rng);
        let _ = w.edit(&EditOp::Place {
            kind: ObjectKind::Spooky,
            x,
            z,
            colour: crate::world::Colour::Red,
            symbol: crate::world::Symbol::Star,
        });
    }
    let home = random_cell(rng);
    w.edit(&EditOp::Place {
        kind: ObjectKind::HomePad,
        x: home.0,
        z: home.1,
        colour: crate::world::Colour::Red,
        symbol: crate::world::Symbol::Star,
    })
    .ok()?;
    let ball = random_cell(rng);
    if manhattan(ball, home) < 5 {
        return None;
    }
    w.edit(&EditOp::Place {
        kind: ObjectKind::Ball,
        x: ball.0,
        z: ball.1,
        colour: crate::world::Colour::Red,
        symbol: crate::world::Symbol::Star,
    })
    .ok()?;
    let start = random_cell(rng);
    if manhattan(start, ball) < 4 {
        return None;
    }
    w.edit(&EditOp::MoveBrainling {
        x: start.0 as f32 + 0.5,
        z: start.1 as f32 + 0.5,
    })
    .ok()?;
    w.brainling.heading = rng.range(-std::f32::consts::PI, std::f32::consts::PI);
    let blocked = blocked_cells(&w);
    let (s, b) = (index(start), index(ball));
    let from_ball = distance_field(&blocked, b);
    let to_home = distance_field(&blocked, index(home));
    (from_ball[s.0][s.1] < UNREACHABLE && to_home[b.0][b.1] < UNREACHABLE).then_some(w)
}

/// A random, solvable fetch course for `seed`: 3-7 wall segments, 0-3 spooky traps, a home pad,
/// a ball at least 5 cells from home, and a start at least 4 cells from the ball, with walking
/// paths from start to ball and from ball to home.
#[must_use]
pub fn generate(seed: u64) -> World {
    let mut attempt = 0;
    loop {
        let mut rng = Pcg32::with_stream(seed, 1000 + attempt);
        attempt += 1;
        if let Some(w) = try_generate(&mut rng) {
            return w;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_courses_are_valid_and_solvable() {
        for seed in 0..200 {
            let w = generate(seed);
            w.validate().unwrap();
            assert_eq!(w.count(ObjectKind::Ball), 1);
            let pad = w.home_pad().unwrap();
            let ball = w.objects.iter().find(|o| o.kind == ObjectKind::Ball).unwrap();
            let blocked = blocked_cells(&w);
            let to_ball = distance_field(&blocked, cell_of(ball.x, ball.z));
            let to_home = distance_field(&blocked, cell_of(pad.x, pad.z));
            let s = cell_of(w.brainling.x, w.brainling.z);
            let b = cell_of(ball.x, ball.z);
            assert!(to_ball[s.0][s.1] < UNREACHABLE && to_home[b.0][b.1] < UNREACHABLE);
        }
        assert_eq!(generate(3), generate(3));
        assert_ne!(generate(3), generate(4));
    }

    #[test]
    fn distances_walk_around_walls() {
        let mut w = World::default();
        for z in 0..19 {
            w.edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 5,
                z,
                colour: crate::world::Colour::Red,
                symbol: crate::world::Symbol::Star,
            })
            .unwrap();
        }
        let blocked = blocked_cells(&w);
        assert!(blocked[5][0] && !blocked[4][0]);
        let d = distance_field(&blocked, (4, 0));
        assert!(
            (d[6][0] - 40.0).abs() < 1e-6,
            "must go around the wall at row 19: {}",
            d[6][0]
        );
        assert!(d[5][3] >= UNREACHABLE);
        assert_eq!(cell_of(-3.0, 25.0), (0, 19));
    }
}
