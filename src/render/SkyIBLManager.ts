import * as THREE from 'three';
import { createSkyDome } from '../shaders/skyAtmosphere.glsl';

/**
 * Generates a sky-synced procedural PMREM environment map once at startup
 * so metallic jet hulls, cockpit glass, and damp tarmac (y = 1.2m) reflect
 * the exact Rayleigh sky and solar disc with zero per-frame baking cost.
 */
export class SkyIBLManager {
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;

  constructor(renderer: THREE.WebGLRenderer, hasHdrTarget = true) {
    if (hasHdrTarget) {
      this.pmrem = new THREE.PMREMGenerator(renderer);
      this.pmrem.compileEquirectangularShader();
    }
  }

  bakeFromSun(sunDir: THREE.Vector3): THREE.Texture | null {
    if (!this.pmrem) return null;
    const tempScene = new THREE.Scene();
    const sky = createSkyDome(sunDir);
    tempScene.add(sky.mesh);

    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(tempScene, 0.02, 1, 16000);
    sky.dispose();
    return this.envRT.texture;
  }

  dispose(): void {
    this.envRT?.dispose();
    this.pmrem?.dispose();
  }
}
