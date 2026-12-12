import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import ts from "typescript";

// Three native's edge implementation is a factory over host constructors.
// Scriptw uses a concrete BufferGeometry subclass, with the same edge algorithm.
export function stageEdges(out) {
  const path = join(out,"edges.ts");
  const source=readFileSync(new URL("../../../three-native/src/edges-geometry.ts",import.meta.url),"utf8");
  const file=ts.createSourceFile("edges-geometry.ts",source,ts.ScriptTarget.Latest,true);
  const factory = file.statements.find(s=>s.name?.text==="defineEdgesGeometry");
  const cls=factory?.body?.statements.find(ts.isReturnStatement)?.expression;
  if (!cls || !ts.isClassExpression(cls)) throw new Error("Missing EdgesGeometry port");
  const parts=file.statements.filter(s=>s!==factory && !["Constructor","IAttribute","IGeometry"].includes(s.name?.text));
  const text = [
    'import {BufferGeometry, Float32BufferAttribute} from "three";',
    ...parts.map(s=>s.getText()),
    "export "+cls.getText().replace('readonly type = "EdgesGeometry";', 'override get type(): string { return "EdgesGeometry"; }')
  ].join("\n").replaceAll("IGeometry","BufferGeometry");
  writeFileSync(path,text);
  return path;
}

export function stageEdgeImports(file,edits) {
  if (!file.text.includes("EdgesGeometry")) return;
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !["three","three/webgpu"].includes(statement.moduleSpecifier.text)) continue;
    const clause=statement.importClause;
    const bindings=clause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const edge=bindings.elements.find(e=>(e.propertyName ?? e.name).text==="EdgesGeometry");
    if (!edge) continue;
    const names=bindings.elements.filter(e=>e!==edge).map(e=>e.getText());
    edits.push([bindings.getStart(),bindings.end,`{ ${names.join(", ")} }`],
      [statement.end,statement.end,`\nimport ${clause.isTypeOnly?"type ":""}{ ${edge.getText()} } from "player-edges";`]);
  }
}
