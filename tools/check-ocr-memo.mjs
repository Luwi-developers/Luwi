#!/usr/bin/env node
// 判据: 同一块屏读第二遍时不再真认, 而且"认不出来"的那几次绝不能进备忘
//
// 用法: node tools/check-ocr-memo.mjs   (node 走随包那份, 别用 PATH 里的)
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const bridge = readFileSync(join(root, 'app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt'), 'utf8')
const ocr = readFileSync(join(root, 'app/src/main/java/io/github/yuloong07star/luwi/channel/LwOcr.kt'), 'utf8')

let pass = 0
const failed = []
const ok = (name, condition) => { if (condition) pass += 1; else failed.push(name) }

ok('指纹算整张图的原始像素', /bitmap\.copyPixelsToBuffer\(buffer\)/.test(ocr))
ok('指纹是 SHA-256', /MessageDigest\.getInstance\("SHA-256"\)/.test(ocr))
ok('指纹取前 8 字节', /digest\.take\(8\)/.test(ocr))
ok('指纹失败回空串不抛', /catch \(t: Throwable\)[\s\S]{0,200}""/.test(ocr))

ok('备忘存在的类型', /private data class OcrMemo\(val key: String, val result: LwOcr\.Result\)/.test(bridge))
ok('备忘读写都上锁', /synchronized\(ocrMemoLock\) \{ ocrMemo\?\.takeIf/.test(bridge) && /synchronized\(ocrMemoLock\) \{ ocrMemo = OcrMemo\(/.test(bridge))
ok('身份里带屏号和帧尺寸', /\$source\|\$\{screen\?\.displayId \?: 0\}\|\$\{picture.width\}x\$\{picture.height\}\|/.test(bridge))
ok('身份里带行数上限与门槛', /\$\{options\.maxLines\}\|\$\{options\.minScore\}/.test(bridge))
ok('身份里带路由', /\$route"/.test(bridge))
ok('认不出来就跳备忘', /if \(digest\.isEmpty\(\)\) \{\s*null/s.test(bridge))
ok('命中时直接用上次结果', /memo != null -> memo\.result/.test(bridge))
ok('命中时耗时与识别次数报 0', /picked\.outcome\.copy\(detMs = 0, recMs = 0, recCalls = 0, recTotalMs = 0\)/.test(bridge))
ok('报里写明这次是不是命中', /put\("cached", memo != null\)/.test(bridge))
ok('失败或回退结果不进备忘', /if \(memo == null && ocrKey != null && picked\.outcome\.error == null && !picked\.fallback\)/.test(bridge))
ok('检测框数跟着本次结果返回', /if \(picked\.cloud\) outcome\.lines\.size else outcome\.boxes/.test(bridge))
ok('文件那条走 ocrFile, 不进备忘', /file != null -> LwOcr\.ocrFile\(file, options\)/.test(bridge))

if (failed.length > 0) {
  for (const name of failed) console.log(`FAIL ${name}`)
  console.log(`\n${pass} passed, ${failed.length} failed`)
  process.exit(1)
}
console.log(`ok - ${pass} checks passed`)
