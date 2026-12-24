import type { ShaderMaterial, WebGLRenderer } from 'three';

/**
 * False only while a precompiled program is still being built in the background: drawing it then would
 * freeze the page until the driver finishes. The body simply appears a few frames later.
 */
export function programReady(renderer: WebGLRenderer, material: ShaderMaterial): boolean {
  if (material.userData.ready) return true;
  const { currentProgram } = renderer.properties.get(material) as { currentProgram?: { isReady(): boolean } };
  if (!currentProgram) return true; // nobody precompiled it: let three compile on first draw
  return (material.userData.ready = currentProgram.isReady());
}
