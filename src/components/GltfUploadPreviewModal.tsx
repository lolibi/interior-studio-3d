import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { prepareGlbFromFiles } from '../utils/gltfPreviewConverter';
import type { ConvertedGlbOutput } from '../utils/gltfPreviewConverter';

interface GltfUploadPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirmUpload: (converted: ConvertedGlbOutput) => Promise<void> | void;
}

export const GltfUploadPreviewModal: React.FC<GltfUploadPreviewModalProps> = ({
  isOpen,
  onClose,
  onConfirmUpload,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [maxTextureSize, setMaxTextureSize] = useState<number>(1024);
  const [converted, setConverted] = useState<ConvertedGlbOutput | null>(null);
  const [converting, setConverting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedFiles([]);
      setConverted((prev) => {
        if (prev?.glbBlobUrl) URL.revokeObjectURL(prev.glbBlobUrl);
        return null;
      });
      setError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || selectedFiles.length === 0) return;

    let cancelled = false;
    setConverting(true);
    setError(null);

    prepareGlbFromFiles(selectedFiles, maxTextureSize)
      .then((res) => {
        if (cancelled) {
          URL.revokeObjectURL(res.glbBlobUrl);
          return;
        }
        setConverted((prev) => {
          if (prev?.glbBlobUrl) URL.revokeObjectURL(prev.glbBlobUrl);
          return res;
        });
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.message || 'Грешка при конвертиране на .gltf модела.');
        }
      })
      .finally(() => {
        if (!cancelled) setConverting(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedFiles, maxTextureSize]);

  useEffect(() => {
    if (!isOpen || !converted?.glbBlobUrl || !mountRef.current || converting) {
      return;
    }

    const container = mountRef.current;
    const width = container.clientWidth || 640;
    const height = container.clientHeight || 380;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0f172a');

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.02, 500);
    camera.position.set(2.4, 1.6, 2.4);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    const ambient = new THREE.AmbientLight(0xffffff, 1.35);
    scene.add(ambient);
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.8);
    dirLight.position.set(5, 8, 5);
    scene.add(dirLight);

    const loader = new GLTFLoader();
    loader.load(
      converted.glbBlobUrl,
      (gltf) => {
        const box = new THREE.Box3().setFromObject(gltf.scene);
        const center = new THREE.Vector3();
        const size = new THREE.Vector3();
        box.getCenter(center);
        box.getSize(size);

        gltf.scene.position.sub(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.3);
        const gridSize = Math.max(4, Math.ceil(maxDim * 1.5));
        const grid = new THREE.GridHelper(gridSize, 10, '#475569', '#1e293b');
        grid.position.y = -size.y / 2;
        scene.add(grid);
        scene.add(gltf.scene);

        camera.near = Math.max(0.01, maxDim / 200);
        camera.far = Math.max(200, maxDim * 20);
        camera.updateProjectionMatrix();

        camera.position.set(maxDim * 1.6, maxDim * 1.1, maxDim * 1.6);
        controls.target.set(0, 0, 0);
        controls.update();
      },
      undefined,
      (loadErr) => {
        console.error('Грешка при визуализация на конвертирания GLB:', loadErr);
      }
    );

    let frameId = 0;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      controls.dispose();
      renderer.dispose();
    };
  }, [isOpen, converted?.glbBlobUrl, converting]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    if (!converted) return;
    setUploading(true);
    setError(null);
    try {
      await onConfirmUpload(converted);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Грешка при качване на модела.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(2, 6, 23, 0.85)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 999,
        padding: '16px',
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '860px',
          backgroundColor: '#1e293b',
          border: '1px solid #334155',
          borderRadius: '10px',
          padding: '18px',
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '16px' }}>
            Преглед и конвертиране на GLTF + текстури преди качване
          </h3>
          <button type="button" className="btn" onClick={onClose}>
            ✕ Затвори
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-active"
            onClick={() => fileInputRef.current?.click()}
          >
            📂 Избери .gltf + текстури (.glb)
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".gltf,.glb,.bin,.png,.jpg,.jpeg,.webp,application/octet-stream,image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (list.length > 0) setSelectedFiles(list);
            }}
          />

          <label style={{ fontSize: '12px', color: '#cbd5e1', display: 'flex', alignItems: 'center', gap: '6px' }}>
            Макс. размер на текстури:
            <select
              className="input-control"
              value={maxTextureSize}
              onChange={(e) => setMaxTextureSize(Number(e.target.value))}
            >
              <option value={512}>512 px (много леко)</option>
              <option value={1024}>1024 px (балансирано)</option>
              <option value={2048}>2048 px (високо качество)</option>
              <option value={0}>Без намаляване</option>
            </select>
          </label>
        </div>

        {error && (
          <div
            style={{
              color: '#fca5a5',
              backgroundColor: '#450a0a',
              padding: '8px 12px',
              borderRadius: '6px',
              fontSize: '12.5px',
            }}
          >
            {error}
          </div>
        )}

        <div
          style={{
            position: 'relative',
            width: '100%',
            height: '380px',
            borderRadius: '8px',
            overflow: 'hidden',
            border: '1px solid #334155',
            backgroundColor: '#0f172a',
          }}
        >
          <div ref={mountRef} style={{ width: '100%', height: '100%' }} />

          {converting && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: 'rgba(15, 23, 42, 0.75)',
                fontSize: '13px',
              }}
            >
              Конвертиране и зареждане на модела...
            </div>
          )}

          {!converting && !converted && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#94a3b8',
                fontSize: '13px',
                pointerEvents: 'none',
              }}
            >
              Избери .gltf файл, .bin и текстурите му, за да видиш 3D визуализацията преди качване.
            </div>
          )}
        </div>

        {converted && (
          <div style={{ fontSize: '12.5px', color: '#cbd5e1', display: 'flex', flexWrap: 'wrap', gap: '16px' }}>
            <span>
              <strong>Размери:</strong> {converted.dimensionsCm.width} × {converted.dimensionsCm.height} × {converted.dimensionsCm.depth} см
            </span>
            <span>
              <strong>Мрежи:</strong> {converted.meshCount}
            </span>
            <span>
              <strong>Материали:</strong> {converted.materialNames.join(', ') || '—'}
            </span>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button type="button" className="btn" onClick={onClose} disabled={uploading}>
            Отказ
          </button>
          <button
            type="button"
            className="btn btn-active"
            disabled={!converted || converting || uploading}
            onClick={handleConfirm}
          >
            {uploading ? '⏳ Качване...' : '⬆ Качи'}
          </button>
        </div>
      </div>
    </div>
  );
};