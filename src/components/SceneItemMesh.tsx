import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { TransformControls } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import type {
  CatalogModel,
  CatalogTexture,
  SceneObject,
  TransformTool,
} from '../types/editor';
import {
  findWallSnapForOpening,
  isOpeningModelCategory,
  type OpeningType,
  type WallSegment,
} from '../types/room';
import { loadGlbFromUrl } from '../utils/gltfLoader';
import {
  snapFurnitureToFurniture,
  snapFurnitureToWalls,
  type FurnitureBoxItem,
  type LocalFootprintRect,
  type WallDistanceGuide,
} from '../utils/furnitureSnap';
import { FurnitureWallGuides } from './FurnitureWallGuides';

export interface DiscoveredMaterialSlot {
  key: string;
  label: string;
  defaultColorHex: string;
}

interface OriginalMaterialBackup {
  colorHex: string;
  map: THREE.Texture | null;
  bumpMap: THREE.Texture | null;
  bumpScale: number;
  normalMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  roughness: number;
  metalness: number;
  envMapIntensity: number;
}

interface BakedMeshVertexBackup {
  mesh: THREE.Mesh;
  basePositions: Float32Array;
}

type MaterialSlotMap = Map<string, THREE.MeshStandardMaterial[]>;
type MaterialBackupMap = Map<string, OriginalMaterialBackup>;

interface SceneItemMeshProps {
  item: SceneObject;
  model: CatalogModel;
  textures?: CatalogTexture[];
  walls?: WallSegment[];
  sceneObjects?: SceneObject[];
  models?: CatalogModel[];
  snapEnabled?: boolean;
  isSelected: boolean;
  isMultiSelected?: boolean;
  hideGizmo?: boolean;
  transformTool: TransformTool;
  onSelect: (instanceId: string, additive?: boolean) => void;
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
  onDraggingChange: (isDragging: boolean) => void;
}

const itemTextureCache = new Map<string, THREE.Texture>();
const itemReflectionRoughnessCache = new Map<string, THREE.Texture>();
const normalizedFootprintCache = new Map<string, LocalFootprintRect[]>();

/**
 * Извлича реалния 2D отпечатък в нормализирани координати [-0.5, 0.5] x [-0.5, 0.5]
 * от нормализирания 3D модел (24x24 мрежа за висока точност при Г-образни и скосени ъглови модули).
 */
function extractNormalizedFootprint(
  normalizedScene: THREE.Object3D,
  w: number,
  h: number,
  d: number
): LocalFootprintRect[] {
  const GRID = 24;
  const occupied = Array.from({ length: GRID }, () =>
    Array<boolean>(GRID).fill(false)
  );

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const samplePt = new THREE.Vector3();

  const markPoint = (x: number, y: number, z: number) => {
    if (y < h * 0.03 || y > h * 0.97) return;
    const nx = x / w + 0.5;
    const nz = z / d + 0.5;
    if (nx < -0.02 || nx > 1.02 || nz < -0.02 || nz > 1.02) return;
    const gx = Math.max(0, Math.min(GRID - 1, Math.floor(nx * GRID)));
    const gz = Math.max(0, Math.min(GRID - 1, Math.floor(nz * GRID)));
    occupied[gz][gx] = true;
  };

  normalizedScene.updateMatrixWorld(true);
  normalizedScene.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.attributes.position as
      | THREE.BufferAttribute
      | undefined;
    if (!pos) return;

    const index = mesh.geometry.index;
    const triCount = index ? index.count / 3 : pos.count / 3;

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld);

      markPoint(vA.x, vA.y, vA.z);
      markPoint(vB.x, vB.y, vB.z);
      markPoint(vC.x, vC.y, vC.z);

      samplePt
        .copy(vA)
        .add(vB)
        .add(vC)
        .multiplyScalar(1 / 3);
      markPoint(samplePt.x, samplePt.y, samplePt.z);

      samplePt.copy(vA).add(vB).multiplyScalar(0.5);
      markPoint(samplePt.x, samplePt.y, samplePt.z);

      samplePt.copy(vB).add(vC).multiplyScalar(0.5);
      markPoint(samplePt.x, samplePt.y, samplePt.z);

      samplePt.copy(vC).add(vA).multiplyScalar(0.5);
      markPoint(samplePt.x, samplePt.y, samplePt.z);
    }
  });

  const rects: LocalFootprintRect[] = [];
  let filledCount = 0;

  for (let gz = 0; gz < GRID; gz++) {
    let gx = 0;
    while (gx < GRID) {
      if (!occupied[gz][gx]) {
        gx++;
        continue;
      }
      let runEnd = gx;
      while (runEnd + 1 < GRID && occupied[gz][runEnd + 1]) {
        runEnd++;
      }
      filledCount += runEnd - gx + 1;
      rects.push({
        minX: gx / GRID - 0.5,
        maxX: (runEnd + 1) / GRID - 0.5,
        minZ: gz / GRID - 0.5,
        maxZ: (gz + 1) / GRID - 0.5,
      });
      gx = runEnd + 1;
    }
  }

  if (filledCount === 0 || filledCount >= GRID * GRID * 0.88) {
    return [{ minX: -0.5, maxX: 0.5, minZ: -0.5, maxZ: 0.5 }];
  }

  return rects;
}

function buildScaledFootprint(
  glbUrl: string | undefined,
  widthM: number,
  depthM: number,
  mirrored?: boolean
): LocalFootprintRect[] | undefined {
  if (!glbUrl) return undefined;
  const norm = normalizedFootprintCache.get(glbUrl);
  if (!norm || norm.length === 0) return undefined;

  return norm.map((r) => {
    const rawMinX = r.minX * widthM;
    const rawMaxX = r.maxX * widthM;
    return {
      minX: mirrored ? -rawMaxX : rawMinX,
      maxX: mirrored ? -rawMinX : rawMaxX,
      minZ: r.minZ * depthM,
      maxZ: r.maxZ * depthM,
    };
  });
}

function getOrLoadItemTexture(
  url: string | null | undefined,
  isColor = true
): Promise<THREE.Texture | null> {
  if (!url) return Promise.resolve(null);

  const cacheKey = `${isColor ? 'srgb' : 'linear'}:${url}`;
  const cached = itemTextureCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const attempt = (crossOrigin: string | null): Promise<THREE.Texture | null> =>
    new Promise((resolve) => {
      const loader = new THREE.TextureLoader();
      if (crossOrigin !== null) {
        loader.setCrossOrigin(crossOrigin);
      }
      loader.load(
        url,
        (tex) => {
          if (isColor) {
            tex.colorSpace = THREE.SRGBColorSpace;
          }
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.anisotropy = 8;
          tex.needsUpdate = true;
          itemTextureCache.set(cacheKey, tex);
          resolve(tex);
        },
        undefined,
        () => resolve(null)
      );
    });

  return attempt('anonymous').then((tex) => tex ?? attempt(null));
}

function buildRoughnessFromReflectionTexture(
  cacheKey: string,
  reflectionTex: THREE.Texture | null,
  reflectivity: number
): THREE.Texture | null {
  const cached = itemReflectionRoughnessCache.get(cacheKey);
  if (cached) return cached;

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
      const effectiveGloss = lum * clampedRefl;
      const roughByte = Math.round(
        Math.max(0.06, Math.min(1, 1 - effectiveGloss * 0.88)) * 255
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
    itemReflectionRoughnessCache.set(cacheKey, outTex);
    return outTex;
  } catch {
    return null;
  }
}

function cloneTextureWithRepeat(
  baseTex: THREE.Texture | null,
  repX: number,
  repY: number
): THREE.Texture | null {
  if (!baseTex) return null;
  const texClone = baseTex.clone();
  texClone.wrapS = THREE.RepeatWrapping;
  texClone.wrapT = THREE.RepeatWrapping;
  texClone.repeat.set(repX, repY);
  texClone.needsUpdate = true;
  return texClone;
}

function map9SliceAxis(
  val: number,
  minOrig: number,
  maxOrig: number,
  minTarget: number,
  maxTarget: number,
  marginLow: number,
  marginHigh: number
): number {
  const origSpan = maxOrig - minOrig;
  const targetSpan = maxTarget - minTarget;
  if (origSpan < 1e-5) return minTarget;

  const effLow = Math.min(marginLow, origSpan * 0.45, targetSpan * 0.45);
  const effHigh = Math.min(marginHigh, origSpan * 0.45, targetSpan * 0.45);

  const lowCutOrig = minOrig + effLow;
  const highCutOrig = maxOrig - effHigh;

  if (val <= lowCutOrig) {
    return minTarget + (val - minOrig);
  }
  if (val >= highCutOrig) {
    return maxTarget - (maxOrig - val);
  }

  const innerOrig = Math.max(1e-5, highCutOrig - lowCutOrig);
  const innerTarget = Math.max(0, maxTarget - effHigh - (minTarget + effLow));
  const t = (val - lowCutOrig) / innerOrig;
  return minTarget + effLow + t * innerTarget;
}

function apply9SliceToOpeningMeshes(
  backups: BakedMeshVertexBackup[],
  baseW: number,
  baseH: number,
  baseD: number,
  targetW: number,
  targetH: number,
  targetD: number,
  openingKind: OpeningType
) {
  const halfBaseW = baseW / 2;
  const halfTargetW = targetW / 2;
  const halfBaseD = baseD / 2;
  const halfTargetD = targetD / 2;

  const marginX = Math.min(0.14, baseW * 0.25);
  const marginYBottom =
    openingKind === 'door'
      ? Math.min(0.03, baseH * 0.05)
      : Math.min(0.14, baseH * 0.22);
  const marginYTop = Math.min(0.14, baseH * 0.22);
  const marginZ = Math.min(0.035, baseD * 0.3);

  for (const entry of backups) {
    const posAttr = entry.mesh.geometry.attributes
      .position as THREE.BufferAttribute;
    if (!posAttr) continue;
    const arr = posAttr.array as Float32Array;
    const src = entry.basePositions;

    for (let i = 0; i < src.length; i += 3) {
      arr[i] = map9SliceAxis(
        src[i],
        -halfBaseW,
        halfBaseW,
        -halfTargetW,
        halfTargetW,
        marginX,
        marginX
      );
      arr[i + 1] = map9SliceAxis(
        src[i + 1],
        0,
        baseH,
        0,
        targetH,
        marginYBottom,
        marginYTop
      );
      arr[i + 2] = map9SliceAxis(
        src[i + 2],
        -halfBaseD,
        halfBaseD,
        -halfTargetD,
        halfTargetD,
        marginZ,
        marginZ
      );
    }

    posAttr.needsUpdate = true;
    entry.mesh.geometry.computeVertexNormals();
    entry.mesh.geometry.computeBoundingBox();
    entry.mesh.geometry.computeBoundingSphere();
  }
}

function applySlotDisplayLabels(
  slots: DiscoveredMaterialSlot[],
  labelsMap?: Record<string, string>
): DiscoveredMaterialSlot[] {
  if (!labelsMap) return slots;
  return slots.map((slot) => {
    const custom = labelsMap[slot.key]?.trim();
    return custom ? { ...slot, label: custom } : slot;
  });
}

export function SceneItemMesh({
  item,
  model,
  textures = [],
  walls = [],
  sceneObjects = [],
  models = [],
  snapEnabled = true,
  isSelected,
  isMultiSelected = false,
  hideGizmo = false,
  transformTool,
  onSelect,
  onMaterialsDiscovered,
  onTransformChange,
  onDraggingChange,
}: SceneItemMeshProps) {
  const [groupObj, setGroupObj] = useState<THREE.Group | null>(null);
  const [loadedScene, setLoadedScene] = useState<THREE.Group | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [wallGuides, setWallGuides] = useState<WallDistanceGuide[]>([]);

  const isDraggingRef = useRef(false);
  const materialsByKeyRef = useRef<MaterialSlotMap>(new Map());
  const originalBackupRef = useRef<MaterialBackupMap>(new Map());
  const baseDiscoveredSlotsRef = useRef<DiscoveredMaterialSlot[]>([]);
  const bakedVerticesRef = useRef<BakedMeshVertexBackup[]>([]);
  const onMaterialsDiscoveredRef = useRef(onMaterialsDiscovered);
  onMaterialsDiscoveredRef.current = onMaterialsDiscovered;

  const openingScaleRef = useRef<[number, number, number]>([
    Math.abs(item.scale[0] || 1),
    Math.abs(item.scale[1] || 1),
    Math.abs(item.scale[2] || 1),
  ]);

  const isLocked = Boolean(item.locked);
  const openingKind = isOpeningModelCategory(model.category);
  const safeDims = item.dimensionsCm ??
    model.dimensionsCm ?? { width: 100, height: 100, depth: 100 };
  const targetW = Math.max(0.01, (safeDims.width || 100) / 100);
  const targetH = Math.max(0.01, (safeDims.height || 100) / 100);
  const targetD = Math.max(0.01, (safeDims.depth || 100) / 100);

  // Всички мебели (вкл. гардероби и модули) поддържат прилепване към стена, когато магнитът е включен
  const canSnapToWall = !openingKind;
  const slotLabelsSignature = JSON.stringify(model.materialSlotLabels ?? {});

  // Зареждане на .glb файла от сървъра и приравняване към базовите размери на кота Y = 0
  useEffect(() => {
    let cancelled = false;

    async function loadModel() {
      if (!model.glbUrl) {
        setLoadedScene(null);
        setLoadError(false);
        bakedVerticesRef.current = [];
        baseDiscoveredSlotsRef.current = [];
        return;
      }

      try {
        setLoadError(false);
        const rawScene = await loadGlbFromUrl(model.glbUrl);
        if (cancelled) return;

        rawScene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(rawScene);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const scaleX = size.x > 0.0001 ? targetW / size.x : 1;
        const scaleY = size.y > 0.0001 ? targetH / size.y : 1;
        const scaleZ = size.z > 0.0001 ? targetD / size.z : 1;

        const matMap: MaterialSlotMap = new Map();
        const backupMap: MaterialBackupMap = new Map();
        const discoveredSlots: DiscoveredMaterialSlot[] = [];
        const vertexBackups: BakedMeshVertexBackup[] = [];

        let unnamedCounter = 1;

        rawScene.scale.set(scaleX, scaleY, scaleZ);
        rawScene.position.set(
          -center.x * scaleX,
          -box.min.y * scaleY,
          -center.z * scaleZ
        );
        rawScene.updateMatrixWorld(true);

        if (!openingKind && !normalizedFootprintCache.has(model.glbUrl)) {
          normalizedFootprintCache.set(
            model.glbUrl,
            extractNormalizedFootprint(rawScene, targetW, targetH, targetD)
          );
        }

        rawScene.traverse((child) => {
          const mesh = child as THREE.Mesh;
          if (!mesh.isMesh) return;

          mesh.castShadow = true;
          mesh.receiveShadow = true;

          // За врати и прозорци записваме нормализираните въртекси в локалното пространство на обекта (Y от 0 до targetH)
          if (openingKind && mesh.geometry) {
            const clonedGeom = mesh.geometry.clone();
            clonedGeom.applyMatrix4(mesh.matrixWorld);
            mesh.geometry = clonedGeom;

            const posAttr = clonedGeom.attributes
              .position as THREE.BufferAttribute;
            if (posAttr) {
              vertexBackups.push({
                mesh,
                basePositions: new Float32Array(posAttr.array as Float32Array),
              });
            }
          }

          const origMats = Array.isArray(mesh.material)
            ? mesh.material
            : [mesh.material];

          const clonedMats = origMats.map((m) => {
            const cloned = m.clone() as THREE.MeshStandardMaterial;
            const rawName = (cloned.name || mesh.name || '').trim();
            const key = rawName || `part_${unnamedCounter++}`;
            const fallbackLabel =
              rawName && !rawName.startsWith('Material_')
                ? rawName
                : `Част ${discoveredSlots.length + 1}`;

            if (!matMap.has(key)) {
              matMap.set(key, []);
              const colorHex = cloned.color
                ? `#${cloned.color.getHexString()}`
                : '#cccccc';
              backupMap.set(key, {
                colorHex,
                map: cloned.map ?? null,
                bumpMap: cloned.bumpMap ?? null,
                bumpScale:
                  typeof cloned.bumpScale === 'number' ? cloned.bumpScale : 1,
                normalMap: cloned.normalMap ?? null,
                roughnessMap: cloned.roughnessMap ?? null,
                roughness:
                  typeof cloned.roughness === 'number' ? cloned.roughness : 0.6,
                metalness:
                  typeof cloned.metalness === 'number' ? cloned.metalness : 0.05,
                envMapIntensity:
                  typeof cloned.envMapIntensity === 'number'
                    ? cloned.envMapIntensity
                    : 1,
              });
              discoveredSlots.push({
                key,
                label: fallbackLabel,
                defaultColorHex: colorHex,
              });
            }

            matMap.get(key)!.push(cloned);
            return cloned;
          });

          mesh.material = Array.isArray(mesh.material)
            ? clonedMats
            : clonedMats[0];
        });

        materialsByKeyRef.current = matMap;
        originalBackupRef.current = backupMap;
        bakedVerticesRef.current = vertexBackups;
        baseDiscoveredSlotsRef.current = discoveredSlots;

        const wrapper = new THREE.Group();
        if (openingKind) {
          rawScene.traverse((child) => {
            child.position.set(0, 0, 0);
            child.rotation.set(0, 0, 0);
            child.scale.set(1, 1, 1);
          });
          rawScene.position.set(0, 0, 0);
          rawScene.rotation.set(0, 0, 0);
          rawScene.scale.set(1, 1, 1);

          const sx = Math.abs(item.scale[0] || 1);
          const sy = Math.abs(item.scale[1] || 1);
          const sz = Math.abs(item.scale[2] || 1);
          apply9SliceToOpeningMeshes(
            vertexBackups,
            targetW,
            targetH,
            targetD,
            targetW * sx,
            targetH * sy,
            targetD * sz,
            openingKind
          );
        }

        wrapper.add(rawScene);
        setLoadedScene(wrapper);

        if (onMaterialsDiscoveredRef.current) {
          onMaterialsDiscoveredRef.current(
            item.instanceId,
            applySlotDisplayLabels(discoveredSlots, model.materialSlotLabels)
          );
        }
      } catch {
        if (!cancelled) {
          setLoadError(true);
          setLoadedScene(null);
          bakedVerticesRef.current = [];
          baseDiscoveredSlotsRef.current = [];
        }
      }
    }

    loadModel();
    return () => {
      cancelled = true;
    };
  }, [model.glbUrl, targetW, targetH, targetD, openingKind]);

  // Обновяване на имената на слотовете само при реална промяна в преводите от каталога
  useEffect(() => {
    if (
      !onMaterialsDiscoveredRef.current ||
      baseDiscoveredSlotsRef.current.length === 0
    ) {
      return;
    }
    onMaterialsDiscoveredRef.current(
      item.instanceId,
      applySlotDisplayLabels(
        baseDiscoveredSlotsRef.current,
        model.materialSlotLabels
      )
    );
  }, [item.instanceId, slotLabelsSignature]);

  // Прилагане на сменените цветове / PBR текстури (Diffuse, Bump, Normal, Roughness, Reflection) по частите на модела
  useEffect(() => {
    if (!loadedScene) return;
    let cancelled = false;

    const overrides = item.materialOverrides ?? {};
    const matMap = materialsByKeyRef.current;
    const backupMap = originalBackupRef.current;

    matMap.forEach((mats, key) => {
      const ov = overrides[key];
      const backup = backupMap.get(key);
      if (!backup) return;

      const texMeta = ov?.textureId
        ? textures.find((t) => t.id === ov.textureId) ?? null
        : null;

      if (texMeta) {
        const reflectivityVal =
          typeof texMeta.reflectivity === 'number' ? texMeta.reflectivity : 0.5;
        const hasReflectionSetup =
          Boolean(texMeta.reflectionMapUrl) ||
          typeof texMeta.reflectivity === 'number';

        Promise.all([
          getOrLoadItemTexture(texMeta.mapUrl, true),
          getOrLoadItemTexture(texMeta.bumpMapUrl, false),
          getOrLoadItemTexture(texMeta.normalUrl, false),
          getOrLoadItemTexture(texMeta.roughnessUrl, false),
          texMeta.roughnessUrl
            ? Promise.resolve(null)
            : getOrLoadItemTexture(texMeta.reflectionMapUrl, false),
        ]).then(
          ([
            baseDiffuse,
            baseBump,
            baseNormal,
            explicitRoughness,
            rawReflection,
          ]) => {
            if (cancelled || !baseDiffuse) return;

            let baseRoughness = explicitRoughness;
            if (!baseRoughness && rawReflection && texMeta.reflectionMapUrl) {
              const reflCacheKey = `${texMeta.reflectionMapUrl}:${reflectivityVal.toFixed(3)}`;
              baseRoughness = buildRoughnessFromReflectionTexture(
                reflCacheKey,
                rawReflection,
                reflectivityVal
              );
            }

            const repX = Math.max(0.25, 1 / Math.max(0.05, texMeta.tileWidthM));
            const repY = Math.max(0.25, 1 / Math.max(0.05, texMeta.tileHeightM));

            const texClone = cloneTextureWithRepeat(baseDiffuse, repX, repY);
            const bumpClone = cloneTextureWithRepeat(baseBump, repX, repY);
            const normalClone = cloneTextureWithRepeat(baseNormal, repX, repY);
            const roughClone = cloneTextureWithRepeat(baseRoughness, repX, repY);

            const baseRoughnessVal =
              ov?.roughness ?? texMeta.roughness ?? backup.roughness;
            const effectiveRoughness = roughClone
              ? 1
              : hasReflectionSetup
                ? Math.max(
                    0.08,
                    Math.min(1, baseRoughnessVal * (1 - reflectivityVal * 0.45))
                  )
                : baseRoughnessVal;
            const envMapIntensity = hasReflectionSetup
              ? 0.55 + reflectivityVal * 1.35
              : backup.envMapIntensity;

            for (const mat of mats) {
              mat.map = texClone;
              mat.bumpMap = bumpClone;
              mat.bumpScale =
                typeof texMeta.bumpScale === 'number' ? texMeta.bumpScale : 0.03;
              mat.normalMap = normalClone;
              mat.roughnessMap = roughClone;
              mat.color.set(ov?.color || '#ffffff');
              mat.roughness = effectiveRoughness;
              mat.metalness =
                ov?.metalness ?? texMeta.metalness ?? backup.metalness;
              mat.envMapIntensity = envMapIntensity;
              mat.needsUpdate = true;
            }
          }
        );
      } else {
        for (const mat of mats) {
          mat.map = ov?.color ? null : backup.map;
          mat.bumpMap = ov?.color ? null : backup.bumpMap;
          mat.bumpScale = backup.bumpScale;
          mat.normalMap = ov?.color ? null : backup.normalMap;
          mat.roughnessMap = ov?.color ? null : backup.roughnessMap;
          mat.color.set(ov?.color || backup.colorHex);
          mat.roughness = ov?.roughness ?? backup.roughness;
          mat.metalness = ov?.metalness ?? backup.metalness;
          mat.envMapIntensity = backup.envMapIntensity;
          mat.needsUpdate = true;
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [loadedScene, item.materialOverrides, textures]);

  // Синхронизиране на трансформацията от състоянието към 3D групата
  useEffect(() => {
    if (!groupObj || isDraggingRef.current) return;
    const mirrorSign = item.mirrored ? -1 : 1;
    const sx = Math.abs(item.scale[0] || 1);
    const sy = Math.abs(item.scale[1] || 1);
    const sz = Math.abs(item.scale[2] || 1);

    groupObj.position.set(item.position[0], item.position[1], item.position[2]);
    groupObj.rotation.set(item.rotation[0], item.rotation[1], item.rotation[2]);

    if (openingKind) {
      openingScaleRef.current = [sx, sy, sz];
      groupObj.scale.set(1 * mirrorSign, 1, 1);
      if (bakedVerticesRef.current.length > 0) {
        apply9SliceToOpeningMeshes(
          bakedVerticesRef.current,
          targetW,
          targetH,
          targetD,
          targetW * sx,
          targetH * sy,
          targetD * sz,
          openingKind
        );
      }
    } else {
      groupObj.scale.set(sx * mirrorSign, sy, sz);
    }
  }, [
    groupObj,
    item.position,
    item.rotation,
    item.scale,
    item.mirrored,
    openingKind,
    targetW,
    targetH,
    targetD,
  ]);

  function clampObjectTransform() {
    if (!groupObj || isLocked) return;
    const mirrorSign = item.mirrored ? -1 : 1;

    if (groupObj.position.y < 0) {
      groupObj.position.y = 0;
    }

    // Специална логика за ВРАТИ и ПРОЗОРЦИ (9-slice + автоматично вграждане в стена)
    if (openingKind) {
      if (openingKind === 'door' && transformTool === 'translate') {
        groupObj.position.y = 0;
      }

      let [sx, sy, sz] = openingScaleRef.current;

      if (transformTool === 'scale') {
        const dragSx = Math.abs(groupObj.scale.x);
        const dragSy = Math.abs(groupObj.scale.y);
        const dragSz = Math.abs(groupObj.scale.z);

        sx = Math.min(6, Math.max(0.25, openingScaleRef.current[0] * dragSx));
        sy = Math.min(4, Math.max(0.25, openingScaleRef.current[1] * dragSy));
        sz = Math.min(6, Math.max(0.25, openingScaleRef.current[2] * dragSz));
      }

      if (transformTool === 'translate' && walls.length > 0) {
        const activeWidthM = targetW * sx;
        const match = findWallSnapForOpening(
          [groupObj.position.x, groupObj.position.y, groupObj.position.z],
          groupObj.rotation.y,
          activeWidthM,
          walls,
          snapEnabled ? 0.45 : 0
        );

        if (snapEnabled && match) {
          groupObj.position.x = match.position[0];
          groupObj.position.z = match.position[2];
          groupObj.rotation.y = match.rotationY;

          const targetCasingDepthM = match.wallThicknessM + 0.024;
          sz = Math.max(0.2, targetCasingDepthM / targetD);
        }
      }

      if (bakedVerticesRef.current.length > 0) {
        apply9SliceToOpeningMeshes(
          bakedVerticesRef.current,
          targetW,
          targetH,
          targetD,
          targetW * sx,
          targetH * sy,
          targetD * sz,
          openingKind
        );
      }

      if (transformTool !== 'scale' || !isDraggingRef.current) {
        openingScaleRef.current = [sx, sy, sz];
        groupObj.scale.set(1 * mirrorSign, 1, 1);
      }
      return;
    }

    // Стандартна логика за мебели и декорации
    const absSx = Math.abs(groupObj.scale.x);

    if (model.scaleMode === 'fixed') {
      groupObj.scale.set(1 * mirrorSign, 1, 1);
    } else if (model.scaleMode === 'constrained' && model.scaleConstraints) {
      const baseW = Math.max(1, safeDims.width || 100);
      const baseH = Math.max(1, safeDims.height || 100);
      const baseD = Math.max(1, safeDims.depth || 100);

      const minCm = model.scaleConstraints.minCm ?? {
        width: 10,
        height: 10,
        depth: 10,
      };
      const maxCm = model.scaleConstraints.maxCm ?? {
        width: 1000,
        height: 1000,
        depth: 1000,
      };

      const minSx = Math.max(0.05, (minCm.width || 10) / baseW);
      const maxSx = Math.max(minSx, (maxCm.width || 1000) / baseW);
      const minSy = Math.max(0.05, (minCm.height || 10) / baseH);
      const maxSy = Math.max(minSy, (maxCm.height || 1000) / baseH);
      const minSz = Math.max(0.05, (minCm.depth || 10) / baseD);
      const maxSz = Math.max(minSz, (maxCm.depth || 1000) / baseD);

      const sx = model.scaleConstraints.allowX
        ? Math.min(maxSx, Math.max(minSx, absSx))
        : 1;
      const sy = model.scaleConstraints.allowY
        ? Math.min(maxSy, Math.max(minSy, groupObj.scale.y))
        : 1;
      const sz = model.scaleConstraints.allowZ
        ? Math.min(maxSz, Math.max(minSz, groupObj.scale.z))
        : 1;

      groupObj.scale.set(sx * mirrorSign, sy, sz);
    } else {
      groupObj.scale.set(
        Math.min(20, Math.max(0.05, absSx)) * mirrorSign,
        Math.min(20, Math.max(0.05, groupObj.scale.y)),
        Math.min(20, Math.max(0.05, groupObj.scale.z))
      );
    }

    if (transformTool === 'translate') {
      const activeWidthM = targetW * Math.abs(groupObj.scale.x);
      const activeHeightM = targetH * Math.abs(groupObj.scale.y);
      const activeDepthM = targetD * Math.abs(groupObj.scale.z);

      let wallSnapped = false;

      // 1) Снапване към стени и водещи линии
      if (walls.length > 0) {
        const snapped = snapFurnitureToWalls(
          [groupObj.position.x, groupObj.position.y, groupObj.position.z],
          groupObj.rotation.y,
          walls,
          {
            backOffsetM: activeDepthM / 2,
            halfWidthM: activeWidthM / 2,
            snapDistanceM: snapEnabled && canSnapToWall ? 0.34 : 0,
          }
        );

        if (snapEnabled && canSnapToWall && snapped.snapped) {
          groupObj.position.x = snapped.position[0];
          groupObj.position.z = snapped.position[2];
          groupObj.rotation.y = snapped.rotationY;
          wallSnapped = true;
        }

        if (isDraggingRef.current) {
          setWallGuides(snapped.guides);
        }
      }

      // 2) Снапване на мебел в мебел (по реален 2D отпечатък; при залепена стена се плъзга само по нея)
      if (snapEnabled && sceneObjects.length > 0) {
        const otherBoxes: FurnitureBoxItem[] = sceneObjects
          .filter((o) => o.instanceId !== item.instanceId)
          .map((o) => {
            const m = models.find((catM) => catM.id === o.modelId);
            const dims = o.dimensionsCm ??
              m?.dimensionsCm ?? { width: 100, height: 100, depth: 100 };
            const wM = Math.max(
              0.05,
              ((dims.width || 100) / 100) * Math.abs(o.scale[0])
            );
            const hM = Math.max(
              0.05,
              ((dims.height || 100) / 100) * Math.abs(o.scale[1])
            );
            const dM = Math.max(
              0.05,
              ((dims.depth || 100) / 100) * Math.abs(o.scale[2])
            );
            return {
              instanceId: o.instanceId,
              position: o.position,
              rotationY: o.rotation[1],
              widthM: wM,
              heightM: hM,
              depthM: dM,
              localFootprint: buildScaledFootprint(
                m?.glbUrl,
                wM,
                dM,
                o.mirrored
              ),
            };
          });

        const furSnap = snapFurnitureToFurniture(
          [groupObj.position.x, groupObj.position.y, groupObj.position.z],
          groupObj.rotation.y,
          otherBoxes,
          {
            widthM: activeWidthM,
            heightM: activeHeightM,
            depthM: activeDepthM,
            localFootprint: buildScaledFootprint(
              model.glbUrl,
              activeWidthM,
              activeDepthM,
              item.mirrored
            ),
            lockedToWall: wallSnapped,
            snapDistanceM: 0.06,
          }
        );

        if (furSnap.snapped) {
          groupObj.position.set(
            furSnap.position[0],
            furSnap.position[1],
            furSnap.position[2]
          );
          groupObj.rotation.y = furSnap.rotationY;
        }
      }
    }
  }

  function commitTransform() {
    if (!groupObj || isLocked) return;

    if (openingKind) {
      let [sx, sy, sz] = openingScaleRef.current;

      if (transformTool === 'scale') {
        sx = Math.min(
          6,
          Math.max(0.25, openingScaleRef.current[0] * Math.abs(groupObj.scale.x))
        );
        sy = Math.min(
          4,
          Math.max(0.25, openingScaleRef.current[1] * Math.abs(groupObj.scale.y))
        );
        sz = Math.min(
          6,
          Math.max(0.25, openingScaleRef.current[2] * Math.abs(groupObj.scale.z))
        );
      }

      if (walls.length > 0) {
        const match = findWallSnapForOpening(
          [groupObj.position.x, groupObj.position.y, groupObj.position.z],
          groupObj.rotation.y,
          targetW * sx,
          walls,
          snapEnabled ? 0.45 : 0
        );
        if (snapEnabled && match) {
          groupObj.position.x = match.position[0];
          groupObj.position.z = match.position[2];
          groupObj.rotation.y = match.rotationY;
          sz = Math.max(0.2, (match.wallThicknessM + 0.024) / targetD);
        }
      }

      openingScaleRef.current = [sx, sy, sz];
      const mirrorSign = item.mirrored ? -1 : 1;
      groupObj.scale.set(1 * mirrorSign, 1, 1);

      if (bakedVerticesRef.current.length > 0) {
        apply9SliceToOpeningMeshes(
          bakedVerticesRef.current,
          targetW,
          targetH,
          targetD,
          targetW * sx,
          targetH * sy,
          targetD * sz,
          openingKind
        );
      }

      const nextPos: [number, number, number] = [
        Number(groupObj.position.x.toFixed(4)),
        Number(groupObj.position.y.toFixed(4)),
        Number(groupObj.position.z.toFixed(4)),
      ];
      const nextRot: [number, number, number] = [
        Number(groupObj.rotation.x.toFixed(4)),
        Number(groupObj.rotation.y.toFixed(4)),
        Number(groupObj.rotation.z.toFixed(4)),
      ];
      const nextScale: [number, number, number] = [
        Number(sx.toFixed(4)),
        Number(sy.toFixed(4)),
        Number(sz.toFixed(4)),
      ];

      onTransformChange(item.instanceId, nextPos, nextRot, nextScale);
      return;
    }

    clampObjectTransform();

    const nextPos: [number, number, number] = [
      Number(groupObj.position.x.toFixed(4)),
      Number(groupObj.position.y.toFixed(4)),
      Number(groupObj.position.z.toFixed(4)),
    ];
    const nextRot: [number, number, number] = [
      Number(groupObj.rotation.x.toFixed(4)),
      Number(groupObj.rotation.y.toFixed(4)),
      Number(groupObj.rotation.z.toFixed(4)),
    ];
    const nextScale: [number, number, number] = [
      Number(Math.abs(groupObj.scale.x).toFixed(4)),
      Number(groupObj.scale.y.toFixed(4)),
      Number(groupObj.scale.z.toFixed(4)),
    ];

    onTransformChange(item.instanceId, nextPos, nextRot, nextScale);
  }

  function handleClick(e: ThreeEvent<MouseEvent>) {
    e.stopPropagation();
    const additive = Boolean(e.shiftKey || e.ctrlKey || e.metaKey);
    onSelect(item.instanceId, additive);
  }

  const activeBoxW =
    targetW * (openingKind ? Math.abs(item.scale[0] || 1) : 1);
  const activeBoxH =
    targetH * (openingKind ? Math.abs(item.scale[1] || 1) : 1);
  const activeBoxD =
    targetD * (openingKind ? Math.abs(item.scale[2] || 1) : 1);

  const showSelectionBox = isSelected || isMultiSelected;

  return (
    <>
      <group ref={setGroupObj} onClick={handleClick}>
        {loadedScene ? (
          <primitive object={loadedScene} />
        ) : (
          <mesh position={[0, activeBoxH / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[activeBoxW, activeBoxH, activeBoxD]} />
            <meshStandardMaterial
              color={loadError ? '#ef4444' : '#3b82f6'}
              roughness={0.65}
              metalness={0.1}
            />
          </mesh>
        )}

        {showSelectionBox && (
          <mesh position={[0, activeBoxH / 2, 0]}>
            <boxGeometry
              args={[
                activeBoxW + 0.015,
                activeBoxH + 0.015,
                activeBoxD + 0.015,
              ]}
            />
            <meshBasicMaterial
              color={
                isLocked
                  ? '#f59e0b'
                  : isMultiSelected && !isSelected
                    ? '#2dd4bf'
                    : openingKind
                      ? '#c084fc'
                      : '#38bdf8'
              }
              wireframe
              transparent
              opacity={0.55}
            />
          </mesh>
        )}
      </group>

      {isSelected && !hideGizmo && !isLocked && wallGuides.length > 0 && (
        <FurnitureWallGuides guides={wallGuides} />
      )}

      {isSelected && !hideGizmo && groupObj && !isLocked && (
        <TransformControls
          object={groupObj}
          mode={transformTool}
          onMouseDown={() => {
            isDraggingRef.current = true;
            onDraggingChange(true);
          }}
          onMouseUp={() => {
            isDraggingRef.current = false;
            onDraggingChange(false);
            setWallGuides([]);
            commitTransform();
          }}
          onObjectChange={clampObjectTransform}
        />
      )}
    </>
  );
}