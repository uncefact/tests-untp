---
sidebar_position: 2.2
title: Running Your Own Instance
---

# Running Your Own Instance

The [Quick Start](./quick-start) stack is built for one person on one machine. Its secrets are published in the repository, its issuer DID is shared by every copy of the stack, and its services answer on `localhost`. This page lists what has to change before an instance serves anyone else, whether that is a pilot with a supply chain partner or a production deployment. Each item links to the page that covers it in full.

Work through the list in order. The early items decide values the later ones use.

## Choose a Version

Run a release, not the `next` branch. Releases are git tags named `reference-implementation-v<version>`, and each is published as a container image:

```
ghcr.io/uncefact/tests-untp/reference-implementation:<version>
```

The [Version Mapping](../version-mapping) page names the current release and the versions of the dependent services it was tested with. Run the web process (`ri`) and the worker (`ri-worker`) from the same image, and upgrade them together by following the [migration guide](../migration-guides) for each release you cross.

The `docker-compose.yml` in the repository is a working example of how the containers fit together, not a production template. Use it as a reference for each service's settings, and deploy with whatever your platform uses. [Container Users and Writable Paths](./operations/container-users) lists the user each container runs as, for rootless Docker and Kubernetes.

## Replace Every Published Secret

Each of these is set to a value anyone can read in `.env.example`, `local.env`, or `docker-compose.yml`. Generate new values, keep them in your platform's secret store, and never commit them.

| Setting | Used by | What to do |
|---------|---------|------------|
| `DATA_ENCRYPTION_KEY` | `ri`, `ri-worker` | Generate with `openssl rand -hex 32`, one per environment, shared by every process in it. It encrypts credential decryption keys and service credentials in the database, so losing it loses them. Read [Key Management and Recovery](./operations/key-management) before you set it. |
| `DEPLOYMENT_ENVIRONMENT` | `ri`, `ri-worker` | Set it to a name other than `local`, such as `production`. The Reference Implementation then [refuses to start](./operations/startup#encryption-key-validation) with the placeholder encryption key. |
| `AUTH_SECRET` | `ri` | Generate with `openssl rand -base64 32`. It encrypts browser sessions. |
| `RI_POSTGRES_PASSWORD` | `ri-db`, `ri`, `ri-worker` | The Reference Implementation's database password. See [Database](./operations/database). |
| `POSTGRES_PASSWORD` and `DATABASE_PASSWORD` | `db`, VCkit (`local.env`) | VCkit's database password, `postgres` in the example stack. |
| `SYSTEM_VC_API_KEY`, `SYSTEM_STORAGE_API_KEY`, `SYSTEM_IDR_API_KEY` | `ri`, `ri-worker` | `test123` in the example stack. Each must match the API key configured on that service: `API_KEY` in VCkit's `local.env`, and `API_KEY` on the storage service and the identity resolver. |
| `AUTH_OIDC_CLIENT_SECRET` and the service account's client secret | `ri`, your identity provider | `changeme` in the example Keycloak realm. Set them in your identity provider, as the next section describes. |
| Object store and Keycloak admin credentials | `identity-resolver-service-object-store`, `keycloak` | `minioadmin` and `changeme` in the example stack. |

## Connect a Real Identity Provider

The bundled Keycloak imports a realm with a fixed admin user, client secrets, and a service account, and runs in development mode. Use an identity provider you operate, configured as [IDP Requirements](./authentication/idp-requirements) describes for Keycloak or Zitadel, and point `AUTH_OIDC_ISSUER`, `AUTH_OIDC_CLIENT_ID`, `AUTH_OIDC_CLIENT_SECRET`, and `AUTH_OIDC_SERVICE_ACCOUNT_AUDIENCE` at it.

Choose a [tenant mode](./authentication/tenant-modes). The default, open mode, gives a new tenant to anyone who can sign in to your identity provider. Closed mode assigns tenants from a group claim your identity provider controls, which suits an instance shared by several organisations.

## Issuer DID {#issuer-did}

The seed creates a system default DID from `SYSTEM_DID`, which every tenant can issue with. In the example stack this is `did:web:uncefact.github.io:project-vckit:test-and-development`, a development DID that every copy of the stack signs with, so a credential it issues says nothing about who issued it.

Set `SYSTEM_DID` to a `did:web` on a domain you control, create it in your VC service, and host its DID document where the identifier resolves, as [Hosting the DID Document](./api/dids#hosting-the-did-document-didweb) describes. Tenants can also create or import their own DIDs through the [DIDs API](./api/dids). [Startup](./operations/startup#what-gets-seeded) describes how the seed records the default DID.

## Give Every Service a Public Address

Credentials and published links carry the addresses of the services that store and check them, so verifiers outside your network must be able to reach those services. In the example stack every one of them is `localhost`.

| Setting | Service | What it sets |
|---------|---------|--------------|
| `RI_APP_URL` | `ri`, `ri-worker` | The Reference Implementation's public base URL. It is the base of the [Verify Page](./verify-page) link on published credentials and the sign-out redirect. Both processes refuse to start without it. |
| `DEFAULT_HUMAN_VERIFICATION_URL`, `DEFAULT_MACHINE_VERIFICATION_URL` | `ri` | The verification links registered with the identity resolver. |
| `PROTOCOL`, `DOMAIN`, `PORT` | storage service | The address the storage service puts in the URIs it returns. Those URIs go into credentials and published links, and verifiers fetch them. |
| `API_DOMAIN` | VCkit (`local.env`) | The address VCkit puts in the status list URLs inside every credential it signs. Verifiers fetch these to check revocation. |
| `RESOLVER_DOMAIN` | identity resolver | The resolver's public address. |
| `SYSTEM_VC_BASE_URL`, `SYSTEM_STORAGE_BASE_URL`, `SYSTEM_IDR_BASE_URL` | `ri`, `ri-worker` | Where the Reference Implementation reaches each service. These can be internal addresses. |

Each service's own settings are covered on its page under [Services](./services/service-architecture).

## Serve It Over HTTPS

Put every public service behind HTTPS. The [verification API](./api/credentials#verify-a-credential) carries a credential's decryption key in its request body, and browser sessions carry their cookies, so plain HTTP exposes both.

Behind a reverse proxy that terminates TLS, set `AUTH_TRUST_HOST=true` so that sign-in trusts the forwarded host, and make sure `RI_APP_URL` is the `https://` address users see.

## Turn Off Development Settings

- `FETCH_ALLOW_PRIVATE_URLS` is `true` in `.env.example` so that the example stack can fetch credentials from `localhost`. It relaxes the server-side request forgery protection, so remove it or set it to `false`. See [Shared credential-fetch settings](./api/credentials#shared-credential-fetch-settings).
- Leave out the `documentation`, `untp-playground`, and observability services unless you mean to run them, and do not expose database or object store ports.

## Load Your Own Seed Data

The example stack has no registrars or identifier schemes unless you mount a seed manifest. Write one for the registrars, identifier schemes, data models, and render templates your users need, as [Custom Seed](./operations/custom-seed) describes, starting from `examples/seed` in the repository if it helps. The seed registers the namespaces of the schemes it creates with the system identity resolver. A tenant that creates its own registrars and schemes through the API must register their namespaces with the resolver itself before it can publish, as [IDR Publishing](./api/credentials#stage-8-idr-publishing-optional) explains.

## Run the Worker

The worker runs the background jobs the web process enqueues: settling verifications of registered credentials and issuing batches. Without it they stay pending. Run it from the same image with the same database and encryption key, and start it after the web process has migrated the database. See [Worker](./operations/worker).

## Back Up the Right Things Together

A working instance holds state in four places, and restoring one without the others can leave credentials that cannot be read or checked:

- **The Reference Implementation's database**, which holds the library, with each credential's decryption key encrypted under `DATA_ENCRYPTION_KEY`. Record which key each backup pairs with, as [Backups pair with the key](./operations/key-management#backups-pair-with-the-key) explains.
- **VCkit's database**, which holds your DIDs' signing keys and the status lists.
- **The storage service's files**, which are the stored credentials themselves.
- **The identity resolver's object store**, which holds the published links.

## Watch It Run

- [Logging](./operations/logging) covers what is logged and how to redact more.
- [Observability](./operations/observability) covers OpenTelemetry traces and where to send them.
- `GET /api/health` answers without authentication, for load balancer and uptime checks.

## Before You Go Live

Run through [Your First Credential](./first-credential) against the new instance, using your own issuer DID, then verify the credential from a machine outside your network. If it verifies there, the public addresses, HTTPS, and DID hosting are all in place.
