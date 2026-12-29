import * as THREE from 'three';

/**
 * Shared pre-allocated scratch math objects.
 * Rule: Never call `new THREE.Vector3()`, `new THREE.Quaternion()`, or
 * `new THREE.Matrix4()` inside hot RAF update/render methods.
 */
export const SCRATCH = {
  v0: new THREE.Vector3(),
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  v4: new THREE.Vector3(),
  v5: new THREE.Vector3(),
  v6: new THREE.Vector3(),
  v7: new THREE.Vector3(),
  v8: new THREE.Vector3(),
  v9: new THREE.Vector3(),
  v10: new THREE.Vector3(),
  v11: new THREE.Vector3(),
  v12: new THREE.Vector3(),
  v13: new THREE.Vector3(),
  v14: new THREE.Vector3(),
  v15: new THREE.Vector3(),
  v2_0: new THREE.Vector2(),
  v2_1: new THREE.Vector2(),
  v4_0: new THREE.Vector4(),
  q0: new THREE.Quaternion(),
  q1: new THREE.Quaternion(),
  q2: new THREE.Quaternion(),
  q3: new THREE.Quaternion(),
  q4: new THREE.Quaternion(),
  q5: new THREE.Quaternion(),
  m0: new THREE.Matrix4(),
  m1: new THREE.Matrix4(),
  m2: new THREE.Matrix4(),
  m3: new THREE.Matrix4(),
  box0: new THREE.Box3(),
  sphere0: new THREE.Sphere(),
  plane0: new THREE.Plane(),
  frustum0: new THREE.Frustum(),
  color0: new THREE.Color(),
  color1: new THREE.Color(),
} as const;
