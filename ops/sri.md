# Ecuador electronic invoicing

The production integration requires the issuer's authorized RUC, establishment and point-of-issue configuration, and a valid electronic signing certificate. Confirm the issuer can use the SRI certification environment first. Keep the certificate and its passphrase in environment-protected storage. Enter credentials directly in the deployment's secret manager.

Use the official invoice schema and validate the XML before signing. The issuance flow creates a draft, allocates a unique sequence, signs the XML with the issuer's certificate, sends it to the certification environment, and retrieves the authorization. Persist the access key, authorization result and authorized XML. The RIDE PDF must represent the authorized XML. Credit notes and rejected documents need explicit workflows.

The integration needs the store's fiscal setup and a test case with an agreed product tax category, price, payment method and customer identification data. The current application generates inventory reports and internal invoice drafts with a review PDF. Drafts use application UUIDs. The signing and SRI certification steps are pending. Production issuance requires a successful end-to-end certification test with the issuer's own credentials.

For an immediate separate invoicing option, consult the official [Facturador SRI](https://facturadorsri.sri.gob.ec/portal-facturadorsri-internet/publico/faq.html) and the [SRI technical resources](https://www.sri.gob.ec/web/intersri/facturacion-electronica) and [current specification](https://www.sri.gob.ec/o/sri-portlet-biblioteca-alfresco-internet/descargar/f8d9bb36-5632-4f96-b463-b9265b55338c/FICHA%20TE%CC%81CNICA%20COMPROBANTES%20ELECTRO%CC%81NICOS%20ESQUEMA%20OFFLINE%20Versio%CC%81n%202.34.pdf).
