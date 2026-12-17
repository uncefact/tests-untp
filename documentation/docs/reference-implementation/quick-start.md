---
sidebar_position: 2
title: Quick Start
---

# Quick Start

This page walks through getting an instance of the Reference Implementation running using Docker Compose. By the end, you will have the Reference Implementation and all of its dependent services running locally.

:::tip[Read the documentation first]
Before diving in, we strongly recommend reading the [System Architecture](./system-architecture) and [Service Architecture](./services/service-architecture) pages. The Reference Implementation is a multi-component system with a federated identity provider, three external services, and a multi-tenant data model. Understanding how these pieces fit together will answer the vast majority of questions that come up during setup and operation — and will save significant time troubleshooting.
:::

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/) with Compose (latest version recommended)
- [Git](https://git-scm.com/downloads)

The Docker Compose stack builds and runs everything in containers, so you do not need Node.js or pnpm for this page. They are only needed to run the Reference Implementation outside Docker, as the repository README's Local Development section describes.

## Start the Stack

:::warning[Upgrading a checkout whose storage service ran as root]
The storage service now runs as uid 1000 rather than root, and keeps uploads in the `storage_service_data` Docker volume. A volume that an earlier version of the stack wrote to stays owned by root, and uploads fail until you change its owner once. Before you start the upgraded stack, stop the running stack with `docker compose down`. Do not add `-v`, which deletes the volume. Find the volume's full name with `docker volume ls`. Compose prefixes it with the project name, which defaults to the checkout's directory name, so a checkout in `tests-untp` has `tests-untp_storage_service_data`. A wrong volume name creates a new, empty volume and changes that one instead. Then change its owner:

```bash
docker run --rm -v tests-untp_storage_service_data:/data alpine chown -R 1000:1000 /data
```

A fresh checkout needs no step. [Container Users and Writable Paths](./operations/container-users) lists the user each service runs as, and covers rootless Docker and Kubernetes.
:::

Clone the repository and start all services:

```bash
git clone https://github.com/uncefact/tests-untp.git
cd tests-untp
cp .env.example .env
docker compose up -d --build
```

This starts the Reference Implementation along with all of its dependencies — the database, identity provider, verifiable credential service, storage service, and identity resolver service.

The first build takes a while, around 15 to 20 minutes on a laptop, because it builds the Reference Implementation, the Playground and the documentation site from source and pulls the other images. Later starts reuse the built images and skip that step.

On first start, the Reference Implementation automatically applies database migrations, converts existing rows to the formats the current version writes, and seeds system default records (the system tenant, data models, service instances, render templates, and more). Registrars and identifier schemes are not among them. They come from a seed manifest you mount at `/app/seed/custom`, so a stack started without one has no identifier schemes and cannot create an identifier until you supply some. See [Startup](./operations/startup) for the full details of what happens during this process, and [Custom Seed](./operations/custom-seed) for supplying your own manifest.

The repository ships an example manifest in `examples/seed`, with GS1, ABR, ASIC, NLIS and PIC registrars and their identifier schemes. To load it, create a `docker-compose.override.yml` next to `docker-compose.yml`, which Compose reads automatically:

```yaml
services:
  ri:
    volumes:
      - ./examples/seed:/app/seed/custom:ro
```

Then recreate the container with `docker compose up -d ri`.

### Use a released version

The commands above build the `next` branch, which changes as work is merged, so two people following this page a week apart can get different code. To build a release instead, check out its tag before starting the stack, for example:

```bash
git checkout reference-implementation-v0.7.3
cp .env.example .env
docker compose up -d --build
```

Release tags are named `reference-implementation-v<version>`, and `git tag -l 'reference-implementation-v*'` lists them. The [Version Mapping](../version-mapping) page names the current release and the documentation version that matches it, which you can pick from the site's version selector. Each release is also published as a container image, `ghcr.io/uncefact/tests-untp/reference-implementation:<version>`, which a deployment can run in place of building the image.

## Check the Stack Is Up

The Reference Implementation is ready when its health check answers:

```bash
curl http://localhost:3003/api/health
```

It returns `{"status":"healthy",...}` once migrations and the seed have finished, which takes a few minutes on a first start. `docker compose ps` shows the state of every service.

If `docker compose up` exits with `dependency failed to start: container ... is unhealthy`, a service took longer to start than its health check allows, and Compose did not start the services that depend on it. Run `docker compose up -d` again; it starts the rest once the slow service is healthy.

On the first start, the worker (`ri-worker`) can log `Worker boot failed: The database has not applied migration ... run the web container's migrations first` and restart once. This is expected. The worker checks that the database has every migration it needs but never applies them itself, so it waits for the `ri` container to finish migrating and starts cleanly on its next attempt. It needs attention only if it keeps restarting after `ri` is healthy.

## Access the API

The web UI is currently under active development. The primary interface is the REST API.

All API endpoints require a Bearer token except [`POST /api/v1/credentials/verify`](./api/credentials#verify-a-credential), which is public. The Docker Compose configuration includes a pre-configured service account. See [Authentication](./authentication#obtaining-a-token) for how to obtain a token.

Interactive API documentation (Swagger UI) is available at [http://localhost:3003/api-docs](http://localhost:3003/api-docs) — it lists every endpoint with request/response schemas and lets you try requests directly from the browser.

## What's Running

The Docker Compose stack starts the following services. Each is an independent component — see [System Architecture](./system-architecture) for how they connect.

| Service | Container | URL | Description |
|---------|-----------|-----|-------------|
| Reference Implementation | `ri` | `http://localhost:3003` | REST API (and web UI, when available) |
| Reference Implementation Worker | `ri-worker` | none (serves nothing) | Runs the background jobs the web process enqueues, such as verifying a registered credential; the same image as `ri` with a different entrypoint |
| Keycloak | `keycloak` | `http://localhost:8080` | Federated identity provider — handles authentication and issues tokens |
| VCKit | `vckit-api` | `http://localhost:3332` | Verifiable credential service — signs and verifies credentials, manages DIDs |
| VCKit Database | `db` | `localhost:5432` | PostgreSQL database for VCKit (key material, DIDs, credential metadata) |
| Storage Service | `storage-service` | `http://localhost:3334` | Stores credentials, render templates, and other binary data |
| Identity Resolver | `identity-resolver-service` | `http://localhost:3000` | Resolves identifiers to linked resources such as credentials |
| Object Store | `identity-resolver-service-object-store` | `http://localhost:9000` | MinIO instance used by the identity resolver for persistent storage |
| Reference Implementation Database | `ri-db` | `localhost:5433` | PostgreSQL database for the Reference Implementation |

## Stop the Stack

```bash
docker compose down
```

To remove all data and start fresh, remove the named volumes and the object store's data. The object store keeps its data in `./minio_data` on the host, which `docker compose down -v` does not remove. On Linux, including Docker Desktop with WSL2, those files belong to root and a plain `rm -rf ./minio_data` fails with `Permission denied`, so the commands below remove them from a container, which needs no sudo.

:::warning
The `-v` flag removes all named volumes. This deletes all database data and forces Keycloak to re-import its realm configuration on the next start. Only use this when you need a clean slate.
:::

```bash
docker compose down -v
docker run --rm -v "$PWD":/w alpine rm -rf /w/minio_data
```

An older checkout whose Compose file uses the `quay.io/minio/minio` image cannot read object store data that the current image has written. To go back to such a checkout, restore a copy of `./minio_data` taken before you upgraded, or remove the directory as above.

To reset a specific service's data without affecting others, remove its volume individually. For example, to reset Keycloak so it re-imports the latest realm configuration:

```bash
docker compose down
docker volume rm tests-untp_keycloak-data
docker compose up -d --build
```

## Next Steps

- [Your First Credential](./first-credential) — issue, read back, and verify a credential against this stack
- [Running Your Own Instance](./running-your-own-instance) — what to change before the stack serves anyone but you
- [System Architecture](./system-architecture) — understand how the components connect
- [Authentication](./authentication) — how users and service accounts authenticate
- [Service Architecture](./services/service-architecture) — how the Reference Implementation communicates with external services
