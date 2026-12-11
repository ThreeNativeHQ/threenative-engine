// Members by hand, copied from the scriptw fork (tests/link-engine/parts.ts, Apache-2.0): the hierarchy, whose edges the wrappers hold.
// (Only the classes' members are read. This file is never compiled.)
class Object3D {
  parent: Object3D | null = null;
  readonly children: Object3D[] = [];
  add(...objects: Object3D[]): this {
    for (const child of objects) {
      if (child.parent !== null) child.parent.remove(child);
      pushObject(child);
      invoke(this.handle, "add", 1);
      child.parent = this;
      this.children.push(child);
      child.dispatchEvent({ type: "added" });
      this.dispatchEvent({ type: "childadded", child });
    }
    return this;
  }
  remove(...objects: Object3D[]): this {
    for (const child of objects) {
      const at = this.children.indexOf(child);
      if (at < 0) continue;
      pushObject(child);
      invoke(this.handle, "remove", 1);
      this.children.splice(at, 1);
      child.parent = null;
      child.dispatchEvent({ type: "removed" });
      this.dispatchEvent({ type: "childremoved", child });
    }
    return this;
  }
  traverse(visit: (object: Object3D) => void): void {
    visit(this);
    for (const child of this.children) child.traverse(visit);
  }
}

// EventDispatcher owns the language callbacks. Dispatch on a snapshot as listeners may unsubscribe.
class EventDispatcher {
  private listeners: {
    type: string;
    run: (event: { type: string; target?: EventDispatcher | null; child?: Object3D }) => void;
  }[] = [];

  addEventListener(
    type: string,
    listener: (event: { type: string; target?: EventDispatcher | null; child?: Object3D }) => void,
  ): void {
    if (!this.hasEventListener(type, listener)) this.listeners.push({ type, run: listener });
  }
  hasEventListener(
    type: string,
    listener: (event: { type: string; target?: EventDispatcher | null; child?: Object3D }) => void,
  ): boolean {
    for (const entry of this.listeners)
      if (entry.type === type && entry.run === listener) return true;
    return false;
  }
  removeEventListener(
    type: string,
    listener: (event: { type: string; target?: EventDispatcher | null; child?: Object3D }) => void,
  ): void {
    for (let i = 0; i < this.listeners.length; i++) {
      const entry = this.listeners[i];
      if (entry.type === type && entry.run === listener) {
        this.listeners.splice(i, 1);
        return;
      }
    }
  }
  dispatchEvent(event: { type: string; target?: EventDispatcher | null; child?: Object3D }): void {
    if (this.listeners.length === 0) return;
    event.target = this;
    for (const entry of this.listeners.slice()) if (entry.type === event.type) entry.run(event);
    event.target = null;
  }
}

class BufferGeometry {
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  readonly attributes = new GeometryAttributes(this);
}

class BufferAttribute {
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  set needsUpdate(value: boolean) {
    pushBool(value);
    set(this.handle, "needsUpdate");
  }
}

class Texture {
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  set needsUpdate(value: boolean) {
    pushBool(value);
    set(this.handle, "needsUpdate");
  }
}

class Material {
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
  set needsUpdate(value: boolean) {
    pushBool(value);
    set(this.handle, "needsUpdate");
  }
}

class Source {
  set needsUpdate(value: boolean) {
    pushBool(value);
    set(this.handle, "needsUpdate");
  }
}

class CanvasTexture extends Texture {
  /** Read back the bytes the native texture owns for qualification. */
  uploadedPixels(): number[] {
    get(this.handle, "image.data");
    return resultNumbers();
  }
  override set needsUpdate(value: boolean) {
    if (value && this.$canvas !== null) {
      pushObject(this.$canvas);
      set(this.handle, "__canvas");
    }
    super.needsUpdate = value;
  }
}

class RenderTarget {
  dispose(): void {
    invoke(this.handle, "dispose", 0);
    this.dispatchEvent({ type: "dispose" });
  }
}
