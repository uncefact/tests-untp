# tests-untp

A comprehensive suite of tools for implementing and demonstrating the [UN Transparency Protocol (UNTP)](https://untp.unece.org/) specification. The repository includes:

1. **[Reference Implementation](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/overview)**: A multi-tenant application for issuing, storing, and verifying UNTP-compliant verifiable credentials such as Digital Product Passports (DPPs), Digital Conformity Credentials (DCCs), and more.
2. **[Test Suites](https://uncefact.github.io/tests-untp/docs/next/test-suites)**: Technical interoperability, semantic interoperability, and graph validation testing.
3. **[Playground](https://uncefact.github.io/tests-untp/playground/docs/)**: A web application for validating UNTP credentials against the specification.
4. **[Documentation Site](https://uncefact.github.io/tests-untp/)**: Comprehensive resources covering setup, configuration, and usage.

## Quick Start

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) with Compose (latest version recommended)
- [Git](https://git-scm.com/downloads)

That is all the Docker Compose stack needs. Node.js and pnpm are only needed for [Local Development](#local-development).

### Start with Docker Compose

The fastest way to get everything running:

```bash
git clone https://github.com/uncefact/tests-untp.git
cd tests-untp
cp .env.example .env
docker compose up -d --build
```

This starts the Reference Implementation and all dependent services. The first build takes around 15 to 20 minutes. The stack is ready when `curl http://localhost:3003/api/health` returns `{"status":"healthy",...}`.

This builds the `next` branch. To build a release instead, run `git checkout reference-implementation-v<version>` before `docker compose up` (`git tag -l 'reference-implementation-v*'` lists them).

See the [Quick Start guide](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/quick-start) for full details, then [Your First Credential](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/first-credential) to issue and verify one.

### Resetting Services

To tear down all containers **and remove all data volumes** (databases, Keycloak realm data, etc.):

```bash
docker compose down -v
```

> **Warning**: The `-v` flag removes all named volumes. This deletes all database data and forces Keycloak to re-import its realm configuration on the next start. Only use this when you need a clean slate.

The identity resolver's object store keeps its data in `./minio_data` on the host, which `-v` does not remove. On Linux, including Docker Desktop with WSL2, those files belong to root, so remove them from a container:

```bash
docker run --rm -v "$PWD":/w alpine rm -rf /w/minio_data
```

To reset a specific service's data without affecting others, remove its volume individually. For example, to reset Keycloak so it re-imports the latest realm configuration:

```bash
docker compose down
docker volume rm tests-untp_keycloak-data
docker compose up -d --build
```

### Local Development

For development with hot reloading, stop the Reference Implementation container and run it locally instead.

> **Warning**: Running the Reference Implementation on the host needs a one-line Keycloak change first. The Compose config sets `KC_HOSTNAME` to `http://keycloak:8080` for the containerised RI, but the host process cannot resolve `keycloak:8080` and the issuer in Keycloak's tokens would not match, so API authentication fails. Before the steps below, change `KC_HOSTNAME` to `http://localhost:8080` in `docker-compose.yml` and recreate Keycloak with `docker compose up -d keycloak`. Revert it to `http://keycloak:8080` before running the Reference Implementation in Docker again.

Running locally needs Node.js >= 22.22.2 and pnpm 9.15.4, which Corepack manages. We recommend [Node Version Manager (NVM)](https://github.com/nvm-sh/nvm) for Node.js. From the repository root:

```bash
nvm install 22
nvm use 22
corepack enable
pnpm install
```

Then stop the containerised Reference Implementation and start it on the host:

```bash
docker compose stop ri ri-worker
pnpm build
pnpm start
```

The web process only places background jobs (a registered credential's verification, for one) on the queue; a second process runs them. Without it those records stay `pending`. In another terminal:

```bash
pnpm start:worker
```

The dependent services continue running in Docker while the Reference Implementation runs locally at [http://localhost:3003](http://localhost:3003). See [Authentication](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/authentication) for how to obtain an API token.

## Architecture

The Reference Implementation is an orchestration layer that delegates to several dependent services:

| Service | Purpose |
|---------|---------|
| **Verifiable Credential Service** | DID management, credential signing and verification |
| **Storage Service** | Credential and template storage |
| **Identity Resolver Service** | Links identifiers to associated credentials |
| **Identity Provider (Keycloak)** | Authentication and tenant resolution |
| **PostgreSQL** | Database for the Reference Implementation and VC service |

For a detailed overview of how these components connect, see [System Architecture](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/system-architecture) and [Service Architecture](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/services/service-architecture).

## Documentation

The documentation site is included in the Docker Compose stack at [http://localhost:3002](http://localhost:3002), or view the deployed version at [https://uncefact.github.io/tests-untp/](https://uncefact.github.io/tests-untp/).

The documentation container runs as uid 1000 and mounts `./documentation`, so on a native Linux Docker engine that directory must be writable by uid 1000. If an earlier version of the stack ran the documentation container as root, remove the root-owned build cache and recreate the container's dependency volume once:

```bash
sudo rm -rf documentation/.docusaurus
docker compose up -d --build -V documentation
```

Key pages:

- [Overview](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/overview) — what the Reference Implementation does and why
- [Quick Start](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/quick-start) — getting started with Docker Compose
- [System Architecture](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/system-architecture) — how the components connect
- [Authentication](https://uncefact.github.io/tests-untp/docs/next/reference-implementation/authentication) — browser sessions and service accounts
- [API Documentation](http://localhost:3003/api-docs) — interactive Swagger UI (requires running instance)

To run the documentation site outside Docker:

```bash
cd documentation
pnpm install --ignore-workspace
pnpm start
```

## Development

```bash
pnpm build                    # Full build (services + components + test-suite)
pnpm start                    # Start Reference Implementation dev server
pnpm start:worker             # Start the background worker beside it (settles pending verifications)
pnpm test                     # Run all tests
pnpm lint:check               # ESLint across packages
```

## Observability

The reference implementation is instrumented with OpenTelemetry. To run the local trace stack (Tempo + OTel agent + Grafana) alongside the app, use `docker compose --profile local-observability up -d --build`. See [`docs/observability.md`](docs/observability.md) for the full guide.

## End-to-End Testing

E2E tests use Cypress and support both local Docker Compose and deployed instances. Each app owns its own E2E suite:

- [`packages/reference-implementation/e2e/`](packages/reference-implementation/e2e/README.md) for the reference implementation.
- [`packages/untp-playground/e2e/`](packages/untp-playground/e2e/) for the playground.

See each suite's README for setup, local testing, deployed instance prerequisites, and tenant mode configuration.

## Release Management

See the [release management guide](RELEASE_MANAGEMENT_GUIDE.md) and [release guide](RELEASE_GUIDE.md).

## Contributions

See [CONTRIBUTING.md](CONTRIBUTING.md).
