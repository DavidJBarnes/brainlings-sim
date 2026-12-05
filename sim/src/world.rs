//! The arena: objects, bodies, collision, ray casting, editing and shuffling.
//!
//! The arena is a continuous 20 × 20 plane on the (x, z) axes with walls on
//! all sides. Placement uses a grid of 1-unit cells, but simulation uses exact
//! shapes (circles and axis-aligned boxes).

use serde::{Deserialize, Serialize};

use crate::avatar::Avatar;
use crate::brainling::Brainling;
use crate::goal::Goal;
use crate::rng::Pcg32;

/// Side length of the square arena in world units.
pub const ARENA_SIZE: f32 = 20.0;
/// Radius of a Ball.
pub const BALL_RADIUS: f32 = 0.3;
/// Radius of the Brainling and the Avatar bodies.
pub const BODY_RADIUS: f32 = 0.35;
/// Furthest sideways shift the funnel tries when a step is blocked (a quarter square, #159).
pub const FUNNEL: f32 = 0.25;
/// Sideways shifts tried, each side, up to [`FUNNEL`].
pub const FUNNEL_STEPS: u32 = 5;
/// Half extent of a Wall or Spooky block.
pub const BLOCK_HALF: f32 = 0.5;
/// Half extent of the home pad tile.
pub const PAD_HALF: f32 = 0.75;
/// Maximum number of home pads.
pub const MAX_HOME_PADS: usize = 3;
/// Maximum number of Balls.
pub const MAX_BALLS: usize = 3;
/// Maximum number of Walls (excluding the arena boundary): half the 20×20 field, enough for rooms
/// and corridors drawn by dragging (#142).
pub const MAX_WALLS: usize = 200;
/// Maximum number of doors.
pub const MAX_DOORS: usize = 6;
/// Maximum number of Spooky blocks.
pub const MAX_SPOOKY: usize = 5;
/// Maximum shuffle offset on each axis.
pub const SHUFFLE_OFFSET: f32 = 1.5;
/// Maximum shuffle heading offset (20°) in radians.
pub const SHUFFLE_HEADING: f32 = 20.0 * std::f32::consts::PI / 180.0;
/// Attempts per object before the shuffle keeps the original position.
pub const SHUFFLE_ATTEMPTS: u32 = 50;

/// Kinds of placeable objects.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ObjectKind {
    /// Solid 1×1 block.
    #[default]
    Wall,
    /// Grabbable ball.
    Ball,
    /// Flat 1.5×1.5 goal tile.
    HomePad,
    /// Solid 1×1 purple block with its own ray class.
    Spooky,
    /// A 1×1 door: solid and seen as a wall while closed, gone once a goal rule opens it.
    Door,
}

/// What a sensor ray can hit, in one-hot feature order.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HitClass {
    /// Nothing within range.
    None = 0,
    /// A wall block or the arena boundary.
    Wall = 1,
    /// A loose ball.
    Ball = 2,
    /// The home pad.
    HomePad = 3,
    /// A spooky block.
    Spooky = 4,
    /// The player avatar.
    Avatar = 5,
    /// A closed door.
    Door = 6,
}

/// A ball's colour. Goals name balls by colour, never by position.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Colour {
    /// Red (the default, and every ball saved before colours existed).
    #[default]
    Red,
    /// Blue.
    Blue,
    /// Green.
    Green,
    /// Yellow.
    Yellow,
}

/// A drop point's symbol, so identical-looking pads can be told apart.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Symbol {
    /// Star (the default, and every pad saved before symbols existed).
    #[default]
    Star,
    /// Moon.
    Moon,
    /// Heart.
    Heart,
    /// Sun.
    Sun,
}

/// How an object moves on its own. Only `Stationary` exists today; the slot is here so moving
/// ghosts (patrol, wander, chase) can come later without changing the saved format.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Behaviour {
    /// Never moves by itself.
    #[default]
    Stationary,
}

/// A placed object. Properties left at their defaults are omitted from JSON, so worlds saved
/// before properties existed load unchanged and plain objects stay compact.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Object {
    /// Stable identifier.
    pub id: u32,
    /// Object kind.
    pub kind: ObjectKind,
    /// Center x.
    pub x: f32,
    /// Center z.
    pub z: f32,
    /// Colour (balls only).
    #[serde(default, skip_serializing_if = "is_default")]
    pub colour: Colour,
    /// Symbol (drop points only).
    #[serde(default, skip_serializing_if = "is_default")]
    pub symbol: Symbol,
    /// Movement behaviour.
    #[serde(default, skip_serializing_if = "is_default")]
    pub behaviour: Behaviour,
    /// Whether a door is open (doors only).
    #[serde(default, skip_serializing_if = "is_default")]
    pub open: bool,
}

impl Object {
    /// True when the object blocks movement: walls, spooky blocks and closed doors.
    #[must_use]
    pub fn solid(&self) -> bool {
        match self.kind {
            ObjectKind::Wall | ObjectKind::Spooky => true,
            ObjectKind::Door => !self.open,
            ObjectKind::Ball | ObjectKind::HomePad => false,
        }
    }
}

/// Serde helper: true when a property is at its default.
#[allow(clippy::trivially_copy_pass_by_ref)] // Serde passes a reference.
fn is_default<T: Default + PartialEq>(v: &T) -> bool {
    *v == T::default()
}

/// A collision / overlap shape.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape {
    /// Circle at (x, z) with radius r.
    Circle {
        /// Center x.
        x: f32,
        /// Center z.
        z: f32,
        /// Radius.
        r: f32,
    },
    /// Axis-aligned square at (x, z) with half extent h.
    Rect {
        /// Center x.
        x: f32,
        /// Center z.
        z: f32,
        /// Half extent.
        h: f32,
    },
}

impl Shape {
    /// Returns true when the two shapes overlap with positive area (touching is allowed).
    #[must_use]
    pub fn overlaps(&self, other: &Shape) -> bool {
        match (*self, *other) {
            (Shape::Circle { x, z, r }, Shape::Circle { x: x2, z: z2, r: r2 }) => {
                let (dx, dz) = (x - x2, z - z2);
                dx * dx + dz * dz < (r + r2) * (r + r2)
            }
            (Shape::Circle { x, z, r }, Shape::Rect { x: rx, z: rz, h })
            | (Shape::Rect { x: rx, z: rz, h }, Shape::Circle { x, z, r }) => circle_rect(x, z, r, rx, rz, h),
            (Shape::Rect { x, z, h }, Shape::Rect { x: x2, z: z2, h: h2 }) => {
                (x - x2).abs() < h + h2 && (z - z2).abs() < h + h2
            }
        }
    }

    /// Returns true when the shape lies fully inside the arena.
    #[must_use]
    pub fn inside_arena(&self) -> bool {
        let (x, z, e) = match *self {
            Shape::Circle { x, z, r } => (x, z, r),
            Shape::Rect { x, z, h } => (x, z, h),
        };
        x.is_finite() && z.is_finite() && x - e >= 0.0 && x + e <= ARENA_SIZE && z - e >= 0.0 && z + e <= ARENA_SIZE
    }
}

/// Circle vs axis-aligned square overlap test.
fn circle_rect(cx: f32, cz: f32, r: f32, rx: f32, rz: f32, h: f32) -> bool {
    let px = cx.clamp(rx - h, rx + h);
    let pz = cz.clamp(rz - h, rz + h);
    let (dx, dz) = (cx - px, cz - pz);
    dx * dx + dz * dz < r * r
}

/// Which body is moving or casting, so it can be excluded from its own checks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Body {
    /// The Brainling.
    Brainling,
    /// The player avatar.
    Avatar,
}

/// A world edit requested by the Build UI.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum EditOp {
    /// Place an object centered in grid cell (x, z).
    Place {
        /// Object kind to place.
        kind: ObjectKind,
        /// Cell column.
        x: i32,
        /// Cell row.
        z: i32,
        /// Colour, for a ball.
        #[serde(default)]
        colour: Colour,
        /// Symbol, for a drop point.
        #[serde(default)]
        symbol: Symbol,
    },
    /// Change the colour of the ball, or the symbol of the drop point, in grid cell (x, z).
    Restyle {
        /// Cell column.
        x: i32,
        /// Cell row.
        z: i32,
        /// New colour, for a ball.
        #[serde(default)]
        colour: Option<Colour>,
        /// New symbol, for a drop point.
        #[serde(default)]
        symbol: Option<Symbol>,
    },
    /// Remove the object whose center lies in grid cell (x, z).
    Remove {
        /// Cell column.
        x: i32,
        /// Cell row.
        z: i32,
    },
    /// Move the Brainling to (x, z).
    MoveBrainling {
        /// Target x.
        x: f32,
        /// Target z.
        z: f32,
    },
    /// Move the Avatar to (x, z).
    MoveAvatar {
        /// Target x.
        x: f32,
        /// Target z.
        z: f32,
    },
}

/// The full arena state.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct World {
    /// Placed objects (walls, balls, home pad, spooky blocks).
    pub objects: Vec<Object>,
    /// The active Brainling.
    pub brainling: Brainling,
    /// The player avatar.
    pub avatar: Avatar,
    /// Next object identifier to hand out.
    pub next_id: u32,
    /// The course's goal; `None` means the default fetch goal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<Goal>,
    /// How many of the goal's rules have fired so far.
    #[serde(default, skip_serializing_if = "is_default")]
    pub progress: usize,
}

impl Default for World {
    fn default() -> Self {
        Self {
            objects: Vec::new(),
            brainling: Brainling::new(10.0, 10.0, 0.0),
            avatar: Avatar::new(3.0, 17.0, 0.0),
            next_id: 1,
            goal: None,
            progress: 0,
        }
    }
}

impl World {
    /// Parses and validates a world from JSON.
    ///
    /// # Errors
    /// Returns a message when the JSON is malformed or the world violates limits.
    pub fn from_json(json: &str) -> Result<Self, String> {
        let world: World = serde_json::from_str(json).map_err(|e| format!("invalid world json: {e}"))?;
        world.validate()?;
        Ok(world)
    }

    /// Serializes the world to JSON.
    #[must_use]
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }

    /// Checks object limits, bounds, identifiers and the held-ball reference.
    ///
    /// # Errors
    /// Returns a message describing the first violated rule.
    pub fn validate(&self) -> Result<(), String> {
        for kind in [
            ObjectKind::Wall,
            ObjectKind::Ball,
            ObjectKind::HomePad,
            ObjectKind::Spooky,
            ObjectKind::Door,
        ] {
            if self.count(kind) > limit(kind) {
                return Err(format!("too many {kind:?} objects"));
            }
        }
        for o in &self.objects {
            // A held ball is carried in front of the Brainling and may poke past the edge.
            if Some(o.id) != self.brainling.holding && !object_shape(o).inside_arena() {
                return Err(format!("object {} is outside the arena", o.id));
            }
            if o.id >= self.next_id {
                return Err(format!("object {} has an id beyond next_id", o.id));
            }
            if o.kind != ObjectKind::Ball && o.colour != Colour::Red {
                return Err(format!("object {} is not a ball but has a colour", o.id));
            }
            if o.kind != ObjectKind::HomePad && o.symbol != Symbol::Star {
                return Err(format!("object {} is not a drop point but has a symbol", o.id));
            }
            if o.kind != ObjectKind::Door && o.open {
                return Err(format!("object {} is not a door but is open", o.id));
            }
        }
        if !self.brainling.shape().inside_arena() || !self.brainling.heading.is_finite() {
            return Err("brainling is outside the arena".into());
        }
        if !self.avatar.shape().inside_arena() || !self.avatar.heading.is_finite() {
            return Err("avatar is outside the arena".into());
        }
        let goal = self.goal_or_default();
        goal.validate(self)?;
        if self.progress > goal.rules.len() {
            return Err("goal progress is beyond the last rule".into());
        }
        if let Some(id) = self.brainling.holding {
            if !self.objects.iter().any(|o| o.id == id && o.kind == ObjectKind::Ball) {
                return Err("brainling holds an unknown ball".into());
            }
        }
        Ok(())
    }

    /// Counts objects of one kind.
    #[must_use]
    pub fn count(&self, kind: ObjectKind) -> usize {
        self.objects.iter().filter(|o| o.kind == kind).count()
    }

    /// Returns the first drop point (home pad), if one is placed.
    #[must_use]
    pub fn home_pad(&self) -> Option<&Object> {
        self.objects.iter().find(|o| o.kind == ObjectKind::HomePad)
    }

    /// The course's goal, or the default fetch goal when none is set.
    #[must_use]
    pub fn goal_or_default(&self) -> Goal {
        self.goal.clone().unwrap_or_else(Goal::fetch)
    }

    /// True when every rule of the goal has fired.
    #[must_use]
    pub fn complete(&self) -> bool {
        self.progress >= self.goal_or_default().rules.len()
    }

    /// Starts the goal over: no rules fired and every door closed.
    pub fn reset_goal(&mut self) {
        self.progress = 0;
        for o in &mut self.objects {
            o.open = false;
        }
    }

    /// Opens the door with identifier `id`. Returns false when there is no such closed door.
    pub fn open_door(&mut self, id: u32) -> bool {
        match self
            .objects
            .iter_mut()
            .find(|o| o.id == id && o.kind == ObjectKind::Door)
        {
            Some(door) if !door.open => {
                door.open = true;
                true
            }
            _ => false,
        }
    }

    /// Returns the drop point whose square contains (x, z), if any.
    #[must_use]
    pub fn pad_at(&self, x: f32, z: f32) -> Option<&Object> {
        self.objects
            .iter()
            .find(|o| o.kind == ObjectKind::HomePad && (x - o.x).abs() <= PAD_HALF && (z - o.z).abs() <= PAD_HALF)
    }

    /// Returns true when the circle at (x, z) with radius `r` is blocked for `body`:
    /// outside the arena, inside a solid object (wall, spooky block, closed door), or overlapping the other body.
    #[must_use]
    pub fn blocked(&self, x: f32, z: f32, r: f32, body: Body) -> bool {
        let me = Shape::Circle { x, z, r };
        if !me.inside_arena() {
            return true;
        }
        let solid = self
            .objects
            .iter()
            .filter(|o| o.solid())
            .any(|o| me.overlaps(&object_shape(o)));
        // The kid's avatar is out of play (#145): it never blocks the Brainling.
        solid || (body == Body::Avatar && me.overlaps(&self.brainling.shape()))
    }

    /// Where a body moving from (ox, oz) toward (x, z) ends up: the full step when it is free;
    /// otherwise the step shifted a little sideways (the funnel, #159), so a body aimed at a
    /// doorway or a one-square gap slips through instead of catching on its frame; otherwise a
    /// slide along one axis (the larger component first); or `None` when even that is blocked.
    #[must_use]
    pub fn slide(&self, ox: f32, oz: f32, x: f32, z: f32, body: Body) -> Option<(f32, f32)> {
        let (dx, dz) = (x - ox, z - oz);
        let len = libm::sqrtf(dx * dx + dz * dz);
        // Sideways shifts, smallest first, alternating sides (none for a turn on the spot).
        let (sx, sz) = if len > 0.0 { (-dz / len, dx / len) } else { (0.0, 0.0) };
        let funnel = (1..=FUNNEL_STEPS).flat_map(move |k| {
            #[allow(clippy::cast_precision_loss)] // k is at most FUNNEL_STEPS.
            let d = FUNNEL / FUNNEL_STEPS as f32 * k as f32;
            [(x + sx * d, z + sz * d), (x - sx * d, z - sz * d)]
        });
        let x_first = dx.abs() >= dz.abs();
        let axis = if x_first {
            [(x, oz), (ox, z)]
        } else {
            [(ox, z), (x, oz)]
        };
        std::iter::once((x, z))
            .chain(funnel.take_while(|_| len > 0.0))
            .chain(axis)
            .find(|&(px, pz)| !self.blocked(px, pz, BODY_RADIUS, body))
    }

    /// Returns true when a loose ball could rest at (x, z) without overlapping solids or other
    /// balls.
    #[must_use]
    pub fn ball_spot_free(&self, x: f32, z: f32, ignore: u32) -> bool {
        let me = Shape::Circle { x, z, r: BALL_RADIUS };
        if !me.inside_arena() {
            return false;
        }
        !self
            .objects
            .iter()
            .filter(|o| o.id != ignore && (o.solid() || o.kind == ObjectKind::Ball))
            .any(|o| me.overlaps(&object_shape(o)))
    }

    /// Returns true when a loose ball's center lies on any drop point.
    #[must_use]
    pub fn ball_on_home(&self) -> bool {
        self.objects.iter().any(|o| {
            o.kind == ObjectKind::Ball && Some(o.id) != self.brainling.holding && self.pad_at(o.x, o.z).is_some()
        })
    }

    /// Casts a ray from (ox, oz) at `angle` up to `max` units, ignoring the
    /// casting body and any held ball. Returns the hit class and distance
    /// (`max` when nothing is hit).
    #[must_use]
    pub fn cast(&self, ox: f32, oz: f32, angle: f32, max: f32, body: Body) -> (HitClass, f32) {
        let (class, distance, _) = self.cast_object(ox, oz, angle, max, body);
        (class, distance)
    }

    /// Like [`World::cast`], also returning the id of the object hit (none for the arena
    /// boundary, or nothing). Which body is looking no longer matters: it only used to hide the
    /// avatar from itself, and the avatar is out of play (#145).
    #[must_use]
    pub fn cast_object(&self, ox: f32, oz: f32, angle: f32, max: f32, _body: Body) -> (HitClass, f32, Option<u32>) {
        let dx = libm::cosf(angle);
        let dz = libm::sinf(angle);
        let mut best = (HitClass::Wall, boundary_distance(ox, oz, dx, dz), None);
        let mut consider = |class: HitClass, t: Option<f32>, id: Option<u32>| {
            if let Some(t) = t {
                if t < best.1 {
                    best = (class, t, id);
                }
            }
        };
        for o in &self.objects {
            let id = Some(o.id);
            match o.kind {
                ObjectKind::Wall => consider(HitClass::Wall, ray_rect(ox, oz, dx, dz, o.x, o.z, BLOCK_HALF), id),
                // An open door is gone.
                ObjectKind::Door if o.open => {}
                ObjectKind::Door => consider(HitClass::Door, ray_rect(ox, oz, dx, dz, o.x, o.z, BLOCK_HALF), id),
                ObjectKind::Spooky => consider(HitClass::Spooky, ray_rect(ox, oz, dx, dz, o.x, o.z, BLOCK_HALF), id),
                ObjectKind::HomePad => consider(HitClass::HomePad, ray_rect(ox, oz, dx, dz, o.x, o.z, PAD_HALF), id),
                ObjectKind::Ball => {
                    if Some(o.id) != self.brainling.holding {
                        consider(HitClass::Ball, ray_circle(ox, oz, dx, dz, o.x, o.z, BALL_RADIUS), id);
                    }
                }
            }
        }
        // The avatar is out of play (#145): the Brainling never sees it (its class stays in the
        // senses, always empty, so trained brains keep their shape).
        if best.1 > max {
            (HitClass::None, max, None)
        } else {
            best
        }
    }

    /// Applies a Build edit.
    ///
    /// # Errors
    /// Returns a message when the edit violates a limit, leaves the arena or overlaps something.
    pub fn edit(&mut self, op: &EditOp) -> Result<(), String> {
        match *op {
            EditOp::Place {
                kind,
                x,
                z,
                colour,
                symbol,
            } => self.place(kind, x, z, colour, symbol),
            EditOp::Restyle { x, z, colour, symbol } => self.restyle(x, z, colour, symbol),
            EditOp::Remove { x, z } => self.remove(x, z),
            EditOp::MoveBrainling { x, z } => {
                let shape = Shape::Circle { x, z, r: BODY_RADIUS };
                if !self.body_spot_ok(&shape, Body::Brainling) {
                    return Err("brainling cannot go there".into());
                }
                self.brainling.x = x;
                self.brainling.z = z;
                self.carry_held_ball();
                Ok(())
            }
            EditOp::MoveAvatar { x, z } => {
                let shape = Shape::Circle { x, z, r: BODY_RADIUS };
                if !self.body_spot_ok(&shape, Body::Avatar) {
                    return Err("avatar cannot go there".into());
                }
                self.avatar.x = x;
                self.avatar.z = z;
                Ok(())
            }
        }
    }

    /// Checks whether a body may be placed at `shape` (inside, not on solids/balls/other body).
    fn body_spot_ok(&self, shape: &Shape, body: Body) -> bool {
        shape.inside_arena()
            && !(body == Body::Avatar && shape.overlaps(&self.brainling.shape()))
            && !self
                .objects
                .iter()
                .filter(|o| o.kind != ObjectKind::HomePad && Some(o.id) != self.brainling.holding)
                .any(|o| shape.overlaps(&object_shape(o)))
    }

    /// Places an object of `kind` centered in cell (cx, cz).
    fn place(&mut self, kind: ObjectKind, cx: i32, cz: i32, colour: Colour, symbol: Symbol) -> Result<(), String> {
        if self.count(kind) >= limit(kind) {
            return Err(format!("limit reached for {kind:?}"));
        }
        if !(0..20).contains(&cx) || !(0..20).contains(&cz) {
            return Err("cell outside the arena".into());
        }
        #[allow(clippy::cast_precision_loss)] // Cells are in 0..20.
        let (x, z) = (cx as f32 + 0.5, cz as f32 + 0.5);
        let candidate = Object {
            id: self.next_id,
            kind,
            x,
            z,
            colour: if kind == ObjectKind::Ball { colour } else { Colour::Red },
            symbol: if kind == ObjectKind::HomePad {
                symbol
            } else {
                Symbol::Star
            },
            behaviour: Behaviour::Stationary,
            open: false,
        };
        let shape = object_shape(&candidate);
        if !shape.inside_arena() {
            return Err("object would leave the arena".into());
        }
        if self.objects.iter().any(|o| cell_of(o) == (cx, cz)) {
            return Err("cell is occupied".into());
        }
        if self.objects.iter().any(|o| conflicts(&candidate, o)) {
            return Err("object would overlap another object".into());
        }
        if kind != ObjectKind::HomePad && shape.overlaps(&self.brainling.shape()) {
            return Err("object would overlap a character".into());
        }
        self.objects.push(candidate);
        self.next_id += 1;
        Ok(())
    }

    /// Recolours the ball, or changes the symbol of the drop point, in cell (cx, cz).
    fn restyle(&mut self, cx: i32, cz: i32, colour: Option<Colour>, symbol: Option<Symbol>) -> Result<(), String> {
        let Some(o) = self.objects.iter_mut().find(|o| cell_of(o) == (cx, cz)) else {
            return Err("nothing to restyle".into());
        };
        match (o.kind, colour, symbol) {
            (ObjectKind::Ball, Some(c), None) => o.colour = c,
            (ObjectKind::HomePad, None, Some(s)) => o.symbol = s,
            _ => return Err("only a ball's colour or a drop point's symbol can change".into()),
        }
        Ok(())
    }

    /// Removes the object whose center lies in cell (cx, cz).
    fn remove(&mut self, cx: i32, cz: i32) -> Result<(), String> {
        let Some(index) = self.objects.iter().position(|o| cell_of(o) == (cx, cz)) else {
            return Err("nothing to remove".into());
        };
        let removed = self.objects.remove(index);
        // A goal that opens a door that is gone no longer makes sense; the kid sets a new one.
        if self.goal.as_ref().is_some_and(|g| g.opens(removed.id)) {
            self.goal = None;
            self.reset_goal();
        }
        if self.brainling.holding == Some(removed.id) {
            self.brainling.holding = None;
        }
        Ok(())
    }

    /// Moves the held ball (if any) to the Brainling's hands.
    pub fn carry_held_ball(&mut self) {
        if let Some(id) = self.brainling.holding {
            let (hx, hz) = self.brainling.hands();
            if let Some(ball) = self.objects.iter_mut().find(|o| o.id == id) {
                ball.x = hx;
                ball.z = hz;
            }
        }
    }

    /// Jitters every movable object and the Brainling's start pose (walls never move).
    pub fn shuffle(&mut self, rng: &mut Pcg32) {
        for i in 0..self.objects.len() {
            let o = self.objects[i].clone();
            if matches!(o.kind, ObjectKind::Wall | ObjectKind::Door) || Some(o.id) == self.brainling.holding {
                continue;
            }
            for _ in 0..SHUFFLE_ATTEMPTS {
                let candidate = Object {
                    x: o.x + rng.range(-SHUFFLE_OFFSET, SHUFFLE_OFFSET),
                    z: o.z + rng.range(-SHUFFLE_OFFSET, SHUFFLE_OFFSET),
                    ..o.clone()
                };
                if self.object_spot_ok(&candidate) {
                    self.objects[i] = candidate;
                    break;
                }
            }
        }
        for _ in 0..SHUFFLE_ATTEMPTS {
            let x = self.brainling.x + rng.range(-SHUFFLE_OFFSET, SHUFFLE_OFFSET);
            let z = self.brainling.z + rng.range(-SHUFFLE_OFFSET, SHUFFLE_OFFSET);
            if self.body_spot_ok(&Shape::Circle { x, z, r: BODY_RADIUS }, Body::Brainling) {
                self.brainling.x = x;
                self.brainling.z = z;
                break;
            }
        }
        self.brainling.heading += rng.range(-SHUFFLE_HEADING, SHUFFLE_HEADING);
        self.carry_held_ball();
    }

    /// Checks whether a moved object fits: inside the arena, no conflicting overlap, clear of bodies.
    fn object_spot_ok(&self, candidate: &Object) -> bool {
        let shape = object_shape(candidate);
        shape.inside_arena()
            && !self
                .objects
                .iter()
                .any(|o| o.id != candidate.id && conflicts(candidate, o))
            && (candidate.kind == ObjectKind::HomePad || !shape.overlaps(&self.brainling.shape()))
    }
}

/// Per-kind object limit.
#[must_use]
pub fn limit(kind: ObjectKind) -> usize {
    match kind {
        ObjectKind::Wall => MAX_WALLS,
        ObjectKind::Ball => MAX_BALLS,
        ObjectKind::HomePad => MAX_HOME_PADS,
        ObjectKind::Spooky => MAX_SPOOKY,
        ObjectKind::Door => MAX_DOORS,
    }
}

/// Returns the overlap shape of an object.
#[must_use]
pub fn object_shape(o: &Object) -> Shape {
    match o.kind {
        ObjectKind::Wall | ObjectKind::Spooky | ObjectKind::Door => Shape::Rect {
            x: o.x,
            z: o.z,
            h: BLOCK_HALF,
        },
        ObjectKind::HomePad => Shape::Rect {
            x: o.x,
            z: o.z,
            h: PAD_HALF,
        },
        ObjectKind::Ball => Shape::Circle {
            x: o.x,
            z: o.z,
            r: BALL_RADIUS,
        },
    }
}

/// Returns the grid cell containing an object's center.
#[allow(clippy::cast_possible_truncation)] // Arena coordinates are within 0..20.
fn cell_of(o: &Object) -> (i32, i32) {
    (libm::floorf(o.x) as i32, libm::floorf(o.z) as i32)
}

/// Returns true when two objects may not overlap. The home pad is flat, so it
/// only conflicts with balls (a ball must never start on the pad) and other pads.
fn conflicts(a: &Object, b: &Object) -> bool {
    use ObjectKind::{Ball, HomePad};
    match (a.kind, b.kind) {
        // A wall or spooky block may cover the pad's 0.25 rim (so walls can sit right beside
        // home) but never its central cell, or the pad ends up hidden under the block.
        (HomePad, Ball | HomePad) | (Ball, HomePad) => object_shape(a).overlaps(&object_shape(b)),
        (HomePad, _) => pad_core(a).overlaps(&object_shape(b)),
        (_, HomePad) => pad_core(b).overlaps(&object_shape(a)),
        _ => object_shape(a).overlaps(&object_shape(b)),
    }
}

/// The home pad's central 1 × 1 cell, which solid blocks must leave clear.
fn pad_core(pad: &Object) -> Shape {
    Shape::Rect {
        x: pad.x,
        z: pad.z,
        h: BLOCK_HALF,
    }
}

/// Distance along a ray to the arena boundary.
fn boundary_distance(ox: f32, oz: f32, dx: f32, dz: f32) -> f32 {
    let axis = |o: f32, d: f32| {
        if d > 1e-6 {
            (ARENA_SIZE - o) / d
        } else if d < -1e-6 {
            -o / d
        } else {
            f32::INFINITY
        }
    };
    axis(ox, dx).min(axis(oz, dz))
}

/// Ray vs axis-aligned square; returns the entry distance when the origin is outside.
fn ray_rect(ox: f32, oz: f32, dx: f32, dz: f32, cx: f32, cz: f32, h: f32) -> Option<f32> {
    let mut tmin = f32::NEG_INFINITY;
    let mut tmax = f32::INFINITY;
    for (o, d, c) in [(ox, dx, cx), (oz, dz, cz)] {
        if d.abs() < 1e-6 {
            if o < c - h || o > c + h {
                return None;
            }
        } else {
            let t1 = (c - h - o) / d;
            let t2 = (c + h - o) / d;
            tmin = tmin.max(t1.min(t2));
            tmax = tmax.min(t1.max(t2));
        }
    }
    (tmin <= tmax && tmin > 0.0).then_some(tmin)
}

/// Ray vs circle; returns the entry distance when the origin is outside.
fn ray_circle(ox: f32, oz: f32, dx: f32, dz: f32, cx: f32, cz: f32, r: f32) -> Option<f32> {
    let (fx, fz) = (ox - cx, oz - cz);
    let b = fx * dx + fz * dz;
    let c = fx * fx + fz * fz - r * r;
    if c <= 0.0 {
        return None;
    }
    let disc = b * b - c;
    if disc < 0.0 {
        return None;
    }
    let t = -b - libm::sqrtf(disc);
    (t > 0.0).then_some(t)
}

#[cfg(test)]
#[allow(clippy::cast_precision_loss, clippy::too_many_lines)] // Small test literals and table-style tests.
mod tests {
    use super::*;

    fn world_with(objects: &[(ObjectKind, i32, i32)]) -> World {
        let mut w = World::default();
        for &(kind, x, z) in objects {
            w.edit(&EditOp::Place {
                kind,
                x,
                z,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .unwrap();
        }
        w
    }

    #[test]
    fn shapes_overlap() {
        let c = Shape::Circle { x: 0.0, z: 0.0, r: 1.0 };
        assert!(c.overlaps(&Shape::Circle { x: 1.5, z: 0.0, r: 1.0 }));
        assert!(!c.overlaps(&Shape::Circle { x: 2.0, z: 0.0, r: 1.0 }));
        let r = Shape::Rect { x: 1.4, z: 0.0, h: 0.5 };
        assert!(c.overlaps(&r));
        assert!(r.overlaps(&c));
        assert!(!c.overlaps(&Shape::Rect { x: 1.5, z: 0.0, h: 0.5 }));
        assert!(r.overlaps(&Shape::Rect { x: 2.0, z: 0.5, h: 0.5 }));
        assert!(!r.overlaps(&Shape::Rect { x: 2.4, z: 0.0, h: 0.5 }));
        assert!(!r.overlaps(&Shape::Rect { x: 1.4, z: 1.0, h: 0.5 }));
    }

    #[test]
    fn inside_arena_checks() {
        assert!(Shape::Circle {
            x: 0.4,
            z: 19.6,
            r: 0.4
        }
        .inside_arena());
        assert!(!Shape::Circle {
            x: 0.3,
            z: 10.0,
            r: 0.4
        }
        .inside_arena());
        assert!(!Shape::Rect {
            x: 19.8,
            z: 10.0,
            h: 0.5
        }
        .inside_arena());
        assert!(!Shape::Rect {
            x: 10.0,
            z: -1.0,
            h: 0.5
        }
        .inside_arena());
        assert!(!Shape::Rect {
            x: 10.0,
            z: 19.9,
            h: 0.5
        }
        .inside_arena());
        assert!(!Shape::Circle {
            x: f32::NAN,
            z: 1.0,
            r: 0.1
        }
        .inside_arena());
        assert!(!Shape::Circle {
            x: 1.0,
            z: f32::INFINITY,
            r: 0.1
        }
        .inside_arena());
    }

    #[test]
    fn two_hundred_walls_fit_and_the_next_is_refused() {
        let mut w = World::default();
        // Fill rows 0..10 (200 cells), away from the Brainling (10, 10) and the avatar.
        w.brainling.x = 10.0;
        w.brainling.z = 15.0;
        w.avatar.x = 3.0;
        w.avatar.z = 17.0;
        for z in 0..10 {
            for x in 0..20 {
                w.edit(&EditOp::Place {
                    kind: ObjectKind::Wall,
                    x,
                    z,
                    colour: Colour::Red,
                    symbol: Symbol::Star,
                })
                .unwrap();
            }
        }
        assert_eq!(w.count(ObjectKind::Wall), MAX_WALLS);
        let err = w
            .edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 0,
                z: 12,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .unwrap_err();
        assert!(err.contains("limit reached for Wall"), "{err}");
        // And it survives JSON (what the server stores).
        assert_eq!(
            World::from_json(&w.to_json()).unwrap().count(ObjectKind::Wall),
            MAX_WALLS
        );
    }

    #[test]
    fn place_and_limits() {
        let mut w = World::default();
        for i in 0..3 {
            w.edit(&EditOp::Place {
                kind: ObjectKind::Ball,
                x: i * 2,
                z: 2,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .unwrap();
        }
        assert!(w
            .edit(&EditOp::Place {
                kind: ObjectKind::Ball,
                x: 8,
                z: 2,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_err());
        w.edit(&EditOp::Place {
            kind: ObjectKind::HomePad,
            x: 15,
            z: 15,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap();
        for (x, z) in [(5, 15), (5, 5)] {
            w.edit(&EditOp::Place {
                kind: ObjectKind::HomePad,
                x,
                z,
                colour: Colour::Red,
                symbol: Symbol::Moon,
            })
            .unwrap();
        }
        assert!(w
            .edit(&EditOp::Place {
                kind: ObjectKind::HomePad,
                x: 10,
                z: 16,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .is_err());
        assert!(w
            .edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 20,
                z: 5,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_err());
        assert!(w
            .edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 5,
                z: -1,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_err());
        assert!(
            w.edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 0,
                z: 2,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_err(),
            "occupied"
        );
        assert!(
            w.edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 10,
                z: 10,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_err(),
            "brainling"
        );
        // The avatar is out of play (#145): things can go where it stands.
        assert!(
            w.edit(&EditOp::Place {
                kind: ObjectKind::Wall,
                x: 3,
                z: 17,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_ok(),
            "avatar"
        );
        // Home pad may sit under a character.
        let mut w2 = World::default();
        w2.edit(&EditOp::Place {
            kind: ObjectKind::HomePad,
            x: 10,
            z: 10,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap();
        // Ball next to the pad would overlap its 1.5 footprint.
        assert!(w2
            .edit(&EditOp::Place {
                kind: ObjectKind::Ball,
                x: 11,
                z: 10,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_err());
        // Wall next to the pad is fine.
        w2.edit(&EditOp::Place {
            kind: ObjectKind::Wall,
            x: 11,
            z: 11,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap();
        // Home pad at the arena edge would leave the arena.
        let mut w3 = World::default();
        assert!(w3
            .edit(&EditOp::Place {
                kind: ObjectKind::HomePad,
                x: 0,
                z: 5,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_err());
        for i in 0..5 {
            w3.edit(&EditOp::Place {
                kind: ObjectKind::Spooky,
                x: i,
                z: 0,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .unwrap();
        }
        assert!(w3
            .edit(&EditOp::Place {
                kind: ObjectKind::Spooky,
                x: 6,
                z: 0,
                colour: Colour::Red,
                symbol: Symbol::Star
            })
            .is_err());
        // The wall limit: two_hundred_walls_fit_and_the_next_is_refused.
    }

    #[test]
    fn remove_objects() {
        let mut w = world_with(&[(ObjectKind::Ball, 10, 11)]);
        assert!(w.edit(&EditOp::Remove { x: 1, z: 1 }).is_err());
        w.brainling.holding = Some(1);
        w.edit(&EditOp::Remove { x: 10, z: 11 }).unwrap();
        assert!(w.brainling.holding.is_none());
        let mut w = world_with(&[(ObjectKind::Wall, 1, 1), (ObjectKind::Ball, 5, 5)]);
        w.brainling.holding = Some(2);
        w.edit(&EditOp::Remove { x: 1, z: 1 }).unwrap();
        assert_eq!(w.brainling.holding, Some(2));
    }

    #[test]
    fn move_bodies() {
        let mut w = world_with(&[
            (ObjectKind::Wall, 5, 5),
            (ObjectKind::HomePad, 8, 8),
            (ObjectKind::Ball, 12, 12),
        ]);
        assert!(w.edit(&EditOp::MoveBrainling { x: 5.5, z: 5.5 }).is_err());
        assert!(
            w.edit(&EditOp::MoveBrainling { x: 3.0, z: 17.0 }).is_ok(),
            "the avatar is out of play"
        );
        w.edit(&EditOp::MoveBrainling { x: 10.0, z: 10.0 }).unwrap();
        assert!(w.edit(&EditOp::MoveBrainling { x: 12.5, z: 12.5 }).is_err());
        w.edit(&EditOp::MoveBrainling { x: 8.5, z: 8.5 }).unwrap();
        assert!((w.brainling.x - 8.5).abs() < 1e-6);
        assert!(w.edit(&EditOp::MoveAvatar { x: 8.5, z: 8.8 }).is_err());
        assert!(w.edit(&EditOp::MoveAvatar { x: -1.0, z: 8.8 }).is_err());
        w.edit(&EditOp::MoveAvatar { x: 1.0, z: 1.0 }).unwrap();
        assert!((w.avatar.z - 1.0).abs() < 1e-6);
        // Held ball is carried and ignored for the brainling's own placement.
        w.brainling.holding = Some(3);
        w.carry_held_ball();
        w.edit(&EditOp::MoveBrainling { x: 4.0, z: 4.0 }).unwrap();
        let ball = w.objects.iter().find(|o| o.id == 3).unwrap();
        assert!((ball.x - 4.5).abs() < 1e-5);
    }

    #[test]
    fn carry_with_missing_ball_is_noop() {
        let mut w = World::default();
        w.brainling.holding = Some(99);
        w.carry_held_ball();
        assert_eq!(w.objects.len(), 0);
    }

    #[test]
    fn blocked_checks() {
        let w = world_with(&[
            (ObjectKind::Wall, 5, 5),
            (ObjectKind::Spooky, 7, 7),
            (ObjectKind::Ball, 12, 12),
        ]);
        assert!(w.blocked(5.5, 5.5, BODY_RADIUS, Body::Brainling));
        assert!(w.blocked(7.5, 7.5, BODY_RADIUS, Body::Avatar));
        assert!(
            !w.blocked(12.5, 12.5, BODY_RADIUS, Body::Brainling),
            "balls are not solid"
        );
        assert!(w.blocked(0.1, 5.0, BODY_RADIUS, Body::Brainling));
        assert!(
            !w.blocked(3.0, 17.0, BODY_RADIUS, Body::Brainling),
            "the avatar never blocks"
        );
        assert!(w.blocked(10.0, 10.0, BODY_RADIUS, Body::Avatar));
        assert!(!w.blocked(15.0, 15.0, BODY_RADIUS, Body::Avatar));
    }

    #[test]
    fn ball_spots() {
        let w = world_with(&[(ObjectKind::Wall, 5, 5), (ObjectKind::Ball, 12, 12)]);
        assert!(!w.ball_spot_free(5.5, 5.5, 0));
        assert!(!w.ball_spot_free(12.6, 12.5, 0));
        assert!(w.ball_spot_free(12.6, 12.5, 2));
        assert!(!w.ball_spot_free(0.1, 12.5, 0));
        assert!(w.ball_spot_free(3.0, 17.0, 0), "the avatar is out of play");
        assert!(w.ball_spot_free(15.0, 15.0, 0));
    }

    #[test]
    fn ball_on_home_detection() {
        let mut w = world_with(&[(ObjectKind::Ball, 2, 2)]);
        assert!(!w.ball_on_home());
        w.edit(&EditOp::Place {
            kind: ObjectKind::HomePad,
            x: 15,
            z: 15,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap();
        assert!(!w.ball_on_home());
        w.objects[0].x = 15.9;
        w.objects[0].z = 15.2;
        assert!(w.ball_on_home());
        w.brainling.holding = Some(1);
        assert!(!w.ball_on_home());
        w.brainling.holding = None;
        w.objects[0].z = 17.0;
        assert!(!w.ball_on_home());
    }

    #[test]
    fn rays_hit_things() {
        let w = world_with(&[
            (ObjectKind::Wall, 13, 10),
            (ObjectKind::Spooky, 10, 13),
            (ObjectKind::HomePad, 6, 10),
            (ObjectKind::Ball, 10, 6),
        ]);
        let (bx, bz) = (w.brainling.x, w.brainling.z);
        let half_pi = std::f32::consts::FRAC_PI_2;
        let (c, d) = w.cast(bx, bz, 0.0, 10.0, Body::Brainling);
        assert_eq!(c, HitClass::Wall);
        assert!((d - 3.0).abs() < 1e-4);
        let (c, d) = w.cast(bx, bz, half_pi, 10.0, Body::Brainling);
        assert_eq!(c, HitClass::Spooky);
        assert!((d - 3.0).abs() < 1e-4);
        let (c, d) = w.cast(bx, bz, std::f32::consts::PI, 10.0, Body::Brainling);
        assert_eq!(c, HitClass::HomePad);
        assert!((d - 2.75).abs() < 1e-4);
        let (c, d) = w.cast(bx + 0.5, bz, -half_pi, 10.0, Body::Brainling);
        assert_eq!(c, HitClass::Ball);
        assert!((d - 3.2).abs() < 1e-4);
        let (c, d) = w.cast(bx + 0.5, bz, -half_pi, 2.0, Body::Brainling);
        assert_eq!(c, HitClass::None);
        assert!((d - 2.0).abs() < 1e-6);
        // Held ball is invisible.
        let mut held = w.clone();
        held.brainling.holding = Some(4);
        let (c, _) = held.cast(bx + 0.5, bz, -half_pi, 10.0, Body::Brainling);
        assert_eq!(c, HitClass::Wall);
    }

    #[test]
    fn rays_never_see_the_avatar_but_see_the_boundary() {
        let mut w = World::default();
        w.avatar.x = 10.0;
        w.avatar.z = 15.0;
        let half_pi = std::f32::consts::FRAC_PI_2;
        // The Brainling looks straight through where the avatar stands, to the arena edge.
        let (c, _) = w.cast(10.0, 10.0, half_pi, 10.0, Body::Brainling);
        assert_eq!(c, HitClass::Wall);
        let (c, _) = w.cast(10.0, 15.0, half_pi, 10.0, Body::Avatar);
        assert_eq!(c, HitClass::Wall);
        let (c, d) = w.cast(1.0, 1.0, std::f32::consts::PI * 1.25, 10.0, Body::Avatar);
        assert_eq!(c, HitClass::Wall);
        assert!((d - std::f32::consts::SQRT_2).abs() < 1e-4);
    }

    #[test]
    fn ray_primitives_edge_cases() {
        // Origin inside the pad is ignored.
        assert!(ray_rect(0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0).is_none());
        // Parallel ray outside the slab misses.
        assert!(ray_rect(0.0, 5.0, 1.0, 0.0, 3.0, 0.0, 1.0).is_none());
        // Parallel ray inside the slab hits.
        assert!(ray_rect(0.0, 0.5, 1.0, 0.0, 3.0, 0.0, 1.0).is_some());
        // Box behind the ray.
        assert!(ray_rect(5.0, 0.0, 1.0, 0.0, 3.0, 0.0, 1.0).is_none());
        // Diagonal miss.
        assert!(ray_rect(0.0, 0.0, 0.0, 1.0, 3.0, 3.0, 0.5).is_none());
        assert!(ray_rect(0.0, 0.0, 0.6, 0.8, 3.0, 0.0, 0.5).is_none());
        // Circle: inside, miss, behind.
        assert!(ray_circle(0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0).is_none());
        assert!(ray_circle(0.0, 0.0, 1.0, 0.0, 3.0, 3.0, 1.0).is_none());
        assert!(ray_circle(5.0, 0.0, 1.0, 0.0, 3.0, 0.0, 1.0).is_none());
        assert!(boundary_distance(5.0, 5.0, 0.0, 0.0).is_infinite());
    }

    #[test]
    fn json_roundtrip_and_validation() {
        let w = world_with(&[(ObjectKind::Wall, 1, 1), (ObjectKind::Ball, 4, 4)]);
        let json = w.to_json();
        assert_eq!(World::from_json(&json).unwrap(), w);
        assert!(World::from_json("{").is_err());

        let mut bad = w.clone();
        bad.objects.push(Object {
            id: 9,
            kind: ObjectKind::HomePad,
            x: 2.5,
            z: 2.5,
            ..Default::default()
        });
        for (id, x) in [(10, 6.5), (11, 12.5), (12, 16.5)] {
            bad.objects.push(Object {
                id,
                kind: ObjectKind::HomePad,
                x,
                z: 6.5,
                ..Default::default()
            });
        }
        bad.next_id = 13;
        assert!(World::from_json(&bad.to_json()).unwrap_err().contains("too many"));

        let mut bad = w.clone();
        bad.objects[0].x = 25.0;
        assert!(bad.validate().unwrap_err().contains("outside"));

        let mut bad = w.clone();
        bad.next_id = 1;
        assert!(bad.validate().unwrap_err().contains("next_id"));

        let mut bad = w.clone();
        bad.brainling.x = -5.0;
        assert!(bad.validate().unwrap_err().contains("brainling"));
        let mut bad = w.clone();
        bad.brainling.heading = f32::NAN;
        assert!(bad.validate().is_err());

        let mut bad = w.clone();
        bad.avatar.z = 50.0;
        assert!(bad.validate().unwrap_err().contains("avatar"));
        let mut bad = w.clone();
        bad.avatar.heading = f32::INFINITY;
        assert!(bad.validate().is_err());

        let mut bad = w.clone();
        bad.brainling.holding = Some(1);
        assert!(bad.validate().unwrap_err().contains("unknown ball"));
        let mut ok = w.clone();
        ok.brainling.holding = Some(2);
        assert!(ok.validate().is_ok());

        // Carrying a ball at the edge: the held ball pokes out but the world is still valid.
        let mut edge = w.clone();
        edge.brainling.x = 19.5;
        edge.brainling.heading = 0.0;
        edge.brainling.holding = Some(2);
        edge.carry_held_ball();
        assert!(edge.objects[1].x + BALL_RADIUS > ARENA_SIZE);
        assert_eq!(World::from_json(&edge.to_json()).unwrap(), edge);
        edge.brainling.holding = None; // the same ball loose outside the arena is rejected
        assert!(edge.validate().unwrap_err().contains("outside"));
    }

    #[test]
    fn edit_ops_parse_from_json() {
        let op: EditOp = serde_json::from_str(r#"{"op":"place","kind":"home_pad","x":3,"z":4}"#).unwrap();
        assert_eq!(
            op,
            EditOp::Place {
                kind: ObjectKind::HomePad,
                x: 3,
                z: 4,
                colour: Colour::Red,
                symbol: Symbol::Star
            }
        );
        let op: EditOp = serde_json::from_str(r#"{"op":"move_avatar","x":3.5,"z":4}"#).unwrap();
        assert_eq!(op, EditOp::MoveAvatar { x: 3.5, z: 4.0 });
    }

    #[test]
    fn shuffle_moves_movables_but_not_walls() {
        let base = world_with(&[
            (ObjectKind::Wall, 2, 2),
            (ObjectKind::Ball, 5, 5),
            (ObjectKind::Spooky, 14, 4),
            (ObjectKind::HomePad, 15, 15),
        ]);
        let mut w = base.clone();
        let mut rng = Pcg32::new(5);
        w.shuffle(&mut rng);
        assert_eq!(w.objects[0], base.objects[0]);
        for (a, b) in w.objects.iter().zip(&base.objects).skip(1) {
            assert!((a.x - b.x).abs() <= SHUFFLE_OFFSET && (a.z - b.z).abs() <= SHUFFLE_OFFSET);
            assert_ne!((a.x, a.z), (b.x, b.z));
        }
        assert!((w.brainling.heading - base.brainling.heading).abs() <= SHUFFLE_HEADING);
        assert_eq!(w.avatar, base.avatar, "the avatar is out of play: it isn't shuffled");
        w.validate().unwrap();
    }

    #[test]
    fn shuffle_keeps_boxed_in_objects_and_held_ball() {
        // Ball and both bodies boxed in by walls: no valid spot within 50 attempts.
        let mut w = World::default();
        w.brainling.x = 10.5;
        w.brainling.z = 10.5;
        w.avatar.x = 4.5;
        w.avatar.z = 4.5;
        for (cx, cz) in [(4, 4), (10, 10)] {
            for dx in -2..=2 {
                for dz in -2..=2 {
                    if (dx, dz) != (0, 0) {
                        w.objects.push(Object {
                            id: w.next_id,
                            kind: ObjectKind::Wall,
                            x: (cx + dx) as f32 + 0.5,
                            z: (cz + dz) as f32 + 0.5,
                            ..Default::default()
                        });
                        w.next_id += 1;
                    }
                }
            }
        }
        w.objects.push(Object {
            id: w.next_id,
            kind: ObjectKind::Ball,
            x: 10.5,
            z: 10.5,
            ..Default::default()
        });
        w.brainling.holding = Some(w.next_id);
        w.next_id += 1;
        let before = w.clone();
        w.shuffle(&mut Pcg32::new(1));
        assert_eq!((w.avatar.x, w.avatar.z), (before.avatar.x, before.avatar.z));
        assert_eq!((w.brainling.x, w.brainling.z), (before.brainling.x, before.brainling.z));
        let (hx, hz) = w.brainling.hands();
        let ball = w.objects.last().unwrap();
        assert!((ball.x - hx).abs() < 1e-6 && (ball.z - hz).abs() < 1e-6);
    }

    #[test]
    fn shuffle_rejects_bad_object_spots() {
        // A spooky block surrounded by walls cannot move.
        let mut w = World::default();
        for dx in -2..=2 {
            for dz in -2..=2 {
                let kind = if (dx, dz) == (0, 0) {
                    ObjectKind::Spooky
                } else {
                    ObjectKind::Wall
                };
                w.objects.push(Object {
                    id: w.next_id,
                    kind,
                    x: (15 + dx) as f32 + 0.5,
                    z: (5 + dz) as f32 + 0.5,
                    ..Default::default()
                });
                w.next_id += 1;
            }
        }
        // A ball at the edge next to the brainling: candidates often leave the arena or hit a body.
        w.brainling.x = 0.5;
        w.brainling.z = 1.0;
        w.objects.push(Object {
            id: w.next_id,
            kind: ObjectKind::Ball,
            x: 0.4,
            z: 0.4,
            ..Default::default()
        });
        w.next_id += 1;
        let spooky = w.objects.iter().find(|o| o.kind == ObjectKind::Spooky).unwrap().clone();
        w.shuffle(&mut Pcg32::new(2));
        let after = w.objects.iter().find(|o| o.kind == ObjectKind::Spooky).unwrap();
        assert_eq!(after, &spooky);
        // Home pad may land under a character.
        let mut pad = World::default();
        pad.objects.push(Object {
            id: 1,
            kind: ObjectKind::HomePad,
            x: 10.0,
            z: 10.0,
            ..Default::default()
        });
        pad.next_id = 2;
        assert!(pad.object_spot_ok(&pad.objects[0].clone()));
    }

    #[test]
    fn shuffle_never_hides_the_pad_under_a_wall() {
        // A row of walls just above the pad, as in the playtest screenshot.
        for seed in 0..200 {
            let mut w = World::default();
            w.edit(&EditOp::Place {
                kind: ObjectKind::HomePad,
                x: 12,
                z: 6,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .unwrap();
            for x in 9..16 {
                w.edit(&EditOp::Place {
                    kind: ObjectKind::Wall,
                    x,
                    z: 7,
                    colour: Colour::Red,
                    symbol: Symbol::Star,
                })
                .unwrap();
            }
            w.shuffle(&mut Pcg32::new(seed));
            let pad = w.home_pad().unwrap().clone();
            assert!(
                !w.objects
                    .iter()
                    .filter(|o| o.kind == ObjectKind::Wall)
                    .any(|o| conflicts(&pad, o)),
                "seed {seed}: pad at ({}, {}) under a wall",
                pad.x,
                pad.z
            );
        }
    }

    #[test]
    fn conflict_rules() {
        let pad = Object {
            id: 1,
            kind: ObjectKind::HomePad,
            x: 5.0,
            z: 5.0,
            ..Default::default()
        };
        let wall = Object {
            id: 2,
            kind: ObjectKind::Wall,
            x: 5.0,
            z: 5.0,
            ..Default::default()
        };
        let ball = Object {
            id: 3,
            kind: ObjectKind::Ball,
            x: 5.0,
            z: 5.0,
            ..Default::default()
        };
        // A block over the pad's center conflicts in either order.
        assert!(conflicts(&pad, &wall));
        assert!(conflicts(&wall, &pad));
        // A block in the neighbouring cell only covers the pad's rim: allowed.
        let beside = Object { x: 6.0, ..wall.clone() };
        assert!(!conflicts(&pad, &beside));
        assert!(!conflicts(&beside, &pad));
        // Slid 0.6 toward the center it covers the core.
        let over = Object { x: 5.9, ..wall.clone() };
        assert!(conflicts(&pad, &over));
        assert!(conflicts(&pad, &ball));
        assert!(conflicts(&ball, &pad));
        assert!(conflicts(&pad, &pad));
        assert!(conflicts(&wall, &ball));
        assert_eq!(limit(ObjectKind::Spooky), MAX_SPOOKY);
    }

    #[test]
    fn properties_round_trip_and_old_worlds_load() {
        let old = r#"{"objects":[{"id":1,"kind":"ball","x":5.5,"z":5.5},{"id":2,"kind":"home_pad","x":9.5,"z":9.5},{"id":3,"kind":"wall","x":1.5,"z":1.5}],"brainling":{"x":15.0,"z":15.0,"heading":0.0,"holding":null,"last_action":"wait"},"avatar":{"x":3.0,"z":17.0,"heading":0.0},"next_id":4}"#;
        let w = World::from_json(old).unwrap();
        assert_eq!(w.objects[0].colour, Colour::Red);
        assert_eq!(w.objects[1].symbol, Symbol::Star);
        assert_eq!(w.objects[2].behaviour, Behaviour::Stationary);
        // Default properties stay out of the JSON, so old worlds serialize as before.
        assert!(
            !w.to_json().contains("colour") && !w.to_json().contains("symbol") && !w.to_json().contains("behaviour")
        );

        let mut w = w;
        w.objects[0].colour = Colour::Blue;
        w.objects[1].symbol = Symbol::Moon;
        let json = w.to_json();
        assert!(json.contains(r#""colour":"blue""#) && json.contains(r#""symbol":"moon""#));
        assert_eq!(World::from_json(&json).unwrap(), w);

        let mut bad = w.clone();
        bad.objects[2].colour = Colour::Green;
        assert!(bad.validate().unwrap_err().contains("not a ball"));
        let mut bad = w.clone();
        bad.objects[0].symbol = Symbol::Sun;
        assert!(bad.validate().unwrap_err().contains("not a drop point"));
        assert!(World::from_json(&json.replace("blue", "purple")).is_err());
    }

    #[test]
    fn place_and_restyle_set_properties() {
        let mut w = World::default();
        for (kind, x, colour, symbol) in [
            (ObjectKind::Ball, 2, Colour::Yellow, Symbol::Heart),
            (ObjectKind::HomePad, 6, Colour::Green, Symbol::Heart),
            (ObjectKind::Wall, 14, Colour::Blue, Symbol::Sun),
        ] {
            w.edit(&EditOp::Place {
                kind,
                x,
                z: 2,
                colour,
                symbol,
            })
            .unwrap();
        }
        // Only a ball keeps its colour and only a pad its symbol.
        assert_eq!(
            (w.objects[0].colour, w.objects[0].symbol),
            (Colour::Yellow, Symbol::Star)
        );
        assert_eq!((w.objects[1].colour, w.objects[1].symbol), (Colour::Red, Symbol::Heart));
        assert_eq!((w.objects[2].colour, w.objects[2].symbol), (Colour::Red, Symbol::Star));
        w.validate().unwrap();

        let restyle = |x, colour, symbol| EditOp::Restyle {
            x,
            z: 2,
            colour,
            symbol,
        };
        w.edit(&restyle(2, Some(Colour::Blue), None)).unwrap();
        w.edit(&restyle(6, None, Some(Symbol::Sun))).unwrap();
        assert_eq!((w.objects[0].colour, w.objects[1].symbol), (Colour::Blue, Symbol::Sun));
        for bad in [
            restyle(2, None, Some(Symbol::Moon)),
            restyle(6, Some(Colour::Red), None),
            restyle(2, Some(Colour::Red), Some(Symbol::Moon)),
            restyle(2, None, None),
            restyle(14, Some(Colour::Red), None),
        ] {
            assert!(w.edit(&bad).unwrap_err().contains("only a ball"));
        }
        assert!(w
            .edit(&restyle(10, Some(Colour::Red), None))
            .unwrap_err()
            .contains("nothing"));

        let op: EditOp = serde_json::from_str(r#"{"op":"place","kind":"ball","x":1,"z":1}"#).unwrap();
        assert!(matches!(
            op,
            EditOp::Place {
                colour: Colour::Red,
                symbol: Symbol::Star,
                ..
            }
        ));
        let op: EditOp = serde_json::from_str(r#"{"op":"restyle","x":1,"z":1,"colour":"green"}"#).unwrap();
        assert!(matches!(
            op,
            EditOp::Restyle {
                colour: Some(Colour::Green),
                symbol: None,
                ..
            }
        ));
    }

    #[test]
    fn any_drop_point_counts() {
        let mut w = World::default();
        for x in [3, 9] {
            w.edit(&EditOp::Place {
                kind: ObjectKind::HomePad,
                x,
                z: 3,
                colour: Colour::Red,
                symbol: Symbol::Moon,
            })
            .unwrap();
        }
        assert_eq!(w.pad_at(9.9, 3.1).map(|p| p.x), Some(9.5));
        assert!(w.pad_at(6.5, 3.5).is_none());
        w.edit(&EditOp::Place {
            kind: ObjectKind::Ball,
            x: 14,
            z: 14,
            colour: Colour::Blue,
            symbol: Symbol::Star,
        })
        .unwrap();
        assert!(!w.ball_on_home());
        w.objects[2].x = 9.2;
        w.objects[2].z = 3.6;
        assert!(w.ball_on_home());
    }

    #[test]
    fn doors_block_until_opened() {
        let mut w = World::default(); // Brainling at (10, 10)
        w.edit(&EditOp::Place {
            kind: ObjectKind::Door,
            x: 12,
            z: 9,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap();
        let id = w.objects[0].id;
        assert!(!w.objects[0].open);
        // Closed: solid, and rays see a door.
        assert!(w.blocked(12.5, 9.5, BODY_RADIUS, Body::Brainling));
        let (class, d) = w.cast(10.0, 9.5, 0.0, 8.0, Body::Brainling);
        assert_eq!(class, HitClass::Door);
        assert_eq!(w.cast_object(10.0, 9.5, 0.0, 8.0, Body::Brainling).2, Some(id));
        assert!((d - 2.0).abs() < 1e-4);
        assert!(!w.ball_spot_free(12.5, 9.5, 0));
        assert!(crate::course::blocked_cells(&w)[12][9]);
        // Opened: passable and invisible.
        assert!(w.open_door(id));
        assert!(!w.open_door(id), "already open");
        assert!(!w.open_door(999), "no such door");
        assert!(!w.blocked(12.5, 9.5, BODY_RADIUS, Body::Brainling));
        assert_eq!(w.cast(10.0, 9.5, 0.0, 8.0, Body::Brainling).0, HitClass::None);
        assert!(!crate::course::blocked_cells(&w)[12][9]);
        // Open state round-trips; a closed door stays out of the JSON.
        let json = w.to_json();
        assert!(json.contains(r#""kind":"door""#) && json.contains(r#""open":true"#));
        assert_eq!(World::from_json(&json).unwrap(), w);
        assert!(!World::default().to_json().contains("open"));
        // Only doors can be open, and only a door opens.
        let mut bad = w.clone();
        bad.edit(&EditOp::Place {
            kind: ObjectKind::Wall,
            x: 2,
            z: 2,
            colour: Colour::Red,
            symbol: Symbol::Star,
        })
        .unwrap();
        let wall = bad.objects[1].id;
        assert!(!bad.open_door(wall));
        bad.objects[1].open = true;
        assert!(bad.validate().unwrap_err().contains("not a door"));
        assert!(bad.objects[1].solid(), "a wall never opens");
    }

    #[test]
    fn doors_have_a_limit_and_never_shuffle() {
        let mut w = World::default();
        for x in 0..MAX_DOORS {
            w.edit(&EditOp::Place {
                kind: ObjectKind::Door,
                x: i32::try_from(x).unwrap() * 2,
                z: 1,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .unwrap();
        }
        assert!(w
            .edit(&EditOp::Place {
                kind: ObjectKind::Door,
                x: 1,
                z: 5,
                colour: Colour::Red,
                symbol: Symbol::Star,
            })
            .unwrap_err()
            .contains("limit"));
        let before = w.objects.clone();
        w.shuffle(&mut Pcg32::new(7));
        assert_eq!(w.objects, before);
        let mut too_many = w.clone();
        too_many.objects.push(Object {
            id: too_many.next_id,
            kind: ObjectKind::Door,
            x: 15.5,
            z: 15.5,
            ..Default::default()
        });
        too_many.next_id += 1;
        assert!(too_many.validate().unwrap_err().contains("too many"));
    }
}
