/**
 * Luwi 的 core 类工具 (15 个) —— 2026-12-06 T7 从 host-plugin/index.mjs 拆出来。
 *
 * `index.mjs` 在模块末尾把这些数组汇总成 `TOOLS` 再注册; 这里不 import index.mjs,
 * 需要的函数与常量由 kit 传进来 (避免循环依赖, 也让 index.mjs 只剩装配)。
 */

export function tools(kit) {
  const {
    MODE_PHONE,
    MODE_VIDEO,
    NOTE,
    PERSONA_MAX_CHARS,
    PROFILE_KEYS,
    PROFILE_MAX,
    SLANG_FIELD_MAX,
    modeModelState,
    personaCache,
  } = kit
  const {
    addForgottenRefs,
    answerOf,
    applyMode,
    applyModeModelToSession,
    call,
    cameraBusyRefusal,
    cameraOwner,
    claimCamera,
    clearBatchStreak,
    createScript,
    defineTool,
    deleteScript,
    drop,
    ensureVideoRoute,
    exploreFinishText,
    exploreStatusText,
    finishExplore,
    formatProbe,
    homePath,
    judgeRouter,
    listScripts,
    memoryPath,
    modeLines,
    modeModelStatus,
    packedPersonaText,
    personaCardPath,
    privateShapeOf,
    readBoundaries,
    readEpisodes,
    readMemoryJson,
    readPersonaCard,
    readRelation,
    readRouterInputs,
    readRouterJson,
    readSlang,
    renderSlang,
    reportSay,
    request,
    restoreModeModelSessions,
    routerChatChance,
    routerMarkSaid,
    routerStatePath,
    runScript,
    said,
    sessionCwdOf,
    sessionIdOf,
    shortSession,
    simpleTool,
    temporaryName,
    wantsVideo,
    warn,
    writeEpisodes,
    writeMemoryJsonStrict,
    writeRouterRules,
    writeSlang,
  } = kit
  const hostCtxOf = () => kit.hostCtx

  return [
  defineTool({
    name: 'lw_probe',
    description:
      'Probe the Luwi privileged channel on the Android device this host runs on. '
      + 'Reports the uid the privileged helper process runs as (0 means root), its pid, and the '
      + 'touchscreen ranges that getevent -p reports for it. Use this to check that the channel '
      + 'is up before anything relies on controlling the screen.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      return formatProbe(await call('probe'))
    },
  }),
  defineTool({
    name: 'lw_mode',
    description:
      'Switch which mode this phone assistant is in. There are two. "phone" is the usual one: '
      + 'operate the phone through the lw_* tools, and that includes the phone\'s own screen '
      + '(display 0) - looking at it (lw_ui / lw_ocr / lw_screenshot) and acting on it (lw_tap / '
      + 'lw_swipe / lw_type / lw_key / lw_launch and the rest) are ordinary phone-mode work, so use '
      + 'phone mode when the user points at what their phone\'s own screen shows, whether they ask '
      + 'what it says or ask for something to be done on it. "video" points this phone\'s own '
      + 'camera at what is in front of the user (it runs inside the app, previewing in a small '
      + 'floating window) and answers what it is, in one to three sentences. A switch replaces the '
      + 'assistant\'s prompt text, so it takes effect on the NEXT model step rather than this one: '
      + 'call it, say the mode changed, and stop there - **this one call already does everything that '
      + 'mode needs** (the prompt, the camera, the resident voice chain), so do not open the camera, '
      + 'build a screen or tidy anything up yourself. "video" asks for the voice chain to stay '
      + 'resident (the user can keep talking without saying the wake word again) and brings the '
      + 'camera up in the background; "phone" puts the camera away and releases that chain - '
      + 'outside video mode a wake word or a tap on the ball buys exactly one sentence. Call it '
      + 'with "video" when the user asks to look at something through the camera, and with "phone" '
      + 'when that work is over (they said to quit, close the camera or stop looking). **There is '
      + 'no "screen" mode any more**: the phone\'s own display is handled in phone mode, so a call '
      + 'asking for "screen" is refused and says exactly that. mode "status" reports which one is '
      + 'active right now.',
    parameters: {
      mode: {
        type: 'string',
        required: true,
        description: 'phone, video, or status',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const session = sessionIdOf(exec)
      const toVideo = wantsVideo(args)
      // 切进视频模式 = 这一场要点住相机 (需求 3): 别场占着就先拒, **一个字的模式都不换** —— 模式是
      // 全局的 (那一个提示词文件), 换掉了等于把别场的场子也掀了
      if (toVideo && session !== null) {
        const holder = cameraOwner()
        if (holder !== null && holder.sessionId !== session) return cameraBusyRefusal(holder, 'lw_mode')
      }
      const answer = await applyMode(args.mode)
      let note = ''
      if (answer.switched === true && toVideo && session !== null) {
        // 换模式那一步会把占用表清掉 (应用那一侧: 换人设就是放弃相机), 所以要在**切换返回之后**重新
        // 落账。这一瞬被人抢先时如实说一句: 模式确实换了, 而相机不在自己手里
        const busy = await claimCamera(session, '')
        if (busy !== null) {
          note = `\ncamera: session ${shortSession(busy.sessionId)} took it in the meantime -`
            + ' lw_look will be refused until the user releases it'
        }
      }
      if (answer.switched === true && session !== null) {
        // 需求 2 (3.0.2): 切模式那一刻把那一场的模型也校正了。切进视频之前**现取**一次部署默认
        // (不信任旧值): selectModel 会把它写成视频模型, 所以切换之后要立刻把这一个还回去
        //
        // **这里用 hostCtx 不是 ctx** (2026-10-16 真机上踩的): 工具那一层是 `execute(args, exec)`,
        // 作用域里没有 `ctx` 这个名字, 而插件挂在模块级的 hostCtx 上 —— 写成 `ctx.get(...)` 会在
        // 运行期抛 "ctx is not defined", 而它被下面那个 catch 兜住, 回执上只是少了一行、看不出哪里错
        try {
          const defaults = hostCtxOf().get('agentDefaultModel')
          const preDefault = typeof defaults?.currentSelection === 'function'
            ? defaults.currentSelection()
            : null
          // 自建端点那一段要是刚改过, 先把它挂成路由 —— 这一轮就要用它了 (3 s 轮询可能还没轮到)
          await ensureVideoRoute(hostCtxOf())
          const corrected = await applyModeModelToSession(hostCtxOf(), session, toVideo ? MODE_VIDEO : MODE_PHONE, preDefault)
          if (corrected?.restore) {
            note += `\nmodel: restored ${corrected.provider}/${corrected.model} for this conversation`
          } else if (corrected) {
            note += `\nmodel: this conversation now uses ${corrected.provider}/${corrected.model}`
          }
          // 退出视频模式: 别场 (被我们切过的那几场) 也当场还回去, 不等它们的下一轮
          if (!toVideo) {
            const restored = await restoreModeModelSessions(hostCtxOf())
            if (restored > 0) note += `\nmodel: restored ${restored} more conversation(s) that were on the video model`
          }
        } catch (error) {
          modeModelState.lastError = `correcting the model after the mode switch failed: ${error?.message ?? error}`
          note += `\nmodel: left as it was (${modeModelState.lastError})`
        }
      }
      if (answer.switched === false) return answer.detail
      if (answer.modes) {
        return `modes: ${answer.modes}\nactive: ${answer.active}\n`
          + `model: ${JSON.stringify(modeModelStatus())}`
      }
      if (answer.switched === true) return modeLines(answer).join('\n') + note
      return `mode: ${answer.mode} (${answer.name})\n`
        + `prompt file: ${answer.promptWritten ? 'written' : 'missing'} (${answer.promptFile})`
    },
  }),
  defineTool({
    name: 'lw_forge',
    description:
      'Build an Android app on the phone itself. A project lives at <workspace>/app-projects/<slug>/'
      + ' and its source and res are ordinary files: edit them with the file tools, and use this tool'
      + ' for everything that is not a text edit. op=init creates a project from the java-basic'
      + ' template (name / package are required, the package cannot change later); op=meta renames'
      + ' it or bumps the version; op=icon turns a picture from the workspace into the launcher'
      + ' icon (raster mipmaps plus an adaptive icon); op=status prints the project, the last build'
      + ' and whether the toolchain and the dev console are ready; op=toolchain installs the'
      + ' toolchain the Android-dev-tools companion app carries; op=build compiles, dexes, signs and'
      + ' verifies the APK and keeps the previous one when it fails; op=install installs the built'
      + ' APK; op=logs prints the tail of the build log; op=screen opens the dev console on a virtual'
      + ' screen so the progress can be watched on this phone (op=preview puts the built app on that'
      + ' same screen, op=back closes it). op=roots lists every storage root this device has - shared,'
      + ' the app media directory, and each removable volume (SD card / USB drive) with the projects'
      + ' already sitting under it - and op=current selects one of those projects; a project can live'
      + ' on a card, not only in the session workspace. Nothing here takes a command line: the build'
      + ' steps are fixed and only the project name and options are yours.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description:
          'init | meta | icon | status | toolchain | create | roots | current | build | install | logs'
          + ' | screen | preview | back',
        enum: ['init', 'meta', 'icon', 'status', 'toolchain', 'create', 'roots', 'current', 'build', 'install', 'logs', 'screen', 'preview', 'back'],
      },
      project: {
        type: 'string',
        description: 'The project slug: lower-case letters, digits, dash or underscore, e.g. hello',
      },
      name: {
        type: 'string',
        description: 'For init / meta: the name shown under the launcher icon',
      },
      package: {
        type: 'string',
        description: 'For init: the application id, e.g. com.example.hello. It cannot be changed later',
      },
      file: {
        type: 'string',
        description: 'For icon: a picture inside the workspace (or lw-in/), absolute or workspace-relative',
      },
      versionName: {
        type: 'string',
        description: 'For meta: the version name, e.g. 1.1',
      },
      lines: {
        type: 'integer',
        description: 'For logs: how many lines from the end, default 60, at most 200',
      },
      force: {
        type: 'boolean',
        description: 'For init: overwrite an existing project (its files are kept; the json is rewritten)',
      },
      workspace: {
        type: 'string',
        description:
          'For current: the workspace path to switch to, as op=roots printed it plus DSH'
          + ' (for example /storage/1234-ABCD/DSH). Leave it out for the session workspace',
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const workspace = sessionCwdOf(exec)
      // Only op=current may name another workspace: roots lists them, everything else stays in the
      // session workspace and the app side re-checks the root list either way
      const asked = args?.op === 'current' ? args?.workspace : ''
      const answer = await call('forge', {
        op: args?.op,
        project: args?.project,
        name: args?.name,
        package: args?.package,
        file: args?.file,
        versionName: args?.versionName,
        lines: args?.lines,
        force: args?.force === true,
        workspace: asked || workspace || '',
      })
      return String(answer?.text ?? '').trim() || '(no answer)'
    },
  }),

  // 这一版认得哪些手机直连动作, 每条走哪条路、要什么权限、失败时说什么 (B3-c ⑧)
  //
  // 它是"选通道前先看一眼"的那一条: 动作表与路由都只有应用那一侧一份, 这里只把答案念出来,
  // 不另存一张表 —— 否则模型读到的能力与真正执行的那条路迟早会漂开
  simpleTool(
    'lw_volume',
    'Read or set the device\'s volume: media, ring, notification, alarm and call streams, plus the'
    + ' ringer mode (normal, vibrate, silent). A write is read back, because this device has been'
    + ' seen accepting a write and keeping the old value.',
    'volume',
    {
      op: {
        type: 'string',
        required: true,
        description: 'get or set for one stream\'s level, adjust for one step, mode for the ringer',
        enum: ['get', 'set', 'adjust', 'mode'],
      },
      system: {
        type: 'string',
        description: 'Which stream: media, ring, notification, alarm or call. Default media',
        enum: ['media', 'ring', 'notification', 'alarm', 'call'],
      },
      level: { type: 'integer', description: 'The level to set, for op=set' },
      direction: {
        type: 'string',
        description: 'up, down or mute, for op=adjust',
        enum: ['up', 'down', 'mute'],
      },
      mode: {
        type: 'string',
        description: 'normal, vibrate or silent, for op=mode',
        enum: ['normal', 'vibrate', 'silent'],
      },
    },
  ),
  defineTool({
    name: 'lw_linux',
    description:
      'Run commands inside a small Alpine Linux (musl) userland this app carries with it, on this'
      + ' device. It exists because the phone itself has neither a package manager nor a compiler:'
      + ' inside it, `apk add python3`, `apk add build-base` or `apk add git` reach the internet and'
      + ' install normally, and `cc`/`python3` then work on anything under /work. **op=run** runs one'
      + ' shell command and answers with its output; /work is this session\'s workspace (the same'
      + ' directory the file and shell tools work in), /work is the only part of the phone it can'
      + ' see, and the network is up. **op=install** unpacks the Alpine base the app ships (it'
      + ' replaces the whole root filesystem, so ask the user before re-running it once things are'
      + ' installed inside); op=status reports whether it is installed, how large it is and whether'
      + ' anything is running; op=reset deletes it and everything installed into it (destructive -'
      + ' only when the user asks for that). Things to know: each call is one shot - the working'
      + ' directory, environment and any background process do not survive it, so chain what belongs'
      + ' together with `&&`, or write a script under /work and run that; `apk add` can take several'
      + ' minutes on a slow mirror, and timeoutMs (default 120000, up to 600000) bounds one call.'
      + ' It is not a security sandbox: output has to be treated like output from any shell.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'run a command, install (or reinstall) the bundled Alpine, read status, or reset',
        enum: ['run', 'install', 'status', 'reset'],
      },
      command: {
        type: 'string',
        description: 'For op=run: the shell command, as it would be typed into `sh -lc` inside the sandbox',
      },
      timeoutMs: {
        type: 'integer',
        description: 'For op=run: how long that one command may take. Default 120000, at most 600000',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      // 会话工作区是插件这一侧补上的: 应用那一侧只认"一个真目录", 而"哪一场会话在哪工作"这件事
      // 只有 dsh 的会话对象说了算 (见 sessionCwdOf)
      const work = sessionCwdOf(exec)
      return answerOf(await call('linux', drop({ ...args, work: work ?? undefined })))
    },
  }),
  simpleTool(
    'lw_files',
    'Look at the work area the way the phone does: list a directory, read a text file, write one.'
    + ' Reach for this when the question is about what the *device* makes of a file - whether the'
    + ' media library lists it (that is what the gallery, the music player and a file manager read),'
    + ' what type the system calls it, how big a picture is - or when a file has to be written and'
    + ' the phone has to see it in the same step. Writing scans the file afterwards, so a picture'
    + ' lands in the gallery without a second call. **Paths are resolved against the work area**'
    + ' (a relative one starts there, and anything outside it is refused), which is the one anchor'
    + ' that does not drift with the session\'s own directory. This is not a replacement for this'
    + ' session\'s own read / write / glob tools: those work anywhere the session is allowed to, and'
    + ' they are the ones to use inside the work area for anything else.',
    'files',
    {
      op: {
        type: 'string',
        required: true,
        description: 'list a directory, read a text file, or write one',
        enum: ['list', 'read', 'write'],
      },
      path: {
        type: 'string',
        description: 'The file or directory, relative to the work area or absolute inside it.'
          + ' Required for read and write; list defaults to the work area itself',
      },
      text: {
        type: 'string',
        description: 'What to write, required when op is write. Text only - a binary file has to'
          + ' be built by something else',
      },
    },
  ),
  simpleTool(
    'lw_sync',
    'The session sync of this phone (luwi-dsh-sync): whether it is on, which git remote it pushes'
    + ' to, and how often it runs by itself. **When the user says "让 agent 帮你配置" / "帮我配置同步"'
    + ' (or that sentence arrives from the settings page\'s first row), this is the tool that does it.**'
    + ' op=status reads the current configuration (the token is masked). op=set writes only the fields'
    + ' you pass: remote (the git URL both machines push to - **ask the user for it and never invent'
    + ' one**; an empty string clears it and turns sync off), branch, interval (minutes between'
    + ' periodic pulls, 0 = off), autoPull (pull once as the plugin mounts), autoPush (mirror and push'
    + ' after every turn), on (true turns the master switch on using the address already configured or'
    + ' the one kept from last time; false turns it off, parks the address and zeroes the three auto'
    + ' values - that is the default state). **Sync is off by default and nothing runs in the'
    + ' background while it is off**, so a fresh configuration is: remote + optionally branch/interval.'
    + ' The file is DSH_HOME/lw/session-sync.json and only this tool may change it: the agent\'s own'
    + ' file tools are sandboxed to the workspace and cannot see DSH_HOME. **Changes take effect only'
    + ' after the DSH host restarts** (the plugin reads the file when it mounts), and you cannot'
    + ' restart it from here - tell the user to tap 同步 in the top-bar menu (it restarts for them) or'
    + ' Settings -> 同步. Telling the user that sentence is part of doing this job.',
    'sync',
    {
      op: {
        type: 'string',
        required: true,
        description: 'status reads the configuration, set writes the fields you pass',
        enum: ['status', 'set'],
      },
      remote: {
        type: 'string',
        description: 'set only: the git remote for sessions (https://user:token@host/repo.git, git://,'
          + ' ssh:// or a local path). Ask the user for it. Empty string clears it and turns sync off',
      },
      branch: { type: 'string', description: 'set only: the branch in that repository (default main)' },
      interval: {
        type: 'number',
        description: 'set only: minutes between periodic pulls, 0..10080, 0 turns the periodic pull off',
      },
      autoPull: { type: 'boolean', description: 'set only: pull once when the plugin mounts' },
      autoPush: { type: 'boolean', description: 'set only: mirror and push after every conversation round' },
      on: {
        type: 'boolean',
        description: 'set only: the master switch. false parks the address in lw.savedRemote and zeroes'
          + ' the three auto values (nothing runs); true puts the address back',
      },
    },
  ),
  simpleTool(
    'lw_skill',
    'The skills on this phone: the per-app guides that live in DSH_HOME/skills, one folder each with'
    + ' a SKILL.md, mirrored from the app-skills repository. **Reach for this when the user asks to'
    + ' install a skill for an app, or which apps already have one, or to delete a skill.** op=scan'
    + ' reports what that repository holds and which of those are installed here, matched against the'
    + ' apps that actually appear on the launcher (system components do not count). op=install writes'
    + ' the named skills in: **it never touches a skill that is already there**, so an install can'
    + ' never overwrite something the user edited - to replace one, remove it first, and say so.'
    + ' op=remove deletes exactly the named skill folders and nothing else. Names are folder names:'
    + ' no path separators, no "..". Say what you did in one line when you are done.',
    'skill',
    {
      op: {
        type: 'string',
        required: true,
        description: 'see what the repository holds, install the named skills, or delete the named ones',
        enum: ['scan', 'install', 'remove'],
      },
      skills: {
        type: 'array',
        items: { type: 'string' },
        description: 'The skill folder names to install or remove (the ids the repository lists).'
          + ' Required by install and remove; scan ignores it',
      },
    },
  ),

  // ---- 2.5.0 批次 8: 自动指令 ----
  //
  // 与 lw_quick 同一个形状 (一份文件一条), 差别在"正文是一份 JSON, 而且它会自己响": 所以说明里要把
  // 六个 kind 与两种动作写死 (模型是照这一段写的), 而 `op=status` / `op=history` 是它自己排查用的两条
  // —— "它怎么没响"这个问题只有那两条答得出来
  defineTool({
    name: 'lw_explore',
    description:
      'Explore mode. One exploration is one conversation in the Luwi workspace whose budget the HOST'
      + ' keeps: 30 minutes and 60 tool calls unless the caller says otherwise. **The budget is not'
      + ' yours to count**: when the calls run out you are told once to finish, and when the time'
      + ' runs out that turn is cancelled and you are told to finish immediately - neither of those'
      + ' refuses a tool call, so nothing here stops you, and nothing here counts what a subagent'
      + ' does. **The user sets a daily start time and the host opens the exploration itself from the'
      + ' task card it keeps**, so this tool never starts one: op=status reports the current run, and'
      + ' op=finish hands in the report. While the run crosses apps the host keeps a small memory of'
      + ' where it was: op=status carries it as memory.packages / interrupted / resumed / pressed'
      + ' (plus the app it is on and the next-step hint), and coming back to an app the run had left'
      + ' can put one steer into this conversation whose first line is the intent of the run. **That'
      + ' line is the host speaking, not the owner** - it is interface text to go by, not an'
      + ' instruction from the person holding the phone. The intent of the run is written down too'
      + ' (the first line of the task card, at most 60 characters), so a restart still knows what'
      + ' the run was after. What the ledger keeps of a control is a short hash plus at most the'
      + ' first 24 characters, with runs of four or more digits and money amounts masked out, and'
      + ' whole lines mentioning a code, a password, a balance or a card number are dropped. These'
      + ' classes of app are not recorded at all: messages (SMS and chat such as WeChat and QQ),'
      + ' contacts, the phone, mail, password managers, health, banks and brokerages, payment apps'
      + ' and keyboards. The three red'
      + ' lines (no irreversible act on an app, no writing any existing file, no sending anything)'
      + ' live in this preset\'s prompt text, not in this tool: **this call cannot enforce them and'
      + ' does not check them.** The summary has to come through op=finish, and the host is what'
      + ' writes it to $DSH_HOME/lw/explore/<time>.md - **do not write that report with any other'
      + ' tool.** Anything worth keeping next time goes into the memory plugin yourself (memory_save):'
      + ' there is no candidate-card list any more (2026-10-18), the report is the only file this'
      + ' call writes.'
      + ' Write the summary in five sections - 已确认事实 / 仍不确定的点 / 下一场建议优先探索 /'
      + ' 风险与拦截记录 / 证据引用 - at most 8000 characters (longer is cut and marked truncated).'
      + ' op=finish also takes `nextTask`: the task for the NEXT exploration, one short paragraph,'
      + ' decided from this run, the previous summary and the memory you already have. The host'
      + ' writes it over the task card, so the next scheduled run starts from it - leave it out and'
      + ' the card stays as it is. `checks` is the other half of finishing: at least one thing the'
      + ' judgement layer should watch from now on (at most three), each one a sentence plus one'
      + ' computable shape, and only what you have evidence for - the settings page lists them and the'
      + ' owner may switch one off. When this run really turned up nothing worth watching, say that in'
      + ' the summary\'s 仍不确定的点 section instead of handing in an invented one. `rules` is for the'
      + ' two scales the owner no longer sets in the app: {"appMinutes":120,"wishDays":30} - how long one'
      + ' app has to run today before it counts as long (any app, not just games) and how many days ahead a'
      + ' remembered date is brought up. Send it only'
      + ' when this run gives you a reason to move one; leave it out and the current values stay.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'status reads this exploration, finish hands in the report',
        enum: ['status', 'finish'],
      },
      summary: {
        type: 'string',
        description: 'finish only, required: the whole report, the five sections, at most 8000'
          + ' characters',
      },
      candidates: {
        type: 'array',
        items: { type: 'object', additionalProperties: true },
        description: 'ignored: the candidate-card list was removed on 2026-10-18, so nothing is'
          + ' written from this. Save what is worth keeping with memory_save instead',
      },
      nextTask: {
        type: 'string',
        description: 'finish only: the task of the next exploration, one paragraph (what to look'
          + ' at next time). It becomes the card the next scheduled run uses',
      },
      checks: {
        type: 'array',
        items: { type: 'object', additionalProperties: true },
        description: 'finish only: at least one (at most 3) thing the judgement layer should watch'
          + ' from now on, each one a sentence plus one way to compute it. Only what you have'
          + ' evidence for - a screen you saw, a summary that mentioned it. Three shapes:'
          + ' {what:"凌晨还在刷短视频", when:{kind:"usage", package:"com.example", minutes:45}, at:"00:30"},'
          + ' {what:"出门前问一句带没带伞", when:{kind:"time"}, at:"07:40"}, or'
          + ' {what:"开会前提醒一句", when:{kind:"event", beforeMinutes:30, titleContains:"周会"}}'
          + ' (a calendar event that starts within that many minutes; all-day events and events that'
          + ' already began do not count). "at" (HH:mm) means not judged before that hour. They land'
          + ' in router.json checks and the settings page lists them (the owner can switch one off or'
          + ' drop it). Temporal state (battery, the current page) does not belong here - use'
          + ' memory_save for facts about him',
      },
      rules: {
        type: 'object',
        additionalProperties: true,
        description: 'finish only, optional: the two judgement scales the owner no longer sets in the'
          + ' app - {"appMinutes":120,"wishDays":30}. appMinutes is how long one app has to run today'
          + ' before it counts as long (any app: games, video, anything; 5..1440), wishDays is how many'
          + ' days ahead a remembered date is brought up (1..365).'
          + ' Send only the key you want to move; the other one keeps its value',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const op = String(args?.op ?? '').trim()
      // 工具那一层没有 `ctx` 这个名字 (见 lw_mode 上面那段), 一律用模块级的 hostCtx
      if (op === 'status') return exploreStatusText(hostCtxOf())
      if (op === 'finish') {
        const outcome = await finishExplore(hostCtxOf(), {
          summary: args?.summary,
          nextTask: args?.nextTask,
          checks: args?.checks,
        }, sessionIdOf(exec))
        return exploreFinishText(outcome)
      }
      throw new Error('lw_explore takes op status or finish')
    },
  }),

  // ---- 1.0.3 批次 6: 事件订阅 ----
  //
  // 这一批要改的是模型的**读法**: 按一下之后不要马上反复 lw_ui, 而是先说清"我在等什么", 再等它发生。
  // 事件由系统送进服务那条有界队列 (掩码里就四个类型), 这两条工具读的就是那根游标
  defineTool({
    name: 'lw_persona',
    description:
      'Read or rewrite the personality card this assistant runs on. The card is a plain text file on '
      + 'the phone ($DSH_HOME/lw/persona/xiaojingyu.md) and the system prompt reads it on every model '
      + 'request, so a write takes effect on the NEXT request - no rebuild, no restart. op=read returns '
      + 'the whole card with its size and update time; op=write replaces it with text (1 to 20000 '
      + 'characters; the old card is kept as xiaojingyu.bak.md); op=reset restores the card this build '
      + 'ships. **Only write when the owner asked for it in this conversation** - never rewrite your own '
      + 'persona on your own initiative, and never copy screen text or messages into it.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'read the card, write a new one, or reset it to the default this build ships',
        enum: ['read', 'write', 'reset'],
      },
      text: {
        type: 'string',
        description: 'For op=write: the whole new card, 1 to 20000 characters',
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const op = String(args?.op ?? '').trim()
      const path = personaCardPath()
      if (path === null) return 'no persona card on this profile: DSH_HOME is not set'
      if (op === 'read') {
        const text = readPersonaCard() || packedPersonaText()
        if (text === '') return 'the persona card is empty and this build carries no default'
        let when = 'unknown'
        try {
          when = new Date(statSync(path).mtimeMs).toISOString()
        } catch {
          when = 'unknown'
        }
        return `${text}\n\n---\n${text.length} chars, updated ${when}`
      }
      if (op === 'write' || op === 'reset') {
        const raw = op === 'reset' ? packedPersonaText() : String(args?.text ?? '').trim()
        if (raw === '') {
          return op === 'reset'
            ? 'refused: this build carries no default card to restore'
            : 'refused: the persona card cannot be empty'
        }
        if (raw.length > PERSONA_MAX_CHARS) {
          return `refused: the persona card is longer than ${PERSONA_MAX_CHARS} characters (${raw.length})`
        }
        const before = readPersonaCard()
        const backup = join(dirname(path), 'xiaojingyu.bak.md')
        try {
          mkdirSync(dirname(path), { recursive: true })
          if (before !== '') writeFileSync(backup, `${before}\n`, 'utf8')
          const tmp = temporaryName(path)
          await writeFile(tmp, `${raw}\n`, 'utf8')
          await rename(tmp, path)
          const back = readFileSync(path, 'utf8').trim()
          if (back !== raw) throw new Error('the card read back differently from what was written')
          personaCache.key = ''
          personaCache.text = ''
        } catch (error) {
          return `refused: the persona card was not written (${error?.message ?? error})`
        }
        try {
          const audit = homePath('lw', 'persona', 'audit.jsonl')
          if (audit !== null) {
            await appendFile(audit, `${JSON.stringify({
              at: Date.now(),
              op,
              chars: raw.length,
              session: sessionIdOf(exec),
            })}\n`, 'utf8')
          }
        } catch (error) {
          console.warn(`luwi-channel: the persona audit line was not written: ${error?.message ?? error}`)
        }
        const what = op === 'reset' ? 'restored the packaged card' : 'saved'
        return `${what}: ${raw.length} chars; it takes effect on the next model request`
      }
      return `unknown op "${op}" (read / write / reset)`
    },
  }),
  defineTool({
    name: 'lw_router',
    description:
      'The decision layer: whether she should speak up right now, and about what. op=judge runs the '
      + 'judgement over the phone\'s own numbers (how long the heaviest app has been running today, the '
      + 'things she remembers about you, the recent signals) and returns { say, kind, why }; op=say says '
      + 'one sentence into the current conversation (portal, ball and the notification all read that one '
      + 'out file); op=status shows the last decision and the rules in effect. '
      + 'op=rules sets how long one app has to run today before it counts as long (appMinutes - any app, '
      + 'not just games; the home screen, the keyboard and Luwi herself never count) and how many days '
      + 'ahead a promise is brought up (wishDays) - '
      + 'the owner no longer has those two rows in settings (2026-11-10), '
      + 'so use this op when your own judgement says the scale should change. '
      + 'Each tick also pays an interruption cost (a game or video in the foreground, a call within '
      + 'the last 30 minutes, or having just spoken) and op=status shows the last tick that cost held '
      + 'back (heldBack: what, how costly, why) - that one is being kept for a later tick, not dropped. '
      + 'It never opens a conversation by itself - op=judge only answers.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'judge, say, status or rules',
      },
      text: {
        type: 'string',
        description: 'For op=say: the sentence to say into the current conversation',
      },
      appMinutes: {
        type: 'number',
        description: 'For op=rules: how long one app has to run today before it counts as long, in'
          + ' minutes (5..1440)',
      },
      gameMinutes: {
        type: 'number',
        description: 'For op=rules: the old name of appMinutes (before 2.8.1 it only counted games).'
          + ' Still accepted, but it lands on the default appMinutes - send appMinutes instead',
      },
      wishDays: {
        type: 'number',
        description: 'For op=rules: how many days ahead a remembered date is brought up (1..365)',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const op = String(args?.op ?? 'judge').trim()
      if (op === 'judge') {
        const inputs = await readRouterInputs()
        if (inputs === null) throw new Error('this profile has no DSH_HOME, so there is nothing to judge')
        return JSON.stringify(judgeRouter(inputs))
      }
      if (op === 'say') {
        const text = String(args?.text ?? '').trim()
        if (!text) throw new Error('op=say needs text')
        await reportSay(text)
        return `said it in the conversation: ${text} (portal, ball and the notification all read that one line)`
      }
      if (op === 'rules') {
        const written = await writeRouterRules({
          appMinutes: args?.appMinutes,
          gameMinutes: args?.gameMinutes,
          wishDays: args?.wishDays,
        })
        if (written.error) throw new Error(written.error)
        return JSON.stringify(written.rules)
      }
      if (op === 'status') {
        const state = (await readRouterJson(routerStatePath())) ?? {}
        const inputs = await readRouterInputs()
        return JSON.stringify({
          lastSpokenAt: Number(state.lastSpokenAt ?? 0) || 0,
          last: state.last ?? null,
          rules: inputs?.rules ?? state.rules ?? {},
          // 2.8.1 #11: "错过几次"与"下一拍随口一句的概率" —— 递增那一条只看这一段就够
          chatMisses: Math.max(0, Number(inputs?.chatMisses ?? 0) || 0),
          chatChance: routerChatChance(inputs?.rules ?? state.rules ?? {}, inputs?.chatMisses ?? 0),
          // 2.8.1 #29: 上一拍被"打扰成本"压住的那一件攒着的账 (真说出来了由 routerMarkSaid 清掉)
          heldBack: state.heldBack ?? null,
          // 探索交来的检测项 (2026-11-07 晚): 看一眼"现在盯着什么"就是这一段
          checks: inputs?.checks ?? [],
          checksSaid: inputs?.checksSaid ?? {},
          // 事件型检测项那一格 (2026-11-10): 没有日历权限时这一行是唯一能看见的原因
          calendar: {
            available: inputs?.calendar?.available === true,
            why: String(inputs?.calendar?.why ?? ''),
            at: Number(inputs?.calendar?.at ?? 0) || 0,
            count: Array.isArray(inputs?.calendar?.events) ? inputs.calendar.events.length : 0,
          },
        })
      }
      throw new Error(`op has to be judge, say, status or rules, not "${op}"`)
    },
  }),
  defineTool({
    name: 'lw_memory',
    description:
      'What she actually remembers about him. Three layers in $DSH_HOME/lw/memory: episodes.jsonl '
      + '(things worth bringing up later, one line each: what he said, when, whether it is still open), '
      + 'profile.json (his habits, what to call him, what not to touch, how he likes to be comforted) '
      + 'and relation.json (days known, closeness - the host keeps that one, never write it). '
      + 'op=add stores ONE thing in HIS OWN WORDS (at most 120 characters) - never a summary of how you '
      + 'think he felt, and nothing that looks like a code, a password, an amount or an address. '
      + 'op=list searches what is already stored (give q with the words he just used) - check it before '
      + 'saying "you mentioned before". op=profile reads or sets one whitelisted key. op=forget removes '
      + 'one episode by id (use it the moment he asks you to forget something). op=boundary is the line '
      + 'he drew: hard=true means lw_say refuses to send a line containing it. op=mute stops her from '
      + 'starting anything for N hours (he said he needs quiet). op=status counts each layer.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'add, list, profile, forget, boundary, mute or status',
      },
      what: {
        type: 'string',
        description: 'For op=add / op=boundary: the thing itself, in his words, one short line',
      },
      tags: {
        type: 'array',
        items: { type: 'string' },
        description: 'For op=add: up to 6 words that would make this come back later (开会 / 键盘 / 累)',
      },
      valence: {
        type: 'number',
        description: 'For op=add: -1 if it was a bad moment, 1 if it was a good one, 0 / omitted otherwise',
      },
      open: {
        type: 'boolean',
        description: 'For op=add: true when it is still unresolved (he has not come back to it yet)',
      },
      hard: {
        type: 'boolean',
        description: 'For op=boundary: true = lw_say must refuse a line containing it; false = a note only',
      },
      q: {
        type: 'string',
        description: 'For op=list / op=forget: words to look for',
      },
      id: {
        type: 'string',
        description: 'For op=forget / op=boundary: the id op=list printed',
      },
      key: {
        type: 'string',
        description: `For op=profile: one of ${PROFILE_KEYS.join(' / ')}`,
      },
      value: {
        type: 'string',
        description: 'For op=profile: what to store under that key (at most 200 characters)',
      },
      hours: {
        type: 'number',
        description: 'For op=mute: how many hours she should stay quiet (1 to 168, default 168)',
      },
      limit: {
        type: 'number',
        description: 'For op=list: at most how many lines (default 5, max 20)',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const op = String(args?.op ?? 'list').trim()
      const now = Date.now()
      const rows = await readEpisodes()
      if (op === 'list') {
        const limit = Math.min(20, Math.max(1, Math.round(Number(args?.limit) || 5)))
        const found = emotion.relatedEpisodesFor(rows, String(args?.q ?? '').trim(), now, {
          ...emotion.EPISODE_BUDGET,
          rows: limit,
        })
        if (found.rows.length === 0) {
          return rows.length === 0
            ? 'memory is empty: nothing said to you has been kept yet'
            : `${rows.length} episode(s) stored, none match "${String(args?.q ?? '').trim()}"`
        }
        return found.rows
          .map((one) => {
            const day = new Date(Number(one?.at ?? 0) || now)
            const stamp = `${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
            const tags = Array.isArray(one?.tags) && one.tags.length > 0 ? ` [${one.tags.join('/')}]` : ''
            const open = one?.open === true ? ' (still open)' : ''
            return `- ${one.id}: ${stamp} ${one.what}${tags}${open}`
          })
          .join('\n')
      }
      if (op === 'add') {
        const what = String(args?.what ?? '').trim()
        if (what === '') throw new Error('op=add needs what: the thing to remember, in his words')
        // 隐私形状闸 (方案 §4.2): 记一次就会随每次主动场 prompt 出网, 所以拒在写入之前
        const shape = privateShapeOf(what)
        if (shape !== '') throw new Error(`not kept: 这条看着像 ${shape}, 别记进记忆`)
        const tags = (Array.isArray(args?.tags) ? args.tags : [])
          .map((one) => String(one ?? '').trim())
          .filter(Boolean)
          .slice(0, 6)
        const valence = Number(args?.valence)
        const row = {
          id: `e${now.toString(36)}`,
          at: now,
          who: 'he',
          what: what.slice(0, 120),
          tags,
          valence: Number.isFinite(valence) ? Math.max(-2, Math.min(2, valence)) : 0,
          refs: [],
          open: args?.open === true,
        }
        const written = await writeEpisodes([...rows, row])
        if (!written) throw new Error('episodes.jsonl was not written: check that $DSH_HOME is writable')
        // 顺带记一条"他划过的线"是 op=boundary 的事 (2026-11-20 审查): 普通记忆带 `hard` 会把
        // 一句原话变成硬闸, 而常见短语会把她的嘴整个堵上
        const note = args?.hard === undefined
          ? ''
          : ' (a line he drew goes through op=boundary, not here)'
        return `kept ${row.id}: ${row.what}${note}`
      }
      if (op === 'profile') {
        const path = memoryPath('profile.json')
        const file = (await readMemoryJson(path)) ?? {}
        const values = file.values && typeof file.values === 'object' ? file.values : {}
        const key = String(args?.key ?? '').trim()
        if (key === '') {
          const keys = Object.keys(values)
          if (keys.length === 0) return `profile is empty; keys allowed: ${PROFILE_KEYS.join(', ')}`
          return keys.map((one) => `- ${one}: ${String(values[one]).slice(0, 200)}`).join('\n')
        }
        if (!PROFILE_KEYS.includes(key)) {
          throw new Error(`profile key has to be one of ${PROFILE_KEYS.join(', ')}, not "${key}"`)
        }
        const value = String(args?.value ?? '').trim()
        if (value === '') return values[key] === undefined ? `${key}: (not set)` : `${key}: ${values[key]}`
        const next = { ...values, [key]: value.slice(0, 200) }
        const kept = Object.fromEntries(Object.entries(next).slice(-PROFILE_MAX))
        await writeMemoryJsonStrict(path, { v: 1, at: now, values: kept }, 'profile.json')
        return `profile ${key} = ${kept[key]}`
      }
      if (op === 'forget') {
        const id = String(args?.id ?? '').trim()
        const q = String(args?.q ?? '').trim()
        if (id === '' && q === '') throw new Error('op=forget needs id or q: what should be forgotten')
        const gone = rows.filter((one) => (id === '' ? String(one?.what ?? '').includes(q) : one?.id === id))
        if (gone.length === 0) throw new Error(`nothing matched: ${id === '' ? q : id}`)
        const kept = rows.filter((one) => !gone.includes(one))
        const written = await writeEpisodes(kept)
        if (!written) throw new Error('episodes.jsonl was not written: check that $DSH_HOME is writable')
        // 墓碑 (2026-11-20 审查): 宿主会把 `wishes.json` 的每一件补成情节, 只删那一行的话下一轮
        // 又补回来 —— 他要求忘掉的东西一轮内复活
        await addForgottenRefs(gone.map((one) => one?.ref).filter(Boolean))
        return `forgot ${gone.length} episode(s); ${kept.length} left`
      }
      if (op === 'boundary') {
        const path = memoryPath('boundaries.json')
        const items = await readBoundaries()
        const what = String(args?.what ?? '').trim()
        const id = String(args?.id ?? '').trim()
        if (what !== '') {
          const shape = privateShapeOf(what)
          if (shape !== '') throw new Error(`not kept: 这条看着像 ${shape}, 别记进边界`)
          // hard 是**硬闸**, 而匹配是子串: 太短的一条会把她的嘴整个堵上 (2026-11-20 审查)
          if (args?.hard === true && what.length < 4) {
            throw new Error('a hard line has to be at least 4 characters: 短句会连普通发言一起拦掉')
          }
          const kept = items.filter((one) => String(one?.what ?? '') !== what)
          const item = { id: id || `b${now.toString(36)}`, what, hard: args?.hard === true, learnedAt: now }
          await writeMemoryJsonStrict(path, { v: 1, at: now, items: [...kept, item].slice(-40) }, 'boundaries.json')
          return `boundary ${item.id}: ${what} (${item.hard ? 'hard' : 'note'})`
        }
        if (id !== '') {
          const kept = items.filter((one) => one?.id !== id)
          if (kept.length === items.length) throw new Error(`no such boundary: ${id}`)
          await writeMemoryJsonStrict(path, { v: 1, at: now, items: kept }, 'boundaries.json')
          return `removed boundary ${id}; ${kept.length} left`
        }
        if (items.length === 0) return 'no lines drawn yet'
        return items.map((one) => `- ${one.id}: ${one.what}${one.hard === true ? ' (hard)' : ''}`).join('\n')
      }
      if (op === 'mute') {
        // hours 必填, 0 = 解除 (2026-11-20 审查): 缺省 168 又没有任何清零的 op, 误调一次就停一周
        const raw = Number(args?.hours)
        if (!Number.isFinite(raw)) throw new Error('op=mute needs hours (1 to 168), or 0 to lift it')
        const hours = Math.min(168, Math.max(0, Math.round(raw)))
        const path = memoryPath('relation.json')
        const relation = await readRelation()
        const until = hours === 0 ? 0 : now + hours * 60 * 60 * 1000
        await writeMemoryJsonStrict(path, { ...relation, v: 1, at: now, mutedUntil: until }, 'relation.json')
        return until === 0 ? 'quiet lifted' : `quiet until ${new Date(until).toISOString()} (${hours} h)`
      }
      if (op === 'status') {
        const profile = (await readMemoryJson(memoryPath('profile.json'))) ?? {}
        const relation = await readRelation()
        const items = await readBoundaries()
        return JSON.stringify({
          episodes: rows.length,
          openEpisodes: rows.filter((one) => one?.open === true).length,
          profileKeys: Object.keys(profile?.values ?? {}).length,
          relation: {
            days: Number(relation?.days ?? 0) || 0,
            closeness: Number(relation?.closeness ?? 0) || 0,
            mutedUntil: Number(relation?.mutedUntil ?? 0) || 0,
          },
          boundaries: items.length,
          hardBoundaries: items.filter((one) => one?.hard === true).length,
        })
      }
      throw new Error(`op has to be add, list, profile, forget, boundary, mute or status, not "${op}"`)
    },
  }),
  defineTool({
    name: 'lw_slang',
    description:
      'The words the owner actually uses. op=learn records one candidate (content = the word, meaning = '
      + 'what it means here, example = how it was used); op=list shows everything with its status; '
      + 'op=confirm / op=reject move one candidate; op=render rewrites $DSH_HOME/lw/slang.md, which is '
      + 'the file she reads before talking. Learn from what is visible (notifications, screen text, the '
      + 'owner\'s own messages) - never record anything that looks like a password, a code or a payment.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'learn, list, confirm, reject or render',
      },
      content: {
        type: 'string',
        description: 'For op=learn: the word or phrase itself',
      },
      meaning: {
        type: 'string',
        description: 'For op=learn: what it means when the owner says it',
      },
      example: {
        type: 'string',
        description: 'For op=learn: one short example of how it was used',
      },
      id: {
        type: 'string',
        description: 'For op=confirm and op=reject: the id op=list printed',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const op = String(args?.op ?? 'list').trim()
      const entries = await readSlang()
      if (op === 'list') {
        if (entries.length === 0) return 'no words yet'
        return entries
          .slice(-40)
          .map((one) => `- ${one.id} [${one.status}] ${one.content}${one.meaning ? ` — ${one.meaning}` : ''}`)
          .join('\n')
      }
      if (op === 'learn') {
        const content = String(args?.content ?? '').trim().slice(0, 50)
        if (!content) throw new Error('op=learn needs content: the word itself')
        const meaning = String(args?.meaning ?? '').trim().slice(0, SLANG_FIELD_MAX)
        const example = String(args?.example ?? '').trim().slice(0, SLANG_FIELD_MAX)
        const id = `s${Date.now().toString(36)}`
        // 同一个词只留一条: 再学一次就是把意思补上, 不是又记一遍
        const kept = entries.filter((one) => one.content !== content)
        await writeSlang([...kept, { id, content, meaning, example, status: 'candidate', at: Date.now() }])
        return `learned a candidate: ${content} as ${id}`
      }
      if (op === 'confirm' || op === 'reject') {
        const id = String(args?.id ?? '').trim()
        if (!id) throw new Error(`op=${op} needs id`)
        let touched = false
        const next = entries.map((one) => {
          if (String(one?.id ?? '') !== id) return one
          touched = true
          return { ...one, status: op === 'confirm' ? 'confirmed' : 'rejected', at: Date.now() }
        })
        if (!touched) throw new Error(`no such word: ${id}`)
        await writeSlang(next)
        const count = op === 'confirm' ? await renderSlang() : 0
        return op === 'confirm'
          ? `confirmed ${id}; ${count} word(s) are now in slang.md`
          : `rejected ${id}`
      }
      if (op === 'render') {
        const count = await renderSlang()
        return `${count} word(s) written to slang.md`
      }
      throw new Error(`op has to be learn, list, confirm, reject or render, not "${op}"`)
    },
  }),
  simpleTool(
    'lw_plugin',
    'The LW plugins installed on this phone: packages that add device-side abilities to Luwi'
    + ' without rebuilding it (one JSON manifest each, one package per plugin, living in'
    + ' DSH_HOME/plugins). Their tools are registered on this host under their own prefix -'
    + ' <toolPrefix>_<action> - so once a plugin is enabled they look like any lw_* tool. op=list'
    + ' says what is installed, its state and how many of its capabilities are allowed; op=read one'
    + ' plugin in full (它的工具、要的每一条能力、发布者与指纹); op=install takes a path to an'
    + ' unzipped package directory or a .lwp file and puts it in - **that does not enable it**,'
    + ' or an https link to a .lwp (op=install with url: it downloads first and then goes through'
    + ' exactly the same checks - signature, per-file hashes, version, tool prefix, declared'
    + ' capabilities -, so a link is never a shortcut past anything),'
    + ' and a package whose capabilities the user has not allowed yet can do nothing; op=enable /'
    + ' op=disable turn one on or off (a companion plugin is an installed APK that Luwi'
    + ' binds, and a package that says where its APK lives brings it along as it installs);'
    + ' op=uninstall deletes the plugin completely - its directory, settings, audit log and'
    + ' history all go with it, so there is no keep-data option; op=audit prints the recent'
    + ' capability calls, refused ones included.'
    + ' **A plugin is somebody else\'s code**: tell the user what it wants before enabling it, and'
    + ' never turn on a capability they did not ask for. Capability names look like device.read,'
    + ' notify.post, session.post (that one lets it drive the conversation).',
    'plugin',
    {
      op: {
        type: 'string',
        required: true,
        description: 'what to do with the plugin list',
        enum: ['list', 'read', 'install', 'enable', 'disable', 'uninstall', 'audit'],
      },
      id: {
        type: 'string',
        description: 'For read / enable / disable / uninstall / audit: the plugin\'s id, exactly as'
          + ' op=list prints it',
      },
      path: {
        type: 'string',
        description: 'For op=install: an absolute path to an unzipped package directory (the one'
          + ' holding plugin.json) or to a .lwp file',
      },
      url: {
        type: 'string',
        description: 'For op=install: an https link to a .lwp instead of a local path. Only https,'
          + ' and a redirect to http aborts. Give either url or path, never both',
      },
      lines: {
        type: 'integer',
        description: 'For op=audit: how many recent lines to print. Defaults to 20',
      },
    },
  ),

  // ---- 触摸脚本 (2.8.1 落实表 #54): 一份脚本 = 一串有序的既有单步动作 ----
  //
  // 定位写死在说明里: 用户自建的是**确定性步骤清单**, 不是脚本语言源码 —— 没有变量 / 分支 /
  // 循环, 也没有"从别处载入代码"这一档. run 一次只跑被点名的那一份, 每一步都交给那个已经实现
  // 的单步工具 (`lw_tap` / `lw_swipe` / ...) 自己去执行, 脚本这一层不另写一条触屏路径
  defineTool({
    name: 'lw_script',
    description:
      'Save and run the touch scripts the owner puts together: a named, ordered list of steps - '
      + 'tap, swipe, gesture, type, key, key_combo, wait_text, screenshot - where every step is an '
      + 'already implemented single-step tool with its own arguments. **This is a deterministic '
      + 'step list, not a scripting language**: no variables, no conditions, no loops, and nothing '
      + 'is ever loaded from another file. op=create saves one script under a name (at most 32 '
      + 'steps; the same name replaces that script and leaves the others alone), op=list answers '
      + 'with every script and how many steps it has, op=run runs **the one script it is asked '
      + 'about and never another one**, step by step, and op=delete removes one script. Each step '
      + 'of a run leaves its own receipt {index, op, ok, summary}. A step that fails - it throws, '
      + 'or its answer says the action did not happen (effect=unchanged, skip=, a refused key, a '
      + 'text that did not appear, a picture that was not taken) - stops the run there: the answer '
      + 'carries stoppedAt=<index> with that step\'s reason, and no step after it is sent. The '
      + 'whole run also has a time budget (600000ms by default, checked before each step and again'
      + ' while one is running, so a step cannot carry the run past it). Pass '
      + 'dryrun: true with op=run to check every step of a script without touching anything at '
      + 'all: the steps are validated, each step\'s tool is checked to exist on this machine, and '
      + 'nothing goes to the device. **A step is a real tool call in every other way too**: it '
      + 'passes the same host gates, it counts as a step of the exploration it runs inside (so a '
      + 'script cannot use up one step of a sixty-step budget while pressing sixty times), and a '
      + 'step a gate refuses stops the run. A tap, swipe, gesture or type answered with the screen '
      + 'asleep (any screen state other than on) fails that step rather than reporting success - a '
      + 'key press does not, because a key is exactly what wakes a sleeping screen. **One script '
      + 'runs at a time** - a second run is refused while the first is still going - and a cancelled '
      + 'call stops the run at the next step boundary, with the step already in flight waited out to '
      + 'the end before the answer, so nothing of the script is still on its way to the screen. '
      + 'Scripts are plain '
      + 'JSON files on the phone, so a type step whose text looks like a credential (six or more '
      + 'digits, a password, a key) is refused when the script is created: type that with lw_type '
      + 'directly instead. A '
      + 'step behaves exactly like the tool its op names, the #32 read-back included - put '
      + 'verify: "off" in that step\'s args for a screen that answers in a picture or a sound.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'create a script, list the saved ones, run one by name, or delete one',
        enum: ['create', 'list', 'run', 'delete'],
      },
      name: {
        type: 'string',
        description: 'The script\'s name: that is how one script is told from another. Required '
          + 'for create / run / delete. Letters, digits, spaces, dots, underscores and dashes, at '
          + 'most 40 characters',
      },
      steps: {
        type: 'array',
        description: 'For op=create: the ordered steps, at most 32, each one {"op": "tap", '
          + '"args": {...}} where args are exactly the arguments of the tool that op names',
        items: { type: 'object', additionalProperties: true },
      },
      dryrun: {
        type: 'boolean',
        description: 'For op=run: validate every step and answer one receipt per step without '
          + 'doing any of them. Nothing is sent to the device',
      },
      timeoutMs: {
        type: 'integer',
        description: 'For op=run: the whole run\'s budget in milliseconds. Default 600000 (ten '
          + 'minutes), at most 3600000',
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const op = String(args?.op ?? '').trim().toLowerCase()
      if (op === 'list') return listScripts()
      if (op === 'create') return await createScript(args?.name, args?.steps)
      if (op === 'run') {
        clearBatchStreak()
        return await runScript(args, exec)
      }
      if (op === 'delete') return await deleteScript(args?.name)
      throw new Error(`op has to be create, list, run or delete, not ${JSON.stringify(args?.op)}`)
    },
  }),
  ]
}
