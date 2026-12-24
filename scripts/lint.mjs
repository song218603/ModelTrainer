import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join, normalize, sep } from 'node:path'
import ts from 'typescript'
import { grid, initial, lastStep, location, pipeline } from '../src/gpu/kernel.ts'
import { execute } from '../src/gpu/mma.ts'

const trackedTests = execFileSync('git', ['ls-files', '--', 'tests/'], { encoding: 'utf8' })
if (trackedTests) throw Error('Local tests in Git:\n' + trackedTests)

// Check the work, transfer and padding invariants on either side of an MMA boundary.
for (const k of [1, 15, 16, 17, 32, 33]) {
  for (const buffers of [1, 2]) {
    const c = { ...initial(), buffers, job: { name: 'edge', m: 31, n: 15, k } }
    const g = grid(c)
    const { stages } = pipeline(c)
    const steps = execute(c, { row: 0, col: 0, k, a: 1, b: 1 })
    const fail = (why) => {
      throw Error(`K=${k} buffers=${buffers}: ${why}`)
    }
    if (
      g.depth !== Math.ceil(k / 16) ||
      stages.length !== g.depth ||
      steps.length !== g.depth ||
      location(lastStep(g.depth), g.depth).slice !== g.depth - 1
    )
      fail('invalid stage count')
    if (
      g.instructions !== g.blocks * g.pieces * g.depth ||
      g.flops !== 2 * c.job.m * c.job.n * k ||
      !(Math.abs(g.instructions * 4096 * g.useful - g.flops) <= 1e-8)
    )
      fail('inconsistent work counts')
    for (const [i, stage] of stages.entries()) {
      const width = Math.min(k - 16 * i, 16)
      const bytes = (c.job.m + c.job.n) * width * 2
      if (!(Math.abs(stage.ready - stage.start - 30 - bytes / 3350) <= 1e-9))
        fail('incorrect transfer time')
      const { a, b } = steps[i]
      if (a.some((v, j) => j % 16 >= width && v !== 0) || b.subarray(width * 8).some((v) => v !== 0))
        fail('nonzero K padding')
    }
  }
}

for (const dir of ['src', 'scripts']) {
  for (const file of readdirSync(dir, { recursive: true })) {
    if (!/\.(ts|css|html|mjs)$/.test(file)) continue
    const name = join(dir, file)
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*\.[a-z]+$/.test(basename(file))) throw Error(name)
    if (!file.endsWith('.ts')) continue
    const source = ts.createSourceFile(name, readFileSync(name, 'utf8'), ts.ScriptTarget.Latest)
    function fail(node, why) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
      throw Error(name + ':' + (line + 1) + ' ' + why)
    }
    function visit(node) {
      const type =
        ts.isTypeAliasDeclaration(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isEnumDeclaration(node)
      const value =
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isParameter(node) ||
        ts.isVariableDeclaration(node) ||
        ts.isBindingElement(node) ||
        ts.isMethodDeclaration(node)
      if ((type || value) && node.name && ts.isIdentifier(node.name)) {
        const rule = type ? /^[A-Z][A-Za-z0-9]*$/ : /^(?:[a-z][A-Za-z0-9]*|\$)$/
        const name = ts.isParameter(node) ? node.name.text.replace(/^_/, '') : node.name.text
        if (name && !rule.test(name)) fail(node, type ? 'Expected PascalCase' : 'Expected camelCase')
      }
      const spec =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
            ? node.arguments[0]
            : undefined
      if (spec && ts.isStringLiteral(spec) && spec.text.startsWith('.')) {
        const target = normalize(join(dirname(file), spec.text))
        if (!/\.(ts|css|html\?raw)$/.test(spec.text)) fail(spec, 'Include the local file extension')
        if (
          file !== 'main.ts' &&
          /^(controller|workspace)\.ts$/.test(basename(target)) &&
          file.split(sep)[0] !== target.split(sep)[0]
        )
          fail(spec, 'Wire labs in src/main.ts')
        if (
          ['training', 'shared'].includes(file.split(sep)[0]) &&
          !['training', 'shared'].includes(target.split(sep)[0])
        )
          fail(spec, 'Shared modules cannot depend on a lab')
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}
