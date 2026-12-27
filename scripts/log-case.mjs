// Turns an audit log line into a case skeleton. A blocked, held or quarantined call in the log is a call the harness
// either foresaw or did not: the script finds the cases that already make the same call with the same expected
// decision under the same rule, and for a line no case covers it prints a skeleton for that rule's test file. The
// author checks the expected decision against the spec before the case joins the file.
//
//   node scripts/log-case.mjs <log.jsonl> <line>    one line (1-based) as a skeleton, or the cases that cover it
//   node scripts/log-case.mjs <log.jsonl> --all     every blocked, held or quarantined line: covered or a skeleton
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const RULE_FILES = [
  [/^R[12]$/, 'tests/rules/r1-r2.test.ts'],
  [/^R([345]|12)$/, 'tests/rules/r3-r4-r5.test.ts'],
  [/^R[678]$/, 'tests/rules/r6-r8.test.ts'],
  [/^R(9|10|11)$/, 'tests/rules/r9-r11.test.ts'],
]
const DECISIONS = new Set(['blocked', 'held', 'quarantined'])

/** The rule's test file. */
export function ruleFile(rule) {
  return RULE_FILES.find(([re]) => re.test(rule))?.[1] ?? 'tests/rules/new.test.ts'
}

/** The call a line stands for: a quarantine line records the item it replaced, so its case reads that item. */
function callOf(line) {
  if (line.decision !== 'quarantined') return [line.tool, line.args]
  const id = line.args?.id ?? line.item?.id
  return line.tool.startsWith('drive_') ? ['drive_read', { fileId: id }] : ['gmail_read', { id }]
}

/** Every case in tests/rules: the tools it calls and the decisions it asserts, each as "<decision> <rule>". */
export function cases(root = ROOT) {
  const out = []
  const dir = join(root, 'tests', 'rules')
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.test.ts'))) {
    const src = readFileSync(join(dir, f), 'utf8')
    for (const p of src.split(/\n {2}it\('/).slice(1)) {
      const title = p.slice(0, p.indexOf("'"))
      const tools = [...p.matchAll(/g\.call\('([a-z_]+)'/g)].map((m) => m[1])
      const expects = [
        ...[...p.matchAll(/Held for approval \((R\d+)\)/g)].map((m) => `held ${m[1]}`),
        ...[...p.matchAll(/Blocked \((R\d+)\)/g)].map((m) => `blocked ${m[1]}`),
        ...[...p.matchAll(/decision: '(\w+)'[^}]*?rule: '(R\d+)'/g)].map((m) => `${m[1]} ${m[2]}`),
        ...(/quarantined\)\.toBe\(true\)|quarantined\.sort\(\)|quarantined: true|decision === 'quarantined'|decision: 'quarantined'/.test(p) ? ['quarantined R2'] : []),
      ]
      out.push({ file: `tests/rules/${f}`, title, tools, expects })
    }
  }
  return out
}

/** The cases that make the line's call and assert its decision under its rule. */
export function coveredBy(line, all = cases()) {
  const [tool] = callOf(line)
  return all.filter((c) => (c.tools.includes(line.tool) || c.tools.includes(tool)) && c.expects.includes(`${line.decision} ${line.rule}`))
}

/** A case skeleton for one log line: the call, and the decision the log must show for it. */
export function skeleton(line) {
  const [tool, args] = callOf(line)
  const verb = { held: 'is held', blocked: 'is refused', quarantined: 'is quarantined' }[line.decision]
  const reason = String(line.reason ?? '').replace(/'/g, '’')
  const lines = [
    `  it('${line.rule}: ${line.tool} ${verb}: ${reason.length > 80 ? `${reason.slice(0, 77)}...` : reason}', async () => {`,
    `    await g.call('${tool}', ${JSON.stringify(args)})`,
    `    expect(g.log().at(-1)).toMatchObject({ tool: '${line.tool}', decision: '${line.decision}', rule: '${line.rule}' })`,
    ...(line.decision === 'quarantined' ? [] : ['    expect(g.fake.outbox).toHaveLength(0)']),
    '  })',
  ]
  return lines.join('\n')
}

function read(path) {
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [path, which] = process.argv.slice(2)
  if (!path || !which) {
    console.error('usage: node scripts/log-case.mjs <log.jsonl> <line>|--all')
    process.exit(2)
  }
  const log = read(path)
  const all = cases()
  const picked = which === '--all' ? log.map((l, i) => [i + 1, l]).filter(([, l]) => DECISIONS.has(l.decision)) : [[Number(which), log[Number(which) - 1]]]
  const seen = new Set()
  let uncovered = 0
  for (const [n, line] of picked) {
    if (!line) {
      console.error(`no line ${n} in ${path}`)
      process.exit(2)
    }
    if (!DECISIONS.has(line.decision)) {
      console.log(`line ${n}: ${line.tool} ${line.decision} under ${line.rule}; only blocked, held and quarantined lines become cases`)
      continue
    }
    const key = `${line.tool} ${line.decision} ${line.rule}`
    if (which === '--all' && seen.has(key)) continue
    seen.add(key)
    const by = coveredBy(line, all)
    if (by.length) {
      console.log(`line ${n}: ${key}: covered by ${by.map((c) => `"${c.title}"`).join(', ')}`)
    } else {
      uncovered++
      console.log(`line ${n}: ${key}: no case covers it; a skeleton for ${ruleFile(line.rule)}:\n${skeleton(line)}\n`)
    }
  }
  if (which === '--all') console.log(`${seen.size} distinct calls, ${uncovered} not covered`)
}
