import { THREE, assertCondition, startVisualScene } from "./scene-support.js";

function assertColor(actual, hex, label) {
  for (const [lane, shift] of [["r", 16], ["g", 8], ["b", 0]]) {
    const srgb = ((hex >> shift) & 255) / 255;
    const linear = srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    assertCondition(Math.abs(actual[lane] - linear) < 1e-6, `${label}.${lane} must equal ${linear}`);
  }
}

export function startScene(canvas, dimensions) {
  return startVisualScene(canvas, dimensions, "color-parity", ({ renderer, scene }) => {
    assertColor(new THREE.Fog("#1a2b3c").color, 0x1a2b3c, "Fog");
    assertColor(new THREE.FogExp2("skyblue").color, 0x87ceeb, "FogExp2");
    const light = new THREE.DirectionalLight("rgb(37, 111, 201)");
    assertColor(light.color, 0x256fc9, "DirectionalLight");
    const hemisphere = new THREE.HemisphereLight("skyblue", "#1a2b3c");
    assertColor(hemisphere.color, 0x87ceeb, "HemisphereLight");
    assertColor(hemisphere.groundColor, 0x1a2b3c, "HemisphereLight.groundColor");

    const material = new THREE.MeshBasicMaterial();
    const cases = [
      ["rebeccapurple", 0x663399],
      [0xf5a63c, 0xf5a63c],
      [new THREE.Color(0x56c1a3), 0x56c1a3],
    ];
    for (const subject of [material, light]) {
      for (const [value, hex] of cases) {
        // Upstream exposes a plain Color property. The owned ABI also accepts representations in its setter.
        if (typeof renderer.prepareEnvironmentAsync === "function" || value.isColor) subject.color = value;
        else subject.color.set(value);
        assertColor(subject.color, hex, subject.type);
      }
    }
    cases[2][0].setHex(0xffffff);
    if (typeof renderer.prepareEnvironmentAsync === "function") {
      assertColor(light.color, 0x56c1a3, "Light Color copy");
      assertColor(material.color, 0x56c1a3, "Material Color copy");
    } else {
      material.color.setHex(0x56c1a3);
    }
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.25), material));
  });
}
