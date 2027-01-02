import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const audioSourceDir = path.join(
  projectRoot,
  'node_modules/expo-audio/android/src/main/java/expo/modules/audio'
);

if (!fs.existsSync(audioSourceDir)) {
  console.warn('[patch-expo-audio] 未找到 expo-audio Android 源码，跳过补丁');
  process.exit(0);
}

function replaceStrict(content, search, replacement, label, all = false) {
  const occurrences = content.split(search).length - 1;
  if (occurrences === 0 || (!all && occurrences !== 1)) {
    throw new Error(
      `[patch-expo-audio] ${label} 匹配次数异常（期望 ${all ? '>=1' : '1'}，实际 ${occurrences}）`
    );
  }
  return all ? content.replaceAll(search, replacement) : content.replace(search, replacement);
}

function patchFile(relativePath, marker, transform) {
  const filePath = path.join(audioSourceDir, relativePath);
  const original = fs.readFileSync(filePath, 'utf8');
  if (original.includes(marker)) {
    console.log(`[patch-expo-audio] 已是最新：${relativePath}`);
    return;
  }
  const patched = transform(original);
  if (!patched.includes(marker)) {
    throw new Error(`[patch-expo-audio] ${relativePath} 补丁结果缺少标记 ${marker}`);
  }
  fs.writeFileSync(filePath, patched);
  console.log(`[patch-expo-audio] 已打补丁：${relativePath}`);
}

const BUILD_NOTIFICATION_START = '  private fun buildNotification(): Notification? {';
const BUILD_NOTIFICATION_END =
  '  private fun postOrStartForegroundNotification(startInForeground: Boolean) {';

const VLC_NOTIFICATION_CODE = `  private fun buildNotification(): Notification? {
    val session = mediaSession ?: return null
    val title = currentMetadata?.title.orEmpty()
    val artist = currentMetadata?.artist.orEmpty()
    val album = currentMetadata?.albumTitle.orEmpty()
    val subtitle = listOf(artist, album)
      .filter { it.isNotBlank() }
      .joinToString(" · ")
    val ticker = listOf(title, artist)
      .filter { it.isNotBlank() }
      .joinToString(" · ")
    val isPlaying = session.player.isPlaying

    val builder = NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(androidx.media3.session.R.drawable.media_session_service_notification_ic_music_note)
      // If the title is null or empty string android sets the notification to "<AppName> is running..." we want to keep the notification empty so we use \\u200E to keep the text empty.
      .setContentTitle(title.ifBlank { "\\u200E" })
      .setContentText(subtitle.ifBlank { null })
      .setTicker(ticker.ifBlank { null })
      .setLargeIcon(currentArtwork)
      .setContentIntent(buildContentIntent())
      .setAutoCancel(!isPlaying)
      .setOngoing(isPlaying)
      .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setColor(android.graphics.Color.BLACK)

    var actionIndex = 0
    val previousIndex = actionIndex++
    builder.addAction(
      NotificationCompat.Action(
        androidx.media3.session.R.drawable.media3_icon_previous,
        "上一首",
        buildActionPendingIntent(ACTION_SKIP_PREVIOUS)
      )
    )

    if (currentOptions?.showSeekBackward == true) {
      builder.addAction(
        NotificationCompat.Action(
          androidx.media3.session.R.drawable.media3_icon_skip_back_10,
          "快退 10 秒",
          buildActionPendingIntent(ACTION_SEEK_BACKWARD)
        )
      )
      actionIndex++
    }

    val playPauseIndex = actionIndex++
    builder.addAction(
      NotificationCompat.Action(
        if (isPlaying) {
          androidx.media3.session.R.drawable.media3_icon_pause
        } else {
          androidx.media3.session.R.drawable.media3_icon_play
        },
        if (isPlaying) "暂停" else "播放",
        buildActionPendingIntent(if (isPlaying) ACTION_PAUSE else ACTION_PLAY)
      )
    )

    if (currentOptions?.showSeekForward == true) {
      builder.addAction(
        NotificationCompat.Action(
          androidx.media3.session.R.drawable.media3_icon_skip_forward_10,
          "快进 10 秒",
          buildActionPendingIntent(ACTION_SEEK_FORWARD)
        )
      )
      actionIndex++
    }

    val nextIndex = actionIndex
    builder.addAction(
      NotificationCompat.Action(
        androidx.media3.session.R.drawable.media3_icon_next,
        "下一首",
        buildActionPendingIntent(ACTION_SKIP_NEXT)
      )
    )

    val style = MediaStyleNotificationHelper.MediaStyle(session)
    style.setShowActionsInCompactView(previousIndex, playPauseIndex, nextIndex)
    builder.setStyle(style)
    return builder.build()
  }

  @Suppress("UNUSED_PARAMETER")
  private fun updateSessionCustomLayout(isPlaying: Boolean) {
    // VLC 风格通知栏直接使用标准的上一首/快退10秒/播放暂停/快进10秒/下一首动作。
  }

`;

patchFile('AudioPlayer.kt', 'LOCK_SCREEN_COMMAND_EVENT', (source) => {
  let next = replaceStrict(
    source,
    `import expo.modules.kotlin.exception.Exceptions
import java.lang.ref.WeakReference`,
    `import expo.modules.kotlin.exception.Exceptions
import kotlinx.coroutines.launch
import java.lang.ref.WeakReference`,
    'AudioPlayer 导入 launch'
  );
  next = replaceStrict(
    next,
    `private const val SEEK_JUMP_INTERVAL_MS: Long = 10_000`,
    `private const val SEEK_JUMP_INTERVAL_MS: Long = 10_000
private const val LOCK_SCREEN_COMMAND_EVENT = "lockScreenCommand"`,
    'AudioPlayer 事件名常量'
  );
  next = replaceStrict(
    next,
    `  fun clearLockScreenControls() {
    if (isActiveForLockScreen) {
      serviceConnection.playbackServiceBinder?.service?.unregisterPlayer()
    }
  }`,
    `  fun clearLockScreenControls() {
    if (isActiveForLockScreen) {
      serviceConnection.playbackServiceBinder?.service?.unregisterPlayer()
    }
  }

  fun emitLockScreenCommand(command: String) {
    appContext?.mainQueue?.launch {
      emit(LOCK_SCREEN_COMMAND_EVENT, mapOf("command" to command))
    }
  }`,
    'AudioPlayer 通知栏命令事件'
  );
  return next;
});

patchFile('AudioPlayer.kt', 'setWakeMode(androidx.media3.common.C.WAKE_MODE_NETWORK)', (source) =>
  replaceStrict(
    source,
    `    .setAudioAttributes(AudioAttributes.DEFAULT, false)
    .setSeekForwardIncrementMs(SEEK_JUMP_INTERVAL_MS)`,
    `    .setAudioAttributes(AudioAttributes.DEFAULT, false)
    .setHandleAudioBecomingNoisy(true)
    .setWakeMode(androidx.media3.common.C.WAKE_MODE_NETWORK)
    .setSeekForwardIncrementMs(SEEK_JUMP_INTERVAL_MS)`,
    'AudioPlayer 拔耳机暂停与网络唤醒锁'
  )
);

patchFile('service/MetadataInjectingPlayer.kt', 'onSkipPrevious', (source) =>
  replaceStrict(
    source,
    `internal class MetadataInjectingPlayer(
  player: Player
) : ForwardingPlayer(player) {`,
    `internal class MetadataInjectingPlayer(
  player: Player,
  private val onSkipPrevious: () -> Unit = {},
  private val onSkipNext: () -> Unit = {}
) : ForwardingPlayer(player) {
  override fun getAvailableCommands(): Player.Commands {
    return super.getAvailableCommands().buildUpon()
      .add(Player.COMMAND_SEEK_TO_PREVIOUS)
      .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
      .add(Player.COMMAND_SEEK_TO_NEXT)
      .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
      .build()
  }

  override fun seekToPrevious() {
    onSkipPrevious()
  }

  override fun seekToPreviousMediaItem() {
    onSkipPrevious()
  }

  override fun seekToNext() {
    onSkipNext()
  }

  override fun seekToNextMediaItem() {
    onSkipNext()
  }`,
    'MetadataInjectingPlayer 上一首/下一首拦截'
  )
);

patchFile('service/AudioMediaSessionCallback.kt', 'VLC-style notification buttons', (source) =>
  replaceStrict(
    source,
    `            // Remove track navigation commands
            .remove(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
            .remove(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .remove(Player.COMMAND_SEEK_TO_PREVIOUS)
            .remove(Player.COMMAND_SEEK_TO_NEXT)
            .build()`,
    `            // VLC-style notification buttons: expose standard previous/next commands.
            .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
            .add(Player.COMMAND_SEEK_TO_PREVIOUS)
            .add(Player.COMMAND_SEEK_TO_NEXT)
            .build()`,
    'AudioMediaSessionCallback 开放上一首/下一首命令'
  )
);

patchFile('service/AudioControlsService.kt', 'ACTION_SKIP_PREVIOUS', (source) => {
  let next = replaceStrict(
    source,
    `        ACTION_SEEK_FORWARD -> currentPlayerRef.seekTo(currentPlayerRef.currentPosition + SEEK_INTERVAL_MS)
        ACTION_SEEK_BACKWARD -> currentPlayerRef.seekTo(currentPlayerRef.currentPosition - SEEK_INTERVAL_MS)`,
    `        ACTION_SEEK_FORWARD -> currentPlayerRef.seekTo(currentPlayerRef.currentPosition + SEEK_INTERVAL_MS)
        ACTION_SEEK_BACKWARD -> currentPlayerRef.seekTo(currentPlayerRef.currentPosition - SEEK_INTERVAL_MS)
        ACTION_SKIP_PREVIOUS -> currentPlayer?.emitLockScreenCommand("previous")
        ACTION_SKIP_NEXT -> currentPlayer?.emitLockScreenCommand("next")`,
    'AudioControlsService 通知栏按钮动作处理'
  );

  next = replaceStrict(
    next,
    `        val sessionPlayer = MetadataInjectingPlayer(resolveSessionPlayer(player, options)).apply {
          updateMetadata(metadata)
        }`,
    `        val sessionPlayer = MetadataInjectingPlayer(
          resolveSessionPlayer(player, options),
          onSkipPrevious = { player.emitLockScreenCommand("previous") },
          onSkipNext = { player.emitLockScreenCommand("next") }
        ).apply {
          updateMetadata(metadata)
        }`,
    'AudioControlsService 上一首/下一首回调',
    true
  );

  const notificationStart = next.indexOf(BUILD_NOTIFICATION_START);
  const notificationEnd =
    notificationStart >= 0 ? next.indexOf(BUILD_NOTIFICATION_END, notificationStart) : -1;
  if (notificationStart < 0 || notificationEnd < 0) {
    throw new Error('[patch-expo-audio] AudioControlsService 未找到通知构建函数区间');
  }
  next =
    next.slice(0, notificationStart) +
    VLC_NOTIFICATION_CODE +
    next.slice(notificationEnd);

  next = replaceStrict(
    next,
    `    const val ACTION_SEEK_FORWARD = "expo.modules.audio.action.SEEK_FORWARD"
    const val ACTION_SEEK_BACKWARD = "expo.modules.audio.action.SEEK_BACKWARD"`,
    `    const val ACTION_SEEK_FORWARD = "expo.modules.audio.action.SEEK_FORWARD"
    const val ACTION_SEEK_BACKWARD = "expo.modules.audio.action.SEEK_BACKWARD"
    const val ACTION_SKIP_PREVIOUS = "expo.modules.audio.action.SKIP_PREVIOUS"
    const val ACTION_SKIP_NEXT = "expo.modules.audio.action.SKIP_NEXT"`,
    'AudioControlsService 通知动作常量'
  );

  return next;
});

patchFile(
  'service/AudioControlsService.kt',
  'this@AudioControlsService.buildContentIntent()?.let { setSessionActivity(it) }',
  (source) =>
    replaceStrict(
      source,
      `        val session = MediaSession.Builder(context, sessionPlayer)
          .setCallback(AudioMediaSessionCallback())
          .build()`,
      `        val session = MediaSession.Builder(context, sessionPlayer)
          .setCallback(AudioMediaSessionCallback())
          .apply {
            this@AudioControlsService.buildContentIntent()?.let { setSessionActivity(it) }
          }
          .build()`,
      'AudioControlsService 媒体会话点击打开 App',
      true
    )
);
