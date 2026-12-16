# Parser architecture

The API validates the file name, size and contents before storing encrypted bytes and assigning a revision. It starts the Python worker through a pipe outside the database transaction. The worker parses CSV with Python's standard library and text PDF with pypdf. The protocol returns a schema-validated structured result. The API stages the result in PostgreSQL only while its processing revision still matches.

Extraction has a deadline, an output cap, a constrained environment and worker resource limits where supported. CSV and PDF share the same normalised row schema. Staged rows record their account, source position, transaction fields and review decisions. Review and posting use the existing owner-scoped database transactions and financial engine. PostgreSQL constrains imports, staging rows and journal provenance to the same owner.
