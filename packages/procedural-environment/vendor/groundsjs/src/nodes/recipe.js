// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Read the small expression and control-flow vocabulary used by GroundsJS.
// This is deliberately closed: no eval, driver shader strings or general GLSL
// extensions. In particular a new declaration, directive or loop must be
// understood here before it can silently change a material.
const token = /\s+|[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?u?|\+\+|--|<<|>>|&&|\|\||[!<>+*/^=-]=|./g
const operators = [
  ['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='],
  ['<<', '>>'], ['+', '-'], ['*', '/', '%'],
]
const precedence = new Map(operators.flatMap((ops, i) => ops.map(op => [op, i + 1])))
const isType = name => /^(?:void|bool|float|u?int|[iu]?vec[234]|mat[234]|u?sampler2D|Surface)$/.test(name)
const tokenize = source => (source.match(token) ?? []).filter(t => t.trim())

function condition(expression, defs) {
  const tokens = tokenize(expression.replace(/defined\s*\(\s*(\w+)\s*\)/g, (_, key) => +defs.has(key)))
  let i = 0
  function read(priority = 0) {
    const t = tokens[i++]
    let a
    if (t === '(') {
      a = read()
      if (tokens[i++] !== ')') throw new SyntaxError('Unbalanced #if')
    } else if (t === '!') a = !read(11)
    else {
      // The preprocessor treats an undefined identifier as zero.
      a = Number(defs.has(t) ? defs.get(t) : /^[A-Za-z_]\w*$/.test(t ?? '') ? 0 : t)
      if (!Number.isFinite(a)) throw new SyntaxError('Unsupported #if operand ' + t)
    }
    while (precedence.get(tokens[i]) > priority) {
      const op = tokens[i++], b = read(precedence.get(op))
      if (op === '>') a = a > b
      else if (op === '==') a = a === b
      else if (op === '&&') a = a && b
      else if (op === '||') a = a || b
      else throw new SyntaxError('Unsupported #if operator ' + op)
    }
    return a
  }
  const value = read()
  if (i !== tokens.length || !Number.isFinite(+value)) throw new SyntaxError('Unsupported #if ' + expression)
  return value
}

function preprocess(source, values) {
  const defs = new Map(Object.entries(values)), stack = [], lines = []
  let active = true
  for (const raw of source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ').split('\n')) {
    const line = raw.trim()
    if (!line.startsWith('#')) {
      if (active) lines.push(line.replace(/\b[A-Za-z_]\w*\b/g, key => defs.get(key) ?? key))
      continue
    }
    const [, op, rest] = /^#\s*(\w+)\s*(.*)$/.exec(line) ?? []
    if (!op) throw new SyntaxError('Invalid directive ' + line)
    if (op === 'if' || op === 'ifdef' || op === 'ifndef') {
      const take = active && (op === 'if' ? condition(rest, defs) : defs.has(rest) === (op === 'ifdef'))
      stack.push({ parent: active, taken: take })
      active = take
    } else if (op === 'elif' || op === 'else') {
      const top = stack.at(-1)
      if (!top || top.otherwise) throw new SyntaxError('Unexpected #' + op)
      top.otherwise = op === 'else'
      active = top.parent && !top.taken && (op === 'else' || condition(rest, defs))
      top.taken ||= active
    } else if (op === 'endif') {
      if (!stack.length) throw new SyntaxError('Unexpected #endif')
      active = stack.pop().parent
    }
    else if (active && op === 'define') {
      const [, key, value] = /^(\w+)(?:\s+(.+))?$/.exec(rest) ?? []
      if (!key) throw new SyntaxError('Unsupported define ' + rest)
      defs.set(key, value ?? 1)
    } else if (active && op === 'undef') defs.delete(rest)
    else if (active) throw new SyntaxError('Unsupported directive ' + line)
  }
  if (stack.length) throw new SyntaxError('Unclosed #if')
  return lines.join('\n')
}

export function readRecipe(source, defines = {}) {
  let tokens
  try { tokens = tokenize(preprocess(source, defines)) }
  catch (cause) { throw new SyntaxError('GroundsJS nodes: ' + cause.message, { cause }) }
  const functions = new Map(), globals = [], fields = new Map()
  let at = 0
  const peek = () => tokens[at]
  const take = () => tokens[at++]
  const accept = t => peek() === t && !!take()
  function fail(message) {
    throw new SyntaxError('GroundsJS nodes: ' + message + ' near ' + tokens.slice(Math.max(0, at - 5), at + 8).join(' '))
  }
  function expect(t) {
    if (!accept(t)) fail('expected ' + t)
  }
  function identifier() {
    if (!/^[A-Za-z_]\w*$/.test(peek() ?? '')) fail('expected a name')
    return take()
  }
  function args(read) {
    const list = []
    if (!accept(')')) {
      do list.push(read())
      while (accept(','))
      expect(')')
    }
    return list
  }
  function expr(priority = 0) {
    let a
    if (accept('(')) {
      a = expr()
      expect(')')
    } else if (['!', '-', '+'].includes(peek())) a = { op: 'unary', sign: take(), a: expr(11) }
    else if (/^[\d.]/.test(peek())) a = { op: 'number', value: take() }
    else {
      const name = identifier()
      a = accept('(') ? { op: 'call', name, args: args(expr) } : { op: 'name', name }
    }
    while (peek() === '.' || peek() === '[') {
      if (accept('.')) a = { op: 'member', a, field: identifier() }
      else {
        expect('[')
        a = { op: 'index', a, index: expr() }
        expect(']')
      }
    }
    while (precedence.get(peek()) > priority) {
      const op = take()
      a = { op, a, b: expr(precedence.get(op)) }
    }
    if (priority === 0 && accept('?')) {
      const yes = expr()
      expect(':')
      a = { op: 'select', a, yes, no: expr() }
    }
    return a
  }
  function declaration() {
    const storage = ['uniform', 'varying', 'attribute', 'const', 'out'].includes(peek()) ? take() : ''
    accept('highp')
    const type = identifier(), names = []
    if (!isType(type)) fail('unsupported declaration ' + type)
    do {
      const name = identifier()
      let count
      if (accept('[')) {
        count = Number(take())
        if (!Number.isInteger(count) || count < 1) fail('invalid array length')
        expect(']')
      }
      names.push({ name, type, count, storage, value: accept('=') ? expr() : null })
    } while (accept(','))
    expect(';')
    return names
  }
  function block() {
    if (!accept('{')) return [statement()]
    const body = []
    while (!accept('}')) body.push(statement())
    return body
  }
  function statement() {
    if (peek() === '{') return { op: 'block', body: block() }
    if (accept('if')) {
      expect('(')
      const test = expr()
      expect(')')
      const yes = block(), no = accept('else') ? block() : []
      return { op: 'if', test, yes, no }
    }
    if (accept('for')) {
      expect('(')
      expect('int')
      const name = identifier()
      expect('=')
      const start = expr()
      expect(';')
      expect(name)
      const condition = take()
      if (condition !== '<' && condition !== '<=') fail('expected an ascending loop')
      const end = expr()
      expect(';')
      expect(name)
      expect('++')
      expect(')')
      return { op: 'for', name, start, end, condition, body: block() }
    }
    if (['return', 'break', 'continue', 'discard'].includes(peek())) {
      const op = take(), value = peek() !== ';' ? expr() : null
      expect(';')
      return { op, value }
    }
    if (accept(';')) return { op: 'empty' }
    if (peek() === 'const' || isType(peek())) return { op: 'declare', names: declaration() }
    const target = expr()
    if (accept(';')) return { op: 'execute', target }
    const assign = take()
    if (!['=', '+=', '-=', '*=', '/=', '^='].includes(assign)) fail('unsupported assignment ' + assign)
    const value = expr()
    expect(';')
    return { op: 'assign', target, assign, value }
  }
  while (at < tokens.length) {
    if (accept('struct')) {
      expect('Surface')
      expect('{')
      while (!accept('}')) for (const { name, type } of declaration()) fields.set(name, type)
      expect(';')
    } else if (isType(peek()) && tokens[at + 2] === '(') {
      const type = take(), name = identifier()
      expect('(')
      const parameters = args(() => {
        const mode = ['in', 'inout', 'out'].includes(peek()) ? take() : 'in'
        return { mode, type: identifier(), name: identifier() }
      })
      if (functions.has(name)) fail('duplicate function ' + name)
      functions.set(name, { type, parameters, body: block() })
    } else globals.push(...declaration())
  }
  if (!functions.has('main')) fail('missing main')
  return { functions, globals, fields }
}
