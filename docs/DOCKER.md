# Docker operations

Use the [installer and operations guide](SELF_HOSTING.md). The public deployment uses one Core, one Web server, PostgreSQL, Redis, S3-compatible storage and Caddy. Only Caddy publishes ports. The optional archive helper runs only for backup and restore. Use `./yapbuddy start`, `./yapbuddy stop` and `./yapbuddy status` from the repository root. If an edge port is occupied, identify and stop the conflicting service before retrying. Inspect `./yapbuddy logs` locally and redact secrets and account details before sharing output.
