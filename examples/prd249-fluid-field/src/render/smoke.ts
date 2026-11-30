import type { FluidField3D } from "@threenative/core";
import {
  BoxGeometry,
  Color,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  PlaneGeometry,
} from "three";
import { Break, Fn, If, Loop, exp, float, uv, vec3 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";

export function smokeRoom(field: FluidField3D): Group {
  const material = new MeshBasicNodeMaterial({ depthWrite: false, toneMapped: false });
  // Orthographic rays through the room. UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/
  // Shaders/NiagaraFluids.ush:13-33 uses attenuation per sample and a transmittance early-out.
  material.colorNode = Fn(() => {
    const steps = 48;
    const light = vec3(0.035, 0.055, 0.09).toVar();
    const transmission = float(1).toVar();
    Loop(steps, ({ i }) => {
      const point = vec3(uv().x, uv().y, float(1).sub(float(i).add(0.5).div(steps)));
      const density = field.density.sample(point);
      const surviving = exp(density.mul(-20 / steps)).toVar();
      const scatter = vec3(0.66, 0.76, 0.86).mul(point.y.mul(0.7).add(0.3));
      light.addAssign(scatter.mul(transmission).mul(float(1).sub(surviving)));
      transmission.mulAssign(surviving);
      If(transmission.lessThan(1e-5), () => Break());
    });
    return light;
  })();
  const room = new Group();
  const volume = new Mesh(new PlaneGeometry(2, 2), material);
  volume.position.z = 1;
  const box = new BoxGeometry(2, 2, 2);
  const frame = new LineSegments(
    new EdgesGeometry(box),
    new LineBasicMaterial({ color: new Color(0x8199ae) }),
  );
  box.dispose();
  room.add(volume, frame);
  return room;
}
