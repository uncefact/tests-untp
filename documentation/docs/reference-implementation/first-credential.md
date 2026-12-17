---
sidebar_position: 2.1
title: Your First Credential
---

# Your First Credential

This page takes the stack from the [Quick Start](./quick-start) to a signed, stored, and verified Digital Product Passport, using only the REST API. An optional last step publishes it to the identity resolver, so that resolving the product's identifier leads to the credential.

Each step is a `curl` command you can paste into a terminal in the repository root. They use [jq](https://jqlang.org/download/) to build request bodies and pick fields out of responses, and keep the values they need in shell variables, so run them in one terminal session.

## Before You Start

The stack must be running and healthy:

```bash
curl http://localhost:3003/api/health
```

This returns `{"status":"healthy",...}`. If it does not, see [Check the Stack Is Up](./quick-start#check-the-stack-is-up).

## 1. Get a Token

Every endpoint below, except verification, needs a Bearer token. The Docker Compose stack includes a service account, `ri-service-account`, whose token you get from Keycloak (see [Authentication](./authentication#obtaining-a-token)):

```bash
TOKEN=$(curl -s -X POST http://localhost:8080/realms/ri-local/protocol/openid-connect/token \
  -d "grant_type=client_credentials" \
  -d "client_id=ri-service-account" \
  -d "client_secret=changeme" | jq -r .access_token)
```

The token expires after 5 minutes. When a later request answers `401`, run this command again.

The first request with a new service account provisions a tenant for it, in the stack's default [open mode](./authentication/tenant-modes#open-mode). Everything you create below belongs to that tenant.

## 2. Pick a Data Model

A credential is issued against a data model: a credential type at a version. List the ones the stack has:

```bash
curl -s "http://localhost:3003/api/v1/data-models?limit=100" \
  -H "Authorization: Bearer $TOKEN" | jq -r '.data[] | "\(.credentialType) \(.version)"'
```

The seed installs the UNTP credential types at versions `0.6.0`, `0.6.1`, and `0.7.0`. This page uses `DigitalProductPassport` at `0.7.0`. See [Data Models](./data-models) for what a data model holds and how to add your own.

## 3. Pick the Issuer DID

The credential's `issuer.id` must be a DID the Reference Implementation can sign with: one your tenant owns, or the system default DID that every tenant can use. A DID it does not hold is refused with `400 ISSUER_DID_NOT_REGISTERED`. Use the default DID:

```bash
DID=$(curl -s http://localhost:3003/api/v1/dids \
  -H "Authorization: Bearer $TOKEN" | jq -r '.data[] | select(.isDefault) | .did')
echo "$DID"
```

In the Docker Compose stack this is `did:web:uncefact.github.io:project-vckit:test-and-development`, a shared test DID that is fine for trying things out and wrong for anything else. [Running Your Own Instance](./running-your-own-instance#issuer-did) covers replacing it, and the [DIDs API](./api/dids) covers creating a DID for your tenant.

## 4. Issue the Credential

The payload must be a complete credential that conforms to the data model's schema. The repository has a working example for each UNTP 0.7.0 credential type in `packages/reference-implementation/src/templates/v0.7.0/<type>/example-data.json`, which the end-to-end tests issue too. This command takes the Digital Product Passport example and sets the issuer to your DID and the validity period to a year from now (the example's own dates are in the past):

```bash
jq --arg did "$DID" '{
  credentialType: "DigitalProductPassport",
  version: "0.7.0",
  credentialPayload: (
    .issuer.id = $did
    | .validFrom = (now | todate)
    | .validUntil = (now + 365 * 86400 | todate)
  )
}' packages/reference-implementation/src/templates/v0.7.0/digital_product_passport/example-data.json > issue.json

CREDENTIAL_ID=$(curl -s -X POST http://localhost:3003/api/v1/credentials \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d @issue.json | tee /dev/stderr | jq -r .credentialId)
```

A `201` response holds only the new record's id, `{"credentialId":"..."}`, and any advisory `warnings`. The Reference Implementation has signed the credential with the VC service, encrypted it, and stored it with the storage service.

The first credential issued after a fresh start can take up to a minute while the VC service creates its first status list. If that request answers `502` with `VC_STATUS_FAILED`, send it again.

[Issue a Credential](./api/credentials#issue-a-credential) lists every request field, and [The Issuance Pipeline](./api/credentials#the-issuance-pipeline) describes each check the request goes through and the errors it can return.

## 5. Read the Library Record

Every credential the Reference Implementation issues gets a library record, which holds what you need to find and verify it: where it is stored, its decryption key, and its digest.

```bash
curl -s http://localhost:3003/api/v1/library/$CREDENTIAL_ID \
  -H "Authorization: Bearer $TOKEN" | tee record.json | jq '{storageUri, decryptionKey, digestMultibase, verification: .verification.summary}'
```

`GET /api/v1/credentials/{id}` is retired and answers `ROUTE_RETIRED`; the [Library API](./api/library#retrieve-one-library-record) is where issued credentials are read.

## 6. Verify It

Verification is public: anyone holding the storage URI, the digest, and the key can verify the credential, without a token. Send the three values from the library record:

```bash
jq '{uri: .storageUri, digestMultibase, decryptionKey}' record.json \
  | curl -s -X POST http://localhost:3003/api/v1/credentials/verify \
      -H "Content-Type: application/json" -d @- \
  | jq '{verified, issuer: .decodedCredential.issuer.id, type: .decodedCredential.type}'
```

`"verified": true` means the Reference Implementation fetched the stored credential, decrypted it, matched its digest, and checked its signature with the VC service. [Verify a Credential](./api/credentials#verify-a-credential) lists the errors it can return.

The same check runs in a browser on the [Verify Page](./verify-page). This prints a link to it:

```bash
jq -r '"http://localhost:3003/verify?uri=\(.storageUri | @uri)&digestMultibase=\(.digestMultibase)&decryptionKey=\(.decryptionKey)"' record.json
```

## 7. Publish to the Identity Resolver (Optional)

Publishing registers links to the credential with the identity resolver under one of the product's identifiers, so that anyone resolving that identifier, for example by scanning a QR code on the product, reaches the credential. It needs three things the steps above did not set up:

- **An identifier scheme**, such as a GS1 GTIN, whose registrar's namespace the identity resolver knows. A stack started without a seed manifest has none. Load the example manifest as [the Quick Start describes](./quick-start#start-the-stack), which provides GS1, ABR, ASIC, NLIS and PIC schemes and registers their namespaces with the bundled resolver.
- **An identifier** under that scheme, belonging to your tenant.
- **A credential that names the identifier.** A 0.7.0 Digital Product Passport names its product by `credentialSubject.modelNumber`, so that must be the identifier's value.

With the example manifest loaded, find the GTIN scheme and create a GTIN for your tenant:

```bash
SCHEME_ID=$(curl -s "http://localhost:3003/api/v1/schemes?limit=100" \
  -H "Authorization: Bearer $TOKEN" | jq -r '.data[] | select(.name == "GS1 Global Trade Item Number") | .id')

curl -s -X POST http://localhost:3003/api/v1/identifiers \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"schemeId\": \"$SCHEME_ID\", \"value\": \"09359502000010\"}"
```

Then issue the credential again, with that GTIN as the model number and publishing turned on:

```bash
jq --arg did "$DID" '{
  credentialType: "DigitalProductPassport",
  version: "0.7.0",
  credentialPayload: (
    .issuer.id = $did
    | .validFrom = (now | todate)
    | .validUntil = (now + 365 * 86400 | todate)
    | .credentialSubject.modelNumber = "09359502000010"
  ),
  publishingOptions: { publish: true }
}' packages/reference-implementation/src/templates/v0.7.0/digital_product_passport/example-data.json > publish.json

curl -s -X POST http://localhost:3003/api/v1/credentials \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d @publish.json
```

A response with no `warnings` means the links were published. Resolve the GTIN through the identity resolver, which redirects to the Verify Page:

```bash
curl -s -o /dev/null -w '%{redirect_url}\n' http://localhost:3000/api/v4/gs1/01/09359502000010
```

The published link does not carry the decryption key, so the Verify Page asks for it. To see every link published for the GTIN, ask for the link set:

```bash
curl -s -H "Accept: application/linkset+json" \
  "http://localhost:3000/api/v4/gs1/01/09359502000010?linkType=all" | jq
```

When publishing cannot complete, the credential is still issued, and a warning such as `PUBLISH_REFERENCE_MISSING` names what is missing and what to do. [IDR Publishing](./api/credentials#stage-8-idr-publishing-optional) lists the warnings, and the [Identifiers API](./api/identifiers) covers registrars, schemes, and identifiers.

## Next Steps

- [Running Your Own Instance](./running-your-own-instance) — what to change before the stack serves anyone but you
- [Credentials API](./api/credentials) — batch issuance, revocation and suspension, and the full issuance pipeline
- [Library API](./api/library) — registering credentials you receive from others
- [Master Data](./master-data) — organisations, facilities, and products
