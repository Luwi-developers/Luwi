// test/reverse-cadence.test.mjs — 两条"改回去就复发"的坑 (2026-11-29)
//
//  ① 对端那几条路由必须 `auth: 'anonymous'`: dsh 基座 11-23 起给每条路由加了鉴权策略,
//     缺省 `required` = 必须带本机浏览器的会话 cookie —— 手机只带 Bearer 令牌, 会在
//     **进 handler 之前**被 401 `unauthorized` 挡掉, 终端永远「电脑没连上」
//  ② 对端口子的修补必须是自适应节拍: 桌面宿主 `--port 0` 每趟换端口, 挂载第一拍常常还没有
//     `webServer.port`; 固定 60 s 的节拍会让重启后干等一分钟, 于是人只好手动跑脚本
//
// 这一份只读源码做不变量断言 (行为本身靠 `lw-reverse` 那六个真跑用例与真机读数), 因为
// 这两处都是"接线", 没有可以在进程外直接调用的纯函数。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('every peer route opts out of the browser-session gate', async () => {
  const source = await read('lib/luwi-peer-runtime.mjs')
  const routes = (source.match(/^        path: '\/luwi-sync\/peer/gmu) ?? []).length
  const open = (source.match(/^        auth: 'anonymous',$/gmu) ?? []).length
  assert.ok(routes >= 4, `expected at least four peer routes, found ${routes}`)
  assert.equal(open, routes, 'a peer route without auth: anonymous is refused with 401 before its handler runs')
})

test('the reverse repair runs on an adaptive cadence', async () => {
  const source = await read('index.mjs')
  assert.match(source, /const REVERSE_FAST_SECONDS = 2\b/u)
  // 稳态缺省 10 s (老值 60 s), 下限跟着快拍走
  assert.match(source, /reverseCheckSeconds\s*>=\s*REVERSE_FAST_SECONDS[\s\S]{0,160}?:\s*10\b/u)
  // 端口还没 listen 时也要快拍重问, 而不是干等一整拍
  assert.match(source, /if \(pcPort <= 0\) \{\n\s+schedule\(REVERSE_FAST_SECONDS\)/u)
  // 修完 / 没修成都要快拍复核, 稳住了才回慢节拍
  assert.match(source, /schedule\(result\.ok && result\.attempts === 0 \? checkSeconds : REVERSE_FAST_SECONDS\)/u)
  // 快拍下同一句只记一次
  assert.match(source, /const logOnce = /u)
  // 固定节拍那条老路已经换掉
  assert.ok(!/setInterval\(\(\) => \{ void tick\('poll'\) \}/u.test(source), 'the fixed interval tick is gone')
})
