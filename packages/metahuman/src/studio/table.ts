import { parse } from "acorn";

type TableValue = null | boolean | number | string | TableValue[] | { [key: string]: TableValue };

function key(name: string): string {
  if (["__proto__", "constructor", "prototype"].includes(name)) throw new Error("Unsafe table key");
  return name;
}

function data(value: unknown, depth = 0): TableValue {
  if (depth > 64) throw new Error("Table nesting exceeds 64 levels");
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((item) => data(item, depth + 1));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [key(name), data(item, depth + 1)]),
    );
  }
  throw new Error("Expected finite literal table data");
}

type Expression = import("acorn").Expression;

function literal(node: Expression, depth = 0): TableValue {
  if (depth > 64) throw new Error("Table nesting exceeds 64 levels");
  if (node.type === "Literal" && !("regex" in node) && !("bigint" in node)) return data(node.value);
  if (
    node.type === "UnaryExpression" &&
    node.operator === "-" &&
    node.argument.type === "Literal" &&
    typeof node.argument.value === "number"
  )
    return data(-node.argument.value);
  if (node.type === "ArrayExpression") {
    return node.elements.map((item) => {
      if (!item || item.type === "SpreadElement")
        throw new Error("Expected an explicit table element");
      return literal(item, depth + 1);
    });
  }
  if (node.type === "ObjectExpression") {
    const entries = new Map<string, TableValue>();
    for (const prop of node.properties) {
      if (
        prop.type !== "Property" ||
        prop.computed ||
        prop.kind !== "init" ||
        prop.shorthand ||
        prop.method
      ) {
        throw new Error("Invalid table property");
      }
      let name: string;
      if (prop.key.type === "Identifier") name = prop.key.name;
      else if (
        prop.key.type === "Literal" &&
        (typeof prop.key.value === "string" || typeof prop.key.value === "number")
      ) {
        name = String(prop.key.value);
      } else throw new Error("Invalid table property name");
      if (entries.has(name)) throw new Error("Invalid table property value");
      entries.set(key(name), literal(prop.value, depth + 1));
    }
    return Object.fromEntries(entries);
  }
  throw new Error("Expected literal table data");
}

/**
 * Reads JSON or JavaScript exported const literals without evaluating code.
 * @situation import a generated character pack's data-only tables
 * @requires npm i @threenative/metahuman
 * @example const table = parseStudioTable("landmarks.js", "export const ids = [1, 2];");
 */
export function parseStudioTable(file: string, source: string): TableValue {
  if (source.length > 32 * 1024 * 1024) throw new Error("Studio table exceeds its size limit");
  if (file.endsWith(".json")) return data(JSON.parse(source));
  const entries = parse(source, { ecmaVersion: 2022, sourceType: "module" }).body.map(
    (statement) => {
      if (
        statement.type !== "ExportNamedDeclaration" ||
        statement.declaration?.type !== "VariableDeclaration" ||
        statement.declaration.kind !== "const" ||
        statement.declaration.declarations.length !== 1
      ) {
        throw new Error("Expected an exported const table");
      }
      const [declarator] = statement.declaration.declarations;
      if (!declarator) throw new Error("Expected a table declaration");
      const { id, init } = declarator;
      if (id.type !== "Identifier" || !init) throw new Error("Expected an initialized const table");
      return [key(id.name), literal(init)] as const;
    },
  );
  return Object.fromEntries(entries);
}
