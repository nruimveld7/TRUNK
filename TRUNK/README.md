# TRUNK application

This is the application directory corresponding to ELM's `ELM/` directory. Deployment Compose files, environment files, nginx configuration, and lifecycle scripts live one directory above.

Use the vendored Yarn 4.10.3 and the copied SvelteKit/TypeScript/SQL Server foundation. Run `../scripts/StartDev.sh` or `../scripts/StartProd.sh` from this directory, or see the [deployment runbook](../README.md).

The shared application shell hosts the instance-scoped portal catalog. See [portal architecture and verification](../docs/portal.md). Entra registration and email notifications remain deferred. The authoritative foundation schema is `db/schema.sql`; ELM business tables are not included.
