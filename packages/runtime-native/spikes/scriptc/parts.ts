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
    }
    return this;
  }
  traverse(visit: (object: Object3D) => void): void {
    visit(this);
    for (const child of this.children) child.traverse(visit);
  }
}
