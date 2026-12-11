import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ParametricFurnitureMesh } from './ParametricFurnitureMesh';
import {
  Environment,
  Grid,
  Html,
  Lightformer,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
  TransformControls,
} from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type {
  CatalogModel,
  CatalogTexture,
  SceneObject,
  TransformTool,
} from '../types/editor';
import {
  DEFAULT_OVERLAY_SETTINGS,
  findClosedRoomPolygons,
  getWallLengthM,
} from '../types/room';
import type {
  FloorZone,
  RoomConfig,
  SelectedFloorVertex,
  SelectedWallVertex,
  StandaloneOpening,
  SurfaceTarget,
  ViewportOverlaySettings,
  WallSegment,
} from '../types/room';
import { RoomMesh } from './RoomMesh';
import { SceneItemMesh } from './SceneItemMesh';
import type { DiscoveredMaterialSlot } from './SceneItemMesh';
import type {
  RenderCaptureRequest,
  RenderCaptureResult,
} from './ExportRenderModal';
import {
  snapFurnitureToWalls,
  type WallDistanceGuide,
} from '../utils/furnitureSnap';
import { FurnitureWallGuides } from './FurnitureWallGuides';

export type ViewportCameraMode = '3d' | 'top';

export interface MeasurementRecord {
  id: string;
  start: [number, number];
  end: [number, number];
  distanceM: number;
}

export interface WalkthroughRequest {
  eyeHeightM: number;
  fovDeg: number;
  seq: number;
}

export interface GroupTransformUpdate {
  instanceId: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
}

interface ItemWrapperRegistry {
  [instanceId: string]: THREE.Group | undefined;
}

interface ItemWrapperRegistryRef {
  current: ItemWrapperRegistry;
}

interface Viewport3DProps {
  room: RoomConfig;
  viewMode?: ViewportCameraMode;
  overlaySettings?: ViewportOverlaySettings;
  snapEnabled?: boolean;
  isMeasuring?: boolean;
  isGuest?: boolean;
  selectedWallId?: string | null;
  selectedOpeningId?: string | null;
  selectedStandaloneOpeningId?: string | null;
  selectedFloorZoneId?: string | null;
  selectedSurfaces?: SurfaceTarget[];
  draggedTextureId?: string | null;
  selectedWallVertex?: SelectedWallVertex | null;
  selectedFloorVertex?: SelectedFloorVertex | null;
  linkedVertexJoint?: boolean;
  autoStraightenVertices?: boolean;
  walkthroughRequest?: WalkthroughRequest | null;
  onCaptureBridgeReady?: (
    handler: ((req: RenderCaptureRequest) => Promise<RenderCaptureResult>) | null
  ) => void;
  onRoomCeilingToggle?: (showCeiling: boolean) => void;
  onSelectWall?: (wallId: string | null) => void;
  onInlineUpdateWallLength?: (wallId: string, nextLengthM: number) => void;
  onSelectSurface?: (target: SurfaceTarget, additive: boolean) => void;
  onClearSurfaceSelection?: () => void;
  onDropTextureOnSurface?: (target: SurfaceTarget, textureId: string) => void;
  onDropCatalogModel?: (modelId: string, position: [number, number, number]) => void;
  onMaterializeAutoFloorZone?: (
    points: [number, number][],
    options?: { textureId?: string | null; selectZone?: boolean; additive?: boolean }
  ) => string | null;
  onSelectOpening?: (wallId: string, openingId: string) => void;
  onSelectStandaloneOpening?: (openingId: string | null) => void;
  onSelectFloorZone?: (zoneId: string | null) => void;
  onSelectWallVertex?: (vertex: SelectedWallVertex | null) => void;
  onSelectFloorVertex?: (vertex: SelectedFloorVertex | null) => void;
  onUpdateStandaloneOpening?: (
    openingId: string,
    patch: Partial<StandaloneOpening>
  ) => void;
  onCommitWallsFromVertex?: (nextWalls: WallSegment[]) => void;
  onCommitFloorZonesFromVertex?: (nextZones: FloorZone[]) => void;
  isDrawingWalls?: boolean;
  draftPoints?: [number, number][];
  hoverPoint?: [number, number] | null;
  onHoverPointChange?: (pt: [number, number] | null) => void;
  onFloorDrawClick?: (point: [number, number]) => void;
  onBreakDrawChain?: () => void;
  isDrawingFloorZone?: boolean;
  zoneDraftPoints?: [number, number][];
  onFloorZoneDrawClick?: (point: [number, number]) => void;
  isCalibratingPlan?: boolean;
  calibPoints?: [number, number][];
  onCalibFloorClick?: (point: [number, number]) => void;
  sceneObjects: SceneObject[];
  models: CatalogModel[];
  textures?: CatalogTexture[];
  selectedInstanceId: string | null;
  selectedInstanceIds?: string[];
  transformTool: TransformTool;
  onSelectObject: (instanceId: string | null, additive?: boolean) => void;
  onMaterialsDiscovered?: (
    instanceId: string,
    slots: DiscoveredMaterialSlot[]
  ) => void;
  onTransformChange: (
    instanceId: string,
    position: [number, number, number],
    rotation: [number, number, number],
    scale: [number, number, number]
  ) => void;
  onGroupTransformChange?: (updates: GroupTransformUpdate[]) => void;
}

interface SegmentDimensionBadge {
  key: string;
  position: [number, number, number];
  lengthM: number;
  isActivePreview: boolean;
}

interface MeasureSnapResult {
  point: [number, number];
  snappedTo: 'wall' | 'furniture' | 'corner' | 'grid';
}

function getItemDimensionsM(
  obj: SceneObject,
  models: CatalogModel[]
): { widthM: number; heightM: number; depthM: number } {
  const sx = Math.abs(obj.scale[0] || 1);
  const sy = Math.abs(obj.scale[1] || 1);
  const sz = Math.abs(obj.scale[2] || 1);

  if (obj.parametric?.kind === 'wardrobe' && obj.parametric.wardrobe) {
    return {
      widthM: Math.max(0.1, ((obj.parametric.wardrobe.widthCm || 120) / 100) * sx),
      heightM: Math.max(0.1, ((obj.parametric.wardrobe.heightCm || 200) / 100) * sy),
      depthM: Math.max(0.1, ((obj.parametric.wardrobe.depthCm || 60) / 100) * sz),
    };
  }
  if (obj.parametric?.kind === 'kitchen' && obj.parametric.kitchen) {
    const k = obj.parametric.kitchen;
    const hCm =
      k.layoutMode === 'tall-column'
        ? k.tallCabinetHeightCm || 215
        : k.layoutMode === 'base-only'
          ? k.baseHeightCm || 85
          : (k.baseHeightCm || 85) +
            (k.backsplashHeightCm || 60) +
            (k.wallCabinetHeightCm || 72);
    return {
      widthM: Math.max(0.1, ((k.widthCm || 200) / 100) * sx),
      heightM: Math.max(0.1, (hCm / 100) * sy),
      depthM: Math.max(0.1, ((k.depthCm || 60) / 100) * sz),
    };
  }

  const model = models.find((m) => m.id === obj.modelId);
  const dims = obj.dimensionsCm ?? model?.dimensionsCm;
  return {
    widthM: Math.max(0.05, ((dims?.width || 80) / 100) * sx),
    heightM: Math.max(0.05, ((dims?.height || 80) / 100) * sy),
    depthM: Math.max(0.05, ((dims?.depth || 80) / 100) * sz),
  };
}

interface GroupTransformGizmoProps {
  items: SceneObject[];
  models: CatalogModel[];
  walls: WallSegment[];
  snapEnabled: boolean;
  transformTool: TransformTool;
  itemWrappersRef: ItemWrapperRegistryRef;
  onCommitGroupTransform: (updates: GroupTransformUpdate[]) => void;
  onDraggingChange: (dragging: boolean) => void;
}

function GroupTransformGizmo({
  items,
  models,
  walls,
  snapEnabled,
  transformTool,
  itemWrappersRef,
  onCommitGroupTransform,
  onDraggingChange,
}: GroupTransformGizmoProps) {
  const [pivotObj, setPivotObj] = useState(null as THREE.Group | null);
  const [wallGuides, setWallGuides] = useState([] as WallDistanceGuide[]);
  const isDraggingRef = useRef(false);

  const dragStartRef = useRef(
    null as {
      pivotPos: THREE.Vector3;
      pivotQuat: THREE.Quaternion;
      pivotScale: THREE.Vector3;
      halfWidthM: number;
      backOffsetM: number;
      itemsSnapshot: Array<{
        instanceId: string;
        position: THREE.Vector3;
        quaternion: THREE.Quaternion;
        scale: THREE.Vector3;
        invStartMatrix: THREE.Matrix4;
      }>;
    } | null
  );

  const resetLiveWrappers = useCallback(() => {
    const registry = itemWrappersRef.current;
    for (const key of Object.keys(registry)) {
      const wrapper = registry[key];
      if (wrapper) {
        wrapper.position.set(0, 0, 0);
        wrapper.quaternion.identity();
        wrapper.scale.set(1, 1, 1);
      }
    }
  }, [itemWrappersRef]);

  useEffect(() => {
    return () => {
      resetLiveWrappers();
    };
  }, [resetLiveWrappers]);

  const bounds = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const obj of items) {
      const { widthM, heightM, depthM } = getItemDimensionsM(obj, models);
      const hw = widthM / 2;
      const hd = depthM / 2;
      const yaw = obj.rotation[1] || 0;
      const cos = Math.abs(Math.cos(yaw));
      const sin = Math.abs(Math.sin(yaw));
      const extX = hw * cos + hd * sin;
      const extZ = hw * sin + hd * cos;

      minX = Math.min(minX, obj.position[0] - extX);
      maxX = Math.max(maxX, obj.position[0] + extX);
      minY = Math.min(minY, obj.position[1]);
      maxY = Math.max(maxY, obj.position[1] + heightM);
      minZ = Math.min(minZ, obj.position[2] - extZ);
      maxZ = Math.max(maxZ, obj.position[2] + extZ);
    }

    if (!Number.isFinite(minX)) {
      return {
        cx: 0,
        cy: 0,
        cz: 0,
        w: 1,
        h: 1,
        d: 1,
      };
    }

    return {
      cx: (minX + maxX) / 2,
      cy: Math.max(0, minY),
      cz: (minZ + maxZ) / 2,
      w: Math.max(0.15, maxX - minX),
      h: Math.max(0.15, maxY - minY),
      d: Math.max(0.15, maxZ - minZ),
    };
  }, [items, models]);

  useEffect(() => {
    if (!pivotObj || isDraggingRef.current) return;
    pivotObj.position.set(bounds.cx, bounds.cy, bounds.cz);
    pivotObj.rotation.set(0, 0, 0);
    pivotObj.scale.set(1, 1, 1);
  }, [pivotObj, bounds.cx, bounds.cy, bounds.cz]);

  const computeSnappedUpdates = (applyLivePreview: boolean): GroupTransformUpdate[] => {
    if (!pivotObj || !dragStartRef.current) return [];
    const snap0 = dragStartRef.current;

    if (pivotObj.position.y < 0) {
      pivotObj.position.y = 0;
    }

    let wallSnapRotated = false;
    if (transformTool === 'translate' && walls.length > 0) {
      const snapped = snapFurnitureToWalls(
        [pivotObj.position.x, pivotObj.position.y, pivotObj.position.z],
        pivotObj.rotation.y,
        walls,
        {
          backOffsetM: snap0.backOffsetM,
          halfWidthM: snap0.halfWidthM,
          snapDistanceM: snapEnabled ? 0.34 : 0,
        }
      );

      if (snapEnabled && snapped.snapped) {
        pivotObj.position.x = snapped.position[0];
        pivotObj.position.z = snapped.position[2];
        if (Math.abs(snapped.rotationY - pivotObj.rotation.y) > 1e-4) {
          pivotObj.rotation.y = snapped.rotationY;
          wallSnapRotated = true;
        }
      }

      if (isDraggingRef.current) {
        setWallGuides(snapped.guides);
      }
    }

    pivotObj.updateMatrixWorld(true);
    const invStartQuat = snap0.pivotQuat.clone().invert();
    const deltaQuat = pivotObj.quaternion.clone().multiply(invStartQuat);
    const shouldApplyRotation = transformTool === 'rotate' || wallSnapRotated;

    const sxRatio = Math.min(8, Math.max(0.15, Math.abs(pivotObj.scale.x)));
    const syRatio = Math.min(8, Math.max(0.15, Math.abs(pivotObj.scale.y)));
    const szRatio = Math.min(8, Math.max(0.15, Math.abs(pivotObj.scale.z)));
    const uniformScaleRatio = (sxRatio + syRatio + szRatio) / 3;

    const targetMat = new THREE.Matrix4();
    const deltaMat = new THREE.Matrix4();
    const livePos = new THREE.Vector3();
    const liveQuat = new THREE.Quaternion();
    const liveScale = new THREE.Vector3();

    const updates: GroupTransformUpdate[] = [];
    for (const entry of snap0.itemsSnapshot) {
      const relPos = entry.position.clone().sub(snap0.pivotPos);

      if (transformTool === 'scale') {
        relPos.multiplyScalar(uniformScaleRatio);
      } else if (shouldApplyRotation) {
        relPos.applyQuaternion(deltaQuat);
      }

      const nextPos = pivotObj.position.clone().add(relPos);
      if (nextPos.y < 0) nextPos.y = 0;

      const nextQuat = shouldApplyRotation
        ? deltaQuat.clone().multiply(entry.quaternion)
        : entry.quaternion.clone();
      const nextEuler = new THREE.Euler().setFromQuaternion(nextQuat, 'XYZ');

      const nextScaleVec =
        transformTool === 'scale'
          ? entry.scale.clone().multiplyScalar(uniformScaleRatio)
          : entry.scale.clone();

      if (applyLivePreview) {
        const wrapper = itemWrappersRef.current[entry.instanceId];
        if (wrapper) {
          targetMat.compose(nextPos, nextQuat, nextScaleVec);
          deltaMat.multiplyMatrices(targetMat, entry.invStartMatrix);
          deltaMat.decompose(livePos, liveQuat, liveScale);
          wrapper.position.copy(livePos);
          wrapper.quaternion.copy(liveQuat);
          wrapper.scale.copy(liveScale);
        }
      }

      updates.push({
        instanceId: entry.instanceId,
        position: [
          Number(nextPos.x.toFixed(4)),
          Number(nextPos.y.toFixed(4)),
          Number(nextPos.z.toFixed(4)),
        ],
        rotation: [
          Number(nextEuler.x.toFixed(4)),
          Number(nextEuler.y.toFixed(4)),
          Number(nextEuler.z.toFixed(4)),
        ],
        scale: [
          Number(Math.abs(nextScaleVec.x).toFixed(4)),
          Number(Math.abs(nextScaleVec.y).toFixed(4)),
          Number(Math.abs(nextScaleVec.z).toFixed(4)),
        ],
      });
    }

    return updates;
  };

  const anyLocked = items.some((it) => Boolean(it.locked));
  if (items.length < 2 || anyLocked) return null;

  return (
    <>
      <group
        ref={setPivotObj}
        position={[bounds.cx, bounds.cy, bounds.cz]}
      >
        <mesh position={[0, bounds.h / 2, 0]}>
          <boxGeometry args={[bounds.w + 0.04, bounds.h + 0.04, bounds.d + 0.04]} />
          <meshBasicMaterial
            color="#2dd4bf"
            wireframe
            transparent
            opacity={0.45}
          />
        </mesh>
      </group>

      {wallGuides.length > 0 && <FurnitureWallGuides guides={wallGuides} />}

      {pivotObj && (
        <TransformControls
          object={pivotObj}
          mode={transformTool}
          showY={transformTool !== 'translate'}
          onMouseDown={() => {
            if (!pivotObj) return;
            isDraggingRef.current = true;
            onDraggingChange(true);
            resetLiveWrappers();
            dragStartRef.current = {
              pivotPos: pivotObj.position.clone(),
              pivotQuat: pivotObj.quaternion.clone(),
              pivotScale: pivotObj.scale.clone(),
              halfWidthM: bounds.w / 2,
              backOffsetM: bounds.d / 2,
              itemsSnapshot: items.map((it) => {
                const pos = new THREE.Vector3(
                  it.position[0],
                  it.position[1],
                  it.position[2]
                );
                const quat = new THREE.Quaternion().setFromEuler(
                  new THREE.Euler(it.rotation[0], it.rotation[1], it.rotation[2])
                );
                const scl = new THREE.Vector3(
                  Math.abs(it.scale[0] || 1),
                  Math.abs(it.scale[1] || 1),
                  Math.abs(it.scale[2] || 1)
                );
                const startMat = new THREE.Matrix4().compose(pos, quat, scl);
                return {
                  instanceId: it.instanceId,
                  position: pos,
                  quaternion: quat,
                  scale: scl,
                  invStartMatrix: startMat.invert(),
                };
              }),
            };
          }}
          onObjectChange={() => {
            computeSnappedUpdates(true);
          }}
          onMouseUp={() => {
            const updates = computeSnappedUpdates(false);
            resetLiveWrappers();
            isDraggingRef.current = false;
            onDraggingChange(false);
            setWallGuides([]);
            dragStartRef.current = null;
            if (updates.length > 0) {
              onCommitGroupTransform(updates);
            }
          }}
        />
      )}
    </>
  );
}

function computePolygonAreaM2(pts: [number, number][]): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) * 0.5;
}

function computePolygonCentroid(pts: [number, number][]): [number, number] {
  if (pts.length === 0) return [0, 0];
  const sx = pts.reduce((acc, p) => acc + p[0], 0);
  const sz = pts.reduce((acc, p) => acc + p[1], 0);
  return [sx / pts.length, sz / pts.length];
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function composite2DTexturedAnnotations(
  baseCanvas: HTMLCanvasElement,
  room: RoomConfig,
  unit: 'm' | 'cm',
  orthoParams: {
    boundsCx: number;
    boundsCz: number;
    halfW: number;
    halfH: number;
  },
  options: {
    showRoomAreas: boolean;
    showWallDimensions: boolean;
    backgroundStyle: 'studio-light' | 'dark-slate';
  }
): string {
  const out = document.createElement('canvas');
  out.width = baseCanvas.width;
  out.height = baseCanvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return baseCanvas.toDataURL('image/png');

  ctx.drawImage(baseCanvas, 0, 0);

  const { boundsCx, boundsCz, halfW, halfH } = orthoParams;
  const isLight = options.backgroundStyle === 'studio-light';
  const uiScale = Math.max(1, out.width / 1200);

  const worldToPixel = (wx: number, wz: number): [number, number] => {
    const px = ((wx - boundsCx) / (2 * halfW) + 0.5) * out.width;
    const py = ((wz - boundsCz) / (2 * halfH) + 0.5) * out.height;
    return [px, py];
  };

  if (options.showWallDimensions) {
    const fontSize = Math.round(13 * uiScale);
    ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const w of room.walls) {
      const len = getWallLengthM(w);
      if (len < 0.15) continue;

      const dx = w.end[0] - w.start[0];
      const dz = w.end[1] - w.start[1];
      const nx = -dz / len;
      const nz = dx / len;
      const offset = (w.thicknessM || 0.15) / 2 + 0.24;

      const wx = (w.start[0] + w.end[0]) / 2 + nx * offset;
      const wz = (w.start[1] + w.end[1]) / 2 + nz * offset;
      const [px, py] = worldToPixel(wx, wz);

      const label =
        unit === 'cm' ? `${Math.round(len * 100)} см` : `${len.toFixed(2)} м`;
      const metrics = ctx.measureText(label);
      const padX = 7 * uiScale;
      const boxW = metrics.width + padX * 2;
      const boxH = 22 * uiScale;

      drawRoundedRectPath(
        ctx,
        px - boxW / 2,
        py - boxH / 2,
        boxW,
        boxH,
        5 * uiScale
      );
      ctx.fillStyle = isLight
        ? 'rgba(255, 255, 255, 0.94)'
        : 'rgba(15, 23, 42, 0.92)';
      ctx.fill();
      ctx.lineWidth = Math.max(1, 1.2 * uiScale);
      ctx.strokeStyle = isLight ? '#0284c7' : '#38bdf8';
      ctx.stroke();

      ctx.fillStyle = isLight ? '#0f172a' : '#f8fafc';
      ctx.fillText(label, px, py + 0.5 * uiScale);
    }
  }

  if (options.showRoomAreas) {
    const labels: Array<{
      name: string;
      areaM2: number;
      center: [number, number];
    }> = [];

    for (const z of room.floorZones ?? []) {
      const area = computePolygonAreaM2(z.points);
      if (area < 0.1) continue;
      labels.push({
        name: z.name,
        areaM2: area,
        center: computePolygonCentroid(z.points),
      });
    }

    const polys = findClosedRoomPolygons(room.walls);
    polys.forEach((poly, idx) => {
      const area = computePolygonAreaM2(poly);
      if (area < 0.2) return;
      const center = computePolygonCentroid(poly);
      const alreadyCovered = labels.some(
        (l) =>
          Math.hypot(l.center[0] - center[0], l.center[1] - center[1]) < 0.35
      );
      if (!alreadyCovered) {
        labels.push({
          name: `Помещение ${idx + 1}`,
          areaM2: area,
          center,
        });
      }
    });

    const titleFont = Math.round(12 * uiScale);
    const areaFont = Math.round(15 * uiScale);

    for (const item of labels) {
      const [px, py] = worldToPixel(item.center[0], item.center[1]);
      const areaText = `${item.areaM2.toFixed(2)} м²`;

      ctx.font = `600 ${titleFont}px sans-serif`;
      const nameW = ctx.measureText(item.name).width;
      ctx.font = `700 ${areaFont}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      const areaW = ctx.measureText(areaText).width;

      const boxW = Math.max(nameW, areaW) + 20 * uiScale;
      const boxH = 40 * uiScale;

      drawRoundedRectPath(
        ctx,
        px - boxW / 2,
        py - boxH / 2,
        boxW,
        boxH,
        7 * uiScale
      );
      ctx.fillStyle = isLight
        ? 'rgba(255, 255, 255, 0.92)'
        : 'rgba(15, 23, 42, 0.88)';
      ctx.fill();
      ctx.lineWidth = Math.max(1, 1.3 * uiScale);
      ctx.strokeStyle = isLight ? '#94a3b8' : '#475569';
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.font = `600 ${titleFont}px sans-serif`;
      ctx.fillStyle = isLight ? '#475569' : '#94a3b8';
      ctx.fillText(item.name, px, py - 8 * uiScale);

      ctx.font = `700 ${areaFont}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      ctx.fillStyle = isLight ? '#0284c7' : '#38bdf8';
      ctx.fillText(areaText, px, py + 9 * uiScale);
    }
  }

  return out.toDataURL('image/png');
}

function computeSegmentBadge(
  p1: [number, number],
  p2: [number, number],
  key: string,
  isActivePreview: boolean,
  yHeight: number
): SegmentDimensionBadge | null {
  const dx = p2[0] - p1[0];
  const dz = p2[1] - p1[1];
  const lengthM = Math.hypot(dx, dz);
  if (lengthM < 0.02) return null;

  const midX = (p1[0] + p2[0]) / 2;
  const midZ = (p1[1] + p2[1]) / 2;

  const nx = -dz / lengthM;
  const nz = dx / lengthM;
  const offset = 0.28;

  return {
    key,
    position: [midX + nx * offset, yHeight, midZ + nz * offset],
    lengthM: Math.round(lengthM * 100) / 100,
    isActivePreview,
  };
}

function closestPointOnSegment2D(
  px: number,
  pz: number,
  a: [number, number],
  b: [number, number]
): { pt: [number, number]; dist: number } {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-8) {
    return { pt: [a[0], a[1]], dist: Math.hypot(px - a[0], pz - a[1]) };
  }
  const t = Math.max(0, Math.min(1, ((px - a[0]) * vx + (pz - a[1]) * vz) / lenSq));
  const cx = a[0] + t * vx;
  const cz = a[1] + t * vz;
  return {
    pt: [Number(cx.toFixed(3)), Number(cz.toFixed(3))],
    dist: Math.hypot(px - cx, pz - cz),
  };
}

function getObjectFootprintCorners(
  obj: SceneObject,
  models: CatalogModel[]
): [number, number][] {
  const { widthM, depthM } = getItemDimensionsM(obj, models);

  const hw = widthM / 2;
  const hd = depthM / 2;
  const yaw = obj.rotation[1] || 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  const localCorners: [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];

  return localCorners.map(([lx, lz]) => [
    Number((obj.position[0] + lx * cos + lz * sin).toFixed(3)),
    Number((obj.position[2] - lx * sin + lz * cos).toFixed(3)),
  ]);
}

function resolveMeasurementSnap(
  rawX: number,
  rawZ: number,
  walls: WallSegment[],
  sceneObjects: SceneObject[],
  models: CatalogModel[],
  anchorPt: [number, number] | null,
  freeAngle: boolean
): MeasureSnapResult {
  const cornerTargets: [number, number][] = [];
  const edgeSegments: Array<{
    a: [number, number];
    b: [number, number];
    kind: 'wall' | 'furniture';
  }> = [];

  for (const w of walls) {
    cornerTargets.push(w.start, w.end);
    const dx = w.end[0] - w.start[0];
    const dz = w.end[1] - w.start[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.02) continue;
    const halfT = (w.thicknessM || 0.15) / 2;
    const nx = (-dz / len) * halfT;
    const nz = (dx / len) * halfT;

    const frontA: [number, number] = [w.start[0] + nx, w.start[1] + nz];
    const frontB: [number, number] = [w.end[0] + nx, w.end[1] + nz];
    const backA: [number, number] = [w.start[0] - nx, w.start[1] - nz];
    const backB: [number, number] = [w.end[0] - nx, w.end[1] - nz];

    cornerTargets.push(frontA, frontB, backA, backB);
    edgeSegments.push(
      { a: frontA, b: frontB, kind: 'wall' },
      { a: backA, b: backB, kind: 'wall' },
      { a: w.start, b: w.end, kind: 'wall' }
    );
  }

  for (const obj of sceneObjects) {
    const corners = getObjectFootprintCorners(obj, models);
    for (let i = 0; i < corners.length; i++) {
      const c1 = corners[i];
      const c2 = corners[(i + 1) % corners.length];
      cornerTargets.push(c1);
      edgeSegments.push({ a: c1, b: c2, kind: 'furniture' });
    }
  }

  let bestCornerDist = 0.14;
  let bestCorner: [number, number] | null = null;
  for (const c of cornerTargets) {
    const d = Math.hypot(rawX - c[0], rawZ - c[1]);
    if (d < bestCornerDist) {
      bestCornerDist = d;
      bestCorner = [Number(c[0].toFixed(3)), Number(c[1].toFixed(3))];
    }
  }
  if (bestCorner) {
    return { point: bestCorner, snappedTo: 'corner' };
  }

  let candX = rawX;
  let candZ = rawZ;
  if (anchorPt && !freeAngle) {
    const dx = rawX - anchorPt[0];
    const dz = rawZ - anchorPt[1];
    const dist = Math.hypot(dx, dz);
    if (dist > 0.05) {
      const deg = (Math.atan2(dz, dx) * 180) / Math.PI;
      const orthoAngles = [0, 90, 180, -180, -90];
      for (const targetDeg of orthoAngles) {
        if (Math.abs(deg - targetDeg) <= 6) {
          const rad = (targetDeg * Math.PI) / 180;
          candX = anchorPt[0] + Math.cos(rad) * dist;
          candZ = anchorPt[1] + Math.sin(rad) * dist;
          break;
        }
      }
    }
  }

  let bestEdgeDist = 0.15;
  let bestEdge: { pt: [number, number]; kind: 'wall' | 'furniture' } | null = null;
  for (const seg of edgeSegments) {
    const proj = closestPointOnSegment2D(candX, candZ, seg.a, seg.b);
    if (proj.dist < bestEdgeDist) {
      bestEdgeDist = proj.dist;
      bestEdge = { pt: proj.pt, kind: seg.kind };
    }
  }
  if (bestEdge) {
    return { point: bestEdge.pt, snappedTo: bestEdge.kind };
  }

  return {
    point: [
      Number((Math.round(candX * 100) / 100).toFixed(3)),
      Number((Math.round(candZ * 100) / 100).toFixed(3)),
    ],
    snappedTo: 'grid',
  };
}

function FloorDropProjector({
  onDropCatalogModel,
}: {
  onDropCatalogModel?: (modelId: string, position: [number, number, number]) => void;
}) {
  const { camera, gl } = useThree();
  const callbackRef = useRef(onDropCatalogModel);
  callbackRef.current = onDropCatalogModel;

  useEffect(() => {
    const dom = gl.domElement;
    if (!dom) return;

    const raycaster = new THREE.Raycaster();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();
    const ndc = new THREE.Vector2();

    const handleDragOver = (e: DragEvent) => {
      if (!e.dataTransfer) return;
      const types = Array.from(e.dataTransfer.types || []);
      if (
        types.includes('application/x-catalog-model-id') ||
        types.includes('text/plain')
      ) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDrop = (e: DragEvent) => {
      const modelId =
        e.dataTransfer?.getData('application/x-catalog-model-id') ||
        e.dataTransfer?.getData('text/plain');
      if (!modelId || !callbackRef.current) return;

      e.preventDefault();
      e.stopPropagation();

      const rect = dom.getBoundingClientRect();
      ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(ndc, camera);
      const intersected = raycaster.ray.intersectPlane(floorPlane, hitPoint);
      if (intersected) {
        const snappedX = Math.round(hitPoint.x * 20) / 20;
        const snappedZ = Math.round(hitPoint.z * 20) / 20;
        callbackRef.current(modelId, [snappedX, 0, snappedZ]);
      } else {
        callbackRef.current(modelId, [0, 0, 0]);
      }
    };

    dom.addEventListener('dragover', handleDragOver);
    dom.addEventListener('drop', handleDrop);
    return () => {
      dom.removeEventListener('dragover', handleDragOver);
      dom.removeEventListener('drop', handleDrop);
    };
  }, [camera, gl]);

  return null;
}

function MeasurementPlaneController({
  isMeasuring,
  walls,
  sceneObjects,
  models,
  unit,
  measurements,
  onAddMeasurement,
  onDeleteMeasurement,
  onClearAllMeasurements,
}: {
  isMeasuring: boolean;
  walls: WallSegment[];
  sceneObjects: SceneObject[];
  models: CatalogModel[];
  unit: 'm' | 'cm';
  measurements: MeasurementRecord[];
  onAddMeasurement: (record: MeasurementRecord) => void;
  onDeleteMeasurement: (id: string) => void;
  onClearAllMeasurements: () => void;
}) {
  const { camera, gl } = useThree();
  const [startPt, setStartPt] = useState<[number, number] | null>(null);
  const [cursorSnap, setCursorSnap] = useState<MeasureSnapResult | null>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!isMeasuring) {
      setStartPt(null);
      setCursorSnap(null);
    }
  }, [isMeasuring]);

  useEffect(() => {
    const dom = gl.domElement;
    if (!dom) return;

    const raycaster = new THREE.Raycaster();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();
    const ndc = new THREE.Vector2();

    const getFloorSnap = (clientX: number, clientY: number, altKey: boolean) => {
      const rect = dom.getBoundingClientRect();
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.ray.intersectPlane(floorPlane, hitPoint);
      if (!hit) return null;
      return resolveMeasurementSnap(
        hitPoint.x,
        hitPoint.z,
        walls,
        sceneObjects,
        models,
        startPt,
        altKey
      );
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!isMeasuring) return;
      const snap = getFloorSnap(e.clientX, e.clientY, e.altKey);
      setCursorSnap(snap);
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (!isMeasuring || e.button !== 0) return;
      pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!isMeasuring || e.button !== 0 || !pointerDownPosRef.current) return;
      const moveDist = Math.hypot(
        e.clientX - pointerDownPosRef.current.x,
        e.clientY - pointerDownPosRef.current.y
      );
      pointerDownPosRef.current = null;
      if (moveDist > 5) return;

      const snap = getFloorSnap(e.clientX, e.clientY, e.altKey);
      if (!snap) return;

      if (!startPt) {
        setStartPt(snap.point);
      } else {
        const distM = Math.hypot(
          snap.point[0] - startPt[0],
          snap.point[1] - startPt[1]
        );
        if (distM >= 0.01) {
          onAddMeasurement({
            id: `meas-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            start: startPt,
            end: snap.point,
            distanceM: Number(distM.toFixed(3)),
          });
        }
        setStartPt(null);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (startPt) {
          setStartPt(null);
        } else if (measurements.length > 0) {
          onClearAllMeasurements();
        }
      }
    };

    dom.addEventListener('pointermove', handlePointerMove);
    dom.addEventListener('pointerdown', handlePointerDown);
    dom.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      dom.removeEventListener('pointermove', handlePointerMove);
      dom.removeEventListener('pointerdown', handlePointerDown);
      dom.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    isMeasuring,
    camera,
    gl,
    walls,
    sceneObjects,
    models,
    startPt,
    measurements.length,
    onAddMeasurement,
    onClearAllMeasurements,
  ]);

  const formatMeasureDistance = (meters: number) => {
    const cm = Math.round(meters * 100);
    if (unit === 'cm') {
      return `${cm} см (${meters.toFixed(2)} м)`;
    }
    return `${meters.toFixed(2)} м (${cm} см)`;
  };

  const renderLine = (
    p1: [number, number],
    p2: [number, number],
    key: string,
    isPreview: boolean,
    onRemove?: () => void
  ) => {
    const dx = p2[0] - p1[0];
    const dz = p2[1] - p1[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.005) return null;

    const midX = (p1[0] + p2[0]) / 2;
    const midZ = (p1[1] + p2[1]) / 2;
    const yaw = -Math.atan2(dz, dx);
    const lineColor = isPreview ? '#fbbf24' : '#f59e0b';
    const yLevel = 0.04;

    return (
      <group key={key}>
        <mesh position={[midX, yLevel, midZ]} rotation={[0, yaw, 0]}>
          <boxGeometry args={[len, 0.018, 0.018]} />
          <meshBasicMaterial color={lineColor} />
        </mesh>

        <mesh position={[p1[0], yLevel + 0.005, p1[1]]} rotation={[0, yaw, 0]}>
          <boxGeometry args={[0.016, 0.025, 0.16]} />
          <meshBasicMaterial color={lineColor} />
        </mesh>
        <mesh position={[p1[0], yLevel + 0.01, p1[1]]}>
          <sphereGeometry args={[0.045, 14, 14]} />
          <meshBasicMaterial color={lineColor} />
        </mesh>

        <mesh position={[p2[0], yLevel + 0.005, p2[1]]} rotation={[0, yaw, 0]}>
          <boxGeometry args={[0.016, 0.025, 0.16]} />
          <meshBasicMaterial color={lineColor} />
        </mesh>
        <mesh position={[p2[0], yLevel + 0.01, p2[1]]}>
          <sphereGeometry args={[0.045, 14, 14]} />
          <meshBasicMaterial color={lineColor} />
        </mesh>

        <Html
          position={[midX, yLevel + 0.18, midZ]}
          center
          zIndexRange={[30, 0]}
          style={{ pointerEvents: isPreview ? 'none' : 'auto' }}
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              backgroundColor: isPreview
                ? 'rgba(180, 83, 9, 0.96)'
                : 'rgba(15, 23, 42, 0.94)',
              border: '1.5px solid #f59e0b',
              color: '#fef3c7',
              padding: '3px 8px',
              borderRadius: '6px',
              fontSize: '12px',
              fontWeight: 700,
              whiteSpace: 'nowrap',
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.45)',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            <span>📏 {formatMeasureDistance(len)}</span>
            {!isPreview && onRemove && (
              <button
                type="button"
                title="Премахни това измерване"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove();
                }}
                style={{
                  background: 'rgba(245, 158, 11, 0.2)',
                  border: 'none',
                  color: '#fde68a',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  padding: '0 5px',
                  fontSize: '12px',
                  fontWeight: 700,
                  lineHeight: '16px',
                }}
              >
                ×
              </button>
            )}
          </div>
        </Html>
      </group>
    );
  };

  return (
    <group>
      {measurements.map((m) =>
        renderLine(m.start, m.end, m.id, false, () => onDeleteMeasurement(m.id))
      )}

      {isMeasuring && cursorSnap && (
        <group position={[cursorSnap.point[0], 0.05, cursorSnap.point[1]]}>
          <mesh>
            <sphereGeometry args={[0.055, 16, 16]} />
            <meshBasicMaterial
              color={
                cursorSnap.snappedTo === 'corner'
                  ? '#10b981'
                  : cursorSnap.snappedTo === 'furniture' ||
                      cursorSnap.snappedTo === 'wall'
                    ? '#38bdf8'
                    : '#f59e0b'
              }
            />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
            <ringGeometry args={[0.08, 0.12, 24]} />
            <meshBasicMaterial color="#fbbf24" side={THREE.DoubleSide} />
          </mesh>
        </group>
      )}

      {isMeasuring && startPt && !cursorSnap && (
        <mesh position={[startPt[0], 0.05, startPt[1]]}>
          <sphereGeometry args={[0.06, 16, 16]} />
          <meshBasicMaterial color="#f59e0b" />
        </mesh>
      )}

      {isMeasuring &&
        startPt &&
        cursorSnap &&
        renderLine(startPt, cursorSnap.point, 'active-measure-preview', true)}
    </group>
  );
}

function WalkthroughAndCaptureController({
  room,
  dimensionUnit,
  orbitRef,
  walkthroughRequest,
  onCaptureBridgeReady,
  onRoomCeilingToggle,
  onExportCaptureModeChange,
}: {
  room: RoomConfig;
  dimensionUnit: 'm' | 'cm';
  orbitRef: React.RefObject<OrbitControlsImpl | null>;
  walkthroughRequest?: WalkthroughRequest | null;
  onCaptureBridgeReady?: (
    handler: ((req: RenderCaptureRequest) => Promise<RenderCaptureResult>) | null
  ) => void;
  onRoomCeilingToggle?: (showCeiling: boolean) => void;
  onExportCaptureModeChange?: (isCapturing: boolean) => void;
}) {
  const { camera, gl, scene } = useThree();
  const lastWalkSeqRef = useRef<number>(0);
  const pressedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!walkthroughRequest) return;
    if (walkthroughRequest.seq === lastWalkSeqRef.current) return;
    lastWalkSeqRef.current = walkthroughRequest.seq;

    const polys = findClosedRoomPolygons(room.walls);
    let cx = 0;
    let cz = 0;
    if (polys.length > 0 && polys[0].length > 0) {
      cx = polys[0].reduce((a, p) => a + p[0], 0) / polys[0].length;
      cz = polys[0].reduce((a, p) => a + p[1], 0) / polys[0].length;
    }

    const eyeY = Math.min(
      Math.max(0.8, walkthroughRequest.eyeHeightM),
      Math.max(1.2, room.ceilingHeightM - 0.25)
    );
    camera.position.set(cx, eyeY, cz + 1.8);
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = walkthroughRequest.fovDeg;
      camera.updateProjectionMatrix();
    }
    if (orbitRef.current) {
      orbitRef.current.target.set(cx, eyeY * 0.94, cz - 1.5);
      orbitRef.current.update();
    }
  }, [walkthroughRequest, room.walls, room.ceilingHeightM, camera, orbitRef]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      pressedKeysRef.current.add(e.key.toLowerCase());
    };
    const onKeyUp = (e: KeyboardEvent) => {
      pressedKeysRef.current.delete(e.key.toLowerCase());
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  useFrame((_, delta) => {
    const keys = pressedKeysRef.current;
    const stepSpeed = 2.5 * Math.min(delta, 0.05);
    let dx = 0;
    let dz = 0;
    if (keys.has('w') || keys.has('arrowup')) dz -= stepSpeed;
    if (keys.has('s') || keys.has('arrowdown')) dz += stepSpeed;
    if (keys.has('a') || keys.has('arrowleft')) dx -= stepSpeed;
    if (keys.has('d') || keys.has('arrowright')) dx += stepSpeed;

    if (dx !== 0 || dz !== 0) {
      const forward = new THREE.Vector3();
      camera.getWorldDirection(forward);
      forward.y = 0;
      if (forward.lengthSq() > 1e-6) forward.normalize();
      const right = new THREE.Vector3()
        .crossVectors(forward, camera.up)
        .normalize();
      const move = new THREE.Vector3()
        .addScaledVector(forward, -dz)
        .addScaledVector(right, dx);

      camera.position.add(move);
      if (orbitRef.current) {
        orbitRef.current.target.add(move);
        orbitRef.current.update();
      }
    }
  });

  const renderDepthPassDataUrl = useCallback(
    (targetCam: THREE.Camera): string | undefined => {
      const prevOverride = scene.overrideMaterial;
      const prevBg = scene.background;
      const prevFog = scene.fog;
      const depthMat = new THREE.MeshDepthMaterial({
        depthPacking: THREE.BasicDepthPacking,
      });
      try {
        scene.overrideMaterial = depthMat;
        scene.background = new THREE.Color('#000000');
        scene.fog = null;
        gl.render(scene, targetCam);
        return gl.domElement.toDataURL('image/png');
      } catch {
        return undefined;
      } finally {
        scene.overrideMaterial = prevOverride;
        scene.background = prevBg;
        scene.fog = prevFog;
        depthMat.dispose();
      }
    },
    [gl, scene]
  );

  const captureHandler = useCallback(
    async (req: RenderCaptureRequest): Promise<RenderCaptureResult> => {
      const prevCamPos = camera.position.clone();
      const prevCamQuat = camera.quaternion.clone();
      const prevFov =
        camera instanceof THREE.PerspectiveCamera ? camera.fov : 45;
      const prevCeiling = Boolean(room.showCeiling);
      const prevBg = scene.background;
      const ctrl = orbitRef.current;
      const prevTarget = ctrl ? ctrl.target.clone() : new THREE.Vector3();

      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const w of room.walls) {
        minX = Math.min(minX, w.start[0], w.end[0]);
        maxX = Math.max(maxX, w.start[0], w.end[0]);
        minZ = Math.min(minZ, w.start[1], w.end[1]);
        maxZ = Math.max(maxZ, w.start[1], w.end[1]);
      }
      for (const z of room.floorZones ?? []) {
        for (const p of z.points) {
          minX = Math.min(minX, p[0]);
          maxX = Math.max(maxX, p[0]);
          minZ = Math.min(minZ, p[1]);
          maxZ = Math.max(maxZ, p[1]);
        }
      }

      const hasBounds = Number.isFinite(minX);
      const boundsCx = hasBounds ? (minX + maxX) / 2 : 0;
      const boundsCz = hasBounds ? (minZ + maxZ) / 2 : 0;
      const widthSpan = hasBounds ? Math.max(2.5, maxX - minX) : 6;
      const depthSpan = hasBounds ? Math.max(2.5, maxZ - minZ) : 6;
      const diagSpan = Math.hypot(widthSpan, depthSpan);

      const polys = findClosedRoomPolygons(room.walls);
      let roomCx = boundsCx;
      let roomCz = boundsCz;
      if (polys.length > 0 && polys[0].length > 0) {
        roomCx = polys[0].reduce((a, p) => a + p[0], 0) / polys[0].length;
        roomCz = polys[0].reduce((a, p) => a + p[1], 0) / polys[0].length;
      }

      onExportCaptureModeChange?.(true);

      try {
        let activeRenderCam: THREE.Camera = camera;
        let orthoMeta: {
          boundsCx: number;
          boundsCz: number;
          halfW: number;
          halfH: number;
        } | null = null;

        if (req.mode === '2d-textured') {
          onRoomCeilingToggle?.(false);

          const aspect =
            gl.domElement.clientWidth > 0 && gl.domElement.clientHeight > 0
              ? gl.domElement.clientWidth / gl.domElement.clientHeight
              : 1.4;

          const padFactor = req.showWallDimensions ? 1.28 : 1.18;
          const halfH = Math.max(
            (depthSpan * padFactor) / 2,
            (widthSpan * padFactor) / (2 * aspect)
          );
          const halfW = halfH * aspect;

          const orthoCam = new THREE.OrthographicCamera(
            -halfW,
            halfW,
            halfH,
            -halfH,
            0.1,
            60
          );
          orthoCam.position.set(boundsCx, 20, boundsCz);
          orthoCam.up.set(0, 0, -1);
          orthoCam.lookAt(boundsCx, 0, boundsCz);
          orthoCam.updateProjectionMatrix();
          activeRenderCam = orthoCam;
          orthoMeta = { boundsCx, boundsCz, halfW, halfH };

          scene.background = new THREE.Color(
            req.backgroundStyle === 'studio-light' ? '#ffffff' : '#0b1120'
          );
        } else if (req.mode === '3d-plan') {
          onRoomCeilingToggle?.(false);
          if (req.cameraPlacement === 'auto-center') {
            const dist = Math.max(6.5, diagSpan * 1.12);
            camera.position.set(
              boundsCx + dist * 0.55,
              dist * 0.92,
              boundsCz + dist * 0.65
            );
            if (camera instanceof THREE.PerspectiveCamera) {
              camera.fov = 42;
              camera.updateProjectionMatrix();
            }
            if (ctrl) {
              ctrl.target.set(boundsCx, 0.3, boundsCz);
              ctrl.update();
            } else {
              camera.lookAt(boundsCx, 0.3, boundsCz);
            }
          }
          scene.background = new THREE.Color(
            req.backgroundStyle === 'studio-light' ? '#eef2f6' : '#0b1120'
          );
        } else {
          onRoomCeilingToggle?.(true);
          if (req.cameraPlacement === 'auto-center') {
            const eyeY = Math.min(
              Math.max(0.8, req.eyeHeightM),
              Math.max(1.2, room.ceilingHeightM - 0.25)
            );
            const yawRad = (req.yawDeg * Math.PI) / 180;
            const tx = roomCx + Math.sin(yawRad) * 2.8;
            const tz = roomCz - Math.cos(yawRad) * 2.8;

            camera.position.set(roomCx, eyeY, roomCz);
            if (camera instanceof THREE.PerspectiveCamera) {
              camera.fov = req.fovDeg;
              camera.updateProjectionMatrix();
            }
            if (ctrl) {
              ctrl.target.set(tx, eyeY * 0.94, tz);
              ctrl.update();
            } else {
              camera.lookAt(tx, eyeY * 0.94, tz);
            }
          } else if (camera instanceof THREE.PerspectiveCamera) {
            camera.fov = req.fovDeg;
            camera.updateProjectionMatrix();
          }
          scene.background = new THREE.Color('#1e293b');
        }

        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );

        gl.render(scene, activeRenderCam);

        let colorDataUrl: string;
        if (
          req.mode === '2d-textured' &&
          orthoMeta &&
          (req.showRoomAreas || req.showWallDimensions)
        ) {
          colorDataUrl = composite2DTexturedAnnotations(
            gl.domElement,
            room,
            dimensionUnit,
            orthoMeta,
            {
              showRoomAreas: Boolean(req.showRoomAreas),
              showWallDimensions: Boolean(req.showWallDimensions),
              backgroundStyle: req.backgroundStyle,
            }
          );
        } else {
          colorDataUrl = gl.domElement.toDataURL('image/png');
        }

        let depthDataUrl: string | undefined;
        if (req.mode === 'ai-render' && req.includeDepthMap) {
          depthDataUrl = renderDepthPassDataUrl(activeRenderCam);
        }

        return { colorDataUrl, depthDataUrl };
      } finally {
        onExportCaptureModeChange?.(false);
        camera.position.copy(prevCamPos);
        camera.quaternion.copy(prevCamQuat);
        if (camera instanceof THREE.PerspectiveCamera) {
          camera.fov = prevFov;
          camera.updateProjectionMatrix();
        }
        if (ctrl) {
          ctrl.target.copy(prevTarget);
          ctrl.update();
        }
        scene.background = prevBg;
        onRoomCeilingToggle?.(prevCeiling);
        gl.render(scene, camera);
      }
    },
    [
      camera,
      dimensionUnit,
      gl,
      onExportCaptureModeChange,
      onRoomCeilingToggle,
      orbitRef,
      renderDepthPassDataUrl,
      room,
      scene,
    ]
  );

  useEffect(() => {
    onCaptureBridgeReady?.(captureHandler);
    return () => onCaptureBridgeReady?.(null);
  }, [captureHandler, onCaptureBridgeReady]);

  return null;
}

export function Viewport3D({
  room,
  viewMode = '3d',
  overlaySettings = DEFAULT_OVERLAY_SETTINGS,
  snapEnabled = true,
  isMeasuring = false,
  isGuest = false,
  selectedWallId = null,
  selectedOpeningId = null,
  selectedStandaloneOpeningId = null,
  selectedFloorZoneId = null,
  selectedSurfaces = [],
  draggedTextureId = null,
  selectedWallVertex = null,
  selectedFloorVertex = null,
  linkedVertexJoint = true,
  autoStraightenVertices = true,
  walkthroughRequest = null,
  onCaptureBridgeReady,
  onRoomCeilingToggle,
  onSelectWall,
  onInlineUpdateWallLength,
  onSelectSurface,
  onClearSurfaceSelection,
  onDropTextureOnSurface,
  onDropCatalogModel,
  onMaterializeAutoFloorZone,
  onSelectOpening,
  onSelectStandaloneOpening,
  onSelectFloorZone,
  onSelectWallVertex,
  onSelectFloorVertex,
  onUpdateStandaloneOpening,
  onCommitWallsFromVertex,
  onCommitFloorZonesFromVertex,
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
  sceneObjects,
  models,
  textures = [],
  selectedInstanceId,
  selectedInstanceIds,
  transformTool,
  onSelectObject,
  onMaterialsDiscovered,
  onTransformChange,
  onGroupTransformChange,
}: Viewport3DProps) {
  const orbitRef = useRef<OrbitControlsImpl | null>(null);
  const itemWrappersRef = useRef({} as ItemWrapperRegistry);
  const [isDraggingObject, setIsDraggingObject] = useState(false);
  const [measurements, setMeasurements] = useState<MeasurementRecord[]>([]);
  const [isExportCapturing, setIsExportCapturing] = useState(false);

  const [editingDimWallId, setEditingDimWallId] = useState<string | null>(null);
  const [editingDimValue, setEditingDimValue] = useState('');

  const effectiveSelectedIds = useMemo(() => {
    if (selectedInstanceIds && selectedInstanceIds.length > 0) {
      return selectedInstanceIds;
    }
    return selectedInstanceId ? [selectedInstanceId] : [];
  }, [selectedInstanceIds, selectedInstanceId]);

  const effectiveSelectedSet = useMemo(
    () => new Set(effectiveSelectedIds),
    [effectiveSelectedIds]
  );

  const multiSelectedObjects = useMemo(() => {
    if (effectiveSelectedIds.length < 2) return [];
    return sceneObjects.filter((o) => effectiveSelectedSet.has(o.instanceId));
  }, [effectiveSelectedIds.length, effectiveSelectedSet, sceneObjects]);

  const isMultiSelectionActive =
    !isGuest &&
    !isMeasuring &&
    !isExportCapturing &&
    multiSelectedObjects.length >= 2;

  const isTopOrtho = viewMode === 'top';
  const isBusyDrawingOrCalib =
    isDrawingWalls || isDrawingFloorZone || isCalibratingPlan;
  const isInteractionLocked =
    isBusyDrawingOrCalib || isMeasuring || isExportCapturing;

  const interiorLightCenter = useMemo<[number, number, number]>(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const w of room.walls) {
      minX = Math.min(minX, w.start[0], w.end[0]);
      maxX = Math.max(maxX, w.start[0], w.end[0]);
      minZ = Math.min(minZ, w.start[1], w.end[1]);
      maxZ = Math.max(maxZ, w.start[1], w.end[1]);
    }
    const cx = Number.isFinite(minX) ? (minX + maxX) / 2 : 0;
    const cz = Number.isFinite(minZ) ? (minZ + maxZ) / 2 : 0;
    const cy = Math.max(1.4, room.ceilingHeightM - 0.35);
    return [cx, cy, cz];
  }, [room.walls, room.ceilingHeightM]);

  const formatDim = (meters: number) => {
    if (overlaySettings.dimensionUnit === 'cm') {
      return `${Math.round(meters * 100)} см`;
    }
    return `${meters.toFixed(2)} м`;
  };

  const persistentWallDimensions = useMemo(() => {
    if (!overlaySettings.showWallDimensions || isExportCapturing) return [];
    const yHeight = isTopOrtho ? 0.35 : Math.max(0.25, room.ceilingHeightM) + 0.12;

    return room.walls
      .map((w) => {
        const dx = w.end[0] - w.start[0];
        const dz = w.end[1] - w.start[1];
        const len = getWallLengthM(w);
        if (len < 0.05) return null;

        const nx = -dz / len;
        const nz = dx / len;
        const offset = w.thicknessM / 2 + 0.24;

        return {
          wallId: w.id,
          lengthM: len,
          thicknessM: w.thicknessM,
          position: [
            (w.start[0] + w.end[0]) / 2 + nx * offset,
            yHeight,
            (w.start[1] + w.end[1]) / 2 + nz * offset,
          ] as [number, number, number],
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [
    overlaySettings.showWallDimensions,
    isExportCapturing,
    room.walls,
    room.ceilingHeightM,
    isTopOrtho,
  ]);

  const roomAreaLabels = useMemo(() => {
    if (!overlaySettings.showRoomAreas || isExportCapturing) return [];
    const labels: {
      key: string;
      name: string;
      areaM2: number;
      position: [number, number, number];
    }[] = [];

    const zones = room.floorZones ?? [];
    for (const z of zones) {
      const area = computePolygonAreaM2(z.points);
      if (area < 0.1) continue;
      const [cx, cz] = computePolygonCentroid(z.points);
      labels.push({
        key: `zone-area-${z.id}`,
        name: z.name,
        areaM2: area,
        position: [cx, 0.08, cz],
      });
    }

    const closedPolys = findClosedRoomPolygons(room.walls);
    closedPolys.forEach((poly, idx) => {
      const area = computePolygonAreaM2(poly);
      if (area < 0.2) return;
      const [cx, cz] = computePolygonCentroid(poly);
      const alreadyCovered = labels.some(
        (l) => Math.hypot(l.position[0] - cx, l.position[2] - cz) < 0.35
      );
      if (!alreadyCovered) {
        labels.push({
          key: `poly-area-${idx}`,
          name: `Помещение ${idx + 1}`,
          areaM2: area,
          position: [cx, 0.08, cz],
        });
      }
    });

    return labels;
  }, [
    overlaySettings.showRoomAreas,
    isExportCapturing,
    room.floorZones,
    room.walls,
  ]);

  const liveDimensionBadges = useMemo(() => {
    if (isExportCapturing) return [];
    const badges: SegmentDimensionBadge[] = [];
    const labelY = Math.max(0.25, room.ceilingHeightM + 0.15);

    if (isDrawingWalls && draftPoints.length > 0) {
      for (let i = 0; i < draftPoints.length - 1; i++) {
        const b = computeSegmentBadge(
          draftPoints[i],
          draftPoints[i + 1],
          `chain-${i}`,
          false,
          labelY
        );
        if (b) badges.push(b);
      }

      if (hoverPoint) {
        const lastPt = draftPoints[draftPoints.length - 1];
        const previewBadge = computeSegmentBadge(
          lastPt,
          hoverPoint,
          'active-preview',
          true,
          labelY
        );
        if (previewBadge) badges.push(previewBadge);
      }
    } else if (isDrawingFloorZone && zoneDraftPoints.length > 0 && hoverPoint) {
      const lastPt = zoneDraftPoints[zoneDraftPoints.length - 1];
      const zonePreview = computeSegmentBadge(
        lastPt,
        hoverPoint,
        'zone-preview',
        true,
        0.25
      );
      if (zonePreview) badges.push(zonePreview);
    } else if (isCalibratingPlan && calibPoints.length === 1 && hoverPoint) {
      const calibPreview = computeSegmentBadge(
        calibPoints[0],
        hoverPoint,
        'calib-preview',
        true,
        0.25
      );
      if (calibPreview) badges.push(calibPreview);
    }

    return badges;
  }, [
    isExportCapturing,
    isDrawingWalls,
    draftPoints,
    hoverPoint,
    isDrawingFloorZone,
    zoneDraftPoints,
    isCalibratingPlan,
    calibPoints,
    room.ceilingHeightM,
  ]);

  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      gl={{ preserveDrawingBuffer: true }}
      style={{ cursor: isMeasuring ? 'crosshair' : undefined }}
      onPointerMissed={() => {
        setEditingDimWallId(null);
        if (!isInteractionLocked) {
          onSelectObject(null);
          onSelectWall?.(null);
          onSelectStandaloneOpening?.(null);
          onSelectFloorZone?.(null);
          onSelectWallVertex?.(null);
          onSelectFloorVertex?.(null);
          onClearSurfaceSelection?.();
        }
      }}
    >
      <color attach="background" args={['#0b1120']} />

      <FloorDropProjector onDropCatalogModel={onDropCatalogModel} />

      <WalkthroughAndCaptureController
        room={room}
        dimensionUnit={overlaySettings.dimensionUnit}
        orbitRef={orbitRef}
        walkthroughRequest={walkthroughRequest}
        onCaptureBridgeReady={onCaptureBridgeReady}
        onRoomCeilingToggle={onRoomCeilingToggle}
        onExportCaptureModeChange={setIsExportCapturing}
      />

      {!isExportCapturing && (
        <MeasurementPlaneController
          isMeasuring={isMeasuring}
          walls={room.walls}
          sceneObjects={sceneObjects}
          models={models}
          unit={overlaySettings.dimensionUnit}
          measurements={measurements}
          onAddMeasurement={(rec) => setMeasurements((prev) => [...prev, rec])}
          onDeleteMeasurement={(id) =>
            setMeasurements((prev) => prev.filter((m) => m.id !== id))
          }
          onClearAllMeasurements={() => setMeasurements([])}
        />
      )}

      {isTopOrtho ? (
        <OrthographicCamera
          makeDefault
          position={[0, 20, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          zoom={55}
          near={0.1}
          far={100}
        />
      ) : (
        <PerspectiveCamera
          makeDefault
          position={[5.5, 5.5, 6.5]}
          fov={45}
          near={0.1}
          far={150}
        />
      )}

      <ambientLight intensity={room.showCeiling ? 0.48 : 0.38} />
      <pointLight
        position={interiorLightCenter}
        intensity={room.showCeiling ? 1.8 : 1.15}
        distance={18}
        decay={1.4}
        color="#fff8ee"
      />
      <directionalLight
        position={[6, 9, 5]}
        intensity={1.35}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-near={0.5}
        shadow-camera-far={35}
        shadow-camera-left={-15}
        shadow-camera-right={15}
        shadow-camera-top={15}
        shadow-camera-bottom={-15}
        shadow-bias={-0.0004}
      />

      <Environment resolution={256}>
        <Lightformer
          form="rect"
          intensity={1.8}
          color="#ffffff"
          position={[0, 6, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[12, 12, 1]}
        />
        <Lightformer
          form="rect"
          intensity={2.4}
          color="#f8fafc"
          position={[0, 1.5, -8]}
          rotation={[0, 0, 0]}
          scale={[7, 3.2, 1]}
        />
        <Lightformer
          form="rect"
          intensity={2.1}
          color="#fff7ed"
          position={[8, 1.5, 0]}
          rotation={[0, -Math.PI / 2, 0]}
          scale={[7, 3.2, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.9}
          color="#e2e8f0"
          position={[-8, 1.5, 0]}
          rotation={[0, Math.PI / 2, 0]}
          scale={[7, 3.2, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.7}
          color="#f1f5f9"
          position={[0, 1.5, 8]}
          rotation={[0, Math.PI, 0]}
          scale={[7, 3.2, 1]}
        />
        <Lightformer
          form="ring"
          intensity={0.85}
          color="#cbd5e1"
          position={[0, 2.2, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={18}
        />
      </Environment>

      {overlaySettings.showGrid && !isExportCapturing && (
        <Grid
          args={[40, 40]}
          cellSize={0.5}
          cellThickness={0.6}
          cellColor="#1e293b"
          sectionSize={1}
          sectionThickness={1.2}
          sectionColor="#334155"
          fadeDistance={36}
          fadeStrength={1.5}
          position={[0, 0, 0]}
        />
      )}

      <RoomMesh
        room={room}
        models={models}
        sceneObjects={sceneObjects}
        textures={textures}
        transformTool={transformTool}
        isTopView={isTopOrtho}
        showVertexHandles={
          !isGuest &&
          !isMeasuring &&
          !isExportCapturing &&
          overlaySettings.showVertexHandles
        }
        show2DDoorSwings={overlaySettings.show2DDoorSwings}
        selectedWallId={
          isGuest || isMeasuring || isExportCapturing ? null : selectedWallId
        }
        selectedOpeningId={
          isGuest || isMeasuring || isExportCapturing ? null : selectedOpeningId
        }
        selectedStandaloneOpeningId={
          isGuest || isMeasuring || isExportCapturing
            ? null
            : selectedStandaloneOpeningId
        }
        selectedFloorZoneId={
          isGuest || isMeasuring || isExportCapturing
            ? null
            : selectedFloorZoneId
        }
        selectedSurfaces={
          isGuest || isMeasuring || isExportCapturing ? [] : selectedSurfaces
        }
        draggedTextureId={isGuest || isExportCapturing ? null : draggedTextureId}
        selectedWallVertex={
          isGuest || isMeasuring || isExportCapturing
            ? null
            : selectedWallVertex
        }
        selectedFloorVertex={
          isGuest || isMeasuring || isExportCapturing
            ? null
            : selectedFloorVertex
        }
        linkedVertexJoint={linkedVertexJoint}
        autoStraightenVertices={autoStraightenVertices}
        onSelectWall={(wallId) => {
          if (!isGuest && !isMeasuring && !isExportCapturing) {
            onSelectWall?.(wallId);
          }
        }}
        onSelectSurface={
          isGuest || isMeasuring || isExportCapturing
            ? undefined
            : onSelectSurface
        }
        onDropTextureOnSurface={
          isGuest || isExportCapturing ? undefined : onDropTextureOnSurface
        }
        onMaterializeAutoFloorZone={
          isGuest || isMeasuring || isExportCapturing
            ? undefined
            : onMaterializeAutoFloorZone
        }
        onSelectOpening={(wallId, openingId) => {
          if (!isGuest && !isMeasuring && !isExportCapturing) {
            onSelectOpening?.(wallId, openingId);
          }
        }}
        onSelectStandaloneOpening={(openingId) => {
          if (!isGuest && !isMeasuring && !isExportCapturing) {
            onSelectStandaloneOpening?.(openingId);
          }
        }}
        onSelectFloorZone={
          isGuest || isMeasuring || isExportCapturing
            ? undefined
            : onSelectFloorZone
        }
        onSelectWallVertex={
          isGuest || isMeasuring || isExportCapturing
            ? undefined
            : onSelectWallVertex
        }
        onSelectFloorVertex={
          isGuest || isMeasuring || isExportCapturing
            ? undefined
            : onSelectFloorVertex
        }
        onUpdateStandaloneOpening={(openingId, patch) => {
          if (!isGuest) onUpdateStandaloneOpening?.(openingId, patch);
        }}
        onCommitWallsFromVertex={isGuest ? undefined : onCommitWallsFromVertex}
        onCommitFloorZonesFromVertex={
          isGuest ? undefined : onCommitFloorZonesFromVertex
        }
        isDrawingWalls={!isGuest && !isExportCapturing && isDrawingWalls}
        draftPoints={draftPoints}
        hoverPoint={hoverPoint}
        onHoverPointChange={(pt) => onHoverPointChange?.(pt)}
        onFloorDrawClick={(pt) => {
          if (!isGuest) onFloorDrawClick?.(pt);
        }}
        isDrawingFloorZone={
          !isGuest && !isExportCapturing && isDrawingFloorZone
        }
        zoneDraftPoints={zoneDraftPoints}
        onFloorZoneDrawClick={isGuest ? undefined : onFloorZoneDrawClick}
        isCalibratingPlan={
          !isGuest && !isExportCapturing && isCalibratingPlan
        }
        calibPoints={calibPoints}
        onCalibFloorClick={isGuest ? undefined : onCalibFloorClick}
      />

      {persistentWallDimensions.map((dim) => {
        const isSelected = !isGuest && selectedWallId === dim.wallId;
        const isEditing = !isGuest && editingDimWallId === dim.wallId;
        return (
          <Html
            key={`wall-dim-${dim.wallId}`}
            position={dim.position}
            center
            zIndexRange={[15, 0]}
          >
            {isEditing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const parsed = parseFloat(editingDimValue.replace(',', '.'));
                  if (!Number.isNaN(parsed) && parsed > 0.02) {
                    const nextM =
                      overlaySettings.dimensionUnit === 'cm'
                        ? parsed / 100
                        : parsed;
                    onInlineUpdateWallLength?.(dim.wallId, nextM);
                  }
                  setEditingDimWallId(null);
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  type="text"
                  autoFocus
                  value={editingDimValue}
                  onChange={(e) => setEditingDimValue(e.target.value)}
                  onBlur={() => setEditingDimWallId(null)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setEditingDimWallId(null);
                  }}
                  style={{
                    width: '66px',
                    padding: '2px 6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    textAlign: 'center',
                    borderRadius: '4px',
                    border: '1.5px solid #38bdf8',
                    backgroundColor: '#0f172a',
                    color: '#f8fafc',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                  }}
                />
              </form>
            ) : (
              <button
                type="button"
                title={
                  isGuest
                    ? 'Влезте в профил за редакция на размерите'
                    : 'Кликни за директна промяна на дължината'
                }
                onClick={(e) => {
                  e.stopPropagation();
                  if (isGuest || isMeasuring) return;
                  onSelectWall?.(dim.wallId);
                  setEditingDimWallId(dim.wallId);
                  setEditingDimValue(
                    overlaySettings.dimensionUnit === 'cm'
                      ? String(Math.round(dim.lengthM * 100))
                      : String(dim.lengthM)
                  );
                }}
                style={{
                  backgroundColor: isSelected
                    ? 'rgba(2, 132, 199, 0.94)'
                    : 'rgba(15, 23, 42, 0.86)',
                  border: isSelected
                    ? '1.5px solid #7dd3fc'
                    : '1px solid #334155',
                  color: isSelected ? '#ffffff' : '#e2e8f0',
                  padding: '2px 6px',
                  borderRadius: '4px',
                  fontSize: '10.5px',
                  fontWeight: 600,
                  cursor: isGuest || isMeasuring ? 'default' : 'pointer',
                  whiteSpace: 'nowrap',
                  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.35)',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                }}
              >
                {formatDim(dim.lengthM)}
                {overlaySettings.showWallThicknessLabels
                  ? ` (δ ${Math.round(dim.thicknessM * 100)} см)`
                  : ''}
              </button>
            )}
          </Html>
        );
      })}

      {roomAreaLabels.map((lbl) => (
        <Html
          key={lbl.key}
          position={lbl.position}
          center
          zIndexRange={[10, 0]}
          style={{ pointerEvents: 'none', userSelect: 'none' }}
        >
          <div
            style={{
              backgroundColor: 'rgba(15, 23, 42, 0.78)',
              border: '1px solid rgba(148, 163, 184, 0.35)',
              color: '#f8fafc',
              padding: '3px 8px',
              borderRadius: '6px',
              textAlign: 'center',
              whiteSpace: 'nowrap',
              backdropFilter: 'blur(2px)',
            }}
          >
            <div style={{ fontSize: '10px', color: '#94a3b8' }}>{lbl.name}</div>
            <div
              style={{
                fontSize: '12px',
                fontWeight: 700,
                color: '#38bdf8',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              }}
            >
              {lbl.areaM2.toFixed(2)} м²
            </div>
          </div>
        </Html>
      ))}

      {liveDimensionBadges.map((badge) => {
        const cm = Math.round(badge.lengthM * 100);
        return (
          <Html
            key={badge.key}
            position={badge.position}
            center
            zIndexRange={[20, 0]}
            style={{ pointerEvents: 'none', userSelect: 'none' }}
          >
            <div
              style={{
                backgroundColor: badge.isActivePreview
                  ? 'rgba(14, 116, 144, 0.95)'
                  : 'rgba(15, 23, 42, 0.88)',
                border: badge.isActivePreview
                  ? '1.5px solid #38bdf8'
                  : '1px solid #475569',
                color: badge.isActivePreview ? '#f0f9ff' : '#cbd5e1',
                padding: badge.isActivePreview ? '3px 8px' : '2px 6px',
                borderRadius: '5px',
                fontSize: badge.isActivePreview ? '12px' : '10px',
                fontWeight: badge.isActivePreview ? 700 : 500,
                whiteSpace: 'nowrap',
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.45)',
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              }}
            >
              {badge.isActivePreview
                ? `${badge.lengthM.toFixed(2)} м (${cm} см)`
                : formatDim(badge.lengthM)}
            </div>
          </Html>
        );
      })}

      {sceneObjects.map((obj) => {
        const handleSelectThis = (id: string, additive?: boolean) => {
          if (isGuest) return;
          if (!isInteractionLocked) {
            onSelectObject(id, additive);
            onSelectWall?.(null);
            onSelectStandaloneOpening?.(null);
            onSelectFloorZone?.(null);
            onSelectWallVertex?.(null);
            onSelectFloorVertex?.(null);
            onClearSurfaceSelection?.();
          }
        };

        const isPrimarySelected =
          !isGuest &&
          !isInteractionLocked &&
          obj.instanceId === selectedInstanceId;
        const isInMultiSelection =
          !isGuest &&
          !isInteractionLocked &&
          effectiveSelectedSet.has(obj.instanceId);

        const bindWrapperRef = (el: THREE.Group | null) => {
          if (el) {
            itemWrappersRef.current[obj.instanceId] = el;
          } else {
            delete itemWrappersRef.current[obj.instanceId];
          }
        };

        if (obj.parametric) {
          return (
            <group key={obj.instanceId} ref={bindWrapperRef}>
              <ParametricFurnitureMesh
                item={obj}
                config={obj.parametric}
                textures={textures}
                walls={room.walls}
                isSelected={isPrimarySelected}
                isMultiSelected={isInMultiSelection}
                hideGizmo={isMultiSelectionActive}
                transformTool={transformTool}
                onSelect={handleSelectThis}
                onTransformChange={onTransformChange}
                onDraggingChange={setIsDraggingObject}
              />
            </group>
          );
        }

        const model = models.find((m) => m.id === obj.modelId);
        if (!model) return null;

        return (
          <group key={obj.instanceId} ref={bindWrapperRef}>
            <SceneItemMesh
              item={obj}
              model={model}
              textures={textures}
              walls={room.walls}
              sceneObjects={sceneObjects}
              models={models}
              snapEnabled={snapEnabled}
              isSelected={isPrimarySelected}
              isMultiSelected={isInMultiSelection}
              hideGizmo={isMultiSelectionActive}
              transformTool={transformTool}
              onSelect={handleSelectThis}
              onMaterialsDiscovered={onMaterialsDiscovered}
              onTransformChange={onTransformChange}
              onDraggingChange={setIsDraggingObject}
            />
          </group>
        );
      })}

      {isMultiSelectionActive && (
        <GroupTransformGizmo
          items={multiSelectedObjects}
          models={models}
          walls={room.walls}
          snapEnabled={snapEnabled}
          transformTool={transformTool}
          itemWrappersRef={itemWrappersRef}
          onCommitGroupTransform={(updates) => {
            if (onGroupTransformChange) {
              onGroupTransformChange(updates);
            } else {
              for (const u of updates) {
                onTransformChange(u.instanceId, u.position, u.rotation, u.scale);
              }
            }
          }}
          onDraggingChange={setIsDraggingObject}
        />
      )}

      <OrbitControls
        key={viewMode}
        ref={orbitRef}
        makeDefault
        enabled={!isDraggingObject}
        enableDamping
        dampingFactor={0.08}
        enableRotate={!isTopOrtho}
        mouseButtons={
          isTopOrtho
            ? {
                LEFT: isBusyDrawingOrCalib ? undefined : THREE.MOUSE.PAN,
                MIDDLE: THREE.MOUSE.PAN,
                RIGHT: THREE.MOUSE.PAN,
              }
            : {
                LEFT: THREE.MOUSE.ROTATE,
                MIDDLE: THREE.MOUSE.DOLLY,
                RIGHT: THREE.MOUSE.PAN,
              }
        }
        maxPolarAngle={Math.PI / 2 - 0.03}
        minDistance={1.2}
        maxDistance={40}
        minZoom={12}
        maxZoom={220}
      />
    </Canvas>
  );
}