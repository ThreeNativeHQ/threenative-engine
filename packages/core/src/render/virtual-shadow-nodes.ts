import type { VirtualShadowNode } from "./virtual-shadow.js";

/**
 * Every live VirtualShadowNode. The start-up cover asks for them on each frame, and a walk of the whole
 * scene to find one light costs a large world a call into the engine and a wrapper per object. The set
 * lives apart from the class, so the game loop does not import the shadow nodes into every bundle.
 */
export const virtualShadowNodes = new Set<VirtualShadowNode>();
