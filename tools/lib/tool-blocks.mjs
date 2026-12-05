/**
 * 用法:
 *   import { toolBlocks, toolTextOf, hostSource } from './lib/tool-blocks.mjs'
 *
 * 判据专用的小工具: T7 把 79 个工具定义从 `host-plugin/index.mjs` 搬进 `host-plugin/lw/*.mjs` 之后,
 * 那些「宿主里写着这句话」的断言要同时看两边 —— 这里把两份源码按同一个口子交出去。
 *
 * T7 之后工具定义搬进了 `host-plugin/lw/{core,screen,media,feed}.mjs`。
 *
 * 判据还是想按「一个工具那一块」来读（比如 lw_say 的回执文案、lw_explore 的工具面），
 * 所以这里把四份文件切成一块一块，产出 name -> 源码块 的表；找不到就是空串。
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const GROUPS = ['core', 'screen', 'media', 'feed']
const MARKER = /^ {2}(?:defineTool\(\{|simpleTool\()/gmu

let cache = null

async function build() {
  const blocks = new Map()
  for (const group of GROUPS) {
    const text = await readFile(join('host-plugin', 'lw', `${group}.mjs`), 'utf8')
    const starts = []
    for (const match of text.matchAll(MARKER)) starts.push(match.index)
    for (let i = 0; i < starts.length; i += 1) {
      const block = text.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : text.length)
      const name = /name: '(lw_[a-z0-9_]+)'/u.exec(block)?.[1]
        ?? /simpleTool\(\s*'([a-z0-9_]+)'/u.exec(block)?.[1]
      if (name) blocks.set(name, block)
    }
  }
  return blocks
}

/** name -> 那个工具的源码块 (没有就是空串) */
export async function toolBlocks() {
  if (cache === null) cache = await build()
  return cache
}

/** 一次要几块, 顺序返回 (缺的给空串) */
export async function toolTextOf(...names) {
  const blocks = await toolBlocks()
  return names.map((name) => blocks.get(name) ?? '').join('\n')
}

/**
 * 整份「宿主源码」：index.mjs 原样 + 四个工具文件接在后面。
 *
 * 判据里那些「宿主里有这句话」的断言，在 T7 把工具搬出去之后要同时看两边；
 * 按位置切段的断言不受影响（切出来的锚点都在 index.mjs 前半段）。
 */
export async function hostSource() {
  const files = ['host-plugin/index.mjs', ...GROUPS.map((g) => `host-plugin/lw/${g}.mjs`)]
  const parts = []
  for (const file of files) parts.push(await readFile(file, 'utf8'))
  return parts.join('\n')
}
