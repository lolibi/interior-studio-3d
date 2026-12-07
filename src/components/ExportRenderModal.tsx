import { useEffect, useMemo, useState } from 'react';
import type {
  CatalogModel,
  CatalogTexture,
  SceneObject,
} from '../types/editor';
import type { RoomConfig } from '../types/room';
import {
  build2DPlanSvg,
  render2DPlanToPngDataUrl,
  triggerDataUrlDownload,
  triggerTextDownload,
} from '../utils/export2dPlan';
import { buildProjectBomReport, exportBomToCsv } from '../utils/projectBom';

export type ExportTab = '2d' | '3d-plan' | 'ai-render' | 'bom';

export interface RenderCaptureRequest {
  mode: '3d-plan' | 'ai-render';
  cameraPlacement: 'auto-center' | 'current-view';
  eyeHeightM: number;
  yawDeg: number;
  fovDeg: number;
  includeDepthMap: boolean;
  backgroundStyle: 'studio-light' | 'dark-scene';
}

export interface RenderCaptureResult {
  colorDataUrl: string;
  depthDataUrl?: string;
}

export interface ExportRenderModalProps {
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

function sanitizeFileName(raw: string): string {
  const cleaned = raw.trim().replace(/[<>:"/\\|?*]+/g, '_');
  return cleaned || 'proekt-3d';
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
  const [activeTab, setActiveTab] = useState<ExportTab>('2d');

  // Опции за 2D план
  const [showDimensions2D, setShowDimensions2D] = useState(true);
  const [showFurnitureLabels2D, setShowFurnitureLabels2D] = useState(true);
  const [showRoomAreas2D, setShowRoomAreas2D] = useState(true);
  const [isExporting2D, setIsExporting2D] = useState(false);

  // Опции за 3D план (без таван)
  const [plan3dPlacement, setPlan3dPlacement] = useState<
    'auto-center' | 'current-view'
  >('auto-center');
  const [plan3dBg, setPlan3dBg] = useState<'studio-light' | 'dark-scene'>(
    'studio-light'
  );
  const [plan3dPreview, setPlan3dPreview] = useState<string | null>(null);
  const [isCapturing3dPlan, setIsCapturing3dPlan] = useState(false);

  // Опции за Базов 3D Рендер с таван (за AI)
  const [aiPlacement, setAiPlacement] = useState<
    'auto-center' | 'current-view'
  >('auto-center');
  const [eyeHeightCm, setEyeHeightCm] = useState<number>(165);
  const [yawDeg, setYawDeg] = useState<number>(0);
  const [fovDeg, setFovDeg] = useState<number>(62);
  const [generateDepth, setGenerateDepth] = useState<boolean>(true);
  const [aiColorPreview, setAiColorPreview] = useState<string | null>(null);
  const [aiDepthPreview, setAiDepthPreview] = useState<string | null>(null);
  const [isCapturingAi, setIsCapturingAi] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const safeBaseName = useMemo(
    () => sanitizeFileName(projectTitle),
    [projectTitle]
  );

  // Генериране на живия SVG за 2D преглед
  const svg2dContent = useMemo(
    () =>
      build2DPlanSvg({
        projectTitle,
        room,
        sceneObjects,
        models,
        showDimensions: showDimensions2D,
        showFurnitureLabels: showFurnitureLabels2D,
        showRoomAreas: showRoomAreas2D,
      }),
    [
      projectTitle,
      room,
      sceneObjects,
      models,
      showDimensions2D,
      showFurnitureLabels2D,
      showRoomAreas2D,
    ]
  );

  const svg2dDataUri = useMemo(
    () =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg2dContent)}`,
    [svg2dContent]
  );

  // Автоматично заснемане при отваряне на таб 3D План или AI Рендер
  useEffect(() => {
    setCaptureError(null);
    if (activeTab === '3d-plan' && !plan3dPreview && !isCapturing3dPlan) {
      void handleRun3dPlanCapture();
    } else if (activeTab === 'ai-render' && !aiColorPreview && !isCapturingAi) {
      void handleRunAiCapture();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const handleDownload2dSvg = () => {
    triggerTextDownload(
      svg2dContent,
      `${safeBaseName}-2D-plan.svg`,
      'image/svg+xml;charset=utf-8'
    );
  };

  const handleDownload2dPng = async () => {
    setIsExporting2D(true);
    setCaptureError(null);
    try {
      const pngUrl = await render2DPlanToPngDataUrl({
        projectTitle,
        room,
        sceneObjects,
        models,
        showDimensions: showDimensions2D,
        showFurnitureLabels: showFurnitureLabels2D,
        showRoomAreas: showRoomAreas2D,
      });
      triggerDataUrlDownload(pngUrl, `${safeBaseName}-2D-plan.png`);
    } catch (err) {
      setCaptureError(
        err instanceof Error ? err.message : 'Грешка при генериране на 2D PNG.'
      );
    } finally {
      setIsExporting2D(false);
    }
  };

  const handleRun3dPlanCapture = async () => {
    setIsCapturing3dPlan(true);
    setCaptureError(null);
    try {
      const res = await onCapture3D({
        mode: '3d-plan',
        cameraPlacement: plan3dPlacement,
        eyeHeightM: 1.65,
        yawDeg: 0,
        fovDeg: 45,
        includeDepthMap: false,
        backgroundStyle: plan3dBg,
      });
      setPlan3dPreview(res.colorDataUrl);
    } catch (err) {
      setCaptureError(
        err instanceof Error ? err.message : 'Грешка при заснемане на 3D план.'
      );
    } finally {
      setIsCapturing3dPlan(false);
    }
  };

  const handleRunAiCapture = async () => {
    setIsCapturingAi(true);
    setCaptureError(null);
    try {
      const res = await onCapture3D({
        mode: 'ai-render',
        cameraPlacement: aiPlacement,
        eyeHeightM: eyeHeightCm / 100,
        yawDeg,
        fovDeg,
        includeDepthMap: generateDepth,
        backgroundStyle: 'studio-light',
      });
      setAiColorPreview(res.colorDataUrl);
      setAiDepthPreview(res.depthDataUrl ?? null);
    } catch (err) {
      setCaptureError(
        err instanceof Error
          ? err.message
          : 'Грешка при генериране на базов 3D рендер.'
      );
    } finally {
      setIsCapturingAi(false);
    }
  };

  const bomSummary = useMemo(
    () => buildProjectBomReport(room, sceneObjects, models, textures).summary,
    [room, sceneObjects, models, textures]
  );

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 135,
        backgroundColor: 'rgba(2, 6, 23, 0.84)',
        backdropFilter: 'blur(5px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: 'min(1140px, 96vw)',
          height: 'min(820px, 93vh)',
          backgroundColor: '#0f172a',
          border: '1px solid #334155',
          borderRadius: '14px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 26px 70px rgba(0, 0, 0, 0.8)',
        }}
      >
        {/* ЗАГЛАВНА ЛЕНТА */}
        <div
          style={{
            padding: '12px 18px',
            borderBottom: '1px solid #1e293b',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div>
            <div style={{ fontSize: '15.5px', fontWeight: 700, color: '#f8fafc' }}>
              📤 Център за експорт и 3D рендер — {projectTitle}
            </div>
            <div style={{ fontSize: '11.5px', color: '#94a3b8' }}>
              Експорт на 2D архитектурен чертеж, 3D разрез, базов рендер с таван за AI и спецификация
            </div>
          </div>
          <button type="button" className="btn" onClick={onClose}>
            ✕ Затвори
          </button>
        </div>

        {/* ТАБОВЕ */}
        <div
          style={{
            padding: '10px 18px',
            borderBottom: '1px solid #1e293b',
            backgroundColor: '#0b1220',
            display: 'flex',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className={`btn ${activeTab === '2d' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('2d')}
          >
            📐 1. 2D План (SVG / PNG)
          </button>
          <button
            type="button"
            className={`btn ${activeTab === '3d-plan' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('3d-plan')}
          >
            🧊 2. 3D План (без таван)
          </button>
          <button
            type="button"
            className={`btn ${activeTab === 'ai-render' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('ai-render')}
          >
            🎬 3. Базов 3D Рендер с таван (за AI)
          </button>
          <button
            type="button"
            className={`btn ${activeTab === 'bom' ? 'btn-active' : ''}`}
            onClick={() => setActiveTab('bom')}
          >
            📋 4. Спецификация и разкрой
          </button>
        </div>

        {captureError && (
          <div
            style={{
              margin: '10px 18px 0',
              padding: '8px 12px',
              borderRadius: '8px',
              backgroundColor: 'rgba(239, 68, 68, 0.16)',
              border: '1px solid rgba(239, 68, 68, 0.45)',
              color: '#fca5a5',
              fontSize: '12px',
            }}
          >
            ⚠ {captureError}
          </div>
        )}

        {/* СЪДЪРЖАНИЕ НА ТАБОВЕТЕ */}
        <div style={{ flex: 1, overflow: 'hidden', display: 'flex' }}>
          {/* ТАБ 1: 2D ПЛАН */}
          {activeTab === '2d' && (
            <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
              <div
                style={{
                  width: '290px',
                  borderRight: '1px solid #1e293b',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  backgroundColor: '#0b1220',
                }}
              >
                <div className="section-label" style={{ marginBottom: 0 }}>
                  Настройки на 2D чертежа
                </div>

                <label className="settings-row">
                  <span>📏 Коти на стените</span>
                  <input
                    type="checkbox"
                    checked={showDimensions2D}
                    onChange={(e) => setShowDimensions2D(e.target.checked)}
                  />
                </label>

                <label className="settings-row">
                  <span>🏷 Имена и размери мебели</span>
                  <input
                    type="checkbox"
                    checked={showFurnitureLabels2D}
                    onChange={(e) => setShowFurnitureLabels2D(e.target.checked)}
                  />
                </label>

                <label className="settings-row">
                  <span>⬛ Квадратури на стаите</span>
                  <input
                    type="checkbox"
                    checked={showRoomAreas2D}
                    onChange={(e) => setShowRoomAreas2D(e.target.checked)}
                  />
                </label>

                <div
                  style={{
                    fontSize: '11.5px',
                    color: '#94a3b8',
                    lineHeight: 1.45,
                    backgroundColor: '#1e293b',
                    padding: '10px',
                    borderRadius: '8px',
                  }}
                >
                  Чертежът се генерира директно от координатите на стените,
                  вратите, прозорците и обзавеждането с чист бял фон за печат.
                </div>

                <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn btn-active"
                    style={{ width: '100%', fontWeight: 600 }}
                    disabled={isExporting2D}
                    onClick={handleDownload2dPng}
                  >
                    {isExporting2D
                      ? 'Генериране на PNG...'
                      : '⬇ Изтегли 2D План (PNG 2400px)'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ width: '100%' }}
                    onClick={handleDownload2dSvg}
                  >
                    ⬇ Изтегли векторен чертеж (SVG)
                  </button>
                </div>
              </div>

              <div
                style={{
                  flex: 1,
                  padding: '18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#060a14',
                }}
              >
                <img
                  src={svg2dDataUri}
                  alt="2D Архитектурен план"
                  style={{
                    maxWidth: '100%',
                    maxHeight: '100%',
                    borderRadius: '8px',
                    border: '1px solid #334155',
                    backgroundColor: '#ffffff',
                    boxShadow: '0 14px 40px rgba(0,0,0,0.6)',
                  }}
                />
              </div>
            </div>
          )}

          {/* ТАБ 2: 3D ПЛАН БЕЗ ТАВАН */}
          {activeTab === '3d-plan' && (
            <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
              <div
                style={{
                  width: '290px',
                  borderRight: '1px solid #1e293b',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  backgroundColor: '#0b1220',
                }}
              >
                <div className="section-label" style={{ marginBottom: 0 }}>
                  3D План (Cutaway без таван)
                </div>

                <div>
                  <div style={{ fontSize: '11.5px', color: '#cbd5e1', marginBottom: '4px' }}>
                    Ракурс на камерата
                  </div>
                  <select
                    className="input-control"
                    value={plan3dPlacement}
                    onChange={(e) =>
                      setPlan3dPlacement(
                        e.target.value as 'auto-center' | 'current-view'
                      )
                    }
                  >
                    <option value="auto-center">
                      Автоматична изометрия отгоре
                    </option>
                    <option value="current-view">
                      Текущият ми 3D изглед
                    </option>
                  </select>
                </div>

                <div>
                  <div style={{ fontSize: '11.5px', color: '#cbd5e1', marginBottom: '4px' }}>
                    Фон на изображението
                  </div>
                  <select
                    className="input-control"
                    value={plan3dBg}
                    onChange={(e) =>
                      setPlan3dBg(
                        e.target.value as 'studio-light' | 'dark-scene'
                      )
                    }
                  >
                    <option value="studio-light">
                      Чист светъл студиен фон (за презентация)
                    </option>
                    <option value="dark-scene">
                      Тъмен фон от сцената
                    </option>
                  </select>
                </div>

                <button
                  type="button"
                  className="btn"
                  disabled={isCapturing3dPlan}
                  onClick={() => void handleRun3dPlanCapture()}
                >
                  {isCapturing3dPlan
                    ? '⏳ Заснемане...'
                    : '🔄 Обнови 3D плана'}
                </button>

                <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn btn-active"
                    style={{ width: '100%', fontWeight: 600 }}
                    disabled={!plan3dPreview || isCapturing3dPlan}
                    onClick={() => {
                      if (plan3dPreview) {
                        triggerDataUrlDownload(
                          plan3dPreview,
                          `${safeBaseName}-3D-plan.png`
                        );
                      }
                    }}
                  >
                    ⬇ Изтегли 3D План (PNG)
                  </button>
                </div>
              </div>

              <div
                style={{
                  flex: 1,
                  padding: '18px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#060a14',
                }}
              >
                {isCapturing3dPlan ? (
                  <div style={{ color: '#94a3b8', fontSize: '13px' }}>
                    ⏳ Генериране на 3D план без таван...
                  </div>
                ) : plan3dPreview ? (
                  <img
                    src={plan3dPreview}
                    alt="3D План"
                    style={{
                      maxWidth: '100%',
                      maxHeight: '100%',
                      borderRadius: '8px',
                      border: '1px solid #334155',
                      boxShadow: '0 14px 40px rgba(0,0,0,0.6)',
                    }}
                  />
                ) : (
                  <div style={{ color: '#64748b', fontSize: '13px' }}>
                    Натисни „Обнови 3D плана“, за да генерираш кадър.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ТАБ 3: БАЗОВ 3D РЕНДЕР С ТАВАН (ЗА AI) */}
          {activeTab === 'ai-render' && (
            <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
              <div
                style={{
                  width: '310px',
                  borderRight: '1px solid #1e293b',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '11px',
                  backgroundColor: '#0b1220',
                  overflowY: 'auto',
                }}
              >
                <div className="section-label" style={{ marginBottom: 0 }}>
                  Подготовка на кадър за AI Рендер
                </div>

                <div>
                  <div style={{ fontSize: '11.5px', color: '#cbd5e1', marginBottom: '4px' }}>
                    Позиция на камерата
                  </div>
                  <select
                    className="input-control"
                    value={aiPlacement}
                    onChange={(e) =>
                      setAiPlacement(
                        e.target.value as 'auto-center' | 'current-view'
                      )
                    }
                  >
                    <option value="auto-center">
                      Вътре в стаята (човешки ръст)
                    </option>
                    <option value="current-view">
                      Използвай текущия ми 3D изглед (+ таван)
                    </option>
                  </select>
                </div>

                {aiPlacement === 'auto-center' && (
                  <>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: '#cbd5e1' }}>
                        <span>Височина на очите</span>
                        <strong>{eyeHeightCm} см</strong>
                      </div>
                      <input
                        type="range"
                        min={110}
                        max={200}
                        step={5}
                        value={eyeHeightCm}
                        onChange={(e) => setEyeHeightCm(Number(e.target.value))}
                        style={{ width: '100%' }}
                      />
                    </div>

                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: '#cbd5e1' }}>
                        <span>Посока на погледа (ъгъл)</span>
                        <strong>{yawDeg}°</strong>
                      </div>
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={15}
                        value={yawDeg}
                        onChange={(e) => setYawDeg(Number(e.target.value))}
                        style={{ width: '100%' }}
                      />
                    </div>
                  </>
                )}

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: '#cbd5e1' }}>
                    <span>Широчина на обектива (FOV)</span>
                    <strong>{fovDeg}°</strong>
                  </div>
                  <input
                    type="range"
                    min={45}
                    max={80}
                    step={1}
                    value={fovDeg}
                    onChange={(e) => setFovDeg(Number(e.target.value))}
                    style={{ width: '100%' }}
                  />
                </div>

                <label className="settings-row">
                  <span>🗺 Генерирай и Depth Map (за AI)</span>
                  <input
                    type="checkbox"
                    checked={generateDepth}
                    onChange={(e) => setGenerateDepth(e.target.checked)}
                  />
                </label>

                <button
                  type="button"
                  className="btn"
                  disabled={isCapturingAi}
                  onClick={() => void handleRunAiCapture()}
                >
                  {isCapturingAi
                    ? '⏳ Генериране...'
                    : '🎬 Генерирай базов рендер'}
                </button>

                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: '11.5px' }}
                  onClick={() => {
                    onEnterWalkthroughMode(eyeHeightCm / 100, fovDeg);
                    onClose();
                  }}
                >
                  🚶 Влез в стаята с таван (нагласи ръчно)
                </button>

                <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn btn-active"
                    style={{ width: '100%', fontWeight: 600 }}
                    disabled={!aiColorPreview || isCapturingAi}
                    onClick={() => {
                      if (aiColorPreview) {
                        triggerDataUrlDownload(
                          aiColorPreview,
                          `${safeBaseName}-base-render.png`
                        );
                      }
                    }}
                  >
                    ⬇ Изтегли Base Render (PNG)
                  </button>

                  {aiDepthPreview && (
                    <button
                      type="button"
                      className="btn"
                      style={{ width: '100%' }}
                      onClick={() =>
                        triggerDataUrlDownload(
                          aiDepthPreview,
                          `${safeBaseName}-depth-map.png`
                        )
                      }
                    >
                      ⬇ Изтегли Depth Map (PNG)
                    </button>
                  )}
                </div>
              </div>

              <div
                style={{
                  flex: 1,
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: '#060a14',
                  overflowY: 'auto',
                }}
              >
                {isCapturingAi ? (
                  <div style={{ color: '#94a3b8', fontSize: '13px' }}>
                    ⏳ Затваряне на тавана и рендиране на интериорен кадър...
                  </div>
                ) : aiColorPreview ? (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: aiDepthPreview ? '1fr 1fr' : '1fr',
                      gap: '14px',
                      width: '100%',
                      maxHeight: '100%',
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div style={{ fontSize: '11.5px', color: '#38bdf8', fontWeight: 600 }}>
                        Base Render (със затворен таван)
                      </div>
                      <img
                        src={aiColorPreview}
                        alt="Базов 3D рендер"
                        style={{
                          width: '100%',
                          maxHeight: '540px',
                          objectFit: 'contain',
                          borderRadius: '8px',
                          border: '1px solid #334155',
                          backgroundColor: '#0f172a',
                        }}
                      />
                    </div>

                    {aiDepthPreview && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <div style={{ fontSize: '11.5px', color: '#a78bfa', fontWeight: 600 }}>
                          Depth Map (геометрия за AI)
                        </div>
                        <img
                          src={aiDepthPreview}
                          alt="Depth Map"
                          style={{
                            width: '100%',
                            maxHeight: '540px',
                            objectFit: 'contain',
                            borderRadius: '8px',
                            border: '1px solid #334155',
                            backgroundColor: '#000000',
                          }}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ color: '#64748b', fontSize: '13px' }}>
                    Натисни „Генерирай базов рендер“, за да получиш кадър със затворен таван.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ТАБ 4: СПЕЦИФИКАЦИЯ И РАЗКРОЙ */}
          {activeTab === 'bom' && (
            <div
              style={{
                flex: 1,
                padding: '24px',
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
                overflowY: 'auto',
              }}
            >
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#f8fafc' }}>
                Обобщение на материалите и обзавеждането
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                  gap: '12px',
                }}
              >
                <div style={{ backgroundColor: '#1e293b', padding: '12px', borderRadius: '8px' }}>
                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>Площ под</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: '#38bdf8' }}>
                    {bomSummary.floorAreaM2.toFixed(2)} м²
                  </div>
                </div>
                <div style={{ backgroundColor: '#1e293b', padding: '12px', borderRadius: '8px' }}>
                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>Чиста площ стени</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: '#f8fafc' }}>
                    {bomSummary.netWallAreaM2.toFixed(2)} м²
                  </div>
                </div>
                <div style={{ backgroundColor: '#1e293b', padding: '12px', borderRadius: '8px' }}>
                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>Плочи ПДЧ / МДФ</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: '#34d399' }}>
                    {bomSummary.boardAreaM2.toFixed(2)} м²
                  </div>
                </div>
                <div style={{ backgroundColor: '#1e293b', padding: '12px', borderRadius: '8px' }}>
                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>Термоплот</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: '#fbbf24' }}>
                    {bomSummary.countertopLm.toFixed(2)} л.м.
                  </div>
                </div>
                <div style={{ backgroundColor: '#1e293b', padding: '12px', borderRadius: '8px' }}>
                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>Контакти и ключове</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: '#f59e0b' }}>
                    {bomSummary.electricalCount} бр.
                  </div>
                </div>
                <div style={{ backgroundColor: '#1e293b', padding: '12px', borderRadius: '8px' }}>
                  <div style={{ fontSize: '11px', color: '#94a3b8' }}>Каталожни мебели</div>
                  <div style={{ fontSize: '18px', fontWeight: 700, color: '#c084fc' }}>
                    {bomSummary.catalogFurnitureCount} бр.
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '8px' }}>
                <button
                  type="button"
                  className="btn btn-active"
                  style={{ fontWeight: 600 }}
                  onClick={() => {
                    onClose();
                    onOpenFullBomModal();
                  }}
                >
                  📋 Отвори пълната спецификация и печат (PDF)
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const report = buildProjectBomReport(
                      room,
                      sceneObjects,
                      models,
                      textures
                    );
                    exportBomToCsv(projectTitle, report);
                  }}
                >
                  ⬇ Директен експорт в CSV / Excel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}