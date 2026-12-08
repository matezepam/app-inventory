package inventory

import com.fasterxml.jackson.databind.JsonNode
import org.apache.pdfbox.pdmodel.PDDocument
import org.apache.pdfbox.pdmodel.PDPage
import org.apache.pdfbox.pdmodel.PDPageContentStream
import org.apache.pdfbox.pdmodel.font.PDType1Font
import org.apache.pdfbox.pdmodel.font.Standard14Fonts
import org.apache.poi.xssf.usermodel.XSSFWorkbook
import org.springframework.http.ContentDisposition
import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.io.ByteArrayOutputStream
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@RestController
class Reports(private val products: Products) {
  private val fields = listOf("id", "sku", "name", "category", "color", "size", "stock", "priority", "status", "created", "observations")
  private val titles = listOf("ID", "SKU", "Product", "Category", "Color", "Size", "Stock", "Priority", "Delivery", "Created (UTC-5)", "Observations")
  private val zone = ZoneId.of("America/Guayaquil")
  private val dates = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")

  @GetMapping("/api/export")
  fun export(@RequestParam filters: Map<String, String>): ResponseEntity<ByteArray> {
    val format = filters["format"]
    val contentType = when (format) {
      "pdf" -> MediaType.APPLICATION_PDF
      "xlsx" -> MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      else -> invalid("Choose PDF or XLSX.")
    }
    val data = products.report(filters)
    val content = if (format == "pdf") pdf(data) else excel(data)
    return ResponseEntity.ok().contentType(contentType)
      .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename("inventory.$format").build().toString())
      .header(HttpHeaders.CACHE_CONTROL, "no-store").body(content)
  }

  private fun columns(product: JsonNode) = fields.map { field ->
    val text = product.path(field).asText("")
    if (field == "created") OffsetDateTime.parse(text).atZoneSameInstant(zone).format(dates) else text
  }

  private fun excel(data: List<JsonNode>): ByteArray = XSSFWorkbook().use { workbook ->
    val sheet = workbook.createSheet("Inventory")
    val header = sheet.createRow(0)
    val bold = workbook.createFont().apply { this.bold = true }
    val headerStyle = workbook.createCellStyle().apply { setFont(bold) }
    titles.forEachIndexed { index, title ->
      header.createCell(index).apply {
        cellStyle = headerStyle
        setCellValue(title)
      }
    }
    data.forEachIndexed { rowIndex, product ->
      val row = sheet.createRow(rowIndex + 1)
      columns(product).forEachIndexed { index, value ->
        val cell = row.createCell(index)
        if (fields[index] == "stock") cell.setCellValue(product.path("stock").asDouble())
        else cell.setCellValue(value)
      }
    }
    listOf(39, 21, 34, 19, 18, 12, 9, 14, 15, 22, 50).forEachIndexed { i, width -> sheet.setColumnWidth(i, width * 256) }
    sheet.createFreezePane(0, 1)
    sheet.setAutoFilter(org.apache.poi.ss.util.CellRangeAddress(0, data.size, 0, fields.lastIndex))
    ByteArrayOutputStream().also(workbook::write).toByteArray()
  }

  private fun pdf(data: List<JsonNode>): ByteArray {
    val lines = data.flatMap { product ->
      val value = columns(product)
      listOf(
        "${value[2]}  |  SKU ${value[1]}", "ID ${value[0]}",
        "${value[3]}  |  ${value[4]}  |  Size ${value[5]}  |  Stock ${value[6]}  |  ${value[7]}  |  ${value[8]}",
        "Created: ${value[9]} (UTC-5)"
      ).plus(value[10].takeIf(String::isNotEmpty)?.let { listOf("Observations: $it") }.orEmpty()).plus("")
    }.ifEmpty { listOf("No products match these filters.") }
    return textPdf("Sprint", lines)
  }
}

fun textPdf(title: String, text: List<String>): ByteArray = PDDocument().use { document ->
  val font = PDType1Font(Standard14Fonts.FontName.HELVETICA)
  val heading = PDType1Font(Standard14Fonts.FontName.HELVETICA_BOLD)
  val lines = text.flatMap { line ->
    val printable = line.map { letter ->
      if (letter.code in 32..126 || letter.code in 160..255 && letter.code != 173) letter else '?'
    }.joinToString("")
    wrapPdfLine(printable, font)
  }
  lines.chunked(48).forEachIndexed { index, pageLines ->
    val page = PDPage()
    document.addPage(page)
    PDPageContentStream(document, page).use { stream ->
      stream.beginText()
      stream.setFont(heading, 18f)
      stream.newLineAtOffset(42f, 740f)
      stream.showText("$title  |  Page ${index + 1}")
      stream.setFont(font, 9f)
      stream.setLeading(13f)
      stream.newLineAtOffset(0f, -29f)
      pageLines.forEach { line ->
        stream.showText(line)
        stream.newLine()
      }
      stream.endText()
    }
  }
  ByteArrayOutputStream().also(document::save).toByteArray()
}

private fun wrapPdfLine(text: String, font: PDType1Font): List<String> {
  val result = mutableListOf<String>()
  var line = ""
  for (word in text.split(' ')) {
    val candidate = if (line.isEmpty()) word else "$line $word"
    if (font.getStringWidth(candidate) <= 57_000) {
      line = candidate
    } else {
      if (line.isNotEmpty()) result.add(line)
      val chunks = word.chunked(55)
      result.addAll(chunks.dropLast(1))
      line = chunks.lastOrNull().orEmpty()
    }
  }
  return result + line
}
