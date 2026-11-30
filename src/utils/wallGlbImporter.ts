import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { WallSegment } from '../types/room';

export interface ParsedWallGlbResult {
  walls: WallSegment[];
  ceilingHeightM: number;
}

export async function parseGlbFileToWalls(file: File): Promise<ParsedWallGlbResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(objectUrl);
    gltf.scene.updateMatrixWorld(true);

    const rawWalls: {
      start: [number, number];
      end: [number, number];
      thicknessM: number;
      heightM: number;
    }[] = [];

    gltf.scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.geometry) return;

      child.geometry.computeBoundingBox();
      const bb = child.geometry.boundingBox;
      if (!bb) return;

      const worldPos = new THREE.Vector3();
      const worldQuat = new THREE.Quaternion();
      const worldScale = new THREE.Vector3();
      child.matrixWorld.decompose(worldPos, worldQuat, worldScale);

      const localSize = new THREE.Vector3();
      bb.getSize(localSize);
      const localCenter = new THREE.Vector3();
      bb.getCenter(localCenter);

      // Отчитаме реалния център на бокса, дори пивотът в 3ds Max да е в ъгъла или долу
      const centerWorld = localCenter.clone().applyMatrix4(child.matrixWorld);

      const sizeX = Math.abs(localSize.x * worldScale.x);
      const sizeY = Math.abs(localSize.y * worldScale.y);
      const sizeZ = Math.abs(localSize.z * worldScale.z);

      // Прескачаме плоски подове/тавани или дребни помощни обекти
      if (sizeY < 0.5 || (sizeX < 0.03 && sizeZ < 0.03)) return;

      const alongX = sizeX >= sizeZ;
      const lengthM = alongX ? sizeX : sizeZ;
      const thicknessM = Math.max(0.05, alongX ? sizeZ : sizeX);
      const heightM = Math.max(1.5, sizeY);

      const dir3D = (alongX ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1))
        .applyQuaternion(worldQuat);
      dir3D.y = 0;
      if (dir3D.lengthSq() < 1e-6) return;
      dir3D.normalize();

      const halfLen = lengthM / 2;
      rawWalls.push({
        start: [centerWorld.x - dir3D.x * halfLen, centerWorld.z - dir3D.z * halfLen],
        end: [centerWorld.x + dir3D.x * halfLen, centerWorld.z + dir3D.z * halfLen],
        thicknessM,
        heightM,
      });
    });

    if (rawWalls.length === 0) {
      throw new Error('В .glb файла не са открити отделни боксове за стени.');
    }

    // Центрираме целия апартамент около (0, 0)
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let maxHeight = 2.65;

    for (const w of rawWalls) {
      minX = Math.min(minX, w.start[0], w.end[0]);
      maxX = Math.max(maxX, w.start[0], w.end[0]);
      minZ = Math.min(minZ, w.start[1], w.end[1]);
      maxZ = Math.max(maxZ, w.start[1], w.end[1]);
      if (w.heightM > maxHeight) maxHeight = w.heightM;
    }

    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const stamp = Date.now();

    const walls: WallSegment[] = rawWalls.map((w, idx) => ({
      id: `wall-glb-${stamp}-${idx}`,
      start: [
        Number((w.start[0] - cx).toFixed(3)),
        Number((w.start[1] - cz).toFixed(3)),
      ],
      end: [
        Number((w.end[0] - cx).toFixed(3)),
        Number((w.end[1] - cz).toFixed(3)),
      ],
      thicknessM: Number(w.thicknessM.toFixed(3)),
      frontColor: '#f1f5f9',
      backColor: '#f1f5f9',
      openings: [],
    }));

    return {
      walls,
      ceilingHeightM: Number(maxHeight.toFixed(2)),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}