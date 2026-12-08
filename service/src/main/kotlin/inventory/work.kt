package inventory

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.stereotype.Service
import org.springframework.transaction.support.TransactionTemplate
import org.springframework.web.bind.annotation.*
import java.util.UUID

data class CommentInput(val body: String)
data class WorkInput(
  val kind: String,
  val title: String,
  val assignee: UUID? = null,
  val product: UUID? = null,
  val quantity: Int? = null
)
data class WorkAction(val action: String)

@Service
class Work(
  private val db: JdbcTemplate,
  private val products: Products,
  private val transaction: TransactionTemplate,
  private val json: ObjectMapper,
  private val sales: Sales
) {
  fun comments(product: UUID) = db.queryForList("""
    select c.id, c.body, c.author, e.name, c.created, c.updated
    from product_comment c join employee e on e.id = c.author
    where c.product = ? order by c.created desc, c.id limit 200
  """.trimIndent(), product)

  fun comment(product: UUID, author: UUID, text: String) {
    products.find(product)?.takeUnless { it.path("deleted").asBoolean() } ?: missing("Product not found.")
    db.update("insert into product_comment(id, product, author, body) values (?, ?, ?, ?)",
      UUID.randomUUID(), product, author, cleanText(text, "comment", 1500))
  }

  fun editComment(product: UUID, id: UUID, author: UUID, text: String) {
    val count = db.update("""
      update product_comment set body = ?, updated = now() where product = ? and id = ? and author = ?
    """.trimIndent(), cleanText(text, "comment", 1500), product, id, author)
    if (count == 0) missing("Comment not found or owned by another employee.")
  }

  fun list(employee: Employee) = db.queryForList("""
    select w.id, w.kind, w.title, w.status, w.product, w.assignee, w.requester, w.quantity,
      w.created, w.decided, w.seen, w.requester_seen as requesterseen, r.name as requestedby, a.name as assignedto,
      p.data->>'name' as productname
    from work_item w join employee r on r.id = w.requester
      left join employee a on a.id = w.assignee left join product p on p.id = w.product
    where w.assignee = ? or w.requester = ? or (? and w.kind <> 'task')
    order by (w.status = 'open') desc, w.created desc, w.id limit 200
  """.trimIndent(), employee.id, employee.id, employee.role == "admin")

  fun create(input: WorkInput, employee: Employee) {
    if (input.kind !in setOf("task", "remove", "stock-out", "sale")) invalid("Unknown work type.")
    val title = cleanText(input.title, "description", 240)
    val product = input.product?.let {
      products.find(it)?.takeUnless { item -> item.path("deleted").asBoolean() } ?: missing("Product not found.")
    }
    val assignee = if (input.kind == "task") {
      val id = input.assignee ?: invalid("Choose an employee.")
      if (db.queryForObject("select count(*) from employee where id = ? and active", Long::class.java, id) == 0L)
        invalid("Choose an active employee.")
      id
    } else {
      if (product == null) invalid("Choose a product.")
      null
    }
    val quantity = if (input.kind in setOf("stock-out", "sale")) {
      input.quantity?.takeIf { it in 1..product!!.path("stock").asInt() } ?: invalid("Quantity exceeds available stock.")
    } else null
    db.update("""insert into work_item(id, product, requester, assignee, kind, title, product_version, quantity)
      values (?, ?, ?, ?, ?, ?, ?, ?)""", UUID.randomUUID(), input.product, employee.id,
      assignee, input.kind, title, product?.path("version")?.asInt(), quantity)
  }

  fun update(id: UUID, input: WorkAction, employee: Employee) {
    transaction.executeWithoutResult {
      val row = db.queryForList("select * from work_item where id = ? for update", id)
        .firstOrNull() ?: missing("Work item not found.")
      val task = row["kind"] == "task"
      if (input.action == "read") {
        if (row["assignee"] == employee.id) db.update("update work_item set seen = true where id = ?", id)
        else if (row["requester"] == employee.id && row["status"] != "open")
          db.update("update work_item set requester_seen = true where id = ?", id)
        else forbidden("This notification belongs to another employee.")
        return@executeWithoutResult
      }
      if (task && row["assignee"] != employee.id || !task && employee.role != "admin")
        forbidden("You cannot decide this work item.")
      if (row["status"] != "open") conflict("This work item has already been decided.")
      val status = when {
        task && input.action == "complete" -> "done"
        !task && input.action == "reject" -> "rejected"
        !task && input.action == "approve" -> {
          approve(row, employee)
          "done"
        }
        else -> invalid("Unknown work action.")
      }
      db.update("update work_item set status = ?, decided = now(), decided_by = ?, seen = true where id = ?", status, employee.id, id)
    }
  }

  private fun approve(row: Map<String, Any>, employee: Employee) {
    val id = row["product"] as UUID
    val product = products.find(id, true)?.takeUnless { it.path("deleted").asBoolean() }
      ?: conflict("This product is already archived.")
    val version = product.path("version").asInt()
    val sale = row["kind"] == "sale"
    if (!sale && version != row["product_version"]) conflict("The product changed after this request. Reject it and ask for a new request.")
    val remove = row["kind"] == "remove"
    val request = json.createObjectNode().put("id", id.toString()).put("version", version)
      .put("action", if (remove) "delete" else "edit")
    if (!remove) {
      val updated = product.deepCopy<com.fasterxml.jackson.databind.node.ObjectNode>()
      val remaining = product.path("stock").asInt() - row["quantity"] as Int
      if (remaining < 0) conflict("There is not enough stock to approve this request.")
      updated.put("stock", remaining)
      request.set<JsonNode>("data", updated)
    }
    val token = products.preview(request, employee).getValue("token") as UUID
    products.confirm(token, employee)
    if (sale) sales.record(row["id"] as UUID, id, row["quantity"] as Int, token)
  }
}

@RestController
@RequestMapping("/api")
class WorkApi(private val work: Work, private val accounts: Accounts) {
  @GetMapping("/team")
  fun team(@RequestParam filters: Map<String, String>) = accounts.directory(filters)

  @GetMapping("/work")
  fun list(@AuthenticationPrincipal login: EmployeeLogin) = work.list(employee(login))

  @PostMapping("/work")
  fun create(@RequestBody input: WorkInput, @AuthenticationPrincipal login: EmployeeLogin) = work.create(input, employee(login))

  @PatchMapping("/work/{id}")
  fun update(@PathVariable id: UUID, @RequestBody input: WorkAction, @AuthenticationPrincipal login: EmployeeLogin) =
    work.update(id, input, employee(login))

  @GetMapping("/products/{id}/comments")
  fun comments(@PathVariable id: UUID) = work.comments(id)

  @PostMapping("/products/{id}/comments")
  fun comment(@PathVariable id: UUID, @RequestBody input: CommentInput, @AuthenticationPrincipal login: EmployeeLogin) =
    work.comment(id, login.id, input.body)

  @PatchMapping("/products/{id}/comments/{comment}")
  fun editComment(@PathVariable id: UUID, @PathVariable comment: UUID, @RequestBody input: CommentInput,
    @AuthenticationPrincipal login: EmployeeLogin) = work.editComment(id, comment, login.id, input.body)

  private fun employee(login: EmployeeLogin) = accounts.current(login) ?: forbidden("Session expired.")
}
