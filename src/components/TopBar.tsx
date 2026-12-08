import React, { useEffect, useRef, useState } from 'react';
import type { EditorTool, PlacementMode } from '../types/editor';
import type { ViewportOverlaySettings } from '../types/room';
import type { AuthUser, SystemSettings } from '../types/auth';
import type { CloudSceneListItem } from '../utils/apiClient';
import type { ViewportCameraMode } from './Viewport3D';
import {
  canAccessAdminPanel,
  getPlanLabel,
  getRoleLabel,
} from '../utils/permissions';

export interface TopBarProps {
  activeTool: EditorTool;
  placementMode: PlacementMode;
  snapEnabled: boolean;
  overlaySettings: ViewportOverlaySettings;
  catalogOpen: boolean;
  viewMode: ViewportCameraMode;
  showCeiling?: boolean;
  isDrawingWalls: boolean;
  isDrawingFloorZone: boolean;
  isDrawingTerrace?: boolean;
  roomPanelOpen: boolean;
  canUndo: boolean;
  canRedo: boolean;
  sceneTitle: string;
  currentSceneId?: string;
  cloudScenes: CloudSceneListItem[];
  currentUser: AuthUser | null;
  systemSettings: SystemSettings | null;
  statusMessage: string | null;
  onSelectTool: (tool: EditorTool) => void;
  onSelectPlacementMode: (mode: PlacementMode) => void;
  onToggleSnap: () => void;
  onUpdateOverlaySettings: (patch: Partial<ViewportOverlaySettings>) => void;
  onToggleCatalog: () => void;
  onToggleViewMode: (mode: ViewportCameraMode) => void;
  onToggleCeiling?: () => void;
  onToggleDrawWalls: () => void;
  onToggleDrawFloorZone: () => void;
  onToggleDrawTerrace?: () => void;
  onToggleRoomPanel: () => void;
  onOpenBomModal: () => void;
  onOpenExportRenderModal?: () => void;
  onOpenAdminPage: () => void;
  onOpenAuthModal: () => void;
  onLogout: () => void;
  onSceneTitleChange: (title: string) => void;
  onSaveCloud: () => void;
  onLoadCloud: (id: string) => void;
  onDeleteCloud?: (id: string) => void;
  onShareCloud?: (email: string) => Promise<void>;
  onUndo: () => void;
  onRedo: () => void;
  onResetScene: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTool,
  placementMode,
  snapEnabled,
  overlaySettings,
  catalogOpen,
  viewMode,
  showCeiling = false,
  isDrawingWalls,
  isDrawingFloorZone,
  isDrawingTerrace = false,
  roomPanelOpen,
  canUndo,
  canRedo,
  sceneTitle,
  currentSceneId,
  cloudScenes,
  currentUser,
  systemSettings,
  statusMessage,
  onSelectTool,
  onSelectPlacementMode,
  onToggleSnap,
  onUpdateOverlaySettings,
  onToggleCatalog,
  onToggleViewMode,
  onToggleCeiling,
  onToggleDrawWalls,
  onToggleDrawFloorZone,
  onToggleDrawTerrace,
  onToggleRoomPanel,
  onOpenBomModal,
  onOpenExportRenderModal,
  onOpenAdminPage,
  onOpenAuthModal,
  onLogout,
  onSceneTitleChange,
  onSaveCloud,
  onLoadCloud,
  onDeleteCloud,
  onShareCloud,
  onUndo,
  onRedo,
  onResetScene,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsAlignLeft, setSettingsAlignLeft] = useState(true);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareEmail, setShareEmail] = useState('');
  const [isSharing, setIsSharing] = useState(false);

  const settingsRef = useRef<HTMLDivElement | null>(null);
  const shareRef = useRef<HTMLDivElement | null>(null);

  const showAdminBtn = canAccessAdminPanel(currentUser);
  const isGuest = !currentUser;

  const activeCloudScene = cloudScenes.find((sc) => sc.id === currentSceneId);
  const isCurrentSceneShared = Boolean(activeCloudScene?.isShared);

  useEffect(() => {
    if (!settingsOpen) return;

    // Изчисляваме дали менюто да се отвори надясно (left: 0) или наляво (right: 0), за да не излиза извън екрана
    if (settingsRef.current) {
      const rect = settingsRef.current.getBoundingClientRect();
      const popoverWidth = 295;
      const fitsRight = rect.left + popoverWidth <= window.innerWidth - 12;
      setSettingsAlignLeft(fitsRight);
    }

    const handleOutside = (e: MouseEvent) => {
      if (
        settingsRef.current &&
        !settingsRef.current.contains(e.target as Node)
      ) {
        setSettingsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [settingsOpen]);

  useEffect(() => {
    if (!shareOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (shareRef.current && !shareRef.current.contains(e.target as Node)) {
        setShareOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [shareOpen]);

  const handleShareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = shareEmail.trim();
    if (!trimmed || !onShareCloud || isSharing) return;
    setIsSharing(true);
    try {
      await onShareCloud(trimmed);
      setShareEmail('');
      setShareOpen(false);
    } finally {
      setIsSharing(false);
    }
  };

  return (
    <header className="topbar">
      <div className="topbar-group">
        <button
          type="button"
          className={`btn ${catalogOpen ? 'btn-active' : ''}`}
          onClick={onToggleCatalog}
          title="Покажи или скрий каталога с модели и текстури"
        >
          {catalogOpen ? '☰ Каталог' : '☰ Отвори каталог'}
        </button>

        <div className="divider-v" />

        <button
          type="button"
          className={`btn ${viewMode === '3d' ? 'btn-active' : ''}`}
          onClick={() => onToggleViewMode('3d')}
          title="3D перспективен изглед"
        >
          🧊 3D
        </button>
        <button
          type="button"
          className={`btn ${viewMode === 'top' ? 'btn-active' : ''}`}
          onClick={() => onToggleViewMode('top')}
          title="2D архитектурен план (поглед отгоре)"
        >
          📐 2D План
        </button>

        {onToggleCeiling && (
          <button
            type="button"
            className={`btn ${showCeiling ? 'btn-active' : ''}`}
            onClick={onToggleCeiling}
            title={
              showCeiling
                ? 'Таванът е видим — натисни, за да го скриеш и да виждаш вътре в стаята'
                : 'Таванът е скрит — натисни, за да го покажеш'
            }
          >
            {showCeiling ? '🏠 Таван: Вкл' : '🏠 Таван: Изкл'}
          </button>
        )}

        <button
          type="button"
          className={`btn ${isDrawingWalls ? 'btn-active' : ''}`}
          onClick={() => {
            if (isGuest) {
              onOpenAuthModal();
              return;
            }
            onToggleDrawWalls();
          }}
          title={
            isGuest
              ? 'Влезте в профил, за да чертаете стени'
              : 'Чертаене на стени по плана (клик за точки, Esc за край)'
          }
        >
          {isGuest
            ? '🔒 Чертай стени'
            : `🧱 ${isDrawingWalls ? 'Приключи стени' : 'Чертай стени'}`}
        </button>

        <button
          type="button"
          className={`btn ${isDrawingFloorZone && !isDrawingTerrace ? 'btn-active' : ''}`}
          onClick={() => {
            if (isGuest) {
              onOpenAuthModal();
              return;
            }
            onToggleDrawFloorZone();
          }}
          title={
            isGuest
              ? 'Влезте в профил, за да чертаете подови зони'
              : 'Очертай отделна подова зона (настилка)'
          }
        >
          {isGuest
            ? '🔒 Подова зона'
            : `⬡ ${isDrawingFloorZone && !isDrawingTerrace ? 'Затвори зона' : 'Подова зона'}`}
        </button>

        {onToggleDrawTerrace && (
          <button
            type="button"
            className={`btn ${isDrawingTerrace ? 'btn-active' : ''}`}
            onClick={() => {
              if (isGuest) {
                onOpenAuthModal();
                return;
              }
              onToggleDrawTerrace();
            }}
            title={
              isGuest
                ? 'Влезте в профил, за да добавяте тераси'
                : 'Очертай тераса / балкон с автоматичен 3D парапет (стъклен, плътен или метален)'
            }
          >
            {isGuest
              ? '🔒 Тераса'
              : `🏖 ${isDrawingTerrace ? 'Затвори тераса' : 'Тераса'}`}
          </button>
        )}

        <button
          type="button"
          className={`btn ${roomPanelOpen ? 'btn-active' : ''}`}
          onClick={() => {
            if (isGuest) {
              onOpenAuthModal();
              return;
            }
            onToggleRoomPanel();
          }}
          title={
            isGuest
              ? 'Влезте в профил за настройки на стаята'
              : 'Шаблони на стаи, височина таван и 2D подложка'
          }
        >
          {isGuest ? '🔒 Стая и подложка' : '🏠 Стая и подложка'}
        </button>

        <button
          type="button"
          className="btn"
          onClick={() => {
            if (isGuest) {
              onOpenAuthModal();
              return;
            }
            onOpenBomModal();
          }}
          title={
            isGuest
              ? 'Влезте в профил, за да видите спецификацията'
              : 'Спецификация, квадратури и разкрой на материали'
          }
        >
          📋 Спецификация
        </button>

        {onOpenExportRenderModal && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              if (isGuest) {
                onOpenAuthModal();
                return;
              }
              onOpenExportRenderModal();
            }}
            title={
              isGuest
                ? 'Влезте в профил за експорт и 3D рендер'
                : 'Експорт на 2D/3D план, цветен 2D изглед и базов рендер с таван за AI'
            }
          >
            {isGuest ? '🔒 Експорт / Рендер' : '📤 Експорт / Рендер'}
          </button>
        )}

        <div className="divider-v" />

        <button
          type="button"
          className={`btn ${activeTool === 'select' ? 'btn-active' : ''}`}
          onClick={() => onSelectTool('select')}
        >
          ↖ Избор
        </button>
        <button
          type="button"
          className={`btn ${activeTool === 'move' ? 'btn-active' : ''}`}
          disabled={isGuest}
          onClick={() => onSelectTool('move')}
        >
          ✥ Местене
        </button>
        <button
          type="button"
          className={`btn ${activeTool === 'rotate' ? 'btn-active' : ''}`}
          disabled={isGuest}
          onClick={() => onSelectTool('rotate')}
        >
          ↻ Завъртане
        </button>
        <button
          type="button"
          className={`btn ${activeTool === 'scale' ? 'btn-active' : ''}`}
          disabled={isGuest}
          onClick={() => onSelectTool('scale')}
        >
          ⤢ Мащаб
        </button>
        <button
          type="button"
          className={`btn ${activeTool === 'measure' ? 'btn-active' : ''}`}
          onClick={() =>
            onSelectTool(activeTool === 'measure' ? 'select' : 'measure')
          }
          title="Измери разстояние между две точки (стена, мебел, проход). Esc за изход."
        >
          📏 Измери
        </button>

        <select
          className="input-control topbar-select"
          value={placementMode}
          disabled={isGuest}
          onChange={(e) =>
            onSelectPlacementMode(e.target.value as PlacementMode)
          }
          title="Режим на поставяне на нови модели"
        >
          <option value="free">Поставяне: Свободно</option>
          <option value="wall">Поставяне: Към стена</option>
          <option value="grid">Поставяне: По мрежа</option>
        </select>

        <div ref={settingsRef} style={{ position: 'relative' }}>
          <button
            type="button"
            className={`btn ${settingsOpen ? 'btn-active' : ''}`}
            onClick={() => setSettingsOpen((p) => !p)}
            title="Настройки на изгледа, размерите и снапването"
          >
            ⚙ Настройки
          </button>

          {settingsOpen && (
            <div
              className="settings-popover"
              style={
                settingsAlignLeft
                  ? {
                      left: 0,
                      right: 'auto',
                      width: '285px',
                      maxWidth: 'calc(100vw - 24px)',
                    }
                  : {
                      right: 0,
                      left: 'auto',
                      width: '285px',
                      maxWidth: 'calc(100vw - 24px)',
                    }
              }
            >
              <div className="section-label" style={{ marginBottom: 0 }}>
                Настройки на работното поле
              </div>

              <label className="settings-row">
                <span>📏 Размери на стените</span>
                <input
                  type="checkbox"
                  checked={overlaySettings.showWallDimensions}
                  onChange={(e) =>
                    onUpdateOverlaySettings({
                      showWallDimensions: e.target.checked,
                    })
                  }
                />
              </label>

              <label className="settings-row">
                <span>📐 Дебелина на стените</span>
                <input
                  type="checkbox"
                  checked={overlaySettings.showWallThicknessLabels}
                  onChange={(e) =>
                    onUpdateOverlaySettings({
                      showWallThicknessLabels: e.target.checked,
                    })
                  }
                />
              </label>

              <label className="settings-row">
                <span>⬛ Площи на стаите (м²)</span>
                <input
                  type="checkbox"
                  checked={overlaySettings.showRoomAreas}
                  onChange={(e) =>
                    onUpdateOverlaySettings({ showRoomAreas: e.target.checked })
                  }
                />
              </label>

              <label className="settings-row">
                <span>🔵 Ъглови точки (дръжки)</span>
                <input
                  type="checkbox"
                  checked={overlaySettings.showVertexHandles}
                  onChange={(e) =>
                    onUpdateOverlaySettings({
                      showVertexHandles: e.target.checked,
                    })
                  }
                />
              </label>

              <label className="settings-row">
                <span>🚪 Отваряне на врати в 2D</span>
                <input
                  type="checkbox"
                  checked={overlaySettings.show2DDoorSwings}
                  onChange={(e) =>
                    onUpdateOverlaySettings({
                      show2DDoorSwings: e.target.checked,
                    })
                  }
                />
              </label>

              <label className="settings-row">
                <span>🧲 Магнитно прилепване (Snap)</span>
                <input
                  type="checkbox"
                  checked={snapEnabled}
                  onChange={onToggleSnap}
                />
              </label>

              <label className="settings-row">
                <span># Подова мрежа</span>
                <input
                  type="checkbox"
                  checked={overlaySettings.showGrid}
                  onChange={(e) =>
                    onUpdateOverlaySettings({ showGrid: e.target.checked })
                  }
                />
              </label>

              <div className="settings-row">
                <span>Мерни единици</span>
                <div style={{ display: 'flex', gap: '4px' }}>
                  <button
                    type="button"
                    className={`btn ${overlaySettings.dimensionUnit === 'm' ? 'btn-active' : ''}`}
                    style={{ padding: '3px 8px', fontSize: '11px' }}
                    onClick={() =>
                      onUpdateOverlaySettings({ dimensionUnit: 'm' })
                    }
                  >
                    Метри (м)
                  </button>
                  <button
                    type="button"
                    className={`btn ${overlaySettings.dimensionUnit === 'cm' ? 'btn-active' : ''}`}
                    style={{ padding: '3px 8px', fontSize: '11px' }}
                    onClick={() =>
                      onUpdateOverlaySettings({ dimensionUnit: 'cm' })
                    }
                  >
                    Сантиметри (см)
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="btn"
          onClick={onUndo}
          disabled={isGuest || !canUndo}
          title="Назад (Ctrl+Z)"
        >
          ↶
        </button>
        <button
          type="button"
          className="btn"
          onClick={onRedo}
          disabled={isGuest || !canRedo}
          title="Напред (Ctrl+Y)"
        >
          ↷
        </button>
      </div>

      <div className="topbar-group">
        {currentUser && (
          <input
            type="text"
            className="input-control topbar-title-input"
            value={sceneTitle}
            onChange={(e) => onSceneTitleChange(e.target.value)}
            placeholder="Име на проекта"
            title="Наименование на текущия проект"
          />
        )}

        <button
          type="button"
          className="btn btn-active"
          onClick={() => {
            if (isGuest) {
              onOpenAuthModal();
              return;
            }
            onSaveCloud();
          }}
          title={
            isGuest
              ? 'Влезте в профил, за да запазите проекта'
              : isCurrentSceneShared
                ? 'Запази промените като твое лично копие'
                : 'Запази в облака'
          }
        >
          {isGuest
            ? '🔒 Запази проект'
            : isCurrentSceneShared
              ? '☁ Запази копие'
              : '☁ Запази'}
        </button>

        {currentUser && onShareCloud && !isCurrentSceneShared && (
          <div ref={shareRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className={`btn ${shareOpen ? 'btn-active' : ''}`}
              onClick={() => setShareOpen((prev) => !prev)}
              title="Сподели този проект с друг регистриран потребител по имейл"
            >
              🤝 Сподели
            </button>

            {shareOpen && (
              <form
                onSubmit={handleShareSubmit}
                className="settings-popover"
                style={{ right: 0, left: 'auto', width: '280px' }}
              >
                <div className="section-label" style={{ marginBottom: 0 }}>
                  Споделяне на проект
                </div>
                <p
                  style={{
                    margin: 0,
                    fontSize: '11.5px',
                    color: '#94a3b8',
                    lineHeight: 1.4,
                  }}
                >
                  Въведи имейла на потребителя, с когото искаш да споделиш „
                  {sceneTitle.trim() || 'текущия проект'}“.
                </p>
                <input
                  type="email"
                  required
                  autoFocus
                  className="input-control"
                  placeholder="user@example.com"
                  value={shareEmail}
                  onChange={(e) => setShareEmail(e.target.value)}
                />
                <div
                  style={{
                    display: 'flex',
                    gap: '6px',
                    justifyContent: 'flex-end',
                  }}
                >
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: '11px', padding: '4px 8px' }}
                    onClick={() => setShareOpen(false)}
                  >
                    Отказ
                  </button>
                  <button
                    type="submit"
                    className="btn btn-active"
                    disabled={isSharing || !shareEmail.trim()}
                    style={{ fontSize: '11px', padding: '4px 10px' }}
                  >
                    {isSharing ? 'Споделяне...' : 'Изпрати достъп'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {currentUser && cloudScenes.length > 0 && (
          <select
            className="input-control topbar-select"
            value={currentSceneId || ''}
            onChange={(e) => {
              if (e.target.value) onLoadCloud(e.target.value);
            }}
            title="Зареди запазен или споделен проект от облака"
          >
            <option value="">☁ Облачни проекти ({cloudScenes.length})</option>
            {cloudScenes.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.isShared
                  ? `🤝 ${sc.title}${sc.sharedByName ? ` (от ${sc.sharedByName})` : ''}`
                  : sc.title}
              </option>
            ))}
          </select>
        )}

        {currentUser &&
          currentSceneId &&
          !isCurrentSceneShared &&
          onDeleteCloud && (
            <button
              type="button"
              className="btn"
              onClick={() => onDeleteCloud(currentSceneId)}
              title="Изтрий текущия облачен проект"
            >
              🗑 Изтрий проект
            </button>
          )}

        {currentUser && (
          <button
            type="button"
            className="btn"
            onClick={onResetScene}
            title="Нова празна сцена"
          >
            🆕 Нова
          </button>
        )}

        {showAdminBtn && (
          <button
            type="button"
            className="btn btn-active"
            onClick={onOpenAdminPage}
            title="Отвори самостоятелната страница за управление (/admin)"
          >
            🛠 Админ
          </button>
        )}

        {currentUser ? (
          <div className="topbar-user-chip">
            <span
              title={`${currentUser.email} (${getRoleLabel(currentUser.role)})`}
            >
              {currentUser.name} ·{' '}
              <strong>
                {getPlanLabel(
                  currentUser.planLevel,
                  systemSettings?.planConfigs
                )}
              </strong>{' '}
              ·{' '}
              <span style={{ color: '#a78bfa' }}>
                {currentUser.totalAvailableCredits} AI
              </span>
            </span>
            <button
              type="button"
              className="btn"
              style={{ padding: '4px 8px', fontSize: '11px' }}
              onClick={onLogout}
            >
              Изход
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-active"
            onClick={onOpenAuthModal}
          >
            Вход / Регистрация
          </button>
        )}
      </div>

      {statusMessage && (
        <div className="topbar-status" role="status">
          {statusMessage}
        </div>
      )}
    </header>
  );
};