// T6 判据: lw_bili 这五个只读 op 的接线与算法
//
// 跑法: node tools/check-bili.mjs
// 只看源码, 不发真请求 (真请求要网络和账号, 那是真机那一步)
import { readFileSync, readdirSync } from 'node:fs'

/** T7: 工具定义搬到了 host-plugin/lw/*.mjs, 判据查「说明里有没有这句」时要把四份一起看 */
const LW_GROUPS = ['core', 'screen', 'media', 'feed']
const lwText = () => {
  try {
    return LW_GROUPS.map((g) => readFileSync(new URL(`../host-plugin/lw/${g}.mjs`, import.meta.url), 'utf8')).join('\n')
  } catch { return '' }
}

import { createHash } from 'node:crypto'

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
const plugin = read('host-plugin/index.mjs') + lwText()
const bridge = read('app/src/main/java/io/github/yuloong07star/luwi/channel/PrivilegedBridge.kt')
const wbi = read('app/src/main/java/io/github/yuloong07star/luwi/bili/BiliWbi.kt')
const http = read('app/src/main/java/io/github/yuloong07star/luwi/bili/BiliHttp.kt')
const rows = read('app/src/main/java/io/github/yuloong07star/luwi/bili/LwBili.kt')
const cache = read('app/src/main/java/io/github/yuloong07star/luwi/bili/BiliCache.kt')
const tests = read('app/src/test/java/io/github/yuloong07star/luwi/bili/BiliWbiTest.kt')
const gradle = read('app/build.gradle.kts')

console.log('一 · 接线')
check('工具注册了 lw_bili', /'lw_bili',/.test(plugin), true)
check('它走 bili 这个通道 op', /'bili',\n\s*\{/.test(plugin), true)
check(
  '五个 op 都在枚举里',
  ['hot', 'feed', 'up', 'video', 'search'].filter((one) => plugin.includes(`'${one}'`)).length,
  5,
)
check('主动开口只读登记了这五个', /'lw_bili', new Set\(\['hot', 'feed', 'up', 'video', 'search'\]\)/.test(plugin), true)
check('桥上有 bili 分支', /"bili" -> appContext \{ context ->/.test(bridge), true)
check('桥上真的调 app 侧实现', /LwBili\.run\(context, request\)/.test(bridge), true)

console.log('二 · 源文件')
const files = readdirSync('app/src/main/java/io/github/yuloong07star/luwi/bili').filter((f) => f.endsWith('.kt'))
check('bili 包五个文件', files.sort(), ['BiliCache.kt', 'BiliFormat.kt', 'BiliHttp.kt', 'BiliWbi.kt', 'LwBili.kt'])
check('没有任何 B 站第三方库依赖', /bilibili|bili-java|biliapi/i.test(gradle), false)

console.log('三 · wbi 签名')
const table = wbi.match(/intArrayOf\(([\s\S]*?)\)/)
const numbers = table ? table[1].split(',').map((one) => one.trim()).filter(Boolean) : []
check('mixin 表 64 项', numbers.length, 64)
check('表头尾是 46 与 52', [numbers[0], numbers[63]], ['46', '52'])
check('参数按名字排', /all\.keys\.sorted\(\)/.test(wbi), true)
check('过滤站点忽略的四个字符', /!'\(\)\*/.test(wbi) || /"!'\(\)\*"/.test(wbi), true)
check('末尾拼 w_rid', /w_rid=\$\{md5Hex\(query \+ key\)\}/.test(wbi), true)
check('md5 取十六进制小写', /getInstance\("MD5"\)/.test(wbi) && /padStart\(2, '0'\)/.test(wbi), true)
check('空格编成 %20', /replace\("\+", "%20"\)/.test(wbi), true)

// 同一份算法的参照实现: 只用来核对 Kotlin 单测里那两条 golden 没有写错
const TAB = numbers.map(Number)
const mixin = (img, sub) => {
  const stem = (url) => url.substring(url.lastIndexOf('/') + 1).split('.')[0]
  const orig = stem(img) + stem(sub)
  return TAB.slice(0, 32).map((index) => orig[index] ?? '').join('')
}
const sign = (params, key, at) => {
  const all = { ...params, wts: String(at) }
  const query = Object.keys(all)
    .sort()
    .map((one) => `${encodeURIComponent(one)}=${encodeURIComponent(String(all[one]).replace(/[!'()*]/g, ''))}`)
    .join('&')
  return `${query}&w_rid=${createHash('md5').update(query + key).digest('hex')}`
}
const img = 'https://i0.hdslb.com/bfs/wbi/7cd084941338484aae1ad9425b84077c.png'
const sub = 'https://i0.hdslb.com/bfs/wbi/4932caff0ff746eab6f01bf08b70ac45.png'
const key = mixin(img, sub)
check('Kotlin 单测里的 mixin 与参照实现一致', tests.includes(`"${key}"`), true)
check(
  'Kotlin 单测里的第一条签名与参照实现一致',
  tests.includes(sign({ bvid: 'BV1w3kszwEP1' }, key, 1_700_000_000)),
  true,
)
check(
  'Kotlin 单测里的第二条签名与参照实现一致',
  tests.includes(sign({ keyword: '仙剑 四', page: '1', search_type: 'video' }, key, 1_700_000_000).slice(0, 60)),
  true,
)

console.log('四 · 取数与退避')
check('三个 UA 换着用', (http.match(/Android 1[34]|iPhone OS/g) ?? []).length >= 2, true)
check('退避三档 30s / 2min / 5min', /longArrayOf\(30_000L, 120_000L, 300_000L\)/.test(http), true)
check('连 5 s / 读 8 s', /connectTimeout\(5,/.test(http) && /readTimeout\(8,/.test(http), true)
check('一律带站点 Referer', /https:\/\/www\.bilibili\.com\//.test(http), true)
check('指纹 cookie 取一次存下来', /finger\/spi/.test(http) && /buvid3=/.test(http), true)

console.log('五 · 回执与缓存')
check('最多列 6 条', /MAX_ROWS = 6/.test(rows), true)
check('每条都带尾注指路', rows.includes('要看某条用 lw_bili op=video bvid'), true)
check('热门 12 分钟', /"hot" -> 12L \* 60L \* 1000L/.test(rows), true)
check('首页推荐与搜索 5 分钟', /"feed", "search" -> 5L \* 60L \* 1000L/.test(rows), true)
check('up 与单视频 30 分钟', /else -> 30L \* 60L \* 1000L/.test(rows), true)
check('缓存落在 dsh-home 下', /"dsh-home"\), "lw"\)/.test(cache) && /"bili\/cache"/.test(cache), true)

console.log('五 · 回执与缓存 (补)')
// 2026-12-06 审出: noteOk 曾无条件清零退避、失败回执曾误报 ok=true —— 钉住这两条别回退
check('退避不被风控清零 (noteOk 只在成功分支)', [
  rows.includes('if (text.startsWith(FAIL_MARK))'),
  rows.includes('cache.put(key, text)'),
  rows.includes('http.noteOk()'),
  rows.indexOf('if (text.startsWith(FAIL_MARK))') < rows.indexOf('http.noteOk()'),
  rows.indexOf('cache.put(key, text)') < rows.indexOf('http.noteOk()'),
], [true, true, true, true, true])
check('失败回执 ok=false (answer 显式收 ok)', [
  rows.includes('ok: Boolean = true'),
  rows.includes('put("ok", ok)'),
  rows.includes('ok = false'),
], [true, true, true])

console.log('六 · 只读')
const writePaths = ['/x/v2/reply/add', 'coin/add', 'thumbup', 'favorite/add', 'archive/add', 'creative']
check('源码里没有任何写接口', writePaths.filter((one) => rows.includes(one)).length, 0)
check('工具描述里写清了只读', /no like, no coin|Nothing here writes/.test(plugin), true)

console.log(
  failures === 0
    ? `\nT6 的五个 op 接线对, 签名与参照实现一致, ${checks} 条判据全过`
    : `\n${failures} / ${checks} 条判据不过`,
)
process.exit(failures === 0 ? 0 : 1)
