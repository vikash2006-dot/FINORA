# Document retention

The API stores source bytes encrypted with AES-256-GCM in the database. Source bytes expire after 24 hours and the API runs a purge check on startup and every 30 seconds. Posting, cancelling and manually deleting the document also remove the retained ciphertext. Cancellation removes staged rows. The owner export includes import metadata and staged rows. The raw document and passwords are excluded. Account deletion cascades to import records and staged rows. Database backup retention follows the deployment's database policy.
