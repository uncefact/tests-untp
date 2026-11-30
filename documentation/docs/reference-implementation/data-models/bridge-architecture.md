---
sidebar_position: 2
title: Bridge Architecture
---

# Bridge Architecture

The [overview](./index.md) describes what data model bridges do — map between stable entity records and evolving credential structures. This page explains how that mapping is implemented, how versions are managed, and how bridges are resolved at runtime.

## Design Philosophy

The Reference Implementation never constructs or reads credential subjects directly. Instead, it goes through a **bridge** that knows how to build and extract data for a specific UNTP data model type and version. Each bridge encapsulates the structural knowledge of where entities sit within that version's credential subject.

Because the UNTP specification evolves, the same credential type can have different structures across versions. Rather than maintaining separate, complete implementations for each version, bridges use a **delta pattern** — each version only carries what changed from its predecessor. When nothing changed, a version is a single-line re-export. When a field moved or a new structure was introduced, only the affected function is overridden.

This means adding support for a new UNTP version is proportional to what actually changed — not a full copy of the previous version's code.

## How Bridges Are Composed

Each bridge is composed from standalone functions that are paired together: a **builder**, an **extractor**, a **subject summary extractor**, and, for credential types that carry a conformity claim, a pair of **conformity claim extractors**.

- The **builder** receives entity data (organisation, facility, product, conformity selections) and returns a credential subject in the correct structure for that type and version.
- The **extractor** receives a credential subject and returns the entity identifiers it contains, for database linking and IDR publishing.
- The **subject summary extractor** receives a credential subject and returns the `id` and display `name` a library row shows for it, read from wherever that version's UNTP schema puts them. What matters here is the schema rather than the builder above, because issuance reads the payload the caller submitted, which the builder may have had no part in producing. Most versions never set this: the generic default reads the subject's own top-level `id` and `name`, which is where the schema puts them unless a version's structure says otherwise. A version overrides it only when the schema nests the identifying fields elsewhere (DPP `0.6.x` and DFR `0.6.x` read them from a nested `product` or `facility` object) or names them differently (DIA `0.7.0` reads `registeredName` instead of `name`). It receives the subject as the credential carries it. Where that is an array (as of UNTP 0.7.0, a traceability event may carry several), the generic default describes the first element. A row has one subject to show, so the choice is between showing nothing and picking one, and the first is the deterministic pick. It is a display convenience rather than a claim that this subject is the principal one, since JSON-LD treats multiple values as an unordered set and the credential itself remains the record of the full set. A version that wants a different rule for several subjects overrides it.
- The **conformity claim extractors** receive a credential subject and project its conformity data into a `ConformityClaim` for CVC validation. `extractConformityClaimWithProvenance` also returns a source map, from each value in the claim back to the subject path it came from, so a validation warning can point at the submitted credential. These are only wired up for credential types that carry a conformity claim (currently Digital Conformity Credential `0.7.0`); bridges without them return `null` from both methods.

The builder and extractor are co-located in a version directory within the [services package](https://github.com/uncefact/tests-untp/tree/next/packages/services) (`@uncefact/untp-ri-services`), alongside the conformity claim extractors where a version has them. For example, the Digital Product Passport bridge for version `0.6.0` lives in `data-model-bridges/data-models/dpp/versions/v060/` and contains a builder, an extractor, and an index file that pairs them.

## The Delta Pattern

When a new UNTP version is released, the credential structure might be identical to the previous version — or it might have changes. The delta pattern handles both cases:

**Identical version** — the new version's directory contains a single file that re-exports the previous version. No duplication, no new logic.

**Changed version** — the new version imports the previous builder or extractor and overrides only what changed. If the builder changed but the extractor didn't, only the builder is replaced. Both functions can be overridden independently.

This keeps each version lightweight. A version that only restructures how facility data is nested replaces just the builder — the extractor, if the output shape didn't change, is reused directly from the previous version.

See [Adding a Bridge](./adding-a-bridge) for practical examples of both cases.

## The Bridge Registry

Bridges are registered in a central registry that maps credential type and version to a bridge instance. The consumer calls the registry with a type (e.g., `DigitalProductPassport`) and version (e.g., `0.6.0`) and receives the corresponding bridge — or nothing if no bridge exists for that combination.

Version matching is strict — `0.6.0` and `0.6.1` are treated as distinct entries. There is no version range matching, normalisation, or fallback. If a bridge is not registered for the exact type and version requested, the consumer must handle that case.

Not every registered bridge builds. The Digital Product Passport `0.8.0` bridge, for the UNTP v1 candidate, only extracts: its `buildSubject` throws `SubjectBuildingNotSupportedError`. See [Adding a Bridge](./adding-a-bridge#extract-only-versions).

### Choosing a version from a credential's context

Two Reference Implementation paths read a credential that arrives without a declared version: registering an external credential in the library, and the credential details backfill. Both pick the version from the credential's `@context`, in two steps. First, a context URL names a registered version when it equals one of that version's declared core context addresses, with one trailing slash ignored on both sides. From `0.7.0` there is one: the unified address the version's schema fixes as the second `@context` entry, for example `https://vocabulary.uncefact.org/untp/0.7.0/context/`. For `0.6.0` and `0.6.1` there are two. One is the per-type address the schema fixes, for example `https://test.uncefact.org/vocabulary/untp/dpp/0.6.1/` for a `0.6.1` passport. The other is that address with `context/` added, which the Reference Implementation's seeded `0.6.x` data models carry, so credentials it issued use it. Any other difference, such as an upper-case host, a fragment or a query string, means the URL names no version this way. If any version is named by its declared address, exactly those versions count. Otherwise, `0.6.0`, `0.6.1` or `0.7.0` counts when it appears as a whole path segment of a context URL, because stored credentials in those versions rely on it: some carry contexts on other hosts. Versions registered after `0.7.0` are recognised by their declared address only. So a `0.7.0` passport that also lists a tenant extension context under a `/0.8.0/` path resolves to `0.7.0`, a v1 passport with an extension context under a `/0.7.0/` path resolves to `0.8.0`, and an extension context under `/0.8.0/` on its own names no version. No matching version is a bridge error, and so are two or more, which are ambiguous: a `0.6.1` passport in either spelling that also lists the `0.8.0` address names two versions and is read by neither bridge. Registration then records the credential's details as failed with a bridge error, and the backfill marks the row the same way.

## Context and Type Handling

Bridges produce the credential subject only — they do not handle the `@context` or credential `type` arrays that form the outer envelope of a verifiable credential. A separate `buildContextAndTypes` utility in the [services package](https://github.com/uncefact/tests-untp/tree/next/packages/services) handles this, taking a data model configuration (core context and type, plus optional extension context and type) and returning the arrays to wrap around the subject.

This separation keeps bridges focused on entity mapping. The context and type logic is shared across all credential types without duplication, and extensions that add their own context and type values are handled transparently.

## How Bridges Fit into Credential Issuance

The following diagram shows where bridges are involved in the credential issuance process:

```mermaid
sequenceDiagram
    participant UI as Web UI
    participant Bridge as Data Model Bridge
    participant API as Credentials API
    participant VC as VC Service
    participant Storage as Storage Service
    participant DB as Database
    participant IDR as Identity Resolver

    UI->>API: GET /api/v1/data-models/{id}/form-config
    API-->>UI: Entity picker configuration
    UI->>API: Fetch entities from picker endpoints
    API-->>UI: Available entities

    Note over UI: User selects entities

    UI->>Bridge: Build credential subject from entities
    Bridge-->>UI: Credential subject
    UI->>UI: Wrap with context and type arrays

    UI->>API: POST /api/v1/credentials (credential payload)

    API->>Bridge: Extract refs from credential subject
    Bridge-->>API: Entity + conformity refs
    API->>API: CVC validation (advisory, DCC v0.7.0 only)

    API->>VC: Sign credential
    VC-->>API: Signed credential
    API->>Storage: Store signed credential
    Storage-->>API: Storage URI, hash, decryption key (if encrypted)
    API->>DB: Record credential metadata and link to entities
    opt Publishing enabled
    API->>IDR: Publish links
    end

    API-->>UI: Credential + warnings (if any)
```

## What Each Bridge Handles

| Bridge | Builds | Entity Extraction | Conformity Extraction |
|--------|--------|-------------------|----------------------|
| DPP | Product passport with the product, the facility that manufactured it, and the organisation that produced it | Product identifier (with batch/serial qualifiers), manufacturing facility identifier, and producing organisation identifier | Standards, regulations, and criteria |
| DCC | Conformity attestation with scope and assessments | Organisation (with fallback from the issued-to party to the assessed organisation), facility, and product | Scheme, standards, regulations, and criteria |
| DFR | Facility record with the facility and the organisation that operates it | Facility identifier and operating organisation identifier | Standards, regulations, and criteria |
| DIA | Registered identity anchoring any entity type | Entity identifier, routed by the credential's register type | None |
| DTE | Single traceability event — supports all five event types (object, transformation, aggregation, transaction, association) | Product identifiers from item lists; organisation identifiers from transaction parties | None |

:::tip[DTE limitation]
The UNTP schema allows the DTE credential subject to be an array of multiple events, but the current bridge builds and extracts a single event only. All five event types are supported individually. The multi-event limitation is being discussed with the UNTP working group.
:::

## Shared Primitives

Several building blocks are shared across all bridges — functions that construct common structures like party objects, identifier schemes, locations, and addresses. These live in a shared `primitives/` directory within the [services package](https://github.com/uncefact/tests-untp/tree/next/packages/services/src/data-model-bridges/primitives) and are imported by individual bridge builders as needed.

This avoids duplicating the same party-building or location-building logic across every credential type and version.

