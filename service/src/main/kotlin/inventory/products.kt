package inventory

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import org.springframework.http.HttpStatus
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Service
import org.springframework.transaction.support.TransactionTemplate
import org.springframework.web.server.ResponseStatusException
import java.text.Normalizer
import java.util.Locale
import java.util.UUID

fun invalid(message: String): Nothing = throw ResponseStatusException(HttpStatus.BAD_REQUEST, message)
fun forbidden(message: String): Nothing = throw ResponseStatusException(HttpStatus.FORBIDDEN, message)
fun missing(message: String): Nothing = throw ResponseStatusException(HttpStatus.NOT_FOUND, message)
fun conflict(message: String): Nothing = throw ResponseStatusException(HttpStatus.CONFLICT, message)

@Service
class Products(
  private val db: JdbcTemplate,
  private val json: ObjectMapper,
  private val transaction: TransactionTemplate,
  private val audit: Audit,
  private val sales: Sales
) {
  private fun rows(sql: String, vararg values: Any?): List<JsonNode> =
    db.query(sql, { rs, _ -> json.readTree(rs.getString(1)) }, *values)

  private val projection = """data || jsonb_build_object(
    'id', id, 'version', version, 'created', created, 'deleted', deleted,
    'images', coalesce(data->'images', jsonb_strip_nulls(jsonb_build_object('front', data->'image'))))"""

  fun find(id: UUID, lock: Boolean = false): JsonNode? =
    rows("select $projection from product where id = ?" + if (lock) " for update" else "", id).firstOrNull()

  fun list(filters: Map<String, String>): Map<String, Any> {
    val page = number(filters["page"], 1, 1, 100000)
    val limit = number(filters["limit"], 8, 1, 100)
    val (where, args, order) = selection(filters)
    val total = db.queryForObject("select count(*) from product where $where", Long::class.java, *args) ?: 0L
    val items = rows("""
      select $projection from product
      join (
        select id as selected_id from product where $where order by $order, id limit ? offset ?
      ) selected on selected.selected_id = product.id
      order by $order, id
    """.trimIndent(), *args, limit, (page - 1) * limit)
    return mapOf("items" to items, "total" to total, "page" to page, "limit" to limit)
  }

  fun report(filters: Map<String, String>): List<JsonNode> {
    val (where, args, order) = selection(filters)
    val items = rows("select $projection from product where $where order by $order, id limit 2001", *args)
    if (items.size > 2000) invalid("Narrow the filters to export up to 2,000 products.")
    return items
  }

  private fun selection(filters: Map<String, String>): Triple<String, Array<Any>, String> {
    val clauses = mutableListOf("not deleted")
    val args = mutableListOf<Any>()
    for (key in listOf("category", "color", "priority", "status")) {
      filters[key]?.trim()?.takeIf { it.isNotEmpty() }?.let {
        val expression = if (key == "category" || key == "color")
          "replace(lower(data->>'$key'), ' ', '-')" else "lower(data->>'$key')"
        clauses.add("$expression = replace(lower(?), ' ', '-')")
        args.add(it)
      }
    }
    filters["q"]?.trim()?.takeIf { it.isNotEmpty() }?.let {
      val literal = Normalizer.normalize(it, Normalizer.Form.NFKC).take(200)
        .replace("!", "!!").replace("%", "!%").replace("_", "!_")
      clauses.add("product_search(data, id) like lower(?) escape '!'")
      args.add("%$literal%")
    }
    if (filters["new"] == "true") clauses.add("created >= now() - interval '7 days'")
    val order = when (filters["sort"] ?: "recent") {
      "recent" -> "created desc"
      "oldest" -> "created asc"
      "name" -> "lower(data->>'name')"
      "stock" -> "(data->>'stock')::integer"
      else -> invalid("Unknown sort order.")
    }
    return Triple(clauses.joinToString(" and "), args.toTypedArray(), order)
  }

  fun summary(): Map<String, Any> = db.queryForMap("""
    select count(*) as products, coalesce(sum((data->>'stock')::integer), 0) as units,
      count(*) filter (where (data->>'stock')::integer <= 5) as low,
      count(*) filter (where data->>'status' = 'in-transit') as transit
    from product where not deleted
  """.trimIndent())

  private fun clean(data: JsonNode): JsonNode {
    fun field(key: String, max: Int = 80): String {
      return cleanText(data.path(key).takeIf { it.isTextual }?.asText(), key, max)
    }
    val stock = data.path("stock")
    if (!stock.isIntegralNumber || !stock.canConvertToInt() || stock.asInt() !in 0..1000000) invalid("Invalid quantity.")
    val priority = field("priority")
    val status = field("status")
    if (priority !in listOf("low", "medium", "high")) invalid("Invalid priority.")
    if (status !in listOf("pending", "in-transit", "received")) invalid("Invalid status.")
    val extra = data.path("attributes")
    if (!extra.isMissingNode && (!extra.isObject || extra.toString().length > 4000)) invalid("Invalid attributes.")
    val attributes = if (extra.isObject) cleanAttributes(extra) else json.createObjectNode()
    val sku = field("sku", 50).uppercase(Locale.ROOT).replace(" ", "")
    if (!sku.matches(Regex("[A-Z0-9][A-Z0-9._-]{0,49}"))) invalid("Use Latin A–Z, digits, periods, underscores, or hyphens in the SKU.")
    val images = productImages(data)
    val note = data.path("observations")
    val observations = if (note.isMissingNode || note.isNull || note.isTextual && note.asText().isEmpty()) ""
      else cleanText(note.takeIf { it.isTextual }?.asText(), "observations", 1000)
    return json.valueToTree(mapOf(
      "name" to field("name", 120), "sku" to sku,
      "category" to field("category"), "color" to field("color"), "size" to field("size", 30),
      "observations" to observations, "stock" to stock.asInt(), "priority" to priority, "status" to status,
      "images" to images, "image" to images["front"], "attributes" to attributes
    ))
  }

  private fun cleanAttributes(value: JsonNode, depth: Int = 0): JsonNode {
    if (depth > 8) invalid("Attributes are nested too deeply.")
    return when {
      value.isObject -> json.createObjectNode().also { result ->
        for ((raw, child) in value.properties()) {
          val key = cleanText(raw, "attribute name", 80)
          if (result.has(key)) invalid("Duplicate attribute name.")
          result.set<JsonNode>(key, cleanAttributes(child, depth + 1))
        }
      }
      value.isArray -> json.createArrayNode().also { result ->
        value.forEach { result.add(cleanAttributes(it, depth + 1)) }
      }
      value.isTextual -> json.nodeFactory.textNode(cleanText(value.asText(), "attribute value", 1000))
      else -> value
    }
  }

  private fun checkDuplicate(id: UUID, data: JsonNode) {
    val exists = db.queryForObject("""
      select exists(
        select 1 from product where not deleted and id <> ? and (
          normalize(data->>'sku', NFKC) = ? or (
            lower(normalize(data->>'name', NFKC)) = lower(?) and
            lower(normalize(data->>'category', NFKC)) = lower(?) and
            lower(normalize(data->>'color', NFKC)) = lower(?) and
            lower(normalize(data->>'size', NFKC)) = lower(?)
          )
        )
      )
    """.trimIndent(), Boolean::class.java, id, data.path("sku").asText(), data.path("name").asText(),
      data.path("category").asText(), data.path("color").asText(), data.path("size").asText())
    if (exists == true) conflict("The SKU or product variant already exists.")
  }

  private fun productImages(data: JsonNode): Map<String, String> {
    val gallery = data.path("images")
    val slots = setOf("front", "back", "detail", "on-model")
    if (!gallery.isMissingNode && (!gallery.isObject || gallery.fieldNames().asSequence().any { it !in slots }))
      invalid("Use the Front, Back, Detail, and On model image slots.")
    val sources = if (gallery.isObject) slots.map { it to gallery.path(it) }
      else listOf("front" to data.path("image")).filterNot { (_, value) -> value.isTextual && value.asText().isBlank() }
    val images = sources.filterNot { (_, value) -> value.isNull || value.isMissingNode }.associate { (slot, value) ->
      if (!value.isTextual) invalid("Invalid image.")
      val id = runCatching { UUID.fromString(value.asText()) }.getOrElse { invalid("Invalid image.") }
      if (id.toString() != value.asText().lowercase(Locale.ROOT)) invalid("Invalid image.")
      if (db.queryForObject("select count(*) from image where id = ?", Long::class.java, id) == 0L)
        missing("Image not found.")
      slot to id.toString()
    }
    if (images.values.toSet().size != images.size) invalid("Use a different image for each view.")
    return images
  }

  fun preview(request: JsonNode, employee: Employee): Map<String, Any?> {
    val action = request.path("action").asText()
    var before: JsonNode? = null
    var after: JsonNode? = null
    val id = when (action) {
      "create" -> {
        after = clean(request.path("data"))
        UUID.randomUUID()
      }
      "edit", "delete" -> {
        val product = uuid(request.path("id").asText())
        before = find(product)?.takeUnless { it.path("deleted").asBoolean() } ?: missing("Product not found.")
        if (!request.path("version").isIntegralNumber || before.path("version").asInt() != request.path("version").asInt())
          conflict("This product changed. Refresh the page.")
        if (action == "edit") after = clean(request.path("data"))
        product
      }
      "revert" -> {
        val eventId = uuid(request.path("event").asText())
        if (employee.role != "admin" && sales.tracks(eventId)) forbidden("Only an administrator can reverse an approved sale.")
        val event = audit.get(eventId)
        val product = uuid(event.path("product").asText())
        before = find(product) ?: missing("Product not found.")
        if (before.path("version").asInt() != event.path("version").asInt())
          conflict("Only the latest change to a product can be reverted.")
        after = event.path("before").takeUnless { it.isNull || it.isMissingNode || it.path("deleted").asBoolean() }?.let(::clean)
        product
      }
      else -> invalid("Unknown operation.")
    }
    requireApproval(before, after, employee)
    val token = UUID.randomUUID()
    val operation = mapOf("action" to action, "product" to id, "before" to before, "after" to after)
    val stored = if (action == "revert") operation + ("reverts" to uuid(request.path("event").asText())) else operation
    db.update("insert into review(id, operation, employee) values (?, ?::jsonb, ?)",
      token, json.writeValueAsString(stored), employee.id)
    return operation + ("token" to token)
  }

  fun confirm(token: UUID, employee: Employee): JsonNode = transaction.execute {
    val review = rows("""select jsonb_build_object('operation', operation, 'result', result) from review
      where id = ? and employee = ? and (expires > now() or result is not null) for update""", token, employee.id).firstOrNull()
      ?: missing("Review expired or was not found.")
    val result = review.path("result")
    if (!result.isNull) return@execute result
    val operation = review.path("operation")
    val id = uuid(operation.path("product").asText())
    val expected = operation.path("before")
    val current = find(id, true)
    if (current?.path("version")?.asInt() != expected.takeUnless { it.isNull }?.path("version")?.asInt())
      conflict("This product changed after review.")
    val after = operation.path("after")
    requireApproval(current, after.takeUnless { it.isNull }, employee)
    if (!after.isNull) checkDuplicate(id, after)
    val version = (current?.path("version")?.asInt() ?: 0) + 1
    if (current == null) {
      db.update("insert into product(id, version, data) values (?, ?, ?::jsonb)", id, version, after.toString())
    } else {
      val data = if (after.isNull) current.deepCopy<com.fasterxml.jackson.databind.node.ObjectNode>().also {
        it.remove(listOf("id", "version", "created", "deleted"))
      } else after
      db.update("update product set version = ?, deleted = ?, data = ?::jsonb where id = ?",
        version, after.isNull, data.toString(), id)
    }
    val saved = find(id) ?: error("Saved product could not be loaded")
    val event = mapOf("id" to token, "product" to id, "version" to version,
      "action" to operation.path("action").asText(), "before" to current, "after" to saved,
      "actor" to mapOf("id" to employee.id, "name" to employee.name, "username" to employee.username))
    db.update("insert into outbox(id, event) values (?, ?::jsonb)", token, json.writeValueAsString(event))
    operation.path("reverts").takeIf { it.isTextual }?.let {
      val previous = uuid(it.asText())
      if (employee.role != "admin" && sales.tracks(previous)) forbidden("Only an administrator can reverse an approved sale.")
      sales.reverse(previous, token)
    }
    db.update("update review set result = ?::jsonb where id = ?", saved.toString(), token)
    saved
  } ?: error("Missing transaction result")
  private fun requireApproval(before: JsonNode?, after: JsonNode?, employee: Employee) {
    if (employee.role == "admin" || before == null || before.path("deleted").asBoolean()) return
    if (after == null || after.path("stock").asInt() < before.path("stock").asInt())
      forbidden("An administrator must approve product removal or stock reduction. Open the product and request approval.")
  }

}

fun uuid(value: String): UUID = runCatching { UUID.fromString(value) }.getOrElse { invalid("Invalid identifier.") }

fun number(value: String?, default: Int, min: Int, max: Int): Int =
  if (value == null) default else value.toIntOrNull()?.takeIf { it in min..max } ?: invalid("Invalid pagination.")

private val textSpaces = Regex("[\\p{Z}\\s]+")

private val textPunctuation = setOf(
  Character.CONNECTOR_PUNCTUATION.toInt(), Character.DASH_PUNCTUATION.toInt(),
  Character.START_PUNCTUATION.toInt(), Character.END_PUNCTUATION.toInt(),
  Character.INITIAL_QUOTE_PUNCTUATION.toInt(), Character.FINAL_QUOTE_PUNCTUATION.toInt(),
  Character.OTHER_PUNCTUATION.toInt(), Character.MATH_SYMBOL.toInt(),
  Character.CURRENCY_SYMBOL.toInt()
)

fun cleanText(value: String?, field: String, max: Int): String {
  val text = textSpaces.replace(Normalizer.normalize(value.orEmpty(), Normalizer.Form.NFKC), " ").trim()
  if (text.isEmpty() || text.length > max) invalid("Invalid field: $field")
  val unsupported = text.codePoints().anyMatch { code ->
    when {
      code == ' '.code || code == '°'.code || code in '0'.code..'9'.code -> false
      Character.isLetter(code) -> Character.UnicodeScript.of(code) != Character.UnicodeScript.LATIN
      else -> Character.getType(code) !in textPunctuation
    }
  }
  if (unsupported) invalid("Use Latin letters and standard digits in $field. Accents and ñ are allowed.")
  return text
}
