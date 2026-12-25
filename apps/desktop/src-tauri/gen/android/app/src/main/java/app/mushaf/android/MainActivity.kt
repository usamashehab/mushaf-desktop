package app.mushaf.android

import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  /** What the clock, the buttons and a camera hole cover: top, right, bottom, left, in CSS pixels. */
  @Volatile private var covered = "0,0,0,0"

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  /**
   * Tells the page what is covered, now and at each change (`followInsets` in
   * platform-tauri.ts): older web views leave the clock and the buttons out of
   * `env(safe-area-inset-*)`.
   */
  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(Insets(), "MushafInsets")
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val density = resources.displayMetrics.density
      covered = listOf(bars.top, bars.right, bars.bottom, bars.left).joinToString(",") { "${it / density}" }
      webView.evaluateJavascript("window.dispatchEvent(new Event('mushaf-insets'))", null)
      ViewCompat.onApplyWindowInsets(view, insets)
    }
  }

  inner class Insets {
    @JavascriptInterface fun covered() = covered
  }
}
