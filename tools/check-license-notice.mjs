// 第三方来源这条判据: 抄没抄、从哪学的、许可证记没记
//
// 跑法: node tools/check-license-notice.mjs
// 规则只有一条: 每个新目录下的文件头部都要写来源行, 记来源的那份文档也要在
import { readFileSync, readdirSync } from 'node:fs'

let checks = 0
let failures = 0

function check(title, actual, expected) {
  checks += 1
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) {
    console.log(`  ok  ${title}`)
    return
  }
  failures += 1
  console.log(`  no  ${title}\n      期望 ${e}\n      实得 ${a}`)
}

const read = (path) => readFileSync(path, 'utf8')
const dir = 'app/src/main/java/io/github/yuloong07star/luwi/bili'
const files = readdirSync(dir).filter((name) => name.endsWith('.kt'))

console.log('一 · 每个文件的头部')
const missing = files.filter((name) => !/^\/\/ 来源:/m.test(read(`${dir}/${name}`)))
check('bili 包的 Kotlin 文件都有来源行', missing, [])
check('来源行写的是自己写, 不是抄', files.every((name) => {
  const text = read(`${dir}/${name}`)
  return /来源:/.test(text) && !/copy(src|right)?\s*from|ported from/i.test(text)
}), true)

console.log('二 · 记来源的那份文档')
const notice = read('docs/rules/第三方数据来源.md')
check('文档在', notice.length > 200, true)
check('记了 bilibili-API-collect', notice.includes('bilibili-API-collect'), true)
check('记了它的许可证状态', /归档|license 声明为空|MIT/.test(notice), true)
check('说明了只读文档不搬代码', /只读文档|代码一律自己写/.test(notice), true)
check('指向判据本身', notice.includes('check-license-notice.mjs'), true)

console.log(
  failures === 0
    ? `\n来源与许可证都记下了, ${checks} 条判据全过`
    : `\n${failures} / ${checks} 条判据不过`,
)
process.exit(failures === 0 ? 0 : 1)
