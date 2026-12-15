import ts from "typescript";

// Scriptw records cannot keep live accessors. Both triples must share the
// FlightModel's state through a step and through the touchdown writes.
function stageVectors(view, fields, edits) {
  const accessors = ["x", "y", "z"].map(
    (k) => `
    get ${k}():number { return this.velocity ? this.state.v${k} : this.state.${k}; }
    set ${k}(v:number) { if (this.velocity) this.state.v${k}=v; else this.state.${k}=v; }`,
  );
  edits.push([
    view.getStart(),
    view.end,
    `export class FlightVector {
    constructor(private readonly state:IFlightState,private readonly velocity:boolean){}
    ${accessors.join("\n")}
  }`,
  ]);
  for (const field of fields) {
    const call = field.initializer;
    if (
      !ts.isPropertyDeclaration(field) ||
      !call ||
      !ts.isCallExpression(call) ||
      call.expression.getText() !== "view"
    )
      continue;
    const [state, ...keys] = call.arguments;
    const axes = keys.map((k) => k.text).join(",");
    if (axes !== "x,y,z" && axes !== "vx,vy,vz")
      throw new Error("TN_PLAYER_FLIGHT_VIEW " + call.getText());
    edits.push([
      field.type.getStart(),
      call.end,
      `FlightVector = new FlightVector(${state.getText()},${axes === "vx,vy,vz"})`,
    ]);
  }
}

export function stageFlight(file, edits) {
  if (!/\b(IFlightState|RocketBelt|RingTracker|RingGeometry)\b/.test(file.text)) return;
  const view = file.statements.find(
    (s) =>
      ts.isFunctionDeclaration(s) &&
      s.name?.text === "view" &&
      s.parameters[0]?.type?.getText() === "IFlightState",
  );
  const glider = file.statements.find((s) => ts.isClassDeclaration(s) && s.name?.text === "Glider");
  if (view && glider) stageVectors(view, glider.members, edits);
  // A structural cast would drop the class on the glider arm. Keep the
  // concrete union through the two consumers of the craft's live position.
  function acceptPosition(type) {
    if (type?.getText() === "IVec3")
      edits.push([type.end, type.end, ' | import("./glider.js").FlightVector']);
  }
  function visit(node) {
    if (
      ts.isGetAccessor(node) &&
      node.name.text === "craft" &&
      node.body?.getText().includes("this.glider ?? this.belt")
    )
      edits.push([
        node.type.getStart(),
        node.body.end,
        "Glider | RocketBelt { return this.glider ?? this.belt!; }",
      ]);
    if (ts.isFunctionDeclaration(node) && node.name?.text === "judgeTouchdown")
      acceptPosition(node.parameters[0]?.type);
    if (
      ts.isMethodDeclaration(node) &&
      node.name.text === "step" &&
      node.parent.name?.text === "RingTracker"
    )
      acceptPosition(node.parameters[1]?.type);
    // rotateX returns the common base in the generated geometry bindings.
    if (
      ts.isVariableDeclaration(node) &&
      !node.type &&
      node.initializer &&
      ts.isConditionalExpression(node.initializer)
    ) {
      const { whenTrue: a, whenFalse: b } = node.initializer;
      if (
        ts.isNewExpression(a) &&
        ts.isNewExpression(b) &&
        a.expression.getText() === "CircleGeometry" &&
        b.expression.getText() === "RingGeometry"
      )
        edits.push([node.name.end, node.name.end, ': import("three").BufferGeometry']);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}

// Scriptw copies a wider record when passing it to an IFlightState parameter.
// Carry the model's concrete type through the helpers that mutate that state.
export function stageFlightModel(source) {
  return source.replace(
    /function (setAttitude|initFlight|updateActuators|advanceQuaternion|stepFlight|stepDeck)\((\s*)state: IFlightState,/g,
    "function $1<T extends IFlightState>($2state: T,",
  );
}
