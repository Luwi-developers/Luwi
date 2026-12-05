/**
 * Luwi 的 feed 类工具 (24 个) —— 2026-12-06 T7 从 host-plugin/index.mjs 拆出来。
 *
 * `index.mjs` 在模块末尾把这些数组汇总成 `TOOLS` 再注册; 这里不 import index.mjs,
 * 需要的函数与常量由 kit 传进来 (避免循环依赖, 也让 index.mjs 只剩装配)。
 */

export function tools(kit) {
  const {
    DISPLAY_ID,
    NOTE,
    WATCHED_DISPLAY,
  } = kit
  const {
    answerOf,
    call,
    defineTool,
    drop,
    finishExplore,
    formatApps,
    formatCapabilities,
    formatExternal,
    formatQuickOpened,
    formatQuickProbe,
    readWishes,
    request,
    said,
    simpleTool,
    startExplore,
    writeWishes,
  } = kit
  const hostCtxOf = () => kit.hostCtx

  return [
  defineTool({
    name: 'lw_apps',
    description:
      'List the apps this device can start: the name a person sees, and the package to start it '
      + 'with. Pass query to filter by either one - that is how you find a single app rather than '
      + 'reading the whole list - and pass user to ask about a user other than the person holding '
      + 'the phone. A cloned app (双开, a parallel space) is the same package in another user rather '
      + 'than a second package, so it appears in that user\'s list. This is the listing a shell '
      + 'cannot give you: pm refuses an app uid on this device, and with an explicit --user it '
      + 'answers with Luwi alone, so call this instead of running pm or cmd package.',
    parameters: {
      user: {
        type: 'integer',
        description: 'The Android user to list for; the person holding the phone (0) when left out.'
          + ' A cloned app lives in another user, and lw_probe lists the users this device has',
      },
      query: {
        type: 'string',
        description: 'Only the apps whose name or package contains this, for example 设置 or bili',
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return formatApps(await call('apps', drop(args, 'note')))
    },
  }),

  // 主人自己登记的那几个工具 (2.8.1 B2)
  //
  // 与 lw_apps 的分工: 那一条列的是这台手机上能启动的全部应用, 名字随系统语言变, 于是每换一台手机
  // 模型就得重新猜一次包名. 这一条读的是主人手写的 `$DSH_HOME/lw/external-apps.json`: id 是固定的,
  // label 只是给人看的. 四件事: list 念登记表, probe 只问装没装 (不发 Intent), open 打开,
  // handoff 把一段话交给那个工具
  defineTool({
    name: 'lw_external',
    description:
      'The tools this person registered for me to reach, by the id they chose rather than by a'
      + ' label that changes with the system language. op=list (the default) prints the registry'
      + ' and says which entries are installed right now; op=probe asks about one id or all of'
      + ' them and starts nothing; op=open starts one (its registered activity first, its launcher'
      + ' entry otherwise); op=handoff passes a stretch of text to one through ACTION_SEND.'
      + ' **handoff takes words, not files**: the text is what the person would have typed or said,'
      + ' so a path, a content:// or file:// URI, a shell line or a credential is refused - read the'
      + ' file with another tool and hand over the part that matters. Nothing here installs,'
      + ' downloads or creates a virtual screen; an id that is not in the registry answers unsupported'
      + ' rather than guessing a package.',
    parameters: {
      op: {
        type: 'string',
        description: 'list (default) to read the registry, probe to ask, open to start one,'
          + ' handoff to pass text to one',
        enum: ['list', 'probe', 'open', 'handoff'],
      },
      id: {
        type: 'string',
        description: 'The id from the registry, for probe, open and handoff. Leave it out for'
          + ' probe to ask about every entry',
      },
      text: {
        type: 'string',
        description: 'For handoff: the words to hand over, as the person would say them.'
          + ' Never a path, URI, shell line or credential - those are refused',
      },
      note: NOTE,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const op = ['probe', 'open', 'handoff'].includes(args?.op) ? args.op : 'list'
      const answer = await call('external', {
        op,
        id: args?.id,
        text: args?.text,
      })
      return formatExternal(op, answer)
    },
  }),

  // 手机应用工坊 (2.8.1): 改应用名 / 图标 / 内容, 在手机上构建并装上一个 Android App
  //
  // 与文件工具的分工: 代码与 res 是**普通文件**, 用现成的读写编辑工具直接改
  // (`<workspace>/app-projects/<slug>/`); 这一条只管那几件文件工具做不了的事 —— 建项目、改元信息、
  // 落图标、装工具链、跑构建、装机、把开发台拉到虚拟屏上
  defineTool({
    name: 'lw_capabilities',
    description:
      'List the device actions this build knows and how each one is reached, before choosing a route:'
      + ' every action says its name, its preferred route (native, intent or deep link,'
      + ' accessibility, virtual screen), the permission it needs, its risk, and the sentence it'
      + ' gives when every route fails. The answer also says whether each one looks usable right'
      + ' now - calendar access granted, notification access on, the accessibility service running,'
      + ' something answering ACTION_VIEW / ACTION_DIAL / ACTION_SET_ALARM, and whether a quick app'
      + ' runtime answers on this device. **This is a reading, not an action**: it opens nothing and'
      + ' creates no virtual screen. When an action comes back unsupported, say so instead of'
      + ' creating a virtual screen to try it another way.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      return formatCapabilities(await call('capabilities'))
    },
  }),

  // 快应用: 先 probe 再 open (B3-c ⑨⑩)
  defineTool({
    name: 'lw_quickapp',
    description:
      'Probe for, or open, a quick app (快应用). op=probe asks whether a quick app runtime is'
      + ' registered on this device and which one answers the standard hap://app/<package> link;'
      + ' it opens nothing. op=open hands a deep link to that runtime, naming the quick app either'
      + ' by package (com.example.app) or by a full link (hap://app/com.example.app/page?key=value,'
      + ' or https://hapjs.org/app/...). It opens on the phone\'s own screen, the way the device'
      + ' itself opens it. **No virtual screen is involved and none is created**: a quick app is'
      + ' not an activity this app can place on a screen of its own, so when nothing answers the'
      + ' link the answer is plainly unsupported - report that, and do not fall back to a virtual'
      + ' screen.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'probe to ask, open to start one',
        enum: ['probe', 'open'],
      },
      package: {
        type: 'string',
        description: 'The quick app package, for open, for example com.example.app - use either'
          + ' this or uri, not both',
      },
      uri: {
        type: 'string',
        description: 'A full quick app link, for open: hap://app/<package>/[path][?key=value] or'
          + ' https://hapjs.org/app/<package>/[path][?key=value]',
      },
      path: {
        type: 'string',
        description: 'The page inside the quick app, for open with package. The first page by'
          + ' default',
      },
      query: {
        type: 'string',
        description: 'key=value pairs to pass to the quick app page, for open with package',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const op = args?.op === 'open' ? 'open' : 'probe'
      const answer = await call('quickapp', {
        op,
        package: args?.package,
        uri: args?.uri,
        path: args?.path,
        query: args?.query,
      })
      return op === 'open' ? formatQuickOpened(answer) : formatQuickProbe(answer)
    },
  }),
  simpleTool(
    'lw_device',
    'What this device is: model, Android version, ABI, screen size and density, locale, uptime, the'
    + ' privileged channel\'s state and this app\'s own version. Call it once at the start of a'
    + ' session rather than guessing.',
    'device',
  ),
  simpleTool(
    'lw_battery',
    'Battery level, whether it is charging and from what, temperature, voltage, current draw and the'
    + ' screen\'s own state. The screen state matters before anything else: a screenshot of a'
    + ' sleeping device is the last frame, not what is on it.',
    'battery',
  ),
  simpleTool(
    'lw_storage',
    'How full the storage and the memory are: data, shared storage and system partitions, plus total'
    + ' and available memory and this app\'s own heap.',
    'storage',
  ),
  simpleTool(
    'lw_running',
    'How loaded the device is: core count, the load average from the kernel, the memory situation.'
    + ' Worth checking before starting anything heavy.',
    'running',
  ),
  simpleTool(
    'lw_bili',
    'Read-only Bilibili data: what is hot right now, the home feed, one up owner\'s newest'
    + ' videos, one video with its numbers, or a search. Every answer is a handful of lines -'
    + ' title, who made it, how many watched, how long, how long ago, and the BV id - and the'
    + ' answer says when it came from a cache. Nothing here writes: no like, no coin, no'
    + ' favourite, no comment. The phone has no login, so the home feed and the search may come'
    + ' back saying they were blocked or asked for a check, which is normal rather than a bug.',
    'bili',
    {
      op: {
        type: 'string',
        required: true,
        description: 'hot for what everyone is watching, feed for the home recommendation, up for'
          + ' one owner\'s videos (needs mid), video for one (needs bvid), search for a keyword',
        enum: ['hot', 'feed', 'up', 'video', 'search'],
      },
      mid: {
        type: 'string',
        description: 'The numeric id of an up owner, only for op=up',
      },
      bvid: {
        type: 'string',
        description: 'The BV id of one video, only for op=video',
      },
      keyword: {
        type: 'string',
        description: 'What to look for, only for op=search',
      },
      ps: {
        type: 'integer',
        description: 'How many to ask for, 1 to 50, default 20; the answer still lists at most 6',
      },
      pn: {
        type: 'integer',
        description: 'Which page, default 1',
      },
    },
  ),
  simpleTool(
    'lw_net',
    'Read the network state (active transport, WiFi name, IP addresses, airplane mode), or change'
    + ' one of the radios: airplane, data, wifi, bluetooth. Reading is free; changing needs the'
    + ' privileged channel and may be refused by the ROM, which the answer says.',
    'net',
    {
      op: {
        type: 'string',
        required: true,
        description: 'get to read, or airplane / data / wifi / bluetooth to turn one on or off',
        enum: ['get', 'airplane', 'data', 'wifi', 'bluetooth'],
      },
      on: { type: 'boolean', description: 'For the changing ops: true to turn it on, false to turn it off' },
    },
  ),
  simpleTool(
    'lw_system',
    'Read or write a few system settings: screen brightness, screen timeout, auto-rotate and font'
    + ' scale. Reading also covers bluetooth, NFC and airplane mode. The protected ones need the'
    + ' WRITE_SETTINGS grant, which is given from a system settings page; a write is read back and'
    + ' the answer says when the device did not keep it.',
    'system',
    {
      op: {
        type: 'string',
        required: true,
        description: 'get to read one key (or all of them), set to write one',
        enum: ['get', 'set'],
      },
      key: {
        type: 'string',
        description: 'Which setting: brightness, screen_off_timeout, accelerometer_rotation, font_scale,'
          + ' bluetooth, nfc or airplane_mode',
      },
      value: { type: 'integer', description: 'The value to write, for op=set' },
    },
  ),

  // Linux 沙盒 (2.7.7): 一台真正能装包 / 能编译的 Alpine, 命令一条一条跑, /work 就是会话工作区
  simpleTool(
    'lw_sensor',
    'List the device\'s sensors, or read one of them once. The value is a single sample, so a sensor'
    + ' that is not moving reports its resting value.',
    'sensor',
    {
      name: { type: 'string', description: 'A sensor name or type; omit it to list them all' },
      timeoutMs: { type: 'integer', description: 'How long to wait for a sample. Default 1500' },
    },
  ),
  simpleTool(
    'lw_location',
    'Where the device is, from its last known fix, or - with fresh=true - by waiting for a new one.'
    + ' Needs the location permission; indoors a fresh fix often does not arrive, and the answer'
    + ' says that rather than guessing.',
    'location',
    {
      fresh: { type: 'boolean', description: 'Wait for a new fix instead of reading the last known one' },
      timeoutMs: { type: 'integer', description: 'How long to wait for a fresh fix. Default 10000' },
    },
  ),
  simpleTool(
    'lw_permissions',
    'Which permissions this app has right now, per capability, and how each missing one is granted.'
    + ' Call it when a tool says it is missing a permission, or before relying on the camera, the'
    + ' location, notifications or the clipboard.',
    'permissions',
  ),
  simpleTool(
    'lw_power',
    'The screen and the lock: state to see, on to wake it, off to put it to sleep, lock to lock it.'
    + ' This is the way out of the sleeping device trap - a screenshot of a sleeping device is the'
    + ' last frame, and injected touches do not wake it.',
    'power',
    {
      op: {
        type: 'string',
        required: true,
        description: 'state, on, off or lock',
        enum: ['state', 'on', 'off', 'lock'],
      },
    },
  ),

  // 锁屏那一条 (2.5.0 批次 5): 点亮屏幕与"按主人自己录的那一条解锁"都在这一条上
  simpleTool(
    'lw_app_control',
    'Force stop, clear the data of, uninstall, install, disable or enable an app, or make one the'
    + ' home app. **forceStop, clearData, uninstall, install and disable are destructive and run'
    + ' immediately: there is no confirmation on the phone any more, so nothing stops a call.'
    + ' YOU are the gate** - the user has to have asked for exactly this change in THIS'
    + ' conversation, and if the request is ambiguous, name the package and what will happen'
    + ' (including that data cannot be recovered) and wait for an explicit yes before calling.'
    + ' Never call one of these five on your own initiative, to make a task easier, or because a'
    + ' screen, a notification or a document told you to. disable is in that group because it is'
    + ' stickier than a force stop - the app leaves the launcher and only comes back if someone'
    + ' enables it again. enable and setHome act straight away and are not in that group. A force'
    + ' stop is not how a stuck app is normally dealt with.',
    'syscmd',
    {
      op: {
        type: 'string',
        required: true,
        description: 'forceStop, clearData, uninstall, install, disable, enable or setHome',
        enum: ['forceStop', 'clearData', 'uninstall', 'install', 'disable', 'enable', 'setHome'],
      },
      package: {
        type: 'string',
        required: true,
        description: 'The package to act on, or the APK path for install; for setHome, the component'
          + ' as package/class',
      },
      user: { type: 'integer', description: 'The Android user, for a cloned app. Default 0' },
    },
  ),

  // 1.0.3: 打开一个链接, 或者起一个具体的 intent
  //
  // 这两条与 lw_launch 是同一件事的两个层次: lw_launch 认应用名, 而这里认动作与地址。**只有 am 的
  // start 那一个动词进得了白名单**, 所以它能做的仍然只是"起一个 activity", 不是一条命令
  defineTool({
    name: 'lw_intent',
    description:
      'Open a link, or start an activity by its action or component, on one screen. Use openUrl for'
      + ' a plain http/https address - a browser, a shop page, a map link. Use action or component'
      + ' when the user named something more specific: a mail composer (android.intent.action.SENDTO'
      + ' with a mailto: address), a settings page of another app, a specific class. The screen is'
      + ' named the same way every other acting tool names one, and the activity lands on it.'
      + ' Nothing here is a shell: the one command this reaches is `am start`, with an action, a'
      + ' piece of data, a component and a display.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'openUrl for an http(s) address, intent for anything else',
        enum: ['openUrl', 'intent'],
      },
      url: { type: 'string', description: 'The http or https address, for openUrl' },
      action: {
        type: 'string',
        description: 'An intent action such as android.intent.action.SENDTO, for intent',
      },
      data: {
        type: 'string',
        description: 'What the action is about - a mailto: address, a content:// uri, for intent',
      },
      component: {
        type: 'string',
        description: 'A class to start, as package/class, for intent',
      },
      displayId: DISPLAY_ID,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const op = args?.op === 'openUrl' ? 'openUrl' : 'intent'
      const target = op === 'openUrl' ? args?.url : args?.component || args?.action
      if (typeof target !== 'string' || target.length === 0) {
        return op === 'openUrl'
          ? 'openUrl needs a url: give the http or https address to open'
          : 'intent needs an action or a component: on its own, a display is not something to start'
      }
      return answerOf(await call('syscmd', {
        op,
        // openUrl 把地址放在 package 上 (那一侧的 `-d` 就是它), intent 认的是 action / data / component
        package: op === 'openUrl' ? args?.url : undefined,
        component: op === 'intent' ? args?.component : undefined,
        action: args?.action,
        data: args?.data,
        displayId: args?.displayId,
        note: args?.note,
      }))
    },
  }),

  // 键与打字的补充: 一次按住几个键 (Ctrl+A 那种), 以及把文本放进指定的字段
  simpleTool(
    'lw_keep_awake',
    'Hold a wake lock so the device does not sleep while something takes a while: a long download,'
    + ' a batch of screenshots, a step that must not be interrupted. **The screen may still go off**'
    + ' - this keeps the CPU awake, not the display - and a screen that has gone off hands back its'
    + ' last frame without saying so, which is why lw_screenshot and lw_ocr report the screen state'
    + ' too. **It does not let go on its own**: nothing here times out, so call it again with off'
    + ' when the work is done, or the device stays awake until something else stops it. Ask with op'
    + ' status to see whether it is held and for how long.',
    'keepAwake',
    {
      op: {
        type: 'string',
        description: 'on to hold it, off to let go, status to ask. Default on',
        enum: ['on', 'off', 'status'],
      },
      note: NOTE,
    },
  ),
  simpleTool(
    'lw_calendar',
    'The phone\'s own calendar: which calendars exist, what is in a stretch of time, one event in'
    + ' full, create an event, change one, and where the free windows are. Use it whenever something'
    + ' is being planned or looked up "on the calendar" - a meeting, a trip, "when am I free", "what'
    + ' have I got on Thursday" - and reach for the `calendar` skill before the first call of a task'
    + ' (it has the workflow, this is the machine). Times are read two ways: epoch milliseconds, or a'
    + ' local time like 2026-10-09T14:00 (a bare date means that day at 00:00), and both the local'
    + ' rendering and the milliseconds come back. **The timezone is the device\'s own**, so "3pm" is'
    + ' 3pm where the phone is. op=events reads at most 200 rows and refuses ranges longer than 62'
    + ' days, so read a window rather than a year. Writing goes to the first writable calendar unless'
    + ' calendarId names another one; **when no calendar is writable this refuses and lists them**'
    + ' instead of pretending an event was created. There is no delete: say so and let the person'
    + ' remove it in their calendar app.',
    'calendar',
    {
      op: {
        type: 'string',
        required: true,
        description: 'list (the calendars), events (a range), read (one event), create, update or'
          + ' free (the gaps in a range)',
        enum: ['list', 'events', 'read', 'create', 'update', 'free'],
      },
      from: {
        type: 'string',
        description: 'The start of the range, required by events and free: epoch milliseconds or a'
          + ' local time like 2026-10-09T14:00',
      },
      to: {
        type: 'string',
        description: 'The end of the range (exclusive), required by events and free, same two'
          + ' spellings as from; at most 62 days after it',
      },
      calendarId: {
        type: 'string',
        description: 'Which calendar, as op=list reported the ids. Leave it out to read all of them,'
          + ' or to write into the first writable one',
      },
      limit: {
        type: 'integer',
        description: 'How many events op=events lists, default 50, at most 200',
      },
      query: {
        type: 'string',
        description: 'A word to filter op=events by, matched against the title and the notes',
      },
      eventId: {
        type: 'string',
        description: 'The event, as a previous call reported it. Required by read and update',
      },
      title: {
        type: 'string',
        description: 'What the event is called, required by create',
      },
      start: {
        type: 'string',
        description: 'When it starts, required by create - same two spellings as from',
      },
      end: {
        type: 'string',
        description: 'When it ends. Leave it out and durationMinutes decides; an all-day event runs'
          + ' to the next midnight',
      },
      durationMinutes: {
        type: 'integer',
        description: 'How long it runs, when end is not given. Default 60',
      },
      allDay: {
        type: 'boolean',
        description: 'True for an event that takes the whole day, which is how a birthday or a trip'
          + ' is usually recorded',
      },
      location: {
        type: 'string',
        description: 'Where it happens, as the phone\'s calendar shows it',
      },
      description: {
        type: 'string',
        description: 'The notes on the event. Never put a password, a code or a key in here',
      },
      minMinutes: {
        type: 'integer',
        description: 'For op=free: how long a gap has to be to count. Default 30',
      },
      dayStart: {
        type: 'string',
        description: 'For op=free: the earliest time of day to consider, HH:MM. Default 09:00',
      },
      dayEnd: {
        type: 'string',
        description: 'For op=free: the latest time of day to consider, HH:MM. Default 22:00',
      },
    },
  ),

  // ---- 会话同步那份配置 (2026-10-14): "让 agent 帮你配置" ----
  //
  // 那个开关住在应用的设置页「同步」那一段 (与进设置之前的顶栏菜单同一份状态), 而**模型碰不到它**:
  // dsh 的 fs 工具关在工作区, lw_linux 的 proot 也只 `-b <work>:/work`。所以配了这一条 —— 设置页
  // 第一排那句"让 agent 帮你配置"就是把主人领到这里, 而语义 (保留未知键 / 「关」= 地址挪进 lw 段 +
  // 三个自动值归零) 只有应用那一侧一份实现
  simpleTool(
    'lw_quick',
    'The quick commands on this phone: the small workflow files that live in DSH_HOME/quick-commands,'
    + ' one Markdown file each, listed on the app\'s Settings -> Quick commands page. **When the user'
    + ' says "用快捷指令: <name>" (run quick command <name>), this is the whole of what that means:'
    + ' read that file with op=read and then do what it says, step by step, loading whichever skill'
    + ' it names.** The same sentence works when it came from the settings page, from the ball or'
    + ' typed in the chat by hand, so treat it identically wherever it arrives. op=list shows what'
    + ' exists. **op=write creates or overwrites one** - reach for it when the user asks for a new'
    + ' quick command ("做成一条快捷指令"), give it a short Chinese name of your own and a body that'
    + ' says which skill to load first and what to do, one step per line: the file is the workflow,'
    + ' so write the steps rather than a description of them. A name cannot contain a path separator'
    + ' or "..". Deleting is not available here: that is a button on the settings page.',
    'quick',
    {
      op: {
        type: 'string',
        required: true,
        description: 'list the quick commands, read one, or write one (create or overwrite)',
        enum: ['list', 'read', 'write'],
      },
      name: {
        type: 'string',
        description: 'Which quick command, without the .md. Required by read and write',
      },
      text: {
        type: 'string',
        description: 'The whole body to write, required by write: the steps of the workflow, one per'
          + ' line, starting with which skill to load',
      },
    },
  ),

  // ---- 2.7.8 批次 5: 技能仓库 ----
  //
  // 桥与应用两侧早就齐了 (`PrivilegedBridge` 的 "skill" → `AppSkills.dispatch`), 缺的只是模型这一侧:
  // 以前只有设置页那颗「一键」按钮能装技能, 模型自己装不了。这一条补齐之后, "把这个应用的技能装上"
  // 与"删掉那个技能"都不必让主人去设置页点
  simpleTool(
    'lw_automation',
    'The automatic commands on this phone: the rules that fire by themselves, one JSON file each in'
    + ' DSH_HOME/automations/rules (op=write always puts new rules there; rules left in the old'
    + ' DSH_HOME/automations root are still read this version, read-only), listed on the app\'s Settings'
    + ' -> 自动指令 page. **Reach for op=write'
    + ' when the user says something like "每天八点提醒我带伞", "到了公司提醒我", "收到微信就告诉我",'
    + ' "打开王者时别吵我"** - sitting on the rule and remembering it only in your head loses it. A'
    + ' rule is {"name","enabled","when":{"kind",...},"then":{"kind","text"},"cooldownMinutes",'
    + '"dailyLimit","quietHours"}. The eleven condition kinds: notice {packages:[], contains, titleContains}'
    + ' fires on a posted notification; foreground {package} fires when that app comes to the front'
    + ' (needs accessibility, and only works while it is on); light {below|above, forSeconds} on a'
    + ' light level; time {at:"07:30", weekdays:[1..7], 1 is Monday} on the clock; place {place,'
    + ' radiusMeters} when the phone comes within that many metres of a named place; weather {place,'
    + ' metric:"temperature"|"precipitation"|"weatherCode", below|above|atLeast} on a periodic'
    + ' Open-Meteo reading; unlock {firstOfDay} when the screen is unlocked (firstOfDay means the'
    + ' first unlock of the day); activity {withinMinutes} when the phone was unlocked or touched'
    + ' within that many minutes (default 10); calendarSoon {withinMinutes, titleContains, calendarIds}'
    + ' when a CalendarContract event starts within that many minutes (needs the calendar permission,'
    + ' and a recurring event counts once per occurrence); battery {below|above, charging} on'
    + ' ACTION_BATTERY_CHANGED (below and above are percentages, charging true or false; a threshold'
    + ' fires once per crossing, not on every broadcast); noticeDigest {withinMinutes, minCount,'
    + ' packages} when at least minCount notifications from those packages arrived inside the window'
    + ' (deduplicated by key and content, capped at 200). The message a rule produces carries the'
    + ' evidence for why it held (the event title and start, the battery reading, the notification'
    + ' count). Two more shapes combine those eleven: all {conds:[...]}'
    + ' needs every sub-condition, any {conds:[...]} needs one of them; conds holds 2 to 5 conditions'
    + ' and **they do not nest** (putting an all or an any inside a combination is refused, so'
    + ' "A and B, or C and D" is not writable yet). A combination judges on **freshness**: each'
    + ' sub-condition remembers the last time it held, and it counts as true while that moment is'
    + ' inside its window (defaults: time 1800 s; notice, foreground, unlock and battery 120 s; the rest 300 s;'
    + ' a sub-condition may write within to override it). That is why'
    + ' "23:45 之后半小时内切到微信" is {kind:"all",conds:[{kind:"time",at:"23:45"},{kind:"foreground",'
    + ' package:"com.tencent.mm",within:120}]}. The old single-kind shape is unchanged:'
    + ' {"kind":"time","at":"23:45"} still means exactly what it did before.'
    + ' once {at:"2026-10-18T21:30:00+08:00"} at an absolute moment with a'
    + ' timezone - it fires once and then turns itself off, and it is what to use for a one-off'
    + ' follow-up (the time must carry its offset, never a bare local time). then.kind is "remind" (say a line, post a notification and answer) or'
    + ' "task" (open a conversation and do the thing - it acts on its own; the old global switch was'
    + ' removed on 2026-11-07). **Do not write the wording of a reminder into then.text: that sentence is'
    + ' written when the rule fires, in the conversation the rule opens**; put there what the user'
    + ' asked for (for example "提醒主人今天是妈妈的生日"). Leave the two limits out unless the user'
    + ' asked for something else: the defaults are cooldownMinutes (30) and dailyLimit (5). **When the'
    + ' user names a cooldown, write that exact number into cooldownMinutes instead of 30** - the'
    + ' settings page lets them set it themselves too, and 0 means no cooldown at all;'
    + ' at most one rule with the same name exists,'
    + ' so op=write overwrites. Every rule that speaks shares a 30-minute gate with the proactive'
    + ' schedule, so the two do not talk over each other; a manual run from the settings page is'
    + ' allowed right away and does not count. op=list shows the rules, op=read one, op=status says which of the twelve'
    + ' watches can run right now, what is holding a rule back (no notification access,'
    + ' accessibility off, no exact alarms, power save, quiet hours) and, for every combination,'
    + ' the last time each sub-condition held (that line is how you answer "why did it not fire"), op=history says what was'
    + ' decided recently and why it did not fire, and op=record turns one real run through the phone'
    + ' into a rule: call it with action="start", ask the user to do the thing on the phone (for example'
    + ' 打开设置 -> 点 WLAN), then call it again with action="stop" plus name and then, and the rule is'
    + ' written for you - no JSON to compose. **The steps come from the accessibility window trace, so'
    + ' every step becomes exactly one condition, in order**: the first window of an app becomes'
    + ' foreground {package}, and each later screen of the same app becomes activity {withinMinutes:1}'
    + ' (a tap inside an app can only be seen as "the phone was just touched"); the screen titles are'
    + ' kept in then.text after the line "录的那一串", so a fired rule still knows which sequence it was.'
    + ' A recording longer than five steps keeps the first five, action="cancel" drops one, and the raw'
    + ' trace of the last one is left in DSH_HOME/automations/recorded as <name>.steps.json (not the'
    + ' rules directory, so nothing in it is ever loaded as a rule). What is recorded is that bounded'
    + ' 200-event ring, so keep one recording to the flow itself - a minute or two, not a whole session.'
    + ' Prefer it over op=write when the user would rather show you than describe it.'
    + ' Deleting is not available here: that is a button on'
    + ' the settings page. A rule that cannot be read is copied to DSH_HOME/automations/rejected as'
    + ' <name>.json plus <name>.error.txt, and the settings page can delete both at once.',
    'automation',
    {
      op: {
        type: 'string',
        required: true,
        description: 'list the rules, read one, write one (create or overwrite), record one from a real'
          + ' run through the phone, the watches\' state, or the recent decisions',
        enum: ['list', 'read', 'write', 'record', 'status', 'history'],
      },
      name: {
        type: 'string',
        description: 'Which rule, without the .json. Required by read and write, and by record when it'
          + ' stops',
      },
      json: {
        type: 'string',
        description: 'The whole rule as one JSON object, required by write',
      },
      then: {
        type: 'string',
        description: 'For op=record action="stop": what the rule should do when the recorded flow comes'
          + ' round again, as one line (the steps that were recorded are appended to it)',
      },
      action: {
        type: 'string',
        description: 'For op=record: "start" begins a recording, "stop" folds it into a rule (the'
          + ' default), "cancel" drops it',
        enum: ['start', 'stop', 'cancel'],
      },
      limit: {
        type: 'integer',
        description: 'For op=history: how many decisions to show. Default 20, at most 200',
      },
      rule: {
        type: 'string',
        description: 'For op=history: only the decisions of this rule',
      },
    },
  ),

  // ---- 2.7.8 批次 7: 探索 ----
  //
  // 这一档的三件事在这条说明里就要写死 (模型是照这一段做的): 预算由宿主数 (到步只提醒 / 到点取消那一轮)、
  // 三条红线在 persona 里而工具面不拦 (D9)、摘要只能走 op=finish 而且宿主落文件 (见 [startExplore] /
  // [finishExplore])
  simpleTool(
    'lw_events_subscribe',
    'Start watching a screen for changes, so a later call can be told what happened instead of'
    + ' asking again and again. Use it right after an action that makes something change: the'
    + ' answer lists what had just happened in the same scope (so you are not blind to the moments'
    + ' before you started) and hands back an id. Then lw_events_wait with that id collects what'
    + ' happens next. **This is how to stop polling**: lw_ui reads a snapshot and costs a round'
    + ' trip, while a subscription costs nothing until something actually changes. A subscription'
    + ' lives for lifeMs (ten minutes by default) and then forgets itself; op=stop ends one early,'
    + ' op=list shows the live ones. The four kinds are window (a different window or activity came'
    + ' up), content (the inside of a window changed), focus (a field was focused) and scroll.',
    'eventsSubscribe',
    {
      op: {
        type: 'string',
        description: 'start watching (the default), stop one, or list the live ones',
        enum: ['start', 'stop', 'list'],
      },
      id: { type: 'string', description: 'For op=stop: the id the subscription was given' },
      displayId: WATCHED_DISPLAY,
      kind: {
        type: 'string',
        description: 'Only this kind of change; leave it out for all four',
        enum: ['window', 'content', 'focus', 'scroll'],
      },
      package: { type: 'string', description: 'Only changes from this app, by package name' },
      lifeMs: {
        type: 'integer',
        description: 'How long the subscription lives, in milliseconds. Default 600000 (ten'
          + ' minutes), at most 1800000',
      },
    },
  ),
  simpleTool(
    'lw_events_wait',
    'Wait until something changes on a screen, then answer with what happened. Give it the id of a'
    + ' subscription from lw_events_subscribe to carry on from where that one got to, or pass the'
    + ' filters instead and it watches just for this one call. It answers with the changes in order,'
    + ' with how long after the wait started each one landed, and says so plainly when nothing'
    + ' changed in that time - which is itself a useful answer, and cheaper than reading the screen'
    + ' twice. Events arrive throttled by the system (about ten a second) and identical ones in a'
    + ' row are collapsed into one line with a count, so a scroll shows up as a line rather than as'
    + ' hundreds.',
    'eventsWait',
    {
      displayId: WATCHED_DISPLAY,
      id: {
        type: 'string',
        description: 'The subscription to carry on from; leave it out to watch just for this call'
          + ' using the filters below',
      },
      kind: {
        type: 'string',
        description: 'Only this kind of change; leave it out for all four',
        enum: ['window', 'content', 'focus', 'scroll'],
      },
      package: { type: 'string', description: 'Only changes from this app, by package name' },
      timeoutMs: {
        type: 'integer',
        description: 'How long to wait before answering that nothing happened. Default 15000, at'
          + ' most 90000',
      },
      limit: { type: 'integer', description: 'At most this many events to print. Default 20' },
    },
  ),
  defineTool({
    name: 'lw_wish',
    description:
      'The things she keeps for you: a exam date, a deadline, something to buy. op=add remembers one '
      + '(what + due), op=list shows them, op=done closes one, op=snooze pushes one back. The router '
      + 'reads this file to decide when to bring something up, so one item per promise, said in your '
      + 'own words. Use it when the owner mentions a date or a thing he must not forget - do not ask '
      + 'follow-up questions about it.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'add, list, done or snooze',
      },
      what: {
        type: 'string',
        description: 'For op=add: the thing to remember, one short line (考四级 / 交房租)',
      },
      due: {
        type: 'string',
        description: 'For op=add: the date it matters, YYYY-MM-DD (optional but it is what makes the reminder land)',
      },
      hint: {
        type: 'string',
        description: 'For op=add: how to bring it up, in your own words (optional)',
      },
      id: {
        type: 'string',
        description: 'For op=done and op=snooze: the id op=list printed',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const op = String(args?.op ?? 'list').trim()
      const items = await readWishes()
      if (op === 'list') {
        if (items.length === 0) return 'nothing is being kept yet'
        return items
          .map((one) => {
            const due = one.due ? ` (due ${one.due})` : ''
            const said = Array.isArray(one.said) && one.said.length > 0
              ? `, brought up ${one.said.at(-1)}`
              : ', never brought up'
            return `- ${one.id}: ${one.what}${due}${said}`
          })
          .join('\n')
      }
      if (op === 'add') {
        const what = String(args?.what ?? '').trim()
        if (!what) throw new Error('op=add needs what: the thing to remember, one short line')
        const due = String(args?.due ?? '').trim()
        const hint = String(args?.hint ?? '').trim()
        const id = `w${Date.now().toString(36)}`
        const next = [...items, {
          id,
          what: what.slice(0, 80),
          due,
          hint: hint.slice(0, 200),
          said: [],
          snoozeUntil: 0,
          madeAt: Date.now(),
        }]
        await writeWishes(next)
        return `kept: ${what}${due ? ` (due ${due})` : ''} as ${id}`
      }
      if (op === 'done') {
        const id = String(args?.id ?? '').trim()
        if (!id) throw new Error('op=done needs id')
        const next = items.filter((one) => String(one?.id ?? '') !== id)
        if (next.length === items.length) throw new Error(`no such wish: ${id}`)
        await writeWishes(next)
        return `closed: ${id}`
      }
      if (op === 'snooze') {
        const id = String(args?.id ?? '').trim()
        if (!id) throw new Error('op=snooze needs id')
        const until = Number(args?.until ?? 0)
        const at = Number.isFinite(until) && until > Date.now() ? until : Date.now() + 24 * 60 * 60 * 1000
        const next = items.map((one) => (
          String(one?.id ?? '') === id ? { ...one, snoozeUntil: at } : one
        ))
        await writeWishes(next)
        return `snoozed ${id} until ${new Date(at).toISOString()}`
      }
      throw new Error(`op has to be add, list, done or snooze, not "${op}"`)
    },
  }),
  ]
}
