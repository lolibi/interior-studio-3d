import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

export interface ConvertedGlbOutput {
  glbFile: File;
  glbBlobUrl: string;
  dimensionsCm: {
    width: number;
    height: number;
    depth: number;
  };
  meshCount: number;
  materialNames: string[];
}

function resizeImageFileIfNeeded(file: File, maxTextureSize: number): Promise<File> {
  if (!maxTextureSize || maxTextureSize <= 0) {
    return Promise.resolve(file);
  }

  return new Promise((resolve) => {
    const img = new Image();
    const srcUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(srcUrl);
      const { width, height } = img;
      if (width <= maxTextureSize && height <= maxTextureSize) {
        resolve(file);
        return;
      }

      const scale = Math.min(maxTextureSize / width, maxTextureSize / height);
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }

      ctx.drawImage(img, 0, 0, targetW, targetH);
      const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      const quality = mime === 'image/jpeg' ? 0.85 : undefined;

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name, { type: mime }));
        },
        mime,
        quality
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(srcUrl);
      resolve(file);
    };

    img.src = srcUrl;
  });
}

export async function prepareGlbFromFiles(
  files: File[],
  maxTextureSize = 2048
): Promise<ConvertedGlbOutput> {
  const gltfFile = files.find((f) => f.name.toLowerCase().endsWith('.gltf'));
  const glbOnlyFile = files.find((f) => f.name.toLowerCase().endsWith('.glb'));
  const assetFiles = files.filter(
    (f) => !f.name.toLowerCase().endsWith('.gltf') && !f.name.toLowerCase().endsWith('.glb')
  );

  if (!gltfFile && !glbOnlyFile) {
    throw new Error('Избери .gltf файл (заедно с текстурите му) или .glb файл.');
  }

  const resizedAssets = await Promise.all(
    assetFiles.map((f) => resizeImageFileIfNeeded(f, maxTextureSize))
  );

  const urlMap = new Map<string, string>();
  for (const f of resizedAssets) {
    const blobUrl = URL.createObjectURL(f);
    urlMap.set(f.name.toLowerCase(), blobUrl);
    const relPath = ((f as File & { webkitRelativePath?: string }).webkitRelativePath || '').toLowerCase();
    if (relPath) {
      urlMap.set(relPath, blobUrl);
    }
  }

  const manager = new THREE.LoadingManager();
  manager.setURLModifier((requestedUrl: string) => {
    const clean = requestedUrl.split('?')[0].replace(/\\/g, '/').toLowerCase();
    if (urlMap.has(clean)) return urlMap.get(clean)!;
    const baseName = clean.split('/').pop() || '';
    if (urlMap.has(baseName)) return urlMap.get(baseName)!;
    return requestedUrl;
  });

  try {
    const loader = new GLTFLoader(manager);
    const targetFile = gltfFile || glbOnlyFile!;
    const sourceUrl = URL.createObjectURL(targetFile);

    let gltf;
    try {
      gltf = await loader.loadAsync(sourceUrl);
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }

    gltf.scene.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(gltf.scene);
    let size = new THREE.Vector3();
    box.getSize(size);

    const rawMax = Math.max(size.x, size.y, size.z);
    if (rawMax > 50) {
      gltf.scene.scale.multiplyScalar(0.01);
      gltf.scene.updateMatrixWorld(true);
      box = new THREE.Box3().setFromObject(gltf.scene);
      size = new THREE.Vector3();
      box.getSize(size);
    }

    const dimensionsCm = {
      width: Math.max(1, Math.round(size.x * 100)),
      height: Math.max(1, Math.round(size.y * 100)),
      depth: Math.max(1, Math.round(size.z * 100)),
    };

    let meshCount = 0;
    const matSet = new Set<string>();
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        meshCount += 1;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m, idx) => {
          if (m) matSet.add(m.name || `Material_${idx + 1}`);
        });
      }
    });

    const exporter = new GLTFExporter();
    const glbBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        gltf.scene,
        (result) => {
          if (result instanceof ArrayBuffer) {
            resolve(result);
          } else {
            reject(new Error('Неуспешен експорт към бинарен .glb формат.'));
          }
        },
        (err) => reject(err),
        { binary: true }
      );
    });

    const baseName = targetFile.name.replace(/\.(gltf|glb)$/i, '') || 'model';
    const glbFile = new File([glbBuffer], `${baseName}.glb`, {
      type: 'model/gltf-binary',
    });
    const glbBlobUrl = URL.createObjectURL(glbFile);

    return {
      glbFile,
      glbBlobUrl,
      dimensionsCm,
      meshCount,
      materialNames: Array.from(matSet),
    };
  } finally {
    urlMap.forEach((u) => URL.revokeObjectURL(u));
  }
}