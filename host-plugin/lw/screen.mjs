/**
 * Luwi 的 screen 类工具 (23 个) —— 2026-12-06 T7 从 host-plugin/index.mjs 拆出来。
 *
 * `index.mjs` 在模块末尾把这些数组汇总成 `TOOLS` 再注册; 这里不 import index.mjs,
 * 需要的函数与常量由 kit 传进来 (避免循环依赖, 也让 index.mjs 只剩装配)。
 */

export function tools(kit) {
  const {
    DEFAULT_SWIPE_MS,
    DISPLAY_ID,
    NOTE,
    SHOT_PARAMS,
    WAIT_TEXT_POLL_MS,
    exploreRun,
    lastShotFrames,
    tapEffectLog,
  } = kit
  const {
    answerOf,
    attachPictures,
    batchHint,
    call,
    cameraBusyRefusal,
    cameraLook,
    claimCamera,
    closestReadLines,
    defineTool,
    displayWhere,
    drop,
    emptyScreenNote,
    exploreMemoryDelivered,
    exploreMemoryEffect,
    exploreMemoryNote,
    exploreMemoryOnDisplayPkg,
    exploreMemorySeen,
    exploreMemoryTapText,
    exploreNoteCreatedScreen,
    formatCreated,
    formatGesture,
    formatLaunched,
    formatMs,
    formatOcr,
    formatPressed,
    formatReleased,
    formatResized,
    formatScreens,
    formatScreenshot,
    formatTyped,
    formatUi,
    gapText,
    gridOf,
    holdMs,
    holdParameter,
    namedTapReport,
    normalizeLens,
    request,
    said,
    sameFrameNote,
    sessionIdOf,
    shotKeyOf,
    shotPicturesOf,
    simpleTool,
    tapAnchorMismatch,
    tapAnchorMismatchAnswer,
    tapByReading,
    tapDisplayId,
    tapEffectBrake,
    tapEffectBrakeAnswer,
    tapEffectCheck,
    tapEffectLabelAt,
    tapEffectNodeAt,
    tapEffectSnapshot,
    tapNameMatches,
    tapPrecheck,
    tapPrecheckCandidatesAnswer,
    tapPrecheckGeometry,
    tapReadingAnswer,
    tapSkipAnswer,
    thenChainedTap,
    warn,
  } = kit
  const hostCtxOf = () => kit.hostCtx

  return [
  defineTool({
    name: 'lw_look',
    description:
      'Look through the camera in ONE call: opens this phone\'s own camera inside the app if it is not '
      + 'up yet, takes frames straight off it (no screen is created, no camera app is launched, no '
      + 'screenshot is taken), and hands you the pictures themselves — no separate read_image step for '
      + 'each one. In video mode use this instead of lw_screen + lw_ui + lw_screenshot. Either camera '
      + 'works and the choice sticks (see the lens parameter). **How many frames and how far apart are '
      + 'the user\'s settings** (the app\'s "Video recognition" section: frames per look, ms between '
      + 'frames, capture quality) and this call takes those as its defaults — do not name a number '
      + 'unless the user asked for something different in so many words. A first look is usually '
      + `${SHOT_PARAMS.look.framesDefault} frames; if that leaves you unsure, look ONE more time `
      + `(${SHOT_PARAMS.look.secondLook} frames), and that is the second and last group — `
      + `${SHOT_PARAMS.look.groups} groups is the ceiling. If the second look still does not settle `
      + 'it, say what you cannot see and ask for a single adjustment; never guess, and never ask for '
      + `a third group. ${SHOT_PARAMS.look.movingFrames} frames is for something that is moving, `
      + 'not for a first look. **In video mode "the screen" means this camera picture and nothing '
      + 'else**: the screen tools (lw_screenshot, lw_ui, lw_ocr, lw_tap and the rest) are refused '
      + 'while that mode is on, so when the user means the display in their hand, switch back to '
      + 'phone mode first (lw_mode {mode:"phone"}) and take the screenshot there. **The user decides whether '
      + 'these frames also come back as one grid** (the same settings section, "one grid per look"): '
      + 'when that is on, the FIRST picture in this result is that grid and the full frames follow it '
      + '— read the grid to see what moved between frames, and go to a full frame when a cell is too '
      + 'small to read. The answer also says how far apart '
      + 'the frames actually came out: a capture costs a couple of hundred ms by itself, so the gap is '
      + 'often longer than the setting asks for, and that measured number is what your timeline is.',
    parameters: {
      frames: {
        type: 'integer',
        description: 'How many frames, only when the user asked for a specific number: otherwise leave'
          + ` it out and the app's setting is used (${SHOT_PARAMS.look.framesDefault} by default,`
          + ` up to ${SHOT_PARAMS.look.framesMax})`,
      },
      intervalMs: {
        type: 'integer',
        description: 'Milliseconds between frames, only when the user asked for a specific spacing:'
          + ` otherwise leave it out and the app's setting is used (${SHOT_PARAMS.look.intervalDefaultMs}`
          + ` by default, ${SHOT_PARAMS.look.intervalMinMs} to ${SHOT_PARAMS.look.intervalMaxMs} is what`
          + ' this device can do)',
      },
      sheet: {
        type: 'boolean',
        description: 'Also lay these frames out as one grid picture, overriding the setting for this'
          + ' one call. The setting already decides it in the app, so only name it when the user asks'
          + ' for the other behaviour right now',
      },
      lens: {
        type: 'string',
        description: '"front" when the user wants to be seen (a selfie, "look at me", "what do I look '
          + 'like"): it is the camera pointing at the user. "back" (the default) for what is in front '
          + 'of the phone. The choice sticks across looks, so name it whenever the user changes which '
          + 'way the phone is pointing',
      },
      note: NOTE,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          // 每一张的 attachment ref (store 给的那个对象): render 里原样包成图块
          // additionalProperties 必须显式写出来 —— dsh-tools 在 defineTool 那一刻就编译 schema,
          // 少了它整份插件 import 就失败 (手机上表现成"1 entry did not activate")
          images: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: value.text }]
        for (const image of Array.isArray(value.images) ? value.images : []) {
          blocks.push({ type: 'image', attachment: image })
        }
        return blocks
      },
    },
    async execute(args, exec) {
      // 相机是**一台** (需求 3): 别场占着就在这一步停下, 一次都不碰相机。guard 已经拦过一次, 而这里
      // 是真正落账的那一步 —— 再查一次是为了把 guard 与落账之间那一瞬收紧 (两场同时穿过去的窗口)
      const session = sessionIdOf(exec)
      const busy = session === null ? null : await claimCamera(session, normalizeLens(args?.lens))
      if (busy !== null) return { text: cameraBusyRefusal(busy, 'lw_look'), images: [] }
      // **张数的缺省在设置页**, 不在这里: 主人 2026-10-06 加了「视频识别」那一段 (张数 / 间隔 /
      // 清晰度), 而这三个数只有应用那一侧读得到 —— 所以先问一次相机状态。同一次调用里只问一次,
      // 不跨调用缓存: 主人改完设置马上就该生效, 而多一次几百微秒的桥调用值这个价
      const look = await cameraLook()
      const frames = Math.max(
        SHOT_PARAMS.look.framesMin,
        Math.min(SHOT_PARAMS.look.framesMax, args?.frames ?? look.count),
      )
      // 拼不拼网格: 设置页那个开关是缺省, 而模型可以就这一次点名要另一种 (args.sheet)
      const wantGrid = typeof args?.sheet === 'boolean' ? args.sheet : look.sheet
      // 视频模式看的**就是我们自己开的那台摄像头**: 预览画在手机上一块小窗里, 抓帧走 ImageReader
      // (2026-10-05 起不再借虚拟屏与相机应用 —— 那条路要起一个别人的进程、再截屏、再把 PNG 读回来,
      // 而这条路一次 capture 是两百多毫秒, 而且相机就握在自己手里)
      //
      // `lens` 原样交给应用那一侧: 换一头要收一次再开一次 (前后摄是两个设备), 而那件事只有它知道
      const request = { op: 'snapshot', count: frames }
      if (args?.intervalMs !== undefined) request.intervalMs = Number(args.intervalMs)
      if (args?.lens) request.lens = String(args.lens).trim().toLowerCase()
      const shot = await call('camera', request)
      // 续期, 并顺手把量到的镜头那一头写进占用表 (调用里没点名时, 只有应用那一侧知道现在在哪一头)。
      // 这一笔的返回值**不报**: 走到这里帧已经抓完了, 而"这一瞬被别人抢了"那条路要两场同时取景才撞得
      // 上 —— 表上留谁由最后一次写入决定, 而 20 分钟那条超时兜底
      if (session !== null) await claimCamera(session, normalizeLens(shot?.lens) || normalizeLens(args?.lens))
      // **应用那一侧回的 `paths` 是一条逗号连成的字符串, 不是数组** (2026-10-10 主人查出来的那条:
      // 同一秒磁盘上落了四张 cam-*.jpg, 而回执写着 "0 frame(s)")。两种形状都认 —— 少了这一条,
      // 图拍到了、落了盘, 也会被读成"零帧"
      const rawPaths = shot?.paths
      const paths = (Array.isArray(rawPaths) ? rawPaths : String(rawPaths ?? '').split(','))
        .map((path) => String(path).trim())
        .filter((path) => path)
      // **间隔要报量到的那个数**: 一次抓帧本身两三百毫秒, 所以"要了 200ms 而实际每拍 420ms"是常态。
      // 报"要的那个数"就是一句假话, 而模型接下来会拿它当时间轴用
      const gaps = gapText(shot?.offsets, shot?.elapsedMs, paths.length)
      const text = `camera: ${shot?.lens ?? '?'} lens, ${shot?.shot ?? '?'},`
        + ` ${paths.length} frame(s) in ${shot?.elapsedMs ?? '?'}ms`
        + (shot?.intervalMs ? `, asked ${shot.intervalMs}ms apart` : '')
        + (gaps ? `, measured ${gaps}` : '')
      if (!paths.length) return { text, images: [] }
      try {
        // **要拼网格时那一张先交出去** (主人 2026-10-06 要的开关): 一次读图换掉十来次, 而它每一格
        // 都是缩略图 —— 所以那几张原图照旧跟在后面, 格子看不清时还能看原图
        const grid = wantGrid && paths.length > 1 ? await gridOf(paths) : null
        const wide = grid?.buffer ?? null
        // 网格那一张是**手里的字节** (它没落过盘), 后面几张原图是盘上的路径 —— 两种形状一起交出去
        const { images, note } = await attachPictures(
          wide ? [{ data: wide, name: 'look-grid.jpg' }, ...paths] : paths,
        )
        // 这一句**不带 `${text}`**: 下面那行回执已经把它写在最前面了, 带上就是同一句念两遍
        const lead = wide
          ? `\nFirst picture: all ${paths.length} frames as one ${grid.columns}x${grid.rows} grid`
            + ` (${(grid.bytes / 1024).toFixed(1)} KB, in the order they were taken); the ${paths.length}`
            + ' full frames follow it.'
          : ''
        return {
          text: images.length
            ? `${text}${lead}\n${images.length} picture(s) are in this result already.`
            : `${text}${lead}\n(the pictures are at those paths; read them with read_image${note ? `: ${note}` : ''})`,
          images,
        }
      } catch (error) {
        // 附件通路出问题时**退回老路**: 说清路径让模型自己读, 不假装图已经给出去了
        return {
          text: `${text}\n(the pictures could not be attached to this result: ${error?.message ?? error};`
            + ' read them with read_image)',
          images: [],
        }
      }
    },
  }),
  defineTool({
    name: 'lw_screen',
    description:
      'List the screens this device can be asked to act on: the phone\'s own screen, and every '
      + 'virtual screen the host is running. A virtual screen is a separate Android display with '
      + 'its own size, its own apps and its own picture, and it keeps running whether or not the '
      + 'phone is showing it. Call this before any other lw_ tool that acts on a screen: the '
      + 'displayId it reports is what those calls name, and the size it reports is the coordinate '
      + 'space their points are in. Display 0 is the phone\'s own screen, the one a person is '
      + 'holding - it is always there, and nothing can be created or released there. Unless the '
      + 'user asked for that screen in so many words, work on a '
      + 'virtual one instead: it is theirs to keep using, and only a screen of ours can be given '
      + 'the shape an app wants (lw_screen_create, then lw_screen_resize or lw_screen_rotate). Two '
      + 'things here are not yours to undo: a screen you were working '
      + 'on may be missing, and a screen may say its control is paused. A paused screen says so in '
      + 'this list; a missing one does not, but a call naming its id answers with the reason - the '
      + 'user closed it from the phone, or an agent closed it with lw_screen_release, which may '
      + 'have been another session, since screens are shared. In every one of those cases stop, say '
      + 'which screen it is, and ask the user what they want instead of retrying or carrying on '
      + 'with a different screen.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      return formatScreens(await call('screen'))
    },
  }),
  defineTool({
    name: 'lw_screen_create',
    description:
      'Create a virtual screen on the Android device and answer with its displayId. **Up to four '
      + 'virtual screens exist at once, and creating one never closes another**: every screen you '
      + 'made keeps running, and each is released by naming its own displayId (lw_screen lists them '
      + 'all, with the names they were given). A create beyond that limit is refused rather than '
      + 'taking a screen away - release the one you are done with first. This is the '
      + 'usual way to work: a screen of its own leaves the phone in the user\'s hands, where '
      + 'acting on display 0 would take it away from them. The screen '
      + 'starts empty: nothing is drawn on it until an app is launched onto it with lw_launch, and '
      + 'the apps you launch stay on the display you launched them on - so **give launch=<app> when '
      + 'you already know what the screen is for**, and read the answer either way: an empty screen '
      + 'is black, and a black screenshot is not a failure. Give it a name if you like - it is '
      + 'only the label every answer uses. Width, height and dpi default '
      + "to the device's own screen, so leave them out to get a screen the size of the phone, and "
      + 'give them when you already know the shape the app wants - a game or any other '
      + 'landscape-only app wants a width larger than its height, and an app that declares an '
      + 'orientation of its own is left in a band in the middle of a screen shaped the other way '
      + 'rather than laid out to fill it. It is '
      + 'not final either way, since lw_screen_resize and lw_screen_rotate change a screen that '
      + "already exists with its apps still running. The phone's own screen is not created here: "
      + 'it is displayId 0 and it is always there.',
    parameters: {
      name: {
        type: 'string',
        description: 'What to call this screen, for example the app you mean to put on it',
      },
      launch: {
        type: 'string',
        description:
          'An app to start on the screen as soon as it exists, by package or by the name a person'
          + ' uses for it (the same names lw_launch takes). **Give this whenever you already know'
          + ' what the screen is for** - a screen nobody has launched anything onto is black, and a'
          + ' black picture reads like a failure even though everything worked',
      },
      width: {
        type: 'integer',
        description: 'Width in pixels; the device\'s own screen when omitted. Larger than height'
          + ' for a landscape app, smaller for a portrait one',
      },
      height: {
        type: 'integer',
        description: 'Height in pixels; the device\'s own screen when omitted',
      },
      dpi: {
        type: 'integer',
        description: 'Pixel density; the device\'s own density when omitted',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const created = await call('create', drop(args, 'launch'))
      // 探索场成功建屏时把 displayId 记进 `explore.json` 的屏账 (2.8.0 B2-a): 收尾 / 重启那条路
      // 只归还这本账上、且 sessionId 与这一场相同的屏。记账失败不影响建屏本身
      try {
        await exploreNoteCreatedScreen(created, sessionIdOf(exec))
      } catch (error) {
        console.warn(`luwi-channel: the explore screen ledger was not written: ${error?.message ?? error}`)
      }
      const app = (args?.launch ?? '').trim()
      if (app === '') {
        // 建了屏而上面什么都没有: 这句话必须说出来, 否则下一次截图是一张全黑的图, 而那看起来
        // 像"截图坏了" (2026-10-05 主人报的就是这个)
        return `${formatCreated(created)}\n\nNothing is running on this screen: a virtual screen starts`
          + ' empty and shows black until an app is launched onto it (lw_launch with this displayId,'
          + ' or lw_screen_create with launch=<app>). A screenshot of it right now is a black'
          + ' picture, which is not a failure - it is an empty screen.'
      }
      const displayId = Number(created?.displayId)
      if (!Number.isFinite(displayId)) {
        return `${formatCreated(created)}\n\nlaunch=${app} was asked for, but the screen came back`
          + ' without a displayId, so nothing was started on it'
      }
      const launched = await call('launch', { displayId, package: app })
      return `${formatCreated(created)}\n\n${formatLaunched(launched)}`
    },
  }),
  defineTool({
    name: 'lw_screen_resize',
    description:
      'Give an existing virtual screen another size, with whatever is running on it left running. '
      + 'A display\'s size is what an app lays itself out for, so this is how a screen made '
      + 'portrait becomes the landscape one a game wants: the picture cannot be rotated into it. '
      + 'Name the width, the height, the dpi, or as many of those as you mean to change - every '
      + 'one you leave out keeps the value the screen has. The apps on the screen are not '
      + 'restarted: the new size reaches them as a configuration change, so one that follows its '
      + 'screen lays itself out again and fills it, while one that declares an orientation of its '
      + 'own - most system apps are portrait-only - keeps that layout and sits in a band in the '
      + 'middle of the screen instead. Take a fresh picture before '
      + 'reading coordinates off this screen, since every one of them has moved. The phone\'s own '
      + 'screen (displayId 0) has no size of ours to change and is refused.',
    parameters: {
      displayId: DISPLAY_ID,
      width: {
        type: 'integer',
        description: 'The screen\'s new width in pixels; it keeps its own when omitted',
      },
      height: {
        type: 'integer',
        description: 'The screen\'s new height in pixels; it keeps its own when omitted',
      },
      dpi: {
        type: 'integer',
        description: 'The screen\'s new pixel density; it keeps its own when omitted',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const width = Number(args?.width ?? 0)
      const height = Number(args?.height ?? 0)
      const dpi = Number(args?.dpi ?? 0)
      if (!(width > 0 || height > 0 || dpi > 0)) {
        throw new Error('lw_screen_resize needs at least one of width, height or dpi to change')
      }
      return formatResized(await call('resize', drop(args)))
    },
  }),
  defineTool({
    name: 'lw_screen_rotate',
    description:
      'Turn a virtual screen a quarter turn: exactly lw_screen_resize with the width and the '
      + 'height traded for each other. A screen has a shape rather than an orientation of its '
      + 'own, so the two directions are the same turn and there is no clockwise to name. Reach for '
      + 'this when an app turns out to want the other shape - and take a fresh picture afterwards, '
      + 'because what is on the screen is laid out again at the new size rather than rotated, so '
      + 'all of its coordinates move.',
    parameters: {
      displayId: DISPLAY_ID,
      dpi: {
        type: 'integer',
        description: 'The screen\'s new pixel density; it keeps its own when omitted',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return formatResized(await call('resize', { ...drop(args), swap: true }))
    },
  }),
  defineTool({
    name: 'lw_screen_release',
    description:
      'Give one virtual screen back, which takes everything running on it down with it. '
      + 'Irreversible: any app you launched onto that display has to be launched again on a new '
      + 'one. Name the displayId to release - there is no default, because releasing the wrong '
      + 'screen destroys work nobody asked to lose, and displayId 0 is the phone\'s own screen, '
      + 'which cannot be released at all. Screens are shared with every other session on '
      + 'this host, so a screen you did not create for this task is not yours to close: ask the '
      + 'user first. Whoever calls this is recorded as the closer, so a later call on that id is '
      + 'told an agent closed it rather than the user.',
    parameters: { displayId: DISPLAY_ID, note: NOTE },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return formatReleased(await call('release', drop(args, 'note')), args?.note)
    },
  }),
  defineTool({
    name: 'lw_ui',
    description:
      'Read what one screen says: every control on it that has text, a description or an '
      + 'action, each with the rectangle it occupies in the screen\'s own pixels. Works on a '
      + 'virtual screen and on the phone\'s own screen (displayId 0) alike, including what the '
      + 'person holding the phone is looking at. Use this instead '
      + 'of lw_screenshot whenever it answers: the text is exact and the coordinates are exact, '
      + 'while coordinates measured on a picture have been scaled and rounded on the way. Press '
      + 'what it lists with lw_tap(text="..."), which needs no coordinate at all. An app that '
      + 'draws its own interface - a game, Flutter, a canvas or a WebGL view - has no such tree, '
      + 'and this answers that it found nothing: fall back to lw_ocr there, which reads the text '
      + 'off the pixels.',
    parameters: { displayId: DISPLAY_ID },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const result = await call('ui', drop(args))
      // 跨应用记忆 (2.8.1 #36): 这一眼看的是哪个应用, 账上就切到哪个 (切走 / 切回来记在这里)
      // 归属要过 [exploreMemorySeen]: 通知栏 / 权限弹窗 / 桌面与主屏那一块都不算 (审查 M5),
      // 认不下来就交空串, 账上只更新手里这个应用的时间
      exploreMemoryNote(exec, exploreMemorySeen(args?.displayId, result?.package), 'read', '')
      return formatUi(result)
    },
  }),
  defineTool({
    name: 'lw_ocr',
    description:
      'Read the text on a screen from its pixels, or the text in one file the user picked. This is'
      + ' the fallback for a screen whose controls '
      + 'cannot be named: an app that draws its own interface - a game, a Unity or Cocos canvas, a '
      + 'WebGL view - has no control tree, but its text is still on the screen. Every line comes '
      + 'back with the rectangle it occupies in the screen\'s own pixels, so lw_tap(x=..., y=...) '
      + 'can press it; the centre is given too. It reads Chinese and English, and unlike'
      + ' lw_screenshot it does **not** scale the picture '
      + 'down, so small text stays readable. Where it runs depends on where the picture came from:'
      + ' reading a screen (`source=screen`, the default, and `frame` / `virtual`) always runs on'
      + ' the device - those never leave the phone, whatever the settings say. Only a file the'
      + ' person **picked** (`source=upload` with `path`, a path inside the workspace `lw-in/`) may'
      + ' be read in the cloud, and only when they turned on "Cloud OCR" in Settings; even then the'
      + ' device falls back to its own reader if the cloud answer never comes. Prefer lw_ui'
      + ' whenever that answers: it is exact and '
      + 'free, while this is a reading of a picture, and it can mistake an icon for a character '
      + '(those come back with a low score).',
    parameters: {
      source: {
        type: 'string',
        enum: ['screen', 'frame', 'virtual', 'upload'],
        description: 'Where the picture comes from. `screen` (the default), `frame` and `virtual`'
          + ' read the named screen and are always read on the device. `upload` reads the file'
          + ' given by `path` instead - it is the only source that may use cloud OCR, and only when'
          + ' the user turned that on; `displayId` is ignored then',
      },
      path: {
        type: 'string',
        description: 'With source="upload": the file to read, as an absolute path **inside the'
          + ' workspace `lw-in/`** - the one the + picker writes into. Anything else, including a'
          + ' file copied in by hand, is refused: only what the user picked may be read. Pictures'
          + ' come back in that picture\'s pixels; PDF / Word / PPT / Excel come back as page'
          + ' text with page-relative boxes (0-1000 on each page)',
      },
      displayId: DISPLAY_ID,
      region: {
        type: 'object',
        description: 'Read only this rectangle of the screen instead of all of it, in the '
          + 'screen\'s own pixels: {x, y, width, height}. Worth it on a screen you read again and '
          + 'again - a list, a chat, a message pane - because the cost of reading grows with the '
          + 'pixels. The rectangles that come back are **still in whole-screen pixels** (they are '
          + 'shifted back), so lw_tap takes them unchanged. A rectangle that does not fit is clipped '
          + 'or ignored and the whole screen is read instead',
        additionalProperties: false,
        properties: {
          x: { type: 'integer', required: true },
          y: { type: 'integer', required: true },
          width: { type: 'integer', required: true },
          height: { type: 'integer', required: true },
        },
      },
      debug: {
        type: 'boolean',
        description: 'Also write a debug overlay of what was kept and what was dropped (green box'
          + ' = kept, red box + x = dropped as an icon, each with its score) and answer with the'
          + ' two file paths. Off by default because it costs a full-screen PNG per read - turn it'
          + ' on only when the filter itself is in question',
      },
      route: {
        type: 'string',
        enum: ['calibrated', 'legacy'],
        description: 'Which filter decides what counts as a line. `calibrated` (the default) reads'
          + ' the whole frame first: it measures how large the text on that screen is, sorts the'
          + ' screen into a dense / normal / large tier, and then judges each row on its score,'
          + ' its length, its shape and the column it sits in, with a threshold fitted per tier.'
          + ' `legacy` is the single global cutoff this replaced - it drops anything under 0.35'
          + ' whatever the screen, which is also the way back if the new filter ever reads a'
          + ' screen worse. Leave it out unless you are comparing the two',
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return said(formatOcr(await call('ocr', drop(args, 'note'))), args?.note)
    },
  }),
  defineTool({
    // 2.8.1 #F7: 「问这一屏」—— 一次答完, 不落探索态, 不写探索账本
    name: 'lw_ask_screen',
    description:
      'Answer "what is on this screen" in one call: read that screen\'s control tree and its '
      + 'on-device OCR, drop password fields, and answer with what is there. This does not start '
      + 'an exploration and writes nothing to disk, so it is safe to use while the user is looking '
      + 'at the phone. Name the screen with displayId when the device has more than one; display 0 '
      + "is the phone's own screen.",
    parameters: {
      displayId: {
        type: 'integer',
        description: "Which screen to read; defaults to the phone's own (display 0)",
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const displayId = Number.isInteger(args?.displayId) ? args.displayId : 0
      let nodes = []
      try {
        const tree = await call('ui', { displayId })
        nodes = Array.isArray(tree?.nodes) ? tree.nodes : []
      } catch (_treeRefused) {
        nodes = []
      }
      let lines = []
      try {
        const read = await call('ocr', { displayId })
        lines = Array.isArray(read?.lines) ? read.lines : []
      } catch (_ocrRefused) {
        lines = []
      }
      const readable = nodes.filter((node) => node && node.password !== true)
      const sensitive = nodes.length - readable.length
      console.log(`LwScreenAsk: displayId=${displayId} nodes=${readable.length} ocr=${lines.length} sensitive=${sensitive}`)
      const said_ = readable.slice(0, 40)
        .map((node) => String(node.text ?? node.label ?? '').trim())
        .filter((text) => text !== '')
        .map((text) => `- ${text}`)
        .join('\n')
      const seen = lines.slice(0, 20).map((line) => String(line.text ?? line).trim()).filter(Boolean).join(' / ')
      const head = `这一屏（displayId ${displayId}）读到 ${readable.length} 个控件、${lines.length} 行文字`
      return said(`${head}：\n${said_}${seen === '' ? '' : `\nOCR: ${seen}`}`, args?.note)
    },
  }),
  defineTool({
    name: 'lw_wait_text',
    description:
      'Wait until a screen **shows** the given text, reading the pixels with the on-device OCR, '
      + 'and answer with where that text ended up plus how long it took. This is the waiting tool '
      + 'for a screen that has no control tree - a game, a WebGL canvas, a chat app that draws '
      + 'everything itself - which is exactly where lw_wait_for cannot help, because that one '
      + 'searches the accessibility tree and a self-drawn screen has none. Use it after every '
      + 'action that makes a self-drawn screen change, instead of screenshotting in a loop: one '
      + 'call reads the screen every ~350ms and returns the moment the text turns up. A line that '
      + '**contains** the text counts, so a short fragment is enough and the whole line is answered '
      + 'back. Nothing is written and nothing is pressed - this only watches. Times out with the '
      + 'lines that were on the screen, which is the answer to "did it never appear, or did it '
      + 'appear as something else".',
    parameters: {
      displayId: DISPLAY_ID,
      text: {
        type: 'string',
        required: true,
        description: 'The text to wait for, or a fragment of it. The comparison is plain substring '
          + 'matching on each recognised line, so a few characters are enough',
      },
      timeoutMs: {
        type: 'integer',
        description: 'How long to keep reading before giving up. Default 15000, at most 90000',
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const wanted = String(args?.text ?? '').trim()
      if (wanted === '') throw new Error('lw_wait_text needs the text to wait for')
      const timeout = Math.min(Math.max(Number(args?.timeoutMs ?? 15_000) || 15_000, 1_000), 90_000)
      const started = Date.now()
      let reads = 0
      let last = []
      while (Date.now() - started < timeout) {
        reads += 1
        let result
        try {
          result = await call('ocr', { displayId: args.displayId })
        } catch (error) {
          return said(
            `could not read displayId ${args.displayId} while waiting for "${wanted}": ${error.message}`,
            args.note,
          )
        }
        if (result?.error) {
          return said(
            `displayId ${args.displayId} could not be read while waiting for "${wanted}": ${result.error}`,
            args.note,
          )
        }
        last = Array.isArray(result?.lines) ? result.lines : []
        const exact = last.find((line) => String(line?.text ?? '').trim() === wanted)
        const partial = last.find((line) => String(line?.text ?? '').includes(wanted))
        const hit = exact ?? partial
        if (hit) {
          const box = hit.box ?? []
          const centre = hit.center ?? []
          return said(
            `"${hit.text}" appeared on displayId ${args.displayId} after `
            + `${formatMs(Date.now() - started)}, ${reads} read${reads === 1 ? '' : 's'}: `
            + `[${box.join(',')}] centre ${centre.join(',')} score ${(hit.score ?? 0).toFixed(2)}`
            + `${exact ? '' : ' (a line containing it, not the whole line)'}. `
            + 'Press it with lw_tap(x=..., y=...) at that centre.',
            args.note,
          )
        }
        await new Promise((resume) => setTimeout(resume, WAIT_TEXT_POLL_MS))
      }
      const seen = last.length === 0
        ? 'and the screen showed no text at all'
        : `and the screen was showing:\n${last.slice(0, 10).map((line) =>
          `  [${(line.box ?? []).join(',')}] ${JSON.stringify(line.text ?? '')}`).join('\n')}`
      return said(
        `"${wanted}" did not appear on displayId ${args.displayId} within ${formatMs(timeout)} `
        + `(${reads} read${reads === 1 ? '' : 's'}) ${seen}`,
        args.note,
      )
    },
  }),
  defineTool({
    name: 'lw_tap',
    description:
      'Press something on a screen, either by name or at a point - on a virtual screen, or on the '
      + "phone's own screen with displayId 0. By name is the reliable "
      + 'way: pass text exactly as lw_ui reported it and the device finds that control and presses '
      + 'it, reporting what it pressed. If the name reaches more than one control nothing is '
      + 'pressed and the candidates come back, so the next attempt can be more specific. A name '
      + 'that matches nothing is not a dead end either: the screen is read as pixels too, and the '
      + 'three lines that came closest come back with their text, a score and their rectangle - '
      + 'press one of those, or use the closer name they suggest. A point '
      + 'is for when there is no name to use - a canvas, or a place you measured on a screenshot - '
      + 'and it is in the screen\'s own pixels, with 0,0 at its top left. Either way the call '
      + 'reads the screen back once, about 300ms after the press, and says what that did: '
      + 'the screen as it is now in this same receipt (do not follow a press with lw_ui), '
      + '"effect=changed" with up to five lines of text that appeared or went, or '
      + '"effect=unchanged" with the three controls that come closest to what you meant - press '
      + 'one of those instead of the same place again. Two presses in a row that leave the screen '
      + 'exactly as it was stop the third one before it is sent (the answer says '
      + 'reason=effect-missing), so a screen that ignores presses cannot be tapped at all day; a '
      + 'screen that did change lets the next press through. Pass verify: "off" to skip that '
      + 'read-back, which is the old behaviour word for word. Pass hold to make it a long press, '
      + 'which is how a context menu, a selection or a drag handle is reached; by name that uses '
      + 'the control\'s own long click action, and a control without one is pressed with a held '
      + 'finger instead. Before any press the target is checked three ways, and a target that fails '
      + 'any of them is not pressed at all: a name that reaches more than one control whose scores '
      + 'are too close to tell apart answers with candidates (skip=ambiguous), a target that is off '
      + 'this screen or covered by another named control answers skip=occluded, and a control that '
      + 'is named by name whose short side is under 48px answers skip=small (a point you measured '
      + 'yourself is not measured that way). Every candidate and every re-anchored target comes '
      + 'with its rectangle AND the centre of it, so the next press can land on that exact point. '
      + 'A press that leaves the screen unchanged is then recovered in two graded steps - reread, '
      + 'then reanchor - answered as recover=reread or recover=reanchor with the target\'s current '
      + 'centre, and as recover=giveup when neither helps, while a screen whose tree cannot be read '
      + 'at all is answered effect=unknown and is not recovered, because nothing was proved either '
      + 'way. The tool never presses a second '
      + 'time by itself. When pressing by point, pass expect with the text of the control you '
      + 'believe is there: the point is checked against the control actually at it before the '
      + 'touch, a mismatch answers reason=anchor-mismatch with what is really there and where the '
      + 'closest control is, and a match answers anchor=confirmed.',
    parameters: {
      displayId: DISPLAY_ID,
      text: {
        type: 'string',
        description: 'Name of the control to press: its text if it has one, otherwise the desc= '
          + 'value lw_ui reported for it',
      },
      x: { type: 'number', description: 'Horizontal position of the point, instead of a text' },
      y: { type: 'number', description: 'Vertical position of the point, instead of a text' },
      source: {
        type: 'string',
        enum: ['auto', 'a11y', 'ocr'],
        description: 'Where to look the name up. auto (the default) asks the control tree first '
          + 'and, only if that tree has no such name, reads the screen\'s pixels with lw_ocr - '
          + 'which is what a self-drawn screen needs. a11y is the tree alone, ocr is the pixels '
          + 'alone. An ambiguous name is never followed by a guess, whichever way it was found',
      },
      verify: {
        type: 'string',
        enum: ['auto', 'off'],
        description: 'Whether to read the screen back after the press. auto (the default) reads '
          + 'it twice - just before and 300ms after - and answers effect=changed with the text '
          + 'difference, or effect=unchanged with the three closest controls to press instead. '
          + 'The receipt also carries the screen as it is now (the same control list lw_ui would '
          + 'give you), so do not spend a second call on lw_ui after a press. '
          + 'off sends the press and answers exactly as this tool always did, which is what to '
          + 'use when the screen answers in a picture, a sound or a toast that no tree shows. off '
          + 'also turns off the three prechecks and, on a press by point, the expect check - '
          + 'nothing at all is looked at before the touch, as before #32',
      },
      expect: {
        type: 'string',
        description: 'For a press by point: the text of the control you expect at that point. The '
          + 'point is checked against the control actually taking the press there before anything '
          + 'is sent - a mismatch answers reason=anchor-mismatch with what is really there and '
          + 'where the closest control is, and nothing is pressed. A match answers '
          + 'anchor=confirmed. Only a press by point takes it: with verify off it is not checked at '
          + 'all, and with text it is refused - pass x and y, or drop expect',
      },
      hold: holdParameter(
        'A hold past a long press is a press kept down, which is what a voice message being '
        + 'recorded or a drag that has to be started by holding expects.',
      ),
      then: {
        type: 'array',
        description: 'The next one to eight actions, done in this same call right after the press '
          + 'succeeds: each one {"op": "tap", "args": {...}} where args are exactly the arguments '
          + 'of the tool that op names (tap, swipe, gesture, type, key, key_combo, wait_text, '
          + 'screenshot). Use it when the next action is already settled - type after tapping a '
          + 'field, a swipe after a tap - and skip it when the next move depends on what the '
          + 'screen does. The answer keeps the press report and adds a receipt {index, op, ok, '
          + 'summary} per step; a step that fails stops the chain there (stoppedAt=<index>) and no '
          + 'step after it is sent. Each step passes the same host gates a single call would, and '
          + 'the whole chain has a 60000ms budget',
        items: { type: 'object', additionalProperties: true },
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    execute: thenChainedTap(async (args, context) => {
      const named = args?.text !== undefined
      const placed = args?.x !== undefined && args?.y !== undefined
      if (named && placed) {
        throw new Error('lw_tap takes either a text or a point, not both')
      }
      if (!named && !placed) {
        throw new Error('lw_tap needs either a text to press by name or both x and y')
      }
      // expect 只服务按点那一条: 同时给 text 与 expect 时不能静默丢掉那份期望 (backlog)
      if (named && typeof args?.expect === 'string' && args.expect.trim() !== '') {
        throw new Error('expect belongs to a press by point: pass x and y, or drop expect')
      }
      // 跨应用记忆 (2.8.1 #36): 回执原样交回去, 只顺手往账上记这一下
      // 归属按 displayId 反那一块屏上的应用 (审查 M5): 一律写手里这一个的话, 在别的屏上按的那一下
      // 会记到错的包名下; 认不出来才退回手里这一个。effect 一律 `unknown` —— 回执里既没有 effect
      // 也没有熄屏, 那一下按到了没有只够把回执念对, 不够说界面变了 (审查 M1);
      // 真按到了由 `delivered` 交代, 它进"上次按过"那一档 (第二轮 E)
      const remember = (report, result, effect, delivered = false) => {
        exploreMemoryNote(context, exploreMemoryOnDisplayPkg(args.displayId), effect ?? exploreMemoryEffect(result),
          exploreMemoryTapText(args), delivered === true)
        return report
      }
      const held = holdMs(args?.hold)
      // 核对那一档 (落实表 #32): 缺省 auto, verify=off 与今天逐字相同
      const verify = args?.verify === 'off' ? 'off' : 'auto'
      // 按点按时"我以为是哪一个" (落实表 #37): 只有 auto 那一档才核, off 原样退回
      const expected = typeof args?.expect === 'string' ? args.expect.trim() : ''
      const sessionId = sessionIdOf(context)
      const before = verify === 'off' ? null : await tapEffectSnapshot(args.displayId)
      const wanted = named
        ? String(args.text)
        : tapEffectLabelAt(before, args.x, args.y)
      // 回执里那块屏的编号: 树读到了就用树自己报的那个 —— 调用方省掉 displayId 时回执也不能写
      // 一个 `undefined` 出来 (#37 归档项)
      const at = tapDisplayId(args, before)
      // 连着两下没变: 这一下不发出去, 让调用方在原地换一条路 (账只有 auto 那一档才记)
      const brake = verify === 'off' ? null : tapEffectBrake(tapEffectLog, sessionId, before, wanted)
      if (brake !== null) {
        console.log(`lw_tap: not sent, reason=${brake.reason} after ${brake.streak} unchanged`
          + ` on ${displayWhere(at)}`)
        return said(tapEffectBrakeAnswer(brake, at), args.note)
      }
      // `point` 是这一下按在哪一点: 恢复那一步拿它挑"刚才按的那一处", 不挑最上面那一处 (必修 2)
      const withEffect = (pressed, report, pressedLabel, point = null) => tapEffectCheck({
        verify,
        before,
        pressed,
        wanted: pressedLabel === undefined ? wanted : pressedLabel,
        displayId: args.displayId,
        sessionId,
        step: exploreRun.steps,
        holdMs: held,
        point,
      }).then((effect) => (effect === '' ? report : `${report}\n\n${effect}`))
      if (named) {
        const source = args.source ?? 'auto'
        const asked = { displayId: args.displayId, text: args.text, holdMs: held }
        // **a11y 按名成功那条不给恢复交按点** (第三轮 backlog): 它只在唯一命中时才按, 而恢复只在
        // `effect=unchanged` 的那一屏上跑 —— 那一屏与按之前是同一份树, 同一个名字挑不出第二处。
        // 读屏那两条路 (`source === 'ocr'`, 以及这里退到读屏那一段) 仍交 `reading.point`: 那一侧
        // 是像素猜出来的位置, 恢复要认的正是"刚才按的那一点"
        // 前置校验 (#37): 按之前那一次读树里先核一遍 —— 唯一 / 够大 / 没被盖住, 不过就不发触摸
        if (source !== 'ocr' && before !== null) {
          const hits = tapNameMatches(before, args.text)
          if (hits.length > 1) {
            const candidates = closestReadLines(hits.map((node) => ({
              text: node.label, box: node.bounds, score: 1,
            })), args.text)
            const why = `${hits.length} controls on this screen say ${JSON.stringify(String(args.text))}`
            return said(await withEffect(false, tapPrecheckCandidatesAnswer(
              at, args.text, candidates, why,
            )), args.note)
          }
          if (hits.length === 1) {
            const skip = tapPrecheck(before, hits[0])
            if (skip !== null) {
              return said(await withEffect(false, tapSkipAnswer(at, args.text, skip)), args.note)
            }
          }
        }
        if (source === 'ocr') {
          const reading = await tapByReading(args.displayId, args.text, held, before, verify)
          // 按到了没有由 tapByReading 自己说了算 (`pressed`), 不再拿"候选是不是空"反推 (审查 M2)
          const pressed = reading.pressed === true
          const report = await withEffect(
            pressed,
            tapReadingAnswer(at, args.text, reading, undefined),
            reading.pressedLabel,
            reading.point ?? null,
          )
          return remember(said(report, args.note), null, 'unknown', pressed)
        }
        const tree = await call('tapText', asked)
        // ambiguous 也直接交回去: 树里说有两个同名控件的时候, 读像素只会是第三个猜测
        // 这里看的是 clicked 而不是 outcome: 无障碍动作被拒之后桥会用一根按住的手指兜底,
        // 那一下 outcome 仍是 unclicked 而 clicked 已经是真, 再退到读屏就会按第二次
        if (source === 'a11y' || tree.clicked === true || tree.outcome === 'ambiguous') {
          // 生产里最常见的一条路 (第三轮 E): 按名成功也要把"真的按到了"报给账, 否则
          // `pressed` 在真机上永远是空的, 提示只剩 intent 一行
          const deliveredNamed = exploreMemoryDelivered(tree)
          return remember(
            said(await withEffect(deliveredNamed, namedTapReport(tree)), args.note),
            tree, undefined, deliveredNamed,
          )
        }
        const reading = await tapByReading(args.displayId, args.text, held, before, verify)
        // 树里没有、读屏也没有的时候不给死胡同: 最像的几行就是下一次要点的东西
        // 熄屏 / 读不到 / 找到了没送达三种照念原因 (第二轮 F) —— 三种下一步各不相同
        const report = reading.candidates.length > 0 || reading.skip
          ? tapReadingAnswer(at, args.text, reading, tree)
          : `${namedTapReport(tree)}\n${reading.report}`
        const pressedByReading = reading.pressed === true
        return remember(
          said(await withEffect(
            pressedByReading, report, reading.pressedLabel, reading.point ?? null,
          ), args.note),
          null, 'unknown', pressedByReading,
        )
      }
      // 按点按: 说了期望是哪一个, 就先证明这个点上真的是它 (#37), 证明不了就不发这一下
      const pressedAt = { x: Number(args.x), y: Number(args.y) }
      let anchorLine = ''
      if (expected !== '' && verify !== 'off') {
        const mismatch = tapAnchorMismatch(before, expected, args.x, args.y)
        if (mismatch !== null) {
          return said(tapAnchorMismatchAnswer(at, mismatch, args.x, args.y), args.note)
        }
        const node = before === null ? null : tapEffectNodeAt(before, args.x, args.y)
        // 按点这一条只判"这一点还在不在这一屏上", **不量短边**: 坐标是调用方自己量好交来的,
        // 而一行 14sp 的字在 1080x2460 上短边只有 36~47px, 拿 48px 去卡它会把 expect 明明对得上
        // 的那一下也拦成 skip=small (必修 1; 读屏那条路 7177 也是这么传的)
        const skip = node === null
          ? null
          : tapPrecheckGeometry(before, node.target ?? node.bounds, { minSide: false })
        if (skip !== null) return said(tapSkipAnswer(at, expected, skip), args.note)
        console.log(`LwTap: anchor=confirmed on ${displayWhere(at)}`
          + ` at ${args.x},${args.y} for ${JSON.stringify(expected)}`)
        anchorLine = `anchor=confirmed: the control at ${args.x},${args.y} is ${JSON.stringify(expected)}`
      }
      const delivered = await call('tap', {
        displayId: args.displayId,
        x: args.x,
        y: args.y,
        holdMs: held,
      })
      const effect = await tapEffectCheck({
        verify,
        before,
        pressed: delivered.tapped === true,
        wanted,
        displayId: args.displayId,
        sessionId,
        step: exploreRun.steps,
        holdMs: held,
        point: pressedAt,
      })
      // 坐标那一路也是"真按到了" (第三轮 E): 回执说 tapped 就算按到
      const tapReport = formatGesture('tapped', delivered, undefined,
        [anchorLine, effect].filter((line) => line !== '')) + batchHint()
      return remember(said(tapReport, args.note),
      delivered, undefined, exploreMemoryDelivered(delivered))
    }),
  }),
  defineTool({
    name: 'lw_key',
    description:
      'Press a key on a screen: BACK, HOME, APP_SWITCH, ENTER, DEL, the volume keys, the arrows, and '
      + 'anything else Android has a keycode for. This is how a button the platform itself handles '
      + 'is pressed - BACK, HOME and the volume keys are on no screen\'s tree, so lw_ui and lw_tap '
      + 'cannot reach them - and it is the only way: the input command is refused for this app\'s '
      + 'uid, exactly like am, so a shell cannot do it either. Name the key the way Android names '
      + 'it, with or without the KEYCODE_ prefix (BACK, keycode_home, APP_SWITCH, DPAD_DOWN, '
      + 'MOVE_END), or pass its number as code. A name Android does not have, or a number it does '
      + 'not define, is refused and the answer says what to use instead - so do not guess a number, '
      + 'the wrong one is a different key rather than an error. Pass hold to keep the key down: a '
      + 'long BACK force-stops the app in front, a long HOME calls the assistant, a long press on a '
      + 'power key opens its menu. Works on a virtual screen and on the '
      + 'phone\'s own screen (displayId 0). HOME and the power and sleep keys are refused on a screen '
      + 'of this host has no launcher, so they belong on displayId 0.',
    parameters: {
      displayId: DISPLAY_ID,
      key: {
        type: 'string',
        description: 'The Android name of the key, for example BACK, HOME, APP_SWITCH, ENTER, DPAD_DOWN',
      },
      code: {
        type: 'integer',
        description: 'The keycode number instead of a name, for example 4 for BACK - exactly one of key and code',
      },
      hold: holdParameter(
        'Holding a key down does not repeat it - send the key again for that - so this is for what '
        + 'the hold itself means to the platform.',
      ),
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      if (args?.key !== undefined && args?.code !== undefined) {
        throw new Error('lw_key takes either a key name or a code, not both')
      }
      if (args?.key === undefined && args?.code === undefined) {
        throw new Error('lw_key needs the key to press, by name (key) or by number (code)')
      }
      const held = holdMs(args?.hold)
      return formatPressed(await call('key', {
        displayId: args.displayId,
        key: args.key,
        code: args.code,
        holdMs: held,
      }), args.note) + batchHint()
    },
  }),
  defineTool({
    name: 'lw_swipe',
    description:
      'Drag a finger across a screen, as one continuous gesture: down at the first point, '
      + 'moved across, up at the second - on a virtual screen, or on the phone\'s own screen with '
      + 'displayId 0. Use it to scroll, to dismiss, or to drag something. The '
      + 'points are in the screen\'s own pixels and the duration decides the speed, which is what '
      + 'tells a scroll apart from a fling - a short duration over a long distance flings.',
    parameters: {
      displayId: DISPLAY_ID,
      fromX: { type: 'number', required: true, description: 'Horizontal position the finger starts at' },
      fromY: { type: 'number', required: true, description: 'Vertical position the finger starts at' },
      toX: { type: 'number', required: true, description: 'Horizontal position the finger ends at' },
      toY: { type: 'number', required: true, description: 'Vertical position the finger ends at' },
      durationMs: {
        type: 'integer',
        description: `How long the drag takes in milliseconds, ${DEFAULT_SWIPE_MS} by default`,
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const swiped = await call('swipe', drop(args, 'note'))
      // 跨应用记忆 (2.8.1 #36): 滑动只算"还在这个应用里", 三个"已确认"格留给 lw_tap 的控件名
      // (审查 m6: 一次滑动一条 `滑动 x,y -> x,y` 会把三个格子全换成坐标)
      exploreMemoryNote(exec, exploreMemoryOnDisplayPkg(args.displayId), 'read', '')
      return formatGesture('swiped', swiped, args?.note) + batchHint()
    },
  }),
  defineTool({
    name: 'lw_type',
    description:
      'Type text into a screen: search, fill a form, write a message. The device finds the field '
      + 'itself - the one with focus, or the only editable thing on the screen - and writes the '
      + 'text into it, so any character works, Chinese included. By default it adds at the cursor; '
      + 'pass replace to overwrite what the field already says instead. If the screen reports no '
      + 'field at all (a game, a canvas), the text goes in as key presses, which only produces what '
      + 'a keyboard has - letters, digits, punctuation - and lands wherever focus is. The answer '
      + 'says which of the two happened and what the field reads afterwards, so read it rather than '
      + 'assuming. Give x and y to put the text into the field **at that point** - the tool presses '
      + 'it first, which is what decides where the text lands on a screen with more than one field. '
      + 'Typing does not submit anything: press the app\'s own button, or ENTER with '
      + 'lw_key, if it needs that.',
    parameters: {
      displayId: DISPLAY_ID,
      text: {
        type: 'string',
        required: true,
        description: 'The text to type, exactly as it should appear in the field',
      },
      replace: {
        type: 'boolean',
        description: 'Overwrite what the field already says, instead of adding to it at the cursor',
      },
      x: { type: 'integer', description: 'Press this point first, then type into the field there' },
      y: { type: 'integer', description: 'Press this point first, then type into the field there' },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const text = typeof args?.text === 'string' ? args.text : ''
      if (text === '') throw new Error('lw_type needs the text to type')
      return formatTyped(await call('type', drop(args, 'note')), args.note) + batchHint()
    },
  }),
  defineTool({
    name: 'lw_launch',
    description:
      'Start an app on a screen and wait until it is up: on a virtual screen, or on the phone\'s '
      + 'own screen with displayId 0, which is what puts it in front of the person holding the '
      + 'phone. Name the app by package, or by the name a person uses for it ("设置") when that '
      + 'name reaches exactly one app - its '
      + 'launcher activity is what starts, and the answer says which one that turned out to be - '
      + 'or name an exact component like com.android.settings/.Settings. An app that is cloned - '
      + '双开, a parallel space - is the same package in another Android user rather than a second '
      + 'package, so it is started by naming that user, and lw_probe lists the ones this device '
      + 'has. Call lw_apps when you do not know the package. The app stays on that '
      + 'display until the screen is released, and the phone does not have to be showing it. For a '
      + 'game or another app that only knows one orientation, give the screen that shape first - '
      + 'lw_screen_create takes a width and a height - because an app that declares an orientation '
      + 'of its own keeps it and sits in a band in the middle of a screen shaped the other way. Use '
      + 'this rather than a shell: the am command refuses an app uid on this device, so a launch '
      + 'attempted from a shell fails. Call lw_ui or lw_screenshot after it to see the result.',
    parameters: {
      displayId: DISPLAY_ID,
      package: {
        type: 'string',
        description: 'Package to start, for example com.android.settings, or the name a person'
          + ' uses for the app when it reaches exactly one - lw_apps lists both',
      },
      component: {
        type: 'string',
        description: 'Exact component to start instead of a package, for example com.android.settings/.Settings',
      },
      user: {
        type: 'integer',
        description: 'The Android user to start it for; the person holding the phone (0) when left'
          + ' out. A cloned app - 双开, a parallel space - is the same package in another user,'
          + ' with its own data, and lw_probe lists the users this device has',
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const packageName = (args?.package ?? '').trim()
      const component = (args?.component ?? '').trim()
      if ((packageName === '') === (component === '')) {
        throw new Error('lw_launch takes either a package or a component, and exactly one of them')
      }
      const launched = await call('launch', drop(args, 'note'))
      // 跨应用记忆 (2.8.1 #36): 换应用是最直白的一次"切走", 账上切到刚起来的那个包
      // 起应用是这一趟自己做的, 所以主屏也认它 (审查 M5: 归属只认 lw_launch 或屏上的包真的换了)
      if (launched?.started === true) {
        exploreMemoryNote(exec, exploreMemorySeen(args?.displayId, launched?.package, true), 'read', '')
      }
      return formatLaunched(launched, args?.note)
    },
  }),

  // ---- 帧指纹: 同一块屏、同一组裁切参数、同一帧, 第二次不要再把同一张图放进对话 ----
  //
  // 只活在这个进程里, 也不落盘: 它要回答的是"这一帧与刚才那张是不是同一张图", 不是跨重启的缓存。
  // 指纹由设备那一侧给 (`Picture.digestOf`), 这里只做比对
  defineTool({
    name: 'lw_screenshot',
    description:
      'Take a picture of one screen and leave it as a PNG file in the workspace: a virtual screen, '
      + "or the phone's own screen with displayId 0, which is exactly what a person would be "
      + 'looking at. Works '
      + 'whether or not the phone is showing that screen, so it is how you see what is on a screen '
      + 'you are driving: **the picture comes back with this very result**, so do not spend a second call on read_image for it. Prefer lw_ui '
      + 'when it answers - it gives text and exact coordinates, and this gives neither - and use '
      + 'this for what has no readable tree: games, Flutter, canvases, or to see the picture as a '
      + 'person would. **The picture can come back much smaller than the screen**: the phone caps a '
      + 'screenshot at a pixel budget and then shrinks it further to fit a byte budget, so a '
      + '1080x2400 screen can arrive as 536x1192 - or smaller when there is a lot on it - and small '
      + 'text is then unreadable. **To read a screen, use the two reading tools rather than a '
      + 'picture of it**: lw_ui reads the accessibility tree, which gives every control\'s exact '
      + 'text and position, and lw_ocr runs the on-device OCR over the screen\'s own pixels without '
      + 'scaling them - so both are exact where a screenshot of the same screen is a small copy. '
      + 'Take this when you want to see the screen as a person would, or when neither of those two '
      + 'answers. When a scaled picture is what you have, the answer says what to multiply '
      + 'coordinates measured on it by to get coordinates for lw_tap and lw_swipe. The file is '
      + 'overwritten by the next capture of the same screen, unless you ask for more than one at a'
      + ' time.',
    parameters: {
      displayId: DISPLAY_ID,
      // 只要屏幕的一块: 文字太小看不清时, 把那一块按它自己的像素交给模型, 比整屏缩一遍有用
      x: { type: 'integer', description: 'Left edge of the part to capture, for a partial picture' },
      y: { type: 'integer', description: 'Top edge of the part to capture, for a partial picture' },
      width: { type: 'integer', description: 'Width of the part to capture, with x, y and height' },
      height: { type: 'integer', description: 'Height of the part to capture, with x, y and width' },
      count: {
        type: 'integer',
        description: 'How many pictures in a row, '
          + `${SHOT_PARAMS.shot.countMin} to ${SHOT_PARAMS.shot.countMax}, for something that is`
          + ' moving. Each one is a separate file; leave it out for a single picture. That many'
          + ' pictures are that many images in the conversation, so ask for the grid too unless you'
          + ' need to read each one',
      },
      intervalMs: {
        type: 'integer',
        description: 'How far apart those pictures are, in milliseconds,'
          + ` ${SHOT_PARAMS.shot.intervalMinMs} to ${SHOT_PARAMS.shot.intervalMaxMs}`
          + ` (${SHOT_PARAMS.shot.intervalDefaultMs} by default). It is wall-clock time from one`
          + ' capture to the next, and one capture takes a couple of hundred milliseconds here, so'
          + ' anything faster is impossible: the answer says when each picture was actually taken'
          + ' rather than what was asked for',
      },
      sheet: {
        type: 'boolean',
        description: 'Also lay the pictures out as ONE picture - a grid in the order they were'
          + ' taken. Reading one grid costs a twelfth of reading twelve pictures, so this is how to'
          + ' see where the screen went between them. It is not for reading small text or for'
          + ' measuring positions: every cell is a small copy, and the separate files are still'
          + ' there when a cell is not enough',
      },
      note: NOTE,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          // 每一张的 attachment ref: render 里原样包成图块, 图与文字同一条回执出门
          images: { type: 'array', items: { type: 'object', additionalProperties: true } },
        },
      },
      render: (_args, value) => {
        const blocks = [{ type: 'text', text: value.text }]
        for (const image of Array.isArray(value.images) ? value.images : []) {
          blocks.push({ type: 'image', attachment: image })
        }
        return blocks
      },
    },
    async execute(args) {
      const answer = await call('screenshot', drop(args))
      const key = shotKeyOf(args)
      // 顶层 digest 是"第一张"的指纹 (与 path 同义); 老一点的桥只在 shots[] 每张里带, 两边都认
      const digestOfAnswer = (value) => {
        if (typeof value?.digest === 'string' && value.digest !== '') return value.digest
        const first = Array.isArray(value?.shots) ? value.shots[0] : null
        return typeof first?.digest === 'string' ? first.digest : ''
      }
      const digest = digestOfAnswer(answer)
      // 连拍与网格是"一段过程", 里面的每一帧本来就不是同一张图, 不参与去重
      const single = (Array.isArray(answer?.shots) ? answer.shots.length : 1) <= 1
      const before = lastShotFrames.get(key)
      if (single && digest && answer?.path && before && before.digest === digest) {
        return { text: sameFrameNote(before, answer), images: [] }
      }
      if (single && digest && answer?.path) {
        lastShotFrames.set(key, { digest, path: answer.path, at: Date.now() })
      }
      const text = formatScreenshot(answer) + (await emptyScreenNote(args, answer))
      // 图与文字同一条回执出门: 少了这一步, 模型每次截图都还要再调一次 read_image 才看得见图,
      // 一张 screenshot 就是两次往返 —— 而这条路 lw_look 早就走通了
      const { images, note } = await shotPicturesOf(answer)
      if (images.length > 0) {
        return { text: `${text}\n\nThe picture is attached to this result: look at it here, do not call read_image for it.`, images }
      }
      if (note === null) return { text, images: [] }
      return {
        text: `${text}\n(the picture did not come along: ${note}; it is on disk at ${answer?.path ?? 'no path'})`,
        images: [],
      }
    },
  }),

  // ---- 1.0.2 加的那一批: 通知与震动、剪贴板、传输、设备与系统信息、输入增强 ----
  //
  // 它们的共同点是不需要特权: 应用那一侧用 Context 自己做, 走桥只是为了把结果按同一套协议送回来。
  // 所以每个工具就是一行 `simpleTool` —— 参数表照实写, 说明里说清"什么情况下它做不到"

  // `lw_notify` 2026-11-28 下线: "她的话"只有一条路 (`lw/out`), 通知是它的第三个听众
  // (正本 `docs/Luwi-推送口径-一个工具-2026-11-28.md`); 应用侧的 `LwNotify.notify` 只留给插件能力
  simpleTool(
    'lw_lock',
    'The lock screen: what state it is in, and the recorded walk-through that gets a wake word past'
    + ' it. status reads whether the screen is on, whether the phone is locked, how many steps have'
    + ' been recorded, how many attempts are left before automatic unlock switches itself off, and'
    + ' whether the privileged channel is up. unlock lights the screen and walks the recording'
    + ' through once, then says how far it got. steps lists what was recorded - never the password,'
    + ' which lives in an encrypted slot and is only read while unlocking. clear forgets the'
    + ' recording, its plain copy in the workspace and the encrypted password. record starts'
    + ' (action=start) or stops (action=stop) a walk-through: with password given, everything from'
    + ' the first tap on is dropped from the recording and that password is sent instead, so never'
    + ' guess one - only pass what the user typed into the phone. Recording locks the screen, so'
    + ' the user is the one who walks it, and it stops by itself once the phone is open. import'
    + ' replaces that sequence with a script: pass the script itself, or a path to a file holding'
    + ' it. The format is one step per line - key ENTER, tap 0.3 0.7, swipe 0.5 0.85 0.5 0.2 700,'
    + ' stroke with x y points, text (where a password is typed, never the password itself) and'
    + ' wait unlocked - with 0 to 1 ratios for coordinates, or the JSON the app itself writes. A'
    + ' bad script is refused with the line number. All of it'
    + ' needs the privileged channel: without one, a wake word can only light the screen up to the'
    + ' lock screen. Inside an exploration, unlock is refused unless the owner turned on'
    + ' 允许锁屏解锁 in that section: that refusal is the answer - write it into the summary'
    + ' instead of working around it.',
    'lock',
    {
      op: {
        type: 'string',
        required: true,
        description: 'status, unlock, steps, clear, record or import',
        enum: ['status', 'unlock', 'steps', 'clear', 'record', 'import'],
      },
      action: {
        type: 'string',
        description: 'For record: start to begin a walk-through (locking the screen), stop to end it',
        enum: ['start', 'stop'],
      },
      password: {
        type: 'string',
        description: 'For record: the password or PIN the user typed into the phone, empty when the'
          + ' phone only needs a swipe. It is encrypted with a Keystore key and never stored as'
          + ' plain text. For import it is the same slot: leave it out and whatever is stored stays',
      },
      script: {
        type: 'string',
        description: 'For import: the script itself, one step per line. Never author it yourself'
          + ' from guesswork about a lock screen, and never put a password in it - text marks where'
          + ' the stored password goes',
      },
      path: {
        type: 'string',
        description: 'For import: a file holding the script, instead of passing it inline',
      },
    },
  ),
  defineTool({
    name: 'lw_key_combo',
    description:
      'Hold two or more keys down together and let go - Ctrl+A, Shift+Tab, Alt+Tab, Ctrl+Shift+T.'
      + ' Use it for the shortcuts a single key cannot express: select all, the app switcher, a new'
      + ' tab. Send the keys in the order they should be held, modifiers first. Names are the'
      + ' Android ones without the KEYCODE_ prefix (CTRL_LEFT, SHIFT_LEFT, ALT_LEFT, A, TAB, ...),'
      + ' and a name Android does not have is refused instead of being pressed as some other key.',
    parameters: {
      keys: {
        type: 'array',
        required: true,
        description: 'The keys to hold, modifiers first, at least two, at most four',
        items: { type: 'string' },
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const keys = Array.isArray(args?.keys) ? args.keys : []
      return answerOf(await call('syscmd', { op: 'keyCombo', keys, note: args?.note }))
    },
  }),

  // 让设备别睡
  simpleTool(
    'lw_wait_for',
    'Wait until a screen shows something by name, then answer where it is. Use it after an action'
    + ' that makes a screen change: reading the tree immediately afterwards reads the old screen.'
    + ' The match is the same one lw_tap uses, so a name this finds is a name that can be pressed.',
    'waitFor',
    {
      displayId: DISPLAY_ID,
      text: { type: 'string', required: true, description: 'The text or description to wait for' },
      timeoutMs: {
        type: 'integer',
        description: 'How long to wait before giving up. Default 15000, at most 90000',
      },
    },
  ),
  simpleTool(
    'lw_ui_dump',
    'Write the whole view hierarchy of a screen to a file in the work area, layout containers'
    + ' included, and answer with the first lines of it. lw_ui keeps only the controls worth naming;'
    + ' this is for when the question is why the screen is laid out the way it is.',
    'uiDump',
    {
      displayId: DISPLAY_ID,
      to: { type: 'string', description: 'Where to write it; the work area by default' },
      limit: { type: 'integer', description: 'At most this many nodes. Default 4000' },
    },
  ),
  simpleTool(
    'lw_gesture',
    'Draw a multi-finger gesture: one path per finger, all moving together. Use it for the shapes'
    + ' neither a tap nor a straight swipe can make - two fingers at once, a curve, a drag that has'
    + ' to go round something. A point per path is not a gesture: paths need at least two.',
    'gesture',
    {
      displayId: DISPLAY_ID,
      paths: {
        type: 'array',
        required: true,
        description: 'One object per finger: { "points": [ { "x": 1, "y": 2 }, ... ] }, in the'
          + ' screen\'s own pixels',
        items: {
          type: 'object',
          // 对象节点必须自己声明开闭: dsh 的作者侧 schema 把 additionalProperties 定成必填, 少一个
          // 就是模块求值期抛错, 整包 UNSUPPORTED_SCHEMA, 会话里一个 lw_ 工具都不剩
          additionalProperties: false,
          properties: {
            points: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: { x: { type: 'number' }, y: { type: 'number' } },
              },
            },
          },
        },
      },
      durationMs: { type: 'integer', description: 'How long the whole gesture takes. Default 300' },
    },
  ),
  simpleTool(
    'lw_pinch',
    'Pinch in or out around a point: two fingers starting either side of it and moving together or'
    + ' apart. scale above 1 zooms in (the fingers spread), below 1 zooms out.',
    'pinch',
    {
      displayId: DISPLAY_ID,
      x: { type: 'number', required: true, description: 'The centre of the pinch, in screen pixels' },
      y: { type: 'number', required: true, description: 'The centre of the pinch, in screen pixels' },
      scale: { type: 'number', description: 'Above 1 spreads the fingers (zoom in), below 1 closes them' },
      durationMs: { type: 'integer', description: 'How long the pinch takes. Default 300' },
    },
  ),
  simpleTool(
    'lw_scroll',
    'Scroll a screen by a screenful, through the scrollable control\'s own accessibility action'
    + ' rather than an injected drag. Use it wherever a list or a form is longer than the screen:'
    + ' a control that has not been laid out yet cannot be pressed by name, and on this device an'
    + ' injected drag does not move a list at all. It scrolls the largest scrollable control on the'
    + ' screen, or the container around the control that a name points at. Read the screen again'
    + ' afterwards - every row has moved, and the rectangles with them.',
    'scroll',
    {
      displayId: DISPLAY_ID,
      direction: {
        type: 'string',
        description: 'forward reads on (the content moves up), backward goes back. Default forward',
        enum: ['forward', 'backward'],
      },
      text: {
        type: 'string',
        description: 'Name of a control whose scrollable container should be scrolled, as lw_ui'
          + ' reported it. Leave it out to scroll the largest scrollable control on the screen',
      },
      times: { type: 'integer', description: 'How many screenfuls, 1 to 10. Default 1' },
    },
  ),

  // ---- 1.0.3 批次 4: 工作区里的文件、媒体库、拍照 ----
  //
  // 这三条与 1.0.2 那一批同形 (app 进程里用 Context 做, 走桥只为把结果按同一套协议送回来), 但
  // `lw_files` 的说明要多说一句它**不**是什么: 这个会话自己就带着 read / write / glob, 而工作区
  // 就是那套工具的家, 所以模型不该为了"在工作区里读写一个文件"来这里
  ]
}
