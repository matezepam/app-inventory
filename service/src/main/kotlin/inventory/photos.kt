package inventory

import com.drew.imaging.jpeg.JpegMetadataReader
import com.drew.metadata.exif.ExifIFD0Directory
import com.drew.metadata.exif.ExifReader
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.web.bind.annotation.*
import org.springframework.web.multipart.MultipartFile
import org.springframework.web.server.ResponseStatusException
import java.awt.Color
import java.awt.RenderingHints
import java.awt.geom.AffineTransform
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Semaphore
import javax.imageio.IIOImage
import javax.imageio.ImageIO
import javax.imageio.ImageWriteParam
import javax.imageio.stream.MemoryCacheImageInputStream
import javax.imageio.stream.MemoryCacheImageOutputStream
import kotlin.math.roundToInt

@RestController
@RequestMapping("/api/images")
class Photos(private val db: JdbcTemplate) {
  @PostMapping(consumes = [MediaType.MULTIPART_FORM_DATA_VALUE])
  fun upload(@RequestParam file: MultipartFile): Map<String, UUID> = PhotoEncoding.withSlot {
    val (source, orientation) = PhotoEncoding.decode(file.bytes)
    val gallery = PhotoEncoding.compress(source, orientation, 1600, 256 * 1024)
    val hash = MessageDigest.getInstance("SHA-256").digest(gallery)
    findByHash(hash)?.let { return@withSlot mapOf("id" to it) }
    val thumbnail = PhotoEncoding.compress(source, orientation, 320, 16 * 1024)
    val inserted = db.query("""
      insert into image(id, content, mime, thumbnail, content_hash)
      values (?, ?, 'image/jpeg', ?, ?) on conflict (content_hash) do nothing returning id
    """.trimIndent(), { rs, _ -> rs.getObject(1, UUID::class.java) }, UUID.randomUUID(), gallery, thumbnail, hash)
    mapOf("id" to (inserted.firstOrNull() ?: findByHash(hash) ?: error("Photo could not be saved.")))
  }

  private fun findByHash(hash: ByteArray): UUID? = db.query("select id from image where content_hash = ?",
    { rs, _ -> rs.getObject(1, UUID::class.java) }, hash).firstOrNull()

  @GetMapping("/{id}")
  fun image(@PathVariable id: String, @RequestParam(required = false) size: String?): ResponseEntity<ByteArray> {
    if (size != null && size != "thumbnail") invalid("Unknown image size.")
    val columns = if (size == "thumbnail")
      "coalesce(thumbnail, content) as content, case when thumbnail is null then mime else 'image/jpeg' end as mime"
      else "content, mime"
    return db.query("select $columns from image where id = ?", { rs, _ ->
      ResponseEntity.ok().contentType(MediaType.parseMediaType(rs.getString("mime")))
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, no-store")
        .body(rs.getBytes("content"))
    }, uuid(id)).firstOrNull() ?: missing("Image not found.")
  }
}

internal object PhotoEncoding {
  private val uploadSlots = Semaphore(2)

  fun <T> withSlot(action: () -> T): T {
    if (!uploadSlots.tryAcquire()) throw ResponseStatusException(
      HttpStatus.TOO_MANY_REQUESTS, "Image uploads are busy. Try again in a moment."
    )
    try {
      return action()
    } finally {
      uploadSlots.release()
    }
  }

  fun decode(bytes: ByteArray): Pair<BufferedImage, Int> {
    MemoryCacheImageInputStream(bytes.inputStream()).use { input ->
      val readers = ImageIO.getImageReaders(input)
      if (!readers.hasNext()) invalid("Use a PNG or JPEG image.")
      val reader = readers.next()
      try {
        reader.setInput(input, true, true)
        val format = reader.formatName.lowercase()
        if (format !in setOf("png", "jpeg", "jpg")) invalid("Use a PNG or JPEG image.")
        if (reader.getWidth(0) !in 1..4000 || reader.getHeight(0) !in 1..4000)
          invalid("Image dimensions exceed 4000 pixels.")
        return reader.read(0) to if (format == "png") 1 else jpegOrientation(bytes)
      } catch (_: IOException) {
        invalid("Invalid image.")
      } finally {
        reader.dispose()
      }
    }
  }

  private fun jpegOrientation(bytes: ByteArray): Int = runCatching {
    JpegMetadataReader.readMetadata(bytes.inputStream(), listOf(ExifReader()))
      .getFirstDirectoryOfType(ExifIFD0Directory::class.java)
      ?.getInteger(ExifIFD0Directory.TAG_ORIENTATION)
  }.getOrNull()?.takeIf { it in 1..8 } ?: 1

  fun compress(source: BufferedImage, orientation: Int, maxEdge: Int, maxBytes: Int): ByteArray {
    var edge = minOf(maxEdge, maxOf(source.width, source.height))
    while (true) {
      val scaled = resize(source, orientation, edge)
      for (quality in listOf(0.84f, 0.72f, 0.60f, 0.50f)) {
        val bytes = jpeg(scaled, quality)
        if (bytes.size <= maxBytes) return bytes
      }
      if (edge == 1) error("Photo could not be optimized.")
      edge = maxOf(1, (edge * 0.75).toInt())
    }
  }

  private fun resize(source: BufferedImage, orientation: Int, edge: Int): BufferedImage {
    val width = source.width.toDouble()
    val height = source.height.toDouble()
    val rotated = orientation in 5..8
    val displayWidth = if (rotated) height else width
    val displayHeight = if (rotated) width else height
    val scale = edge / maxOf(width, height)
    val output = BufferedImage(maxOf(1, (displayWidth * scale).roundToInt()),
      maxOf(1, (displayHeight * scale).roundToInt()), BufferedImage.TYPE_INT_RGB)
    val transform = when (orientation) {
      2 -> AffineTransform(-1.0, 0.0, 0.0, 1.0, width, 0.0)
      3 -> AffineTransform(-1.0, 0.0, 0.0, -1.0, width, height)
      4 -> AffineTransform(1.0, 0.0, 0.0, -1.0, 0.0, height)
      5 -> AffineTransform(0.0, 1.0, 1.0, 0.0, 0.0, 0.0)
      6 -> AffineTransform(0.0, 1.0, -1.0, 0.0, height, 0.0)
      7 -> AffineTransform(0.0, -1.0, -1.0, 0.0, height, width)
      8 -> AffineTransform(0.0, -1.0, 1.0, 0.0, 0.0, width)
      else -> AffineTransform()
    }
    val graphics = output.createGraphics()
    try {
      graphics.color = Color.WHITE
      graphics.fillRect(0, 0, output.width, output.height)
      graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC)
      graphics.scale(output.width / displayWidth, output.height / displayHeight)
      graphics.drawImage(source, transform, null)
    } finally {
      graphics.dispose()
    }
    return output
  }

  private fun jpeg(image: BufferedImage, quality: Float): ByteArray {
    val output = ByteArrayOutputStream()
    val writer = ImageIO.getImageWritersByFormatName("jpeg").next()
    try {
      MemoryCacheImageOutputStream(output).use { stream ->
        writer.output = stream
        val settings = writer.defaultWriteParam.apply {
          compressionMode = ImageWriteParam.MODE_EXPLICIT
          compressionQuality = quality
        }
        writer.write(null, IIOImage(image, null, null), settings)
      }
      return output.toByteArray()
    } finally {
      writer.dispose()
    }
  }
}
