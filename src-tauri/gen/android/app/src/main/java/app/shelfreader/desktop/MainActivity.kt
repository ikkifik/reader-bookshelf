package app.shelfreader.desktop

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import kotlin.concurrent.thread

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Android draws apps edge to edge (always on Android 15+). Keep the web UI
    // clear of the status bar, navigation bar, camera cutout and keyboard.
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  // ---------- Folder import ----------
  //
  // The webview ignores <input webkitdirectory>, and the generated
  // RustWebChromeClient can't be replaced. So `pickFolder` in src/lib/platform.ts
  // arms a folder pick through the `ShelfAndroid` bridge and then clicks a
  // plain multi-file input. The webview launches its file chooser through
  // startActivityForResult, where the armed launch is swapped for the system
  // folder picker. The picked folder is walked here, and its documents go back
  // to the webview as an ordinary multi-file selection (lazy, content://-backed
  // File objects, no copying). The first-level subfolder of each file is passed
  // to JS through `takeFolderPick`, in the same order.

  @Volatile private var folderArmedAt = 0L
  @Volatile private var folderExts: Set<String> = emptySet()
  @Volatile private var folderResult = "[]"
  private var folderRequestCode = -1

  override fun onWebViewCreate(webView: WebView) {
    // Runs before the first page load, so the bridge is there from the start.
    webView.addJavascriptInterface(FolderPickBridge(), "ShelfAndroid")
  }

  inner class FolderPickBridge {
    /** The next file chooser (within a few seconds) opens the folder picker instead. */
    @JavascriptInterface
    fun armFolderPick(extensions: String) {
      folderExts = extensions.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
      folderResult = "[]"
      folderArmedAt = SystemClock.elapsedRealtime()
    }

    /** JSON `[{name, folder}]` for the files of the last folder pick, in selection order. */
    @JavascriptInterface
    fun takeFolderPick(): String {
      val r = folderResult
      folderResult = "[]"
      return r
    }
  }

  @Deprecated("Deprecated in Java")
  @Suppress("DEPRECATION")
  override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
    val armed = folderArmedAt != 0L && SystemClock.elapsedRealtime() - folderArmedAt < 5000
    if (armed && intent.action == Intent.ACTION_GET_CONTENT) {
      folderArmedAt = 0L
      folderRequestCode = requestCode
      super.startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), requestCode, options)
      return
    }
    super.startActivityForResult(intent, requestCode, options)
  }

  @Deprecated("Deprecated in Java")
  @Suppress("DEPRECATION")
  override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != folderRequestCode) {
      super.onActivityResult(requestCode, resultCode, data)
      return
    }
    folderRequestCode = -1
    val tree = data?.data
    if (resultCode != Activity.RESULT_OK || tree == null) {
      super.onActivityResult(requestCode, Activity.RESULT_CANCELED, null)
      return
    }
    val exts = folderExts
    // Large folders take a moment to list: keep it off the UI thread.
    thread(name = "folder-import") {
      val found = try { scanTree(tree, exts) } catch (e: Exception) { emptyList() }
      runOnUiThread { deliverFolderPick(requestCode, found) }
    }
  }

  @Suppress("DEPRECATION")
  private fun deliverFolderPick(requestCode: Int, found: List<FoundFile>) {
    folderResult = JSONArray().apply {
      for (f in found) put(JSONObject().put("name", f.name).put("folder", f.folder ?: JSONObject.NULL))
    }.toString()
    if (found.isEmpty()) {
      super.onActivityResult(requestCode, Activity.RESULT_CANCELED, null)
      return
    }
    // RustWebChromeClient reads multi-selections from clipData.
    val clip = ClipData.newRawUri(null, found[0].uri)
    for (i in 1 until found.size) clip.addItem(ClipData.Item(found[i].uri))
    super.onActivityResult(requestCode, Activity.RESULT_OK, Intent().apply { clipData = clip })
  }

  private class FoundFile(val uri: Uri, val name: String, val folder: String?)

  /** Every supported document under the picked folder (hidden entries skipped, max depth 6),
   *  tagged with the first-level subfolder it sits under, or with the picked folder's own
   *  name when it sits directly in it. */
  private fun scanTree(tree: Uri, exts: Set<String>): List<FoundFile> {
    val out = ArrayList<FoundFile>()
    val cols = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
    fun walk(docId: String, depth: Int, folder: String?) {
      if (depth > 6) return
      val entries = ArrayList<Triple<String, String, String?>>()
      contentResolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId), cols, null, null, null)
        ?.use { c -> while (c.moveToNext()) entries.add(Triple(c.getString(0), c.getString(1) ?: "", c.getString(2))) }
      entries.sortWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.second })
      for ((id, name, mime) in entries) {
        if (name.isEmpty() || name.startsWith(".")) continue
        if (mime == Document.MIME_TYPE_DIR) walk(id, depth + 1, folder ?: name)
        else if (extOf(name) in exts) out.add(FoundFile(DocumentsContract.buildDocumentUriUsingTree(tree, id), name, folder))
      }
    }
    val rootId = DocumentsContract.getTreeDocumentId(tree)
    val rootName = contentResolver.query(
      DocumentsContract.buildDocumentUriUsingTree(tree, rootId), arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null
    )?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    walk(rootId, 0, null)
    return if (rootName.isNullOrEmpty()) out else out.map { FoundFile(it.uri, it.name, it.folder ?: rootName) }
  }

  private fun extOf(name: String): String {
    val lower = name.lowercase()
    return if (lower.endsWith(".fb2.zip")) "fbz" else lower.substringAfterLast('.', "")
  }
}
