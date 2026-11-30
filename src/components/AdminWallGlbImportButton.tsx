import React, { useRef, useState } from 'react';
import type { AuthUser } from '../types/auth';
import type { WallSegment } from '../types/room';
import { parseGlbFileToWalls } from '../utils/wallGlbImporter';

interface AdminWallGlbImportButtonProps {
  currentUser: AuthUser | null;
  onWallsImported: (walls: WallSegment[], ceilingHeightM: number) => void;
  onStatus?: (msg: string) => void;
}

export const AdminWallGlbImportButton: React.FC<AdminWallGlbImportButtonProps> = ({
  currentUser,
  onWallsImported,
  onStatus,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  // Видим и активен само за Super Admin и Admin
  const isAdmin =
    currentUser?.role === 'super_admin' || currentUser?.role === 'admin';
  if (!isAdmin) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    try {
      // 1. Архивираме оригиналния .glb файл на сървъра (защитено само за admin)
      const token = localStorage.getItem('studio3d_auth_token') || '';
      const formData = new FormData();
      formData.append('file', file);

      const uploadRes = await fetch('/api.php?action=upload_wall_glb', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: formData,
      });
      const uploadJson = await uploadRes.json().catch(() => null);
      if (!uploadRes.ok || !uploadJson?.ok) {
        throw new Error(uploadJson?.error || 'Грешка при качване на .glb файла.');
      }

      // 2. Преобразуваме 3ds Max боксовете в стандартни интерактивни стени
      const parsed = await parseGlbFileToWalls(file);
      onWallsImported(parsed.walls, parsed.ceilingHeightM);
      onStatus?.(
        `🧱 Импортирани ${parsed.walls.length} стени от „${file.name}“ (височина ${parsed.ceilingHeightM} м).`
      );
    } catch (err: any) {
      onStatus?.(`❌ ${err?.message || 'Неуспешен импорт на стени от .glb.'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn"
        disabled={busy}
        style={{
          fontSize: '11px',
          padding: '4px 8px',
          borderColor: '#6366f1',
          color: '#c7d2fe',
        }}
        onClick={() => inputRef.current?.click()}
        title="Админ инструмент: Импорт на готови стени от 3ds Max (.glb)"
      >
        {busy ? '⏳ Импорт...' : '🧱 Импорт стени (.glb)'}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".glb"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />
    </>
  );
};