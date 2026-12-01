import { z } from 'zod';

/** Placeable object kinds, matching the Rust `ObjectKind` JSON names. */
export const ObjectKindSchema = z.enum(['wall', 'ball', 'home_pad', 'spooky', 'door']);
/** A placeable object kind. */
export type ObjectKind = z.infer<typeof ObjectKindSchema>;

/** Ball colours, matching the Rust `Colour` JSON names. */
export const ColourSchema = z.enum(['red', 'blue', 'green', 'yellow']);
/** A ball colour. */
export type Colour = z.infer<typeof ColourSchema>;

/** Drop-point symbols, matching the Rust `Symbol` JSON names. */
export const PadSymbolSchema = z.enum(['star', 'moon', 'heart', 'sun']);
/** A drop-point symbol. */
export type PadSymbol = z.infer<typeof PadSymbolSchema>;

/** Schema for one placed object. */
export const WorldObjectSchema = z.object({
  id: z.number().int(),
  kind: ObjectKindSchema,
  x: z.number(),
  z: z.number(),
  /** Ball colour (the sim leaves out the default). */
  colour: ColourSchema.default('red'),
  /** Drop-point symbol (the sim leaves out the default). */
  symbol: PadSymbolSchema.default('star'),
  /** Whether a door is open (the sim leaves out `false`). */
  open: z.boolean().default(false),
});
/** One placed object (center position in sim units). */
export type WorldObject = z.infer<typeof WorldObjectSchema>;

/** A goal condition: a ball of a colour resting on a home pad with a symbol. */
export const ConditionSchema = z.object({
  type: z.literal('ball_on_pad'),
  colour: ColourSchema,
  symbol: PadSymbolSchema,
});
/** A goal condition. */
export type Condition = z.infer<typeof ConditionSchema>;

/** What a goal rule does when it fires. */
export const EffectSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('open_door'), door: z.number().int() }),
  z.object({ type: z.literal('complete') }),
]);
/** A goal effect. */
export type Effect = z.infer<typeof EffectSchema>;

/** One goal rule: when every condition holds, the effect happens. */
export const RuleSchema = z.object({ when: z.array(ConditionSchema), then: EffectSchema });
/** A goal rule. */
export type Rule = z.infer<typeof RuleSchema>;

/** A course goal: rules that fire in order, the last completing the course (Rust `Goal`). */
export const GoalSchema = z.object({ rules: z.array(RuleSchema) });
/** A course goal. */
export type Goal = z.infer<typeof GoalSchema>;

/** Parses a goal from JSON. */
export function parseGoal(json: string): Goal {
  return GoalSchema.parse(JSON.parse(json));
}

/** Schema for the full world JSON produced by `Session.world_json()`. */
export const WorldSchema = z.object({
  objects: z.array(WorldObjectSchema),
  brainling: z.object({
    x: z.number(),
    z: z.number(),
    heading: z.number(),
    holding: z.number().int().nullable(),
    last_action: z.string(),
  }),
  avatar: z.object({ x: z.number(), z: z.number(), heading: z.number() }),
  next_id: z.number().int(),
  /** The course goal; absent means the default fetch goal. */
  goal: GoalSchema.optional(),
  /** How many goal rules have fired. */
  progress: z.number().int().default(0),
});
/** The full world state. */
export type World = z.infer<typeof WorldSchema>;

/** App modes in the order of the mode bar. */
export type Mode = 'build' | 'teach' | 'practice' | 'try';

/** Numeric mode codes understood by `Session.step` (Practice idles like Build in the arena). */
export const MODE_CODE: Record<Mode, number> = { build: 0, teach: 1, practice: 0, try: 2 };

/** Action indices, in network output order. */
export const Action = { Forward: 0, TurnLeft: 1, TurnRight: 2, Grab: 3, Drop: 4, Wait: 5 } as const;
/** An action index. */
export type ActionIndex = (typeof Action)[keyof typeof Action];

/** Dataset sample kinds understood by `dataset_append`. */
export const SampleKind = { Demo: 0, Correction: 1, GoodJob: 2 } as const;

/** A 2D pose in sim units. */
export interface Pose {
  /** Center x. */
  x: number;
  /** Center z. */
  z: number;
  /** Heading in radians. */
  heading: number;
}

/** Everything the renderer needs from one tick. */
export interface Frame {
  /** Brainling pose. */
  brainling: Pose;
  /** Avatar pose. */
  avatar: Pose;
  /** Balls by id. */
  balls: { id: number; x: number; z: number }[];
  /** Held ball id, if any. */
  holding: number | null;
  /** Per-ray saliency in [0, 1]. */
  saliency: number[];
  /** Nose saliency in [0, 1], on the same scale as the rays. */
  sense: number[];
  /** Where the nose points: the nearest thing the current goal step needs (null when nothing). */
  nose: { x: number; z: number } | null;
  /** Per-ray hit distances. */
  rays: number[];
  /** Executed action index. */
  action: number;
}

/** Number of sensor rays. */
export const NUM_RAYS = 32;
/** Ray range in sim units. */
export const RAY_RANGE = 10;
/** Arena size in sim units. */
export const ARENA = 20;

/** Parses world JSON text into a validated world. */
export function parseWorld(json: string): World {
  return WorldSchema.parse(JSON.parse(json));
}

/** Builds a still frame (no rays) from a world, used before the first tick. */
export function frameFromWorld(world: World): Frame {
  return {
    brainling: { x: world.brainling.x, z: world.brainling.z, heading: world.brainling.heading },
    avatar: { ...world.avatar },
    balls: world.objects.filter((o) => o.kind === 'ball').map((o) => ({ id: o.id, x: o.x, z: o.z })),
    holding: world.brainling.holding,
    saliency: new Array<number>(NUM_RAYS).fill(0),
    sense: [0],
    nose: null,
    rays: new Array<number>(NUM_RAYS).fill(RAY_RANGE),
    action: Action.Wait,
  };
}
