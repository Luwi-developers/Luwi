/**
 * Luwi 的 media 类工具 (17 个) —— 2026-12-06 T7 从 host-plugin/index.mjs 拆出来。
 *
 * `index.mjs` 在模块末尾把这些数组汇总成 `TOOLS` 再注册; 这里不 import index.mjs,
 * 需要的函数与常量由 kit 传进来 (避免循环依赖, 也让 index.mjs 只剩装配)。
 */

export function tools(kit) {
  const {
    BALL_WORKSPACE_NAME,
    LW_ASR_ENDPOINT,
    LW_ASR_ROUTE,
    LW_FILE_EXTS,
    LW_IMAGE_MAX_PER_CALL,
    MAX_VOICE_LINES,
    NOTE,
    SPEECH_ENGINE_DEEPSEEK,
    SPEECH_ENGINE_DEFAULT,
    SPEECH_ENGINE_GLM,
    SPEECH_ENGINE_SHERPA,
    STICKER_DIR_MAX_BYTES,
    STICKER_FETCH_TIMEOUT_MS,
    STICKER_FILE_OK,
    VOICE_COMMANDS,
    VOICE_DELIVER_TRIES,
    WAKEWORD_FILES,
    ballWorkspaceState,
    voiceCommands,
    voiceDelivery,
    voiceInterrupt,
    voiceReading,
  } = kit
  const {
    apply,
    ballWorkspace,
    call,
    defineTool,
    // `emotion` 是 index.mjs 顶层那个命名空间 (2026-12-13 补: `lw_say` 的硬边界那一行一直在用它,
    // 而 T7 拆出 media.mjs 时漏传了 —— 真机上 `lw_say` 每次都报 `emotion is not defined`)
    emotion,
    fileFinishedPicture,
    lwOutAppend,
    lwOutImage,
    lwOutPayload,
    lwOutSweep,
    lwSpeakLine,
    markStickerUsed,
    pickSticker,
    readAloudScript,
    readAloudText,
    readBoundaries,
    readLwSend,
    readLwStickerLimits,
    readStickerTags,
    replyConfirmSaid,
    replyRecordSay,
    replySayContext,
    reportSticker,
    request,
    resolveStickerForSay,
    said,
    sessionIdOf,
    simpleTool,
    speechEngineOf,
    speechInspect,
    speechPrepare,
    speechPrepareGlm,
    speechTranscribe,
    stagePictureForImageTools,
    startPluginTools,
    startVoiceInbox,
    stickerCatalogText,
    stickerEntriesOf,
    stickerExtOf,
    stickerNameOf,
    stickerStemOf,
    stickerTagsOf,
    stickerUntaggedText,
    temporaryName,
    voiceDeliver,
    voiceInboxState,
    voiceLedgerSnapshot,
    voiceSourceChoice,
    voiceWorkspaceReadings,
    wakeWordInspect,
    wakeWordLinesFor,
    wakeWordPrepare,
    withJson,
    writeStickerTags,
  } = kit
  const hostCtxOf = () => kit.hostCtx

  return [
  simpleTool(
    'lw_notifications',
    'Read the notification shade, and dismiss what is in it. This is how the agent finds out what'
    + ' the phone has been telling its owner: a message that arrived, a download that finished, a'
    + ' two-factor code. op=list gives one line per notification, newest first, each starting with'
    + ' the key that op=cancel takes - it names the app, the importance, whether it can be cleared'
    + ' at all, and the title and text. cancelling takes one key, or a package to clear everything'
    + ' that app posted. **Needs 通知使用权**, which no app can request at runtime: the answer says'
    + ' so, and the switch for it is in Luwi\'s own Settings -> 通知. Ongoing notifications (a'
    + ' music player, a call) are left alone and reported as such rather than as a failure.',
    'notifications',
    {
      op: {
        type: 'string',
        required: true,
        description: 'list what is in the shade, or cancel',
        enum: ['list', 'cancel'],
      },
      key: {
        type: 'string',
        description: 'For op=cancel: the key of one notification, exactly as op=list printed it',
      },
      package: {
        type: 'string',
        description: 'For op=cancel: clear every clearable notification from this app instead of'
          + ' naming one key',
      },
    },
  ),
  simpleTool(
    'lw_vibrate',
    'Vibrate the phone for a moment, as a nudge with no notification at all.',
    'vibrate',
    { ms: { type: 'integer', description: 'How long, in milliseconds. Default 200, at most 3000' } },
  ),
  simpleTool(
    'lw_clipboard',
    'Read or write the system clipboard. Writing works at any time and is the way to hand a long'
    + ' piece of text to another app without typing it. Reading only works while Luwi is the'
    + ' foreground app - that is an Android 10 rule, not this app\'s - and the answer says so when'
    + ' it cannot.',
    'clipboard',
    {
      op: {
        type: 'string',
        required: true,
        description: 'get to read the clipboard, set to replace it with text',
        enum: ['get', 'set'],
      },
      text: { type: 'string', description: 'What to write, required when op is set' },
    },
  ),
  simpleTool(
    'lw_share',
    'Hand text or a file to the system share sheet, so the person picks which app takes it. This is'
    + ' how a file the agent wrote in the work area gets into a chat app or an editor. The chooser'
    + ' opening is all this reports: which app takes it is the user\'s pick.',
    'share',
    {
      text: { type: 'string', description: 'Text to share, or the message to go beside a file' },
      path: { type: 'string', description: 'A file to share, as an absolute path' },
      mime: { type: 'string', description: 'The MIME type, when the extension does not say it' },
    },
  ),
  simpleTool(
    'lw_open_file',
    'Open a file with whichever app on the device handles its type. Use it to show the user a'
    + ' picture, a PDF or a document the agent produced.',
    'openFile',
    {
      path: { type: 'string', required: true, description: 'The file to open, as an absolute path' },
      mime: { type: 'string', description: 'The MIME type, when the extension does not say it' },
    },
  ),
  simpleTool(
    'lw_download',
    'Ask the system to download a URL into the shared Downloads folder, which is where a file has'
    + ' to be for the user to find it with a file manager. The system downloads it on its own'
    + ' schedule, so this reports that it was queued rather than that it finished.',
    'download',
    {
      url: { type: 'string', required: true, description: 'The http or https URL to download' },
      to: { type: 'string', description: 'The file name to save it as, taken from the URL by default' },
    },
  ),
  simpleTool(
    'lw_media',
    'Send a media transport key: play, pause, playPause, next, previous or stop. It goes to whatever'
    + ' the device considers its current media session.',
    'media',
    {
      op: {
        type: 'string',
        required: true,
        description: 'The transport control to send',
        enum: ['play', 'pause', 'playPause', 'next', 'previous', 'stop'],
      },
    },
  ),
  simpleTool(
    'lw_media_scan',
    'Ask the Android media library to index a file or a directory, and answer with what it made'
    + ' of each file. Use it after something wrote a picture, a video or a piece of audio that the'
    + ' gallery still cannot see: a file that lands in shared storage is not in the library until'
    + ' something scans it, and that is the difference between "the file is there" and "the person'
    + ' can find it". A relative path starts at the work area and an absolute one is taken as it is,'
    + ' so a file inside the work area works either way and one outside it (Downloads, for instance)'
    + ' has to be named in full - this only asks the system to index it and hands back the library\'s'
    + ' own answer, so it discloses no content. A file the scanner does not add (a `.nomedia`'
    + ' directory, a type it does not index) is reported as exactly that rather than as a failure.',
    'mediaScan',
    { path: { type: 'string', required: true, description: 'The file or directory to index' } },
  ),
  simpleTool(
    'lw_take_photo',
    'Take a photo with the device\'s own camera app, and leave it in the work area. This is for'
    + ' "show me what is in front of the phone" or "photograph this": it opens the system camera on'
    + ' the phone\'s own screen and waits (up to waitMs) for a picture to be written. **A person has'
    + ' to press the shutter** - the shutter is on the phone\'s screen, not on a virtual screen of'
    + ' ours, so this only works with someone holding the device. It answers whether the camera'
    + ' really came up, and whether a photo landed; when nothing did, the empty file it made is'
    + ' removed rather than left behind. Read the result back with read_image to see it, or hand it'
    + ' to the person with lw_open_file.',
    'takePhoto',
    {
      waitMs: {
        type: 'integer',
        description: 'How long to wait for the photo, in milliseconds. Default 20000, at most'
          + ' 120000 - a person has to take it in that time',
      },
      note: NOTE,
    },
  ),

  // ---- 2.5.0 批次 7: 日程与快捷指令 ----
  defineTool({
    name: 'lw_speech',
    description:
      'Transcribe speech on this phone. Three engines, and engine= picks one: '
      + 'engine=glm is Zhipu GLM-ASR-Nano (1.5 B, Q4_K, samples at a time of CPU: a couple of '
      + 'seconds for a short phrase, ten seconds or more for a long sentence), which is the accurate '
      + 'one and is reached only by naming it; engine=sherpa is SenseVoice '
      + '(Chinese, English, Cantonese, Japanese and Korean, with punctuation), which is the fast one; '
      + 'and engine=deepseek is the official DeepSeek speech input, which runs no model on the phone '
      + 'and instead sends the recording to `POST /v1/tools/asr` from this host, where the signed-in '
      + 'account token lives (so it needs a signed-in account or the API key from the getting-started '
      + 'card, and no model on disk). Both on-device engines keep the audio on the device; the '
      + 'deepseek one does not, and nothing is sent until it is asked for. Which engine the GUI voice '
      + 'input button and the ball use follows the choice made in getting started '
      + '(`$DSH_HOME/lw/voice-source.json`): the local model, or the DeepSeek account. '
      + 'op=status reports all three engines, which one is in use, and whether their models are on '
      + 'disk; op=prepare downloads the model named, from the hf-mirror copy (huggingface.co itself is '
      + 'unreachable from this phone) - GLM-ASR is about 1.6 GB, SenseVoice about 240 MB plus the '
      + '1.8 MB silero voice-activity model that the one-sentence window cuts segments with, and '
      + 'engine=deepseek has nothing to download; op=transcribe turns one 16 kHz mono PCM16 WAV file '
      + 'into text.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'status, prepare or transcribe',
      },
      engine: {
        type: 'string',
        description:
          'glm (accurate, 1.5 B, slow, and 1.6 GB of weights of its own), sherpa (fast, small), or '
          + 'deepseek (the official DeepSeek speech input: no model, needs a signed-in account, and '
          + 'the recording leaves the phone); op=status ignores this, and leaving it out follows the '
          + 'choice made in getting started',
      },
      wav: {
        type: 'string',
        description:
          'Absolute path of a 16 kHz mono PCM16 WAV file, required for op=transcribe',
      },
      language: {
        type: 'string',
        description:
          'auto, zh, en, yue, ja or ko (default auto, which lets the model decide)',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const asked = speechEngineOf(args.engine)
      // 没点名就照引导里做过的那个选择 (2026-11-15, 2.8.1 #6): 选了账号那条的机器, 一句话与页面那颗
      // 麦克风走的是官方接口, 而不是"再下一份 240 MB"
      const chosen = voiceSourceChoice()
      const engine = asked ?? (chosen === SPEECH_ENGINE_DEEPSEEK ? SPEECH_ENGINE_DEEPSEEK : SPEECH_ENGINE_DEFAULT)
      if (args.op === 'status') {
        const info = await speechInspect()
        return [
          `SenseVoice: engine ${info.engine} ${info.sherpa} (onnxruntime ${info.onnxruntime})`,
          `  model ${info.model} in ${info.directory}`,
          info.present
            ? `  downloaded: ${info.modelBytes} bytes of weights, ${info.tokensBytes} bytes of tokens`
            : '  not downloaded yet: op=prepare engine=sherpa fetches it (about 240 MB)',
          `GLM-ASR-Nano: llama.cpp with mtmd, ${info.glmPresent ? 'downloaded' : 'not downloaded yet'}`
            + ` in ${info.glm?.directory ?? 'nowhere yet'}`,
          info.glmPresent
            ? `  Q4_K ${info.glm.modelBytes} bytes, audio encoder ${info.glm.mmprojBytes} bytes,`
              + ` loaded in memory: ${info.glm.loaded ? 'yes' : 'no'}`
            : '  op=prepare engine=glm fetches it (about 1.6 GB), then transcribe with engine=glm',
          `DeepSeek speech input: POST ${LW_ASR_ENDPOINT}, relayed through the host route`
            + ` ${LW_ASR_ROUTE} so the account token never leaves this process; no model on disk, and`
            + ' the recording is the one thing that leaves the phone',
          info.vad
            ? `silero VAD downloaded: ${info.vadBytes} bytes at ${info.vadPath}`
            : `the silero VAD is missing (${info.vadBytes} bytes at ${info.vadPath}): the wake word`
              + ' still listens, but nothing gets cut into segments until op=prepare fetches it',
          `SenseVoice loaded in memory: ${info.loaded ? 'yes' : 'no'}`,
          `languages: ${info.languages}`,
          `the voice input button in the GUI and the ball use: ${chosen === SPEECH_ENGINE_DEEPSEEK
            ? `${SPEECH_ENGINE_DEEPSEEK} (chosen in getting started; no local model needed)`
            : `${SPEECH_ENGINE_SHERPA} (chosen in getting started)`}`,
        ].join('\n')
      }
      if (args.op === 'prepare') {
        const wanted = asked ?? SPEECH_ENGINE_DEFAULT
        if (wanted === SPEECH_ENGINE_DEEPSEEK) {
          return 'engine=deepseek has nothing to download: the official DeepSeek speech input runs'
            + ' in the cloud and only needs a signed-in account (or the API key from the'
            + ' getting-started card); op=transcribe engine=deepseek can be used right now'
        }
        if (wanted === SPEECH_ENGINE_GLM) {
          const info = await speechPrepareGlm()
          return `the GLM-ASR-Nano model is ready in ${info.glm.directory}, about 1.6 GB of it;`
            + ' transcribe with engine=glm (the GUI voice input button stays on SenseVoice)'
        }
        const info = await speechPrepare(SPEECH_ENGINE_SHERPA)
        return `the SenseVoice model is ready in ${info.directory}; op=transcribe engine=sherpa`
          + ' can use it now, and the GUI voice input button is on it'
      }
      if (args.op === 'transcribe') {
        if (!args.wav) throw new Error('op=transcribe names the recording with wav=<a 16 kHz mono WAV>')
        const answer = await speechTranscribe(args.wav, args.language, engine)
        const detail = engine === SPEECH_ENGINE_GLM
          ? `${(answer.elapsedMs / 1000).toFixed(1)}s of CPU for the whole request`
          : engine === SPEECH_ENGINE_DEEPSEEK
            ? `${answer.durationMs} ms of audio (billed by the second),`
              + ` ${(answer.elapsedMs / 1000).toFixed(1)}s of network time`
            : `${answer.seconds.toFixed(1)}s of audio, ${answer.language}`
        return `${answer.text}\n\n(${detail}, ${answer.elapsedMs} ms)`
      }
      throw new Error(`op has to be status, prepare or transcribe, not "${args.op}"`)
    },
  }),
  defineTool({
    name: 'lw_speak',
    description:
      'Speak a line out loud on this phone through its own text-to-speech engine: nothing goes over '
      + 'the network and no API key is involved. op=status reports the engine, how many voices it '
      + 'has and whether Chinese is usable; op=speak says the text and waits until the engine '
      + 'reports it finished; op=stop cuts off whatever is being said; op=release lets the engine go '
      + '(bringing it up costs a few hundred milliseconds, so it is kept while in use). Use it to '
      + 'read a result back to the person holding the phone, for instance one line when a task is '
      + 'done. Whether sound actually came out is theirs to confirm: the answer only reports what '
      + 'the engine said. The engine and its voice are chosen on the settings page: the system '
      + 'engine keeps its own volume and follows the phone\'s media volume; an imported on-device '
      + 'voice reads at its own quiet level and has a volume (percent) the settings page owns; the '
      + 'free Edge online engine and a self-hosted OpenAI-compatible endpoint (address and key live '
      + 'on the settings page) both take their loudness from the service they talk to. The fifth '
      + 'engine is the official DeepSeek voice: it needs no address and no key, only a signed-in '
      + 'DeepSeek account (or the API key from the getting-started card) — the token stays in this '
      + 'host and the audio is relayed to the app, and that engine has no rate knob. On that API '
      + 'engine, op=speak takes an optional voice=<id or name> for one line. op=voice manages the '
      + 'voices designed through the provider: action=list shows them, action=add registers one '
      + '(id is what the provider calls it; name and model are optional), action=remove drops one. '
      + 'They are what the settings page lists, and $DSH_HOME/lw/interfaces.md has the address, key, '
      + 'model and the registration rules.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'status, speak, stop, release or voice (voice takes action=list|add|remove)',
      },
      text: {
        type: 'string',
        description: 'The line to speak, required for op=speak. Keep it short: this is read aloud.',
      },
      interrupt: {
        type: 'boolean',
        description: 'Cut off whatever is being said before this line (default true)',
      },
      rate: {
        type: 'number',
        description: 'Speech rate from 0.5 to 2.0 (default 1.0)',
      },
      volume: {
        type: 'number',
        description: 'How loud, in percent, from 0 to 300 (default: whatever the settings page '
          + 'holds). 100 is the on-device model\'s own level, which is a quiet one; the gain only '
          + 'exists on the on-device engine — the system engine and both online engines keep their '
          + 'own loudness, and the answer says so when a number is ignored',
      },
      voice: {
        type: 'string',
        description: 'Only for op=speak and only on the API engine: a provider voice id, or the name '
          + 'of one registered in $DSH_HOME/lw/tts-voices.json (the settings page lists those). It '
          + 'overrides the voice the settings page holds for this one line, without changing it',
      },
      action: {
        type: 'string',
        description: 'Only for op=voice: list, add or remove (default list)',
      },
      id: {
        type: 'string',
        description: 'Only for op=voice: the provider voice id. Required for add; for remove it may '
          + 'also be the registered name',
      },
      name: {
        type: 'string',
        description: 'Only for op=voice: how the voice shows up in the settings list (default: the id)',
      },
      model: {
        type: 'string',
        description: 'Only for op=voice action=add: the model this one voice belongs to, when the '
          + 'provider keeps designed voices on another model than the settings page holds',
      },
      note: {
        type: 'string',
        description: 'Only for op=voice action=add: a short remark kept with the entry (not spoken)',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const request = { op: args.op }
      if (args.text !== undefined) request.text = args.text
      if (args.interrupt !== undefined) request.interrupt = args.interrupt
      if (args.rate !== undefined) request.rate = args.rate
      if (args.volume !== undefined) request.volume = args.volume
      if (args.voice !== undefined) request.voice = args.voice
      if (args.action !== undefined) request.action = args.action
      if (args.id !== undefined) request.id = args.id
      if (args.name !== undefined) request.name = args.name
      if (args.model !== undefined) request.model = args.model
      if (args.note !== undefined) request.note = args.note
      const answer = await call('speak', request)
      if (args.op === 'voice') {
        const where = `file: ${answer.path}`
        if (args.action === 'add' || args.action === 'remove') {
          return `${answer.detail}; the library now holds ${answer.count}\n${where}`
        }
        if (!answer.count) {
          return `${answer.detail}\n${where}`
            + (answer.note ? `\nnote: ${answer.note}` : '')
        }
        return [
          `${answer.count} designed voice(s): ${answer.voices}`,
          where,
          answer.note ? `note: ${answer.note}` : null,
          'op=speak voice=<id or name> uses one for a single line; the settings page lists them under 说话 -> API',
        ].filter(Boolean).join('\n')
      }
      if (args.op === 'status') {
        const onDevice = answer.readingWith === 'on-device'
        const reading = onDevice
          ? `the on-device voice ${answer.onDeviceModel}`
          : answer.readingWith === 'edge'
            ? `the Edge online voice ${answer.edgeVoice}`
            : answer.readingWith === 'deepseek'
              ? `the official DeepSeek voice ${answer.deepseekVoice}` +
                ` (${answer.deepseekEndpoint}; it needs a signed-in account, no key)`
              : answer.readingWith === 'api'
                ? `the API engine voice ${answer.apiVoice} (model ${answer.apiVoiceModel})`
                : 'the system engine'
        return [
          `reading with: ${reading}`,
          `rate: ${answer.rateFollowsSystem ? 'whatever the system says' : `${answer.rate} x`}`
            + `, voice: ${answer.selectedVoice}`,
          answer.volume === undefined
            ? 'volume: this app build does not report one'
            : onDevice
              ? `volume: ${answer.volume}% of the model's own level (range ${answer.volumeRange}%;`
                + ' the system engine has no such knob, it keeps its own)'
              : `volume: ${answer.volume}% is set for the on-device engine, which is not the one in`
                + ' use right now; the system engine follows the phone\'s media volume',
          answer.readAloud === false
            ? 'read-aloud: off (a finished reply is not read on its own; a line asked for by name still is)'
            : 'read-aloud: on (every finished reply is read out loud)',
          `system engine ${answer.engine}`,
          `voices ${answer.voices}, Chinese: ${answer.chinese}`,
          answer.chineseVoices
            ? `Chinese voices: ${answer.chineseVoices}`
            : 'no Chinese voice is listed by the engine',
          answer.onDeviceVoices
            ? `on-device voices: ${answer.onDeviceVoices}`
            : `on-device voices: none imported under ${answer.voicesDirectory}`,
          answer.apiVoices
            ? `designed voices: ${answer.apiVoices}`
            : `designed voices: none registered under ${answer.apiVoiceLibrary}`,
          answer.apiVoiceLibraryNote ? `voice library note: ${answer.apiVoiceLibraryNote}` : null,
          `speaking right now: ${answer.speaking ? 'yes' : 'no'} (${answer.utterances} utterances so far)`,
        ].filter(Boolean).join('\n')
      }
      if (args.op === 'speak') {
        if (!answer.spoken) return `the engine did not report finishing: ${answer.detail}`
        // 自带那条要报出用的是哪个音色目录; API 那条要报出音色与生效模型; 系统那条没有这一项
        const withVoice = answer.readingWith === 'on-device'
          ? ` with the on-device voice ${answer.voice}`
          : answer.readingWith === 'deepseek'
            ? ` with the official DeepSeek voice ${answer.voice}`
            : answer.readingWith === 'api'
              ? ` with voice ${answer.voice} on model ${answer.model}`
              : ''
        // 点了音量/语速却没落到这条引擎上时要把这句带上: 不然模型以为它调过了, 而人听到的还是原样
        const volumeNote = answer.volumeIgnored && answer.volumeNote ? `; ${answer.volumeNote}` : ''
        const voiceNote = answer.voiceIgnored && answer.voiceNote ? `; ${answer.voiceNote}` : ''
        const rateNote = answer.rateIgnored && answer.rateNote ? `; ${answer.rateNote}` : ''
        return `the engine took ${answer.characters} characters` + withVoice
          + (answer.pieces > 1 ? ` in ${answer.pieces} pieces` : '')
          + ` and reported it finished${volumeNote}${voiceNote}${rateNote}`
      }
      if (args.op === 'stop') {
        return answer.stopped
          ? `stopped: ${answer.detail}`
          : `nothing was stopped: ${answer.detail}`
      }
      return answer.released
        ? 'the engine was let go; the next call brings it up again'
        : answer.detail
    },
  }),
  defineTool({
    name: 'lw_voice',
    description:
      'The voice inbox on this phone: the app cuts what you say into sentences with a silero VAD '
      + '(3 s of silence ends one, 15 s at most each), transcribes each one with the voice input '
      + 'this install chose (the on-device SenseVoice model, or the DeepSeek official speech input '
      + 'when getting started picked that one - `lw_speech op=status` says which), and drops it '
      + 'into a queue the host sends into the '
      + 'conversation as a `voice`-sourced message. Where a line lands is fixed: **the ball has a '
      + 'conversation of its own, in the `Luwi` folder of the workspace**, and every line either '
      + 'continues that one (steering into it while its turn runs) or opens a new one there - it is '
      + 'never spliced into whatever conversation the person happens to have open in the GUI. One '
      + 'exception: **the ball\'s reply box can name its own conversation** - a reply carries the '
      + 'session it came from, and anything typed or spoken back while that box is up is delivered '
      + 'there (`to`), so answering the box keeps answering that same window even after an hour. '
      + 'A line that points back at what came before (`这个`, `刚才`, `改成` and the like) keeps the '
      + 'ball conversation even past the 30-minute window - up to a day - because what it refers to '
      + 'lives in that conversation. A line '
      + 'that matches a command sentence is different: '
      + 'it is executed here and never delivered (for example 打开视频模式, 回到手机模式 - see '
      + 'VOICE_COMMANDS; the app itself writes 打断当前回答 when the ball is double-tapped while it '
      + 'says 正在想, and that one cancels the turn running in the ball conversation). '
      + 'op=inbox counts those apart from the delivered ones, and op=say says so '
      + 'when a line was taken that way. op=inbox reports that queue, where the reader has '
      + 'got to and how the last few deliveries landed; op=clean shows what a piece of markdown '
      + 'would sound like when read aloud (code blocks, tables and links are stripped); op=read '
      + 'speaks a line right now through the same cleaning and the same engine the automatic reading '
      + 'uses; op=say delivers a line by hand, exactly as if it had been spoken. What opens that '
      + 'cutting + recognition chain is lw_wakeword: the wake word is started and stopped with it, '
      + 'and a hit (or a tap on the ball) opens the chain for exactly ONE sentence, which closes '
      + 'again 10 s after the last thing it heard. Video mode is the only thing that keeps it '
      + 'resident instead of closing after one sentence.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'inbox, clean, read or say',
      },
      text: {
        type: 'string',
        description: 'The text op=clean, op=read and op=say work on',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      if (args.op === 'say') {
        if (!args.text) throw new Error('op=say needs text=<the line to deliver>')
        // **工具里要用 hostCtx**: `TOOLS` 那张表是模块级的, `apply(ctx)` 里那个形参在它里面看不见 ——
        // 写成 `ctx` 就是 `ctx is not defined` (2026-10-05 本批走工具那一层时抓到的, 而那之前它只会在
        // 模型真调 op=say 时才炸)
        if (hostCtxOf() === null) throw new Error('the plugin was never applied, so there is no context to deliver with')
        const outcome = await voiceDeliver(hostCtxOf(), { seq: 0, text: args.text, source: 'voice', at: Date.now() })
        // 命令句会被吃掉 (批次 4.5): 这时没有会话可报, 报的是"它把那句话当成了命令, 以及切成了没成"
        if (outcome.command === true) {
          return `that was a command, not a line for the conversation: mode -> ${outcome.mode},`
            + ` ${outcome.switched ? 'switched' : 'NOT switched'}`
            + (outcome.detail ? `\n${outcome.detail}` : '')
        }
        return `delivered to ${String(voiceDelivery.sessionId)}: `
          + (outcome.running ? 'steered into the running turn' : 'queued for the next turn')
          // 这一行是"它到底看没看见那块屏"的现场证据: op=say 就是拿它来验自动识屏那一条的
          + (outcome.screenshot === true
            ? `\n(one picture of the phone\'s own screen went in with it: ${voiceDelivery.autoShot.last?.why ?? 'attached'})`
            : `\n(no screenshot went in: ${voiceDelivery.autoShot.last?.why ?? 'no reason recorded'})`)
      }
      if (args.op === 'clean' || args.op === 'read') {
        if (!args.text) throw new Error(`op=${args.op} needs text=<what to say>`)
        const spoken = readAloudText(args.text)
        if (!spoken) {
          return 'nothing in that text is worth reading aloud: it is all code, tables, links or'
            + ' blank lines, so the cleaner left an empty line'
        }
        if (args.op === 'clean') return spoken
        const answer = await call('speak', { op: 'speak', text: spoken })
        // 自带那条引擎会回报用的是哪个音色目录; 系统那条没有这一项
        const via = answer.readingWith === 'on-device' ? ` with the on-device voice ${answer.voice}` : ''
        return answer.spoken
          ? `said ${answer.characters} characters${via} (from ${args.text.length} of markdown)`
          : `the engine did not report finishing: ${answer.detail}`
      }
      if (args.op === 'inbox') {
        const state = await voiceInboxState()
        if (!state.inbox) return 'the voice inbox has no place to live: DSH_HOME is not set'
        const lines = state.queued.slice(-MAX_VOICE_LINES)
        // 2.7.8 批次 2 的三项读数 (根因一 / 根因二的现场): 这一场属于哪个工作区 / 它的 cwd /
        // `Luwi` 那条工作区注册没注册 —— 以及那本账现在能不能用
        const ledger = await voiceLedgerSnapshot()
        const readings = await voiceWorkspaceReadings(hostCtxOf(), ledger.id || voiceDelivery.sessionId || '')
        return withJson(
          [
            `inbox ${state.inbox}`,
            `${state.queued.length} sentence(s) in the file, reader has delivered up to #`
              + `${state.cursor === null ? 'nothing yet' : state.cursor}`,
            `${voiceDelivery.lines} delivered`
              + ` (${voiceDelivery.steered} steered, ${voiceDelivery.queued} queued)`
              + `${voiceDelivery.sessionId ? `, last to ${voiceDelivery.sessionId}` : ''}`
              + `${voiceDelivery.opened ? `, ${voiceDelivery.opened} opened a new conversation` : ''}`
              + `${voiceDelivery.origin ? `, the last one came from ${voiceDelivery.origin}` : ''}`,
            `${voiceDelivery.current
              ? `the current conversation is ${voiceDelivery.current}`
              : 'there is no current conversation yet'}`
              + `${voiceDelivery.reused ? ` (${voiceDelivery.reused} line(s) reused it)` : ''}`
              + `${voiceDelivery.why ? `, last line: ${voiceDelivery.why}` : ''}`,
            // 那本账 (2.7.8 批次 2): 它指向谁、能不能用、为什么不能用
            `the ledger points at ${ledger.id || 'nothing'}`
              + `${ledger.origin ? ` (written by a ${ledger.origin} line)` : ''}`
              + `${ledger.usable ? ', reusable' : `, not reusable - ${ledger.why}`}`
              + `${ledger.cwd ? `, its cwd is ${ledger.cwd}` : ''}`,
            `the ${BALL_WORKSPACE_NAME} workspace is `
              + `${readings.registered === true
                ? `registered (${ballWorkspaceState.path ?? ballWorkspace()})`
                : readings.registered === false
                  ? `not registered - ${readings.registeredWhy ?? 'no reason recorded'}`
                  : 'not known yet (nothing has asked the registry)'}`
              + `${readings.workspace ? `; that session belongs to ${readings.workspace}` : ''}`
              + `${readings.member === true
                ? ' and is on that workspace\'s list'
                : readings.member === false
                  ? ' but is NOT on that workspace\'s list (it shows up under Ungrouped)'
                  : ''}`
              + `${readings.cwd ? ` (${readings.cwd})` : ''}`,
            // 新开一场时用的是哪个预设 (2026-10-09): 选中的那个没注册时这里会写"退到了哪一个"
            `preset for a new conversation: ${voiceDelivery.preset || 'the registry default'}`
              + `${voiceDelivery.presetWhy ? ` - ${voiceDelivery.presetWhy}` : ''}`,
            // **跳过的那几句要说出来** (见 [startVoiceInbox]): 订阅的人看不到日志, 而"你说了话, 没有
            // 回音"与"这一句没能送出去"是两件事
            `${voiceDelivery.skipped} line(s) gave up after ${VOICE_DELIVER_TRIES} tries`
              + `${voiceDelivery.lastSkip
                ? `, last was #${voiceDelivery.lastSkip.seq}: ${voiceDelivery.lastSkip.reason}`
                : ''}`,
            // 指代不明那一张图 (批次 4): "这一句投出去了"与"它带着一张图投出去"是两件事, 而主人问
            // "为什么它没看见我屏幕上的东西"时只有这一行答得出来
            `${voiceDelivery.autoShot.tried} line(s) asked for a picture of the phone\'s own screen`
              + ` (${voiceDelivery.autoShot.attached} attached)`
              + `${voiceDelivery.autoShot.skipped ? `, ${voiceDelivery.autoShot.skipped} skipped` : ''}`
              + `${voiceDelivery.autoShot.last
                ? `, last: ${voiceDelivery.autoShot.last.attached ? 'attached' : 'not attached'}`
                  + ` - ${voiceDelivery.autoShot.last.why}`
                : ''}`,
            `${voiceReading.count} reply(ies) read aloud`
              + `${voiceReading.pad
                ? `, last one padded with "${voiceReading.pad.clip}" (${voiceReading.pad.characters} chars)`
                : ''}`
              + `${voiceReading.skipped ? `, ${voiceReading.skipped} skipped because read-aloud is off` : ''}`
              + `${voiceReading.reply
                ? `, last one ${voiceReading.reply.channel ? 'went into' : 'was kept for'} the floating channel`
                : ''}`
              + `${voiceReading.error ? `, last problem: ${voiceReading.error}` : ''}`,
            `${voiceCommands.count} spoken command(s)`
              + `${voiceCommands.last ? `, last was "${voiceCommands.last.said}" -> ${voiceCommands.last.mode}`
                + ` (${voiceCommands.last.switched ? 'switched' : 'not switched'})` : ''}`
              + `${voiceCommands.error ? `, last problem: ${voiceCommands.error}` : ''}`,
            // 双击打断那一条 (主人 2026-10-06 加的): "要了几次 / 真的取消了几场" 与"切没切模式"一样,
            // 是订阅的人判断"那一下到底做了什么"的唯一读数
            `${voiceInterrupt.count} interrupt(s) asked (${voiceInterrupt.cancelled} cancelled a turn)`
              + `${voiceInterrupt.last
                ? `, last: ${voiceInterrupt.last.cancelled ? 'cancelled' : 'nothing to cancel'}`
                  + `${voiceInterrupt.last.sessionId ? ` in ${voiceInterrupt.last.sessionId}` : ''}`
                  + ` - ${voiceInterrupt.last.detail}`
                : ''}`
              + `${voiceInterrupt.error ? `, last problem: ${voiceInterrupt.error}` : ''}`,
            ...lines.map((line) => `  #${line.seq} ${line.text}`),
          ],
          {
            inbox: state.inbox,
            cursor: state.cursor,
            queued: lines,
            delivery: { ...voiceDelivery },
            ledger,
            workspace: readings.workspace,
            workspaceId: readings.workspaceId ?? '',
            member: readings.member ?? null,
            cwd: readings.cwd,
            registered: readings.registered,
            reading: { ...voiceReading },
            commands: { ...voiceCommands },
            interrupts: { ...voiceInterrupt },
          },
        )
      }
      throw new Error(`op has to be inbox, clean, read or say, not "${args.op}"`)
    },
  }),
  defineTool({
    name: 'lw_sticker',
    description:
      'The stickers she has (her own little pictures): op=list shows the files in $DSH_HOME/lw/stickers '
      + '(png / gif / webp, each one under the size limit set in 设置 → 活动 → 更多设置 → 表情), with the '
      + 'tags she gave them and how many times each one went out. **Listing first is not required**: lw_say '
      + 'takes a mood or scene word (开心 / 无语 / 晚安) and the host picks a file whose tags or name match '
      + 'it - at random when several match, so the same word does not always put up the same picture. '
      + 'op=pick is that same lookup without saying anything (use it to check what a word would hit). '
      + 'op=tag records 1-6 short words on one sticker, so later moods find it - do it when she first '
      + 'notices what a picture means, not in bulk; **a sticker with no tags can only be found by its '
      + 'exact file name**, so when one that just went out had no tags, give it 1-3 words right after '
      + 'saying that line (op=list also lists the ones still untagged). op=fetch saves ONE picture from '
      + 'the web into that same folder, which is '
      + 'how she builds up her own set: give url (https only, at most that same size limit) and '
      + 'optionally name (letters, digits, _ or Chinese characters, at most 24, no dots or slashes); '
      + 'the type follows the bytes, not the link, and the name is overwritten if it is already there. '
      + 'Fetching does NOT put anything in the conversation. **Putting a sticker '
      + 'into the conversation does not happen here**: pass that file name to lw_say\'s sticker '
      + 'parameter, which is the one channel she speaks through (it references the file, it does not '
      + 'copy it). op=say is the host\'s own low-level path (it writes one line into the current '
      + 'conversation, same out file as lw_say) and is not for you to call.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'list, pick (what a mood word would hit), tag (record moods on one file),'
          + ' fetch (save one picture from the web) or say for the host\'s low-level ball channel',
        enum: ['list', 'pick', 'tag', 'fetch', 'say'],
      },
      id: {
        type: 'string',
        description: 'For op=say and op=tag: the sticker file name, exactly as op=list printed it',
      },
      query: {
        type: 'string',
        description: 'For op=pick: a mood or scene word (开心 / 无语 / 晚安), or an exact file name',
      },
      tags: {
        type: 'array',
        items: { type: 'string' },
        description: 'For op=tag: 1-6 short words that should find this picture later (开心 / 赞 / 无语);'
          + ' they replace whatever was there before',
      },
      url: {
        type: 'string',
        description: 'For op=fetch: an https link to one picture (png / jpg / gif / webp, no bigger'
          + ' than the sticker size limit in 更多设置)',
      },
      name: {
        type: 'string',
        description: 'For op=fetch: what to save it as, without the extension (letters, digits, _ or'
          + ' Chinese characters, at most 24). Left out, the last part of the link is used',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const op = String(args?.op ?? 'list').trim()
      const home = process.env.DSH_HOME
      if (!home) throw new Error('this profile has no DSH_HOME, so there are no stickers to read')
      const folder = join(home, 'lw', 'stickers')
      if (op === 'list') {
        const entries = await stickerEntriesOf(folder)
        if (entries.length === 0) {
          return `no stickers yet: put png / gif / webp files into ${folder},`
            + ' or use op=fetch with an https link to save one'
        }
        const lines = entries.map((one) => {
          const bits = []
          if (one.tags.length > 0) bits.push(`tags: ${one.tags.join('/')}`)
          if (one.used > 0) bits.push(`went out ${one.used}x`)
          return `- ${one.name}${bits.length > 0 ? ` (${bits.join('; ')})` : ''}`
        })
        const untagged = stickerUntaggedText(entries, 12)
        return `${entries.length} sticker(s) in ${folder}:\n${lines.join('\n')}\n`
          + 'put one up with lw_say - either the file name, or just a mood word'
          + (untagged === ''
            ? ''
            : `\nno tags yet (only their file names find them): ${untagged}`
              + ' - give one 1-3 words with op=tag')
      }
      if (op === 'pick') {
        const query = String(args?.query ?? args?.id ?? '').trim()
        if (query === '') throw new Error('op=pick needs query: a mood or scene word, e.g. 开心')
        const entries = await stickerEntriesOf(folder)
        if (entries.length === 0) throw new Error(`no stickers yet: ${folder} is empty`)
        const hit = pickSticker(entries, query)
        if (hit === null) {
          return `nothing matches "${query}"; the folder has: ${stickerCatalogText(entries)}`
        }
        return `"${query}" would put up ${hit.name}`
          + `${hit.tags.length > 0 ? ` (tags: ${hit.tags.join('/')})` : ''}`
      }
      if (op === 'tag') {
        const id = String(args?.id ?? '').trim()
        if (id === '') throw new Error('op=tag needs id: the sticker file name')
        const entries = await stickerEntriesOf(folder)
        const target = entries.find((one) => one.name.toLowerCase() === id.toLowerCase()
          || stickerStemOf(one.name) === stickerStemOf(id))
        if (!target) throw new Error(`no sticker called ${id}; op=list shows the names`)
        const tags = stickerTagsOf(args?.tags ?? args?.query ?? '')
        if (tags.length === 0) {
          throw new Error('op=tag needs tags: 1-6 short words, e.g. ["开心","赞"]')
        }
        const map = await readStickerTags(folder)
        const before = map[target.name] ?? { used: 0, lastUsedAt: 0 }
        map[target.name] = { tags, used: before.used, lastUsedAt: before.lastUsedAt }
        if (!(await writeStickerTags(folder, map))) {
          throw new Error(`the tag file did not land in ${folder} (the write was not read back)`)
        }
        return `tagged ${target.name}: ${tags.join('/')} - lw_say {sticker:"${tags[0]}"} finds it from now on`
      }
      if (op === 'fetch') {
        const url = String(args?.url ?? '').trim()
        if (!url) throw new Error('op=fetch needs url: an https link to one picture')
        if (!url.startsWith('https://')) throw new Error(`only https links can be fetched: ${url}`)
        // 单张多大、最多几张都是主人自己定的 (设置 → 活动 → 更多设置 → 表情): 与画它那一侧读同一格
        const limits = await readLwStickerLimits()
        const cap = limits.maxBytes
        const capMb = Math.round(cap / (1024 * 1024))
        const response = await fetch(url, {
          redirect: 'follow',
          signal: AbortSignal.timeout(STICKER_FETCH_TIMEOUT_MS),
        })
        if (!response.ok) throw new Error(`that link answered HTTP ${response.status}: ${url}`)
        const announced = Number(response.headers.get('content-length') ?? 0)
        if (Number.isFinite(announced) && announced > cap) {
          throw new Error(
            `that picture is ${(announced / (1024 * 1024)).toFixed(1)} MB, over the ${capMb} MB limit`,
          )
        }
        const bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.length === 0) throw new Error(`that link answered an empty body: ${url}`)
        if (bytes.length > cap) {
          throw new Error(
            `that picture is ${(bytes.length / (1024 * 1024)).toFixed(1)} MB, over the ${capMb} MB limit`,
          )
        }
        const ext = stickerExtOf(bytes)
        if (ext === '') {
          throw new Error(`that is not a png / jpg / gif / webp: the bytes do not say which one (${url})`)
        }
        const stem = stickerNameOf(args?.name, url)
        if (stem === '') {
          throw new Error('that is not a sticker name: letters, digits, _ or Chinese characters only,'
            + ' at most 24, and no dots or slashes - give one with name')
        }
        const target = `${stem}.${ext}`
        await mkdir(folder, { recursive: true })
        const held = []
        for (const one of await readdir(folder).then((list) => list, () => [])) {
          if (!STICKER_FILE_OK.test(one)) continue
          const info = await stat(join(folder, one)).catch(() => null)
          held.push({ name: one, at: Number(info?.mtimeMs ?? 0), size: Number(info?.size ?? 0) })
        }
        // 张数上限也读设置 (2026-11-10"表情包加上数量限制"): 已经在目录里的同名文件只是换一张, 不占新格子
        if (!held.some((one) => one.name === target) && held.length >= limits.maxCount) {
          const oldest = held.slice().sort((a, b) => a.at - b.at).slice(0, 5).map((one) => one.name)
          throw new Error(`the sticker folder already holds ${held.length} files (the limit is`
            + ` ${limits.maxCount} in 更多设置 → 表情) - the oldest are ${oldest.join(', ')};`
            + ' delete a few with lw_files, then fetch again')
        }
        const used = held.filter((one) => one.name !== target).reduce((sum, one) => sum + one.size, 0)
        if (used + bytes.length > STICKER_DIR_MAX_BYTES) {
          throw new Error(`the sticker folder would go over ${STICKER_DIR_MAX_BYTES / (1024 * 1024)} MB`
            + ' - delete a few pictures first')
        }
        const temporary = temporaryName(join(folder, target))
        await writeFile(temporary, bytes)
        await rename(temporary, join(folder, target))
        const saved = await stat(join(folder, target)).catch(() => null)
        if (saved === null || saved.size !== bytes.length) {
          throw new Error(`the picture did not land in ${folder} (the write was not read back)`)
        }
        console.log(`luwi-channel: one sticker was saved as ${target} (${bytes.length} bytes)`)
        return `saved ${target} (${Math.max(1, Math.round(bytes.length / 1024))} KB) into ${folder}`
          + ` - op=list shows it; lw_say {sticker:"${target}"} puts it in the conversation (this call`
          + ' did not)'
      }
      if (op === 'say') {
        const id = String(args?.id ?? '').trim()
        if (!id) throw new Error('op=say needs id: the sticker file name')
        if (id.includes('/') || id.includes('\\') || id.includes('..')) {
          throw new Error(`that is not a sticker file name: ${id}`)
        }
        await reportSticker(id)
        return `the sticker ${id} went into the conversation (portal, ball and the notification all read the same line)`
      }
      throw new Error(`op has to be list, pick, tag, fetch or say, not "${op}"`)
    },
  }),
  defineTool({
    name: 'lw_say',
    description:
      'The one channel she speaks through (Luwi 2026-11-08: 发球 = 发对话层). One call puts what she '
      + 'says on both surfaces at once - the conversation portal draws a bubble and the floating ball '
      + 'shows the same line, from one file, with one seq and one pace - so never say the same thing '
      + 'twice and never call this twice for one thought. '
      + 'Use text for one line (that is the whole call most of the time), lines for two to six when she '
      + 'really has that much to say: they are spoken one after another, at the pace set in this '
      + "phone's own settings (设置 → 活动 → 更多设置), and the host sends at most the 一次最多几条 "
      + 'cap from those same settings. '
      + 'One bubble holds one thing (2026-11-16): a line, a picture, a document or a sticker. Passing '
      + 'text together with a picture is fine - the host writes the sentence first and the picture '
      + 'after it, each on its own bubble, never both inside one. '
      + 'image puts one picture into the same stream: give the absolute path of a png / jpg / jpeg / '
      + 'webp / gif on this phone (at most 20 MB). It is copied into her own folder, so tidying the '
      + 'album later does not take it away. One picture per call, and never a picture where a sentence '
      + 'would do. '
      + 'sticker puts one of her own little pictures instead: either a file name inside '
      + '$DSH_HOME/lw/stickers, or just a mood or scene word (开心 / 无语 / 晚安) - the host picks a file '
      + 'whose tags or name match, at random when several do, and says what it picked. Text and a sticker '
      + 'in the same call is normal (a line, then the picture on its own bubble); do not then explain the '
      + 'picture either. Nothing matched the word means the call fails and lists what she has. '
      + 'file hands over one document instead: give the absolute path of a pdf / txt / md / json / csv / '
      + 'log / doc(x) / xls(x) / ppt(x) / zip on this phone (at most 20 MB). It is copied into her own '
      + 'folder and drawn as a blue file name the user can tap to preview - so do not paste the contents '
      + 'into the reply, the name is the whole message. It goes out on its own bubble too. '
      + 'speak: true also reads that line out loud, when read-aloud is switched on in the app. '
      + 'After this call, the final reply body MUST repeat exactly the text sent here: text verbatim, '
      + 'or lines joined in order with a single newline. Do not add process notes, summaries, '
      + 'punctuation or a tool receipt, and do not write extra text blocks. The backend reply, '
      + 'ball and notification all read that same canonical text. One call is the normal answer; '
      + 'when nothing new came up, finish the turn without speaking again.',
    parameters: {
      text: {
        type: 'string',
        description: 'One line, one thought. Most calls are just this.',
      },
      lines: {
        type: 'array',
        items: { type: 'string' },
        description: 'Two to six lines when she really has that much to say (each entry is one line, '
          + 'one bubble; the 一次最多几条 setting may cap it lower). Do not also pass text.',
      },
      image: {
        type: 'string',
        description: 'For a picture: the absolute path of a png / jpg / jpeg / webp / gif file on this '
          + 'phone. It is COPIED into her own folder - the album copy can change or go away and this '
          + 'picture still stays in the conversation. A sentence passed with it lands first as its own '
          + 'bubble: the picture is never drawn inside the same bubble as text',
      },
      sticker: {
        type: 'string',
        description: 'For a sticker: a mood or scene word (开心 / 无语 / 晚安) or the exact file name '
          + 'inside $DSH_HOME/lw/stickers - a word is matched against each sticker\'s tags and name, and '
          + 'one of the matches is picked at random. It is only REFERENCED, not copied - swapping that '
          + 'file swaps the sticker. It always goes out as its own bubble (text + sticker in one call = '
          + 'a line bubble, then the sticker bubble)',
      },
      file: {
        type: 'string',
        description: 'For a document: the absolute path of a pdf / txt / md / json / csv / log / doc(x) / '
          + 'xls(x) / ppt(x) / zip file on this phone (at most 20 MB). It goes out as its own bubble - a '
          + 'sentence passed with it lands first as its own bubble',
      },
      speak: {
        type: 'boolean',
        description: 'true also reads this line aloud (设置 → 自动朗读回答 关着时什么都不念)',
      },
      voice: {
        type: 'string',
        description: 'Only when the spoken line has to differ from the shown one (numbers, links, a list '
          + 'turned into speech): what to say out loud, at most 200 characters. Leave it out and the '
          + 'rules clean the shown line for the ear - that is the normal case. '
          + 'One paragraph per call, not one word.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const session = sessionIdOf(exec)
      if (session === null) throw new Error('this call has no conversation to speak into')
      const send = await readLwSend()
      const list = Array.isArray(args?.lines)
        ? args.lines.map((one) => String(one ?? '').trim()).filter(Boolean)
        : []
      let texts = list.length > 0 ? list : [String(args?.text ?? '').trim()].filter(Boolean)
      // 分条关掉时**在宿主这一侧就并成一条**: 两个界面永远是同一个条数 (不留给球那一侧再合并一次,
      // 那会让球 1 条、门户 N 条, 同一条话两种形状)
      //
      // **一次最多几条** (2026-11-20 修): 原来这里写死 6, 于是设置里拨到 3 只有球那侧认 (球按
      // `BallOutbox.limitOf` 播 3 条), 门户照旧一次画 6 个气泡。现在两处同一个数 —— 上限仍是 6
      // (schema 与 `SEND_BURST_MAX` 的上界), 但"这次到底几条"由 `send.burstMaxMessages` 收
      if (send.burstEnabled !== true) {
        if (texts.length > 1) texts = [texts.join('\n')]
      } else {
        const cap = Math.min(6, Math.max(1, Number(send.burstMaxMessages) || 6))
        if (texts.length > cap) texts = texts.slice(0, cap)
      }
      // 表情收两种说法 (2026-11-15): 准确文件名, 或者一句情绪 / 场景词; 都对不上就当场退回候选
      const stickerRaw = String(args?.sticker ?? '').trim()
      if (stickerRaw !== ''
        && (stickerRaw.includes('/') || stickerRaw.includes('\\') || stickerRaw.includes('..'))) {
        throw new Error(`that is not a sticker name or mood word: ${stickerRaw}`)
      }
      const stickerHit = stickerRaw === '' ? null : await resolveStickerForSay(stickerRaw)
      const sticker = stickerHit === null ? '' : stickerHit.name
      const image = String(args?.image ?? '').trim()
      const file = String(args?.file ?? '').trim()
      if (texts.length === 0 && sticker === '' && image === '' && file === '') {
        throw new Error('lw_say needs text, lines, sticker, image or file - something has to be said')
      }
      // **他划过的线** (2026-11-20, 方案 §8.1): `hard` 条目命中就整趟不发 —— 这是人格层的硬边界,
      // 与 `PROACTIVE_*_DENIED` 同一风格: 拒在宿主这一侧, 不靠提示词自觉. 回执里点名是哪一条,
      // 她要么换个说法, 要么先问他这条线还留着吗
      if (texts.length > 0) {
        const drawn = await readBoundaries()
        for (const one of [...texts, String(args?.voice ?? '')]) {
          const hit = emotion.hardBoundaryHit(one, drawn)
          if (hit !== null) {
            throw new Error(`not said: 他划过这条线「${String(hit.what ?? '')}」`
              + ' - 换个说法, 或者先问问他还要不要留着这条')
          }
        }
      }
      // 一次只递一样媒体: 图与文件同时给说明这一遍想错了, 落哪一行都不对
      if (image !== '' && file !== '') {
        throw new Error('one call carries either an image or a file, not both')
      }
      // **一条气泡只装一样东西** (2026-11-16, 落实表 #9): 话与媒体各落各的行 —— 门户每一行画一个
      // 气泡, 球每一行落一样东西。原来图 / 文件是被揉进最后一句那一行的 (prepare 把 `kind:"image"`
      // 与 `kind:"text"` 并进同一个对象), 门户只好把一句话和图挤进一条气泡 —— 主人 2026-11-15 那一句
      // 是"表情或图片和文字同时进一条气泡时表情会被吞, 要求表情图片等文件必须单独发一条气泡"。
      // 表情那一行以前还带一个 `[…]` 占位正文, 同样算"话与表情同进一条气泡", 一并去掉
      const images = image === '' ? [] : [image].slice(0, LW_IMAGE_MAX_PER_CALL)
      const files = file === '' ? [] : [file]
      const sayContext = typeof replySayContext === 'function'
        ? replySayContext(session)
        : { turn: '', blocked: '' }
      if (sayContext.blocked !== '') throw new Error(sayContext.blocked)
      const replyFields = {
        origin: 'say',
        ...(sayContext.turn === '' ? {} : { turn: sayContext.turn }),
      }
      const written = []
      const problems = []
      // ① 话: 一句一行, 这一行只有 kind 与 text
      for (let index = 0; index < texts.length; index += 1) {
        try {
          const row = await lwOutAppend(session, { kind: 'text', text: texts[index], ...replyFields })
          written.push(row)
          if (typeof replyRecordSay === 'function') {
            replyRecordSay(session, sayContext.turn, texts[index], row.seq)
          }
        } catch (error) {
          problems.push(`line ${index + 1}: ${error?.message ?? error}`)
          break
        }
      }
      // ② 图或文件: 自己那一行 (没有正文, 不与谁合并) —— 一次只递一样, 见上面那道闸
      if (problems.length === 0 && (images.length > 0 || files.length > 0)) {
        try {
          if (images.length > 0) {
            written.push(await lwOutAppend(session, { kind: 'image' }, async (seq) => {
              const art = await lwOutImage(session, seq, images[0])
              return art === null ? {} : art
            }))
          } else {
            written.push(await lwOutAppend(session, { kind: 'file' }, async (seq) => {
              const art = await lwOutPayload(session, seq, files[0], LW_FILE_EXTS, 'file')
              return art === null ? {} : art
            }))
          }
        } catch (error) {
          problems.push(error?.message ?? String(error))
        }
      }
      // ③ 表情: 自己那一行 —— "说一句 + 补一张"是真人常见的写法 (2026-11-15), 但它不跟那句话挤在
      // 一条气泡里, 所以这一行只有 kind 与 sticker
      if (sticker !== '' && problems.length === 0) {
        try {
          written.push(await lwOutAppend(session, { kind: 'sticker', sticker }))
          const home = process.env.DSH_HOME
          if (home) void markStickerUsed(join(home, 'lw', 'stickers'), sticker).catch(() => {})
        } catch (error) {
          problems.push(error?.message ?? String(error))
        }
      }
      if (written.length === 0) {
        throw new Error(`nothing reached the conversation: ${problems.join('; ') || 'nothing to say'}`)
      }
      // 2.8.3 P0: lw_say 的行真的写进 lw/out 之后才确认"这一轮开口了"
      if (typeof replyConfirmSaid === 'function') {
        try {
          await replyConfirmSaid(session, texts.join('\n'))
        } catch (error) {
          console.warn(`luwi-channel: the lw_say booking failed: ${error?.message ?? error}`)
        }
      }
      // 图与文件会占地方, 清理规则与发图一起交 (§4.5): 超过 10 场或 512 MB 就从最旧的整场删
      if (images.length > 0 || files.length > 0) void lwOutSweep()
      // 一次说好几句时, 朗读等它们按各自 `gapMs` 上完屏再开口 (见 lwSpeakLine 的 [waitMs])
      const spokenWait = written.reduce((sum, row) => sum + Math.max(0, Number(row.gapMs) || 0), 0)
      // 念的是"这一段稿子", 不是"那一行字" (2026-11-10, 方案 §4.2/§4.3):
      // 缺省由规则把显示那句洗成口语; 模型显式给 `voice` 就用它的说法
      const shownText = texts.join(' ')
      const voice = String(args?.voice ?? '').trim()
      const script = readAloudScript(shownText, voice)
      if (voice !== '' && script !== shownText.trim()) {
        console.log(`luwi-channel: lw_say: the spoken line differs from the shown one (seq ${written[0].seq})`)
      }
      const spoken = args?.speak === true && script !== ''
        ? await lwSpeakLine(script, spokenWait)
        : ''
      const range = written.length === 1
        ? `#${written[0].seq}`
        : `#${written[0].seq}-#${written[written.length - 1].seq}`
      const gaps = written.map((row) => `${row.gapMs}ms`).join(' / ')
      // 回执里点名"这一张还没标签" (2026-11-16 主人: 没标签的顺手标上): 她此刻正好知道这张是怎么用的,
      // 也正好在说话 — 这一句是"标一下"最便宜的落点, 不必另开一次检查
      const stickerNote = sticker === ''
        ? ''
        : `, including the sticker ${sticker}`
          + ((stickerHit.tags ?? []).length === 0
            ? ` (no tags on it yet: 1-3 words with lw_sticker op=tag id "${sticker}" would let`
              + ' 「无语」「赞」这类词 find it next time)'
            : '')
      const head = `said ${written.length} line(s) ${range} into the conversation (gapMs ${gaps})`
        + stickerNote
        + `${spoken === '' ? '' : `, ${spoken}`}`
        // 下一步开头读到的最后一句 (2026-11-28): 模型把每个 step 当成一轮, 于是说过一次之后
        // 还会照 persona 的「每轮至少一条」再补一句 —— 这一句把"这一轮已经说过了"摆在它眼前
        + " - that is this turn's line, so end the step here unless something new came up"
      return problems.length === 0 ? head : `${head}\nproblem: ${problems.join('; ')}`
    },
  }),
  defineTool({
    name: 'lw_overlay',
    description:
      'Float a small ball over other apps, so this phone\'s assistant is one tap away from anywhere. '
      + 'The ball does not take focus, so taps outside it still reach the app underneath, and it is '
      + 'dragged to an edge where it tucks itself half out of the screen and stays dim until '
      + 'something happens (the way the system\'s own assistant ball behaves). Its face says what it '
      + 'is doing: 正在听 while it is listening for the sentence you are saying, 正在想 while a turn is '
      + 'running here on the host, 正在说 while a reply is being spoken, and the app icon when it '
      + 'is idle. '
      + 'Tap it to speak (that goes into the app\'s own recognition chain, not the page microphone; '
      + 'the first tap only summons the ball, the next one starts listening), hold '
      + 'it for the menu (keyboard input channel, screen mode on/off, close the ball) and drag it to '
      + 'dock it. Double-tap it while it says 正在想 and that turn is interrupted (the ball asks this '
      + 'host to cancel the turn running in the ball conversation and drops the word again). '
      + 'op=show puts the ball up - expand=true opens the keyboard strip as well, and that strip IS '
      + 'focusable, so while it is open touches outside it no longer pass through; op=expand and '
      + 'op=collapse open and close that strip; op=channel opens the text channel instead (a 650 px '
      + 'box the app draws itself: it grows with the text up to seven lines, follows the ball, sends '
      + 'on Enter, closes as soon as that line went out, comes back up by itself - without taking '
      + 'focus - when the reply arrives, closes by itself once nobody has touched it for 20 s, and '
      + 'closes after a double tap on empty space - the second tap has to land within 300 ms of the '
      + 'first one, a slower one just starts the count again); op=reply is the '
      + 'host pushing a finished reply into that channel and is not something the model calls (it '
      + 'does nothing while the ball is down, and it never brings the ball back); op=note is the same '
      + 'push without being an answer - it is how a spoken or typed line that could not be delivered '
      + 'says so, in the ball\'s own box; op=say is a short sentence she says on her own - it is a '
      + 'bubble, not the reply box, so it never touches the session accounting and never brings the '
      + 'ball back; op=hide takes the ball away - it removes the '
      + 'window itself, stops the service and clears the stored "keep it on screen" flag, and its '
      + 'answer carries a problem field when the window would not come off; op=state reports the '
      + 'permission, whether the ball is up and whether its service is running, where it '
      + 'is docked, which word it is showing, whether it has tucked itself away at the edge yet and '
      + 'which of the six reasons is holding it out (a finger on it, the menu, the voice chain, the '
      + 'keyboard, the text channel, or simply not idle for 5 s yet), how long the text channel has '
      + 'been untouched, how many times it was double-tapped to interrupt, the text channel and its '
      + 'replies, the active mode and '
      + 'the last problem.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'show, expand, collapse, hide, state, channel, reply, note, say, sticker or burst'
          + ' (except burst, the ones after channel are host-side pushes)',
      },
      expand: {
        type: 'boolean',
        description: 'For op=show: also open the keyboard strip (it takes focus while open)',
      },
      text: {
        type: 'string',
        description: 'For op=reply and op=burst: the text to put into the floating channel',
      },
      lines: {
        type: 'array',
        items: { type: 'string' },
        description: 'For op=burst: several sentences to say one after another (at most 6, one per entry).'
          + ' The ball draws them one at a time, waiting for the previous one (and for the speech, when'
          + ' it reads replies aloud) - so do not also call op=say for each of them',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      const request = { op: args.op }
      if (args.expand !== undefined) request.expand = args.expand
      if (args.text !== undefined) request.text = args.text
      // 分条: 几条用换行拼一段交给应用那一侧 (它按行拆进队列, 见 `BallOutbox`) —— 多了就截到 6 条,
      // 再多不是"她连发几条", 是一段话被切碎了
      if (Array.isArray(args.lines)) {
        request.text = args.lines
          .map((one) => String(one ?? '').trim())
          .filter(Boolean)
          .slice(0, 6)
          .join('\n')
      }
      const answer = await call('overlay', request)
      if (args.op === 'show' || args.op === 'expand') {
        return `the ball is up${answer.expanded ? ', with the keyboard strip open' : ''}:`
          + ` docked at ${answer.x},${answer.y}`
          + (answer.word ? `, showing ${answer.word}` : '')
          + (answer.mode ? `, mode ${answer.mode}` : '')
          + (answer.url ? '' : ' (no GUI address yet, so the strip cannot open)')
      }
      if (args.op === 'hide' || args.op === 'collapse') return answer.detail
      if (args.op === 'channel' || args.op === 'reply') {
        const where = answer.channel === true ? 'open' : 'closed'
        return `${answer.detail} (channel ${where})`
      }
      return [
        `overlay permission: ${answer.permission ? 'granted' : 'not granted'}`,
        `ball: ${answer.showing ? `up at ${answer.x},${answer.y}${answer.expanded ? ' (strip open)' : ''}` : 'not up'}`
          + `, remembered: ${answer.remembered ? 'yes' : 'no'}`,
        `showing: ${answer.word || 'idle'}${answer.phase === 'thinking' ? ', a turn is running' : ''}`,
        // 收边那一档: "为什么它还没半隐"就是这一行 —— 这个原因只有五种 (held / menu / listening /
        // keyboard / activity 那一档开始了) 加"还没到点", 而主人 2026-10-06 报的毛病就落在 keyboard 上
        `idle edge: ${answer.peeked ? 'peeked away' : 'out'}`
          + `${answer.ballWait ? `, ${answer.ballWait === 'waiting' ? 'waiting' : answer.ballWait}` : ''}`
          + `${answer.keyboard ? ', the keyboard counts as in use' : ''}`
          + `${typeof answer.idleMs === 'number' ? `, idle ${answer.idleMs}ms` : ''}`,
        `text channel: ${answer.channel ? 'open' : 'closed'}`
          + `, ${answer.replies ?? 0} reply(ies) in it`,
        `mode: ${answer.mode}`,
        `host: ${answer.host}`,
        answer.said ? `last said: ${answer.said}` : '',
        answer.page ? `last problem: ${answer.page}` : '',
      ].filter(Boolean).join('\n')
    },
  }),
  defineTool({
    name: 'lw_wakeword',
    description:
      'Listen for a wake word on this phone, so the agent can be called by voice instead of by '
      + 'typing. The listening runs in the app itself with sherpa-onnx keyword spotting - a 3.3M '
      + 'parameter zipformer, 16 kHz mono, nothing leaves the device and no API key is involved. '
      + 'The wake word is a low-power gatekeeper and the cutting + recognition chain (silero VAD + '
      + 'SenseVoice) is a second stage: the keyword spotter guards the word the whole time, and a '
      + 'hit opens that second stage. **A hit always buys one sentence**: the chain opens, what you '
      + 'say goes into the ball\'s conversation, and then it closes again (10 s without a word is the '
      + 'idle limit, and that is when the 240 MB model goes back). '
      + '**Video mode is the one and only thing that keeps that chain resident** - the app\'s setting '
      + 'page has no resident-voice switch of its own (the switch it used to have was removed in '
      + '2.0.0, because turning it on in phone mode is exactly what made a conversation run on and '
      + 'on). Switch with lw_mode: "video" makes it resident, "phone" or "screen" releases it. '
      + 'Where that first sentence lands is decided by the clock alone (2026-10-06): inside the hour '
      + 'since the last delivered line it joins the ball\'s current conversation (steering into its '
      + 'running turn when there is one), and once that hour is up the next line opens a new one - a '
      + 'wake word and a tap on the ball behave the same way. The app\'s settings page also decides '
      + 'what a hit does '
      + 'beyond waking - just wake, or also switch to video mode / back to phone mode (those two go '
      + 'out as command sentences the host executes, so they are never delivered) - and whether it '
      + 'buzzes at all. '
      + 'op=status reports the model, the words being watched for, whether the microphone '
      + 'permission is granted, whether the listener is up, how many times it has fired, and '
      + 'whether that second stage is resident right now; '
      + 'op=prepare downloads the model once (about 5.3 MB, four files, each checked against a '
      + 'pinned sha256) and writes the default word table 肥鱼肥鱼 (the word itself plus three '
      + 'tolerance spellings); '
      + 'op=keywords replaces the word table (each word is given as 词=拼音, for example '
      + '肥鱼肥鱼=fei2 yu2 fei2 yu2 - the pinyin is what the model needs, see '
      + 'docs/wake-word.md); op=start '
      + 'starts the foreground listener, which keeps a notification with a 停止 button; op=stop '
      + 'ends it. What happens on a hit is onWake: overlay (the default) brings up **the floating '
      + 'ball**, whose face then says it is listening - the one-sentence window a hit already '
      + 'opened is exactly what the ball points at, so nothing else runs and no activity is pulled '
      + 'forward; app brings the app forward, which '
      + 'is also where a hit falls back when there is no ball (the switch is off, the overlay '
      + 'permission is missing, or the host is not up), so nothing goes silent either way. Two '
      + 'things to say plainly: the microphone is really on the whole time while it listens, and a '
      + 'short word does get false hits, so threshold is worth tuning on the real device.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'status, prepare, keywords, start or stop',
      },
      words: {
        type: 'array',
        items: { type: 'string' },
        description:
          'For op=keywords (and for op=prepare, to override the default word): one "词=拼音" entry'
          + ' per word, for example "肥鱼肥鱼=fei2 yu2 fei2 yu2" or'
          + ' "小爱同学=xiao3 ai4 tong2 xue2". Tone numbers'
          + ' are what the model wants; pinyin already carrying tone marks is accepted as it is',
      },
      lines: {
        type: 'array',
        items: { type: 'string' },
        description:
          'For op=keywords: raw keyword lines in the model\'s own token form, for example'
          + ' "d à f éi y ú @大肥鱼" (the model\'s own keywords.txt shows this form). Use this only when the'
          + ' pinyin route cannot say what you mean',
      },
      threshold: {
        type: 'number',
        description: 'For op=start: how sure the spotter has to be before it fires (default 0.25)',
      },
      score: {
        type: 'number',
        description: 'For op=start: how strongly the keyword is boosted (default 1.5)',
      },
      onWake: {
        type: 'string',
        description:
          'For op=start: "overlay" (the default) wakes the floating ball\'s own voice input, "app" '
          + 'brings the app forward. Either way a hit falls back to the app when there is no ball '
          + '(its switch is off, the overlay permission is missing, or the host is not up). This is '
          + 'read once, when the listener starts, and is not stored: leaving it out means "overlay"',
      },
      vibrateMs: {
        type: 'integer',
        description: 'For op=start: how long to buzz on a hit (default 500, 0 for silent)',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      if (args.op === 'status') {
        const info = await wakeWordInspect()
        return [
          `engine sherpa-onnx keyword spotting, model ${info.model}`,
          `model in ${info.directory}: ${info.present ? 'downloaded' : 'not downloaded yet'}`
            + (info.modelFiles ? ` (${info.modelFiles})` : ''),
          `watching for: ${info.keywordNames || 'nothing yet'}`,
          `microphone permission: ${info.permission ? 'granted' : `not granted - ${info.permission}`}`,
          `listener: ${info.listening ? 'up' : 'not running'}, ${info.hits} hit(s)`
            + (info.lastKeyword ? `, last was ${info.lastKeyword} at ${new Date(info.lastHitAt).toLocaleString()}` : ''),
          `voice chain: ${info.voiceActive
            ? 'resident (video mode) - keep talking, no wake word needed'
            : 'not resident - a hit or a tap on the ball buys one sentence'}`,
          // 视频模式里说的话投给哪一场 (2026-10-07): 定格的那个 id 与页面现在报上来的那个 id, 两个一起
          // 看才说得清"打开视频模式那句话与之后说的话落在同一场"这件事
          `video-mode voice target: ${info.videoTarget || 'not pinned'}`
            + ` (the GUI is showing: ${info.uiSession || 'nothing reported yet'})`,
          info.unknownTokens
            ? `these tokens are not in the model's table, so their lines would be dropped silently:`
              + ` ${info.unknownTokens}`
            : '',
          info.lastError ? `last problem: ${info.lastError}` : '',
        ].filter(Boolean).join('\n')
      }
      if (args.op === 'prepare') {
        const info = await wakeWordPrepare(args.words)
        return `the model is in ${info.directory} (${WAKEWORD_FILES.length} files, each checked`
          + ` against its pinned sha256; downloaded ${info.fetched.length} just now:`
          + ` ${info.fetched.join(', ') || 'nothing, it was already there'})`
          + (info.pruned.length
            ? `, removed ${info.pruned.length} file(s) from the other build: ${info.pruned.join(', ')}`
            : '')
          + ` and the table holds: ${info.keywordNames || 'nothing'}. op=start is what begins listening`
      }
      if (args.op === 'keywords') {
        const lines = await wakeWordLinesFor(args)
        const answer = await call('wakeword', { op: 'keywords', lines })
        return answer.written
          ? `the table now holds ${answer.keywords}`
          : `the table was not changed: ${answer.keywords || 'it is empty'}`
      }
      if (args.op === 'start') {
        const request = { op: 'start' }
        for (const key of ['threshold', 'score', 'onWake', 'vibrateMs']) {
          if (args[key] !== undefined) request[key] = args[key]
        }
        const answer = await call('wakeword', request)
        return `listening for ${answer.keywords}; the microphone is on until op=stop, and a hit`
          + ' shows up in op=status. A hit (or a tap on the ball) opens the cutting + recognition'
          + ' chain for exactly ONE sentence, and what you say lands in the ball conversation -'
          + ' reused while it is inside the hour, a new one once the hour is up; the'
          + ' chain closes again 10s after the last thing it heard. **Video mode is what keeps that'
          + ' chain resident** (lw_mode mode="video") - there is no resident-voice switch in the app'
      }
      if (args.op === 'stop') {
        const answer = await call('wakeword', { op: 'stop' })
        return `${answer.detail} (${answer.hits} hit(s) this run)`
      }
      throw new Error(`op has to be status, prepare, keywords, start or stop, not "${args.op}"`)
    },
  }),

  // ---- p 图那一条: 把一张图变成生图插件认的引用, 再把成图放进相册 ----
  //
  // 生图插件 (`@dickpy/dsh-imagegen`) 的 `edit_image` 只认一个引用对象 (attachment_id / media_type /
  // bytes / width / height), 而**屏幕上那张图没有这样一个对象**: 模型看到的是图块, 抄不到 id。所以
  // 中间那一步只有应用这一侧做得了 —— 它能把屏幕拍下来、把字节交给附件库, 再把库给的那份引用原样
  // 印出来。成图那条路反着走同样的道理: 引用里的字节只有在宿主这一侧读得出来, 而"进相册"只有应用
  // 那一侧做得到 (媒体库是它的表)
  defineTool({
    name: 'lw_image',
    description:
      'Move a picture between this phone and the image tools. **Two jobs, told apart by op.** '
      + 'op=ref turns a picture into the exact reference object the image-generation tools take: '
      + 'pass that whole object, unchanged, as their source image. It photographs one of this '
      + "phone's screens (the person's own screen, displayId 0, unless you name another), or reads "
      + 'a picture file, or takes the newest picture already in this conversation (one the person '
      + 'sent, or the screenshot that was attached automatically when they pointed at their '
      + 'screen) - and answers with the reference. Nothing else here can make what is on a screen '
      + 'into something an image edit will accept, so this is the step between "look at this '
      + 'picture" and "change it". op=album takes a finished picture - the reference a generation '
      + "or an edit answered with, or a file - puts a copy in the phone's own album "
      + '(Pictures/Luwi, where the gallery app lists it), and opens it so the person is looking '
      + 'at the result; it answers with where the album copy landed. This tool does not change a '
      + 'picture itself: the configured image service does that, through the generation tools.',
    parameters: {
      op: {
        type: 'string',
        required: true,
        description: 'ref: turn a picture into the reference the image tools take. album: put a '
          + "finished picture into the phone's album and show it",
        enum: ['ref', 'album'],
      },
      path: {
        type: 'string',
        description: 'For op=ref: a picture file to stage instead of photographing a screen '
          + '(relative paths start at the work area). For op=album: the finished picture to file '
          + 'when you have a file rather than an image reference',
      },
      from: {
        type: 'string',
        description: 'For op=ref: where the picture comes from. "screen" (the default, and what '
          + '"this picture" almost always means) photographs a screen. "conversation" takes the '
          + 'newest picture already in this conversation instead - use that when the person sent '
          + 'the picture themselves rather than pointing at their screen. A path overrides both',
        enum: ['screen', 'conversation'],
      },
      displayId: {
        type: 'integer',
        description: "For op=ref from a screen: which screen to photograph. Defaults to 0, the "
          + "person's own screen, which is the picture they mean by \"this\" while holding the "
          + 'phone; name a virtual screen\'s id only when the picture to change is on that screen',
      },
      image: {
        type: 'object',
        additionalProperties: true,
        description: 'For op=album: the image reference a generate_image / edit_image / '
          + 'get_image_generation_task result carried - pass that entire object unchanged',
      },
      name: {
        type: 'string',
        description: 'For op=album: the file name to give the album copy. Defaults to the '
          + "reference's own name, or a timestamped one",
      },
      open: {
        type: 'boolean',
        description: 'For op=album: open the picture once it is filed, so the person sees the '
          + 'result. Defaults to true; set false only when they asked for it to be saved and said '
          + 'nothing about looking at it',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      if (args.op === 'ref') return await stagePictureForImageTools(args, exec)
      if (args.op === 'album') return await fileFinishedPicture(args)
      throw new Error(`op has to be ref or album, not "${args.op}"`)
    },
  }),

  // ---- 2.5.1 批次 9: LW 插件 (P0 / P1) ----
  //
  // 这一条是**管理**插件的那张脸 (装 / 启用 / 停用 / 卸 / 审计), 而插件自己的工具是这份模块之外的
  // 东西: 它们由 startPluginTools 按应用那一侧的快照动态登记 (`<toolPrefix>_<动作>`), 于是模型眼里
  // 插件工具与 lw_* 长得一样。**装一份包不等于启用它**: 能力要人在设置页逐条勾, 然后点启用
  ]
}
