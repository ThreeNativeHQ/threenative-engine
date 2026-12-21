// Runtime reachability and guard analysis for Scriptw census (`runtimeHoles`).
import ts from "typescript";
import {
  SHIM_HOLE_CODE,
  SHIM_HOLE_SCAN_RE,
  buildGameIndex,
  buildShimIndex,
  collectGuardChain,
  constDeclMatchesName,
  enclosingClassLikeName,
  enclosingFunctionUnit,
  exactLiteralTag,
  findStaticContainerBinding,
  isIIFE,
  isStaticBoolOrUndefinedLiteral,
  local,
  memberNameText,
  newExprClassName,
  parseTs,
  patternBindsName,
  tagToResolved,
  tagTruthiness,
  typeNodeClassNames,
  unwrapCtorExpr,
} from "./census-runtime-index.mjs";

export { local, parseTs, SHIM_HOLE_CODE, SHIM_HOLE_SCAN_RE };

/** Reachable runtime, skipped-stage, and unsupported-path faults in staged/external shims. */
export function runtimeHoles(files, gameInput) {
  const gameFiles =
    typeof gameInput === "string"
      ? [{ file: "game.ts", text: gameInput }]
      : Array.isArray(gameInput)
        ? gameInput
        : [];
  const shimIndex = buildShimIndex(files);
  const gameIndex = buildGameIndex(gameFiles, shimIndex);
  const seen = new Set();
  const holes = [];
  for (const fault of shimIndex.faults) {
    const ownerLabel = fault.entity.label;
    const key = `${fault.code}\u0000${ownerLabel}\u0000${fault.tag}`;
    if (seen.has(key)) continue;
    const reach = evaluateFaultReachability(fault, shimIndex, gameIndex);
    if (!reach) continue;
    seen.add(key);
    const detail = fault.tag && fault.tag !== ownerLabel ? `${ownerLabel}: ${fault.tag}` : ownerLabel;
    const hole = { stage: "runtime", code: fault.code, where: `${local(fault.file)}:${fault.line}`, detail };
    holes.push(reach === "conditional" ? { ...hole, conditional: true } : hole);
  }
  return holes;
}

function isAncestor(ancestor, node) {
  for (let at = node; at; at = at.parent) if (at === ancestor) return true;
  return false;
}

function findLexicalVar(name, fromNode, stopAtFn = undefined) {
  const findBinding = (pattern) => {
    if (!ts.isObjectBindingPattern(pattern)) return undefined;
    for (const el of pattern.elements) {
      if (ts.isIdentifier(el.name) && el.name.text === name) {
        return el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
      }
    }
    return undefined;
  };
  let crossFn = false;
  let child = fromNode;
  for (let at = fromNode?.parent; at; child = at, at = at.parent) {
    if (
      ts.isBlock(at) ||
      ts.isModuleBlock(at) ||
      ts.isSourceFile(at) ||
      ts.isCaseClause(at) ||
      ts.isDefaultClause(at)
    ) {
      let fnDecl;
      for (const st of at.statements ?? []) {
        if (ts.isFunctionDeclaration(st) && st.name && st.name.text === name) {
          fnDecl ??= st;
          continue;
        }
        if (ts.isClassDeclaration(st) && st.name && st.name.text === name) {
          return { kind: "shadow" };
        }
        if (ts.isImportDeclaration(st) && st.importClause) {
          const clause = st.importClause;
          if (!clause.isTypeOnly) {
            if (clause.name && clause.name.text === name) return { kind: "shadow" };
            const nb = clause.namedBindings;
            if (nb && ts.isNamespaceImport(nb) && nb.name.text === name) return { kind: "shadow" };
            if (nb && ts.isNamedImports(nb) && nb.elements.some((el) => !el.isTypeOnly && el.name.text === name)) {
              return { kind: "shadow" };
            }
          }
          continue;
        }
        if (ts.isVariableStatement(st)) {
          const flags = st.declarationList.flags;
          const isConst = (flags & ts.NodeFlags.Const) !== 0;
          const isBlockScoped = (flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== 0;
          for (const decl of st.declarationList.declarations) {
            const matchedIdent = ts.isIdentifier(decl.name) && decl.name.text === name;
            const destructProp = matchedIdent ? undefined : findBinding(decl.name);
            if (!matchedIdent && !destructProp) continue;
            if (fromNode === decl || (decl.initializer && isAncestor(decl.initializer, fromNode))) {
              continue;
            }
            const isAfter = st.getStart() > fromNode.getStart();
            if (isAfter) {
              if (!crossFn) return { kind: "shadow" };
              if (!isConst || !decl.initializer) return { kind: "shadow" };
            } else if (!crossFn && isBlockScoped === false && !decl.initializer) {
              return { kind: "shadow" };
            }
            if (matchedIdent) return { kind: "decl", decl, isConst };
            return { kind: "destructured", prop: destructProp, init: decl.initializer, isConst };
          }
        }
      }
      if (fnDecl) return { kind: "fn", fn: fnDecl };
    } else if (ts.isCatchClause(at)) {
      if (at.variableDeclaration && patternBindsName(at.variableDeclaration.name, name)) {
        return { kind: "shadow" };
      }
    } else if (ts.isForStatement(at) || ts.isForInStatement(at) || ts.isForOfStatement(at)) {
      const init = at.initializer;
      if (init && ts.isVariableDeclarationList(init)) {
        const isConst = (init.flags & ts.NodeFlags.Const) !== 0;
        for (const decl of init.declarations) {
          if (fromNode === decl || (decl.initializer && isAncestor(decl.initializer, fromNode))) continue;
          if (ts.isIdentifier(decl.name) && decl.name.text === name) return { kind: "decl", decl, isConst };
          const prop = findBinding(decl.name);
          if (prop) return { kind: "destructured", prop, init: decl.initializer, isConst };
        }
      }
    } else if (ts.isFunctionLike(at)) {
      for (let idx = 0; idx < (at.parameters?.length ?? 0); idx++) {
        const p = at.parameters[idx];
        if (ts.isIdentifier(p.name) && p.name.text === name) return { kind: "param", name, index: idx };
        const prop = findBinding(p.name);
        if (prop) return { kind: "destructured", prop, paramIndex: idx };
      }
      if ((ts.isFunctionDeclaration(at) || ts.isFunctionExpression(at)) && at.name && at.name.text === name) {
        return { kind: "shadow" };
      }
      if (at.body && ts.isBlock(at.body)) {
        let hasNestedVar = false;
        const scanVar = (n) => {
          if (hasNestedVar) return;
          if (n !== at.body && ts.isFunctionLike(n)) return;
          if (
            n !== at.body &&
            ts.isVariableDeclarationList(n) &&
            (n.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0
          ) {
            for (const d of n.declarations) {
              if (constDeclMatchesName(d, name)) {
                hasNestedVar = true;
                return;
              }
            }
          }
          ts.forEachChild(n, scanVar);
        };
        scanVar(at.body);
        if (hasNestedVar) return { kind: "shadow" };
      }
      crossFn = true;
    }
    if (at === stopAtFn) break;
  }
  return undefined;
}

function resolveVarDecl(name, fromNode, stopAtFn) {
  const res = findLexicalVar(name, fromNode, stopAtFn);
  if (!res || res.kind === "shadow" || res.kind === "fn") return undefined;
  return res;
}

function resolveConstVarDecl(name, fromNode, stopAtFn = undefined) {
  const res = findLexicalVar(name, fromNode, stopAtFn);
  if (res?.kind === "decl" && res.isConst && res.decl.initializer) return res.decl;
  return undefined;
}

function resolveLocalFnDecl(name, fromNode) {
  const res = findLexicalVar(name, fromNode, undefined);
  return res?.kind === "fn" ? res.fn : undefined;
}

const DERIVING_METHODS = new Set([
  "at",
  "find",
  "findLast",
  "filter",
  "slice",
  "map",
  "flat",
  "flatMap",
  "concat",
  "toSorted",
  "toReversed",
  "trim",
  "toLowerCase",
  "toUpperCase",
  "split",
]);

function traceOptionProp(node, fromNode, stopAtFn, depth = 0) {
  if (!node || depth > 5) return undefined;
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) {
    return traceOptionProp(node.expression, fromNode, stopAtFn, depth + 1);
  }
  if (ts.isElementAccessExpression(node)) {
    const opt = traceOptionProp(node.expression, fromNode, stopAtFn, depth + 1);
    return opt ? { ...opt, derived: true } : undefined;
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
    if (DERIVING_METHODS.has(node.expression.name.text)) {
      const opt = traceOptionProp(node.expression.expression, fromNode, stopAtFn, depth + 1);
      return opt ? { ...opt, derived: true } : undefined;
    }
    if (node.arguments.length === 0) {
      const parentOpt = traceOptionProp(node.expression, fromNode, stopAtFn, depth + 1);
      if (parentOpt) return { ...parentOpt, derived: true };
    }
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
    const opt = traceOptionProp(node.left, fromNode, stopAtFn, depth + 1);
    if (!opt) return undefined;
    const rawDef = exactLiteralTag(node.right);
    const mergedDef =
      opt.defaultVal &&
      opt.defaultVal !== "dynamic" &&
      opt.defaultVal !== "nil:undef" &&
      opt.defaultVal !== "nil:null"
        ? opt.defaultVal
        : rawDef;
    const defaultEmptyArray = ts.isArrayLiteralExpression(node.right) && node.right.elements.length === 0;
    return { ...opt, defaultVal: mergedDef, defaultEmptyArray: opt.defaultEmptyArray || defaultEmptyArray };
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
    const prop = node.name.text;
    const root = node.expression;
    if (root.kind === ts.SyntaxKind.ThisKeyword) return { prop };
    if (ts.isPropertyAccessExpression(root) && root.expression.kind === ts.SyntaxKind.ThisKeyword) {
      if (prop === "length") return { prop: root.name.text, derived: true };
      return { prop };
    }
    if (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root) || ts.isCallExpression(root)) {
      const parentOpt = traceOptionProp(root, fromNode, stopAtFn, depth + 1);
      if (parentOpt) return { ...parentOpt, derived: true };
    }
    if (ts.isIdentifier(root)) {
      const resolved = resolveVarDecl(root.text, fromNode, stopAtFn);
      if (!resolved) return { prop };
      if (resolved.kind === "param") return { prop, paramIndex: resolved.index };
      if (resolved.kind === "destructured") return { prop: resolved.prop, derived: true, paramIndex: resolved.paramIndex };
      if (resolved.kind === "decl" && resolved.decl.initializer) {
        const init = resolved.decl.initializer;
        if (ts.isIdentifier(init)) {
          const initRes = resolveVarDecl(init.text, resolved.decl, stopAtFn);
          if (!initRes) return { prop };
          if (initRes.kind === "param") return { prop, paramIndex: initRes.index };
          const parentOpt = traceOptionProp(init, resolved.decl, stopAtFn, depth + 1);
          if (parentOpt) return { ...parentOpt, derived: true };
          return { prop };
        }
        if (ts.isPropertyAccessExpression(init) && init.expression.kind === ts.SyntaxKind.ThisKeyword) {
          return { prop };
        }
        const parentOpt = traceOptionProp(init, resolved.decl, stopAtFn, depth + 1);
        if (parentOpt) return { ...parentOpt, derived: true };
      }
    }
  }
  if (ts.isIdentifier(node)) {
    const resolved = resolveVarDecl(node.text, fromNode, stopAtFn);
    if (resolved?.kind === "destructured") return { prop: resolved.prop, paramIndex: resolved.paramIndex };
    if (resolved?.kind === "decl" && resolved.decl.initializer) {
      return traceOptionProp(resolved.decl.initializer, resolved.decl, stopAtFn, depth + 1);
    }
  }
  return undefined;
}

function optionLookup(opt, gameIndex, entityScope) {
  const scopedMap = opt.paramIndex !== undefined ? entityScope?.[opt.paramIndex] : undefined;
  if (scopedMap instanceof Map) {
    return {
      hasKey: (p) => scopedMap.has(p),
      getVals: (p) => scopedMap.get(p),
    };
  }
  return {
    hasKey: (p) => gameIndex.hasOptionKey(p),
    getVals: (p) => gameIndex.optionValues.get(p),
  };
}

const combineAnd = (a, b) => {
  if (a === "unreachable" || b === "unreachable") return "unreachable";
  if (a === "true" && b === "true") return "true";
  return "conditional";
};

const combineOr = (a, b) => {
  if (a === "true" || b === "true") return "true";
  if (a === "unreachable" && b === "unreachable") return "unreachable";
  return "conditional";
};

function arrayGuardState(arrayName, stopAtFn, gameIndex, paramBindings, entityScope) {
  if (!stopAtFn) return "conditional";
  let sawPush = false;
  let allPushesUnreachable = true;
  let init;
  const scan = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === arrayName && n.initializer && !init) {
      init = n.initializer;
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ts.isIdentifier(n.expression.expression) &&
      n.expression.expression.text === arrayName &&
      n.expression.name.text === "push"
    ) {
      sawPush = true;
      const pushRes = evaluateGuardChain(collectGuardChain(n, stopAtFn), stopAtFn, gameIndex, paramBindings, entityScope);
      if (pushRes !== "unreachable") allPushesUnreachable = false;
    }
    if (n !== stopAtFn && ts.isFunctionLike(n) && !isIIFE(n)) return;
    ts.forEachChild(n, scan);
  };
  scan(stopAtFn.body ?? stopAtFn);
  if (sawPush && allPushesUnreachable && !init) return "unreachable";
  if (init) {
    let base = init;
    while (
      ts.isCallExpression(base) &&
      ts.isPropertyAccessExpression(base.expression) &&
      base.expression.name.text === "filter"
    ) {
      base = base.expression.expression;
    }
    if (ts.isArrayLiteralExpression(base)) {
      if (base.elements.length === 0) return sawPush && allPushesUnreachable ? "unreachable" : "conditional";
      let allElementsEmpty = true;
      for (const el of base.elements) {
        if (ts.isConditionalExpression(el)) {
          const falseEmpty = ["falsy", "nil"].includes(isStaticBoolOrUndefinedLiteral(el.whenFalse));
          if (!falseEmpty || evaluateExprGuard(el.condition, false, el, stopAtFn, gameIndex, 0, paramBindings, entityScope) !== "unreachable") {
            allElementsEmpty = false;
            break;
          }
        } else {
          allElementsEmpty = false;
          break;
        }
      }
      if (allElementsEmpty && (!sawPush || allPushesUnreachable)) return "unreachable";
    }
  }
  return "conditional";
}

const SYNTHETIC_NIL = Object.freeze({ __syntheticNil: true });

function truthyStateOf(res) {
  if (!res) return "dynamic";
  if (res.kind === "str") return res.val.length > 0 ? "truthy" : "falsy";
  if (res.kind === "num") return res.val !== 0 && !Number.isNaN(res.val) ? "truthy" : "falsy";
  if (res.kind === "bool") return res.val ? "truthy" : "falsy";
  if (res.kind === "nil") return "falsy";
  if (res.kind === "obj" || res.kind === "fn") return "truthy";
  return "dynamic";
}

function exactTagFromResolved(res) {
  if (!res) return "dynamic";
  if (res.kind === "bool") return res.val ? "bool:true" : "bool:false";
  if (res.kind === "str") return `str:${res.val}`;
  if (res.kind === "num") return `num:${res.val}`;
  if (res.kind === "nil") return res.exact === "null" ? "nil:null" : "nil:undef";
  return "dynamic";
}

function tagEq(a, b, strict) {
  if (!a || !b || a === "dynamic" || b === "dynamic") return undefined;
  if (a === b) return true;
  if (a.startsWith("nil:") && b.startsWith("nil:")) return !strict;
  if (!strict) {
    const aNum = a.startsWith("num:");
    const bNum = b.startsWith("num:");
    const aStr = a.startsWith("str:");
    const bStr = b.startsWith("str:");
    if ((aNum && bStr) || (aStr && bNum) || a.startsWith("bool:") || b.startsWith("bool:")) {
      return undefined;
    }
  }
  return false;
}

function eqStateOf(l, r, strict) {
  if (!l || !r || l.kind === "dynamic" || r.kind === "dynamic") return undefined;
  if (l.kind === "nil") {
    if (r.kind !== "nil") return false;
    if (!strict) return true;
    return l.exact && r.exact ? l.exact === r.exact : undefined;
  }
  if (r.kind === "nil") return false;
  if (l.kind === r.kind && (l.kind === "str" || l.kind === "num" || l.kind === "bool")) {
    return l.val === r.val;
  }
  if (strict && l.kind !== r.kind && l.kind !== "nonnil" && r.kind !== "nonnil") return false;
  return undefined;
}

function isKnownShimClass(name, shimIndex) {
  if (!shimIndex || !name) return false;
  if (shimIndex.classNames?.has(name)) return true;
  if (shimIndex.classParents?.has(name)) return true;
  const nonNullish = shimIndex.nonNullishFns;
  if (nonNullish) {
    const prefix = `method:${name}.`;
    for (const key of nonNullish) if (key.startsWith(prefix)) return true;
  }
  return false;
}

function resolveReceiverClass(node, contextNode, stopFn, paramEnv, shimIndex, gameIndex, depth = 0) {
  if (!node || depth > 5) return undefined;
  const cur = unwrapCtorExpr(node);
  if (!cur) return undefined;
  if (cur.kind === ts.SyntaxKind.ThisKeyword) {
    return enclosingClassLikeName(contextNode ?? cur);
  }
  if (ts.isNewExpression(cur)) return newExprClassName(cur);
  if (ts.isIdentifier(cur)) {
    const stopAtFn = stopFn ?? paramEnv?.fn ?? enclosingFunctionUnit(contextNode ?? cur);
    const resolved = resolveVarDecl(cur.text, contextNode ?? cur, stopAtFn);
    if (resolved) {
      if (resolved.kind === "param") {
        const param = stopAtFn?.parameters?.[resolved.index];
        const cls = param?.type ? typeNodeClassNames(param.type)[0] : undefined;
        if (cls) return cls;
      } else if (resolved.kind === "decl") {
        const decl = resolved.decl;
        if (decl.type) {
          const cls = typeNodeClassNames(decl.type)[0];
          if (cls) return cls;
        }
        if (decl.initializer) {
          const initCls = resolveReceiverClass(decl.initializer, decl, stopAtFn, paramEnv, shimIndex, gameIndex, depth + 1);
          if (initCls) return initCls;
        }
        return undefined;
      }
    }
    if (paramEnv?.map?.has(cur.text)) {
      const bound = paramEnv.map.get(cur.text);
      if (bound?.node) {
        const boundCls = resolveReceiverClass(
          bound.node,
          bound.node,
          bound.env?.fn,
          bound.env,
          shimIndex,
          gameIndex,
          depth + 1,
        );
        if (boundCls) return boundCls;
      }
    }
    if (resolved) return undefined;
    const container = findStaticContainerBinding(cur.text, contextNode ?? cur);
    if (container?.kind === "class") return cur.text;
    if (isKnownShimClass(cur.text, shimIndex)) return cur.text;
    return undefined;
  }
  if (ts.isCallExpression(cur)) {
    const returnClasses = shimIndex?.returnClasses;
    if (!returnClasses) return undefined;
    const findClass = (keys) => {
      for (const key of keys) {
        const set = returnClasses.get(key);
        if (set && set.size > 0) return [...set][0];
      }
      return undefined;
    };
    const callee = unwrapCtorExpr(cur.expression);
    if (ts.isIdentifier(callee)) {
      const keys = [`fn:${callee.text}`, `method:*.${callee.text}`];
      const sf = cur.getSourceFile?.();
      const aliased = sf && gameIndex?.fileAliases?.get(sf)?.get(callee.text);
      if (aliased) keys.push(`fn:${aliased}`, `method:*.${aliased}`);
      return findClass(keys);
    }
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.name)) {
      const method = callee.name.text;
      const recvCls = resolveReceiverClass(
        callee.expression,
        contextNode ?? cur,
        stopFn,
        paramEnv,
        shimIndex,
        gameIndex,
        depth + 1,
      );
      const keys = recvCls ? [`method:${recvCls}.${method}`] : [];
      keys.push(`method:*.${method}`, `fn:${method}`);
      return findClass(keys);
    }
  }
  return undefined;
}

function isNonNullishMethod(cls, method, shimIndex) {
  const set = shimIndex?.nonNullishFns;
  if (!set) return false;
  let cur = cls;
  const seen = new Set();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    if (set.has(`method:${cur}.${method}`)) return true;
    cur = shimIndex.classParents?.get(cur);
  }
  return false;
}

function hasArrayMutation(varDecl, refNode) {
  if (!varDecl || !ts.isIdentifier(varDecl.name)) return false;
  const name = varDecl.name.text;
  const scope = enclosingFunctionUnit(varDecl) ?? refNode.getSourceFile?.();
  if (!scope) return false;
  const mutMethods = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);
  let mutated = false;
  const scan = (n) => {
    if (mutated) return;
    if (n !== scope && ts.isFunctionLike(n)) return;
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ts.isIdentifier(n.expression.expression) &&
      n.expression.expression.text === name &&
      mutMethods.has(n.expression.name.text)
    ) {
      mutated = true;
      return;
    }
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isElementAccessExpression(n.left) &&
      ts.isIdentifier(n.left.expression) &&
      n.left.expression.text === name
    ) {
      mutated = true;
      return;
    }
    ts.forEachChild(n, scan);
  };
  scan(scope.body ?? scope);
  return mutated;
}

function singleReturnExpr(fnNode) {
  if (!fnNode?.body) return undefined;
  if (!ts.isBlock(fnNode.body)) return fnNode.body;
  const returns = [];
  let branching = false;
  const scan = (n, insideBranch) => {
    if (n !== fnNode.body && ts.isFunctionLike(n)) return;
    if (ts.isReturnStatement(n)) {
      returns.push(n);
      if (insideBranch) branching = true;
      return;
    }
    const nextBranch =
      insideBranch ||
      ts.isIfStatement(n) ||
      ts.isSwitchStatement(n) ||
      ts.isForStatement(n) ||
      ts.isForInStatement(n) ||
      ts.isForOfStatement(n) ||
      ts.isWhileStatement(n) ||
      ts.isDoStatement(n) ||
      ts.isTryStatement(n);
    ts.forEachChild(n, (c) => scan(c, nextBranch));
  };
  scan(fnNode.body, false);
  return !branching && returns.length === 1 ? returns[0].expression : undefined;
}

function resolveValue(node, paramEnv, shimIndex, gameIndex, depth = 0) {
  if (!node || depth > 20) return { kind: "dynamic" };
  if (node === SYNTHETIC_NIL) return { kind: "nil", exact: "undef", bound: true };
  let cur = node;
  while (cur && (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isNonNullExpression(cur))) {
    cur = cur.expression;
  }
  if (!cur) return { kind: "dynamic" };
  const K = ts.SyntaxKind;
  if (cur.kind === K.TrueKeyword) return { kind: "bool", val: true };
  if (cur.kind === K.FalseKeyword) return { kind: "bool", val: false };
  if (cur.kind === K.NullKeyword) return { kind: "nil", exact: "null" };
  if (ts.isStringLiteralLike(cur)) return { kind: "str", val: cur.text };
  if (ts.isNumericLiteral(cur)) return { kind: "num", val: Number(cur.text) };
  if (ts.isPrefixUnaryExpression(cur) && (cur.operator === K.MinusToken || cur.operator === K.PlusToken)) {
    const inner = resolveValue(cur.operand, paramEnv, shimIndex, gameIndex, depth + 1);
    if (inner.kind === "num") return { kind: "num", val: cur.operator === K.MinusToken ? -inner.val : inner.val };
  }
  if (ts.isObjectLiteralExpression(cur) || ts.isArrayLiteralExpression(cur)) {
    return { kind: "obj", node: cur, env: paramEnv };
  }
  if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) {
    return { kind: "fn", node: cur, env: paramEnv };
  }
  if (ts.isNewExpression(cur)) return { kind: "obj", node: cur, env: paramEnv };
  if (ts.isBinaryExpression(cur) && cur.operatorToken.kind === K.QuestionQuestionToken) {
    const left = resolveValue(cur.left, paramEnv, shimIndex, gameIndex, depth + 1);
    if (left.kind === "nil") return resolveValue(cur.right, paramEnv, shimIndex, gameIndex, depth + 1);
    if (left.kind !== "dynamic") return left;
    return { kind: "dynamic" };
  }
  if (ts.isIdentifier(cur)) {
    for (let env = paramEnv; env; env = env.parent) {
      if (env.map?.has(cur.text) && (!env.fn || isAncestor(env.fn, cur))) {
        const bound = env.map.get(cur.text);
        const inner = resolveValue(bound.node, bound.env, shimIndex, gameIndex, depth + 1);
        return { ...inner, bound: true };
      }
    }
    if (cur.text === "undefined") return { kind: "nil", exact: "undef" };
    const decl = resolveConstVarDecl(cur.text, cur);
    if (decl?.initializer) {
      const inner = resolveValue(decl.initializer, paramEnv, shimIndex, gameIndex, depth + 1);
      if (inner.kind === "obj") {
        const mutatedArr = ts.isArrayLiteralExpression(inner.node) && hasArrayMutation(decl, cur);
        return mutatedArr ? { kind: "dynamic" } : { ...inner, decl: inner.decl ?? decl, usePos: inner.usePos ?? cur.getStart() };
      }
      return inner;
    }
    return { kind: "dynamic" };
  }
  if (ts.isPropertyAccessExpression(cur) && ts.isIdentifier(cur.name)) {
    const propName = cur.name.text;
    if (cur.expression.kind === K.ThisKeyword) {
      if (paramEnv?.thisProps?.has(propName)) {
        const tp = paramEnv.thisProps.get(propName);
        const inner = resolveValue(tp.node, tp.env, shimIndex, gameIndex, depth + 1);
        return { ...inner, bound: true };
      }
      const cls = enclosingClassLikeName(cur);
      if (cls && !shimIndex?.classFieldFromCtorParam?.has(`${cls}.${propName}`)) {
        const clsEntry = gameIndex?.instancePropValues?.get(`${cls}.${propName}`);
        const starEntry = gameIndex?.instancePropValues?.get(`*.${propName}`);
        const defTag = shimIndex?.classFieldDefaults?.get(`${cls}.${propName}`);
        if (!clsEntry?.tags.has("dynamic") && !starEntry?.tags.has("dynamic")) {
          const tags = new Set([...(clsEntry?.tags ?? []), ...(starEntry?.tags ?? [])]);
          if ((!clsEntry || !clsEntry.hasUncond) && defTag && defTag !== "dynamic") tags.add(defTag);
          if (tags.size === 1) return tagToResolved([...tags][0]);
        }
      }
      return { kind: "dynamic" };
    }
    if (ts.isIdentifier(cur.expression)) {
      const sf = cur.getSourceFile?.();
      const origCls = (sf && gameIndex?.fileAliases?.get(sf)?.get(cur.expression.text)) ?? cur.expression.text;
      const staticInit = shimIndex?.staticConsts?.get(`${origCls}.${propName}`);
      if (staticInit) return resolveValue(staticInit, undefined, shimIndex, gameIndex, depth + 1);
    }
    const base = resolveValue(cur.expression, paramEnv, shimIndex, gameIndex, depth + 1);
    if (base.kind === "nil" && cur.questionDotToken) return { kind: "nil", exact: "undef", bound: true };
    if (base.kind === "obj" && base.node) {
      if (ts.isArrayLiteralExpression(base.node) && propName === "length") {
        if (!base.node.elements.some(ts.isSpreadElement)) {
          return { kind: "num", val: base.node.elements.length, bound: true };
        }
        return { kind: "dynamic" };
      }
      if (ts.isObjectLiteralExpression(base.node)) {
        if (base.decl) {
          const muts = gameIndex?.varMutations?.get(base.decl)?.get(propName);
          if (muts?.length) {
            const relevant = muts.filter((w) => !w.sameFn || w.conditional || base.usePos === undefined || w.pos <= base.usePos);
            if (relevant.length > 0) {
              if (relevant.some((w) => w.conditional || !w.sameFn)) return { kind: "dynamic" };
              const lastWrite = relevant[relevant.length - 1];
              const mutVal = resolveValue(lastWrite.node, base.env, shimIndex, gameIndex, depth + 1);
              return { ...mutVal, bound: true };
            }
          }
        }
        const props = base.node.properties;
        for (let i = props.length - 1; i >= 0; i--) {
          const p = props[i];
          if (ts.isSpreadAssignment(p)) return { kind: "dynamic" };
          if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === propName) {
            const propVal = resolveValue(p.initializer, base.env, shimIndex, gameIndex, depth + 1);
            return { ...propVal, bound: true };
          }
          if (ts.isShorthandPropertyAssignment(p) && p.name.text === propName) {
            const propVal = resolveValue(p.name, base.env, shimIndex, gameIndex, depth + 1);
            return { ...propVal, bound: true };
          }
          if (ts.isMethodDeclaration(p) && memberNameText(p.name) === propName) {
            return { kind: "fn", node: p, env: base.env, bound: true };
          }
        }
        if (base.decl && gameIndex?.varDynamicMutations?.has(base.decl)) return { kind: "dynamic" };
        return { kind: "nil", exact: "undef", bound: true };
      }
    }
    return { kind: "dynamic" };
  }
  if (ts.isElementAccessExpression(cur)) {
    const base = resolveValue(cur.expression, paramEnv, shimIndex, gameIndex, depth + 1);
    if (base.kind === "nil" && cur.questionDotToken) return { kind: "nil", exact: "undef", bound: true };
    const idx = resolveValue(cur.argumentExpression, paramEnv, shimIndex, gameIndex, depth + 1);
    if (base.kind === "obj" && base.node && ts.isArrayLiteralExpression(base.node) && idx.kind === "num") {
      if (!Number.isInteger(idx.val) || idx.val < 0) return { kind: "nil", exact: "undef", bound: true };
      const limit = Math.min(idx.val + 1, base.node.elements.length);
      if (base.node.elements.slice(0, limit).some(ts.isSpreadElement)) return { kind: "dynamic" };
      if (idx.val >= base.node.elements.length) return { kind: "nil", exact: "undef", bound: true };
      const elVal = resolveValue(base.node.elements[idx.val], base.env, shimIndex, gameIndex, depth + 1);
      return { ...elVal, bound: true };
    }
    return { kind: "dynamic" };
  }
  if (ts.isConditionalExpression(cur)) {
    const cond = evaluateExprGuard(
      cur.condition,
      false,
      cur,
      paramEnv?.fn ?? enclosingFunctionUnit(cur),
      gameIndex,
      depth + 1,
      paramEnv,
      undefined,
      shimIndex,
    );
    if (cond === "true") return resolveValue(cur.whenTrue, paramEnv, shimIndex, gameIndex, depth + 1);
    if (cond === "unreachable") return resolveValue(cur.whenFalse, paramEnv, shimIndex, gameIndex, depth + 1);
    return { kind: "dynamic" };
  }
  if (ts.isCallExpression(cur)) {
    const calleeVal = resolveValue(cur.expression, paramEnv, shimIndex, gameIndex, depth + 1);
    if (calleeVal.kind === "nil" && cur.questionDotToken) return { kind: "nil", exact: "undef", bound: true };
    let fnNode;
    let closureEnv;
    if (calleeVal.kind === "fn") {
      fnNode = calleeVal.node;
      closureEnv = calleeVal.env;
    } else if (ts.isIdentifier(cur.expression)) {
      const localFn = resolveLocalFnDecl(cur.expression.text, cur);
      if (localFn) fnNode = localFn;
    }
    if (fnNode) {
      const retExpr = singleReturnExpr(fnNode);
      if (retExpr) {
        const callEnv = bindParamEnv(fnNode, cur.arguments, paramEnv, undefined, closureEnv) ?? closureEnv;
        return { ...resolveValue(retExpr, callEnv, shimIndex, gameIndex, depth + 1), bound: true };
      }
    }
    if (ts.isIdentifier(cur.expression)) {
      if (shimIndex?.nonNullishFns?.has(`fn:${cur.expression.text}`)) return { kind: "nonnil", bound: true };
    } else if (ts.isPropertyAccessExpression(cur.expression)) {
      const method = memberNameText(cur.expression.name);
      if (method) {
        const stopFn = paramEnv?.fn ?? enclosingFunctionUnit(cur);
        const recvCls = resolveReceiverClass(cur.expression.expression, cur, stopFn, paramEnv, shimIndex, gameIndex);
        if (recvCls) {
          if (isNonNullishMethod(recvCls, method, shimIndex)) return { kind: "nonnil", bound: true };
        } else if (shimIndex?.nonNullishFns?.has(`method:*.${method}`)) {
          return { kind: "nonnil", bound: true };
        }
      }
    }
  }
  return { kind: "dynamic" };
}

function evaluateExprGuard(expr, inElse, atNode, stopAtFn, gameIndex, depth = 0, paramEnv = undefined, entityScope = undefined, shimIndex = undefined) {
  if (!expr || depth > 16) return "conditional";
  const K = ts.SyntaxKind;
  if (ts.isParenthesizedExpression(expr)) {
    return evaluateExprGuard(expr.expression, inElse, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex);
  }
  if (ts.isPrefixUnaryExpression(expr) && expr.operator === K.ExclamationToken) {
    return evaluateExprGuard(expr.operand, !inElse, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex);
  }
  const lit = isStaticBoolOrUndefinedLiteral(expr);
  if (lit !== "dynamic") {
    const holds = (lit === "truthy") !== inElse;
    return holds ? "true" : "unreachable";
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (op === K.AmpersandAmpersandToken) {
      return inElse
        ? combineOr(
            evaluateExprGuard(expr.left, true, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
            evaluateExprGuard(expr.right, true, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
          )
        : combineAnd(
            evaluateExprGuard(expr.left, false, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
            evaluateExprGuard(expr.right, false, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
          );
    }
    if (op === K.BarBarToken) {
      return inElse
        ? combineAnd(
            evaluateExprGuard(expr.left, true, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
            evaluateExprGuard(expr.right, true, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
          )
        : combineOr(
            evaluateExprGuard(expr.left, false, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
            evaluateExprGuard(expr.right, false, atNode, stopAtFn, gameIndex, depth + 1, paramEnv, entityScope, shimIndex),
          );
    }
    const isEq = op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken;
    const isNeq = op === K.ExclamationEqualsEqualsToken || op === K.ExclamationEqualsToken;
    if (isEq || isNeq) {
      const strict = op === K.EqualsEqualsEqualsToken || op === K.ExclamationEqualsEqualsToken;
      const resL = resolveValue(expr.left, paramEnv, shimIndex, gameIndex, depth + 1);
      const resR = resolveValue(expr.right, paramEnv, shimIndex, gameIndex, depth + 1);
      const eq = eqStateOf(resL, resR, strict);
      if (eq !== undefined) {
        const holds = (isEq ? eq : !eq) !== inElse;
        return holds ? "true" : "unreachable";
      }
      const checkNil = (n) => n.kind === K.NullKeyword || (ts.isIdentifier(n) && n.text === "undefined");
      const targetNode = checkNil(expr.right) ? expr.left : checkNil(expr.left) ? expr.right : undefined;
      if (targetNode) {
        const wantAbsence = inElse ? isNeq : isEq;
        const opt = traceOptionProp(targetNode, atNode, stopAtFn);
        if (opt) {
          const lookup = optionLookup(opt, gameIndex, entityScope);
          const passed = lookup.hasKey(opt.prop);
          if (!wantAbsence) return opt.derived ? (passed ? "conditional" : "unreachable") : (passed ? "true" : "unreachable");
          if (!passed) return "true";
          if (opt.derived) return "conditional";
          const vals = lookup.getVals(opt.prop);
          if (vals && ![...vals].some((v) => tagTruthiness(v) === "nil" || v === "dynamic")) return "unreachable";
          return "conditional";
        }
        return "conditional";
      }
      // Value comparison (e.g. `aaMode === "fxaa"` or `m === 4`)
      const effectiveEq = isEq !== inElse;
      const exactL = exactTagFromResolved(resL);
      const exactR = exactTagFromResolved(resR);
      const litL = exactL !== "dynamic" ? exactL : exactLiteralTag(expr.left);
      const litR = exactR !== "dynamic" ? exactR : exactLiteralTag(expr.right);
      const optL = traceOptionProp(expr.left, atNode, stopAtFn);
      const optR = traceOptionProp(expr.right, atNode, stopAtFn);
      const opt = optL ?? optR;
      const cmpVal = optL ? litR : litL;
      if (opt) {
        const lookup = optionLookup(opt, gameIndex, entityScope);
        if (!lookup.hasKey(opt.prop)) {
          if (!opt.derived && cmpVal !== "dynamic") {
            const effDefault = opt.defaultVal ?? "nil:undef";
            if (effDefault !== "dynamic") {
              const m = tagEq(effDefault, cmpVal, strict);
              if (m !== undefined) return (effectiveEq ? m : !m) ? "true" : "unreachable";
            }
          } else if (opt.derived && effectiveEq && opt.defaultVal === undefined && cmpVal !== "dynamic" && !cmpVal.startsWith("nil:")) {
            return "unreachable";
          }
        } else if (!opt.derived && cmpVal !== "dynamic") {
          const vals = lookup.getVals(opt.prop);
          if (vals && vals.size > 0 && !vals.has("dynamic")) {
            const mapped = [...vals].map((v) =>
              (v === "nil:undef" || v === "nil:null") && opt.defaultVal !== undefined ? opt.defaultVal : v,
            );
            if (!mapped.includes("dynamic")) {
              const eqs = mapped.map((v) => tagEq(v, cmpVal, strict));
              if (!eqs.includes(undefined)) {
                const allM = eqs.every(Boolean);
                const anyM = eqs.some(Boolean);
                if (effectiveEq) {
                  if (!anyM) return "unreachable";
                  if (allM) return "true";
                } else {
                  if (allM) return "unreachable";
                  if (!anyM) return "true";
                }
              }
            }
          }
        }
        return "conditional";
      }
    }
    if (
      op === K.GreaterThanToken ||
      op === K.GreaterThanEqualsToken ||
      op === K.LessThanToken ||
      op === K.LessThanEqualsToken
    ) {
      const resL = resolveValue(expr.left, paramEnv, shimIndex, gameIndex, depth + 1);
      const resR = resolveValue(expr.right, paramEnv, shimIndex, gameIndex, depth + 1);
      if (resL.kind === "num" && resR.kind === "num") {
        const ok =
          op === K.GreaterThanToken
            ? resL.val > resR.val
            : op === K.GreaterThanEqualsToken
              ? resL.val >= resR.val
              : op === K.LessThanToken
                ? resL.val < resR.val
                : resL.val <= resR.val;
        return ok !== inElse ? "true" : "unreachable";
      }
    }
    if (
      (op === K.GreaterThanToken || op === K.GreaterThanEqualsToken) &&
      ts.isPropertyAccessExpression(expr.left) &&
      expr.left.name.text === "length" &&
      ts.isNumericLiteral(expr.right) &&
      Number(expr.right.text) >= (op === K.GreaterThanEqualsToken ? 1 : 0)
    ) {
      if (!inElse) {
        if (ts.isIdentifier(expr.left.expression)) {
          const arrState = arrayGuardState(expr.left.expression.text, stopAtFn, gameIndex, paramEnv, entityScope);
          if (arrState === "unreachable") return "unreachable";
          const opt = traceOptionProp(expr.left.expression, atNode, stopAtFn);
          if (opt?.defaultEmptyArray && !optionLookup(opt, gameIndex, entityScope).hasKey(opt.prop)) return "unreachable";
        }
        const opt = traceOptionProp(expr.left, atNode, stopAtFn);
        if (opt?.defaultEmptyArray && !optionLookup(opt, gameIndex, entityScope).hasKey(opt.prop)) return "unreachable";
      }
    }
    return "conditional";
  }
  if (
    ts.isIdentifier(expr) ||
    ts.isPropertyAccessExpression(expr) ||
    ts.isElementAccessExpression(expr) ||
    ts.isCallExpression(expr)
  ) {
    const resolved = resolveValue(expr, paramEnv, shimIndex, gameIndex, depth + 1);
    const t = truthyStateOf(resolved);
    if (t !== "dynamic") {
      const holds = (t === "truthy") !== inElse;
      return holds ? "true" : "unreachable";
    }
  }
  const opt = traceOptionProp(expr, atNode, stopAtFn);
  if (opt) {
    const lookup = optionLookup(opt, gameIndex, entityScope);
    const passed = lookup.hasKey(opt.prop);
    if (!inElse) {
      if (!passed) return "unreachable";
      if (opt.derived) return "conditional";
      const vals = lookup.getVals(opt.prop);
      if (vals && ![...vals].some((v) => tagTruthiness(v) === "truthy" || v === "dynamic")) return "unreachable";
      return vals && [...vals].every((v) => tagTruthiness(v) === "truthy") ? "true" : "conditional";
    }
    if (!passed) return "true";
    if (opt.derived) return "conditional";
    const vals = lookup.getVals(opt.prop);
    if (
      vals &&
      ![...vals].some((v) => {
        const t = tagTruthiness(v);
        return t === "falsy" || t === "nil" || v === "dynamic";
      })
    ) {
      return "unreachable";
    }
    return "conditional";
  }
  if (ts.isPropertyAccessExpression(expr) && expr.name.text === "length" && ts.isIdentifier(expr.expression) && !inElse) {
    return arrayGuardState(expr.expression.text, stopAtFn, gameIndex, paramEnv, entityScope);
  }
  return "conditional";
}

function canonGuardExprKey(node, stopAtFn) {
  let cur = unwrapCtorExpr(node);
  if (!cur) return undefined;
  const parts = [];
  while (ts.isPropertyAccessExpression(cur)) {
    parts.unshift(cur.name.text);
    cur = unwrapCtorExpr(cur.expression);
  }
  if (!cur) return undefined;
  if (cur.kind === ts.SyntaxKind.ThisKeyword) parts.unshift("this");
  else if (ts.isIdentifier(cur)) parts.unshift(cur.text);
  else return undefined;
  if (stopAtFn && parts[0] !== "this") {
    let assigned = false;
    const scan = (n) => {
      if (assigned) return;
      if (n !== (stopAtFn.body ?? stopAtFn) && ts.isFunctionLike(n)) return;
      if (
        ts.isBinaryExpression(n) &&
        n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isIdentifier(n.left) &&
        n.left.text === parts[0]
      ) {
        assigned = true;
        return;
      }
      ts.forEachChild(n, scan);
    };
    scan(stopAtFn.body ?? stopAtFn);
    if (assigned) return undefined;
  }
  return parts.join(".");
}

function applyGuardConstraints(expr, inElse, facts, stopAtFn) {
  const cur = unwrapCtorExpr(expr);
  if (!cur) return true;
  const K = ts.SyntaxKind;
  if (ts.isPrefixUnaryExpression(cur) && cur.operator === K.ExclamationToken) {
    return applyGuardConstraints(cur.operand, !inElse, facts, stopAtFn);
  }
  if (ts.isBinaryExpression(cur)) {
    const op = cur.operatorToken.kind;
    if ((op === K.AmpersandAmpersandToken && !inElse) || (op === K.BarBarToken && inElse)) {
      return applyGuardConstraints(cur.left, inElse, facts, stopAtFn) && applyGuardConstraints(cur.right, inElse, facts, stopAtFn);
    }
    const isEq = op === K.EqualsEqualsEqualsToken || op === K.EqualsEqualsToken;
    const isNeq = op === K.ExclamationEqualsEqualsToken || op === K.ExclamationEqualsToken;
    if (isEq || isNeq) {
      const effEq = isEq !== inElse;
      const keyL = canonGuardExprKey(cur.left, stopAtFn);
      const keyR = canonGuardExprKey(cur.right, stopAtFn);
      const tagR = exactLiteralTag(cur.right);
      const tagL = exactLiteralTag(cur.left);
      const key = keyL && tagR !== "dynamic" ? keyL : keyR && tagL !== "dynamic" ? keyR : undefined;
      const tag = keyL && tagR !== "dynamic" ? tagR : tagL;
      if (!key) return true;
      let rec = facts.get(key);
      if (!rec) {
        rec = { eq: undefined, neq: new Set(), truthy: undefined, nonNull: undefined };
        facts.set(key, rec);
      }
      if (tag.startsWith("nil:")) {
        if (effEq) {
          if (rec.nonNull === true || rec.truthy === true || (rec.eq !== undefined && !rec.eq.startsWith("nil:"))) return false;
          rec.nonNull = false;
        } else {
          if (rec.nonNull === false) return false;
          rec.nonNull = true;
        }
        return true;
      }
      if (tag === "obj") return true;
      const tr = tagTruthiness(tag) === "truthy";
      if (effEq) {
        if (rec.neq.has(tag) || (rec.eq !== undefined && rec.eq !== tag) || rec.nonNull === false) return false;
        if (rec.truthy !== undefined && rec.truthy !== tr) return false;
        rec.eq = tag;
        rec.nonNull = true;
        rec.truthy = tr;
      } else {
        if (rec.eq === tag) return false;
        rec.neq.add(tag);
      }
      return true;
    }
    return true;
  }
  const key = canonGuardExprKey(cur, stopAtFn);
  if (key) {
    let rec = facts.get(key);
    if (!rec) {
      rec = { eq: undefined, neq: new Set(), truthy: undefined, nonNull: undefined };
      facts.set(key, rec);
    }
    const wantTruthy = !inElse;
    if (rec.truthy !== undefined && rec.truthy !== wantTruthy) return false;
    if (!wantTruthy && rec.eq !== undefined && tagTruthiness(rec.eq) === "truthy") return false;
    if (wantTruthy && (rec.nonNull === false || (rec.eq !== undefined && tagTruthiness(rec.eq) !== "truthy"))) return false;
    rec.truthy = wantTruthy;
    if (wantTruthy) rec.nonNull = true;
  }
  return true;
}

function evaluateGuardChain(chain, stopAtFn, gameIndex, paramEnv = undefined, entityScope = undefined, shimIndex = undefined) {
  let state = "true";
  const facts = new Map();
  for (const link of chain) {
    if (!applyGuardConstraints(link.ifStmt.expression, link.inElse, facts, stopAtFn)) return "unreachable";
    state = combineAnd(state, evaluateExprGuard(link.ifStmt.expression, link.inElse, link.ifStmt, stopAtFn, gameIndex, 0, paramEnv, entityScope, shimIndex));
    if (state === "unreachable") return "unreachable";
  }
  return state;
}

function evaluateExprGuards(exprGuards, stopAtFn, gameIndex, paramEnv, entityScope, shimIndex) {
  let state = "true";
  for (const g of exprGuards ?? []) {
    if (g.kind === "nil") {
      const resolved = resolveValue(g.expr, paramEnv, shimIndex, gameIndex);
      let nilState = "conditional";
      if (resolved.kind === "nil") nilState = "true";
      else if (resolved.kind !== "dynamic") nilState = "unreachable";
      state = combineAnd(state, nilState);
    } else {
      state = combineAnd(state, evaluateExprGuard(g.expr, g.kind === "falsy", g.atNode, stopAtFn, gameIndex, 0, paramEnv, entityScope, shimIndex));
    }
    if (state === "unreachable") return "unreachable";
  }
  return state;
}

function mergeSlotOptions(a, b) {
  if (!a) return b;
  if (!b) return a;
  const maxLen = Math.max(a.length, b.length);
  const out = new Array(maxLen);
  for (let i = 0; i < maxLen; i++) {
    if (i >= a.length || i >= b.length || a[i] === null || b[i] === null) {
      out[i] = null;
      continue;
    }
    const merged = new Map();
    for (const src of [a[i], b[i]]) {
      for (const [k, set] of src) {
        if (!merged.has(k)) merged.set(k, new Set());
        const target = merged.get(k);
        for (const v of set) target.add(v);
      }
    }
    out[i] = merged;
  }
  return out;
}

function scopedOptionsForEntity(entity, gameIndex) {
  if (entity.kind === "ctor" && entity.cls) return gameIndex.callArgLiterals.get(`ctor:${entity.cls}`);
  if (entity.kind === "method" && entity.method) {
    if (entity.cls) {
      return mergeSlotOptions(
        gameIndex.callArgLiterals.get(`method:${entity.cls}.${entity.method}`),
        gameIndex.callArgLiterals.get(`method:*.${entity.method}`),
      );
    }
    return gameIndex.callArgLiterals.get(`method:*.${entity.method}`);
  }
  if (entity.fnName) return gameIndex.callArgLiterals.get(`fn:${entity.fnName}`);
  return undefined;
}

function directCallSitesForEntity(entity, gameIndex) {
  if (entity.kind === "ctor" && entity.cls) {
    return { sites: gameIndex.callSites.get(`ctor:${entity.cls}`), exact: true };
  }
  if (entity.kind === "setter" && entity.method) {
    if (entity.cls) {
      const clsSites = gameIndex.callSites.get(`setter:${entity.cls}.${entity.method}`) ?? [];
      const starSites = gameIndex.callSites.get(`setter:*.${entity.method}`) ?? [];
      const sites = [...clsSites, ...starSites];
      return { sites: sites.length ? sites : undefined, exact: true };
    }
    const sites = gameIndex.callSites.get(`setter:*.${entity.method}`);
    return { sites, exact: Boolean(sites?.length) };
  }
  if (entity.kind === "method" && entity.method) {
    if (entity.cls) {
      const clsSites = gameIndex.callSites.get(`method:${entity.cls}.${entity.method}`) ?? [];
      const starSites = gameIndex.callSites.get(`method:*.${entity.method}`) ?? [];
      const sites = [...clsSites, ...starSites];
      return {
        sites: sites.length ? sites : undefined,
        exact: !gameIndex.nonCallPropReads.has(entity.method),
      };
    }
    return {
      sites: gameIndex.callSites.get(`method:*.${entity.method}`),
      exact: !gameIndex.nonCallPropReads.has(entity.method),
    };
  }
  if (entity.fnName) {
    return {
      sites: gameIndex.callSites.get(`fn:${entity.fnName}`),
      exact: !gameIndex.bareCallbackRefs.has(entity.fnName) && !gameIndex.nonCallPropReads.has(entity.fnName),
    };
  }
  return { sites: undefined, exact: false };
}

function directEntityReach(entity, gameIndex) {
  if (entity.kind === "module") return Boolean(gameIndex.moduleInitIds?.has(entity.id));
  if (entity.kind === "ctor") return Boolean(entity.cls && gameIndex.constructed.has(entity.cls));
  if (entity.kind === "setter") {
    return Boolean(entity.cls && gameIndex.hasNamed(entity.cls) && (gameIndex.assignedProps.has(entity.method) || gameIndex.optionKeys.has(entity.method)));
  }
  if (entity.kind === "getter") {
    return Boolean(entity.cls && gameIndex.hasNamed(entity.cls) && gameIndex.readProps.has(entity.method));
  }
  if (entity.kind === "method" && entity.cls) {
    return (
      gameIndex.hasNamed(entity.cls) &&
      (gameIndex.classMethodCalls?.has(`${entity.cls}.${entity.method}`) ||
        gameIndex.unknownMethodCalls?.has(entity.method) ||
        gameIndex.nsCalls.has(entity.method))
    );
  }
  if (entity.fnName) {
    return gameIndex.bareCalls.has(entity.fnName) || gameIndex.nsCalls.has(entity.fnName);
  }
  return false;
}

function bindParamEnv(fn, argNodes, argEnv = undefined, thisProps = undefined, closureParent = argEnv) {
  const map = new Map();
  for (let i = 0; i < (fn?.parameters?.length ?? 0); i++) {
    const p = fn.parameters[i];
    if (!ts.isIdentifier(p.name)) continue;
    if (argNodes && i < argNodes.length) {
      const raw = argNodes[i];
      const explicitUndef = Boolean(raw && ts.isIdentifier(raw) && raw.text === "undefined");
      map.set(p.name.text, { node: explicitUndef && p.initializer ? p.initializer : raw, env: argEnv });
    } else if (p.initializer) {
      map.set(p.name.text, { node: p.initializer, env: undefined });
    } else {
      map.set(p.name.text, { node: SYNTHETIC_NIL, env: undefined });
    }
  }
  return map.size || thisProps?.size ? { fn, map, parent: closureParent, thisProps } : undefined;
}

function evaluatePath(startEnv, pathEdges, fault, shimIndex, gameIndex, startScope = undefined) {
  let state = "true";
  let env = startEnv;
  let scope = startScope;
  for (const edge of pathEdges) {
    state = combineAnd(state, evaluateGuardChain(edge.guardChain, edge.caller.fn, gameIndex, env, scope, shimIndex));
    if (state === "unreachable") return "unreachable";
    state = combineAnd(state, evaluateExprGuards(edge.exprGuards, edge.caller.fn, gameIndex, env, scope, shimIndex));
    if (state === "unreachable") return "unreachable";
    env = bindParamEnv(edge.target.fn, edge.argNodes, env);
    scope = undefined;
  }
  state = combineAnd(state, evaluateGuardChain(fault.guardChain, fault.entity.fn, gameIndex, env, scope, shimIndex));
  if (state === "unreachable") return "unreachable";
  return combineAnd(state, evaluateExprGuards(fault.exprGuards, fault.entity.fn, gameIndex, env, scope, shimIndex));
}

function buildCtorThisPropsList(entity, shimIndex, gameIndex) {
  if (!entity.cls || !shimIndex?.classFieldFromCtorParam?.size) return [undefined];
  const prefix = `${entity.cls}.`;
  const entries = [];
  for (const [k, idx] of shimIndex.classFieldFromCtorParam) {
    if (k.startsWith(prefix)) entries.push([k.slice(prefix.length), idx]);
  }
  if (!entries.length) return [undefined];
  const ctorSites = gameIndex.callSites.get(`ctor:${entity.cls}`);
  if (!ctorSites?.length) return [undefined];
  const ctorFn = shimIndex.byName?.get(`ctor:${entity.cls}`)?.[0]?.fn;
  return ctorSites.map((ctorArgs) => {
    const map = new Map();
    for (const [prop, idx] of entries) {
      const raw = idx < ctorArgs.length ? ctorArgs[idx] : undefined;
      const pInit = ctorFn?.parameters?.[idx]?.initializer;
      const explicitUndef = Boolean(raw && ts.isIdentifier(raw) && raw.text === "undefined");
      const argNode = raw && !explicitUndef ? raw : (pInit ?? SYNTHETIC_NIL);
      map.set(prop, { node: argNode, env: undefined });
    }
    return map;
  });
}

function evaluateDirectEntry(entryEntity, pathEdges, fault, shimIndex, gameIndex) {
  const scope = scopedOptionsForEntity(entryEntity, gameIndex);
  const { sites, exact } = directCallSitesForEntity(entryEntity, gameIndex);
  const thisPropsList = buildCtorThisPropsList(entryEntity, shimIndex, gameIndex);
  if (exact && sites && sites.length > 0 && thisPropsList.length * sites.length <= 32) {
    let worst = "unreachable";
    for (const thisProps of thisPropsList) {
      for (const siteArgs of sites) {
        const startEnv = bindParamEnv(entryEntity.fn, siteArgs, undefined, thisProps);
        const outcome = evaluatePath(startEnv, pathEdges, fault, shimIndex, gameIndex, scope);
        if (outcome === "true") return "true";
        if (outcome === "conditional") worst = "conditional";
      }
    }
    return worst;
  }
  if (thisPropsList.length <= 16 && thisPropsList[0] !== undefined) {
    let worst = "unreachable";
    for (const thisProps of thisPropsList) {
      const startEnv = { fn: entryEntity.fn, map: new Map(), parent: undefined, thisProps };
      const outcome = evaluatePath(startEnv, pathEdges, fault, shimIndex, gameIndex, scope);
      if (outcome === "true") return "true";
      if (outcome === "conditional") worst = "conditional";
    }
    return worst;
  }
  return evaluatePath(undefined, pathEdges, fault, shimIndex, gameIndex, scope);
}

function evaluateFaultReachability(fault, shimIndex, gameIndex) {
  if (directEntityReach(fault.entity, gameIndex)) {
    const directState = evaluateDirectEntry(fault.entity, [], fault, shimIndex, gameIndex);
    if (directState !== "unreachable") return directState === "conditional" ? "conditional" : true;
  }

  // Intra-shim BFS backward along incoming calls, evaluating concrete call-chain environments.
  const queue = [{ entity: fault.entity, pathEdges: [], pathIds: new Set([fault.entity.id]), depth: 0 }];
  let result = false;
  let steps = 0;
  while (queue.length > 0 && steps < 256) {
    const cur = queue.shift();
    steps++;
    if (cur.depth >= 8) continue;
    for (const edge of shimIndex.incoming.get(cur.entity.id) ?? []) {
      if (cur.pathIds.has(edge.caller.id)) continue;
      const newPath = [edge, ...cur.pathEdges];
      const callerDirect = directEntityReach(edge.caller, gameIndex);
      if (callerDirect) {
        const directState = evaluateDirectEntry(edge.caller, newPath, fault, shimIndex, gameIndex);
        if (directState === "true") return true;
        if (directState === "conditional") result = "conditional";
      }
      const openState = evaluatePath(undefined, newPath, fault, shimIndex, gameIndex, undefined);
      if (openState === "unreachable") continue;
      const nextIds = new Set(cur.pathIds);
      nextIds.add(edge.caller.id);
      queue.push({ entity: edge.caller, pathEdges: newPath, pathIds: nextIds, depth: cur.depth + 1 });
    }
  }
  return result;
}
