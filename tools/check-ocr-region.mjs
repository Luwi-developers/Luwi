#!/usr/bin/env node
// 判据: lw_ocr 的 region 真的从工具参数走到了裁图, 认出来的框也真的平移回整屏
//
// 这条判据看的是接线, 不是识别率: 裁错了在真机上只会"点歪一格", 很难查, 所以放在这里钉死
//
// 用法: node tools/check-ocr-region.mjs   (node 走随包那份, 别用 PATH 里的)
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const tool = ['index.mjs', 'lw/core.mjs', 'lw/screen.mjs', 'lw/media.mjs', 'lw/feed.mjs']
  .map((one) => readFileSync(join(root, 'host-plugin', one), 'utf8'))
  .join('\n')
const bridge = readFileSync(join(root, 'app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt'), 'utf8')

let pass = 0
const failed = []
function ok(name, condition) {
  if (condition) {
    pass += 1
  } else {
    failed.push(name)
  }
}

const ocrStart = tool.indexOf("name: 'lw_ocr'")
const after = tool.indexOf("name: 'lw_ui'", ocrStart)
const ocrEnd = after > ocrStart ? after : tool.length
const ocr = tool.slice(ocrStart, ocrEnd)

ok('工具声明了 region', /region:\s*\{/.test(ocr))
for (const key of ['x', 'y', 'width', 'height']) {
  ok(`region.${key} 必填整数`, new RegExp(`${key}:\\s*\\{\\s*type:\\s*'integer',\\s*required:\\s*true`).test(ocr))
}
ok('region 不许多给字段', /region:\s*\{[\s\S]*?additionalProperties:\s*false/.test(ocr))
ok('描述说明框仍是整屏坐标', /still in whole-screen pixels/.test(ocr))
ok('描述说明越界会被裁或忽略', /is clipped/.test(ocr) && /read instead/.test(ocr))
ok('工具把 region 交给桥', /call\('ocr', drop\(args, 'note'\)\)/.test(ocr))

ok('桥解析 region', /request\["region"\] as\? JsonObject/.test(bridge))
ok('桥按屏的像素裁图', /Bitmap\.createBitmap\(shot,\s*piece\.left,\s*piece\.top,\s*piece\.width\(\),\s*piece\.height\(\)\)/.test(bridge))
ok('取不到图时不裁', /private fun regionOf\(request: JsonObject, source: Bitmap\?\): Rect\? \{\n\s*if \(source == null\) return null/.test(bridge))
ok('宽高不到 8 退回全屏', /if \(w < 8 \|\| h < 8\) return null/.test(bridge))
ok('越界收到屏内', /coerceIn\(0, source\.width - 1\)/.test(bridge) && /coerceIn\(0, source\.height - 1\)/.test(bridge))

for (const axis of ['left', 'top', 'right', 'bottom', 'centerX', 'centerY']) {
  const shifted = axis === 'centerX' ? 'offsetX' : axis === 'centerY' ? 'offsetY' : axis === 'left' || axis === 'top' || axis === 'right' || axis === 'bottom' ? (axis === 'left' || axis === 'right' ? 'offsetX' : 'offsetY') : 'offsetX'
  ok(`框的 ${axis} 平移回整屏`, new RegExp(`add\\(line\\.${axis} \\+ ${shifted}\\)`).test(bridge))
}

ok('报的是整屏宽高不是裁后的', /put\("width", shot\?\.width \?\: frame\?\.width/.test(bridge))
ok('报出读了哪一块', /put\("regionX", offsetX\)/.test(bridge) && /put\("regionY", offsetY\)/.test(bridge))
ok('原图不泄漏', /if \(shot != null && shot !== bitmap\) shot\.recycle\(\)/.test(bridge))

if (failed.length > 0) {
  for (const name of failed) console.log(`FAIL ${name}`)
  console.log(`\n${pass} passed, ${failed.length} failed`)
  process.exit(1)
}
console.log(`ok - ${pass} checks passed`)
