---
sidebar_position: 11
title: Bundled UNTP Artefacts
---

# Bundled UNTP Artefacts

Issuing a credential validates its payload against the UNTP JSON Schema and JSON-LD context for the version it declares. Those artefacts are published on the UNTP hosts (`untp.unece.org` for the schemas from 0.7.0, `vocabulary.uncefact.org` for the unified context from 0.7.0, `test.uncefact.org` for everything earlier) and, for the Verifiable Credentials Data Model, on `www.w3.org` (context) and `w3c.github.io` (schema), and the service fetches them on demand. An outage at one of those hosts used to fail every issuance with `SCHEMA_FETCH_FAILED` or `JSONLD_CONTEXT_FETCH_FAILED` until the host came back, even though the artefacts had not changed.

A released artefact does not change, so a copy of each one ships inside the service and stands in when the host cannot deliver it. The 0.8.0 copies are the exception: 0.8.0 is the UNTP v1 candidate, which upstream has not tagged, so its copies are taken from a pinned commit of the specification and can lag behind what upstream publishes later (see [Keeping the bundle current](#keeping-the-bundle-current)). This is on by default and needs no configuration.

## What is bundled

Every UNTP release from 0.6.0 onwards, and the v1 candidate (0.6.0, 0.6.1, 0.7.0 and 0.8.0 today):

- The core credential schemas (Digital Product Passport, Digital Conformity Credential, Digital Facility Record, Digital Identity Anchor, Digital Traceability Event), with the per-type JSON-LD contexts for 0.6.x (under both URLs the host publishes them at, `.../dpp/0.6.1/` as the schemas declare and `.../dpp/0.6.1/context/`) and the single unified context for 0.7.0 and for 0.8.0. The 0.8.0 Digital Traceability Event schema is bundled, but the validator cannot compile it because the GS1 EPCIS schema it references is not bundled, so a 0.8.0 traceability event cannot be validated yet.
- The Conformity Scheme schema and the Identity Resolver link set schema for 0.7.0 and 0.8.0.
- The W3C Verifiable Credentials Data Model v2 context (`https://www.w3.org/ns/credentials/v2`), which every credential declares, and its JSON Schema.

Extension schemas and contexts hosted elsewhere (for example a sector's own credential type) are not bundled. On the issuance route, a fetch failure for one of those still fails the request as before. On the worker path, a failure to fetch an extension context settles `schemaConformance: not_run` and verification continues; extension schemas are never checked there at all.

## What happens during an outage

When the host cannot deliver a bundled artefact (its name does not resolve, it cannot be reached, it times out, it answers an error status, it returns a body that is not JSON, or it exceeds the fetch's size or redirect bounds), the bundled copy is used instead and the request continues. The worker's schema-conformance check is also a consumer of this fallback when it validates a stored copy. On the issuance route, a failure the fallback does not cover still fails the request as before. On the worker path, that failure settles `schemaConformance: not_run` and verification continues. This includes a URL the guard refused (a private address or hostname, an unsupported scheme, or an unparseable URL) and an unexpected error inside the fetch itself. The copy is cached for the same period as a fetched one, so the host is retried once the cache entry expires.

Each time this happens the service logs a warning so the outage is visible (abridged; the real line also carries the usual `time`, `pid` and `hostname` fields and the error's stack):

```json
{
  "level": 40,
  "module": "schema-loader",
  "url": "https://untp.unece.org/artefacts/schema/v0.7.0/dpp/DigitalProductPassport.json",
  "err": {
    "type": "ResolverHttpError",
    "message": "https://untp.unece.org/artefacts/schema/v0.7.0/dpp/DigitalProductPassport.json returned status 403."
  },
  "msg": "Served the bundled copy of a UNTP artefact because its fetch failed (snapshot listed in @uncefact/untp-utils artefacts/manifest.json; BUNDLED_ARTEFACTS_FALLBACK=false disables this)"
}
```

`url` is the artefact that could not be fetched and `err` is the fetch's own failure, so the line tells an unreachable host apart from a host answering an error. The line is logged under `module: "schema-loader"` for a `@context` fallback as well as a schema one; the `url` says which.

With the fallback on, a `SCHEMA_FETCH_FAILED` or `JSONLD_CONTEXT_FETCH_FAILED` response for a bundled URL is therefore not a host outage: it means the URL was refused by the guard, the fetch hit an unexpected error, or (for `SCHEMA_FETCH_FAILED`) the schema could not be compiled. A response with those codes for any other URL means that host could not be used.

## Turning the fallback off

Set `BUNDLED_ARTEFACTS_FALLBACK=false` to report every fetch failure to the caller as before, for example while diagnosing a host problem. Unset or blank means on; `true` and `false` are accepted in any case with surrounding whitespace; any other value fails startup with a message naming the variable, so a typo cannot leave the fallback in an unintended state. The setting governs the server and worker loaders. Rendering on the verify page happens in the browser and does not read it.

## Keeping the bundle current

The bundle changes when a new UNTP version is released, and when the 0.8.0 pin is moved. It is maintained in the `@uncefact/untp-utils` package, whose `artefacts/manifest.json` lists every bundled artefact with its published URL, the source it was fetched from (the UNTP specification repository at the release tag for 0.7.0, at a pinned commit for 0.8.0, and the publishing hosts for earlier versions and for the Verifiable Credentials Data Model) and its content hash. The package's refresh script refuses to overwrite a bundled copy that differs from its source. Its check also compares each 0.8.0 copy with the specification's `main` branch, names the commit it compared with, and fails for any copy that differs there or is missing there, so that a person reviews the change and moves the pin. When upstream tags the release, the v1 artefacts are re-bundled from the tag ([#1238](https://github.com/uncefact/tests-untp/issues/1238)). A new service release carries the new version or pin; there is nothing to run in a deployed container.
