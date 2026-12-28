package net.yonderbot.app

import android.graphics.Matrix
import android.media.ExifInterface
import java.io.InputStream

// Only for raw BitmapFactory pixels. ImageDecoder applies the transform itself.
internal fun bitmapOrientation(open: () -> InputStream?): Matrix {
  val orientation = try {
    open()?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
  } catch (_: Exception) {
    null
  }
  return Matrix().apply {
    when (orientation) {
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> setScale(-1f, 1f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> setScale(1f, -1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> setRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_90 -> setRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_270 -> setRotate(270f)
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        setRotate(90f)
        postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        setRotate(270f)
        postScale(-1f, 1f)
      }
    }
  }
}
