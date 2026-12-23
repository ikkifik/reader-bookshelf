package app.shelfreader.desktop

import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStream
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
  // File objects, no copying). Each file's folder and relative path, plus the
  // backup manifest if the folder is a Shelf Reader backup, reach JS through
  // `takeFolderPick`, in the same order.

  private companion object {
    const val BACKUP_MANIFEST = "shelf-reader-backup.json"
    const val EMPTY_PICK = "{\"files\":[]}"
  }

  @Volatile private var folderArmedAt = 0L
  @Volatile private var folderExts: Set<String> = emptySet()
  @Volatile private var folderResult = EMPTY_PICK
  private var folderRequestCode = -1
  private var webViewRef: WebView? = null

  override fun onWebViewCreate(webView: WebView) {
    webViewRef = webView
    // Runs before the first page load, so the bridge is there from the start.
    webView.addJavascriptInterface(ShelfBridge(), "ShelfAndroid")
  }

  inner class ShelfBridge {
    /** The next file chooser (within a few seconds) opens the folder picker instead. */
    @JavascriptInterface
    fun armFolderPick(extensions: String) {
      folderExts = extensions.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
      folderResult = EMPTY_PICK
      folderArmedAt = SystemClock.elapsedRealtime()
    }

    /** JSON `{files: [{name, folder, rel}], backup?}` for the last folder pick, files in selection order. */
    @JavascriptInterface
    fun takeFolderPick(): String {
      val r = folderResult
      folderResult = EMPTY_PICK
      return r
    }

    /** Ask for a destination folder and create `name` in it. Answers through
     *  `window.__shelfBackupReady(location | null)`. */
    @JavascriptInterface
    fun backupBegin(name: String) = runOnUiThread { beginBackup(name) }

    /** Create the file `rel` ("Category/book.pdf") in the backup folder; returns a handle or -1. */
    @JavascriptInterface
    fun backupOpen(rel: String): Int = openBackupFile(rel)

    /** Append base64 data to an open backup file. */
    @JavascriptInterface
    fun backupWrite(handle: Int, base64: String): Boolean = try {
      val out = synchronized(backupLock) { backupStreams[handle] }
      if (out == null) false else { out.write(Base64.decode(base64, Base64.DEFAULT)); true }
    } catch (e: Exception) { false }

    @JavascriptInterface
    fun backupClose(handle: Int): Boolean = try {
      synchronized(backupLock) { backupStreams.remove(handle) }?.close()
      true
    } catch (e: Exception) { false }

    @JavascriptInterface
    fun backupEnd() = endBackup()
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
      val scan = try { scanTree(tree, exts) } catch (e: Exception) { Scan(emptyList(), null) }
      runOnUiThread { deliverFolderPick(requestCode, scan) }
    }
  }

  @Suppress("DEPRECATION")
  private fun deliverFolderPick(requestCode: Int, scan: Scan) {
    val found = scan.files
    folderResult = JSONObject().apply {
      put("files", JSONArray().apply {
        for (f in found) put(JSONObject().put("name", f.name).put("folder", f.folder ?: JSONObject.NULL).put("rel", f.rel))
      })
      if (scan.backup != null) put("backup", scan.backup)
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

  private class FoundFile(val uri: Uri, val name: String, val folder: String?, val rel: String)
  private class Scan(val files: List<FoundFile>, val backup: String?)

  /** Every supported document under the picked folder (hidden entries skipped, max depth 6),
   *  tagged with the first-level subfolder it sits under, or with the picked folder's own
   *  name when it sits directly in it. Also reads a backup manifest at the top level. */
  private fun scanTree(tree: Uri, exts: Set<String>): Scan {
    val out = ArrayList<FoundFile>()
    var backup: String? = null
    val cols = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
    fun walk(docId: String, depth: Int, folder: String?, relDir: String) {
      if (depth > 6) return
      val entries = ArrayList<Triple<String, String, String?>>()
      contentResolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId), cols, null, null, null)
        ?.use { c -> while (c.moveToNext()) entries.add(Triple(c.getString(0), c.getString(1) ?: "", c.getString(2))) }
      entries.sortWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.second })
      for ((id, name, mime) in entries) {
        if (name.isEmpty() || name.startsWith(".")) continue
        val uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)
        if (mime == Document.MIME_TYPE_DIR) walk(id, depth + 1, folder ?: name, relDir + name + "/")
        else if (extOf(name) in exts) out.add(FoundFile(uri, name, folder, relDir + name))
        else if (depth == 0 && name.equals(BACKUP_MANIFEST, ignoreCase = true)) {
          backup = try { contentResolver.openInputStream(uri)?.use { it.bufferedReader().readText() } } catch (e: Exception) { null }
        }
      }
    }
    val rootId = DocumentsContract.getTreeDocumentId(tree)
    val rootName = queryName(DocumentsContract.buildDocumentUriUsingTree(tree, rootId))
    walk(rootId, 0, null, "")
    val files = if (rootName.isNullOrEmpty()) out else out.map { FoundFile(it.uri, it.name, it.folder ?: rootName, it.rel) }
    return Scan(files, backup)
  }

  private fun queryName(doc: Uri): String? =
    contentResolver.query(doc, arrayOf(Document.COLUMN_DISPLAY_NAME), null, null, null)
      ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }

  private fun extOf(name: String): String {
    val lower = name.lowercase()
    return if (lower.endsWith(".fb2.zip")) "fbz" else lower.substringAfterLast('.', "")
  }

  // ---------- Backups ----------
  //
  // The book bytes live in the webview's IndexedDB, so JS streams each file in
  // base64 chunks: backupOpen → backupWrite… → backupClose. Files and folders
  // are created with the Storage Access Framework inside the picked folder.

  private val backupLock = Any()
  private var backupRoot: Uri? = null
  private val backupDirs = HashMap<String, Uri>()
  private val backupStreams = HashMap<Int, OutputStream>()
  private var nextBackupHandle = 1

  private fun beginBackup(name: String) {
    try {
      launchActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)) { result ->
        val tree = result?.data?.data
        if (result?.resultCode != Activity.RESULT_OK || tree == null) {
          backupReady(null)
        } else {
          thread(name = "backup-begin") {
            val location = try { createBackupRoot(tree, name) } catch (e: Exception) { null }
            runOnUiThread { backupReady(location) }
          }
        }
      }
    } catch (e: Exception) {
      backupReady(null)
    }
  }

  /** Creates the backup folder (the provider renames it if the name is taken); returns "Parent/Name". */
  private fun createBackupRoot(tree: Uri, name: String): String? {
    val parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
    val root = DocumentsContract.createDocument(contentResolver, parent, Document.MIME_TYPE_DIR, name) ?: return null
    endBackup()
    synchronized(backupLock) { backupRoot = root }
    val created = queryName(root) ?: name
    return queryName(parent)?.let { "$it/$created" } ?: created
  }

  private fun backupReady(location: String?) {
    val arg = if (location == null) "null" else JSONObject.quote(location)
    webViewRef?.evaluateJavascript("window.__shelfBackupReady && window.__shelfBackupReady($arg)", null)
  }

  private fun openBackupFile(rel: String): Int {
    try {
      synchronized(backupLock) {
        val root = backupRoot ?: return -1
        val parts = rel.split('/').filter { it.isNotEmpty() }
        if (parts.isEmpty() || parts.any { it == "." || it == ".." }) return -1
        var dir = root
        var key = ""
        for (p in parts.dropLast(1)) {
          key += "/$p"
          dir = backupDirs[key]
            ?: (DocumentsContract.createDocument(contentResolver, dir, Document.MIME_TYPE_DIR, p) ?: return -1)
              .also { backupDirs[key] = it }
        }
        // octet-stream keeps the file name (and its extension) exactly as given.
        val doc = DocumentsContract.createDocument(contentResolver, dir, "application/octet-stream", parts.last()) ?: return -1
        val out = contentResolver.openOutputStream(doc) ?: return -1
        val h = nextBackupHandle++
        backupStreams[h] = out
        return h
      }
    } catch (e: Exception) {
      return -1
    }
  }

  private fun endBackup() {
    synchronized(backupLock) {
      for (s in backupStreams.values) try { s.close() } catch (e: Exception) {}
      backupStreams.clear()
      backupDirs.clear()
      backupRoot = null
    }
  }
}
