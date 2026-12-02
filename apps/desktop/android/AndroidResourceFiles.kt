package net.yonderbot.app

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract as Docs
import android.provider.DocumentsContract.Document as Doc
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest

private const val maxFileBytes = 32 * 1024

internal fun androidFiles(host: Context, tree: Uri, operation: String, args: JSONObject): JSONObject {
  val resolver = host.contentResolver
  val root = Docs.getTreeDocumentId(tree)
  fun document(id: String): Uri {
    val uri = Docs.buildDocumentUriUsingTree(tree, id)
    // A path outside the granted tree makes `isChildDocument` throw (FileNotFoundException wrapped
    // in IllegalArgumentException) rather than answer false; both mean the same refusal here.
    if (Build.VERSION.SDK_INT >= 29 && id != root) {
      val child = try {
        Docs.isChildDocument(resolver, Docs.buildDocumentUriUsingTree(tree, root), uri)
      } catch (_: IllegalArgumentException) {
        false
      } catch (_: SecurityException) {
        false
      }
      if (!child) denied()
    }
    return uri
  }
  return when (operation) {
    "android_files_list" -> {
      val id = args.optional("id", 1024) ?: root
      if (resolver.getType(document(id)) != Doc.MIME_TYPE_DIR) missing()
      resolver.page(operation, args, Docs.buildChildDocumentsUriUsingTree(tree, id),
        arrayOf(Doc.COLUMN_DOCUMENT_ID, Doc.COLUMN_DISPLAY_NAME, Doc.COLUMN_MIME_TYPE, Doc.COLUMN_SIZE),
        order = "${Doc.COLUMN_DISPLAY_NAME} ASC") {
        record("id" to it.string(0, 1024), "name" to it.string(1), "mimeType" to it.string(2, 128),
          "directory" to (it.getString(2) == Doc.MIME_TYPE_DIR), "size" to if (it.isNull(3)) null else it.getLong(3))
      }
    }
    "android_files_read", "android_files_update", "android_files_delete" -> {
      val id = args.string("id", 1024)
      val uri = document(id)
      val previous = readDoc(resolver, uri)
      val hash = sha256(previous)
      val text = try {
        Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
          .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(previous)).toString()
      } catch (_: java.nio.charset.CharacterCodingException) { throw AndroidResourceFailure("binary_file") }
      if ('\u0000' in text) throw AndroidResourceFailure("binary_file")
      if (operation.endsWith("_read")) return single(operation, "id" to id, "content" to text, "sha256" to hash)
      if (hash != args.string("expectedHash", 64)) throw AndroidResourceFailure("conflict")
      if (operation.endsWith("_delete")) {
        if (!Docs.deleteDocument(resolver, uri)) throw AndroidResourceFailure("operation_failed")
        return single(operation, "id" to id)
      }
      val next = args.string("content", maxFileBytes, true).toByteArray()
      // ponytail: SAF provides no atomic replace. Preserve the old bytes for best-effort recovery.
      try {
        writeDoc(resolver, uri, next)
      } catch (error: Exception) {
        runCatching { writeDoc(resolver, uri, previous) }
        throw error
      }
      single(operation, "id" to id, "sha256" to sha256(next))
    }
    "android_files_create" -> {
      val parent = document(args.optional("parentId", 1024) ?: root)
      val name = args.string("name", 200)
      require(name != "." && name != ".." && name.none { it == '/' || it == '\\' || it.isISOControl() })
      val bytes = args.string("content", maxFileBytes, true).toByteArray()
      val created = Docs.createDocument(resolver, parent, "text/plain", name) ?: unavailable()
      try {
        writeDoc(resolver, created, bytes)
      } catch (error: Exception) {
        runCatching { Docs.deleteDocument(resolver, created) }
        throw error
      }
      val displayName = resolver.query(created, arrayOf(Doc.COLUMN_DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.string(0) else null
      }
      single(operation, "id" to Docs.getDocumentId(created), "name" to displayName, "sha256" to sha256(bytes))
    }
    else -> unavailable()
  }
}

private fun readDoc(resolver: ContentResolver, uri: Uri): ByteArray {
  val type = resolver.getType(uri) ?: missing()
  if (type == Doc.MIME_TYPE_DIR) throw AndroidResourceFailure("unsupported_file")
  val bytes = resolver.openInputStream(uri)?.use { input ->
    val output = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(4096)
    while (true) {
      val count = input.read(buffer)
      if (count < 0) break
      if (output.size() + count > maxFileBytes) throw AndroidResourceFailure("too_large")
      output.write(buffer, 0, count)
    }
    output.toByteArray()
  } ?: unavailable()
  return bytes
}

private fun writeDoc(resolver: ContentResolver, uri: Uri, data: ByteArray) {
  resolver.openOutputStream(uri, "wt")?.use { it.write(data) } ?: unavailable()
}
private fun sha256(data: ByteArray) = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
