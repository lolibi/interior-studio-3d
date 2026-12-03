import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface ModelDimensionsCm {
  width: number;
  height: number;
  depth: number;
}

export async function extractGlbDimensionsCm(file: File): Promise<ModelDimensionsCm> {
  const loader = new GLTFLoader();
  const blobUrl = URL.createObjectURL(file);

  try {
    const gltf = await loader.loadAsync(blobUrl);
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

    return {
      width: Math.max(1, Math.round(size.x * 100)),
      height: Math.max(1, Math.round(size.y * 100)),
      depth: Math.max(1, Math.round(size.z * 100)),
    };
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}