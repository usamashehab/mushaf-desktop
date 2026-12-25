package app.mushaf.android

import android.Manifest
import android.app.Activity
import android.content.res.Configuration
import android.graphics.Color
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.content.getSystemService
import app.tauri.PermissionState
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

private const val MICROPHONE = "microphone"

@InvokeArg
class KeepAwakeArgs {
  var on: Boolean = false
}

@InvokeArg
class ThemeArgs {
  /** The reader's theme: "auto" follows the phone's own. */
  var theme: String = "auto"
}

/** What only Kotlin can ask of Android for the app; called from src/android.rs. */
@TauriPlugin(permissions = [Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = MICROPHONE)])
class DevicePlugin(private val activity: Activity) : Plugin(activity) {
  private var theme = "auto"

  /** Other apps' music is silent while the reciter recites, and goes on after. */
  private val focus =
    AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
      .setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
          .build(),
      )
      .setOnAudioFocusChangeListener {}
      .build()

  /** Asks for the mic, the first time with the system's own dialog. */
  @Command
  fun askForMicrophone(invoke: Invoke) {
    if (getPermissionState(MICROPHONE) == PermissionState.GRANTED) {
      invoke.resolve()
    } else {
      requestPermissionForAlias(MICROPHONE, invoke, "microphoneAnswered")
    }
  }

  @PermissionCallback
  fun microphoneAnswered(invoke: Invoke) {
    if (getPermissionState(MICROPHONE) == PermissionState.GRANTED) {
      invoke.resolve()
    } else {
      invoke.reject("the microphone is not allowed: turn it on in Settings › Apps › مصحف › Permissions")
    }
  }

  /** Asks for the sound. */
  @Command
  fun openAudio(invoke: Invoke) {
    // Refused during a phone call; the mic is then the call's too, and opening it tells.
    activity.getSystemService<AudioManager>()?.requestAudioFocus(focus)
    invoke.resolve()
  }

  @Command
  fun closeAudio(invoke: Invoke) {
    activity.getSystemService<AudioManager>()?.abandonAudioFocusRequest(focus)
    invoke.resolve()
  }

  /** Keeps the screen from turning off, or lets it again. */
  @Command
  fun keepAwake(invoke: Invoke) {
    val on = invoke.parseArgs(KeepAwakeArgs::class.java).on
    activity.runOnUiThread {
      if (on) {
        activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      } else {
        activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }
    invoke.resolve()
  }

  /** The clock and buttons drawn over the page: light over a dark theme, dark over a light one. */
  @Command
  fun followTheme(invoke: Invoke) {
    theme = invoke.parseArgs(ThemeArgs::class.java).theme
    activity.runOnUiThread { styleBars(activity.resources.configuration) }
    invoke.resolve()
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    styleBars(newConfig)
  }

  private fun styleBars(configuration: Configuration) {
    val systemIsDark = configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    val isDark = theme == "night" || theme == "forest" || theme == "black" || (theme == "auto" && systemIsDark)
    val style =
      if (isDark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
    (activity as ComponentActivity).enableEdgeToEdge(style, style)
  }
}
