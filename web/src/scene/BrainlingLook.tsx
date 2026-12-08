import type { Group } from 'three';
import type { Look } from '../storage/brainlingFile';

type V3 = [number, number, number];

/** A body part: its size and where its center sits. */
export interface Part {
  size: V3;
  at: V3;
}

/** Each body shape's body and head (#206). "round" is the Brainling everyone had before. */
export const BODY_SHAPES: Record<Look['body'], { body: Part; head: Part }> = {
  round: {
    body: { size: [0.7, 0.45, 0.7], at: [0, 0.35, 0] },
    head: { size: [0.55, 0.4, 0.6], at: [0.05, 0.75, 0] },
  },
  tall: {
    body: { size: [0.55, 0.62, 0.55], at: [0, 0.43, 0] },
    head: { size: [0.5, 0.42, 0.55], at: [0.05, 0.95, 0] },
  },
  chunky: {
    body: { size: [0.86, 0.4, 0.86], at: [0, 0.32, 0] },
    head: { size: [0.62, 0.36, 0.72], at: [0.05, 0.68, 0] },
  },
};

/** Where the four stubby legs go under a body. */
export function legSpots(body: Part): [number, number][] {
  const x = body.size[0] / 2 - 0.17;
  const z = body.size[2] / 2 - 0.15;
  return [
    [-x, -z],
    [-x, z],
    [x, -z],
    [x, z],
  ];
}

/** Where the eyes sit on a head (the face looks along +x). */
export function eyeSpot(head: Part): V3 {
  return [head.at[0] + head.size[0] / 2 + 0.005, head.at[1] + 0.05, 0];
}

const FACE: V3 = [0, Math.PI / 2, 0];
const DARK = '#111';

/** A closed, smiling eye: "^". */
function Smile() {
  return (
    <mesh rotation={FACE}>
      <ringGeometry args={[0.06, 0.095, 20, 1, 0, Math.PI]} />
      <meshBasicMaterial color={DARK} />
    </mesh>
  );
}

/** One open eye; `lid` (the body colour) covers its top half when sleepy. */
function OpenEye({ lid, onPupil }: { lid: string | null; onPupil: (g: Group | null) => void }) {
  return (
    <>
      <mesh rotation={FACE}>
        <circleGeometry args={[0.12, 20]} />
        <meshBasicMaterial color="white" />
      </mesh>
      <group ref={onPupil}>
        <mesh rotation={FACE} position={[0.005, lid ? -0.03 : 0, 0]}>
          <circleGeometry args={[lid ? 0.045 : 0.055, 16]} />
          <meshBasicMaterial color={DARK} />
        </mesh>
      </group>
      {lid && (
        <mesh rotation={FACE} position={[0.01, 0, 0]} name="lid">
          <circleGeometry args={[0.125, 20, 0, Math.PI]} />
          <meshBasicMaterial color={lid} />
        </mesh>
      )}
    </>
  );
}

/** The two eyes in a style; pupils (for looking around) are handed to `onPupil`. */
export function Eyes({
  style,
  colour,
  spacing,
  onPupil,
}: {
  style: Look['eyes'];
  colour: string;
  spacing: number;
  onPupil: (i: number, g: Group | null) => void;
}) {
  return (
    <>
      {[-spacing, spacing].map((ez, i) => {
        const smiling = style === 'happy' || (style === 'wink' && i === 1);
        return (
          <group key={ez} position={[0, 0, ez]} name={smiling ? 'smile' : 'eye'}>
            {smiling ? (
              <Smile />
            ) : (
              <OpenEye
                lid={style === 'sleepy' ? colour : null}
                onPupil={(g) => {
                  onPupil(i, g);
                }}
              />
            )}
          </group>
        );
      })}
    </>
  );
}

const GOLD = '#ffd23f';
/** Hats are drawn a bit bigger than life, so they read from the game camera. */
const HAT_SCALE = 1.4;

/** A hat on top of the head (`top` is the head's top, `front` its front face). */
export function Hat({ kind, top, front }: { kind: Look['hat']; top: number; front: number }) {
  switch (kind) {
    case 'none':
      return null;
    case 'crown':
      return (
        <group position={[0.05, top, 0]} scale={HAT_SCALE} name="hat-crown">
          <mesh position={[0, 0.05, 0]} castShadow>
            <cylinderGeometry args={[0.17, 0.19, 0.1, 6]} />
            <meshStandardMaterial color={GOLD} metalness={0.5} roughness={0.3} />
          </mesh>
          {[0, 1, 2, 3, 4].map((k) => {
            const a = (k / 5) * Math.PI * 2;
            return (
              <mesh key={k} position={[Math.cos(a) * 0.15, 0.14, Math.sin(a) * 0.15]}>
                <coneGeometry args={[0.04, 0.09, 8]} />
                <meshStandardMaterial color={GOLD} metalness={0.5} roughness={0.3} />
              </mesh>
            );
          })}
        </group>
      );
    case 'cap':
      return (
        <group position={[0.05, top, 0]} scale={HAT_SCALE} name="hat-cap">
          <mesh castShadow scale={[1, 0.55, 1]}>
            <sphereGeometry args={[0.19, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshStandardMaterial color="#ef4444" roughness={0.6} />
          </mesh>
          <mesh position={[(front - 0.05) / HAT_SCALE + 0.06, 0.01, 0]}>
            <boxGeometry args={[0.14, 0.02, 0.26]} />
            <meshStandardMaterial color="#ef4444" roughness={0.6} />
          </mesh>
        </group>
      );
    case 'bow':
      return (
        <group position={[0.05, top + 0.04, 0]} scale={HAT_SCALE} name="hat-bow">
          <mesh>
            <sphereGeometry args={[0.07, 12, 8]} />
            <meshStandardMaterial color="#f472b6" roughness={0.5} />
          </mesh>
          {[1, -1].map((side) => (
            <mesh key={side} position={[0, 0, side * 0.14]} rotation={[(side * Math.PI) / 2, 0, 0]}>
              <coneGeometry args={[0.12, 0.22, 12]} />
              <meshStandardMaterial color="#f472b6" roughness={0.5} />
            </mesh>
          ))}
        </group>
      );
    case 'party':
      return (
        <group position={[0.05, top, 0]} scale={HAT_SCALE} name="hat-party">
          <mesh position={[0, 0.16, 0]} castShadow>
            <coneGeometry args={[0.13, 0.32, 16]} />
            <meshStandardMaterial color="#a855f7" roughness={0.5} />
          </mesh>
          <mesh position={[0, 0.34, 0]}>
            <sphereGeometry args={[0.05, 12, 8]} />
            <meshStandardMaterial color={GOLD} roughness={0.4} />
          </mesh>
        </group>
      );
    case 'antenna':
      return (
        <group position={[0.05, top, 0]} scale={HAT_SCALE} name="hat-antenna">
          <mesh position={[0, 0.12, 0]}>
            <cylinderGeometry args={[0.015, 0.015, 0.25, 8]} />
            <meshStandardMaterial color="#334155" />
          </mesh>
          <mesh position={[0, 0.27, 0]}>
            <sphereGeometry args={[0.06, 12, 8]} />
            <meshStandardMaterial color="#facc15" emissive="#facc15" emissiveIntensity={0.6} />
          </mesh>
        </group>
      );
  }
}
