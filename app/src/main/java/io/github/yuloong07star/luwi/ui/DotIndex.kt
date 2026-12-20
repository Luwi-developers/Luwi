package io.github.yuloong07star.luwi.ui

import io.github.yuloong07star.luwi.R
import androidx.compose.foundation.*
import androidx.compose.animation.*
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import io.github.yuloong07star.luwi.tool.PortalFace
import io.github.yuloong07star.luwi.tool.IconTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import io.github.yuloong07star.luwi.channel.ChannelSetting
import io.github.yuloong07star.luwi.theme.ThemeStore

internal val dotKeys = listOf(
    listOf("channel","permissions","ocr","screenshot","notifications","lock"),
    listOf("appearance","avatar","wall","language"),
    listOf("ball","wake","speak","look","activity"),
    listOf("automation","quick","plugin","skills","tavern"),
    listOf("power","sync","linux","api","doctor","ready","dev"),
    listOf("account","version","feedback")
)
internal val dotChildren = mapOf(
    "monitor" to 3, "history" to 3,
    "explore" to 2, "proactive" to 2, "memory" to 2
)
internal val dotNames = listOf("权限与通道","个性化","交互与语音","自动化与扩展","系统与诊断","关于 Luwi")
private val hints = listOf("屏幕识别、通知、锁屏","主题、头像、语言","浮标、唤醒词、朗读","自动任务、快捷指令、插件、技能","后台运行、电脑同步、Linux 沙盒","账号、版本、反馈")
internal val extraTitles = mapOf("ocr" to "屏幕识别", "monitor" to "触发与静默", "history" to "任务记录",
    "explore" to "主动查看", "proactive" to "主动对话", "memory" to "已记住的事项",
    "wall" to "主页背景",
    "avatar" to "头像与昵称", "language" to "系统语言", "doctor" to "自检与上报",
    "ready" to "检查运行环境","account" to "账号","version" to "版本与更新","feedback" to "意见反馈")
private val keywords = mapOf(
    "channel" to "shizuku root 连接 无障碍", "ocr" to "OCR 文字识别 云端 本地识别", "monitor" to "天气 地点 触发器 静默", "memory" to "记忆 偏好", "explore" to "探索", "proactive" to "提醒", "history" to "执行记录 历史",
    "permissions" to "授权 无障碍 服务 麦克风", "screenshot" to "像素 图片大小 自动附图",
    "notifications" to "通知栏 消息", "lock" to "解锁 熄屏", "appearance" to "主题 深色 浅色 跟随系统",
    "avatar" to "外观 昵称 名字 图标 照片 上传 相册", "wall" to "壁纸 透明度 背景图片", "ball" to "浮标 悬浮球 悬浮窗 大小",
    "wake" to "唤醒词 语音输入 麦克风 听写 模型", "speak" to "说话 音色 播报",
    "look" to "摄像头 相机 帧率 取景", "activity" to "活动 探索 主动回复",
    "quick" to "工作流", "power" to "省电 保活 电池 自启动",
    "sync" to "终端 PC 配对 扫码", "linux" to "终端 Alpine", "api" to "API 网络",
    "doctor" to "诊断 检查 修复", "dev" to "调试 日志 控制台", "plugin" to "扩展", "skills" to "扩展", "automation" to "自动化 定时 条件 自动指令", "ready" to "引导 依赖 模型下载",
    "version" to "关于 升级", "account" to "登录 DeepSeek")
internal fun dotTitle(context: android.content.Context, key: String): String =
    extraTitles[key] ?: SettingsSectionTitleRes[key]?.let { context.getString(it) }.orEmpty()

@Composable
internal fun DotPortrait(edge:Int, revision:Int=0) {
    val context=LocalContext.current
    val portrait=remember(revision) { PortalFace.face(context) }
    val custom=portrait.avatar.isNotBlank()
    val image by produceState<android.graphics.Bitmap?>(null,revision) {
        value=withContext(Dispatchers.IO) {
            if (!custom) {
                IconTheme.markTightBitmap(context, IconTheme.current(context), 512)
            } else android.graphics.BitmapFactory.decodeFile(
                java.io.File(PortalFace.imageDirectory(context),portrait.avatar).absolutePath)
        }
    }
    Box(
        Modifier.size(edge.dp)
            .clip(if (custom) CircleShape else RoundedCornerShape(0.dp))
            .background(if (custom) Color(0xff151515) else Color.Transparent),
        contentAlignment=Alignment.Center,
    ) {
        val photo=image
        if(photo!=null) Image(
            photo.asImageBitmap(),
            "助手头像",
            Modifier.fillMaxSize(),
            contentScale=if (custom) androidx.compose.ui.layout.ContentScale.Crop
            else androidx.compose.ui.layout.ContentScale.Fit,
        )
        else Matrix(face,Color.White,edge*3/4,edge*7/8,true)
    }
}

@Composable
private fun Label(s:String, color:Color, size:Int, bold:Boolean=false, mono:Boolean=false) {
    BasicText(s,style=TextStyle(color=color,fontSize=size.sp,lineHeight=(size+6).sp,
        fontWeight=if(bold) FontWeight.Bold else FontWeight.Normal,
        fontFamily=if(mono) FontFamily.Monospace else FontFamily.Default))
}

@Composable
internal fun DotIndex(back:()->Unit, menu:@Composable ()->Unit, query: String, setQuery: (String) -> Unit, open:(Int,String?)->Unit) {
    val dark=when(ThemeStore.current.mode){1->false;2->true;else->isSystemInDarkTheme()}
    val paper=if(dark) Color(0xff080808) else Color(0xfff6f6f3)
    val ink=if(dark) Color(0xfff6f6f4) else Color(0xff101010)
    val muted=if(dark) Color(0xffbebebe) else Color(0xff525252)
    val rule=if(dark) Color(0xff333333) else Color(0xffd6d6d6)
    val field=if(dark) Color(0xff252525) else Color(0xffe6e6e3)
    val q=query.trim()
    LaunchedEffect(Unit){ChannelSetting.refresh()}
    val state=ChannelSetting.state
    val online=state?.connected==true
    Column(Modifier.fillMaxSize().background(paper).safeDrawingPadding().imePadding().verticalScroll(rememberScrollState())) {
        Row(Modifier.fillMaxWidth().padding(horizontal=12.dp).heightIn(min=48.dp), verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.SpaceBetween){
            Box(Modifier.size(48.dp).clickable(onClickLabel="返回",onClick=back),contentAlignment=Alignment.Center){ Label("←",ink,25) }
            Box(Modifier.size(48.dp),contentAlignment=Alignment.Center){menu()}
        }
        Column(Modifier.padding(horizontal=24.dp)) {
            Row(Modifier.fillMaxWidth().heightIn(min=72.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.SpaceBetween) {
                Label("设置",ink,40)
                Row(verticalAlignment=Alignment.Bottom){
                    Matrix(word,ink,76,21)
                    Spacer(Modifier.padding(start=6.dp).size(7.dp).background(Color(0xffe3222a),CircleShape))
                }
            }
            BasicTextField(query,setQuery,Modifier.fillMaxWidth().heightIn(min=48.dp).background(field,CircleShape),
                textStyle=TextStyle(color=ink,fontSize=15.sp),singleLine=true,cursorBrush=SolidColor(ink),
                decorationBox={ inner->
                    Row(Modifier.padding(horizontal=16.dp),verticalAlignment=Alignment.CenterVertically){
                        Canvas(Modifier.size(20.dp)){
                            drawCircle(muted,size.width*.32f,Offset(size.width*.41f,size.height*.41f),style=androidx.compose.ui.graphics.drawscope.Stroke(1.6.dp.toPx()))
                            drawLine(muted,Offset(size.width*.65f,size.height*.65f),Offset(size.width*.95f,size.height*.95f),1.6.dp.toPx())
                        }
                        Box(Modifier.padding(start=12.dp).weight(1f)){if(query.isEmpty()) Label("搜索设置",muted,15);inner()}
                        if(query.isNotEmpty()) Box(Modifier.size(48.dp).clickable(onClickLabel="清除搜索"){setQuery("")},contentAlignment=Alignment.Center){Label("×",ink,22)}
                    }
                })
            Spacer(Modifier.height(16.dp))
            if(q.isEmpty()){
                Row(Modifier.fillMaxWidth().background(ink,RoundedCornerShape(24.dp)).clickable{open(0,"channel")}.padding(12.dp).heightIn(min=96.dp),verticalAlignment=Alignment.CenterVertically){
                    DotPortrait(80)
                    Column(Modifier.weight(1f).padding(horizontal=12.dp)){
                        Label(when{online->"✓ 已连接";state==null->"○ 正在检测";else->"▲ 特权通道未连接"},paper,16,true)
                        Label(if(online) listOfNotNull(state.backend,state.uid?.let{"UID $it"}).joinToString(" · ") else if (state == null) "正在读取状态" else "查看连接方式",paper,12)
                    }
                    Box(Modifier.size(48.dp).background(Color(0xffca1d25),CircleShape),contentAlignment=Alignment.Center){Label("→",Color.White,24)}
                }
            }
            val context = androidx.compose.ui.platform.LocalContext.current
            val matches = dotNames.indices.flatMap { i ->
                if(q.isEmpty() || dotNames[i].equals(q,true)) listOf(i to "")
                else (dotKeys[i] + dotChildren.filterValues { it==i }.keys).filter { k ->
                    (k!="tavern" || k in SettingsSectionKeys) &&
                    (dotTitle(context,k)+" "+keywords[k].orEmpty()+" "+k).contains(q,true)
                }.map { i to it }
            }
            Row(Modifier.height(40.dp).fillMaxWidth(),verticalAlignment=Alignment.CenterVertically){
                Label("INDEX",muted,11,mono=true)
                Canvas(Modifier.weight(1f).padding(horizontal=16.dp).height(2.dp)){var x=0f;while(x<size.width){drawCircle(muted,.6.dp.toPx(),Offset(x,center.y));x+=6.dp.toPx()}}
                Label(matches.size.toString().padStart(2,'0'),muted,11,mono=true)
            }
            if(matches.isEmpty()) Label("没有找到相关设置",muted,15)
            matches.forEachIndexed { n,(i,target) ->
                if(n>0) Spacer(Modifier.padding(start=56.dp).height(1.dp).fillMaxWidth().background(rule))
                Row(Modifier.fillMaxWidth().heightIn(min=71.dp).clickable{open(i,target.ifEmpty { null })},verticalAlignment=Alignment.CenterVertically){
                    Matrix(glyphs[i],ink,36,36)
                    Column(Modifier.weight(1f).padding(horizontal=18.dp, vertical=8.dp)){
                        Label(if(target.isEmpty()) dotNames[i] else dotTitle(context,target),ink,18)
                        Label(if(target.isEmpty()) hints[i] else dotNames[i],muted,13)
                    }
                    Label("›",muted,23)
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
@Composable
private fun Matrix(rows:List<String>,ink:Color,w:Int,h:Int,pixel:Boolean=false) {
    Canvas(Modifier.size(w.dp,h.dp)){
        val dx=size.width/rows.first().length
        val dy=size.height/rows.size
        rows.forEachIndexed { y,row -> row.forEachIndexed { x,v ->
            if(pixel) colors[v]?.let{drawRect(it,Offset(x*dx,y*dy),Size(dx+.35f,dy+.35f))}
            else if(v=='1') drawCircle(ink,minOf(dx,dy)*.41f,Offset((x+.5f)*dx,(y+.5f)*dy))
        }}
    }
}
private val word = listOf("10000010001010000010111", "10000010001010000010010", "10000010001010000010010", "10000010001010010010010", "10000010001010010010010", "10000010001010101010010", "11111001110001000100111")
private val face = listOf("..........wwww..........", ".......wwwsssswww.......", ".....wwsswwwwwwssww.....", "....wsswwwwwwwwwwssw....", "...bwwwsswwwwwwsswwwb...", "..bwwssbbbbbbbbbbsswwb..", "..bssbbllllllbbbbbbssb..", ".bbbllllllbbbbbbllbbbbb.", ".bbllllllbbbbbbbbbblbbb.", ".blwwlllbblbbbbblwllbbb.", "bblllbbblblbbbbbbblbbbd.", "bbbblbbbllblbbbblbbbbbdb", "bbblbbbplbplbbbpplbbbbdb", "bdbbbbpbbpppbbppppbbbbdb", "bdbbbppppppppbpppppbbbdb", "bdbblppkkkpppppkkkplbbdb", "bdbblppkwkpppppkwkplbbdb", "bdbblppkbkpppppkbkplbbdb", "bdbblppbbpppppppbbplbbdb", "bdbblprrpppppppppprlbbdb", "bddblppppppkkpppppplbddb", ".ddbbddppppppppppddbbdd.", ".dbbddkkdppppppdkkddbbd.", "..bdkwwwkkddddkkwwwkdb..", "...wwwwwwkbbbbkwwwwww...", "..wsswwkkbbllbbkkwwssw..", ".wsswkkkbbkbbkbbkkkwssw.", ".wwwkkkkkkwwwwkkkkkkwww.")
private val glyphs = listOf(
    listOf("00000011000000", "00001100110000", "00110000001100", "11000000000011", "10000000000001", "10000000010001", "10000000100001", "10001001000001", "01000110000010", "01000000000010", "00100000000100", "00010000001000", "00001100110000", "00000011000000"),
    listOf("00000111100000", "00011000111000", "00100000101100", "01000000101010", "01000000101010", "10000000101011", "10000000101011", "10000000101011", "10000000101011", "01000000101010", "01000000101010", "00100000101100", "00011000111000", "00000111100000"),
    listOf("0000001000000", "0000001000000", "0001001000000", "0001001001000", "0001001001000", "1001001001001", "1001001001001", "1001001001001", "1001001001001", "0001001001000", "0001001001000", "0001001000000", "0000001000000", "0000001000000"),
    listOf("11111100000000", "10000100001000", "10000100001000", "10000100111110", "10000100001000", "11111100001000", "00000000000000", "00000000000000", "00000000111111", "00100000100001", "00100000100001", "00111100100001", "00000000100001", "00000000111111"),
    listOf("00000000000000", "01111111111110", "10000000000001", "10000000000001", "10010000000001", "10001000000001", "10000100000001", "10001000000001", "10010001111001", "10000000000001", "10000000000001", "01111111111110", "00000000000000", "00000000000000"),
    listOf("00000111100000", "00011000011000", "00100000000100", "01000011000010", "01000011000010", "10000000000001", "10000011000001", "10000011000001", "10000011000001", "01000011000010", "01000011000010", "00100000000100", "00011000011000", "00000111100000")
)
private val colors = mapOf('w' to Color(0xfff9fbff), 's' to Color(0xffc7d9ff), 'b' to Color(0xff507bfa), 'l' to Color(0xff8abeff), 'd' to Color(0xff26459e), 'p' to Color(0xffffe2cc), 'r' to Color(0xfff59c91), 'k' to Color(0xff11182f))

@Composable
internal fun DotEntry(title:String, hint:String?=null, tag:String="", action:()->Unit) {
    val c = top.yukonga.miuix.kmp.theme.MiuixTheme.colorScheme
    Column {
        Row(Modifier.fillMaxWidth().heightIn(min=64.dp).clickable(onClick=action)
            .padding(horizontal=8.dp,vertical=14.dp), verticalAlignment=Alignment.CenterVertically) {
            Column(Modifier.weight(1f).padding(end=12.dp)){
                Label(title,c.onBackground,17)
                if (!hint.isNullOrBlank()) Label(hint,c.onBackgroundVariant,13)
            }
            if (tag.isNotBlank()) Label(tag,c.onBackgroundVariant,13)
            Spacer(Modifier.width(12.dp))
            Label("›",c.onBackgroundVariant,22)
        }
        Spacer(Modifier.fillMaxWidth().height(1.dp).background(c.dividerLine))
    }
}

@Composable
internal fun DotStatus(title:String, detail:String, onClick:(()->Unit)?=null) {
    val c=top.yukonga.miuix.kmp.theme.MiuixTheme.colorScheme
    val shape=RoundedCornerShape(20.dp)
    Column(
        modifier = Modifier
            .padding(vertical=12.dp)
            .fillMaxWidth()
            .clip(shape)
            .background(c.onBackground)
            .then(
                if (onClick != null) {
                    Modifier.clickable(role=androidx.compose.ui.semantics.Role.Button, onClick=onClick)
                } else {
                    Modifier
                },
            )
            .padding(20.dp),
    ) {
        Label(title,c.background,20,true)
        if(detail.isNotBlank()) Label(detail,c.background,14)
    }
}

// Animate the local index only. The navigator handles destinations and swipe back.
@Composable
internal fun DotGroupPage(group: Int, content: @Composable (Int) -> Unit) {
    val canvas = top.yukonga.miuix.kmp.theme.MiuixTheme.colorScheme.background
    // Keep an opaque layer above the portal for the entire transition, even on reversal.
    AnimatedContent(
        targetState = group,
        modifier = Modifier.fillMaxSize().background(canvas).clipToBounds(),
        transitionSpec = {
            val direction = if (targetState < 0) -1 else 1
            val motion = tween<androidx.compose.ui.unit.IntOffset>(220)
            slideInHorizontally(motion) { direction * it }
                .togetherWith(slideOutHorizontally(motion) { -direction * it })
                .using(null)
        },
        label = "Settings group",
    ) { page ->
        Box(Modifier.fillMaxSize().background(canvas)) { content(page) }
    }
}

@Composable
internal fun DotReveal(visible: Boolean, body: @Composable () -> Unit) {
    AnimatedVisibility(
        visible = visible,
        enter = expandVertically(tween(175), expandFrom = Alignment.Top),
        exit = shrinkVertically(tween(145), shrinkTowards = Alignment.Top),
    ) { Column(Modifier.fillMaxWidth()) { body() } }
}

@Composable
internal fun DotFold(title: String, hint: String? = null, body: @Composable () -> Unit) {
    var open by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    val description = stringResource(if (open) R.string.dot_expanded else R.string.dot_collapsed)
    val angle by animateFloatAsState(if (open) 90f else 0f, tween(155), label = "Disclosure")
    val c = top.yukonga.miuix.kmp.theme.MiuixTheme.colorScheme
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp)
                .semantics { stateDescription = description }
                .clickable(role = androidx.compose.ui.semantics.Role.Button) { open = !open }
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f).padding(end = 12.dp)) {
                Label(title, c.onBackground, 16)
                if (!hint.isNullOrBlank()) Label(hint, c.onBackgroundVariant, 13)
            }
            Box(Modifier.rotate(angle)) { Label("›", c.onBackgroundVariant, 22) }
        }
        DotReveal(open, body)
        Spacer(Modifier.fillMaxWidth().height(1.dp).background(c.dividerLine))
    }
}
