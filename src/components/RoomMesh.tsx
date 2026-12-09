import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { TransformControls } from '@react-three/drei';
import type {
  CatalogModel,
  CatalogTexture,
  SceneObject,
  TransformTool,
} from '../types/editor';
import {
  createDefaultTerraceRailing,
  findClosedRoomPolygons,
  getEffectiveWallOpenings,
  getTerraceRailingSegments,
  getWallEndCapColors,
  getWallJointExtensions,
  isSameSurface,
} from '../types/room';
import type {
  CustomUvwSettings,
  FloorZone,
  RoomConfig,
  SelectedFloorVertex,
  SelectedWallVertex,
  StandaloneOpening,
  SurfaceTarget,
  TerraceRailingConfig,
  TerraceRailingSegment,
  WallOpening,
  WallSegment,
  WallSide,
} from '../types/room';

export interface RoomMeshProps {
  room: RoomConfig;
  models?: CatalogModel[];
  sceneObjects?: SceneObject[];
  textures: CatalogTexture[];
  transformTool?: TransformTool;
  isTopView?: boolean;
  showVertexHandles?: boolean;
  show2DDoorSwings?: boolean;
  selectedWallId: string | null;
  selectedOpeningId: string | null;
  selectedStandaloneOpeningId: string | null;
  selectedFloorZoneId: string | null;
  selectedSurfaces: SurfaceTarget[];
  draggedTextureId: string | null;
  selectedWallVertex: SelectedWallVertex | null;
  selectedFloorVertex?: SelectedFloorVertex | null;
  linkedVertexJoint?: boolean;
  autoStraightenVertices?: boolean;
  onSelectWall: (wallId: string | null) => void;
  onSelectSurface?: (target: SurfaceTarget, additive: boolean) => void;
  onClearSurfaceSelection?: () => void;
  onDropTextureOnSurface?: (target: SurfaceTarget, textureId: string) => void;
  onMaterializeAutoFloorZone?: (
    points: [number, number][],
    options?: {
      textureId?: string | null;
      selectZone?: boolean;
      additive?: boolean;
    }
  ) => string | null;
  onSelectOpening: (wallId: string, openingId: string) => void;
  onSelectStandaloneOpening: (openingId: string | null) => void;
  onSelectFloorZone?: (zoneId: string | null) => void;
  onSelectWallVertex?: (vertex: SelectedWallVertex | null) => void;
  onSelectFloorVertex?: (vertex: SelectedFloorVertex | null) => void;
  onUpdateStandaloneOpening?: (
    openingId: string,
    patch: Partial<StandaloneOpening>
  ) => void;
  onCommitWallsFromVertex?: (nextWalls: WallSegment[]) => void;
  onCommitFloorZonesFromVertex?: (nextZones: FloorZone[]) => void;
  onDraggingChange?: (dragging: boolean) => void;
  isDrawingWalls?: boolean;
  draftPoints?: [number, number][];
  hoverPoint?: [number, number] | null;
  onHoverPointChange?: (pt: [number, number] | null) => void;
  onFloorDrawClick?: (point: [number, number]) => void;
  isDrawingFloorZone?: boolean;
  zoneDraftPoints?: [number, number][];
  onFloorZoneDrawClick?: (point: [number, number]) => void;
  isCalibratingPlan?: boolean;
  calibPoints?: [number, number][];
  onCalibFloorClick?: (point: [number, number]) => void;
  onStartDragVertex?: (
    wallId: string,
    endKey: 'start' | 'end',
    e: ThreeEvent<PointerEvent>
  ) => void;
  onStartDragStandaloneOpening?: (
    openingId: string,
    e: ThreeEvent<PointerEvent>
  ) => void;
}

interface ResolvedSurfaceMaterial {
  color: string;
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  map: THREE.Texture | null;
  bumpMap: THREE.Texture | null;
  bumpScale: number;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
}

interface SnapResult {
  point: [number, number];
  snapKind: 'endpoint' | 'wall' | 'grid';
}

function snapCoord(val: number, step = 0.05): number {
  return Math.round(val / step) * step;
}

function projectPointOnSegment(
  px: number,
  pz: number,
  a: [number, number],
  b: [number, number]
): { pt: [number, number]; dist: number; t: number } {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-6) {
    return { pt: [a[0], a[1]], dist: Math.hypot(px - a[0], pz - a[1]), t: 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - a[0]) * vx + (pz - a[1]) * vz) / lenSq));
  const projX = a[0] + t * vx;
  const projZ = a[1] + t * vz;
  return {
    pt: [Number(projX.toFixed(3)), Number(projZ.toFixed(3))],
    dist: Math.hypot(px - projX, pz - projZ),
    t,
  };
}

function snapPointDetailed(
  rawX: number,
  rawZ: number,
  walls: WallSegment[],
  extraPoints: [number, number][] = [],
  ignoreWallId?: string,
  ignoreEndKey?: 'start' | 'end'
): SnapResult {
  let bestEndpointDist = 0.22;
  let bestEndpoint: [number, number] | null = null;

  for (const pt of extraPoints) {
    const d = Math.hypot(rawX - pt[0], rawZ - pt[1]);
    if (d < bestEndpointDist) {
      bestEndpointDist = d;
      bestEndpoint = [Number(pt[0].toFixed(3)), Number(pt[1].toFixed(3))];
    }
  }

  for (const w of walls) {
    const endpoints: Array<{ key: 'start' | 'end'; pt: [number, number] }> = [
      { key: 'start', pt: w.start },
      { key: 'end', pt: w.end },
    ];
    for (const ep of endpoints) {
      if (w.id === ignoreWallId && ep.key === ignoreEndKey) continue;
      const d = Math.hypot(rawX - ep.pt[0], rawZ - ep.pt[1]);
      if (d < bestEndpointDist) {
        bestEndpointDist = d;
        bestEndpoint = [Number(ep.pt[0].toFixed(3)), Number(ep.pt[1].toFixed(3))];
      }
    }
  }

  if (bestEndpoint) {
    return { point: bestEndpoint, snapKind: 'endpoint' };
  }

  let bestWallDist = 0.16;
  let bestWallPt: [number, number] | null = null;
  for (const w of walls) {
    if (w.id === ignoreWallId) continue;
    const proj = projectPointOnSegment(rawX, rawZ, w.start, w.end);
    if (proj.dist < bestWallDist) {
      bestWallDist = proj.dist;
      bestWallPt = proj.pt;
    }
  }

  if (bestWallPt) {
    return { point: bestWallPt, snapKind: 'wall' };
  }

  return {
    point: [
      Number(snapCoord(rawX, 0.05).toFixed(3)),
      Number(snapCoord(rawZ, 0.05).toFixed(3)),
    ],
    snapKind: 'grid',
  };
}

function snapPointToRoom(
  rawX: number,
  rawZ: number,
  walls: WallSegment[],
  ignoreWallId?: string,
  ignoreEndKey?: 'start' | 'end'
): [number, number] {
  return snapPointDetailed(rawX, rawZ, walls, [], ignoreWallId, ignoreEndKey).point;
}

function computeWallDrawCursorPoint(
  rawX: number,
  rawZ: number,
  anchorPt: [number, number] | null,
  walls: WallSegment[],
  draftPoints: [number, number][],
  freeAngle = false
): SnapResult {
  const directSnap = snapPointDetailed(rawX, rawZ, walls, draftPoints);
  if (directSnap.snapKind === 'endpoint') {
    return directSnap;
  }

  if (!anchorPt || freeAngle) {
    return directSnap;
  }

  const dx = rawX - anchorPt[0];
  const dz = rawZ - anchorPt[1];
  const rawLen = Math.hypot(dx, dz);
  if (rawLen < 0.03) {
    return { point: anchorPt, snapKind: 'grid' };
  }

  const rawDeg = (Math.atan2(dz, dx) * 180) / Math.PI;
  const snappedDeg = Math.round(rawDeg / 15) * 15;
  const rad = (snappedDeg * Math.PI) / 180;
  const dirX = Math.cos(rad);
  const dirZ = Math.sin(rad);

  const snappedLen = Math.max(0.05, Math.round(rawLen / 0.05) * 0.05);
  let candX = Number((anchorPt[0] + dirX * snappedLen).toFixed(3));
  let candZ = Number((anchorPt[1] + dirZ * snappedLen).toFixed(3));

  const allTargets: [number, number][] = [...draftPoints];
  for (const w of walls) {
    allTargets.push(w.start, w.end);
  }

  for (const target of allTargets) {
    if (Math.hypot(target[0] - anchorPt[0], target[1] - anchorPt[1]) < 0.05) {
      continue;
    }
    if (Math.hypot(candX - target[0], candZ - target[1]) < 0.16) {
      return {
        point: [Number(target[0].toFixed(3)), Number(target[1].toFixed(3))],
        snapKind: 'endpoint',
      };
    }
    if (Math.abs(dirZ) < 1e-4 && Math.abs(candX - target[0]) < 0.12) {
      candX = Number(target[0].toFixed(3));
    }
    if (Math.abs(dirX) < 1e-4 && Math.abs(candZ - target[1]) < 0.12) {
      candZ = Number(target[1].toFixed(3));
    }
  }

  for (const w of walls) {
    const proj = projectPointOnSegment(candX, candZ, w.start, w.end);
    if (proj.dist < 0.12) {
      return { point: proj.pt, snapKind: 'wall' };
    }
  }

  return { point: [candX, candZ], snapKind: 'grid' };
}

function applyOrthogonalSnap(
  fixedPt: [number, number],
  movingPt: [number, number]
): [number, number] {
  const dx = movingPt[0] - fixedPt[0];
  const dz = movingPt[1] - fixedPt[1];
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return movingPt;

  const angleDeg = (Math.atan2(dz, dx) * 180) / Math.PI;
  const targets = [0, 90, 180, -180, -90];
  for (const t of targets) {
    if (Math.abs(angleDeg - t) <= 3.5) {
      const rad = (t * Math.PI) / 180;
      return [
        Number((fixedPt[0] + Math.cos(rad) * len).toFixed(3)),
        Number((fixedPt[1] + Math.sin(rad) * len).toFixed(3)),
      ];
    }
  }
  return movingPt;
}

function loadTextureWithFallback(
  url: string | null | undefined,
  isColor: boolean
): Promise<THREE.Texture | null> {
  if (!url) return Promise.resolve(null);

  const attempt = (crossOrigin: string | null): Promise<THREE.Texture | null> =>
    new Promise((resolve) => {
      const loader = new THREE.TextureLoader();
      if (crossOrigin !== null) {
        loader.setCrossOrigin(crossOrigin);
      }
      loader.load(
        url,
        (tex) => {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.anisotropy = 8;
          if (isColor) {
            tex.colorSpace = THREE.SRGBColorSpace;
          }
          tex.needsUpdate = true;
          resolve(tex);
        },
        undefined,
        () => resolve(null)
      );
    });

  return attempt('anonymous').then((tex) => tex ?? attempt(null));
}

/**
 * Конвертира Reflection/Specular карта (където бялото е силно отражение/гланц, а черното е мат)
 * в PBR Roughness карта за Three.js (където ниската стойност е гланц, а високата е мат).
 */
function buildRoughnessFromReflectionTexture(
  reflectionTex: THREE.Texture | null,
  reflectivity: number
): THREE.Texture | null {
  if (!reflectionTex || !reflectionTex.image) return null;
  const img = reflectionTex.image as HTMLImageElement | HTMLCanvasElement;
  const width = (img as HTMLImageElement).naturalWidth || img.width || 0;
  const height = (img as HTMLImageElement).naturalHeight || img.height || 0;
  if (!width || !height) return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const data = imageData.data;
    const clampedRefl = Math.max(0, Math.min(1, reflectivity));

    for (let i = 0; i < data.length; i += 4) {
      const lum =
        (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
      // Усилваме контраста на гланца, за да може плочката да достигне реален огледален блясък (0.04),
      // докато фугите остават матови (0.92).
      const boostedLum = Math.pow(lum, 0.65);
      const effectiveGloss = Math.min(1, boostedLum * (0.35 + clampedRefl * 0.95));
      const roughByte = Math.round(
        Math.max(0.04, Math.min(0.95, 1 - effectiveGloss * 0.94)) * 255
      );
      data[i] = roughByte;
      data[i + 1] = roughByte;
      data[i + 2] = roughByte;
    }

    ctx.putImageData(imageData, 0, 0);
    const outTex = new THREE.CanvasTexture(canvas);
    outTex.wrapS = THREE.RepeatWrapping;
    outTex.wrapT = THREE.RepeatWrapping;
    outTex.anisotropy = 8;
    outTex.needsUpdate = true;
    return outTex;
  } catch {
    return null;
  }
}

function usePbrSurfaceMaterial(params: {
  color?: string;
  texture?: CatalogTexture | null;
  surfaceWidthM: number;
  surfaceHeightM: number;
  overrideTileHeightM?: number | null;
  uvw?: CustomUvwSettings;
  defaultRoughness?: number;
  defaultMetalness?: number;
}): ResolvedSurfaceMaterial {
  const {
    color = '#f1f5f9',
    texture,
    surfaceWidthM,
    surfaceHeightM,
    overrideTileHeightM,
    uvw,
    defaultRoughness = 0.85,
    defaultMetalness = 0.02,
  } = params;

  const [loadedMaps, setLoadedMaps] = useState<{
    map: THREE.Texture | null;
    bumpMap: THREE.Texture | null;
    normalMap: THREE.Texture | null;
    roughnessMap: THREE.Texture | null;
  }>({ map: null, bumpMap: null, normalMap: null, roughnessMap: null });

  const reflectivityVal =
    typeof texture?.reflectivity === 'number' ? texture.reflectivity : 0.5;

  useEffect(() => {
    if (!texture?.mapUrl) {
      setLoadedMaps({
        map: null,
        bumpMap: null,
        normalMap: null,
        roughnessMap: null,
      });
      return;
    }

    let cancelled = false;
    let activeMaps: {
      map: THREE.Texture | null;
      bumpMap: THREE.Texture | null;
      normalMap: THREE.Texture | null;
      roughnessMap: THREE.Texture | null;
    } = { map: null, bumpMap: null, normalMap: null, roughnessMap: null };

    Promise.all([
      loadTextureWithFallback(texture.mapUrl, true),
      loadTextureWithFallback(texture.bumpMapUrl, false),
      loadTextureWithFallback(texture.normalUrl, false),
      loadTextureWithFallback(texture.roughnessUrl, false),
      texture.roughnessUrl
        ? Promise.resolve(null)
        : loadTextureWithFallback(texture.reflectionMapUrl, false),
    ]).then(([map, bumpMap, normalMap, explicitRoughnessMap, rawReflectionMap]) => {
      let resolvedRoughnessMap = explicitRoughnessMap;
      if (!resolvedRoughnessMap && rawReflectionMap) {
        resolvedRoughnessMap = buildRoughnessFromReflectionTexture(
          rawReflectionMap,
          reflectivityVal
        );
        rawReflectionMap.dispose();
      }

      if (cancelled) {
        map?.dispose();
        bumpMap?.dispose();
        normalMap?.dispose();
        resolvedRoughnessMap?.dispose();
        return;
      }
      activeMaps = {
        map,
        bumpMap,
        normalMap,
        roughnessMap: resolvedRoughnessMap,
      };
      setLoadedMaps(activeMaps);
    });

    return () => {
      cancelled = true;
      activeMaps.map?.dispose();
      activeMaps.bumpMap?.dispose();
      activeMaps.normalMap?.dispose();
      activeMaps.roughnessMap?.dispose();
    };
  }, [
    texture?.mapUrl,
    texture?.bumpMapUrl,
    texture?.normalUrl,
    texture?.roughnessUrl,
    texture?.reflectionMapUrl,
    reflectivityVal,
  ]);

  const configured = useMemo<ResolvedSurfaceMaterial>(() => {
    if (!texture || !loadedMaps.map) {
      return {
        color,
        roughness: defaultRoughness,
        metalness: defaultMetalness,
        envMapIntensity: 1,
        map: null,
        bumpMap: null,
        bumpScale: 0.03,
        normalMap: null,
        roughnessMap: null,
      };
    }

    const baseTileW = Math.max(0.05, texture.tileWidthM || 0.6);
    const baseTileH = Math.max(
      0.05,
      overrideTileHeightM ?? texture.tileHeightM ?? 0.6
    );

    const tileW =
      uvw?.tileWidthCm && uvw.tileWidthCm > 0
        ? uvw.tileWidthCm / 100
        : baseTileW;
    const tileH =
      uvw?.tileHeightCm && uvw.tileHeightCm > 0
        ? uvw.tileHeightCm / 100
        : baseTileH;

    const repeatX = Math.max(0.01, surfaceWidthM / tileW);
    const repeatY = Math.max(0.01, surfaceHeightM / tileH);
    const rotRad = ((uvw?.rotationDeg ?? 0) * Math.PI) / 180;
    const offX = (uvw?.offsetXCm ?? 0) / 100 / tileW;
    const offY = (uvw?.offsetYCm ?? 0) / 100 / tileH;

    const applyTransform = (tex: THREE.Texture | null) => {
      if (!tex) return null;
      tex.repeat.set(repeatX, repeatY);
      tex.center.set(0.5, 0.5);
      tex.rotation = rotRad;
      tex.offset.set(offX, offY);
      tex.needsUpdate = true;
      return tex;
    };

    const baseRoughness = texture.roughness ?? defaultRoughness;
    const hasReflectionSetup =
      Boolean(texture.reflectionMapUrl) || typeof texture.reflectivity === 'number';
    const effectiveRoughness = loadedMaps.roughnessMap
      ? 1
      : hasReflectionSetup
        ? Math.max(0.05, Math.min(1, baseRoughness * (1 - reflectivityVal * 0.72)))
        : baseRoughness;
    const envMapIntensity = hasReflectionSetup
      ? 0.75 + reflectivityVal * 1.75
      : 1;

    const rawBumpScale =
      typeof texture.bumpScale === 'number' ? texture.bumpScale : 0.04;
    // Калибрираме bumpScale за реални архитектурни размери (в метри),
    // за да се вижда ясно дълбочината на фугите при 3D оглед.
    const calibratedBumpScale = rawBumpScale * 6.5;

    return {
      color: color || '#ffffff',
      roughness: effectiveRoughness,
      metalness: texture.metalness ?? defaultMetalness,
      envMapIntensity,
      map: applyTransform(loadedMaps.map),
      bumpMap: applyTransform(loadedMaps.bumpMap),
      bumpScale: calibratedBumpScale,
      normalMap: applyTransform(loadedMaps.normalMap),
      roughnessMap: applyTransform(loadedMaps.roughnessMap),
    };
  }, [
    texture,
    loadedMaps,
    color,
    surfaceWidthM,
    surfaceHeightM,
    overrideTileHeightM,
    uvw,
    defaultRoughness,
    defaultMetalness,
    reflectivityVal,
  ]);

  return configured;
}

interface WallPiece {
  key: string;
  xCenter: number;
  yCenter: number;
  width: number;
  height: number;
}

function buildWallPieces(
  totalLength: number,
  wallHeight: number,
  openings: WallOpening[]
): WallPiece[] {
  if (totalLength <= 0.02 || wallHeight <= 0.05) return [];

  const validOpenings = [...openings]
    .map((op) => {
      const start = Math.max(0, Math.min(totalLength, op.offsetFromStartM));
      const end = Math.max(
        start,
        Math.min(totalLength, op.offsetFromStartM + Math.max(0.1, op.widthM))
      );
      const sill = Math.max(0, Math.min(wallHeight - 0.05, op.sillHeightM));
      const top = Math.max(
        sill + 0.05,
        Math.min(wallHeight, op.sillHeightM + Math.max(0.1, op.heightM))
      );
      return { id: op.id, start, end, sill, top };
    })
    .filter((o) => o.end - o.start > 0.02)
    .sort((a, b) => a.start - b.start);

  if (validOpenings.length === 0) {
    return [
      {
        key: 'full',
        xCenter: 0,
        yCenter: wallHeight / 2,
        width: totalLength,
        height: wallHeight,
      },
    ];
  }

  const pieces: WallPiece[] = [];
  let cursor = 0;

  for (const op of validOpenings) {
    if (op.start > cursor + 0.005) {
      const segW = op.start - cursor;
      pieces.push({
        key: `solid-before-${op.id}`,
        xCenter: -totalLength / 2 + cursor + segW / 2,
        yCenter: wallHeight / 2,
        width: segW,
        height: wallHeight,
      });
    }

    const opW = op.end - op.start;
    const opXCenter = -totalLength / 2 + op.start + opW / 2;

    if (op.sill > 0.01) {
      pieces.push({
        key: `sill-${op.id}`,
        xCenter: opXCenter,
        yCenter: op.sill / 2,
        width: opW,
        height: op.sill,
      });
    }

    const headerH = wallHeight - op.top;
    if (headerH > 0.01) {
      pieces.push({
        key: `header-${op.id}`,
        xCenter: opXCenter,
        yCenter: op.top + headerH / 2,
        width: opW,
        height: headerH,
      });
    }

    cursor = Math.max(cursor, op.end);
  }

  if (cursor < totalLength - 0.005) {
    const tailW = totalLength - cursor;
    pieces.push({
      key: 'solid-tail',
      xCenter: -totalLength / 2 + cursor + tailW / 2,
      yCenter: wallHeight / 2,
      width: tailW,
      height: wallHeight,
    });
  }

  return pieces;
}

interface WallOpeningFrameProps {
  opening: WallOpening;
  totalWallLength: number;
  wallThickness: number;
  isSelected: boolean;
  onSelect: () => void;
}

function WallOpeningFrame({
  opening,
  totalWallLength,
  wallThickness,
  isSelected,
  onSelect,
}: WallOpeningFrameProps) {
  const w = Math.max(0.1, opening.widthM);
  const h = Math.max(0.1, opening.heightM);
  const xCenter = -totalWallLength / 2 + opening.offsetFromStartM + w / 2;
  const yCenter = opening.sillHeightM + h / 2;
  const frameT = 0.05;
  const frameDepth = wallThickness + 0.02;
  const frameColor = isSelected ? '#38bdf8' : opening.frameColor || '#f1f5f9';

  return (
    <group
      position={[xCenter, yCenter, 0]}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta > 4) return;
        onSelect();
      }}
    >
      <mesh position={[-w / 2 + frameT / 2, 0, 0]} castShadow receiveShadow>
        <boxGeometry args={[frameT, h, frameDepth]} />
        <meshStandardMaterial color={frameColor} roughness={0.5} />
      </mesh>
      <mesh position={[w / 2 - frameT / 2, 0, 0]} castShadow receiveShadow>
        <boxGeometry args={[frameT, h, frameDepth]} />
        <meshStandardMaterial color={frameColor} roughness={0.5} />
      </mesh>
      <mesh position={[0, h / 2 - frameT / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[w, frameT, frameDepth]} />
        <meshStandardMaterial color={frameColor} roughness={0.5} />
      </mesh>
      {opening.type === 'window' && (
        <mesh position={[0, -h / 2 + frameT / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[w + 0.04, frameT, frameDepth + 0.04]} />
          <meshStandardMaterial color={frameColor} roughness={0.45} />
        </mesh>
      )}
      {opening.type === 'window' ? (
        <mesh>
          <boxGeometry
            args={[
              Math.max(0.05, w - frameT * 2),
              Math.max(0.05, h - frameT * 2),
              0.016,
            ]}
          />
          <meshPhysicalMaterial
            color="#bae6fd"
            transparent
            opacity={0.32}
            roughness={0.1}
            metalness={0.1}
            transmission={0.55}
          />
        </mesh>
      ) : (
        <mesh position={[0, -frameT / 2, 0]} castShadow receiveShadow>
          <boxGeometry
            args={[
              Math.max(0.05, w - frameT * 2),
              Math.max(0.05, h - frameT),
              0.04,
            ]}
          />
          <meshStandardMaterial color={frameColor} roughness={0.55} />
        </mesh>
      )}
    </group>
  );
}

interface WallSegmentItemProps {
  wall: WallSegment;
  allWalls: WallSegment[];
  sceneObjects?: SceneObject[];
  models?: CatalogModel[];
  ceilingHeightM: number;
  textures: CatalogTexture[];
  isTopView: boolean;
  isInteractiveFloorMode: boolean;
  showVertexHandles: boolean;
  isWallSelected: boolean;
  selectedOpeningId: string | null;
  selectedSurfaces: SurfaceTarget[];
  draggedTextureId: string | null;
  selectedWallVertex: SelectedWallVertex | null;
  onSelectWall: (wallId: string | null) => void;
  onSelectSurface?: (target: SurfaceTarget, additive: boolean) => void;
  onDropTextureOnSurface?: (target: SurfaceTarget, textureId: string) => void;
  onSelectOpening: (wallId: string, openingId: string) => void;
  onSelectWallVertex?: (vertex: SelectedWallVertex | null) => void;
  onStartDragVertex?: (
    wallId: string,
    endKey: 'start' | 'end',
    e: ThreeEvent<PointerEvent>
  ) => void;
}

function WallSegmentItem({
  wall,
  allWalls,
  sceneObjects = [],
  models = [],
  ceilingHeightM,
  textures,
  isTopView,
  isInteractiveFloorMode,
  showVertexHandles,
  isWallSelected,
  selectedOpeningId,
  selectedSurfaces,
  draggedTextureId,
  selectedWallVertex,
  onSelectWall,
  onSelectSurface,
  onDropTextureOnSurface,
  onSelectOpening,
  onSelectWallVertex,
  onStartDragVertex,
}: WallSegmentItemProps) {
  const [hoveredSide, setHoveredSide] = useState<WallSide | null>(null);

  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[1] - wall.start[1];
  const baseLength = Math.max(0.05, Math.hypot(dx, dz));
  const angleRad = Math.atan2(dz, dx);

  const { startExt, endExt } = useMemo(
    () => getWallJointExtensions(wall, allWalls),
    [wall, allWalls]
  );

  const { startCapColor, endCapColor } = useMemo(
    () => getWallEndCapColors(wall, allWalls),
    [wall, allWalls]
  );

  const renderedLength = Math.max(0.05, baseLength + startExt + endExt);
  const shiftAlongWall = (endExt - startExt) / 2;

  const ux = dx / baseLength;
  const uz = dz / baseLength;
  const midX = (wall.start[0] + wall.end[0]) / 2 + ux * shiftAlongWall;
  const midZ = (wall.start[1] + wall.end[1]) / 2 + uz * shiftAlongWall;

  const wallHeight = isTopView ? 0.28 : Math.max(0.2, ceilingHeightM);
  const thickness = Math.max(0.05, wall.thicknessM);

  const frontTex = useMemo(
    () => textures.find((t) => t.id === wall.frontTextureId) ?? null,
    [textures, wall.frontTextureId]
  );
  const backTex = useMemo(
    () => textures.find((t) => t.id === wall.backTextureId) ?? null,
    [textures, wall.backTextureId]
  );
  const startTex = useMemo(
    () => textures.find((t) => t.id === wall.startTextureId) ?? null,
    [textures, wall.startTextureId]
  );
  const endTex = useMemo(
    () => textures.find((t) => t.id === wall.endTextureId) ?? null,
    [textures, wall.endTextureId]
  );

  const frontMat = usePbrSurfaceMaterial({
    color: wall.frontColor || '#f1f5f9',
    texture: frontTex,
    surfaceWidthM: renderedLength,
    surfaceHeightM: wallHeight,
    overrideTileHeightM: wall.frontTileHeightM,
    uvw: wall.frontUvw,
  });

  const backMat = usePbrSurfaceMaterial({
    color: wall.backColor || '#f1f5f9',
    texture: backTex,
    surfaceWidthM: renderedLength,
    surfaceHeightM: wallHeight,
    overrideTileHeightM: wall.backTileHeightM,
    uvw: wall.backUvw,
  });

  const startMat = usePbrSurfaceMaterial({
    color: wall.startColor || startCapColor,
    texture: startTex,
    surfaceWidthM: thickness,
    surfaceHeightM: wallHeight,
    overrideTileHeightM: wall.startTileHeightM,
    uvw: wall.startUvw,
  });

  const endMat = usePbrSurfaceMaterial({
    color: wall.endColor || endCapColor,
    texture: endTex,
    surfaceWidthM: thickness,
    surfaceHeightM: wallHeight,
    overrideTileHeightM: wall.endTileHeightM,
    uvw: wall.endUvw,
  });

  const effectiveOpenings = useMemo(
    () => getEffectiveWallOpenings(wall, allWalls, sceneObjects, models),
    [wall, allWalls, sceneObjects, models]
  );

  const pieces = useMemo(
    () =>
      buildWallPieces(
        renderedLength,
        wallHeight,
        isTopView ? [] : effectiveOpenings
      ),
    [renderedLength, wallHeight, isTopView, effectiveOpenings]
  );

  const isSideSelected = (side: WallSide) =>
    selectedSurfaces.some((s) =>
      isSameSurface(s, { kind: 'wall', wallId: wall.id, side })
    );

  const handleFaceClick = (side: WallSide, e: ThreeEvent<MouseEvent>) => {
    if (isInteractiveFloorMode) return;
    e.stopPropagation();
    if (e.delta > 4) return;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (onSelectSurface) {
      onSelectSurface({ kind: 'wall', wallId: wall.id, side }, additive);
    } else {
      onSelectWall(wall.id);
    }
  };

  const handleFacePointerUp = (side: WallSide, e: ThreeEvent<PointerEvent>) => {
    if (isInteractiveFloorMode) return;
    if (!draggedTextureId || !onDropTextureOnSurface) return;
    e.stopPropagation();
    onDropTextureOnSurface(
      { kind: 'wall', wallId: wall.id, side },
      draggedTextureId
    );
  };

  const getEmissiveForSide = (side: WallSide): string => {
    if (draggedTextureId && hoveredSide === side) return '#10b981';
    if (isSideSelected(side)) return '#0284c7';
    if (isWallSelected) return '#1e3a8a';
    return '#000000';
  };

  const getEmissiveIntensityForSide = (side: WallSide): number => {
    if (draggedTextureId && hoveredSide === side) return 0.42;
    if (isSideSelected(side)) return 0.25;
    if (isWallSelected) return 0.1;
    return 0;
  };

  const isStartVertexSelected =
    selectedWallVertex?.wallId === wall.id &&
    selectedWallVertex?.endKey === 'start';
  const isEndVertexSelected =
    selectedWallVertex?.wallId === wall.id &&
    selectedWallVertex?.endKey === 'end';

  return (
    <group>
      <group position={[midX, 0, midZ]} rotation={[0, -angleRad, 0]}>
        {pieces.map((p) => (
          <mesh
            key={p.key}
            position={[p.xCenter, p.yCenter, 0]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[p.width, p.height, thickness]} />
            {/* 0: +X (end) */}
            <meshStandardMaterial
              key={`end-${endMat.map?.uuid ?? 'none'}-${endMat.bumpMap?.uuid ?? 'nb'}-${endMat.roughnessMap?.uuid ?? 'nr'}`}
              attach="material-0"
              color={endMat.color}
              map={endMat.map}
              bumpMap={endMat.bumpMap}
              bumpScale={endMat.bumpScale}
              normalMap={endMat.normalMap}
              roughnessMap={endMat.roughnessMap}
              roughness={endMat.roughness}
              metalness={endMat.metalness}
              envMapIntensity={endMat.envMapIntensity}
              emissive={getEmissiveForSide('end')}
              emissiveIntensity={getEmissiveIntensityForSide('end')}
            />
            {/* 1: -X (start) */}
            <meshStandardMaterial
              key={`start-${startMat.map?.uuid ?? 'none'}-${startMat.bumpMap?.uuid ?? 'nb'}-${startMat.roughnessMap?.uuid ?? 'nr'}`}
              attach="material-1"
              color={startMat.color}
              map={startMat.map}
              bumpMap={startMat.bumpMap}
              bumpScale={startMat.bumpScale}
              normalMap={startMat.normalMap}
              roughnessMap={startMat.roughnessMap}
              roughness={startMat.roughness}
              metalness={startMat.metalness}
              envMapIntensity={startMat.envMapIntensity}
              emissive={getEmissiveForSide('start')}
              emissiveIntensity={getEmissiveIntensityForSide('start')}
            />
            {/* 2: +Y (top cap) */}
            <meshStandardMaterial
              attach="material-2"
              color={isTopView ? '#475569' : '#cbd5e1'}
              roughness={0.9}
            />
            {/* 3: -Y (bottom) */}
            <meshStandardMaterial
              attach="material-3"
              color="#94a3b8"
              roughness={0.95}
            />
            {/* 4: +Z (front) */}
            <meshStandardMaterial
              key={`front-${frontMat.map?.uuid ?? 'none'}-${frontMat.bumpMap?.uuid ?? 'nb'}-${frontMat.roughnessMap?.uuid ?? 'nr'}`}
              attach="material-4"
              color={frontMat.color}
              map={frontMat.map}
              bumpMap={frontMat.bumpMap}
              bumpScale={frontMat.bumpScale}
              normalMap={frontMat.normalMap}
              roughnessMap={frontMat.roughnessMap}
              roughness={frontMat.roughness}
              metalness={frontMat.metalness}
              envMapIntensity={frontMat.envMapIntensity}
              emissive={getEmissiveForSide('front')}
              emissiveIntensity={getEmissiveIntensityForSide('front')}
            />
            {/* 5: -Z (back) */}
            <meshStandardMaterial
              key={`back-${backMat.map?.uuid ?? 'none'}-${backMat.bumpMap?.uuid ?? 'nb'}-${backMat.roughnessMap?.uuid ?? 'nr'}`}
              attach="material-5"
              color={backMat.color}
              map={backMat.map}
              bumpMap={backMat.bumpMap}
              bumpScale={backMat.bumpScale}
              normalMap={backMat.normalMap}
              roughnessMap={backMat.roughnessMap}
              roughness={backMat.roughness}
              metalness={backMat.metalness}
              envMapIntensity={backMat.envMapIntensity}
              emissive={getEmissiveForSide('back')}
              emissiveIntensity={getEmissiveIntensityForSide('back')}
            />
          </mesh>
        ))}

        {!isInteractiveFloorMode && (
          <>
            {pieces.map((p) => (
              <mesh
                key={`hit-front-${p.key}`}
                position={[p.xCenter, p.yCenter, thickness / 2 + 0.004]}
                onClick={(e) => handleFaceClick('front', e)}
                onPointerOver={(e) => {
                  e.stopPropagation();
                  setHoveredSide('front');
                }}
                onPointerOut={() => setHoveredSide(null)}
                onPointerUp={(e) => handleFacePointerUp('front', e)}
              >
                <planeGeometry args={[p.width, p.height]} />
                <meshBasicMaterial transparent opacity={0} depthWrite={false} />
              </mesh>
            ))}

            {pieces.map((p) => (
              <mesh
                key={`hit-back-${p.key}`}
                position={[p.xCenter, p.yCenter, -thickness / 2 - 0.004]}
                rotation={[0, Math.PI, 0]}
                onClick={(e) => handleFaceClick('back', e)}
                onPointerOver={(e) => {
                  e.stopPropagation();
                  setHoveredSide('back');
                }}
                onPointerOut={() => setHoveredSide(null)}
                onPointerUp={(e) => handleFacePointerUp('back', e)}
              >
                <planeGeometry args={[p.width, p.height]} />
                <meshBasicMaterial transparent opacity={0} depthWrite={false} />
              </mesh>
            ))}

            <mesh
              position={[renderedLength / 2 + 0.004, wallHeight / 2, 0]}
              rotation={[0, Math.PI / 2, 0]}
              onClick={(e) => handleFaceClick('end', e)}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHoveredSide('end');
              }}
              onPointerOut={() => setHoveredSide(null)}
              onPointerUp={(e) => handleFacePointerUp('end', e)}
            >
              <planeGeometry args={[thickness, wallHeight]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>

            <mesh
              position={[-renderedLength / 2 - 0.004, wallHeight / 2, 0]}
              rotation={[0, -Math.PI / 2, 0]}
              onClick={(e) => handleFaceClick('start', e)}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHoveredSide('start');
              }}
              onPointerOut={() => setHoveredSide(null)}
              onPointerUp={(e) => handleFacePointerUp('start', e)}
            >
              <planeGeometry args={[thickness, wallHeight]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
          </>
        )}

        {!isTopView &&
          effectiveOpenings
            .filter((op) => op.renderFrame !== false)
            .map((op) => (
              <WallOpeningFrame
                key={op.id}
                opening={op}
                totalWallLength={renderedLength}
                wallThickness={thickness}
                isSelected={!isInteractiveFloorMode && selectedOpeningId === op.id}
                onSelect={() => {
                  if (!isInteractiveFloorMode) onSelectOpening(wall.id, op.id);
                }}
              />
            ))}
      </group>

      {!isInteractiveFloorMode &&
        showVertexHandles &&
        (isWallSelected ||
          isTopView ||
          isStartVertexSelected ||
          isEndVertexSelected) && (
          <>
            <mesh
              position={[
                wall.start[0],
                isTopView ? 0.34 : wallHeight + 0.08,
                wall.start[1],
              ]}
              onClick={(e) => {
                e.stopPropagation();
                if (e.delta > 4) return;
                onSelectWall(wall.id);
                onSelectWallVertex?.({ wallId: wall.id, endKey: 'start' });
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectWall(wall.id);
                onSelectWallVertex?.({ wallId: wall.id, endKey: 'start' });
                onStartDragVertex?.(wall.id, 'start', e);
              }}
            >
              <sphereGeometry
                args={[isStartVertexSelected ? 0.13 : 0.095, 16, 16]}
              />
              <meshStandardMaterial
                color={isStartVertexSelected ? '#f59e0b' : '#38bdf8'}
                emissive={isStartVertexSelected ? '#d97706' : '#0284c7'}
                emissiveIntensity={0.4}
              />
            </mesh>

            <mesh
              position={[
                wall.end[0],
                isTopView ? 0.34 : wallHeight + 0.08,
                wall.end[1],
              ]}
              onClick={(e) => {
                e.stopPropagation();
                if (e.delta > 4) return;
                onSelectWall(wall.id);
                onSelectWallVertex?.({ wallId: wall.id, endKey: 'end' });
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectWall(wall.id);
                onSelectWallVertex?.({ wallId: wall.id, endKey: 'end' });
                onStartDragVertex?.(wall.id, 'end', e);
              }}
            >
              <sphereGeometry
                args={[isEndVertexSelected ? 0.13 : 0.095, 16, 16]}
              />
              <meshStandardMaterial
                color={isEndVertexSelected ? '#f59e0b' : '#38bdf8'}
                emissive={isEndVertexSelected ? '#d97706' : '#0284c7'}
                emissiveIntensity={0.4}
              />
            </mesh>
          </>
        )}
    </group>
  );
}

/* =========================================================================
   ПРЕДВАРИТЕЛНО ГЕНЕРИРАНИ 3D ПАРАПЕТИ ЗА ТЕРАСИ
   ========================================================================= */

function TerraceRailingSegmentMesh({
  segment,
  railing,
  isTopView,
}: {
  segment: TerraceRailingSegment;
  railing: TerraceRailingConfig;
  isTopView: boolean;
}) {
  const dx = segment.end[0] - segment.start[0];
  const dz = segment.end[1] - segment.start[1];
  const length = Math.max(0.08, Math.hypot(dx, dz));
  const angleRad = Math.atan2(dz, dx);
  const midX = (segment.start[0] + segment.end[0]) / 2;
  const midZ = (segment.start[1] + segment.end[1]) / 2;

  const h = isTopView ? 0.24 : Math.max(0.5, Math.min(2.2, railing.heightM || 1.05));
  const style = railing.style || 'glass';
  const mainColor = railing.color || (style === 'solid' ? '#f1f5f9' : '#334155');
  const glassTint = railing.glassTint || '#bae6fd';
  const glassOpacity =
    typeof railing.glassOpacity === 'number' ? railing.glassOpacity : 0.34;

  const postPositions = useMemo(() => {
    const numSpans = Math.max(1, Math.round(length / 1.2));
    const list: number[] = [];
    for (let i = 0; i <= numSpans; i++) {
      list.push(-length / 2 + (length * i) / numSpans);
    }
    return list;
  }, [length]);

  const balusterPositions = useMemo(() => {
    if (style !== 'metal-bars') return [];
    const count = Math.max(2, Math.floor(length / 0.11));
    const list: number[] = [];
    for (let i = 1; i < count; i++) {
      list.push(-length / 2 + (length * i) / count);
    }
    return list;
  }, [length, style]);

  if (style === 'solid') {
    const wallT = 0.14;
    const capH = 0.045;
    const bodyH = Math.max(0.2, h - capH);

    return (
      <group position={[midX, 0, midZ]} rotation={[0, -angleRad, 0]}>
        <mesh position={[0, bodyH / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[length + wallT * 0.6, bodyH, wallT]} />
          <meshStandardMaterial color={mainColor} roughness={0.82} metalness={0.04} />
        </mesh>
        <mesh position={[0, bodyH + capH / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[length + wallT + 0.04, capH, wallT + 0.05]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.55} metalness={0.12} />
        </mesh>
      </group>
    );
  }

  if (style === 'metal-bars') {
    const postSize = 0.045;
    const railH = 0.035;
    const bottomRailY = 0.08;
    const topRailY = h - railH / 2;
    const barH = Math.max(0.1, topRailY - bottomRailY);

    return (
      <group position={[midX, 0, midZ]} rotation={[0, -angleRad, 0]}>
        {postPositions.map((px, idx) => (
          <mesh key={`post-${idx}`} position={[px, h / 2, 0]} castShadow>
            <boxGeometry args={[postSize, h, postSize]} />
            <meshStandardMaterial
              color={mainColor}
              roughness={0.4}
              metalness={0.75}
            />
          </mesh>
        ))}

        <mesh position={[0, topRailY, 0]} castShadow>
          <boxGeometry args={[length + postSize, railH, 0.055]} />
          <meshStandardMaterial
            color={mainColor}
            roughness={0.35}
            metalness={0.8}
          />
        </mesh>

        <mesh position={[0, bottomRailY, 0]} castShadow>
          <boxGeometry args={[length, 0.025, 0.035]} />
          <meshStandardMaterial
            color={mainColor}
            roughness={0.4}
            metalness={0.75}
          />
        </mesh>

        {!isTopView &&
          balusterPositions.map((bx, idx) => (
            <mesh
              key={`bar-${idx}`}
              position={[bx, bottomRailY + barH / 2, 0]}
              castShadow
            >
              <boxGeometry args={[0.014, barH, 0.014]} />
              <meshStandardMaterial
                color={mainColor}
                roughness={0.42}
                metalness={0.75}
              />
            </mesh>
          ))}
      </group>
    );
  }

  const isFramed = style === 'glass-framed';
  const postSize = isFramed ? 0.048 : 0.038;
  const handrailH = 0.036;
  const bottomShoeH = isFramed ? 0.045 : 0.035;
  const glassBottomY = bottomShoeH;
  const glassTopY = h - handrailH;
  const glassH = Math.max(0.15, glassTopY - glassBottomY);

  return (
    <group position={[midX, 0, midZ]} rotation={[0, -angleRad, 0]}>
      <mesh position={[0, bottomShoeH / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[length + postSize, bottomShoeH, 0.05]} />
        <meshStandardMaterial
          color={mainColor}
          roughness={0.35}
          metalness={0.82}
        />
      </mesh>

      {postPositions.map((px, idx) => (
        <mesh key={`gpost-${idx}`} position={[px, h / 2, 0]} castShadow>
          <boxGeometry args={[postSize, h, postSize]} />
          <meshStandardMaterial
            color={mainColor}
            roughness={0.35}
            metalness={0.82}
          />
        </mesh>
      ))}

      <mesh position={[0, h - handrailH / 2, 0]} castShadow>
        <boxGeometry args={[length + postSize + 0.02, handrailH, 0.06]} />
        <meshStandardMaterial
          color={mainColor}
          roughness={0.3}
          metalness={0.85}
        />
      </mesh>

      {isFramed && !isTopView && (
        <mesh position={[0, glassBottomY + glassH * 0.5, 0]}>
          <boxGeometry args={[length, 0.025, 0.035]} />
          <meshStandardMaterial
            color={mainColor}
            roughness={0.35}
            metalness={0.82}
          />
        </mesh>
      )}

      {!isTopView && (
        <mesh position={[0, glassBottomY + glassH / 2, 0]}>
          <boxGeometry args={[Math.max(0.05, length - 0.02), glassH, 0.014]} />
          <meshPhysicalMaterial
            color={glassTint}
            transparent
            opacity={glassOpacity}
            roughness={0.08}
            metalness={0.08}
            transmission={0.5}
          />
        </mesh>
      )}
    </group>
  );
}

interface FloorZoneItemProps {
  zone: FloorZone;
  allWalls: WallSegment[];
  textures: CatalogTexture[];
  ceilingHeightM: number;
  isTopView: boolean;
  isInteractiveFloorMode: boolean;
  isSelected: boolean;
  isSurfaceSelected: boolean;
  draggedTextureId: string | null;
  selectedFloorVertex?: SelectedFloorVertex | null;
  onSelectSurface?: (target: SurfaceTarget, additive: boolean) => void;
  onSelectFloorZone?: (zoneId: string | null) => void;
  onSelectFloorVertex?: (vertex: SelectedFloorVertex | null) => void;
  onDropTextureOnSurface?: (target: SurfaceTarget, textureId: string) => void;
}

function FloorZoneItem({
  zone,
  allWalls,
  textures,
  ceilingHeightM,
  isTopView,
  isInteractiveFloorMode,
  isSelected,
  isSurfaceSelected,
  draggedTextureId,
  selectedFloorVertex,
  onSelectSurface,
  onSelectFloorZone,
  onSelectFloorVertex,
  onDropTextureOnSurface,
}: FloorZoneItemProps) {
  const [hovered, setHovered] = useState(false);

  const isTerrace = Boolean(zone.isTerrace);
  const slabThickness = isTerrace
    ? Math.max(0.05, zone.slabThicknessM ?? 0.14)
    : 0;

  const { geometry, slabGeometry, widthM, depthM } = useMemo(() => {
    if (zone.points.length < 3) {
      return { geometry: null, slabGeometry: null, widthM: 1, depthM: 1 };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const [x, z] of zone.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const shape = new THREE.Shape();
    shape.moveTo(zone.points[0][0], -zone.points[0][1]);
    for (let i = 1; i < zone.points.length; i++) {
      shape.lineTo(zone.points[i][0], -zone.points[i][1]);
    }
    shape.closePath();

    const geom = new THREE.ShapeGeometry(shape);
    geom.rotateX(-Math.PI / 2);

    const pos = geom.attributes.position;
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vz = pos.getZ(i);
      uvs[i * 2] = vx - minX;
      uvs[i * 2 + 1] = vz - minZ;
    }
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.computeVertexNormals();

    let extrudeGeom: THREE.ExtrudeGeometry | null = null;
    if (isTerrace && slabThickness > 0.01) {
      extrudeGeom = new THREE.ExtrudeGeometry(shape, {
        depth: slabThickness,
        bevelEnabled: false,
      });
      extrudeGeom.rotateX(-Math.PI / 2);
      extrudeGeom.computeVertexNormals();
    }

    return {
      geometry: geom,
      slabGeometry: extrudeGeom,
      widthM: Math.max(0.2, maxX - minX),
      depthM: Math.max(0.2, maxZ - minZ),
    };
  }, [zone.points, isTerrace, slabThickness]);

  useEffect(() => {
    return () => {
      geometry?.dispose();
      slabGeometry?.dispose();
    };
  }, [geometry, slabGeometry]);

  const zoneTex = useMemo(
    () => textures.find((t) => t.id === zone.textureId) ?? null,
    [textures, zone.textureId]
  );

  const mat = usePbrSurfaceMaterial({
    color: zone.color || (isTerrace ? '#94a3b8' : '#b08968'),
    texture: zoneTex,
    surfaceWidthM: 1,
    surfaceHeightM: 1,
    uvw: {
      ...zone.uvw,
      rotationDeg: zone.uvw?.rotationDeg ?? zone.textureRotationDeg ?? 0,
    },
    defaultRoughness: zone.roughness ?? (isTerrace ? 0.72 : 0.55),
    defaultMetalness: zone.metalness ?? 0.05,
  });

  const railingSegments = useMemo(() => {
    if (!isTerrace) return [];
    const effectiveZone: FloorZone = {
      ...zone,
      railing: zone.railing ?? createDefaultTerraceRailing('glass'),
    };
    return getTerraceRailingSegments(effectiveZone, allWalls);
  }, [isTerrace, zone, allWalls]);

  const activeRailing = useMemo(
    () => zone.railing ?? createDefaultTerraceRailing('glass'),
    [zone.railing]
  );

  if (!geometry || widthM <= 0 || depthM <= 0) return null;

  const emissive =
    draggedTextureId && hovered
      ? '#10b981'
      : !isInteractiveFloorMode && (isSurfaceSelected || isSelected)
        ? '#0284c7'
        : '#000000';

  const emissiveIntensity =
    draggedTextureId && hovered
      ? 0.4
      : !isInteractiveFloorMode && (isSurfaceSelected || isSelected)
        ? 0.2
        : 0;

  const pinY = isTopView ? 0.36 : Math.max(0.2, ceilingHeightM) + 0.08;

  return (
    <group>
      {isTerrace && slabGeometry && (
        <mesh
          geometry={slabGeometry}
          position={[0, -slabThickness + 0.003, 0]}
          castShadow
          receiveShadow
        >
          <meshStandardMaterial
            color="#cbd5e1"
            roughness={0.85}
            metalness={0.05}
          />
        </mesh>
      )}

      <mesh
        geometry={geometry}
        position={[0, 0.005, 0]}
        receiveShadow
        onClick={(e) => {
          if (isInteractiveFloorMode) return;
          e.stopPropagation();
          if (e.delta > 4) return;
          const additive = e.shiftKey || e.ctrlKey || e.metaKey;
          if (onSelectSurface) {
            onSelectSurface({ kind: 'floor', zoneId: zone.id }, additive);
          } else {
            onSelectFloorZone?.(zone.id);
          }
        }}
        onPointerOver={(e) => {
          if (isInteractiveFloorMode) return;
          e.stopPropagation();
          setHovered(true);
        }}
        onPointerOut={() => setHovered(false)}
        onPointerUp={(e) => {
          if (isInteractiveFloorMode) return;
          if (!draggedTextureId || !onDropTextureOnSurface) return;
          e.stopPropagation();
          onDropTextureOnSurface(
            { kind: 'floor', zoneId: zone.id },
            draggedTextureId
          );
        }}
      >
        <meshStandardMaterial
          key={`fz-${mat.map?.uuid ?? 'none'}-${mat.bumpMap?.uuid ?? 'nb'}-${mat.roughnessMap?.uuid ?? 'nr'}`}
          color={mat.color}
          map={mat.map}
          bumpMap={mat.bumpMap}
          bumpScale={mat.bumpScale}
          normalMap={mat.normalMap}
          roughnessMap={mat.roughnessMap}
          roughness={mat.roughness}
          metalness={mat.metalness}
          envMapIntensity={mat.envMapIntensity}
          emissive={emissive}
          emissiveIntensity={emissiveIntensity}
          side={THREE.DoubleSide}
        />
      </mesh>

      {isTerrace &&
        activeRailing.enabled &&
        railingSegments.map((seg) => (
          <TerraceRailingSegmentMesh
            key={`rail-${zone.id}-${seg.edgeIndex}`}
            segment={seg}
            railing={activeRailing}
            isTopView={isTopView}
          />
        ))}

      {!isInteractiveFloorMode &&
        isSelected &&
        zone.points.map((pt, idx) => {
          const isVSelected =
            selectedFloorVertex?.zoneId === zone.id &&
            selectedFloorVertex?.pointIndex === idx;
          return (
            <mesh
              key={`fz-handle-${idx}`}
              position={[pt[0], pinY, pt[1]]}
              onClick={(e) => {
                e.stopPropagation();
                if (e.delta > 4) return;
                onSelectFloorVertex?.({ zoneId: zone.id, pointIndex: idx });
              }}
            >
              <sphereGeometry args={[isVSelected ? 0.13 : 0.095, 16, 16]} />
              <meshStandardMaterial
                color={isVSelected ? '#f59e0b' : isTerrace ? '#0ea5e9' : '#10b981'}
                emissive={
                  isVSelected ? '#d97706' : isTerrace ? '#0284c7' : '#059669'
                }
                emissiveIntensity={0.45}
              />
            </mesh>
          );
        })}
    </group>
  );
}

function AutoClosedFloorPolygon({
  points,
  isInteractiveFloorMode,
  draggedTextureId,
  onMaterializeAutoFloorZone,
}: {
  points: [number, number][];
  isInteractiveFloorMode: boolean;
  draggedTextureId: string | null;
  onMaterializeAutoFloorZone?: (
    points: [number, number][],
    options?: {
      textureId?: string | null;
      selectZone?: boolean;
      additive?: boolean;
    }
  ) => string | null;
}) {
  const [hovered, setHovered] = useState(false);

  const geometry = useMemo(() => {
    if (points.length < 3) return null;
    const shape = new THREE.Shape();
    shape.moveTo(points[0][0], -points[0][1]);
    for (let i = 1; i < points.length; i++) {
      shape.lineTo(points[i][0], -points[i][1]);
    }
    shape.closePath();
    const geom = new THREE.ShapeGeometry(shape);
    geom.rotateX(-Math.PI / 2);
    geom.computeVertexNormals();
    return geom;
  }, [points]);

  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  if (!geometry) return null;

  return (
    <mesh
      geometry={geometry}
      position={[0, 0.002, 0]}
      receiveShadow
      onClick={(e) => {
        if (isInteractiveFloorMode) return;
        e.stopPropagation();
        if (e.delta > 4) return;
        const additive = e.shiftKey || e.ctrlKey || e.metaKey;
        onMaterializeAutoFloorZone?.(points, { selectZone: true, additive });
      }}
      onPointerOver={(e) => {
        if (isInteractiveFloorMode) return;
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={() => setHovered(false)}
      onPointerUp={(e) => {
        if (isInteractiveFloorMode) return;
        if (!draggedTextureId || !onMaterializeAutoFloorZone) return;
        e.stopPropagation();
        onMaterializeAutoFloorZone(points, {
          textureId: draggedTextureId,
          selectZone: true,
        });
      }}
    >
      <meshStandardMaterial
        color={draggedTextureId && hovered ? '#34d399' : '#334155'}
        roughness={0.85}
        metalness={0.05}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

interface StandaloneOpeningItemProps {
  opening: StandaloneOpening;
  isInteractiveFloorMode: boolean;
  isSelected: boolean;
  onSelect: () => void;
  onStartDrag?: (e: ThreeEvent<PointerEvent>) => void;
}

function StandaloneOpeningItem({
  opening,
  isInteractiveFloorMode,
  isSelected,
  onSelect,
  onStartDrag,
}: StandaloneOpeningItemProps) {
  const rotRad = (opening.rotationDeg * Math.PI) / 180;
  const w = Math.max(0.2, opening.widthM);
  const h = Math.max(0.2, opening.heightM);
  const t = Math.max(0.05, opening.thicknessM);
  const yCenter = opening.sillHeightM + h / 2;
  const frameT = 0.05;
  const color = isSelected ? '#38bdf8' : opening.frameColor || '#f1f5f9';

  return (
    <group
      position={[opening.position[0], yCenter, opening.position[1]]}
      rotation={[0, -rotRad, 0]}
      onClick={(e) => {
        if (isInteractiveFloorMode) return;
        e.stopPropagation();
        if (e.delta > 4) return;
        onSelect();
      }}
      onPointerDown={(e) => {
        if (isInteractiveFloorMode) return;
        e.stopPropagation();
        onSelect();
        onStartDrag?.(e);
      }}
    >
      <mesh position={[-w / 2 + frameT / 2, 0, 0]} castShadow>
        <boxGeometry args={[frameT, h, t + 0.02]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
      <mesh position={[w / 2 - frameT / 2, 0, 0]} castShadow>
        <boxGeometry args={[frameT, h, t + 0.02]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
      <mesh position={[0, h / 2 - frameT / 2, 0]} castShadow>
        <boxGeometry args={[w, frameT, t + 0.02]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
      {opening.type === 'window' ? (
        <>
          <mesh position={[0, -h / 2 + frameT / 2, 0]} castShadow>
            <boxGeometry args={[w + 0.04, frameT, t + 0.05]} />
            <meshStandardMaterial color={color} roughness={0.45} />
          </mesh>
          <mesh>
            <boxGeometry args={[w - frameT * 2, h - frameT * 2, 0.015]} />
            <meshPhysicalMaterial
              color="#bae6fd"
              transparent
              opacity={0.35}
              roughness={0.1}
            />
          </mesh>
        </>
      ) : (
        <mesh position={[0, -frameT / 2, 0]} castShadow>
          <boxGeometry args={[w - frameT * 2, h - frameT, 0.04]} />
          <meshStandardMaterial color={color} roughness={0.55} />
        </mesh>
      )}
    </group>
  );
}

function FloorplanUnderlayPlane({
  floorplan,
}: {
  floorplan: NonNullable<RoomConfig['floorplan']>;
}) {
  const [tex, setTex] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (!floorplan.imageUrl) {
      setTex(null);
      return;
    }
    let cancelled = false;
    let activeTex: THREE.Texture | null = null;
    loadTextureWithFallback(floorplan.imageUrl, true).then((loaded) => {
      if (cancelled) {
        loaded?.dispose();
        return;
      }
      if (loaded) {
        loaded.wrapS = THREE.ClampToEdgeWrapping;
        loaded.wrapT = THREE.ClampToEdgeWrapping;
      }
      activeTex = loaded;
      setTex(loaded);
    });
    return () => {
      cancelled = true;
      activeTex?.dispose();
    };
  }, [floorplan.imageUrl]);

  if (!floorplan.visible || !tex) return null;

  return (
    <mesh
      position={[floorplan.offsetX, 0.0015, floorplan.offsetZ]}
      rotation={[-Math.PI / 2, 0, -(floorplan.rotationDeg * Math.PI) / 180]}
    >
      <planeGeometry args={[floorplan.widthM, floorplan.depthM]} />
      <meshBasicMaterial
        map={tex}
        transparent
        opacity={floorplan.opacity}
        depthWrite={false}
      />
    </mesh>
  );
}

export function RoomMesh({
  room,
  models = [],
  sceneObjects = [],
  textures,
  isTopView = false,
  showVertexHandles = true,
  show2DDoorSwings = true,
  selectedWallId,
  selectedOpeningId,
  selectedStandaloneOpeningId,
  selectedFloorZoneId,
  selectedSurfaces,
  draggedTextureId,
  selectedWallVertex,
  selectedFloorVertex = null,
  linkedVertexJoint = true,
  autoStraightenVertices = true,
  onSelectWall,
  onSelectSurface,
  onClearSurfaceSelection,
  onDropTextureOnSurface,
  onMaterializeAutoFloorZone,
  onSelectOpening,
  onSelectStandaloneOpening,
  onSelectFloorZone,
  onSelectWallVertex,
  onSelectFloorVertex,
  onUpdateStandaloneOpening,
  onCommitWallsFromVertex,
  onCommitFloorZonesFromVertex,
  onDraggingChange,
  isDrawingWalls = false,
  draftPoints = [],
  hoverPoint = null,
  onHoverPointChange,
  onFloorDrawClick,
  isDrawingFloorZone = false,
  zoneDraftPoints = [],
  onFloorZoneDrawClick,
  isCalibratingPlan = false,
  calibPoints = [],
  onCalibFloorClick,
  onStartDragVertex,
  onStartDragStandaloneOpening,
}: RoomMeshProps) {
  const isInteractiveFloorMode =
    isDrawingWalls || isDrawingFloorZone || isCalibratingPlan;

  const [liveWalls, setLiveWalls] = useState<WallSegment[] | null>(null);
  const [liveZones, setLiveZones] = useState<FloorZone[] | null>(null);
  const [liveOpeningPos, setLiveOpeningPos] = useState<{
    id: string;
    pos: [number, number];
  } | null>(null);
  const [activeSnapKind, setActiveSnapKind] = useState<'endpoint' | 'wall' | 'grid'>('grid');

  const [pivotTarget, setPivotTarget] = useState<THREE.Object3D | null>(null);
  const isDraggingPivotRef = useRef(false);
  const dragOriginWallsRef = useRef<WallSegment[] | null>(null);
  const dragOriginVertexPtRef = useRef<[number, number] | null>(null);

  const activeWalls = liveWalls ?? room.walls;
  const activeZones = liveZones ?? room.floorZones ?? [];
  const activeOpenings = useMemo(() => {
    const base = room.openings ?? [];
    if (!liveOpeningPos) return base;
    return base.map((o) =>
      o.id === liveOpeningPos.id ? { ...o, position: liveOpeningPos.pos } : o
    );
  }, [room.openings, liveOpeningPos]);

  const pinY = isTopView ? 0.36 : Math.max(0.2, room.ceilingHeightM) + 0.08;

  const activePivotInfo = useMemo(() => {
    if (selectedWallVertex) {
      const w = activeWalls.find((item) => item.id === selectedWallVertex.wallId);
      if (!w) return null;
      const pt = selectedWallVertex.endKey === 'start' ? w.start : w.end;
      return {
        kind: 'wall-vertex' as const,
        position: [pt[0], pinY, pt[1]] as [number, number, number],
      };
    }

    if (selectedFloorVertex) {
      const z = activeZones.find((item) => item.id === selectedFloorVertex.zoneId);
      const pt = z?.points[selectedFloorVertex.pointIndex];
      if (!z || !pt) return null;
      return {
        kind: 'floor-vertex' as const,
        position: [pt[0], pinY, pt[1]] as [number, number, number],
      };
    }

    if (selectedStandaloneOpeningId) {
      const op = activeOpenings.find((o) => o.id === selectedStandaloneOpeningId);
      if (!op) return null;
      const y = isTopView ? 0.4 : op.sillHeightM + op.heightM / 2;
      return {
        kind: 'opening' as const,
        position: [op.position[0], y, op.position[1]] as [number, number, number],
      };
    }

    return null;
  }, [
    selectedWallVertex,
    selectedFloorVertex,
    selectedStandaloneOpeningId,
    activeWalls,
    activeZones,
    activeOpenings,
    pinY,
    isTopView,
  ]);

  useEffect(() => {
    if (!pivotTarget || !activePivotInfo || isDraggingPivotRef.current) return;
    pivotTarget.position.set(
      activePivotInfo.position[0],
      activePivotInfo.position[1],
      activePivotInfo.position[2]
    );
  }, [pivotTarget, activePivotInfo]);

  const computeUpdatedWallsForVertex = (
    baseWalls: WallSegment[],
    origPt: [number, number] | null,
    rawX: number,
    rawZ: number
  ): WallSegment[] => {
    if (!selectedWallVertex) return baseWalls;
    const targetWall = baseWalls.find((w) => w.id === selectedWallVertex.wallId);
    if (!targetWall) return baseWalls;

    let [nx, nz] = snapPointToRoom(
      rawX,
      rawZ,
      baseWalls,
      selectedWallVertex.wallId,
      selectedWallVertex.endKey
    );

    if (autoStraightenVertices) {
      const fixedPt =
        selectedWallVertex.endKey === 'start'
          ? targetWall.end
          : targetWall.start;
      [nx, nz] = applyOrthogonalSnap(fixedPt, [nx, nz]);
    }

    return baseWalls.map((w) => {
      if (w.id === selectedWallVertex.wallId) {
        return selectedWallVertex.endKey === 'start'
          ? { ...w, start: [nx, nz] }
          : { ...w, end: [nx, nz] };
      }

      if (linkedVertexJoint && origPt) {
        const startMatches =
          Math.hypot(w.start[0] - origPt[0], w.start[1] - origPt[1]) < 0.04;
        const endMatches =
          Math.hypot(w.end[0] - origPt[0], w.end[1] - origPt[1]) < 0.04;
        if (startMatches || endMatches) {
          return {
            ...w,
            start: startMatches ? [nx, nz] : w.start,
            end: endMatches ? [nx, nz] : w.end,
          };
        }
      }

      return w;
    });
  };

  const computeUpdatedZonesForVertex = (
    baseZones: FloorZone[],
    rawX: number,
    rawZ: number
  ): FloorZone[] => {
    if (!selectedFloorVertex) return baseZones;
    const [nx, nz] = snapPointToRoom(rawX, rawZ, room.walls);
    return baseZones.map((z) => {
      if (z.id !== selectedFloorVertex.zoneId) return z;
      return {
        ...z,
        points: z.points.map((pt, idx) =>
          idx === selectedFloorVertex.pointIndex ? [nx, nz] : pt
        ),
      };
    });
  };

  const handlePivotMouseDown = () => {
    isDraggingPivotRef.current = true;
    onDraggingChange?.(true);

    if (selectedWallVertex) {
      dragOriginWallsRef.current = room.walls;
      const w = room.walls.find((item) => item.id === selectedWallVertex.wallId);
      dragOriginVertexPtRef.current = w
        ? selectedWallVertex.endKey === 'start'
          ? [...w.start]
          : [...w.end]
        : null;
    }
  };

  const handlePivotChange = () => {
    if (!isDraggingPivotRef.current || !pivotTarget || !activePivotInfo) return;
    const { x, z } = pivotTarget.position;

    if (activePivotInfo.kind === 'wall-vertex') {
      const base = dragOriginWallsRef.current ?? room.walls;
      const updated = computeUpdatedWallsForVertex(
        base,
        dragOriginVertexPtRef.current,
        x,
        z
      );
      setLiveWalls(updated);
    } else if (activePivotInfo.kind === 'floor-vertex') {
      const updated = computeUpdatedZonesForVertex(
        room.floorZones ?? [],
        x,
        z
      );
      setLiveZones(updated);
    } else if (
      activePivotInfo.kind === 'opening' &&
      selectedStandaloneOpeningId
    ) {
      setLiveOpeningPos({
        id: selectedStandaloneOpeningId,
        pos: [
          Number(snapCoord(x, 0.05).toFixed(3)),
          Number(snapCoord(z, 0.05).toFixed(3)),
        ],
      });
    }
  };

  const handlePivotMouseUp = () => {
    if (!isDraggingPivotRef.current) return;
    isDraggingPivotRef.current = false;
    onDraggingChange?.(false);

    if (liveWalls) {
      onCommitWallsFromVertex?.(liveWalls);
      setLiveWalls(null);
    }
    dragOriginWallsRef.current = null;
    dragOriginVertexPtRef.current = null;

    if (liveZones) {
      onCommitFloorZonesFromVertex?.(liveZones);
      setLiveZones(null);
    }

    if (liveOpeningPos && selectedStandaloneOpeningId) {
      onUpdateStandaloneOpening?.(selectedStandaloneOpeningId, {
        position: liveOpeningPos.pos,
      });
      setLiveOpeningPos(null);
    }
  };

  const closedRoomPolys = useMemo(
    () => findClosedRoomPolygons(activeWalls),
    [activeWalls]
  );

  const uncoveredAutoPolys = useMemo(() => {
    if (activeZones.length === 0) return closedRoomPolys;
    return closedRoomPolys.filter((poly) => {
      const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
      const cz = poly.reduce((s, p) => s + p[1], 0) / poly.length;
      return !activeZones.some((z) => {
        if (z.points.length < 3) return false;
        const zcx = z.points.reduce((s, p) => s + p[0], 0) / z.points.length;
        const zcz = z.points.reduce((s, p) => s + p[1], 0) / z.points.length;
        return Math.hypot(cx - zcx, cz - zcz) < 0.25;
      });
    });
  }, [closedRoomPolys, activeZones]);

  const ceilingGeometries = useMemo(() => {
    if (!room.showCeiling || isTopView) return [];
    return closedRoomPolys.map((pts) => {
      const shape = new THREE.Shape();
      shape.moveTo(pts[0][0], -pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        shape.lineTo(pts[i][0], -pts[i][1]);
      }
      shape.closePath();
      const geom = new THREE.ShapeGeometry(shape);
      geom.rotateX(Math.PI / 2);
      return geom;
    });
  }, [room.showCeiling, closedRoomPolys, isTopView]);

  useEffect(() => {
    return () => {
      ceilingGeometries.forEach((g) => g.dispose());
    };
  }, [ceilingGeometries]);

  const activeDraftChain = isDrawingWalls
    ? draftPoints
    : isDrawingFloorZone
      ? zoneDraftPoints
      : isCalibratingPlan
        ? calibPoints
        : [];

  const resolveInteractivePoint = (
    rawX: number,
    rawZ: number,
    altKey: boolean
  ): SnapResult => {
    if (isDrawingWalls) {
      const anchor =
        draftPoints.length > 0 ? draftPoints[draftPoints.length - 1] : null;
      return computeWallDrawCursorPoint(
        rawX,
        rawZ,
        anchor,
        activeWalls,
        draftPoints,
        altKey
      );
    }
    if (isDrawingFloorZone) {
      return snapPointDetailed(rawX, rawZ, activeWalls, zoneDraftPoints);
    }
    return snapPointDetailed(rawX, rawZ, activeWalls);
  };

  return (
    <group>
      {activePivotInfo && !isInteractiveFloorMode && (
        <>
          <group ref={setPivotTarget} position={activePivotInfo.position} />
          {pivotTarget && (
            <TransformControls
              object={pivotTarget}
              mode="translate"
              showY={false}
              size={0.85}
              onMouseDown={handlePivotMouseDown}
              onChange={handlePivotChange}
              onMouseUp={handlePivotMouseUp}
            />
          )}
        </>
      )}

      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.002, 0]}
        receiveShadow
        onPointerMove={(e) => {
          if (!isInteractiveFloorMode) return;
          e.stopPropagation();
          const res = resolveInteractivePoint(e.point.x, e.point.z, e.altKey);
          setActiveSnapKind(res.snapKind);
          onHoverPointChange?.(res.point);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (e.delta > 4) return;
          const res = resolveInteractivePoint(e.point.x, e.point.z, e.altKey);
          const pt = hoverPoint ?? res.point;
          if (isDrawingWalls) {
            onFloorDrawClick?.(pt);
            return;
          }
          if (isDrawingFloorZone) {
            onFloorZoneDrawClick?.(pt);
            return;
          }
          if (isCalibratingPlan) {
            onCalibFloorClick?.(pt);
            return;
          }
          onSelectWall(null);
          onSelectStandaloneOpening(null);
          onSelectFloorZone?.(null);
          onSelectWallVertex?.(null);
          onSelectFloorVertex?.(null);
          onClearSurfaceSelection?.();
        }}
      >
        <planeGeometry args={[80, 80]} />
        <meshStandardMaterial color="#1e293b" roughness={0.95} metalness={0.02} />
      </mesh>

      {isInteractiveFloorMode &&
        activeWalls.map((w) => (
          <group key={`snap-anchors-${w.id}`}>
            <mesh position={[w.start[0], pinY - 0.01, w.start[1]]}>
              <sphereGeometry args={[0.065, 12, 12]} />
              <meshBasicMaterial color="#64748b" transparent opacity={0.75} />
            </mesh>
            <mesh position={[w.end[0], pinY - 0.01, w.end[1]]}>
              <sphereGeometry args={[0.065, 12, 12]} />
              <meshBasicMaterial color="#64748b" transparent opacity={0.75} />
            </mesh>
          </group>
        ))}

      {isInteractiveFloorMode && (
        <>
          {activeDraftChain.map((pt, idx) => (
            <mesh key={`draft-pt-${idx}`} position={[pt[0], pinY, pt[1]]}>
              <sphereGeometry args={[idx === 0 ? 0.13 : 0.09, 16, 16]} />
              <meshStandardMaterial
                color={idx === 0 ? '#10b981' : '#38bdf8'}
                emissive={idx === 0 ? '#059669' : '#0284c7'}
                emissiveIntensity={0.5}
              />
            </mesh>
          ))}
          {hoverPoint && (
            <group position={[hoverPoint[0], pinY, hoverPoint[1]]}>
              <mesh>
                <sphereGeometry
                  args={[activeSnapKind === 'endpoint' ? 0.12 : 0.09, 16, 16]}
                />
                <meshStandardMaterial
                  color={
                    activeSnapKind === 'endpoint'
                      ? '#10b981'
                      : activeSnapKind === 'wall'
                        ? '#38bdf8'
                        : '#f59e0b'
                  }
                  emissive={
                    activeSnapKind === 'endpoint'
                      ? '#059669'
                      : activeSnapKind === 'wall'
                        ? '#0284c7'
                        : '#d97706'
                  }
                  emissiveIntensity={0.65}
                />
              </mesh>
              {activeSnapKind !== 'grid' && (
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
                  <ringGeometry args={[0.15, 0.21, 24]} />
                  <meshBasicMaterial
                    color={activeSnapKind === 'endpoint' ? '#34d399' : '#7dd3fc'}
                    side={THREE.DoubleSide}
                  />
                </mesh>
              )}
            </group>
          )}
          {activeDraftChain.length > 0 &&
            hoverPoint &&
            (() => {
              const last = activeDraftChain[activeDraftChain.length - 1];
              const dx = hoverPoint[0] - last[0];
              const dz = hoverPoint[1] - last[1];
              const len = Math.hypot(dx, dz);
              if (len < 0.02) return null;
              return (
                <mesh
                  position={[
                    (last[0] + hoverPoint[0]) / 2,
                    pinY,
                    (last[1] + hoverPoint[1]) / 2,
                  ]}
                  rotation={[0, -Math.atan2(dz, dx), 0]}
                >
                  <boxGeometry args={[len, 0.035, 0.035]} />
                  <meshBasicMaterial color="#38bdf8" />
                </mesh>
              );
            })()}
        </>
      )}

      {room.floorplan && <FloorplanUnderlayPlane floorplan={room.floorplan} />}

      {uncoveredAutoPolys.map((poly, idx) => (
        <AutoClosedFloorPolygon
          key={`auto-floor-${idx}`}
          points={poly}
          isInteractiveFloorMode={isInteractiveFloorMode}
          draggedTextureId={draggedTextureId}
          onMaterializeAutoFloorZone={onMaterializeAutoFloorZone}
        />
      ))}

      {activeZones.map((zone) => (
        <FloorZoneItem
          key={zone.id}
          zone={zone}
          allWalls={activeWalls}
          textures={textures}
          ceilingHeightM={room.ceilingHeightM}
          isTopView={isTopView}
          isInteractiveFloorMode={isInteractiveFloorMode}
          isSelected={selectedFloorZoneId === zone.id}
          isSurfaceSelected={selectedSurfaces.some((s) =>
            isSameSurface(s, { kind: 'floor', zoneId: zone.id })
          )}
          draggedTextureId={draggedTextureId}
          selectedFloorVertex={selectedFloorVertex}
          onSelectSurface={onSelectSurface}
          onSelectFloorZone={onSelectFloorZone}
          onSelectFloorVertex={onSelectFloorVertex}
          onDropTextureOnSurface={onDropTextureOnSurface}
        />
      ))}

      {activeWalls.map((wall) => (
        <WallSegmentItem
          key={wall.id}
          wall={wall}
          allWalls={activeWalls}
          sceneObjects={sceneObjects}
          models={models}
          ceilingHeightM={room.ceilingHeightM}
          textures={textures}
          isTopView={isTopView}
          isInteractiveFloorMode={isInteractiveFloorMode}
          showVertexHandles={showVertexHandles}
          isWallSelected={selectedWallId === wall.id}
          selectedOpeningId={
            selectedWallId === wall.id ? selectedOpeningId : null
          }
          selectedSurfaces={selectedSurfaces}
          draggedTextureId={draggedTextureId}
          selectedWallVertex={selectedWallVertex}
          onSelectWall={onSelectWall}
          onSelectSurface={onSelectSurface}
          onDropTextureOnSurface={onDropTextureOnSurface}
          onSelectOpening={onSelectOpening}
          onSelectWallVertex={onSelectWallVertex}
          onStartDragVertex={onStartDragVertex}
        />
      ))}

      {isTopView &&
        show2DDoorSwings &&
        activeWalls.map((w) => {
          const dx = w.end[0] - w.start[0];
          const dz = w.end[1] - w.start[1];
          const len = Math.hypot(dx, dz);
          if (len < 0.05) return null;
          const ux = dx / len;
          const uz = dz / len;
          const wallYaw = -Math.atan2(dz, dx);
          const { startExt } = getWallJointExtensions(w, activeWalls);

          return getEffectiveWallOpenings(w, activeWalls, sceneObjects, models)
            .filter((op) => op.type === 'door')
            .map((op) => {
              let swing = op.swing ?? 'left-in';
              if (op.id.startsWith('glb-op-')) {
                const instId = op.id.slice('glb-op-'.length);
                const sceneObj = sceneObjects.find(
                  (o) => o.instanceId === instId
                );
                if (sceneObj?.mirrored) {
                  swing = 'right-in';
                }
              }

              const isRight = swing.startsWith('right');
              const isOut = swing.endsWith('out');
              const baseOffset = op.offsetFromStartM - startExt;
              const hingeDist = baseOffset + (isRight ? op.widthM : 0);
              const hx = w.start[0] + ux * hingeDist;
              const hz = w.start[1] + uz * hingeDist;

              const dirSign = isRight ? -1 : 1;
              const sideSign = isOut ? -1 : 1;
              const arcStartAngle =
                dirSign === 1
                  ? sideSign === 1
                    ? 0
                    : -Math.PI / 2
                  : sideSign === 1
                    ? Math.PI / 2
                    : Math.PI;

              return (
                <group
                  key={`door-swing-${w.id}-${op.id}`}
                  position={[hx, 0.04, hz]}
                  rotation={[0, wallYaw, 0]}
                >
                  <mesh
                    position={[0, 0, (sideSign * op.widthM) / 2]}
                    rotation={[-Math.PI / 2, 0, 0]}
                  >
                    <planeGeometry args={[0.025, op.widthM]} />
                    <meshBasicMaterial color="#38bdf8" side={THREE.DoubleSide} />
                  </mesh>
                  <mesh rotation={[-Math.PI / 2, 0, 0]}>
                    <ringGeometry
                      args={[
                        op.widthM - 0.02,
                        op.widthM,
                        24,
                        1,
                        arcStartAngle,
                        Math.PI / 2,
                      ]}
                    />
                    <meshBasicMaterial
                      color="#38bdf8"
                      transparent
                      opacity={0.75}
                      side={THREE.DoubleSide}
                    />
                  </mesh>
                </group>
              );
            });
        })}

      {activeOpenings.map((op) => (
        <StandaloneOpeningItem
          key={op.id}
          opening={op}
          isInteractiveFloorMode={isInteractiveFloorMode}
          isSelected={selectedStandaloneOpeningId === op.id}
          onSelect={() => onSelectStandaloneOpening(op.id)}
          onStartDrag={(e) => onStartDragStandaloneOpening?.(op.id, e)}
        />
      ))}

      {ceilingGeometries.map((geom, idx) => (
        <mesh
          key={`ceiling-${idx}`}
          geometry={geom}
          position={[0, room.ceilingHeightM, 0]}
          receiveShadow
        >
          <meshStandardMaterial
            color={room.ceilingColor || '#f8fafc'}
            roughness={0.92}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </group>
  );
}

export default RoomMesh;