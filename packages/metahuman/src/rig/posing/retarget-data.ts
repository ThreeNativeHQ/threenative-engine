const names: Record<string, string> = {
  pelvis: "Hips",
  spine_01: "Spine",
  spine_03: "Spine1",
  spine_05: "Spine2",
  neck_01: "Neck",
  head: "Head",
};

for (const [side, tag] of [
  ["Left", "l"],
  ["Right", "r"],
] as const) {
  const limbs = {
    clavicle: "Shoulder",
    upperarm: "Arm",
    lowerarm: "ForeArm",
    hand: "Hand",
    thigh: "UpLeg",
    calf: "Leg",
    foot: "Foot",
    ball: "ToeBase",
  };
  for (const [source, target] of Object.entries(limbs)) names[`${source}_${tag}`] = side + target;
  for (const digit of ["Thumb", "Index", "Middle", "Ring", "Pinky"]) {
    for (let joint = 1; joint <= 3; joint++)
      names[`${digit.toLowerCase()}_0${joint}_${tag}`] = `${side}Hand${digit}${joint}`;
  }
}

export const mixamoNames: Readonly<Record<string, string>> = Object.freeze(names);

const aliases = new Map(
  Object.entries(mixamoNames).map(([name, label]) => [label.toLowerCase(), name]),
);
for (const [alias, name] of Object.entries({
  hips: "pelvis",
  chest: "spine_03",
  upperchest: "spine_05",
  leftclavicle: "clavicle_l",
  rightclavicle: "clavicle_r",
  leftupperarm: "upperarm_l",
  rightupperarm: "upperarm_r",
  leftlowerarm: "lowerarm_l",
  rightlowerarm: "lowerarm_r",
  leftwrist: "hand_l",
  rightwrist: "hand_r",
  leftupperleg: "thigh_l",
  rightupperleg: "thigh_r",
  leftlowerleg: "calf_l",
  rightlowerleg: "calf_r",
  leftankle: "foot_l",
  rightankle: "foot_r",
}))
  aliases.set(alias, name);

export function homologousName(name: string): string {
  const label = name
    .replace(/^.*[:|]/u, "")
    .replace(/^(?:mixamorig|soma)[_:]?/iu, "")
    .toLowerCase();
  return aliases.get(label) ?? label;
}
