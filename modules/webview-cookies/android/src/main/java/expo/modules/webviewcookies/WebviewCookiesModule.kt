package expo.modules.webviewcookies

import android.webkit.CookieManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WebviewCookiesModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WebviewCookies")

    // The Cookie header the WebView would send to this URL, httpOnly cookies included; null if there are none
    Function("get") { url: String ->
      CookieManager.getInstance().getCookie(url)
    }
  }
}
