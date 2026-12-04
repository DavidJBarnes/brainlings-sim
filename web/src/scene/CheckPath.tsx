import { useMemo } from 'react';
import { checkCourse, warningCells } from '../state/courseCheck';
import { toThree } from './coords';
import { useUi } from './GameContext';

/** The course check's way around a leaky door, as orange squares on the floor: while the check's
 *  messages are open in Build, or while reviewing a goal that has the problem. */
export function CheckPath() {
  const world = useUi((s) => s.world);
  const review = useUi((s) => s.goalReview);
  const open = useUi((s) => s.checkOpen && s.mode === 'build');
  const cells = useMemo(() => {
    if (review?.goal) return warningCells(checkCourse(world, review.goal));
    if (open && world.goal) return warningCells(checkCourse(world));
    return [];
  }, [world, review, open]);
  return (
    <group name="check-path">
      {cells.map(([cx, cz], i) => {
        const [x, z] = toThree(cx + 0.5, cz + 0.5);
        return (
          <mesh key={i} position={[x, 0.03, z]} rotation-x={-Math.PI / 2}>
            <planeGeometry args={[0.8, 0.8]} />
            <meshBasicMaterial color="#ff8a00" transparent opacity={0.6} />
          </mesh>
        );
      })}
    </group>
  );
}
