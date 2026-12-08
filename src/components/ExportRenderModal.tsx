import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CatalogModel,
  CatalogTexture,
  SceneObject,
} from '../types/editor';
import {
  findClosedRoomPolygons,
  getWallLengthM,
  type RoomConfig,
} from '../types/room';

export type ExportTabMode =
  | '2d-cad'
  | '2d-textured'
  | '3d-plan'
  | 'ai-render'
  | 'bom';

export interface RenderCaptureRequest {
  mode: '2d-textured' | '3d-plan' | 'ai-render';
  cameraPlacement: 'auto-center' | 'current-view';
  eyeHeightM: number;
  fovDeg: number;
  yawDeg: number;
  includeDepthMap: boolean;
  backgroundStyle: 'studio-light' | 'dark-slate';
  showRoomAreas?: boolean;
  showWallDimensions?: boolean;
}

export interface RenderCaptureResult {
  colorDataUrl: string;
  depthDataUrl?: string;
}

interface ExportRenderModalProps {
  projectTitle: string;
  room: RoomConfig;
  sceneObjects: SceneObject[];
  models: CatalogModel[];
  textures: CatalogTexture[];
  onCapture3D: (req: RenderCaptureRequest) => Promise<RenderCaptureResult>;
  onEnterWalkthroughMode: (eyeHeightM: number, fovDeg: number) => void;
  onOpenFullBomModal: () => void;
  onClose: () => void;
}

interface ProjectBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  widthM: number;
  depthM: number;
}

function computeProjectBounds(
  room: RoomConfig,
  objects: SceneObject[]
): ProjectBounds {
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
  for (const o of objects) {
    minX = Math.min(minX, o.position[0] - 0.5);
    maxX = Math.max(maxX, o.position[0] + 0.5);
    minZ = Math.min(minZ, o.position[2] - 0.5);
    maxZ = Math.max(maxZ, o.position[2] + 0.5);
  }

  if (!Number.isFinite(minX)) {
    return {
      minX: -2.5,
      maxX: 2.5,
      minZ: -2,
      maxZ: 2,
      widthM: 5,
      depthM: 4,
    };
  }

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    widthM: Math.max(1, maxX - minX),
    depthM: Math.max(1, maxZ - minZ),
  };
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

function slugifyFilename(title: string): string {
  return (
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9а-яё_-]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'interior-project'
  );
}

function triggerDownloadUrl(url: string, filename: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function ExportRenderModal({
  projectTitle,
  room,
  sceneObjects,
  models,
  textures,
  onCapture3D,
  onEnterWalkthroughMode,
  onOpenFullBomModal,
  onClose,
}: ExportRenderModalProps) {
  const [activeTab, setActiveTab] = useState<ExportTabMode>('2d-cad');

  // Настройки за 2D CAD чертеж
  const [cadPaperTheme, setCadPaperTheme] = useState<'blueprint' | 'white'>(
    'white'
  );
  const [cadShowDimensions, setCadShowDimensions] = useState(true);
  const [cadShowAreas, setCadShowAreas] = useState(true);
  const [cadShowFurniture, setCadShowFurniture] = useState(true);

  // Настройки за 2D Цветен изглед с мебели
  const [texturedBg, setTexturedBg] = useState<'studio-light' | 'dark-slate'>(
    'studio-light'
  );
  const [texturedShowAreas, setTexturedShowAreas] = useState(true);
  const [texturedShowWallDims, setTexturedShowWallDims] = useState(true);

  // Настройки за 3D План (без таван)
  const [planCameraMode, setPlanCameraMode] = useState<
    'auto-center' | 'current-view'
  >('auto-center');
  const [planBg, setPlanBg] = useState<'studio-light' | 'dark-slate'>(
    'studio-light'
  );

  // Настройки за Базов 3D Рендер с таван (за AI)
  const [aiCameraMode, setAiCameraMode] = useState<
    'auto-center' | 'current-view'
  >('auto-center');
  const [eyeHeightM, setEyeHeightM] = useState<number>(1.55);
  const [fovDeg, setFovDeg] = useState<number>(62);
  const [yawDeg, setYawDeg] = useState<number>(0);
  const [includeDepthMap, setIncludeDepthMap] = useState<boolean>(true);
  const [aiPromptText, setAiPromptText] = useState<string>(
    'Photorealistic architectural interior photography, natural daylight coming through windows, warm oak wood textures, soft global illumination, 8k resolution, ArchDaily editorial style, preserve exact geometry and furniture placement'
  );

  // Резултат от заснемането на 3D/2D рендер
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [capturedResult, setCapturedResult] =
    useState<RenderCaptureResult | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const bounds = useMemo(
    () => computeProjectBounds(room, sceneObjects),
    [room, sceneObjects]
  );

  // Изчислени помещения и квадратури
  const roomAreasList = useMemo(() => {
    const items: Array<{
      id: string;
      name: string;
      areaM2: number;
      center: [number, number];
    }> = [];

    for (const z of room.floorZones ?? []) {
      const area = computePolygonAreaM2(z.points);
      if (area < 0.1) continue;
      items.push({
        id: z.id,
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
      const exists = items.some(
        (it) =>
          Math.hypot(it.center[0] - center[0], it.center[1] - center[1]) < 0.35
      );
      if (!exists) {
        items.push({
          id: `auto-room-${idx}`,
          name: `Помещение ${idx + 1}`,
          areaM2: area,
          center,
        });
      }
    });

    return items;
  }, [room.floorZones, room.walls]);

  const totalAreaM2 = useMemo(
    () => roomAreasList.reduce((sum, r) => sum + r.areaM2, 0),
    [roomAreasList]
  );

  // Автоматично заснемане при смяна на таба или параметрите
  const runCapture = useCallback(async () => {
    if (
      activeTab !== '2d-textured' &&
      activeTab !== '3d-plan' &&
      activeTab !== 'ai-render'
    ) {
      return;
    }

    setIsCapturing(true);
    setCaptureError(null);
    try {
      const req: RenderCaptureRequest =
        activeTab === '2d-textured'
          ? {
              mode: '2d-textured',
              cameraPlacement: 'auto-center',
              eyeHeightM: 20,
              fovDeg: 45,
              yawDeg: 0,
              includeDepthMap: false,
              backgroundStyle: texturedBg,
              showRoomAreas: texturedShowAreas,
              showWallDimensions: texturedShowWallDims,
            }
          : activeTab === '3d-plan'
            ? {
                mode: '3d-plan',
                cameraPlacement: planCameraMode,
                eyeHeightM: 6,
                fovDeg: 42,
                yawDeg: 0,
                includeDepthMap: false,
                backgroundStyle: planBg,
              }
            : {
                mode: 'ai-render',
                cameraPlacement: aiCameraMode,
                eyeHeightM,
                fovDeg,
                yawDeg,
                includeDepthMap,
                backgroundStyle: 'dark-slate',
              };

      const res = await onCapture3D(req);
      setCapturedResult(res);
    } catch (err: any) {
      setCaptureError(err?.message || 'Грешка при генериране на изгледа.');
    } finally {
      setIsCapturing(false);
    }
  }, [
    activeTab,
    texturedBg,
    texturedShowAreas,
    texturedShowWallDims,
    planCameraMode,
    planBg,
    aiCameraMode,
    eyeHeightM,
    fovDeg,
    yawDeg,
    includeDepthMap,
    onCapture3D,
  ]);

  useEffect(() => {
    if (
      activeTab === '2d-textured' ||
      activeTab === '3d-plan' ||
      activeTab === 'ai-render'
    ) {
      runCapture();
    }
  }, [activeTab, runCapture]);

  // Сваляне на 2D SVG или 2D PNG от векторния чертеж
  const handleDownload2dSvg = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgRef.current);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    triggerDownloadUrl(url, `${slugifyFilename(projectTitle)}-2d-plan.svg`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownload2dPng = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgRef.current);
    const svgBlob = new Blob([source], {
      type: 'image/svg+xml;charset=utf-8',
    });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 2400;
      canvas.height = 1700;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        triggerDownloadUrl(
          pngUrl,
          `${slugifyFilename(projectTitle)}-2d-plan.png`
        );
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  // Геометрия на SVG координатната система (1200 x 850)
  const svgW = 1200;
  const svgH = 850;
  const padPx = 110;
  const usableW = svgW - padPx * 2;
  const usableH = svgH - padPx * 2 - 45;
  const scalePxPerM = Math.min(usableW / bounds.widthM, usableH / bounds.depthM);
  const centerWorldX = (bounds.minX + bounds.maxX) / 2;
  const centerWorldZ = (bounds.minZ + bounds.maxZ) / 2;

  const toSvgX = (wx: number) =>
    svgW / 2 + (wx - centerWorldX) * scalePxPerM;
  const toSvgY = (wz: number) =>
    (svgH - 35) / 2 + (wz - centerWorldZ) * scalePxPerM;

  const isLightPaper = cadPaperTheme === 'white';
  const paperBg = isLightPaper ? '#ffffff' : '#0b1528';
  const gridStroke = isLightPaper ? '#e2e8f0' : '#1e293b';
  const wallFill = isLightPaper ? '#1e293b' : '#cbd5e1';
  const wallStroke = isLightPaper ? '#0f172a' : '#f8fafc';
  const dimColor = isLightPaper ? '#0284c7' : '#38bdf8';
  const textPrimary = isLightPaper ? '#0f172a' : '#f1f5f9';
  const textMuted = isLightPaper ? '#475569' : '#94a3b8';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(2, 6, 23, 0.82)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1200,
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: 'min(1220px, 96vw)',
          height: 'min(860px, 92vh)',
          backgroundColor: '#0f172a',
          border: '1px solid #334155',
          borderRadius: '14px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)',
          color: '#f8fafc',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div
          style={{
            padding: '14px 20px',
            borderBottom: '1px solid #1e293b',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: '#0b1120',
          }}
        >
          <div>
            <div style={{ fontSize: '15px', fontWeight: 700 }}>
              📸 Център за експорт и 3D рендер — {projectTitle}
            </div>
            <div style={{ fontSize: '11.5px', color: '#94a3b8', marginTop: 2 }}>
              Експорт на 2D архитектурен чертеж, цветен 2D изглед с мебели, 3D разрез и базов рендер за AI
            </div>
          </div>

          <button
            type="button"
            className="btn"
            onClick={onClose}
            style={{ padding: '6px 12px', fontSize: '12px' }}
          >
            ✕ Затвори
          </button>
        </div>

        {/* ТАБОВЕ */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '6px',
            padding: '10px 20px',
            backgroundColor: '#111827',
            borderBottom: '1px solid #1e293b',
          }}
        >
          <button
            type="button"
            className={`btn ${activeTab === '2d-cad' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('2d-cad')}
          >
            📐 1. 2D Чертеж (SVG / PNG)
          </button>
          <button
            type="button"
            className={`btn ${activeTab === '2d-textured' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('2d-textured')}
          >
            🗺 2. 2D Цветен изглед с мебели
          </button>
          <button
            type="button"
            className={`btn ${activeTab === '3d-plan' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('3d-plan')}
          >
            🧊 3. 3D План (без таван)
          </button>
          <button
            type="button"
            className={`btn ${activeTab === 'ai-render' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('ai-render')}
          >
            🏠 4. Базов 3D Рендер с таван
          </button>
          <button
            type="button"
            className={`btn ${activeTab === 'bom' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('bom')}
          >
            📋 5. Спецификация
          </button>
        </div>

        {/* СЪДЪРЖАНИЕ */}
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns:
              activeTab === 'bom' ? '1fr' : '310px 1fr',
            overflow: 'hidden',
          }}
        >
          {/* ЛЯВА КОНТРОЛНА КОЛОНА */}
          {activeTab !== 'bom' && (
            <div
              style={{
                borderRight: '1px solid #1e293b',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '14px',
                overflowY: 'auto',
                backgroundColor: '#0b1120',
              }}
            >
              {activeTab === '2d-cad' && (
                <>
                  <div
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      color: '#cbd5e1',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    Настройки на 2D чертежа
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '11.5px',
                        color: '#94a3b8',
                        marginBottom: 4,
                      }}
                    >
                      Стил на листа
                    </label>
                    <select
                      className="input-control"
                      style={{ width: '100%' }}
                      value={cadPaperTheme}
                      onChange={(e) =>
                        setCadPaperTheme(
                          e.target.value as 'blueprint' | 'white'
                        )
                      }
                    >
                      <option value="white">Бял архитектурен лист (за печат)</option>
                      <option value="blueprint">Тъмен инженерен Blueprint</option>
                    </select>
                  </div>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={cadShowDimensions}
                      onChange={(e) => setCadShowDimensions(e.target.checked)}
                    />
                    Коти и дължини на стените
                  </label>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={cadShowAreas}
                      onChange={(e) => setCadShowAreas(e.target.checked)}
                    />
                    Квадратури на помещенията (м²)
                  </label>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={cadShowFurniture}
                      onChange={(e) => setCadShowFurniture(e.target.checked)}
                    />
                    Контури на обзавеждането
                  </label>

                  <div
                    style={{
                      marginTop: 'auto',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={handleDownload2dSvg}
                      style={{ justifyContent: 'center' }}
                    >
                      ⬇ Изтегли векторен SVG
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={handleDownload2dPng}
                      style={{ justifyContent: 'center' }}
                    >
                      ⬇ Изтегли 2D Чертеж (PNG)
                    </button>
                  </div>
                </>
              )}

              {activeTab === '2d-textured' && (
                <>
                  <div
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      color: '#cbd5e1',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    2D Презентационен план (отгоре)
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '11.5px',
                        color: '#94a3b8',
                        marginBottom: 4,
                      }}
                    >
                      Фон на изображението
                    </label>
                    <select
                      className="input-control"
                      style={{ width: '100%' }}
                      value={texturedBg}
                      onChange={(e) =>
                        setTexturedBg(
                          e.target.value as 'studio-light' | 'dark-slate'
                        )
                      }
                    >
                      <option value="studio-light">
                        Чист бял студиен фон (за оферта / клиент)
                      </option>
                      <option value="dark-slate">Тъмен фон (презентация)</option>
                    </select>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      padding: '10px',
                      backgroundColor: '#111827',
                      border: '1px solid #1e293b',
                      borderRadius: '8px',
                    }}
                  >
                    <div
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        color: '#94a3b8',
                      }}
                    >
                      Надписи върху плана
                    </div>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={texturedShowAreas}
                        onChange={(e) => setTexturedShowAreas(e.target.checked)}
                      />
                      Квадратури на помещенията (м²)
                    </label>

                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={texturedShowWallDims}
                        onChange={(e) =>
                          setTexturedShowWallDims(e.target.checked)
                        }
                      />
                      Размери на стените (м)
                    </label>
                  </div>

                  <div
                    style={{
                      fontSize: '11.5px',
                      color: '#94a3b8',
                      lineHeight: 1.5,
                      backgroundColor: '#111827',
                      padding: '10px',
                      borderRadius: '8px',
                      border: '1px solid #1e293b',
                    }}
                  >
                    Ортографски поглед отгоре с реалните подови настилки, текстури, мебели, врати, тераси и меки сенки — без гизмота и помощни точки.
                  </div>

                  <button
                    type="button"
                    className="btn"
                    onClick={runCapture}
                    disabled={isCapturing}
                    style={{ justifyContent: 'center' }}
                  >
                    🔄 Обнови 2D изгледа
                  </button>

                  {capturedResult && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{
                        marginTop: 'auto',
                        justifyContent: 'center',
                      }}
                      onClick={() =>
                        triggerDownloadUrl(
                          capturedResult.colorDataUrl,
                          `${slugifyFilename(projectTitle)}-2d-colored-plan.png`
                        )
                      }
                    >
                      ⬇ Изтегли 2D Цветен изглед (PNG)
                    </button>
                  )}
                </>
              )}

              {activeTab === '3d-plan' && (
                <>
                  <div
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      color: '#cbd5e1',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    3D Аксонометричен разрез
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '11.5px',
                        color: '#94a3b8',
                        marginBottom: 4,
                      }}
                    >
                      Позиция на камерата
                    </label>
                    <select
                      className="input-control"
                      style={{ width: '100%' }}
                      value={planCameraMode}
                      onChange={(e) =>
                        setPlanCameraMode(
                          e.target.value as 'auto-center' | 'current-view'
                        )
                      }
                    >
                      <option value="auto-center">
                        Автоматичен изометричен изглед отгоре
                      </option>
                      <option value="current-view">
                        Текущият ракурс от 3D сцената
                      </option>
                    </select>
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '11.5px',
                        color: '#94a3b8',
                        marginBottom: 4,
                      }}
                    >
                      Фон на изображението
                    </label>
                    <select
                      className="input-control"
                      style={{ width: '100%' }}
                      value={planBg}
                      onChange={(e) =>
                        setPlanBg(
                          e.target.value as 'studio-light' | 'dark-slate'
                        )
                      }
                    >
                      <option value="studio-light">Светъл студиен фон</option>
                      <option value="dark-slate">Тъмен фон</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    className="btn"
                    onClick={runCapture}
                    disabled={isCapturing}
                    style={{ justifyContent: 'center' }}
                  >
                    🔄 Обнови 3D плана
                  </button>

                  {capturedResult && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{
                        marginTop: 'auto',
                        justifyContent: 'center',
                      }}
                      onClick={() =>
                        triggerDownloadUrl(
                          capturedResult.colorDataUrl,
                          `${slugifyFilename(projectTitle)}-3d-cutaway.png`
                        )
                      }
                    >
                      ⬇ Изтегли 3D План (PNG)
                    </button>
                  )}
                </>
              )}

              {activeTab === 'ai-render' && (
                <>
                  <div
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      color: '#cbd5e1',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    Базов 3D кадър с таван (за AI)
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '11.5px',
                        color: '#94a3b8',
                        marginBottom: 4,
                      }}
                    >
                      Режим на камерата
                    </label>
                    <select
                      className="input-control"
                      style={{ width: '100%' }}
                      value={aiCameraMode}
                      onChange={(e) =>
                        setAiCameraMode(
                          e.target.value as 'auto-center' | 'current-view'
                        )
                      }
                    >
                      <option value="auto-center">
                        Вътре в стаята (човешки ръст)
                      </option>
                      <option value="current-view">
                        Текущата камера от 3D сцената
                      </option>
                    </select>
                  </div>

                  {aiCameraMode === 'auto-center' && (
                    <>
                      <div>
                        <label
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: '11.5px',
                            color: '#94a3b8',
                            marginBottom: 4,
                          }}
                        >
                          <span>Височина на очите:</span>
                          <strong style={{ color: '#f8fafc' }}>
                            {eyeHeightM.toFixed(2)} м
                          </strong>
                        </label>
                        <input
                          type="range"
                          min={0.9}
                          max={2.2}
                          step={0.05}
                          style={{ width: '100%' }}
                          value={eyeHeightM}
                          onChange={(e) =>
                            setEyeHeightM(parseFloat(e.target.value))
                          }
                        />
                      </div>

                      <div>
                        <label
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            fontSize: '11.5px',
                            color: '#94a3b8',
                            marginBottom: 4,
                          }}
                        >
                          <span>Посока на погледа (Yaw):</span>
                          <strong style={{ color: '#f8fafc' }}>{yawDeg}°</strong>
                        </label>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={5}
                          style={{ width: '100%' }}
                          value={yawDeg}
                          onChange={(e) => setYawDeg(parseInt(e.target.value, 10))}
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: '11.5px',
                        color: '#94a3b8',
                        marginBottom: 4,
                      }}
                    >
                      <span>Ширина на обектива (FOV):</span>
                      <strong style={{ color: '#f8fafc' }}>{fovDeg}°</strong>
                    </label>
                    <input
                      type="range"
                      min={35}
                      max={85}
                      step={1}
                      style={{ width: '100%' }}
                      value={fovDeg}
                      onChange={(e) => setFovDeg(parseInt(e.target.value, 10))}
                    />
                  </div>

                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: '12px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={includeDepthMap}
                      onChange={(e) => setIncludeDepthMap(e.target.checked)}
                    />
                    Генерирай Depth Map (за ControlNet)
                  </label>

                  <button
                    type="button"
                    className="btn"
                    style={{ justifyContent: 'center' }}
                    onClick={() => {
                      onEnterWalkthroughMode(eyeHeightM, fovDeg);
                      onClose();
                    }}
                  >
                    🚶 Влез в стаята и нагласи ракурс с WASD
                  </button>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '11px',
                        color: '#94a3b8',
                        marginBottom: 4,
                      }}
                    >
                      Готов AI Prompt (Flux / Midjourney / ControlNet):
                    </label>
                    <textarea
                      className="input-control"
                      rows={4}
                      style={{
                        width: '100%',
                        fontSize: '11px',
                        lineHeight: 1.4,
                        resize: 'vertical',
                      }}
                      value={aiPromptText}
                      onChange={(e) => setAiPromptText(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn"
                      style={{
                        width: '100%',
                        marginTop: 4,
                        justifyContent: 'center',
                        fontSize: '11px',
                      }}
                      onClick={() => {
                        navigator.clipboard?.writeText(aiPromptText);
                        setCopiedPrompt(true);
                        setTimeout(() => setCopiedPrompt(false), 2000);
                      }}
                    >
                      {copiedPrompt ? '✓ Копирано!' : '📋 Копирай AI Prompt'}
                    </button>
                  </div>

                  {capturedResult && (
                    <div
                      style={{
                        marginTop: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                      }}
                    >
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ justifyContent: 'center' }}
                        onClick={() =>
                          triggerDownloadUrl(
                            capturedResult.colorDataUrl,
                            `${slugifyFilename(projectTitle)}-base-3d-render.png`
                          )
                        }
                      >
                        ⬇ Изтегли Базов 3D Рендер (PNG)
                      </button>

                      {capturedResult.depthDataUrl && (
                        <button
                          type="button"
                          className="btn"
                          style={{ justifyContent: 'center' }}
                          onClick={() =>
                            triggerDownloadUrl(
                              capturedResult.depthDataUrl!,
                              `${slugifyFilename(projectTitle)}-depth-map.png`
                            )
                          }
                        >
                          ⬇ Изтегли Depth Map (PNG)
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ДЯСНА ЗОНА ЗА ВИЗУАЛИЗАЦИЯ */}
          <div
            style={{
              flex: 1,
              backgroundColor: '#060a14',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '16px',
              overflow: 'auto',
            }}
          >
            {activeTab === '2d-cad' && (
              <svg
                ref={svgRef}
                viewBox={`0 0 ${svgW} ${svgH}`}
                style={{
                  width: '100%',
                  height: '100%',
                  maxHeight: '100%',
                  backgroundColor: paperBg,
                  borderRadius: '8px',
                  border: '1px solid #334155',
                }}
              >
                <rect x={0} y={0} width={svgW} height={svgH} fill={paperBg} />

                {/* Мрежа 1м x 1м */}
                {Array.from({
                  length: Math.ceil(bounds.widthM) + 4,
                }).map((_, idx) => {
                  const wx = Math.floor(bounds.minX) - 1 + idx;
                  const sx = toSvgX(wx);
                  return (
                    <line
                      key={`gx-${idx}`}
                      x1={sx}
                      y1={20}
                      x2={sx}
                      y2={svgH - 55}
                      stroke={gridStroke}
                      strokeWidth={1}
                    />
                  );
                })}
                {Array.from({
                  length: Math.ceil(bounds.depthM) + 4,
                }).map((_, idx) => {
                  const wz = Math.floor(bounds.minZ) - 1 + idx;
                  const sy = toSvgY(wz);
                  return (
                    <line
                      key={`gz-${idx}`}
                      x1={20}
                      y1={sy}
                      x2={svgW - 20}
                      y2={sy}
                      stroke={gridStroke}
                      strokeWidth={1}
                    />
                  );
                })}

                {/* Подови зони и тераси */}
                {(room.floorZones ?? []).map((z) => {
                  if (z.points.length < 3) return null;
                  const ptsStr = z.points
                    .map(([x, zz]) => `${toSvgX(x)},${toSvgY(zz)}`)
                    .join(' ');
                  return (
                    <polygon
                      key={`svg-zone-${z.id}`}
                      points={ptsStr}
                      fill={
                        z.isTerrace
                          ? isLightPaper
                            ? 'rgba(148, 163, 184, 0.22)'
                            : 'rgba(56, 189, 248, 0.14)'
                          : isLightPaper
                            ? 'rgba(217, 119, 6, 0.08)'
                            : 'rgba(148, 163, 184, 0.08)'
                      }
                      stroke={
                        z.isTerrace
                          ? '#0284c7'
                          : isLightPaper
                            ? '#cbd5e1'
                            : '#334155'
                      }
                      strokeWidth={z.isTerrace ? 2 : 1}
                      strokeDasharray={z.isTerrace ? '6 4' : undefined}
                    />
                  );
                })}

                {/* Контури на обзавеждането */}
                {cadShowFurniture &&
                  sceneObjects.map((obj) => {
                    let wM = 0.8;
                    let dM = 0.8;
                    const foundModel = models.find(
                      (item) => item.id === obj.modelId
                    );
                    if (
                      obj.parametric?.kind === 'wardrobe' &&
                      obj.parametric.wardrobe
                    ) {
                      wM = (obj.parametric.wardrobe.widthCm || 120) / 100;
                      dM = (obj.parametric.wardrobe.depthCm || 60) / 100;
                    } else if (
                      obj.parametric?.kind === 'kitchen' &&
                      obj.parametric.kitchen
                    ) {
                      wM = (obj.parametric.kitchen.widthCm || 200) / 100;
                      dM = (obj.parametric.kitchen.depthCm || 60) / 100;
                    } else {
                      const dims = obj.dimensionsCm ?? foundModel?.dimensionsCm;
                      if (dims) {
                        wM =
                          ((dims.width || 80) / 100) *
                          Math.abs(obj.scale[0] || 1);
                        dM =
                          ((dims.depth || 80) / 100) *
                          Math.abs(obj.scale[2] || 1);
                      }
                    }

                    const cx = toSvgX(obj.position[0]);
                    const cy = toSvgY(obj.position[2]);
                    const rw = Math.max(6, wM * scalePxPerM);
                    const rd = Math.max(6, dM * scalePxPerM);
                    const rotDeg = (-(obj.rotation[1] || 0) * 180) / Math.PI;
                    const displayLabel = (
                      obj.name ||
                      foundModel?.name ||
                      'Обект'
                    ).slice(0, 14);

                    return (
                      <g
                        key={`svg-obj-${obj.instanceId}`}
                        transform={`translate(${cx}, ${cy}) rotate(${rotDeg})`}
                      >
                        <rect
                          x={-rw / 2}
                          y={-rd / 2}
                          width={rw}
                          height={rd}
                          fill={
                            isLightPaper
                              ? 'rgba(14, 165, 233, 0.12)'
                              : 'rgba(56, 189, 248, 0.18)'
                          }
                          stroke={isLightPaper ? '#0284c7' : '#38bdf8'}
                          strokeWidth={1.4}
                          rx={2}
                        />
                        <text
                          x={0}
                          y={3}
                          textAnchor="middle"
                          fontSize={10}
                          fill={textMuted}
                          fontFamily="sans-serif"
                        >
                          {displayLabel}
                        </text>
                      </g>
                    );
                  })}

                {/* Стени, отвори и коти */}
                {room.walls.map((w) => {
                  const len = getWallLengthM(w);
                  if (len < 0.02) return null;

                  const dx = w.end[0] - w.start[0];
                  const dz = w.end[1] - w.start[1];
                  const nx = -dz / len;
                  const nz = dx / len;
                  const halfT = (w.thicknessM || 0.15) / 2;

                  const p1: [number, number] = [
                    w.start[0] + nx * halfT,
                    w.start[1] + nz * halfT,
                  ];
                  const p2: [number, number] = [
                    w.end[0] + nx * halfT,
                    w.end[1] + nz * halfT,
                  ];
                  const p3: [number, number] = [
                    w.end[0] - nx * halfT,
                    w.end[1] - nz * halfT,
                  ];
                  const p4: [number, number] = [
                    w.start[0] - nx * halfT,
                    w.start[1] - nz * halfT,
                  ];

                  const polyPts = [p1, p2, p3, p4]
                    .map(([x, z]) => `${toSvgX(x)},${toSvgY(z)}`)
                    .join(' ');

                  const midX = (w.start[0] + w.end[0]) / 2 + nx * (halfT + 0.28);
                  const midZ = (w.start[1] + w.end[1]) / 2 + nz * (halfT + 0.28);

                  return (
                    <g key={`svg-wall-${w.id}`}>
                      <polygon
                        points={polyPts}
                        fill={wallFill}
                        stroke={wallStroke}
                        strokeWidth={1.2}
                      />

                      {(w.openings ?? []).map((op) => {
                        const t0 = op.offsetFromStartM / len;
                        const t1 = (op.offsetFromStartM + op.widthM) / len;
                        const ox1 = w.start[0] + dx * t0;
                        const oz1 = w.start[1] + dz * t0;
                        const ox2 = w.start[0] + dx * t1;
                        const oz2 = w.start[1] + dz * t1;

                        const opPts = [
                          [ox1 + nx * halfT, oz1 + nz * halfT],
                          [ox2 + nx * halfT, oz2 + nz * halfT],
                          [ox2 - nx * halfT, oz2 - nz * halfT],
                          [ox1 - nx * halfT, oz1 - nz * halfT],
                        ]
                          .map(([x, z]) => `${toSvgX(x)},${toSvgY(z)}`)
                          .join(' ');

                        return (
                          <polygon
                            key={`svg-op-${op.id}`}
                            points={opPts}
                            fill={paperBg}
                            stroke={
                              op.type === 'door' ? '#f59e0b' : '#38bdf8'
                            }
                            strokeWidth={1.6}
                          />
                        );
                      })}

                      {cadShowDimensions && len >= 0.25 && (
                        <text
                          x={toSvgX(midX)}
                          y={toSvgY(midZ)}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={700}
                          fill={dimColor}
                          fontFamily="monospace"
                        >
                          {len.toFixed(2)} м
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Квадратури на помещенията */}
                {cadShowAreas &&
                  roomAreasList.map((r) => (
                    <g
                      key={`svg-area-${r.id}`}
                      transform={`translate(${toSvgX(r.center[0])}, ${toSvgY(r.center[1])})`}
                    >
                      <rect
                        x={-54}
                        y={-18}
                        width={108}
                        height={34}
                        rx={5}
                        fill={
                          isLightPaper
                            ? 'rgba(255,255,255,0.9)'
                            : 'rgba(15,23,42,0.88)'
                        }
                        stroke={dimColor}
                        strokeWidth={1}
                      />
                      <text
                        x={0}
                        y={-3}
                        textAnchor="middle"
                        fontSize={10}
                        fill={textMuted}
                        fontFamily="sans-serif"
                      >
                        {r.name}
                      </text>
                      <text
                        x={0}
                        y={11}
                        textAnchor="middle"
                        fontSize={12}
                        fontWeight={700}
                        fill={textPrimary}
                        fontFamily="monospace"
                      >
                        {r.areaM2.toFixed(2)} м²
                      </text>
                    </g>
                  ))}

                {/* Архитектурен щемпел долу */}
                <g transform={`translate(20, ${svgH - 42})`}>
                  <rect
                    x={0}
                    y={0}
                    width={svgW - 40}
                    height={30}
                    rx={4}
                    fill={isLightPaper ? '#f1f5f9' : '#111827'}
                    stroke={isLightPaper ? '#cbd5e1' : '#334155'}
                  />
                  <text
                    x={14}
                    y={19}
                    fontSize={12}
                    fontWeight={700}
                    fill={textPrimary}
                    fontFamily="sans-serif"
                  >
                    ПРОЕКТ: {projectTitle} | Височина таван:{' '}
                    {room.ceilingHeightM.toFixed(2)} м | Обща площ:{' '}
                    {totalAreaM2.toFixed(2)} м²
                  </text>
                </g>
              </svg>
            )}

            {(activeTab === '2d-textured' ||
              activeTab === '3d-plan' ||
              activeTab === 'ai-render') && (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 12,
                }}
              >
                {isCapturing && (
                  <div style={{ fontSize: '13px', color: '#38bdf8' }}>
                    ⏳ Генериране на изгледа от 3D сцената...
                  </div>
                )}

                {captureError && (
                  <div
                    style={{
                      padding: '12px 16px',
                      backgroundColor: 'rgba(239, 68, 68, 0.14)',
                      border: '1px solid #ef4444',
                      borderRadius: '8px',
                      color: '#fca5a5',
                      fontSize: '12.5px',
                    }}
                  >
                    ❌ {captureError}
                  </div>
                )}

                {!isCapturing && capturedResult && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns:
                        activeTab === 'ai-render' && capturedResult.depthDataUrl
                          ? '1fr 1fr'
                          : '1fr',
                      gap: 12,
                      width: '100%',
                      height: '100%',
                      alignItems: 'center',
                    }}
                  >
                    <div
                      style={{
                        height: '100%',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <img
                        src={capturedResult.colorDataUrl}
                        alt="Генериран изглед"
                        style={{
                          maxWidth: '100%',
                          maxHeight: '100%',
                          objectFit: 'contain',
                          borderRadius: '8px',
                          border: '1px solid #334155',
                          boxShadow: '0 10px 30px rgba(0, 0, 0, 0.5)',
                        }}
                      />
                    </div>

                    {activeTab === 'ai-render' &&
                      capturedResult.depthDataUrl && (
                        <div
                          style={{
                            height: '100%',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <img
                            src={capturedResult.depthDataUrl}
                            alt="Depth Map за ControlNet"
                            style={{
                              maxWidth: '100%',
                              maxHeight: '100%',
                              objectFit: 'contain',
                              borderRadius: '8px',
                              border: '1px solid #334155',
                            }}
                          />
                          <div
                            style={{
                              fontSize: '11px',
                              color: '#94a3b8',
                              marginTop: 6,
                            }}
                          >
                            Depth Map (ControlNet Depth)
                          </div>
                        </div>
                      )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'bom' && (
              <div
                style={{
                  maxWidth: '520px',
                  textAlign: 'center',
                  backgroundColor: '#0f172a',
                  border: '1px solid #334155',
                  borderRadius: '12px',
                  padding: '24px',
                }}
              >
                <div style={{ fontSize: '16px', fontWeight: 700 }}>
                  📋 Количествена сметка и разкрой (BOM)
                </div>
                <p
                  style={{
                    fontSize: '12.5px',
                    color: '#94a3b8',
                    lineHeight: 1.5,
                    margin: '12px 0 18px',
                  }}
                >
                  Пълният списък с квадратури на стени, подове, настилки (
                  {textures.length} текстури), врати, прозорци, мебели (
                  {sceneObjects.length} бр.) и детайли за разкрой е достъпен в
                  специализирания прозорец за спецификация и PDF/CSV експорт.
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    onClose();
                    onOpenFullBomModal();
                  }}
                >
                  Отвори пълната спецификация и разкрой →
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}