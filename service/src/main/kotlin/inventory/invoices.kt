package inventory

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.stereotype.Service
import org.springframework.web.bind.annotation.*
import java.math.BigDecimal
import java.math.RoundingMode
import java.util.UUID

data class InvoiceLineInput(val product: UUID, val quantity: Int, val price: String, val tax: String)
data class InvoiceInput(
  val buyer: String, val identification: String, val payment: String, val lines: List<InvoiceLineInput>,
  val version: Int? = null
)

@Service
class Invoices(private val db: JdbcTemplate, private val products: Products, private val json: ObjectMapper) {
  private val projection = """data || jsonb_build_object('id', id, 'version', version, 'created', created, 'updated', updated)"""

  fun list() = db.query("select $projection from invoice_draft order by updated desc, id limit 100",
    { rs, _ -> json.readTree(rs.getString(1)) })

  fun get(id: UUID): JsonNode = db.query("select $projection from invoice_draft where id = ?",
    { rs, _ -> json.readTree(rs.getString(1)) }, id).firstOrNull() ?: missing("Invoice draft not found.")

  fun save(input: InvoiceInput, actor: UUID, existing: UUID? = null): JsonNode {
    val before = existing?.let(::get)
    val id = existing ?: UUID.randomUUID()
    val buyer = cleanText(input.buyer, "buyer", 120)
    val identification = cleanText(input.identification, "buyer identification", 20)
    if (!identification.matches(Regex("[A-Za-z0-9-]{3,20}"))) invalid("Enter a valid buyer identification.")
    val payment = cleanText(input.payment, "payment method", 80)
    if (input.lines.size !in 1..30 || input.lines.map { it.product }.toSet().size != input.lines.size)
      invalid("Use between 1 and 30 distinct products.")
    val lines = input.lines.map { item ->
      if (item.quantity !in 1..10000) invalid("Invalid invoice quantity.")
      val price = decimal(item.price, "price", BigDecimal("999999.99"))
      val tax = decimal(item.tax, "tax percentage", BigDecimal("100"))
      val previous = before?.path("lines")?.firstOrNull { it.path("product").asText() == item.product.toString() }
      val product = products.find(item.product)?.takeUnless { it.path("deleted").asBoolean() }
      if (previous == null && product == null) missing("An invoice product is unavailable.")
      val net = price.multiply(item.quantity.toBigDecimal()).setScale(2)
      val taxAmount = net.multiply(tax).movePointLeft(2).setScale(2, RoundingMode.HALF_UP)
      mapOf(
        "product" to item.product, "quantity" to item.quantity, "price" to price.toPlainString(),
        "tax" to tax.toPlainString(), "net" to net.toPlainString(), "taxAmount" to taxAmount.toPlainString(),
        "sku" to (previous ?: product!!).path("sku").asText(), "name" to (previous ?: product!!).path("name").asText()
      )
    }
    val net = lines.sumOf { BigDecimal(it.getValue("net").toString()) }
    val tax = lines.sumOf { BigDecimal(it.getValue("taxAmount").toString()) }
    val data = json.writeValueAsString(mapOf("buyer" to buyer, "identification" to identification, "payment" to payment,
      "lines" to lines, "net" to net.toPlainString(), "taxTotal" to tax.toPlainString(), "total" to (net + tax).toPlainString()))
    if (existing == null) {
      db.update("insert into invoice_draft(id, employee, updated_by, data) values (?, ?, ?, ?::jsonb)", id, actor, actor, data)
    } else {
      val version = input.version ?: invalid("Supply the draft version.")
      val count = db.update("""update invoice_draft set updated = now(), updated_by = ?, data = ?::jsonb,
        version = version + 1 where id = ? and version = ?""", actor, data, id, version)
      if (count == 0) conflict("This draft changed. Refresh before editing.")
    }
    return get(id)
  }

  private fun decimal(input: String, field: String, max: BigDecimal): BigDecimal {
    if (!input.matches(Regex("[0-9]{1,6}(\\.[0-9]{1,2})?"))) invalid("Invalid $field.")
    return input.toBigDecimal().takeIf { it <= max }?.setScale(2) ?: invalid("Invalid $field.")
  }
}

@RestController
@RequestMapping("/api/invoices")
class InvoiceApi(private val invoices: Invoices) {
  @GetMapping
  fun list() = invoices.list()

  @PostMapping
  fun create(@RequestBody input: InvoiceInput, @AuthenticationPrincipal login: EmployeeLogin) = invoices.save(input, login.id)

  @PatchMapping("/{id}")
  fun edit(@PathVariable id: UUID, @RequestBody input: InvoiceInput, @AuthenticationPrincipal login: EmployeeLogin) =
    invoices.save(input, login.id, id)

  @GetMapping("/{id}/pdf")
  fun pdf(@PathVariable id: UUID): ResponseEntity<ByteArray> {
    val draft = invoices.get(id)
    val lines = mutableListOf("DRAFT - NOT AN SRI AUTHORIZED DOCUMENT", "Reference: $id", "",
      "Buyer: ${draft.path("buyer").asText()}", "Identification: ${draft.path("identification").asText()}",
      "Payment: ${draft.path("payment").asText()}", "")
    draft.path("lines").forEach { item ->
      lines.add("${item.path("sku").asText()}  |  ${item.path("name").asText()}")
      lines.add("${item.path("quantity").asInt()} x USD ${item.path("price").asText()}  |  Tax ${item.path("tax").asText()}%")
    }
    lines.addAll(listOf("", "Subtotal USD ${draft.path("net").asText()}", "Tax USD ${draft.path("taxTotal").asText()}",
      "Total USD ${draft.path("total").asText()}"))
    return ResponseEntity.ok().contentType(MediaType.APPLICATION_PDF)
      .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=invoice-draft-$id.pdf")
      .header(HttpHeaders.CACHE_CONTROL, "no-store").body(textPdf("Sprint Invoice Draft", lines))
  }
}
