package com.sobok.baby

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle
import java.util.Locale

private val Ink = Color(0xFF262036)
private val Muted = Color(0xFF6E657D)
private val Purple = Color(0xFF633CAF)
private val Screen = Color(0xFFF9F7FC)
private val Lavender = Color(0xFFEFE8FA)
private val Peach = Color(0xFFFFEEE3)
private val Gold = Color(0xFFFFE7A6)
private val shape = RoundedCornerShape(24.dp)
private val dayFormat = DateTimeFormatter.ofPattern("M월 d일 EEEE", Locale.KOREAN)
private val editorFormat = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm").withResolverStyle(ResolverStyle.STRICT)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(
                primary = Purple, onPrimary = Color.White, surface = Color.White,
                background = Screen, onSurface = Ink, onBackground = Ink, secondaryContainer = Lavender,
            )) {
                Surface(Modifier.fillMaxSize(), color = Screen) {
                    Box(Modifier.fillMaxSize().safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
                        Sobok(Modifier.widthIn(max = 620.dp).fillMaxWidth())
                    }
                }
            }
        }
    }
}

@Composable
private fun Sobok(modifier: Modifier) {
    val context = LocalContext.current
    val prefs = remember(context) { context.getSharedPreferences("journal_connection", 0) }
    var connection by remember {
        mutableStateOf(prefs.getString("base", null)?.let { base ->
            prefs.getString("token", null)?.let { Connection(base, it) }
        })
    }
    var day by rememberSaveable { mutableStateOf(LocalDate.now(korea).toString()) }
    val selectedDate = LocalDate.parse(day)
    var timeline by remember { mutableStateOf<Timeline?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var refresh by remember { mutableIntStateOf(0) }
    var editing by remember { mutableStateOf<Editor?>(null) }
    var deleting by remember { mutableStateOf<Entry?>(null) }
    var disconnect by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val lifecycle = LocalLifecycleOwner.current

    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) refresh++ }
        lifecycle.lifecycle.addObserver(observer)
        onDispose { lifecycle.lifecycle.removeObserver(observer) }
    }

    LaunchedEffect(connection, day, refresh) {
        val connected = connection ?: return@LaunchedEffect
        loading = true
        try {
            timeline = JournalApi.timeline(connected, selectedDate)
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            error = errorText(failure)
        } finally {
            loading = false
        }
    }

    if (connection == null) {
        Pairing(modifier, busy, error) { address, code ->
            busy = true
            error = null
            scope.launch {
                try {
                    val connected = JournalApi.pair(address, code)
                    prefs.edit().putString("base", connected.base).putString("token", connected.token).apply()
                    connection = connected
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    error = errorText(failure)
                } finally {
                    busy = false
                }
            }
        }
        return
    }

    val connected = connection ?: return
    val current = timeline?.takeIf { it.date == selectedDate }
    LazyColumn(
        modifier = modifier.fillMaxHeight(),
        contentPadding = PaddingValues(start = 22.dp, end = 22.dp, top = 12.dp, bottom = 30.dp),
        verticalArrangement = Arrangement.spacedBy(15.dp),
    ) {
        item { Brand(onDisconnect = { disconnect = true }) }
        item { VoiceCard() }
        item {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(if (selectedDate == LocalDate.now(korea)) "오늘의 일지" else "육아 일지",
                        fontSize = 23.sp, fontWeight = FontWeight.Bold)
                    Text(selectedDate.format(dayFormat), color = Muted, fontSize = 13.sp)
                }
                DateButton("‹", "이전 날짜") { day = selectedDate.minusDays(1).toString() }
                DateButton("›", "다음 날짜", selectedDate < LocalDate.now(korea)) { day = selectedDate.plusDays(1).toString() }
            }
        }
        item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Metric("분유 합계", current?.let { "${it.feedMl} mL" } ?: "—", "◉", Peach, Modifier.weight(1f))
                Metric("낮잠 합계", current?.let { duration(it.napMinutes) } ?: "—", "☾", Lavender, Modifier.weight(1f))
            }
        }
        item {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("기록", Modifier.weight(1f), fontSize = 18.sp, fontWeight = FontWeight.Bold)
                TextButton(onClick = { refresh++ }, enabled = !loading) { Text("새로고침") }
                Button(onClick = { editing = Editor(selectedDate) }, enabled = !busy) { Text("+ 기록 추가") }
            }
        }
        if (loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        if (error != null) item { Text(error.orEmpty(), color = MaterialTheme.colorScheme.error) }
        if (!loading && error == null && current?.entries?.isEmpty() == true) {
            item {
                Surface(color = Color.White, shape = shape, modifier = Modifier.fillMaxWidth()) {
                    Text("이 날짜에 기록이 없어요.", Modifier.padding(20.dp), color = Muted)
                }
            }
        }
        items(current?.entries.orEmpty(), key = { it.id }) { entry ->
            EntryRow(entry, onEdit = { editing = Editor(selectedDate, entry) }, onDelete = { deleting = entry })
        }
    }

    editing?.let { target ->
        EntryEditor(target, busy, dismiss = { editing = null }) { kind, start, end, amount, report ->
            busy = true
            scope.launch {
                try {
                    JournalApi.save(connected, target.entry?.id, kind, start, end, amount)
                    editing = null
                    refresh++
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    report(errorText(failure))
                } finally {
                    busy = false
                }
            }
        }
    }
    deleting?.let { entry ->
        AlertDialog(
            onDismissRequest = { if (!busy) deleting = null },
            title = { Text("기록을 삭제할까요?") },
            text = { Text("삭제한 기록은 일지에서 사라져요.") },
            confirmButton = {
                TextButton(enabled = !busy, onClick = {
                    busy = true
                    scope.launch {
                        try {
                            JournalApi.delete(connected, entry.id)
                            refresh++
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            error = errorText(failure)
                        } finally {
                            deleting = null
                            busy = false
                        }
                    }
                }) { Text("삭제") }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { deleting = null }) { Text("취소") } },
        )
    }
    if (disconnect) {
        AlertDialog(
            onDismissRequest = { if (!busy) disconnect = false },
            title = { Text("이 기기의 일지 연결을 해제할까요?") },
            text = { Text("다시 연결하려면 새 연결 코드가 필요해요.") },
            confirmButton = {
                TextButton(enabled = !busy, onClick = {
                    busy = true
                    scope.launch {
                        try {
                            JournalApi.disconnect(connected)
                            prefs.edit().clear().apply()
                            connection = null
                            timeline = null
                            error = null
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            error = errorText(failure)
                        } finally {
                            disconnect = false
                            busy = false
                        }
                    }
                }) { Text("연결 해제") }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { disconnect = false }) { Text("취소") } },
        )
    }
}

@Composable
private fun Brand(onDisconnect: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(42.dp).background(Purple, RoundedCornerShape(14.dp)), contentAlignment = Alignment.Center) {
            Text("☾", color = Gold, fontSize = 26.sp)
        }
        Spacer(Modifier.width(10.dp))
        Text("소복", Modifier.weight(1f), fontSize = 26.sp, fontWeight = FontWeight.Bold)
        if (onDisconnect != null) TextButton(onClick = onDisconnect) { Text("연결 해제", color = Muted) }
    }
}

@Composable
private fun VoiceCard() {
    Box(Modifier.fillMaxWidth().background(Brush.horizontalGradient(listOf(Color(0xFF523291), Color(0xFF7655C5))), shape)) {
        Canvas(Modifier.matchParentSize()) {
            val center = Offset(size.width * .91f, size.height * .42f)
            drawCircle(Color.White.copy(alpha = .09f), 64.dp.toPx(), center)
            drawCircle(Color.White.copy(alpha = .07f), 45.dp.toPx(), center)
            drawCircle(Gold.copy(alpha = .8f), 3.dp.toPx(), Offset(size.width * .85f, size.height * .2f))
            drawCircle(Color.White.copy(alpha = .7f), 2.dp.toPx(), Offset(size.width * .96f, size.height * .72f))
        }
        Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("빅스비로 기록하기", color = Gold, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
            Text("손이 바쁠 땐 말로 기록해요", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 19.sp)
            Text("“하이 빅스비, 소복에서 분유 100밀리 기록해 줘”",
                color = Color(0xFFF2E9FF), fontSize = 13.sp)
            Text("“소복에서 지금 낮잠 시작 기록해 줘”", color = Color(0xFFF2E9FF), fontSize = 13.sp)
        }
    }
}

@Composable
private fun Pairing(
    modifier: Modifier,
    busy: Boolean,
    error: String?,
    onConnect: (String, String) -> Unit,
) {
    var address by rememberSaveable { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    LazyColumn(modifier, contentPadding = PaddingValues(22.dp), verticalArrangement = Arrangement.spacedBy(17.dp)) {
        item { Brand() }
        item { VoiceCard() }
        item {
            Surface(Modifier.fillMaxWidth(), color = Color.White, shape = shape) {
                Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Text("내 일지 연결하기", fontSize = 21.sp, fontWeight = FontWeight.Bold)
                    Text("서버 주소와 한 번 쓸 수 있는 연결 코드를 입력해 주세요.", color = Muted)
                    OutlinedTextField(address, { address = it }, label = { Text("서버 주소") },
                        singleLine = true, modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
                    OutlinedTextField(code, { code = it }, label = { Text("연결 코드") },
                        singleLine = true, modifier = Modifier.fillMaxWidth())
                    if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
                    Button(
                        onClick = { onConnect(address, code) },
                        enabled = address.isNotBlank() && code.isNotBlank() && !busy,
                        modifier = Modifier.fillMaxWidth(),
                    ) { Text(if (busy) "연결 중…" else "연결하기") }
                }
            }
        }
    }
}

@Composable
private fun DateButton(symbol: String, label: String, enabled: Boolean = true, action: () -> Unit) {
    IconButton(onClick = action, enabled = enabled, modifier = Modifier.semantics { contentDescription = label }) {
        Text(symbol, fontSize = 28.sp, color = if (enabled) Purple else Muted.copy(alpha = .5f))
    }
}

@Composable
private fun Metric(label: String, value: String, glyph: String, tint: Color, modifier: Modifier) {
    Surface(modifier, color = tint, shape = shape) {
        Column(Modifier.padding(15.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(glyph, color = Purple, fontSize = 18.sp)
            Text(value, fontSize = 21.sp, fontWeight = FontWeight.Bold)
            Text(label, fontSize = 13.sp, color = Muted)
        }
    }
}

@Composable
private fun EntryRow(entry: Entry, onEdit: () -> Unit, onDelete: () -> Unit) {
    val feed = entry.kind == "feed"
    val text = if (feed) "분유 ${entry.amount} mL" else if (entry.ended == null) "낮잠 중" else "낮잠"
    val started = entry.started.atZone(korea).format(DateTimeFormatter.ofPattern("M/d HH:mm"))
    val ended = entry.ended?.atZone(korea)?.format(DateTimeFormatter.ofPattern("M/d HH:mm"))
    Surface(Modifier.fillMaxWidth(), color = Color.White, shape = RoundedCornerShape(18.dp)) {
        Row(Modifier.padding(horizontal = 12.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(38.dp).background(if (feed) Peach else Lavender, CircleShape), contentAlignment = Alignment.Center) {
                Text(if (feed) "◉" else "☾", color = Purple, fontSize = 19.sp)
            }
            Spacer(Modifier.width(9.dp))
            Column(Modifier.weight(1f).clickable(onClick = onEdit)) {
                Text(text, fontWeight = FontWeight.SemiBold)
                Text((if (ended == null) started else "$started – $ended") +
                    if (entry.source == "bixby") " · 빅스비" else "", color = Muted, fontSize = 12.sp)
            }
            TextButton(onClick = onEdit, contentPadding = PaddingValues(6.dp)) { Text("수정") }
            TextButton(onClick = onDelete, contentPadding = PaddingValues(6.dp)) { Text("삭제", color = Muted) }
        }
    }
}

private data class Editor(val date: LocalDate, val entry: Entry? = null)

@Composable
private fun EntryEditor(
    target: Editor,
    busy: Boolean,
    dismiss: () -> Unit,
    save: (String, Instant, Instant?, Int?, (String) -> Unit) -> Unit,
) {
    val entry = target.entry
    var kind by remember(target) { mutableStateOf(entry?.kind ?: "feed") }
    var start by remember(target) {
        mutableStateOf(entry?.started?.atZone(korea)?.format(editorFormat)
            ?: LocalDateTime.of(target.date, LocalDateTime.now(korea).toLocalTime()).format(editorFormat))
    }
    var end by remember(target) { mutableStateOf(entry?.ended?.atZone(korea)?.format(editorFormat).orEmpty()) }
    var amount by remember(target) { mutableStateOf(entry?.amount?.toString().orEmpty()) }
    var report by remember(target) { mutableStateOf<String?>(null) }

    fun instant(value: String): Instant? = runCatching {
        LocalDateTime.parse(value.trim(), editorFormat).atZone(korea).toInstant()
    }.getOrNull()

    AlertDialog(
        onDismissRequest = { if (!busy) dismiss() },
        title = { Text(if (entry == null) "기록 추가" else "기록 수정") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = kind == "feed", onClick = { kind = "feed" }, label = { Text("분유") })
                    FilterChip(selected = kind == "nap", onClick = { kind = "nap" }, label = { Text("낮잠") })
                }
                OutlinedTextField(start, { start = it }, label = { Text("시각 · YYYY-MM-DD HH:MM") }, singleLine = true)
                if (kind == "feed") {
                    OutlinedTextField(amount, { amount = it }, label = { Text("분유량 (mL)") }, singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
                } else {
                    OutlinedTextField(end, { end = it }, label = { Text("종료 시각 · 선택") }, singleLine = true)
                    Text("아직 자는 중이면 비워 두세요.", color = Muted, fontSize = 12.sp)
                }
                if (report != null) Text(report.orEmpty(), color = MaterialTheme.colorScheme.error)
            }
        },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                val started = instant(start)
                val ended = if (kind == "nap" && end.isNotBlank()) instant(end) else null
                val milliliters = if (kind == "feed") amount.trim().toIntOrNull() else null
                when {
                    started == null -> report = "시각을 YYYY-MM-DD HH:MM 형식으로 입력해 주세요."
                    kind == "nap" && end.isNotBlank() && ended == null -> report = "종료 시각을 확인해 주세요."
                    ended != null && ended < started -> report = "낮잠 종료는 시작 이후여야 해요."
                    kind == "feed" && (milliliters == null || milliliters <= 0) -> report = "분유량을 입력해 주세요."
                    else -> {
                        report = null
                        save(kind, started, ended, milliliters) { report = it }
                    }
                }
            }) { Text(if (busy) "저장 중…" else "저장") }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = dismiss) { Text("취소") } },
    )
}

private fun duration(minutes: Long): String =
    if (minutes < 60) "${minutes}분" else "${minutes / 60}시간 ${minutes % 60}분"

private fun errorText(error: Exception): String = when (error) {
    is ApiException, is IllegalArgumentException -> error.message ?: "입력 내용을 확인해 주세요."
    is IOException -> "서버 응답을 확인할 수 없어요. 연결 상태와 일지를 확인해 주세요."
    else -> "요청 결과를 확인할 수 없어요. 잠시 후 다시 확인해 주세요."
}
