package inventory

import com.fasterxml.jackson.databind.JsonNode
import org.springframework.dao.DataAccessException
import org.springframework.dao.DuplicateKeyException
import org.springframework.http.ResponseEntity
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.*
import org.springframework.web.multipart.MaxUploadSizeExceededException
import org.springframework.web.server.ResponseStatusException
import java.time.Instant

@RestController
@RequestMapping("/api")
class Api(private val products: Products, private val audit: Audit, private val accounts: Accounts) {
  @GetMapping("/health")
  fun health() = mapOf("status" to "ok")

  @GetMapping("/products")
  fun list(@RequestParam filters: Map<String, String>) = products.list(filters)

  @GetMapping("/summary")
  fun summary() = products.summary()

  @GetMapping("/products/{id}")
  fun product(@PathVariable id: String) = products.find(uuid(id))
    ?.takeUnless { it.path("deleted").asBoolean() } ?: missing("Product not found.")

  @GetMapping("/audit")
  fun audit(@RequestParam filters: Map<String, String>) =
    audit.list(number(filters["page"], 1, 1, 100000), number(filters["limit"], 8, 1, 100), filters["user"])

  @PostMapping("/review")
  fun review(@RequestBody request: JsonNode, @AuthenticationPrincipal login: EmployeeLogin) =
    products.preview(request, employee(login))

  @PostMapping("/confirm/{token}")
  fun confirm(@PathVariable token: String, @AuthenticationPrincipal login: EmployeeLogin) =
    products.confirm(uuid(token), employee(login))

  private fun employee(login: EmployeeLogin) = accounts.current(login)
    ?: throw ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Session expired.")
}

@RestControllerAdvice
class Errors {
  private fun response(status: Int, message: String) =
    ResponseEntity.status(status).body(mapOf("status" to status, "message" to message, "timestamp" to Instant.now()))

  @ExceptionHandler(ResponseStatusException::class)
  fun status(error: ResponseStatusException) = response(error.statusCode.value(), error.reason ?: "Invalid request.")

  @ExceptionHandler(DuplicateKeyException::class)
  fun duplicate(error: DuplicateKeyException) = response(409,
    when {
      error.mostSpecificCause.message.orEmpty().contains("employee_username_key") -> "That username already exists."
      error.mostSpecificCause.message.orEmpty().contains("sale_product_reference") -> "That sale reference already exists for this product."
      error.mostSpecificCause.message.orEmpty().contains("open_product_approval") -> "This product already has an open request of this type."
      else -> "The SKU or product variant already exists."
    })

  @ExceptionHandler(MaxUploadSizeExceededException::class)
  fun size() = response(413, "Image exceeds 4 MB.")

  @ExceptionHandler(DataAccessException::class)
  fun database() = response(503, "Database unavailable. Try again.")

  @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException::class,
    org.springframework.web.bind.MissingServletRequestParameterException::class,
    org.springframework.web.multipart.support.MissingServletRequestPartException::class)
  fun malformed() = response(400, "Check the request fields.")
}
