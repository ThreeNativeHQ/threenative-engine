// Shim/game AST indexing and literal/guard helpers for Scriptw census.
import { dirname, join } from "node:path";
import ts from "typescript";

/** Paths print relative to the staged player or scriptc dir so one table reads the same on every machine. */
export const local = (path) =>
  path
    .replace(/^.*?\/player\//u, "")
    .replace(/^.*?\/packages\/runtime-native\/spikes\/scriptc\//u, "scriptc/")
    .replace(/^.*?\/packages\//u, "packages/");

const SHIM_HOLE_PATTERN =
  "(?:TN_(?:NATIVE|SCRIPTW|PLAYER)_[A-Z0-9_]*(?:UNSUPPORTED|NOT_IMPLEMENTED)[A-Z0-9_]*|TN_NATIVE_POST_STAGE_SKIPPED|TN_NATIVE_WELD_MORPH|TN_NATIVE_WEB_RENDERER|TN_NET_UNAVAILABLE|TN_SCRIPTW_SHAPE|TN_NATIVE_MERGE_ATTRIBUTES|TN_PLAYER_FIXED_PIXEL_RATIO|TN_PLAYER_COLOR_SPACE|TN_PLAYER_SHADOW_TYPE|TN_NATIVE_FRACTAL_OCTAVES)";
export const SHIM_HOLE_CODE = new RegExp(`^${SHIM_HOLE_PATTERN}$`, "u");
export const SHIM_HOLE_SCAN_RE = new RegExp(`\\b${SHIM_HOLE_PATTERN}\\b`, "u");

const parsedSourceCache = new Map();
export function parseTs(file, text) {
  const cached = parsedSourceCache.get(file);
  if (cached && cached.text === text) return cached.source;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  if (parsedSourceCache.size > 256) parsedSourceCache.clear();
  parsedSourceCache.set(file, { text, source });
  return source;
}


function parseMarkerText(raw) {
  const trimmed = raw.trim();
  const match = /^(TN_[A-Z0-9_]+)(?:[\s:]+([^\n]+?))?\s*$/u.exec(trimmed);
  if (!match) return undefined;
  const code = match[1];
  if (!SHIM_HOLE_CODE.test(code)) return undefined;
  const tag = (match[2] ?? "").replace(/[:\s]+$/u, "").trim();
  return { code, tag };
}

export function exactLiteralTag(node) {
  const K = ts.SyntaxKind;
  if (!node) return "dynamic";
  const cur = unwrapCtorExpr(node);
  if (!cur) return "dynamic";
  // Web-only runtime guards (`getPlatform().runtime === "web"`) are statically false in native Scriptw.
  if (
    ts.isBinaryExpression(cur) &&
    (cur.operatorToken.kind === K.EqualsEqualsEqualsToken || cur.operatorToken.kind === K.EqualsEqualsToken) &&
    ts.isPropertyAccessExpression(cur.left) &&
    (cur.left.name.text === "runtime" || cur.left.name.text === "platform") &&
    ts.isStringLiteralLike(cur.right) &&
    (cur.right.text === "web" || cur.right.text === "browser")
  ) {
    return "bool:false";
  }
  if (cur.kind === K.TrueKeyword) return "bool:true";
  if (cur.kind === K.FalseKeyword) return "bool:false";
  if (cur.kind === K.NullKeyword) return "nil:null";
  if (ts.isIdentifier(cur) && cur.text === "undefined") return "nil:undef";
  if (ts.isStringLiteralLike(cur)) return `str:${cur.text}`;
  if (ts.isNumericLiteral(cur)) return `num:${Number(cur.text)}`;
  if (ts.isPrefixUnaryExpression(cur) && (cur.operator === K.MinusToken || cur.operator === K.PlusToken)) {
    const inner = unwrapCtorExpr(cur.operand);
    if (inner && ts.isNumericLiteral(inner)) {
      const n = Number(inner.text);
      return `num:${cur.operator === K.MinusToken ? -n : n}`;
    }
  }
  if (ts.isPrefixUnaryExpression(cur) && cur.operator === K.ExclamationToken) {
    const innerT = tagTruthiness(exactLiteralTag(cur.operand));
    if (innerT === "truthy") return "bool:false";
    if (innerT === "falsy" || innerT === "nil") return "bool:true";
  }
  if (ts.isArrayLiteralExpression(cur) || ts.isObjectLiteralExpression(cur)) return "obj";
  return "dynamic";
}

export function tagTruthiness(tag) {
  if (!tag || tag === "dynamic") return "dynamic";
  if (tag === "obj" || tag === "bool:true" || tag === "truthy") return "truthy";
  if (tag === "bool:false" || tag === "falsy") return "falsy";
  if (tag === "nil" || tag === "nil:null" || tag === "nil:undef") return "nil";
  if (tag.startsWith("str:")) return tag.length > 4 ? "truthy" : "falsy";
  if (tag.startsWith("num:")) {
    const n = Number(tag.slice(4));
    return n !== 0 && !Number.isNaN(n) ? "truthy" : "falsy";
  }
  return "dynamic";
}

export function tagToResolved(tag) {
  if (!tag || tag === "dynamic") return { kind: "dynamic" };
  if (tag === "bool:true") return { kind: "bool", val: true };
  if (tag === "bool:false") return { kind: "bool", val: false };
  if (tag === "nil:null") return { kind: "nil", exact: "null" };
  if (tag === "nil:undef") return { kind: "nil", exact: "undef" };
  if (tag.startsWith("str:")) return { kind: "str", val: tag.slice(4) };
  if (tag.startsWith("num:")) return { kind: "num", val: Number(tag.slice(4)) };
  return { kind: "dynamic" };
}

export function patternBindsName(pattern, name) {
  if (!pattern) return false;
  if (ts.isIdentifier(pattern)) return pattern.text === name;
  if (ts.isObjectBindingPattern(pattern) || ts.isArrayBindingPattern(pattern)) {
    return pattern.elements.some((el) => ts.isBindingElement(el) && patternBindsName(el.name, name));
  }
  return false;
}

export function constDeclMatchesName(decl, name) {
  if (!decl) return false;
  if (ts.isIdentifier(decl.name)) return decl.name.text === name;
  return patternBindsName(decl.name, name);
}

function findStaticStringBinding(name, fromNode) {
  for (let at = fromNode?.parent; at; at = at.parent) {
    if (ts.isBlock(at) || ts.isSourceFile(at) || ts.isModuleBlock(at)) {
      for (const st of at.statements ?? []) {
        if (ts.isImportDeclaration(st) && st.importClause) {
          const clause = st.importClause;
          if (clause.name && clause.name.text === name) return { shadowed: true };
          const nb = clause.namedBindings;
          if (nb && ts.isNamespaceImport(nb) && nb.name.text === name) return { shadowed: true };
          if (nb && ts.isNamedImports(nb) && nb.elements.some((el) => el.name.text === name)) return { shadowed: true };
        } else if (ts.isFunctionDeclaration(st) && st.name && st.name.text === name) {
          return { shadowed: true };
        } else if (ts.isClassDeclaration(st) && st.name && st.name.text === name) {
          return { shadowed: true };
        } else if (ts.isVariableStatement(st)) {
          for (const decl of st.declarationList.declarations) {
            if (!constDeclMatchesName(decl, name)) continue;
            const isConst = (st.declarationList.flags & ts.NodeFlags.Const) !== 0;
            if (ts.isIdentifier(decl.name) && isConst && decl.initializer) return { init: decl.initializer, key: decl };
            return { shadowed: true };
          }
        }
      }
    } else if (ts.isFunctionLike(at)) {
      if ((ts.isFunctionDeclaration(at) || ts.isFunctionExpression(at)) && at.name && at.name.text === name) {
        return { shadowed: true };
      }
      for (const p of at.parameters ?? []) {
        if (patternBindsName(p.name, name)) return { shadowed: true };
      }
      if (at.body && ts.isBlock(at.body)) {
        let shadowedVar = false;
        const scan = (n) => {
          if (shadowedVar) return;
          if (n !== at.body && ts.isFunctionLike(n)) return;
          if (ts.isVariableDeclarationList(n) && (n.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0) {
            for (const d of n.declarations) {
              if (constDeclMatchesName(d, name)) {
                shadowedVar = true;
                return;
              }
            }
          }
          ts.forEachChild(n, scan);
        };
        scan(at.body);
        if (shadowedVar) return { shadowed: true };
      }
    } else if (ts.isCatchClause(at)) {
      if (at.variableDeclaration && constDeclMatchesName(at.variableDeclaration, name)) return { shadowed: true };
    } else if (ts.isForStatement(at) || ts.isForInStatement(at) || ts.isForOfStatement(at)) {
      const init = at.initializer;
      if (init && ts.isVariableDeclarationList(init)) {
        for (const decl of init.declarations) {
          if (!constDeclMatchesName(decl, name)) continue;
          const isConst = (init.flags & ts.NodeFlags.Const) !== 0;
          if (ts.isIdentifier(decl.name) && isConst && decl.initializer) return { init: decl.initializer, key: decl };
          return { shadowed: true };
        }
      }
    }
  }
  return undefined;
}

export function findStaticContainerBinding(name, fromNode) {
  for (let at = fromNode?.parent; at; at = at.parent) {
    if (ts.isBlock(at) || ts.isSourceFile(at) || ts.isModuleBlock(at)) {
      for (const st of at.statements ?? []) {
        if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) {
          if (st.name && st.name.text === name) {
            if (ts.isClassDeclaration(st)) return { kind: "class", node: st };
            return { kind: "shadow" };
          }
        } else if (ts.isVariableStatement(st)) {
          for (const decl of st.declarationList.declarations) {
            if (!constDeclMatchesName(decl, name)) continue;
            const isConst = (st.declarationList.flags & ts.NodeFlags.Const) !== 0;
            if (ts.isIdentifier(decl.name) && isConst && decl.initializer) return { kind: "var", decl };
            return { kind: "shadow" };
          }
        }
      }
    } else if (ts.isFunctionLike(at)) {
      for (const p of at.parameters ?? []) if (patternBindsName(p.name, name)) return { kind: "shadow" };
    } else if (ts.isCatchClause(at)) {
      if (at.variableDeclaration && constDeclMatchesName(at.variableDeclaration, name)) return { kind: "shadow" };
    }
  }
  return undefined;
}

function resolveStaticPropertyInit(expr, seen = new Set()) {
  let left;
  let member;
  if (ts.isPropertyAccessExpression(expr)) {
    left = unwrapCtorExpr(expr.expression);
    member = memberNameText(expr.name);
  } else if (ts.isElementAccessExpression(expr) && ts.isStringLiteralLike(expr.argumentExpression)) {
    left = unwrapCtorExpr(expr.expression);
    member = expr.argumentExpression.text;
  }
  if (!left || !member || !ts.isIdentifier(left)) return undefined;
  let binding = findStaticContainerBinding(left.text, left);
  let guard = 0;
  while (binding && binding.kind === "var" && guard < 8) {
    const init = unwrapCtorExpr(binding.decl.initializer);
    if (!init || !ts.isIdentifier(init)) break;
    binding = findStaticContainerBinding(init.text, init);
    guard++;
  }
  if (!binding || binding.kind === "shadow") return undefined;
  const container = binding.kind === "class" ? binding.node : unwrapCtorExpr(binding.decl.initializer);
  if (!container || seen.has(container)) return undefined;
  const nextSeen = new Set(seen);
  nextSeen.add(container);
  if (ts.isClassLike(container)) {
    for (const m of container.members) {
      if (
        ts.isPropertyDeclaration(m) &&
        m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword) &&
        memberNameText(m.name) === member &&
        m.initializer
      ) {
        return m.initializer;
      }
    }
  } else if (ts.isObjectLiteralExpression(container)) {
    for (const p of container.properties) {
      if (ts.isPropertyAssignment(p) && memberNameText(p.name) === member) return p.initializer;
      if (ts.isShorthandPropertyAssignment(p) && p.name.text === member) return p.name;
    }
  }
  return undefined;
}

function findLiteral(node, seen = new Set()) {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node)) return parseMarkerText(node.text);
  if (ts.isTemplateExpression(node)) return parseMarkerText(node.head.text);
  if (ts.isIdentifier(node)) {
    const binding = findStaticStringBinding(node.text, node);
    if (binding?.init && !seen.has(binding.key)) {
      const init = unwrapCtorExpr(binding.init);
      if (
        init &&
        (ts.isStringLiteralLike(init) ||
          ts.isTemplateExpression(init) ||
          ts.isIdentifier(init) ||
          (ts.isBinaryExpression(init) && init.operatorToken.kind === ts.SyntaxKind.PlusToken) ||
          ts.isPropertyAccessExpression(init) ||
          ts.isElementAccessExpression(init))
      ) {
        const next = new Set(seen);
        next.add(binding.key);
        return findLiteral(init, next);
      }
    }
    return undefined;
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const staticInit = resolveStaticPropertyInit(node, seen);
    if (staticInit && !seen.has(staticInit)) {
      const next = new Set(seen);
      next.add(staticInit);
      return findLiteral(staticInit, next);
    }
    return undefined;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    return findLiteral(node.left, seen) ?? findLiteral(node.right, seen);
  }
  let found;
  ts.forEachChild(node, (child) => {
    found ??= findLiteral(child, seen);
  });
  return found;
}

export const isIIFE = (fn) => {
  let cur = fn;
  while (cur.parent && ts.isParenthesizedExpression(cur.parent)) cur = cur.parent;
  return Boolean(cur.parent && ts.isCallExpression(cur.parent) && cur.parent.expression === cur);
};

function classLikeName(cls) {
  if (cls.name) return cls.name.text;
  const p = cls.parent;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
  if (p && ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(p.left)) return p.left.text;
  return undefined;
}

export function memberNameText(name) {
  if (!name) return undefined;
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isPrivateIdentifier(name)) return name.text.replace(/^#/u, "");
  if (ts.isStringLiteralLike(name)) return name.text;
  if (ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression)) return name.expression.text;
  return undefined;
}

export function unwrapCtorExpr(node) {
  let cur = node;
  while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isTypeAssertionExpression(cur) || ts.isNonNullExpression(cur))) {
    cur = cur.expression;
  }
  return cur;
}

export function newExprClassName(node) {
  const cur = unwrapCtorExpr(node);
  if (!cur || !ts.isNewExpression(cur)) return undefined;
  const expr = unwrapCtorExpr(cur.expression);
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.name)) return expr.name.text;
  return undefined;
}

export function typeNodeClassNames(typeNode) {
  if (!typeNode) return [];
  if (ts.isParenthesizedTypeNode(typeNode)) return typeNodeClassNames(typeNode.type);
  if (ts.isTypeReferenceNode(typeNode)) {
    if (ts.isIdentifier(typeNode.typeName)) {
      const name = typeNode.typeName.text;
      if ((name === "Promise" || name === "Readonly") && typeNode.typeArguments?.[0]) {
        return typeNodeClassNames(typeNode.typeArguments[0]);
      }
      return [name];
    }
    if (ts.isQualifiedName(typeNode.typeName)) return [typeNode.typeName.right.text];
  }
  if (ts.isUnionTypeNode(typeNode)) {
    const names = [];
    for (const t of typeNode.types) {
      if (t.kind === ts.SyntaxKind.NullKeyword || t.kind === ts.SyntaxKind.UndefinedKeyword || t.kind === ts.SyntaxKind.VoidKeyword) continue;
      names.push(...typeNodeClassNames(t));
    }
    return [...new Set(names)];
  }
  return [];
}

export function enclosingClassLikeName(node) {
  for (let at = node; at; at = at.parent) {
    if (ts.isClassLike(at)) {
      const name = classLikeName(at);
      if (name) return name;
    }
    if (ts.isObjectLiteralExpression(at) && at.parent) {
      if (ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name)) return at.parent.name.text;
      if (ts.isBinaryExpression(at.parent) && at.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(at.parent.left))
        return at.parent.left.text;
    }
  }
  return undefined;
}

function functionMetadata(fn) {
  let label = "";
  let cls;
  let method;
  let fnName;
  let kind = "fn";
  if (ts.isConstructorDeclaration(fn)) {
    cls = enclosingClassLikeName(fn.parent);
    kind = "ctor";
    label = cls ? `${cls}.constructor` : "constructor";
  } else if (ts.isSetAccessorDeclaration(fn) && memberNameText(fn.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = memberNameText(fn.name);
    kind = "setter";
    label = cls ? `${cls}.set ${method}` : `set ${method}`;
  } else if (ts.isGetAccessorDeclaration(fn) && memberNameText(fn.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = memberNameText(fn.name);
    kind = "getter";
    label = cls ? `${cls}.get ${method}` : `get ${method}`;
  } else if (ts.isMethodDeclaration(fn) && memberNameText(fn.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = memberNameText(fn.name);
    kind = cls ? "method" : "fn";
    label = cls ? `${cls}.${method}` : method;
  } else if (ts.isFunctionDeclaration(fn) && fn.name) {
    fnName = fn.name.text;
    label = fnName;
  } else if (fn.parent && ts.isPropertyAssignment(fn.parent) && memberNameText(fn.parent.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = memberNameText(fn.parent.name);
    kind = cls ? "method" : "fn";
    if (!cls) fnName = method;
    label = cls ? `${cls}.${method}` : method;
  } else if (fn.parent && ts.isPropertyDeclaration(fn.parent) && memberNameText(fn.parent.name)) {
    cls = enclosingClassLikeName(fn.parent);
    method = memberNameText(fn.parent.name);
    kind = cls ? "method" : "fn";
    label = cls ? `${cls}.${method}` : method;
  } else if (fn.parent && ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) {
    fnName = fn.parent.name.text;
    label = fnName;
  } else if (
    fn.parent &&
    ts.isBinaryExpression(fn.parent) &&
    fn.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
  ) {
    const left = fn.parent.left;
    if (ts.isPropertyAccessExpression(left) && memberNameText(left.name)) {
      cls = ts.isIdentifier(left.expression) ? left.expression.text : left.expression.getText();
      method = memberNameText(left.name);
      kind = "method";
      label = `${cls}.${method}`;
    } else if (ts.isIdentifier(left)) {
      fnName = left.text;
      label = fnName;
    }
  } else if ("name" in fn && fn.name && ts.isIdentifier(fn.name)) {
    fnName = fn.name.text;
    label = fnName;
  }
  return { label, cls, method, fnName, kind };
}

export function enclosingFunctionUnit(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (!ts.isFunctionLike(at)) continue;
    if (isIIFE(at)) continue;
    if (ts.isArrowFunction(at) || ts.isFunctionExpression(at)) {
      const meta = functionMetadata(at);
      if (!meta.label) continue;
    }
    return at;
  }
  return undefined;
}

function stmtAlwaysReturns(stmt) {
  if (!stmt) return false;
  if (ts.isReturnStatement(stmt)) return true;
  if (ts.isBlock(stmt) && stmt.statements.length > 0) return stmtAlwaysReturns(stmt.statements[stmt.statements.length - 1]);
  return false;
}

export function collectGuardChain(node, stopAtFn) {
  const chain = [];
  let child = node;
  for (let at = node.parent; at && at !== stopAtFn; child = at, at = at.parent) {
    if (ts.isIfStatement(at)) {
      if (child === at.thenStatement) chain.push({ ifStmt: at, inElse: false });
      else if (child === at.elseStatement) chain.push({ ifStmt: at, inElse: true });
    } else if (ts.isBlock(at)) {
      for (const st of at.statements) {
        if (st === child) break;
        // Only happy-path `return` short-circuits later code statically; an earlier `throw` is itself a hole.
        if (ts.isIfStatement(st) && !st.elseStatement && stmtAlwaysReturns(st.thenStatement)) {
          chain.push({ ifStmt: st, inElse: true });
        }
      }
    }
  }
  return chain;
}

export function collectExprGuards(node, stopAtFn) {
  const guards = [];
  let cur = node;
  while (cur && cur !== stopAtFn && !ts.isStatement(cur)) {
    const p = cur.parent;
    if (!p || p === stopAtFn) break;
    if (ts.isBinaryExpression(p) && p.right === cur) {
      const op = p.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) guards.push({ kind: "truthy", expr: p.left, atNode: p });
      else if (op === ts.SyntaxKind.BarBarToken) guards.push({ kind: "falsy", expr: p.left, atNode: p });
      else if (op === ts.SyntaxKind.QuestionQuestionToken) guards.push({ kind: "nil", expr: p.left, atNode: p });
    } else if (ts.isConditionalExpression(p)) {
      if (p.whenTrue === cur) guards.push({ kind: "truthy", expr: p.condition, atNode: p });
      else if (p.whenFalse === cur) guards.push({ kind: "falsy", expr: p.condition, atNode: p });
    }
    cur = p;
  }
  return guards;
}

function collectTypeAliases(source) {
  const aliases = new Map();
  const visit = (node) => {
    if (ts.isTypeAliasDeclaration(node) && ts.isIdentifier(node.name)) aliases.set(node.name.text, node.type);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return aliases;
}

function isNullableTypeNode(typeNode, typeAliases = undefined, seen = new Set()) {
  if (!typeNode) return true;
  const K = ts.SyntaxKind;
  if (ts.isParenthesizedTypeNode(typeNode)) return isNullableTypeNode(typeNode.type, typeAliases, seen);
  if (
    typeNode.kind === K.NullKeyword ||
    typeNode.kind === K.UndefinedKeyword ||
    typeNode.kind === K.VoidKeyword ||
    typeNode.kind === K.AnyKeyword ||
    typeNode.kind === K.UnknownKeyword
  ) {
    return true;
  }
  if (ts.isLiteralTypeNode(typeNode)) {
    return typeNode.literal.kind === K.NullKeyword || (ts.isIdentifier(typeNode.literal) && typeNode.literal.text === "undefined");
  }
  if (ts.isUnionTypeNode(typeNode)) return typeNode.types.some((t) => isNullableTypeNode(t, typeAliases, seen));
  if (ts.isTypeReferenceNode(typeNode) && typeAliases && ts.isIdentifier(typeNode.typeName)) {
    const name = typeNode.typeName.text;
    if (!seen.has(name)) {
      const aliasType = typeAliases.get(name);
      if (aliasType) {
        const nextSeen = new Set(seen);
        nextSeen.add(name);
        return isNullableTypeNode(aliasType, typeAliases, nextSeen);
      }
    }
  }
  return false;
}

function throwWrapperParamIndex(fn) {
  if (!fn?.body) return undefined;
  const params = fn.parameters ?? [];
  if (!params.length) return undefined;
  const paramIndex = new Map();
  const isStringParam = (param) => {
    if (!param.type) return true;
    const check = (t) => {
      if (!t) return false;
      if (t.kind === ts.SyntaxKind.StringKeyword) return true;
      if (ts.isParenthesizedTypeNode(t)) return check(t.type);
      if (ts.isUnionTypeNode(t)) return t.types.some((x) => x.kind === ts.SyntaxKind.StringKeyword);
      if (ts.isLiteralTypeNode(t) && ts.isStringLiteralLike(t.literal)) return true;
      return false;
    };
    return check(param.type);
  };
  params.forEach((p, i) => {
    if (ts.isIdentifier(p.name) && isStringParam(p)) paramIndex.set(p.name.text, i);
  });
  if (!paramIndex.size) return undefined;
  let found;
  const inspectThrow = (expr) => {
    const cur = unwrapCtorExpr(expr);
    if (!cur) return;
    if (ts.isIdentifier(cur)) {
      if (paramIndex.has(cur.text)) found = paramIndex.get(cur.text);
      return;
    }
    if (ts.isNewExpression(cur) && ts.isIdentifier(cur.expression)) {
      if (!["Error", "TypeError", "RangeError"].includes(cur.expression.text)) return;
      const arg = unwrapCtorExpr(cur.arguments?.[0]);
      if (arg && ts.isIdentifier(arg) && paramIndex.has(arg.text)) found = paramIndex.get(arg.text);
    }
  };
  const walk = (node) => {
    if (found !== undefined) return;
    if (node !== fn && ts.isFunctionLike(node)) return;
    if (ts.isThrowStatement(node) && node.expression) inspectThrow(node.expression);
    ts.forEachChild(node, walk);
  };
  walk(fn.body);
  return found;
}

export function buildShimIndex(files) {
  const entitiesByAst = new Map();
  const byName = new Map();
  const faults = [];
  const rawEdges = [];
  const staticConsts = new Map(); // "ClassName.MEMBER" -> initializer AST node
  const nonNullishFns = new Set(); // fn/method names whose return type excludes null/undefined/void/any/unknown
  const classParents = new Map(); // subclass -> direct base class
  const returnClasses = new Map(); // entity key -> Set<className>
  const moduleEntities = new Map(); // shim file -> module-init entity
  const fileSymbols = new Map(); // shim file -> top-level declared/exported names
  const classNames = new Set();
  const throwWrappers = new Map(); // helper name -> string-message param index
  const typeAliasesByFile = new Map();
  const localBindings = new Map(); // entity id -> Map<varName, {cls?, factory?, method?}>
  const localCallEdges = [];
  const pendingFactoryReturns = [];
  const exportAliases = [];
  const allEntities = [];
  const classFieldDefaults = new Map(); // "Cls.prop" -> exactLiteralTag
  const classMutatedFields = new Set(); // "Cls.prop"
  const classFieldFromCtorParam = new Map(); // "Cls.prop" -> paramIndex
  const shimMethodKeys = new Set(); // "Cls.method"

  const addByName = (key, entity) => {
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(entity);
  };

  const addReturnClass = (key, cls) => {
    if (!key || !cls) return false;
    let set = returnClasses.get(key);
    if (!set) {
      set = new Set();
      returnClasses.set(key, set);
    }
    if (set.has(cls)) return false;
    set.add(cls);
    return true;
  };

  const entityReturnKeys = (meta) => {
    const keys = [];
    if (meta.fnName) keys.push(`fn:${meta.fnName}`);
    if (meta.method) {
      const prefix = meta.cls ? `${meta.cls}.` : "*.";
      keys.push(`method:${prefix}${meta.method}`, `method:${prefix}#${meta.method}`);
    }
    return keys;
  };

  const registerEntity = (fn, source, file, typeAliases = undefined) => {
    if (entitiesByAst.has(fn)) return entitiesByAst.get(fn);
    const meta = functionMetadata(fn);
    const id = `${file}#${fn.getStart()}`;
    const entity = { id, fn, source, file, ...meta };
    entitiesByAst.set(fn, entity);
    allEntities.push(entity);
    if (meta.fnName) addByName(`fn:${meta.fnName}`, entity);
    if (meta.cls && meta.kind === "ctor") addByName(`ctor:${meta.cls}`, entity);
    if (meta.method) {
      const prefix = meta.cls ? `${meta.cls}.` : "*.";
      addByName(`method:${prefix}${meta.method}`, entity);
      addByName(`method:${prefix}#${meta.method}`, entity);
      if (meta.cls && meta.kind === "method") shimMethodKeys.add(`${meta.cls}.${meta.method}`);
    }
    if (fn.type && !isNullableTypeNode(fn.type, typeAliases)) {
      if (meta.fnName) nonNullishFns.add(`fn:${meta.fnName}`);
      if (meta.method) {
        if (meta.cls) nonNullishFns.add(`method:${meta.cls}.${meta.method}`);
        else nonNullishFns.add(`method:*.${meta.method}`);
      }
    }
    return entity;
  };

  const noteLocalBinding = (entity, name, binding) => {
    if (!binding) return;
    let map = localBindings.get(entity.id);
    if (!map) {
      map = new Map();
      localBindings.set(entity.id, map);
    }
    map.set(name, binding);
  };

  const localBindingFor = (decl, entity) => {
    const init = decl.initializer ? unwrapCtorExpr(decl.initializer) : undefined;
    const binding = {};
    if (init) {
      if (ts.isNewExpression(init)) {
        const cls = newExprClassName(init);
        if (cls) binding.cls = cls;
      } else if (ts.isCallExpression(init)) {
        const callee = unwrapCtorExpr(init.expression);
        if (ts.isIdentifier(callee)) {
          binding.factory = callee.text;
          binding.method = false;
        } else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
          binding.factory = callee.name.text;
          binding.method = true;
        }
      } else if (ts.isIdentifier(init)) {
        const prior = localBindings.get(entity.id)?.get(init.text);
        if (prior) Object.assign(binding, prior);
      }
    }
    if (!binding.cls) {
      const typeCls = typeNodeClassNames(decl.type)[0];
      if (typeCls) binding.cls = typeCls;
    }
    return binding.cls || binding.factory ? binding : undefined;
  };

  const pushMethodEdge = (entity, unit, callNode, mName, recv) => {
    const guardChain = collectGuardChain(callNode, unit);
    const exprGuards = collectExprGuards(callNode, unit);
    const argNodes = callNode.arguments;
    if (recv.kind === ts.SyntaxKind.ThisKeyword) {
      if (entity.cls) rawEdges.push({ caller: entity, targetKey: `method:${entity.cls}.${mName}`, argNodes, guardChain, exprGuards });
    } else if (ts.isIdentifier(recv)) {
      rawEdges.push({ caller: entity, targetKey: `method:${recv.text}.${mName}`, argNodes, guardChain, exprGuards });
      localCallEdges.push({ caller: entity, recvName: recv.text, methodName: mName, argNodes, guardChain, exprGuards });
    } else if (ts.isNewExpression(recv)) {
      const cls = newExprClassName(recv);
      if (cls) rawEdges.push({ caller: entity, targetKey: `method:${cls}.${mName}`, argNodes, guardChain, exprGuards });
    } else if (ts.isCallExpression(recv)) {
      localCallEdges.push({ caller: entity, recvCall: recv, methodName: mName, argNodes, guardChain, exprGuards });
    }
  };

  for (const { file, text } of files) {
    const source = parseTs(file, text);
    typeAliasesByFile.set(file, collectTypeAliases(source));
    const scanWrappers = (node) => {
      if (ts.isFunctionLike(node) && !isIIFE(node)) {
        const idx = throwWrapperParamIndex(node);
        if (idx !== undefined) {
          const meta = functionMetadata(node);
          const wrapperName = meta.fnName ?? meta.method;
          if (wrapperName) throwWrappers.set(wrapperName, idx);
        }
      }
      ts.forEachChild(node, scanWrappers);
    };
    scanWrappers(source);
  }

  for (const { file, text } of files) {
    const source = parseTs(file, text);
    const typeAliases = typeAliasesByFile.get(file);
    const moduleEntity = { id: `${file}#module`, file, source, label: `module:${local(file)}`, kind: "module" };
    moduleEntities.set(file, moduleEntity);
    const symbols = new Set();
    fileSymbols.set(file, symbols);
    for (const st of source.statements) {
      if (ts.isFunctionDeclaration(st) && st.name) symbols.add(st.name.text);
      else if (ts.isClassDeclaration(st) && st.name) symbols.add(st.name.text);
      else if (ts.isVariableStatement(st)) {
        for (const decl of st.declarationList.declarations) if (ts.isIdentifier(decl.name)) symbols.add(decl.name.text);
      } else if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) {
          const localName = (el.propertyName ?? el.name).text;
          const exported = el.name.text;
          symbols.add(exported);
          if (localName !== exported) exportAliases.push([`fn:${localName}`, `fn:${exported}`]);
        }
      } else if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) {
        symbols.add("default");
        exportAliases.push([`fn:${st.expression.text}`, "fn:default"]);
      }
    }
    const isFaultCall = (node) => {
      if (!ts.isCallExpression(node)) return false;
      if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression)) {
        const obj = node.expression.expression.text;
        const m = node.expression.name.text;
        return (obj === "Promise" && m === "reject") || (obj === "console" && (m === "warn" || m === "error"));
      }
      return false;
    };
    const isStandaloneErrorNew = (node) => {
      if (!ts.isNewExpression(node) || !ts.isIdentifier(node.expression)) return false;
      if (!["Error", "TypeError", "RangeError"].includes(node.expression.text)) return false;
      let p = node.parent;
      while (p && ts.isParenthesizedExpression(p)) p = p.parent;
      if (p && (ts.isThrowStatement(p) || (ts.isCallExpression(p) && isFaultCall(p)))) return false;
      return true;
    };

    const visit = (node) => {
      if (ts.isClassLike(node)) {
        const clsName = classLikeName(node);
        if (clsName) {
          classNames.add(clsName);
          for (const clause of node.heritageClauses ?? []) {
            if (clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types.length > 0) {
              const ext = clause.types[0].expression;
              const baseName = ts.isIdentifier(ext)
                ? ext.text
                : ts.isPropertyAccessExpression(ext) && ts.isIdentifier(ext.name)
                  ? ext.name.text
                  : undefined;
              if (baseName) classParents.set(clsName, baseName);
            }
          }
          const pendingFieldDefaults = [];
          const pendingGetterAliases = [];
          const recordMutatedField = (nodeToScan, skipSetterBacking = undefined) => {
            const scanMut = (n) => {
              if (n !== nodeToScan && (ts.isFunctionLike(n) || ts.isClassLike(n))) return;
              if (
                ts.isBinaryExpression(n) &&
                n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                ts.isPropertyAccessExpression(n.left) &&
                n.left.expression.kind === ts.SyntaxKind.ThisKeyword
              ) {
                const f = memberNameText(n.left.name);
                const rhs = unwrapCtorExpr(n.right);
                if (f && !(skipSetterBacking && f === skipSetterBacking && rhs && ts.isIdentifier(rhs))) {
                  classMutatedFields.add(`${clsName}.${f}`);
                }
              }
              ts.forEachChild(n, scanMut);
            };
            if (nodeToScan) scanMut(nodeToScan);
          };
          for (const member of node.members) {
            const mName = memberNameText(member.name);
            if (ts.isPropertyDeclaration(member) && member.initializer && mName) {
              if (member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) {
                staticConsts.set(`${clsName}.${mName}`, member.initializer);
              } else {
                const tag = exactLiteralTag(member.initializer);
                if (tag !== "dynamic") pendingFieldDefaults.push([mName, tag]);
              }
            } else if (ts.isConstructorDeclaration(member)) {
              const pMap = new Map();
              member.parameters.forEach((p, idx) => {
                if (!ts.isIdentifier(p.name)) return;
                pMap.set(p.name.text, idx);
                const hasParamProp = p.modifiers?.some((m) =>
                  [ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword, ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.ReadonlyKeyword].includes(m.kind),
                );
                if (hasParamProp) classFieldFromCtorParam.set(`${clsName}.${p.name.text}`, idx);
              });
              if (member.body && pMap.size > 0) {
                for (const st of member.body.statements) {
                  if (
                    ts.isExpressionStatement(st) &&
                    ts.isBinaryExpression(st.expression) &&
                    st.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                    ts.isPropertyAccessExpression(st.expression.left) &&
                    st.expression.left.expression.kind === ts.SyntaxKind.ThisKeyword
                  ) {
                    const f = memberNameText(st.expression.left.name);
                    const rhs = unwrapCtorExpr(st.expression.right);
                    if (f && rhs && ts.isIdentifier(rhs) && pMap.has(rhs.text)) {
                      classFieldFromCtorParam.set(`${clsName}.${f}`, pMap.get(rhs.text));
                    }
                  }
                }
              }
            } else if (ts.isGetAccessorDeclaration(member) && mName && member.body) {
              const stmts = member.body.statements;
              if (stmts?.length === 1 && ts.isReturnStatement(stmts[0]) && stmts[0].expression) {
                const ret = unwrapCtorExpr(stmts[0].expression);
                if (ret && ts.isPropertyAccessExpression(ret) && ret.expression.kind === ts.SyntaxKind.ThisKeyword) {
                  const backing = memberNameText(ret.name);
                  if (backing) pendingGetterAliases.push([mName, backing]);
                }
              }
            } else if (ts.isSetAccessorDeclaration(member) && mName && member.body) {
              recordMutatedField(member.body, `_${mName}`);
              recordMutatedField(member.body, mName);
            } else if (ts.isMethodDeclaration(member) && member.body) {
              recordMutatedField(member.body);
            }
          }
          for (const [mName, tag] of pendingFieldDefaults) {
            if (!classMutatedFields.has(`${clsName}.${mName}`)) classFieldDefaults.set(`${clsName}.${mName}`, tag);
          }
          for (const [prop, backing] of pendingGetterAliases) {
            const bk = `${clsName}.${backing}`;
            const pk = `${clsName}.${prop}`;
            if (!classMutatedFields.has(bk) && classFieldDefaults.has(bk) && !classFieldDefaults.has(pk)) {
              classFieldDefaults.set(pk, classFieldDefaults.get(bk));
            }
          }
        }
      }
      if (ts.isFunctionLike(node) && !isIIFE(node)) {
        const meta = functionMetadata(node);
        if (meta.label) registerEntity(node, source, file, typeAliases);
      }
      const unit = enclosingFunctionUnit(node);
      const entity = unit ? entitiesByAst.get(unit) ?? registerEntity(unit, source, file, typeAliases) : moduleEntity;
      let marker;
      if (ts.isThrowStatement(node) && node.expression) {
        marker = findLiteral(node.expression);
      } else if (isFaultCall(node)) {
        marker = node.arguments[0] && findLiteral(node.arguments[0]);
      } else if (isStandaloneErrorNew(node)) {
        marker = node.arguments?.[0] && findLiteral(node.arguments[0]);
      } else if (ts.isCallExpression(node)) {
        const wrapperName = ts.isIdentifier(node.expression)
          ? node.expression.text
          : ts.isPropertyAccessExpression(node.expression)
            ? memberNameText(node.expression.name)
            : undefined;
        if (wrapperName && throwWrappers.has(wrapperName)) {
          const arg = node.arguments?.[throwWrappers.get(wrapperName)];
          if (arg) marker = findLiteral(arg);
        }
      }
      if (marker) {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        faults.push({
          ...marker,
          file,
          line,
          entity,
          guardChain: collectGuardChain(node, unit),
          exprGuards: collectExprGuards(node, unit),
        });
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const binding = localBindingFor(node, entity);
        if (binding) noteLocalBinding(entity, node.name.text, binding);
      }
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)) {
        rawEdges.push({
          caller: entity,
          targetKey: `ctor:${node.expression.text}`,
          argNodes: node.arguments ?? [],
          guardChain: collectGuardChain(node, unit),
          exprGuards: collectExprGuards(node, unit),
        });
      } else if (ts.isCallExpression(node)) {
        if (ts.isIdentifier(node.expression)) {
          rawEdges.push({
            caller: entity,
            targetKey: `fn:${node.expression.text}`,
            argNodes: node.arguments,
            guardChain: collectGuardChain(node, unit),
            exprGuards: collectExprGuards(node, unit),
          });
        } else if (ts.isPropertyAccessExpression(node.expression)) {
          const mName = memberNameText(node.expression.name);
          if (mName) pushMethodEdge(entity, unit, node, mName, node.expression.expression);
        } else if (
          ts.isElementAccessExpression(node.expression) &&
          ts.isStringLiteralLike(node.expression.argumentExpression)
        ) {
          pushMethodEdge(entity, unit, node, node.expression.argumentExpression.text, node.expression.expression);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  const collectFunctionReturns = (fn) => {
    const out = [];
    if (!fn?.body) return out;
    if (!ts.isBlock(fn.body)) {
      out.push(fn.body);
      return out;
    }
    const walk = (node) => {
      if (node !== fn.body && ts.isFunctionLike(node)) return;
      if (ts.isReturnStatement(node) && node.expression) out.push(node.expression);
      ts.forEachChild(node, walk);
    };
    walk(fn.body);
    return out;
  };

  const returnClassesFor = (factory, method) => {
    const out = new Set();
    const keys = method ? [`method:*.${factory}`, `fn:${factory}`] : [`fn:${factory}`];
    for (const key of keys) for (const cls of returnClasses.get(key) ?? []) out.add(cls);
    return out;
  };

  for (const entity of allEntities) {
    const fn = entity.fn;
    if (!fn || entity.kind === "ctor" || entity.kind === "setter") continue;
    const keys = entityReturnKeys(entity);
    if (!keys.length) continue;
    const addClasses = (classes) => {
      for (const cls of classes) for (const key of keys) addReturnClass(key, cls);
    };
    addClasses(typeNodeClassNames(fn.type));
    for (const expr of collectFunctionReturns(fn)) {
      const node = unwrapCtorExpr(expr);
      if (!node) continue;
      if (ts.isNewExpression(node)) {
        const cls = newExprClassName(node);
        if (cls) addClasses([cls]);
      } else if (ts.isIdentifier(node)) {
        const binding = localBindings.get(entity.id)?.get(node.text);
        if (binding?.cls) addClasses([binding.cls]);
        if (binding?.factory) pendingFactoryReturns.push({ keys, factory: binding.factory, method: Boolean(binding.method) });
      } else if (ts.isCallExpression(node)) {
        const callee = unwrapCtorExpr(node.expression);
        if (ts.isIdentifier(callee)) pendingFactoryReturns.push({ keys, factory: callee.text, method: false });
        else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
          pendingFactoryReturns.push({ keys, factory: callee.name.text, method: true });
        }
      }
    }
  }

  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    for (const [from, to] of exportAliases) {
      for (const cls of returnClasses.get(from) ?? []) if (addReturnClass(to, cls)) changed = true;
    }
    for (const pending of pendingFactoryReturns) {
      for (const cls of returnClassesFor(pending.factory, pending.method)) {
        for (const key of pending.keys) if (addReturnClass(key, cls)) changed = true;
      }
    }
    if (!changed) break;
  }

  const classesForBinding = (entity, name) => {
    const out = new Set();
    const binding = localBindings.get(entity.id)?.get(name);
    if (!binding) return out;
    if (binding.cls) out.add(binding.cls);
    if (binding.factory) for (const cls of returnClassesFor(binding.factory, Boolean(binding.method))) out.add(cls);
    return out;
  };

  for (const edge of localCallEdges) {
    const classes = new Set();
    if (edge.recvName) {
      for (const cls of classesForBinding(edge.caller, edge.recvName)) classes.add(cls);
    } else if (edge.recvCall) {
      const callee = unwrapCtorExpr(edge.recvCall.expression);
      if (ts.isIdentifier(callee)) {
        for (const cls of returnClassesFor(callee.text, false)) classes.add(cls);
      } else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
        const receiver = unwrapCtorExpr(callee.expression);
        if (ts.isIdentifier(receiver)) {
          for (const rc of classesForBinding(edge.caller, receiver.text)) {
            for (const cls of returnClasses.get(`method:${rc}.${callee.name.text}`) ?? []) classes.add(cls);
          }
        }
        if (!classes.size) for (const cls of returnClassesFor(callee.name.text, true)) classes.add(cls);
      }
    }
    for (const cls of classes) {
      rawEdges.push({
        caller: edge.caller,
        targetKey: `method:${cls}.${edge.methodName}`,
        argNodes: edge.argNodes,
        guardChain: edge.guardChain,
        exprGuards: edge.exprGuards,
      });
      rawEdges.push({
        caller: edge.caller,
        targetKey: `ctor:${cls}`,
        argNodes: [],
        guardChain: edge.guardChain,
        exprGuards: edge.exprGuards,
      });
    }
  }

  const methodTargets = (targetKey) => {
    const direct = byName.get(targetKey);
    if (direct?.length) return direct;
    if (!targetKey.startsWith("method:")) return [];
    const rest = targetKey.slice("method:".length);
    const dot = rest.lastIndexOf(".");
    if (dot <= 0) return [];
    const cls = rest.slice(0, dot);
    const method = rest.slice(dot + 1).replace(/^#/u, "");
    let cur = cls;
    const seen = new Set();
    while (classParents.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      const parent = classParents.get(cur);
      const found = [
        ...(byName.get(`method:${parent}.${method}`) ?? []),
        ...(byName.get(`method:${parent}.#${method}`) ?? []),
      ];
      if (found.length) return found;
      cur = parent;
    }
    return [];
  };

  const incoming = new Map();
  for (const edge of rawEdges) {
    for (const target of methodTargets(edge.targetKey)) {
      if (target === edge.caller) continue;
      if (!incoming.has(target.id)) incoming.set(target.id, []);
      incoming.get(target.id).push({
        caller: edge.caller,
        target,
        argNodes: edge.argNodes ?? [],
        guardChain: edge.guardChain,
        exprGuards: edge.exprGuards ?? [],
      });
    }
  }
  for (const sub of classParents.keys()) {
    const chain = [];
    let cur = sub;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const p = classParents.get(cur);
      if (p) chain.push(p);
      cur = p;
    }
    for (const [k, v] of [...classFieldDefaults.entries()]) {
      const dot = k.indexOf(".");
      if (dot <= 0) continue;
      const cls = k.slice(0, dot);
      const prop = k.slice(dot + 1);
      if (chain.includes(cls) && !classFieldDefaults.has(`${sub}.${prop}`) && !classMutatedFields.has(`${sub}.${prop}`)) {
        classFieldDefaults.set(`${sub}.${prop}`, v);
      }
    }
    for (const [k, v] of [...classFieldFromCtorParam.entries()]) {
      const dot = k.indexOf(".");
      if (dot <= 0) continue;
      const cls = k.slice(0, dot);
      const prop = k.slice(dot + 1);
      if (chain.includes(cls) && !classFieldFromCtorParam.has(`${sub}.${prop}`)) {
        classFieldFromCtorParam.set(`${sub}.${prop}`, v);
      }
    }
  }

  return {
    byName,
    faults,
    incoming,
    staticConsts,
    nonNullishFns,
    classParents,
    classNames,
    returnClasses,
    moduleEntities,
    fileSymbols,
    classFieldDefaults,
    classFieldFromCtorParam,
    shimMethodKeys,
  };
}

export function isStaticBoolOrUndefinedLiteral(node) {
  const K = ts.SyntaxKind;
  if (!node) return undefined;
  // Web-only runtime guards (`getPlatform().runtime === "web"`) are statically false in native Scriptw.
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === K.EqualsEqualsEqualsToken || node.operatorToken.kind === K.EqualsEqualsToken) &&
    ts.isPropertyAccessExpression(node.left) &&
    (node.left.name.text === "runtime" || node.left.name.text === "platform") &&
    ts.isStringLiteralLike(node.right) &&
    (node.right.text === "web" || node.right.text === "browser")
  ) {
    return "falsy";
  }
  return tagTruthiness(exactLiteralTag(node));
}

export function buildGameIndex(gameFiles, shimIndex = undefined) {
  const named = new Set();
  const bareCalls = new Set();
  const bareCallbackRefs = new Set();
  const methodCalls = new Set();
  const classMethodCalls = new Set(); // "Cls.method"
  const unknownMethodCalls = new Set(); // "method" called on untyped receiver
  const nsCalls = new Set();
  const constructed = new Set();
  const moduleInitIds = new Set();
  const importedModules = [];
  const optionKeys = new Set();
  const optionValues = new Map(); // prop -> Set<exactLiteralTag | "dynamic">
  const assignedProps = new Set();
  const readProps = new Set();
  const nonCallPropReads = new Set();
  const callArgLiterals = new Map(); // targetKey -> Array<Map<prop, Set<tag>> | null>
  const callSites = new Map(); // targetKey -> Array<Array<ts.Node>>
  const fileAliases = new WeakMap(); // SourceFile -> Map<localName, origName>
  const classBase = new Map(); // subclass -> direct base class name
  const hasOwnCtor = new Set();
  const varMutations = new Map(); // VariableDeclaration -> Map<prop, Array<{ node, pos, conditional, sameFn }>>
  const varDynamicMutations = new Set(); // VariableDeclaration
  const instancePropValues = new Map(); // "Cls.prop" | "*.prop" -> { tags: Set<tag>, hasUncond: boolean }
  const varClassesByDecl = new Map(); // decl node -> Set<string>

  const noteOptionValue = (prop, tag) => {
    optionKeys.add(prop);
    if (!optionValues.has(prop)) optionValues.set(prop, new Set());
    optionValues.get(prop).add(tag);
  };

  const addCallSite = (targetKey, args) => {
    if (!callSites.has(targetKey)) callSites.set(targetKey, []);
    callSites.get(targetKey).push([...(args ?? [])]);
  };

  const recordCallArgs = (targetKey, args, resolveDeclObj = undefined) => {
    if (!callArgLiterals.has(targetKey)) callArgLiterals.set(targetKey, []);
    const slots = callArgLiterals.get(targetKey);
    const maxSlots = Math.max(slots.length, args.length);
    for (let i = 0; i < maxSlots; i++) {
      if (i >= args.length) {
        slots[i] = null;
        continue;
      }
      if (slots[i] === null) continue;
      let arg = args[i];
      let extraDecl;
      if (arg && ts.isIdentifier(arg) && resolveDeclObj) {
        const declObj = resolveDeclObj(arg);
        if (declObj && !varDynamicMutations.has(declObj.decl)) {
          arg = declObj.lit;
          extraDecl = declObj.decl;
        }
      }
      if (!arg || !ts.isObjectLiteralExpression(arg) || arg.properties.some((p) => ts.isSpreadAssignment(p))) {
        slots[i] = null;
        continue;
      }
      if (!slots[i]) slots[i] = new Map();
      const map = slots[i];
      const addVal = (name, tag) => {
        if (!map.has(name)) map.set(name, new Set());
        map.get(name).add(tag);
      };
      for (const p of arg.properties) {
        if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
          addVal(p.name.text, exactLiteralTag(p.initializer));
        } else if (ts.isShorthandPropertyAssignment(p)) {
          addVal(p.name.text, "dynamic");
        }
      }
      if (extraDecl && varMutations.has(extraDecl)) {
        for (const [mProp, entries] of varMutations.get(extraDecl)) {
          for (const entry of entries) {
            addVal(mProp, exactLiteralTag(entry.node));
            if (entry.conditional) addVal(mProp, "nil:undef");
          }
        }
      }
    }
  };

  const inferExprClasses = (expr, varClasses, resolveName, resolveIdentifierInfo = undefined, classesForIdentFn = undefined) => {
    const node = unwrapCtorExpr(expr);
    if (!node) return [];
    if (ts.isNewExpression(node)) {
      const cls = newExprClassName(node);
      if (!cls) return [];
      const ctorExpr = unwrapCtorExpr(node.expression);
      if (ctorExpr && ts.isIdentifier(ctorExpr) && resolveIdentifierInfo) {
        const info = resolveIdentifierInfo(ctorExpr.text, ctorExpr);
        return info.shadowed ? [] : [info.name];
      }
      return [resolveName(cls)];
    }
    if (ts.isIdentifier(node)) {
      return classesForIdentFn ? classesForIdentFn(node) : [...(varClasses.get(node.text) ?? [])];
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrapCtorExpr(node.expression);
      const out = new Set();
      const addKeys = (keys) => {
        if (!shimIndex?.returnClasses) return;
        for (const key of keys) for (const cls of shimIndex.returnClasses.get(key) ?? []) out.add(cls);
      };
      if (ts.isIdentifier(callee)) {
        const local = callee.text;
        const info = resolveIdentifierInfo ? resolveIdentifierInfo(local, callee) : { name: resolveName(local), shadowed: false };
        if (info.shadowed) return [...out];
        const resolved = info.name;
        addKeys([`fn:${local}`, `fn:${resolved}`, `method:*.${local}`, `method:*.${resolved}`]);
      } else if (ts.isPropertyAccessExpression(callee)) {
        const method = memberNameText(callee.name);
        if (method) {
          const recv = unwrapCtorExpr(callee.expression);
          if (ts.isIdentifier(recv)) {
            const rcs = classesForIdentFn ? classesForIdentFn(recv) : [...(varClasses.get(recv.text) ?? [])];
            for (const rc of rcs) addKeys([`method:${rc}.${method}`]);
          }
          addKeys([`method:*.${method}`, `fn:${method}`]);
        }
      }
      return [...out];
    }
    return [];
  };

  for (const { file, text } of gameFiles) {
    const isManifest = /[/\\]threenative\.config\.[cm]?[jt]sx?$/u.test(file);
    const source = parseTs(file, text);
    const aliases = new Map();
    fileAliases.set(source, aliases);
    const namespaces = new Set();
    const varClasses = new Map();
    for (const st of source.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
        const spec = st.moduleSpecifier.text;
        const names = [];
        const clause = st.importClause;
        if (!clause) {
          importedModules.push({ spec, names, gameFile: file });
        } else if (!clause.isTypeOnly) {
          if (clause.name) {
            named.add(clause.name.text);
            aliases.set(clause.name.text, clause.name.text);
            names.push(clause.name.text, "default");
          }
          const nb = clause.namedBindings;
          if (nb && ts.isNamespaceImport(nb)) {
            namespaces.add(nb.name.text);
            named.add(nb.name.text);
            names.push(nb.name.text);
          } else if (nb && ts.isNamedImports(nb)) {
            for (const el of nb.elements) {
              if (el.isTypeOnly) continue;
              const orig = (el.propertyName ?? el.name).text;
              aliases.set(el.name.text, orig);
              named.add(orig);
              named.add(el.name.text);
              names.push(orig);
              if (el.name.text !== orig) names.push(el.name.text);
            }
          }
          importedModules.push({ spec, names, gameFile: file });
        }
      } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const names = [];
        if (st.exportClause && ts.isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) {
            if (el.isTypeOnly) continue;
            names.push((el.propertyName ?? el.name).text, el.name.text);
          }
        }
        importedModules.push({ spec: st.moduleSpecifier.text, names, gameFile: file });
      }
    }

    const varDeclBinding = (decl, name) => {
      if (ts.isIdentifier(decl.name)) {
        if (decl.name.text !== name) return undefined;
        const init = decl.initializer ? unwrapCtorExpr(decl.initializer) : undefined;
        if (init && ts.isIdentifier(init)) return { kind: "alias", target: init.text, decl };
        return { kind: "shadow", decl };
      }
      if (patternBindsName(decl.name, name)) return { kind: "shadow", decl };
      return undefined;
    };
    const findLexicalBinding = (name, fromNode) => {
      for (let at = fromNode; at; at = at.parent) {
        if (ts.isFunctionLike(at)) {
          if ((ts.isFunctionDeclaration(at) || ts.isFunctionExpression(at)) && at.name && at.name.text === name) {
            return { kind: "shadow", decl: at };
          }
          for (const p of at.parameters ?? []) {
            if (patternBindsName(p.name, name)) return { kind: "shadow", decl: p };
          }
          if (at.body && ts.isBlock(at.body)) {
            let foundVar;
            const scan = (n) => {
              if (foundVar) return;
              if (n !== at.body && ts.isFunctionLike(n)) return;
              if (ts.isVariableDeclarationList(n) && (n.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0) {
                for (const d of n.declarations) {
                  const b = varDeclBinding(d, name);
                  if (b) {
                    foundVar = b;
                    return;
                  }
                }
              }
              ts.forEachChild(n, scan);
            };
            scan(at.body);
            if (foundVar) return foundVar;
          }
        } else if (ts.isBlock(at) || ts.isModuleBlock(at) || ts.isSourceFile(at)) {
          for (const st of at.statements ?? []) {
            if (ts.isImportDeclaration(st) && st.importClause) {
              const clause = st.importClause;
              if (clause.isTypeOnly) continue;
              if (clause.name && clause.name.text === name) {
                return { kind: "import", orig: aliases.get(name) ?? name };
              }
              const nb = clause.namedBindings;
              if (nb && ts.isNamespaceImport(nb) && nb.name.text === name) {
                return { kind: "import", orig: name };
              }
              if (nb && ts.isNamedImports(nb)) {
                for (const el of nb.elements) {
                  if (el.isTypeOnly) continue;
                  if (el.name.text === name) return { kind: "import", orig: (el.propertyName ?? el.name).text };
                }
              }
            } else if (ts.isFunctionDeclaration(st) && st.name && st.name.text === name) {
              return { kind: "shadow", decl: st };
            } else if (ts.isClassDeclaration(st) && st.name && st.name.text === name) {
              return { kind: "shadow", decl: st };
            } else if (ts.isVariableStatement(st)) {
              for (const decl of st.declarationList.declarations) {
                const b = varDeclBinding(decl, name);
                if (b) return b;
              }
            }
          }
        } else if (ts.isCatchClause(at)) {
          if (at.variableDeclaration && patternBindsName(at.variableDeclaration.name, name)) {
            return { kind: "shadow", decl: at.variableDeclaration };
          }
        } else if (ts.isForStatement(at) || ts.isForInStatement(at) || ts.isForOfStatement(at)) {
          const init = at.initializer;
          if (init && ts.isVariableDeclarationList(init)) {
            for (const decl of init.declarations) {
              const b = varDeclBinding(decl, name);
              if (b) return b;
            }
          }
        }
      }
      return undefined;
    };
    const resolveIdentifierInfo = (name, fromNode, seen = new Set()) => {
      const binding = findLexicalBinding(name, fromNode);
      if (!binding) return { name, shadowed: false, kind: "global" };
      if (binding.kind === "import") return { name: binding.orig, shadowed: false, kind: "import" };
      if (binding.kind === "shadow") return { name, shadowed: true, kind: "shadow" };
      if (binding.kind === "alias") {
        if (seen.has(binding.decl)) return { name, shadowed: true, kind: "shadow" };
        const nextSeen = new Set(seen);
        nextSeen.add(binding.decl);
        const target = resolveIdentifierInfo(binding.target, binding.decl, nextSeen);
        if (target.shadowed) return { name: target.name, shadowed: true, kind: "shadow" };
        return { name: target.name, shadowed: false, kind: "alias" };
      }
      return { name, shadowed: false, kind: "global" };
    };
    const resolveName = (id, fromNode = undefined) => {
      if (!fromNode) return aliases.get(id) ?? id;
      return resolveIdentifierInfo(id, fromNode).name;
    };
    const resolveDeclNode = (name, fromNode, seen = new Set()) => {
      const b = findLexicalBinding(name, fromNode);
      if (!b || b.kind === "import" || !b.decl) return undefined;
      if (b.kind === "alias") {
        if (seen.has(b.decl)) return b.decl;
        const nextSeen = new Set(seen);
        nextSeen.add(b.decl);
        return resolveDeclNode(b.target, b.decl, nextSeen) ?? b.decl;
      }
      return ts.isVariableDeclaration(b.decl) || ts.isParameter(b.decl) ? b.decl : undefined;
    };
    const resolveConstObjDecl = (idNode) => {
      const decl = resolveDeclNode(idNode.text, idNode);
      if (!decl || !ts.isVariableDeclaration(decl) || !decl.initializer) return undefined;
      const list = decl.parent;
      if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) return undefined;
      const init = unwrapCtorExpr(decl.initializer);
      if (!init || !ts.isObjectLiteralExpression(init)) return undefined;
      return { decl, lit: init };
    };
    const classesForIdent = (idNode) => {
      const decl = resolveDeclNode(idNode.text, idNode);
      if (decl) return [...(varClassesByDecl.get(decl) ?? [])];
      return [...(varClasses.get(idNode.text) ?? [])];
    };
    const literalOrConstTag = (rhs, seen = new Set()) => {
      const direct = exactLiteralTag(rhs);
      if (direct !== "dynamic") return direct;
      const u = unwrapCtorExpr(rhs);
      if (u && ts.isIdentifier(u) && seen.size < 6) {
        const b = findLexicalBinding(u.text, u);
        if (b?.decl && ts.isVariableDeclaration(b.decl) && b.decl.initializer && !seen.has(b.decl)) {
          const list = b.decl.parent;
          if (ts.isVariableDeclarationList(list) && (list.flags & ts.NodeFlags.Const) !== 0) {
            const nextSeen = new Set(seen);
            nextSeen.add(b.decl);
            return literalOrConstTag(b.decl.initializer, nextSeen);
          }
        }
      }
      return "dynamic";
    };
    const isConditionalWrite = (assignNode, stopScope) => {
      for (let at = assignNode.parent; at && at !== stopScope; at = at.parent) {
        if (
          ts.isIfStatement(at) ||
          ts.isSwitchStatement(at) ||
          ts.isConditionalExpression(at) ||
          ts.isForStatement(at) ||
          ts.isForInStatement(at) ||
          ts.isForOfStatement(at) ||
          ts.isWhileStatement(at) ||
          ts.isDoStatement(at) ||
          ts.isCatchClause(at) ||
          ts.isFunctionLike(at)
        ) {
          return true;
        }
      }
      return false;
    };
    const declEnclosingScope = (decl) => {
      for (let at = decl.parent; at; at = at.parent) {
        if (ts.isBlock(at) || ts.isSourceFile(at) || ts.isModuleBlock(at)) return at;
      }
      return source;
    };
    const recordInstanceProp = (key, tag, uncond) => {
      let rec = instancePropValues.get(key);
      if (!rec) {
        rec = { tags: new Set(), hasUncond: false };
        instancePropValues.set(key, rec);
      }
      rec.tags.add(tag);
      if (uncond) rec.hasUncond = true;
    };
    const notePropAssignment = (targetExpr, prop, rhs, assignNode) => {
      assignedProps.add(prop);
      if (isManifest) return;
      const tag = literalOrConstTag(rhs);
      noteOptionValue(prop, tag);
      const tUnwrapped = unwrapCtorExpr(targetExpr);
      const fnScope = enclosingFunctionUnit(assignNode) ?? source;
      const fnCond = isConditionalWrite(assignNode, fnScope);
      let targetClasses = [];
      if (tUnwrapped && ts.isIdentifier(tUnwrapped)) {
        targetClasses = classesForIdent(tUnwrapped);
        const decl = resolveDeclNode(tUnwrapped.text, tUnwrapped);
        if (decl && ts.isVariableDeclaration(decl)) {
          let map = varMutations.get(decl);
          if (!map) {
            map = new Map();
            varMutations.set(decl, map);
          }
          if (!map.has(prop)) map.set(prop, []);
          const dScope = declEnclosingScope(decl);
          map.get(prop).push({
            node: rhs,
            pos: assignNode.getStart(),
            conditional: isConditionalWrite(assignNode, dScope),
            sameFn: fnScope === (enclosingFunctionUnit(decl) ?? source),
          });
        }
      } else if (tUnwrapped && (ts.isNewExpression(tUnwrapped) || ts.isCallExpression(tUnwrapped))) {
        targetClasses = inferExprClasses(tUnwrapped, varClasses, resolveName, resolveIdentifierInfo, classesForIdent);
      }
      if (targetClasses.length > 0) {
        for (const cls of targetClasses) {
          recordInstanceProp(`${cls}.${prop}`, tag, !fnCond);
          addCallSite(`setter:${cls}.${prop}`, [rhs]);
        }
      } else {
        recordInstanceProp(`*.${prop}`, tag, !fnCond);
        addCallSite(`setter:*.${prop}`, [rhs]);
      }
    };
    const noteMethodCall = (prop, expr, args) => {
      methodCalls.add(prop);
      const recv = unwrapCtorExpr(expr.expression);
      const classes = new Set();
      if (recv && ts.isIdentifier(recv)) {
        for (const cls of classesForIdent(recv)) classes.add(cls);
      } else if (recv && (ts.isCallExpression(recv) || ts.isNewExpression(recv))) {
        for (const cls of inferExprClasses(recv, varClasses, resolveName, resolveIdentifierInfo, classesForIdent)) {
          classes.add(cls);
        }
      }
      if (classes.size > 0) {
        for (const cls of classes) {
          named.add(cls);
          constructed.add(cls);
          const targets = [cls];
          if (!shimIndex?.shimMethodKeys?.has(`${cls}.${prop}`) && shimIndex?.classParents) {
            let cur = cls;
            const seen = new Set([cls]);
            while (shimIndex.classParents.has(cur)) {
              const parent = shimIndex.classParents.get(cur);
              if (!parent || seen.has(parent)) break;
              seen.add(parent);
              targets.push(parent);
              if (shimIndex.shimMethodKeys?.has(`${parent}.${prop}`)) break;
              cur = parent;
            }
          }
          for (const targetCls of targets) {
            classMethodCalls.add(`${targetCls}.${prop}`);
            if (!isManifest) {
              recordCallArgs(`method:${targetCls}.${prop}`, args, resolveConstObjDecl);
              addCallSite(`method:${targetCls}.${prop}`, args);
            }
          }
        }
      } else {
        unknownMethodCalls.add(prop);
        if (!isManifest) {
          recordCallArgs(`method:*.${prop}`, args, resolveConstObjDecl);
          addCallSite(`method:*.${prop}`, args);
        }
      }
    };
    const visit = (node) => {
      if (ts.isImportDeclaration(node) || ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
      if (ts.isClassLike(node) && node.name) {
        const clsName = node.name.text;
        for (const clause of node.heritageClauses ?? []) {
          if (clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types.length > 0) {
            const ext = clause.types[0].expression;
            let baseName;
            if (ts.isIdentifier(ext)) {
              const info = resolveIdentifierInfo(ext.text, ext);
              if (!info.shadowed) baseName = info.name;
            } else if (ts.isPropertyAccessExpression(ext) && ts.isIdentifier(ext.name)) {
              baseName = ext.name.text;
            }
            if (baseName) classBase.set(clsName, baseName);
          }
        }
        if (node.members.some(ts.isConstructorDeclaration)) hasOwnCtor.add(clsName);
      }
      if (ts.isIdentifier(node)) {
        const info = resolveIdentifierInfo(node.text, node);
        if (!info.shadowed) {
          if (info.kind !== "alias") named.add(node.text);
          named.add(info.name);
        }
      } else if (ts.isNewExpression(node)) {
        let clsName;
        if (ts.isIdentifier(node.expression)) {
          const info = resolveIdentifierInfo(node.expression.text, node.expression);
          if (!info.shadowed) clsName = info.name;
        } else if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
          clsName = node.expression.name.text;
        }
        if (clsName) {
          constructed.add(clsName);
          if (!isManifest) {
            recordCallArgs(`ctor:${clsName}`, node.arguments ?? [], resolveConstObjDecl);
            addCallSite(`ctor:${clsName}`, node.arguments ?? []);
          }
        }
      } else if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.SuperKeyword) {
          const sub = enclosingClassLikeName(node);
          const base = sub ? classBase.get(sub) : undefined;
          if (base) {
            constructed.add(base);
            if (!isManifest) {
              recordCallArgs(`ctor:${base}`, node.arguments ?? [], resolveConstObjDecl);
              addCallSite(`ctor:${base}`, node.arguments ?? []);
            }
          }
        } else if (ts.isIdentifier(node.expression)) {
          const info = resolveIdentifierInfo(node.expression.text, node.expression);
          if (!info.shadowed) {
            const resolvedFn = info.name;
            const localName = node.expression.text;
            if (info.kind === "import") bareCalls.add(localName);
            bareCalls.add(resolvedFn);
            if (!isManifest) {
              if (info.kind === "import") {
                recordCallArgs(`fn:${localName}`, node.arguments, resolveConstObjDecl);
                addCallSite(`fn:${localName}`, node.arguments);
              }
              if (resolvedFn !== localName || info.kind !== "import") {
                recordCallArgs(`fn:${resolvedFn}`, node.arguments, resolveConstObjDecl);
                addCallSite(`fn:${resolvedFn}`, node.arguments);
              }
            }
          }
        } else if (ts.isPropertyAccessExpression(node.expression)) {
          const prop = memberNameText(node.expression.name);
          if (prop) {
            const nsExpr = node.expression.expression;
            if (
              !isManifest &&
              ts.isIdentifier(nsExpr) &&
              nsExpr.text === "Object" &&
              prop === "assign" &&
              node.arguments.length >= 1
            ) {
              const target = unwrapCtorExpr(node.arguments[0]);
              const tDecl = target && ts.isIdentifier(target) ? resolveDeclNode(target.text, target) : undefined;
              for (const srcArg of node.arguments.slice(1)) {
                const src = unwrapCtorExpr(srcArg);
                if (src && ts.isObjectLiteralExpression(src) && !src.properties.some(ts.isSpreadAssignment)) {
                  for (const p of src.properties) {
                    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
                      notePropAssignment(node.arguments[0], p.name.text, p.initializer, node);
                    } else if (tDecl && ts.isVariableDeclaration(tDecl)) {
                      varDynamicMutations.add(tDecl);
                    }
                  }
                } else if (tDecl && ts.isVariableDeclaration(tDecl)) {
                  varDynamicMutations.add(tDecl);
                }
              }
            }
            if (ts.isIdentifier(nsExpr) && namespaces.has(nsExpr.text)) {
              const nsInfo = resolveIdentifierInfo(nsExpr.text, nsExpr);
              if (!nsInfo.shadowed) {
                nsCalls.add(prop);
                if (!isManifest) addCallSite(`fn:${prop}`, node.arguments);
              }
            }
            noteMethodCall(prop, node.expression, node.arguments);
          }
        } else if (
          ts.isElementAccessExpression(node.expression) &&
          ts.isStringLiteralLike(node.expression.argumentExpression)
        ) {
          const prop = node.expression.argumentExpression.text;
          const nsExpr = node.expression.expression;
          if (ts.isIdentifier(nsExpr) && namespaces.has(nsExpr.text)) {
            const nsInfo = resolveIdentifierInfo(nsExpr.text, nsExpr);
            if (!nsInfo.shadowed) {
              nsCalls.add(prop);
              if (!isManifest) addCallSite(`fn:${prop}`, node.arguments);
            }
          }
          noteMethodCall(prop, node.expression, node.arguments);
        }
        for (const arg of node.arguments) {
          if (ts.isIdentifier(arg) && aliases.has(arg.text)) {
            const argInfo = resolveIdentifierInfo(arg.text, arg);
            if (!argInfo.shadowed) {
              bareCalls.add(argInfo.name);
              bareCallbackRefs.add(argInfo.name);
            }
          }
        }
      } else if (ts.isParameter(node) && node.type && ts.isIdentifier(node.name)) {
        const classes = typeNodeClassNames(node.type);
        if (classes.length) {
          let declSet = varClassesByDecl.get(node);
          if (!declSet) {
            declSet = new Set();
            varClassesByDecl.set(node, declSet);
          }
          for (const cls of classes) declSet.add(cls);
        }
      } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
        const initClasses = node.initializer
          ? inferExprClasses(node.initializer, varClasses, resolveName, resolveIdentifierInfo, classesForIdent)
          : [];
        const typeClasses = node.type ? typeNodeClassNames(node.type) : [];
        const classes = [...new Set([...initClasses, ...typeClasses])];
        if (classes.length) {
          let declSet = varClassesByDecl.get(node);
          if (!declSet) {
            declSet = new Set();
            varClassesByDecl.set(node, declSet);
          }
          let set = varClasses.get(node.name.text);
          if (!set) {
            set = new Set();
            varClasses.set(node.name.text, set);
          }
          for (const cls of classes) {
            declSet.add(cls);
            set.add(cls);
          }
        }
      } else if (ts.isObjectLiteralExpression(node)) {
        if (!isManifest) {
          for (const p of node.properties) {
            if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
              noteOptionValue(p.name.text, literalOrConstTag(p.initializer));
            } else if (ts.isShorthandPropertyAssignment(p)) {
              noteOptionValue(p.name.text, "dynamic");
            }
          }
        }
      } else if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken
      ) {
        if (ts.isPropertyAccessExpression(node.left) && ts.isIdentifier(node.left.name)) {
          notePropAssignment(node.left.expression, node.left.name.text, node.right, node);
        } else if (ts.isElementAccessExpression(node.left)) {
          if (ts.isStringLiteralLike(node.left.argumentExpression)) {
            notePropAssignment(node.left.expression, node.left.argumentExpression.text, node.right, node);
          } else {
            const target = unwrapCtorExpr(node.left.expression);
            const tDecl = target && ts.isIdentifier(target) ? resolveDeclNode(target.text, target) : undefined;
            if (tDecl && ts.isVariableDeclaration(tDecl)) varDynamicMutations.add(tDecl);
          }
        } else if (ts.isIdentifier(node.left)) {
          const classes = inferExprClasses(node.right, varClasses, resolveName, resolveIdentifierInfo, classesForIdent);
          const decl = resolveDeclNode(node.left.text, node.left);
          if (classes.length) {
            if (decl) {
              let declSet = varClassesByDecl.get(decl);
              if (!declSet) {
                declSet = new Set();
                varClassesByDecl.set(decl, declSet);
              }
              for (const cls of classes) declSet.add(cls);
            }
            let set = varClasses.get(node.left.text);
            if (!set) {
              set = new Set();
              varClasses.set(node.left.text, set);
            }
            for (const cls of classes) set.add(cls);
          }
        }
      } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
        readProps.add(node.name.text);
        const isDirectCallee = Boolean(
          (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent)) && node.parent.expression === node,
        );
        if (!isDirectCallee) nonCallPropReads.add(node.name.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  if (shimIndex?.moduleEntities) {
    const normPath = (p) => p.replace(/\\/gu, "/").replace(/\.(?:[cm]?[jt]sx?)$/u, "");
    const shimFiles = [...shimIndex.moduleEntities.keys()];
    for (const imp of importedModules) {
      const spec = imp.spec;
      const specNorm = normPath(spec);
      const matched = new Set();
      if (spec.startsWith(".")) {
        const resolved = normPath(join(dirname(imp.gameFile ?? ""), spec));
        for (const file of shimFiles) {
          const fNorm = normPath(file);
          if (fNorm === resolved || fNorm.endsWith(`/${resolved}`) || resolved.endsWith(`/${fNorm}`)) matched.add(file);
        }
      }
      if (!matched.size) {
        for (const file of shimFiles) {
          const fNorm = normPath(file);
          if (fNorm === specNorm || fNorm.endsWith(`/${specNorm}`)) matched.add(file);
        }
      }
      if (!matched.size) {
        const base = specNorm.split("/").pop();
        if (base) {
          for (const file of shimFiles) {
            if (normPath(file).split("/").pop() === base) matched.add(file);
          }
        }
      }
      if (!matched.size && imp.names?.length) {
        const names = new Set(imp.names);
        for (const file of shimFiles) {
          const syms = shimIndex.fileSymbols?.get(file);
          if (syms && [...names].some((name) => syms.has(name))) matched.add(file);
        }
      }
      for (const file of matched) {
        const entity = shimIndex.moduleEntities.get(file);
        if (entity) moduleInitIds.add(entity.id);
      }
    }
  }

  if (shimIndex?.classParents) {
    const stack = [...named, ...constructed];
    const seen = new Set();
    while (stack.length > 0) {
      const cls = stack.pop();
      if (!cls || seen.has(cls)) continue;
      seen.add(cls);
      const parent = shimIndex.classParents.get(cls);
      if (!parent) continue;
      if (!named.has(parent)) {
        named.add(parent);
        stack.push(parent);
      } else if (!seen.has(parent)) {
        stack.push(parent);
      }
      if (constructed.has(cls) && !constructed.has(parent)) {
        constructed.add(parent);
        stack.push(parent);
      }
    }
  }

  // Forward inherited `new Sub(...)` calls to superclass constructors when Sub omits its own ctor.
  for (const sub of classBase.keys()) {
    if (!constructed.has(sub) || hasOwnCtor.has(sub)) continue;
    const subSites = callSites.get(`ctor:${sub}`) ?? [];
    const seenCls = new Set([sub]);
    let cur = sub;
    while (!hasOwnCtor.has(cur) && classBase.has(cur)) {
      const base = classBase.get(cur);
      if (seenCls.has(base)) break;
      seenCls.add(base);
      constructed.add(base);
      for (const site of subSites) {
        recordCallArgs(`ctor:${base}`, site);
        addCallSite(`ctor:${base}`, site);
      }
      cur = base;
    }
  }

  const contextAliases = {
    KitContext: ["ctx", "context", "KitContext"],
    KitRenderer: ["renderer", "KitRenderer"],
    RawRenderer: ["renderer", "RawRenderer"],
  };
  const hasNamed = (name) => named.has(name) || (contextAliases[name]?.some((a) => named.has(a)) ?? false);

  return {
    named,
    bareCalls,
    bareCallbackRefs,
    methodCalls,
    classMethodCalls,
    unknownMethodCalls,
    nsCalls,
    constructed,
    optionKeys,
    optionValues,
    callArgLiterals,
    callSites,
    fileAliases,
    assignedProps,
    readProps,
    nonCallPropReads,
    moduleInitIds,
    varMutations,
    varDynamicMutations,
    instancePropValues,
    hasNamed,
    hasOptionKey: (k) => optionKeys.has(k),
  };
}

