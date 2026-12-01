/**
 * Luwi 的 CSS 覆盖层 (2.7.8 批次 4, D8 = b)
 *
 * **只写选择器与样式** —— 不复制组件、不 monkey-patch JS、不改上游任何一个字节。这样这一层随时能
 * 整块撤掉: 上游哪一条修好了, 把对面那一段删掉就行 (每一段都写着"什么时候可以删")。
 *
 * 三条纪律:
 *
 * 1. **选择器优先挑上游自己写的 `data-*` 属性与自家类名** (`[data-files-path]` / `.mneme-*`), 那些是
 *    作者有意命名的东西; dsh 前端那套 `_path_1kiio_3` 是 CSS module 的哈希类名, 只在没有别的抓手时
 *    才用, 而且**它一变我们的补丁就静默失效** —— 所以 `tools/check-ui-fix.mjs` 会拿这里出现的每一个
 *    选择器去已构建的产物里 grep 一遍, 一个都命中不了就红
 * 2. 每段都要能用一句话说清"量到的现象是什么、哪一个数说明的", 不许照着猜测写
 * 3. 一律挂 `@media` 或收窄到某一处, **别在桌面宽度上也生效** —— 这一层是给手机屏幕补的
 *
 * 量到的现场 (2026-10-17, 模拟器 `Luvi_API36` 412 dp 宽 / 真机 22041216C 393 dp 宽, 全部由 CDP
 * 的 `getBoundingClientRect()` 读出来, 不是看图猜的):
 *
 * - **记忆面板 (dsh-mneme)**: `.mneme-overlay` 是 `width: min(1240px, calc(100vw - 88px))` = **326**,
 *   而它里面 `.mneme-xmain` 是两列写死宽度的横排 —— `.mneme-xside` **236** + `.mneme-xside--filter`
 *   **214** = **450**, 于是右列被裁掉 **89 px**: 截图上是 `Importance / ★3-` 与 `All` 那颗
 *   chip 断在半截, 标签栏的 `Settings` 也只剩 `Sett`. 同一层里 `.mneme-vtabs` 是 **414** 宽压在
 *   **324** 的容器里, 两头都出界
 * - **文件面板的路径行**: 上游给的是"尾部对齐 + 左端淡出" (`justify-content: flex-end` 加
 *   `[data-path-clipped]` 的 28px 渐变), 412 dp 上那条路径文字 **427 px** 宽、左边 **65 px** 是
 *   看不见的 (截图从 `ted/0/Android/…` 那种半截开始); `title` 上有全路径, 但触屏上没有 hover
 *
 * **这一份不是普通的 ESM**: dsh 的客户端模块是按 `window.__ModuleLoader__.load({ id, factory })`
 * 装载的 (与 `dsh-web-mobile` / `dsh-mneme` 那些 `lib/client.js` 同一个形状), 写成 `export ...`
 * 会被当成经典脚本解析, 报一句 `SyntaxError: Unexpected token 'export'` —— 2026-10-17 在模拟器上
 * 就是这么趴下的 (`web boot: 1 entry did not activate`, 页面上却什么都看不见)
 */
window.__ModuleLoader__.load({
  id: 'luwi-ui-fix',
  factory: () => {
    var module = { exports: {} }
    var exports = module.exports

    /** 窄屏的门槛: 记忆面板那两列加起来 450, 加边框与控制留白, 720 以下就放不下了 */
    var NARROW = '(max-width: 720px)'

    // 每条覆盖都带 `!important`: 我们这一段 <style> 与上游那几个客户端包同优先级, 谁先插进来不由我们
    // 决定, 而这一层本来就是"非要压过上游"的那一层 —— 这是唯一能保证顺序的地方, 不是偷懒
    var CSS = [
      '/* ── 一、记忆面板: 两列改成一列叠起来 ────────────────────────────────────────',
      '   量到: 450 px 的内容塞进 326 px 的卡片, 右列 89 px 被 overflow:hidden 裁掉',
      '   什么时候可以删: 上游把 .mneme-xmain 改成分支宽度 (或给 .mneme-xside--filter 一个 wrap 规则) 之后',
      '*/',
      '@media ' + NARROW + ' {',
      '  .mneme-overlay {',
      '    width: calc(100vw - 24px) !important;',
      '    height: calc(100vh - 40px) !important;',
      '  }',
      '  /* 四颗标签加起来 414, 卡片只有 326: 让它自己横着滚, 而不是两头出界 */',
      '  .mneme-vtabs {',
      '    min-width: 0 !important;',
      '    overflow-x: auto !important;',
      '    scrollbar-width: none;',
      '  }',
      '  .mneme-vtabs::-webkit-scrollbar {',
      '    display: none;',
      '  }',
      '  .mneme-vtab {',
      '    flex: 0 0 auto !important;',
      '    padding: 0 8px !important;',
      '  }',
      '  /* 两列 / 三列一律各自占满一行 —— 用 flex-wrap 而不是写死顺序, 那一层里到底几个孩子交给上游 */',
      '  .mneme-xmain {',
      '    flex-wrap: wrap !important;',
      '    overflow-y: auto !important;',
      '  }',
      '  .mneme-xside,',
      '  /* 0.12.0 起面板里已经没有 `--filter` 那一列 (筛选项挪进了检索栏与重要性行), 所以这里只剩',
      '     一个抓手; 老版本装回来时它会退化成"只处理主列", 不影响可用性 */',
      '  .mneme-xside {',
      '    flex: 1 1 100% !important;',
      '    width: auto !important;',
      '    border-right: 0 !important;',
      '  }',
      '  /* 结果那一栏要有下限高度, 否则叠起来之后被挤成一条 */',
      '  .mneme-xbrowse {',
      '    flex: 1 1 100% !important;',
      '    width: 100% !important;',
      '    min-height: 300px !important;',
      '  }',
      '}',
      '',
      '/* ── 二、文件面板的路径行: 折成两行, 别再裁掉开头 ────────────────────────────',
      '   量到: 文字 427 px 宽、容器 346 px, 左端 65 px 藏在 overflow 后面, 只剩 28 px 的淡出提示',
      '   什么时候可以删: 上游自己改成折行 / 头尾各留锚点之后',
      '*/',
      '@media ' + NARROW + ' {',
      '  span[data-files-path] {',
      '    justify-content: flex-start !important;',
      '    white-space: normal !important;',
      '    overflow-wrap: anywhere !important;',
      '    line-height: 1.4;',
      '    max-height: 2.8em !important;',
      '    -webkit-line-clamp: 2;',
      '    -webkit-box-orient: vertical;',
      '    display: -webkit-box !important;',
      '    -webkit-mask-image: none !important;',
      '    mask-image: none !important;',
      '  }',
      '}',
      '',
      '/* ── 三、键盘让位: 壳自己收一截, WebView 尺寸一次都不动 (2026-11-22) ──────────',
      '   量到: 宿主以前按 IME inset 逐帧缩 WebView (一次呼键盘二十来次 resize: 换 surface + 全页',
      '   重排 + 重栅格 —— 那就是"呼出键盘卡一下"的现场), 而 dsh-web-mobile 的手机壳把',
      '   `html [data-mobile-nav="frame"]` 的高度写死成 --dsha-mobile-visible-vh (= 视口高), 于是',
      '   "键盘抬起来"在页面这一侧根本没有入口。这里补上那个入口: 宿主推 dp 过来 (见 installIme',
      '   与 HostScreen 的 ImeLiftPusher), 页面从壳的高度里减掉它 —— 与门户 `--lwp-ime` 同一套',
      '   什么时候可以删: 插件自己收下宿主推来的键盘高度 (那时这两条与之重复)',
      '*/',
      '  html[data-lw-ime="on"] [data-mobile-nav="frame"] {',
      '    height: calc(var(--dsha-mobile-visible-vh, 100dvh) - var(--lw-dsh-ime, 0px)) !important;',
      '  }',
      '/* 没有那一层壳 (插件没挂 / 宽屏平板 / 将来的布局换了): 退到 #root 的内边距, 照样不缩 WebView */',
      '  html[data-lw-ime="on"] #root:not(:has([data-mobile-nav="frame"])) {',
      '    box-sizing: border-box !important;',
      '    padding-bottom: var(--lw-dsh-ime, 0px) !important;',
      '  }',
      '/* 壳比视口矮了, 键盘底下那一条露的是 body 底色: 画成 dsh 的页面色, 别露白 */',
      '  html[data-lw-ime="on"] body {',
      '    background: var(--dsw-alias-bg-base, #fff) !important;',
      '  }',
      '',
      '/* ── 五、回形针那层「上传图片 / 上传附件」菜单永不显示 (2026-12-01 主人) ──────────',
      ' *',
      ' * 回形针点击已经由下面的 installPaperclip 拦在 capture 阶段直开附件 input, 但 dsh-web-mobile',
      ' * 那张浮层仍可能在**返回选择器时**闪一下 (它挂在 document.body, 走 pointerdown + 自身计时链),',
      ' * capture click 拦不全。这里把浮层与它的 backdrop 直接藏掉 —— 不管哪条路径触发, 全过程都不显示。',
      ' * 抓手用上游有意命名的 `data-mobile-nav` props (file-picker / file-picker-backdrop), 换语言不失效。',
      ' * 上游哪天去掉这张菜单了, 这两段选择器自然匹配不到, 留着无害。',
      ' */',
      '  [data-mobile-nav="file-picker"],',
      '  [data-mobile-nav="file-picker-backdrop"] {',
      '    display: none !important;',
      '  }',
      '',
    ].join('\n')

    /** 注入一次样式表, 交回一个"把这段样式摘掉"的函数 (cordis 的 effect 认这个形状) */
    function install() {
      var tag = document.createElement('style')
      tag.dataset.luwiUiFix = '2.7.8'
      tag.textContent = CSS
      document.head.appendChild(tag)
      return function () {
        tag.remove()
      }
    }

    /**
     * 键盘高度那一条 (2026-11-22): 宿主推 dp 过来, 这里只写 `<html>` 上的两个东西
     *
     * 宿主以前是自己按 IME inset 逐帧缩 WebView, 逐帧 resize = 逐帧换 surface + 全页重排,
     * 就是"呼出键盘卡一下"的现场; 现在与门户同一套 —— **WebView 一次都不动**, 上移只发生在
     * 页面里 (上面第三节那两条选择器)。
     *
     * 上限按视口 75% 夹一下: 万一单位又搞错 (922 设备像素当 CSS px 写下来过一次), 最坏是
     * "抬多了", 不是整块输入区被顶到顶栏下面。
     */
    function installIme() {
      var root = document.documentElement
      function applyIme(px) {
        var viewport = window.innerHeight > 0 ? window.innerHeight : 0
        var raw = Math.max(0, Math.round(Number(px) || 0))
        var next = viewport > 0 ? Math.min(raw, Math.round(viewport * 0.75)) : raw
        if (next !== raw) console.log('[luwi-ui-fix] ime lift clamped ' + String(raw) + ' -> ' + String(next))
        root.style.setProperty('--lw-dsh-ime', String(next) + 'px')
        // 一次起落只写两处 style / 属性, 不重建 DOM, 也不碰任何 React 状态
        if (next > 0) root.setAttribute('data-lw-ime', 'on')
        else root.removeAttribute('data-lw-ime')
        return true
      }
      window.__LUWI_IME__ = applyIme
      return function () {
        delete window.__LUWI_IME__
        root.removeAttribute('data-lw-ime')
        root.style.removeProperty('--lw-dsh-ime')
      }
    }

    /**
     * 回形针直接进「附件」 (2026-12-01 主人: "可以留回形针, 但点击直接进入选择附件即可,
     * 不再出现图片和附件的选择")
     *
     * 真机 CDP + 截图查实: 那颗 `button[data-mobile-nav="file-upload"]` (aria-label「添加文件」)
     * 点下去**先弹一张菜单** —— 「上传图片」/「上传附件」两项, 而不是直接开 file input。
     * 这层菜单就是主人要去掉的那一档。菜单后面常驻两颗 input:
     *
     *   <input type="file" multiple hidden>                          ← 上传附件 (accept 属性**不存在**, 多选)
     *   <input type="file" accept="image/*" data-reverse-upload hidden> ← 上传图片 (生图那颗, 别动)
     *
     * 所以做法是: 在 **capture 阶段**接住回形针这一下, `preventDefault` + `stopPropagation` 不让菜单弹,
     * 直接 `click()` 那颗 multiple input。用户手势还在这一拍的调用栈里, WebView 认这次 click。
     *
     * 抓手用 `data-mobile-nav="file-upload"` (上游有意命名的 props, 换语言不失效), 不用 `title` 中文
     * 或 CSS module 哈希类名。附件 input 用 `input[type=file][multiple]:not([accept])` —— 它压根没有
     * accept 属性 (`getAttribute('accept')` 返回 null), 写成 `[accept=""]` 永远匹配不到。
     */
    function installPaperclip() {
      var CLIP = 'button[data-mobile-nav="file-upload"]'
      var ATTACH = 'input[type=file][multiple]:not([accept])'
      function onClick(event) {
        var target = event.target
        if (!target || typeof target.closest !== 'function') return
        if (!target.closest(CLIP)) return
        var input = document.querySelector(ATTACH)
        if (!input) return
        event.preventDefault()
        event.stopPropagation()
        input.click()
      }
      document.addEventListener('click', onClick, true)
      return function () {
        document.removeEventListener('click', onClick, true)
      }
    }

    function apply(ctx) {
      // 客户端这份 context 有 effect; 万一哪天没有, 至少样式还在 (那也仍然只是一个 <style>)
      if (ctx && typeof ctx.effect === 'function') {
        ctx.effect(install)
        ctx.effect(installIme)
        ctx.effect(installPaperclip)
      } else {
        install()
        installIme()
        installPaperclip()
      }
    }

    exports.apply = apply
    exports.inject = []
    return module.exports
  },
})
