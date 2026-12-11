import type { WallSegment } from '../types/room';

export interface WallSnapOptions {
  /** Половината от дълбочината на мебелта (от центъра Y-ос до гърба в локална координата -Z) */
  backOffsetM: number;
  /** Половината от ширината на мебелта (от центъра Y-ос до левия/десния край по X) */
  halfWidthM: number;
  /** Ако кухнята е Г-образна: посока на крилото ('left' или 'right') */
  lWingSide?: 'left' | 'right' | null;
  /** Дължина на Г-крилото (за по-широк обхват при ъглов снап) */
  lWingLengthM?: number;
  /** Разстояние на задействане на магнита (по подразбиране 0.34 м) */
  snapDistanceM?: number;
}

export interface WallDistanceGuide {
  start: [number, number];
  end: [number, number];
  distanceM: number;
  snapped: boolean;
}

export interface WallSnapResult {
  position: [number, number, number];
  rotationY: number;
  snapped: boolean;
  cornerSnapped: boolean;
  guides: WallDistanceGuide[];
}

interface WallFaceCandidate {
  wall: WallSegment;
  ux: number;
  uz: number;
  len: number;
  nx: number;
  nz: number;
  faceStartX: number;
  faceStartZ: number;
  perpDist: number;
  proj: number;
  targetRotY: number;
}

/**
 * Намира разстоянието от точка по посока (dirX, dirZ) до най-близката стена в стаята.
 */
function raycastToNearestWall(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  walls: WallSegment[],
  maxDistM = 8.0
): { hitX: number; hitZ: number; dist: number } | null {
  let bestDist = maxDistM;
  let bestHit: { hitX: number; hitZ: number; dist: number } | null = null;

  for (const wall of walls) {
    const dx = wall.end[0] - wall.start[0];
    const dz = wall.end[1] - wall.start[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;

    const ux = dx / len;
    const uz = dz / len;
    const halfT = Math.max(0.05, wall.thicknessM) / 2;

    const sides: [number, number][] = [
      [-uz, ux],
      [uz, -ux],
    ];

    for (const [nx, nz] of sides) {
      const denom = dirX * nx + dirZ * nz;
      if (denom >= -0.05) continue;

      const faceStartX = wall.start[0] + nx * halfT;
      const faceStartZ = wall.start[1] + nz * halfT;

      const t =
        ((faceStartX - originX) * nx + (faceStartZ - originZ) * nz) / denom;
      if (t < -0.02 || t > bestDist) continue;

      const hitX = originX + dirX * t;
      const hitZ = originZ + dirZ * t;

      const proj = (hitX - faceStartX) * ux + (hitZ - faceStartZ) * uz;
      if (proj < -0.05 || proj > len + 0.05) continue;

      const clampedDist = Math.max(0, t);
      if (clampedDist < bestDist) {
        bestDist = clampedDist;
        bestHit = { hitX, hitZ, dist: clampedDist };
      }
    }
  }

  return bestHit;
}

/**
 * Прилепва мебел към най-близката стена или вътрешен ъгъл на две перпендикулярни стени,
 * и изчислява динамичните дистанции (в метри) от левия и десния край до съседните стени.
 */
export function snapFurnitureToWalls(
  rawPos: [number, number, number],
  currentRotY: number,
  walls: WallSegment[],
  options: WallSnapOptions
): WallSnapResult {
  const snapRadius = options.snapDistanceM ?? 0.34;
  const backOffset = Math.max(0.01, options.backOffsetM);
  const halfW = Math.max(0.05, options.halfWidthM);
  const wingLen = Math.max(0, options.lWingLengthM ?? 0);

  const candidates: WallFaceCandidate[] = [];

  for (const wall of walls) {
    const dx = wall.end[0] - wall.start[0];
    const dz = wall.end[1] - wall.start[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.1) continue;

    const ux = dx / len;
    const uz = dz / len;
    const halfT = Math.max(0.05, wall.thicknessM) / 2;

    const sides: [number, number][] = [
      [-uz, ux],
      [uz, -ux],
    ];

    for (const [nx, nz] of sides) {
      const faceStartX = wall.start[0] + nx * halfT;
      const faceStartZ = wall.start[1] + nz * halfT;

      const vx = rawPos[0] - faceStartX;
      const vz = rawPos[2] - faceStartZ;

      const proj = vx * ux + vz * uz;
      const reachTolerance = halfW + wingLen + 0.35;
      if (proj < -reachTolerance || proj > len + reachTolerance) continue;

      const perpDist = vx * nx + vz * nz;
      const targetRotY = Math.atan2(nx, nz);

      candidates.push({
        wall,
        ux,
        uz,
        len,
        nx,
        nz,
        faceStartX,
        faceStartZ,
        perpDist,
        proj,
        targetRotY,
      });
    }
  }

  const backCandidates = candidates.filter((c) => {
    const withinSpan = c.proj >= -halfW * 0.6 && c.proj <= c.len + halfW * 0.6;
    const gapToWall = Math.abs(c.perpDist - backOffset);
    return withinSpan && gapToWall <= snapRadius && c.perpDist >= -0.18;
  });

  let finalX = rawPos[0];
  let finalZ = rawPos[2];
  let rotY = currentRotY;
  let snapped = false;
  let cornerSnapped = false;

  if (backCandidates.length > 0) {
    backCandidates.sort((a, b) => {
      const gapDiff =
        Math.abs(a.perpDist - backOffset) - Math.abs(b.perpDist - backOffset);
      if (Math.abs(gapDiff) > 0.06) return gapDiff;
      const angA = Math.abs(
        Math.atan2(
          Math.sin(a.targetRotY - currentRotY),
          Math.cos(a.targetRotY - currentRotY)
        )
      );
      const angB = Math.abs(
        Math.atan2(
          Math.sin(b.targetRotY - currentRotY),
          Math.cos(b.targetRotY - currentRotY)
        )
      );
      return angA - angB;
    });

    const primary = backCandidates[0];
    snapped = true;
    rotY = primary.targetRotY;

    let clampedProj = primary.proj;
    if (primary.len >= halfW * 2) {
      if (clampedProj < halfW && clampedProj > halfW - 0.28) {
        clampedProj = halfW;
      } else if (
        clampedProj > primary.len - halfW &&
        clampedProj < primary.len - halfW + 0.28
      ) {
        clampedProj = primary.len - halfW;
      }
    }

    finalX =
      primary.faceStartX + primary.ux * clampedProj + primary.nx * backOffset;
    finalZ =
      primary.faceStartZ + primary.uz * clampedProj + primary.nz * backOffset;

    const rightX = Math.cos(rotY);
    const rightZ = -Math.sin(rotY);

    const leftSnapRadius =
      options.lWingSide === 'left' ? snapRadius + 0.14 : snapRadius;
    const rightSnapRadius =
      options.lWingSide === 'right' ? snapRadius + 0.14 : snapRadius;

    for (const sec of candidates) {
      if (sec.wall.id === primary.wall.id) continue;
      const dotNormals = Math.abs(primary.nx * sec.nx + primary.nz * sec.nz);
      if (dotNormals > 0.2) continue;

      const sideDot = rightX * sec.nx + rightZ * sec.nz;
      if (Math.abs(sideDot) < 0.85) continue;

      const isLeftWall = sideDot > 0;
      const activeSideRadius = isLeftWall ? leftSnapRadius : rightSnapRadius;

      const sidePerpDist =
        (finalX - sec.faceStartX) * sec.nx + (finalZ - sec.faceStartZ) * sec.nz;

      if (Math.abs(sidePerpDist - halfW) <= activeSideRadius) {
        const correction = halfW - sidePerpDist;
        finalX += sec.nx * correction;
        finalZ += sec.nz * correction;
        cornerSnapped = true;
        break;
      }
    }
  }

  const guides: WallDistanceGuide[] = [];
  const rightX = Math.cos(rotY);
  const rightZ = -Math.sin(rotY);
  const backX = -Math.sin(rotY);
  const backZ = -Math.cos(rotY);

  const sampleBackShift = Math.min(backOffset * 0.5, 0.22);
  const leftEdgeX = finalX - rightX * halfW + backX * sampleBackShift;
  const leftEdgeZ = finalZ - rightZ * halfW + backZ * sampleBackShift;

  const rightEdgeX = finalX + rightX * halfW + backX * sampleBackShift;
  const rightEdgeZ = finalZ + rightZ * halfW + backZ * sampleBackShift;

  const leftHit = raycastToNearestWall(
    leftEdgeX,
    leftEdgeZ,
    -rightX,
    -rightZ,
    walls,
    6.0
  );
  if (leftHit && leftHit.dist <= 5.0) {
    guides.push({
      start: [leftEdgeX, leftEdgeZ],
      end: [leftHit.hitX, leftHit.hitZ],
      distanceM: leftHit.dist,
      snapped: leftHit.dist < 0.015,
    });
  }

  const rightHit = raycastToNearestWall(
    rightEdgeX,
    rightEdgeZ,
    rightX,
    rightZ,
    walls,
    6.0
  );
  if (rightHit && rightHit.dist <= 5.0) {
    guides.push({
      start: [rightEdgeX, rightEdgeZ],
      end: [rightHit.hitX, rightHit.hitZ],
      distanceM: rightHit.dist,
      snapped: rightHit.dist < 0.015,
    });
  }

  return {
    position: [
      Number(finalX.toFixed(4)),
      rawPos[1],
      Number(finalZ.toFixed(4)),
    ],
    rotationY: Number(rotY.toFixed(4)),
    snapped,
    cornerSnapped,
    guides,
  };
}

export interface LocalFootprintRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface FurnitureBoxItem {
  instanceId: string;
  position: [number, number, number];
  rotationY: number;
  widthM: number;
  heightM: number;
  depthM: number;
  localFootprint?: LocalFootprintRect[];
}

export interface FurnitureSnapOptions {
  widthM: number;
  heightM: number;
  depthM: number;
  localFootprint?: LocalFootprintRect[];
  /** Ако мебелта вече е залепена за стена, плъзгаме я САМО по оста на стената, без да я отлепяме */
  lockedToWall?: boolean;
  /** Разстояние на привличане между мебелите (в метри, напр. 0.06 = 6 см) */
  snapDistanceM?: number;
}

export interface FurnitureSnapResult {
  position: [number, number, number];
  rotationY: number;
  snapped: boolean;
  snappedToInstanceId?: string;
}

function getEffectiveFootprint(
  widthM: number,
  depthM: number,
  rects?: LocalFootprintRect[]
): LocalFootprintRect[] {
  if (rects && rects.length > 0) return rects;
  const hw = Math.max(0.02, widthM / 2);
  const hd = Math.max(0.02, depthM / 2);
  return [{ minX: -hw, maxX: hw, minZ: -hd, maxZ: hd }];
}

function snapRelativeOrthogonalRotation(
  currentRotY: number,
  otherRotY: number
): { snappedRotY: number; relRot: number } {
  const rawRel = Math.atan2(
    Math.sin(currentRotY - otherRotY),
    Math.cos(currentRotY - otherRotY)
  );
  const step = Math.PI / 2;
  const nearestQuarter = Math.round(rawRel / step) * step;
  if (Math.abs(rawRel - nearestQuarter) <= 0.22) {
    return {
      snappedRotY: otherRotY + nearestQuarter,
      relRot: nearestQuarter,
    };
  }
  return { snappedRotY: currentRotY, relRot: rawRel };
}

/**
 * Прилепва активната мебел към съседни мебели в сцената.
 * - Когато `lockedToWall` е true, мебелта се плъзга САМО по локалната си ос X (покрай стената),
 *   прилепва магнитно в рамките на `snapDistanceM` и спира твърдо при застъпване до 28 см,
 *   за да не се врязва в ъглови и съседни модули.
 */
export function snapFurnitureToFurniture(
  rawPos: [number, number, number],
  currentRotY: number,
  others: FurnitureBoxItem[],
  options: FurnitureSnapOptions
): FurnitureSnapResult {
  const threshold = options.snapDistanceM ?? 0.06;
  const maxPenetrationStopM = 0.28;
  const halfW = Math.max(0.02, options.widthM / 2);
  const halfD = Math.max(0.02, options.depthM / 2);

  let x = rawPos[0];
  let y = rawPos[1];
  let z = rawPos[2];
  let rotY = currentRotY;
  let snapped = false;
  let snappedToInstanceId: string | undefined;

  // РЕЖИМ 1: Мебелта е залепена за стена — плъзгаме я строго по оста на стената (локална X ос)
  if (options.lockedToWall) {
    const axX = Math.cos(rotY);
    const axZ = -Math.sin(rotY);
    const azX = Math.sin(rotY);
    const azZ = Math.cos(rotY);

    const myRects = getEffectiveFootprint(
      options.widthM,
      options.depthM,
      options.localFootprint
    );
    let myMinX = Infinity;
    let myMaxX = -Infinity;
    let myMinZ = Infinity;
    let myMaxZ = -Infinity;
    for (const r of myRects) {
      if (r.minX < myMinX) myMinX = r.minX;
      if (r.maxX > myMaxX) myMaxX = r.maxX;
      if (r.minZ < myMinZ) myMinZ = r.minZ;
      if (r.maxZ > myMaxZ) myMaxZ = r.maxZ;
    }

    let bestScore = Infinity;
    let bestDeltaX = 0;

    for (const other of others) {
      if (!other) continue;

      const otherBottomY = other.position[1];
      const otherTopY = other.position[1] + Math.max(0.05, other.heightM);
      const myBottomY = y;
      const myTopY = y + Math.max(0.05, options.heightM);
      const verticalOverlap =
        Math.min(otherTopY, myTopY) - Math.max(otherBottomY, myBottomY);
      if (verticalOverlap < 0.05 && Math.abs(otherBottomY - myBottomY) > 0.15) {
        continue;
      }

      const oRightX = Math.cos(other.rotationY);
      const oRightZ = -Math.sin(other.rotationY);
      const oFwdX = Math.sin(other.rotationY);
      const oFwdZ = Math.cos(other.rotationY);

      const otherRects = getEffectiveFootprint(
        other.widthM,
        other.depthM,
        other.localFootprint
      );

      let blockingMaxX = -Infinity;
      let blockingMinX = Infinity;
      let hasDepthOverlap = false;

      for (const r of otherRects) {
        const corners: [number, number][] = [
          [r.minX, r.minZ],
          [r.maxX, r.minZ],
          [r.maxX, r.maxZ],
          [r.minX, r.maxZ],
        ];

        let rMinX = Infinity;
        let rMaxX = -Infinity;
        let rMinZ = Infinity;
        let rMaxZ = -Infinity;

        for (const [lx, lz] of corners) {
          const wx = other.position[0] + oRightX * lx + oFwdX * lz;
          const wz = other.position[2] + oRightZ * lx + oFwdZ * lz;
          const relX = (wx - x) * axX + (wz - z) * axZ;
          const relZ = (wx - x) * azX + (wz - z) * azZ;
          if (relX < rMinX) rMinX = relX;
          if (relX > rMaxX) rMaxX = relX;
          if (relZ < rMinZ) rMinZ = relZ;
          if (relZ > rMaxZ) rMaxZ = relZ;
        }

        if (rMaxZ > myMinZ + 0.008 && rMinZ < myMaxZ - 0.008) {
          hasDepthOverlap = true;
          if (rMaxX > blockingMaxX) blockingMaxX = rMaxX;
          if (rMinX < blockingMinX) blockingMinX = rMinX;
        }
      }

      if (!hasDepthOverlap) continue;

      // 1) Активният шкаф е вдясно от съседния (deltaRight > 0 означава врязване навътре в съседния)
      const deltaRight = blockingMaxX - myMinX;
      if (deltaRight >= -threshold && deltaRight <= maxPenetrationStopM) {
        const score = Math.abs(deltaRight);
        if (score < bestScore) {
          bestScore = score;
          bestDeltaX = deltaRight;
          snapped = true;
          snappedToInstanceId = other.instanceId;
        }
      }

      // 2) Активният шкаф е вляво от съседния (deltaLeft < 0 означава врязване навътре в съседния)
      const deltaLeft = blockingMinX - myMaxX;
      if (deltaLeft <= threshold && deltaLeft >= -maxPenetrationStopM) {
        const score = Math.abs(deltaLeft);
        if (score < bestScore) {
          bestScore = score;
          bestDeltaX = deltaLeft;
          snapped = true;
          snappedToInstanceId = other.instanceId;
        }
      }
    }

    if (snapped) {
      x += axX * bestDeltaX;
      z += axZ * bestDeltaX;
    }

    return {
      position: [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(z.toFixed(4))],
      rotationY: Number(rotY.toFixed(4)),
      snapped,
      snappedToInstanceId,
    };
  }

  // РЕЖИМ 2: Свободно позициониране (без стена)
  let bestDist = threshold;

  for (const other of others) {
    if (!other) continue;

    const otherBottomY = other.position[1];
    const otherTopY = other.position[1] + Math.max(0.05, other.heightM);
    const myBottomY = y;
    const myTopY = y + Math.max(0.05, options.heightM);
    const verticalOverlap =
      Math.min(otherTopY, myTopY) - Math.max(otherBottomY, myBottomY);
    if (verticalOverlap < 0.05 && Math.abs(otherBottomY - myBottomY) > 0.15) {
      continue;
    }

    const otherHalfW = Math.max(0.02, other.widthM / 2);
    const otherHalfD = Math.max(0.02, other.depthM / 2);

    const { snappedRotY, relRot } = snapRelativeOrthogonalRotation(
      currentRotY,
      other.rotationY
    );
    const absCos = Math.abs(Math.cos(relRot));
    const absSin = Math.abs(Math.sin(relRot));

    const projHalfX = absCos * halfW + absSin * halfD;
    const projHalfZ = absSin * halfW + absCos * halfD;

    const rightX = Math.cos(other.rotationY);
    const rightZ = -Math.sin(other.rotationY);
    const fwdX = Math.sin(other.rotationY);
    const fwdZ = Math.cos(other.rotationY);

    const dx = x - other.position[0];
    const dz = z - other.position[2];

    const localX = dx * rightX + dz * rightZ;
    const localZ = dx * fwdX + dz * fwdZ;

    const allowedDepthOverlap = projHalfZ + otherHalfD + 0.08;
    const allowedWidthOverlap = projHalfX + otherHalfW + 0.08;

    if (Math.abs(localZ) <= allowedDepthOverlap) {
      const targetRightLocalX = otherHalfW + projHalfX;
      const distRight = Math.abs(localX - targetRightLocalX);
      if (distRight <= bestDist) {
        bestDist = distRight;
        let alignedLocalZ = Math.max(
          -(otherHalfD + projHalfZ),
          Math.min(otherHalfD + projHalfZ, localZ)
        );
        const flushBackZ = -otherHalfD + projHalfZ;
        const flushFrontZ = otherHalfD - projHalfZ;
        if (Math.abs(alignedLocalZ - flushBackZ) <= threshold) {
          alignedLocalZ = flushBackZ;
        } else if (Math.abs(alignedLocalZ - flushFrontZ) <= threshold) {
          alignedLocalZ = flushFrontZ;
        }

        x =
          other.position[0] +
          rightX * targetRightLocalX +
          fwdX * alignedLocalZ;
        z =
          other.position[2] +
          rightZ * targetRightLocalX +
          fwdZ * alignedLocalZ;
        y = other.position[1];
        rotY = snappedRotY;
        snapped = true;
        snappedToInstanceId = other.instanceId;
        continue;
      }

      const targetLeftLocalX = -(otherHalfW + projHalfX);
      const distLeft = Math.abs(localX - targetLeftLocalX);
      if (distLeft <= bestDist) {
        bestDist = distLeft;
        let alignedLocalZ = Math.max(
          -(otherHalfD + projHalfZ),
          Math.min(otherHalfD + projHalfZ, localZ)
        );
        const flushBackZ = -otherHalfD + projHalfZ;
        const flushFrontZ = otherHalfD - projHalfZ;
        if (Math.abs(alignedLocalZ - flushBackZ) <= threshold) {
          alignedLocalZ = flushBackZ;
        } else if (Math.abs(alignedLocalZ - flushFrontZ) <= threshold) {
          alignedLocalZ = flushFrontZ;
        }

        x =
          other.position[0] +
          rightX * targetLeftLocalX +
          fwdX * alignedLocalZ;
        z =
          other.position[2] +
          rightZ * targetLeftLocalX +
          fwdZ * alignedLocalZ;
        y = other.position[1];
        rotY = snappedRotY;
        snapped = true;
        snappedToInstanceId = other.instanceId;
        continue;
      }
    }

    if (Math.abs(localX) <= allowedWidthOverlap) {
      const targetFrontLocalZ = otherHalfD + projHalfZ;
      const distFront = Math.abs(localZ - targetFrontLocalZ);
      if (distFront <= bestDist) {
        bestDist = distFront;
        let alignedLocalX = Math.max(
          -(otherHalfW + projHalfX),
          Math.min(otherHalfW + projHalfX, localX)
        );
        const flushLeftX = -otherHalfW + projHalfX;
        const flushRightX = otherHalfW - projHalfX;
        if (Math.abs(alignedLocalX - flushLeftX) <= threshold) {
          alignedLocalX = flushLeftX;
        } else if (Math.abs(alignedLocalX - flushRightX) <= threshold) {
          alignedLocalX = flushRightX;
        }

        x =
          other.position[0] +
          rightX * alignedLocalX +
          fwdX * targetFrontLocalZ;
        z =
          other.position[2] +
          rightZ * alignedLocalX +
          fwdZ * targetFrontLocalZ;
        y = other.position[1];
        rotY = snappedRotY;
        snapped = true;
        snappedToInstanceId = other.instanceId;
        continue;
      }

      const targetBackLocalZ = -(otherHalfD + projHalfZ);
      const distBack = Math.abs(localZ - targetBackLocalZ);
      if (distBack <= bestDist) {
        bestDist = distBack;
        let alignedLocalX = Math.max(
          -(otherHalfW + projHalfX),
          Math.min(otherHalfW + projHalfX, localX)
        );
        const flushLeftX = -otherHalfW + projHalfX;
        const flushRightX = otherHalfW - projHalfX;
        if (Math.abs(alignedLocalX - flushLeftX) <= threshold) {
          alignedLocalX = flushLeftX;
        } else if (Math.abs(alignedLocalX - flushRightX) <= threshold) {
          alignedLocalX = flushRightX;
        }

        x =
          other.position[0] +
          rightX * alignedLocalX +
          fwdX * targetBackLocalZ;
        z =
          other.position[2] +
          rightZ * alignedLocalX +
          fwdZ * targetBackLocalZ;
        y = other.position[1];
        rotY = snappedRotY;
        snapped = true;
        snappedToInstanceId = other.instanceId;
      }
    }
  }

  return {
    position: [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(z.toFixed(4))],
    rotationY: Number(rotY.toFixed(4)),
    snapped,
    snappedToInstanceId,
  };
}