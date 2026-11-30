# ADR-063: Bundle untagged UNTP pre-release artefacts from a pinned commit and check them against main

- **Date:** 2026-11-27
- **Status:** proposed

## Context

`@uncefact/untp-utils` ships copies of the UNTP schemas and JSON-LD contexts. The loaders serve a copy when the publishing host cannot deliver the artefact (ADR-003, update of 2026-09-07). Until now every bundled UNTP version was a released one. 0.7.0 is read from the specification repository at its release tag, and earlier versions from the publishing host. The operations page on bundled artefacts and the refresh script both rest on one premise: a released artefact does not change. On that premise a difference between the bundle and its source is either an upstream change to investigate or a damaged local copy, and the scheduled check (`.github/workflows/artefacts-drift.yml`) compares each copy with that same source.

UNTP v1 is published on the specification's `main` branch under the version number 0.8.0, in its schema folders and in the context address `https://vocabulary.uncefact.org/untp/0.8.0/context/`. The repository has no `v0.8.0` or 1.0 tag. On 27 November 2026 that context address answered 403. While it does, a v1 credential cannot be validated on the server without a bundled copy of its context. The product owner ruled on 24 November 2026 to bundle 0.8.0 now under the v1 name and re-bundle when upstream tags the release. The owner also asked for a checker that detects when upstream content changes.

With no tag, a commit is the only fixed point to read 0.8.0 from. Reading `main` directly would make every refresh bundle whatever upstream merged last, so the bundle would change without review and a refresh could not be repeated with the same result. A comparison of the bundled files with `main` could still detect that upstream moved. What it could not do is tell a damaged local copy apart from an upstream change, because both show up as the same difference.

## Decision

1. **A pre-release version is read at a pinned commit.** `SPEC_VERSIONS` in `packages/untp-utils/scripts/refresh-artefacts.mjs` lists each spec version read from the repository with its `ref`. 0.7.0 keeps its tag. 0.8.0 uses the full commit SHA `4e2fc6e2d5f6e1829e16b0a5cc4506d2cb6b2300`. The manifest records that SHA in every 0.8.0 `source`.
2. **The pin is compared with `main` under `--check` only.** A pinned entry carries `driftRef: 'main'`. The check resolves `main` to one commit, prints it, and compares the copy read at the pin for every pinned entry with the file at that commit. The existing comparison of each bundled copy with its own source is kept. A refresh never reads `main`. Coverage is reduced in two cases, and both fail the check. If the lookup fails, or returns anything but a 40 character hexadecimal commit id, no 0.8.0 file is compared with `main` on that run. If the pinned file of one 0.8.0 entry cannot be read, that entry is named as not compared, and the others are still compared. A source that cannot be read, of any version, is reported without stopping the check.
3. **A difference fails the check and asks for review before a re-pin.** A file that differs on `main`, or answers 404 there, fails the check naming the artefact, with a message to review before re-pinning. Any other failure to fetch from `main`, such as a 5xx or a transport error, fails the check as a fetch failure, not as drift.
4. **A person moves the pin.** The check does not update the bundle. The proposed procedure is a reviewed change to the `ref`, followed by a forced refresh, as the package README describes. This reads the owner's "updates the package accordingly" as detection followed by a reviewed re-pin.
5. **The pre-release copies are replaced at release.** When upstream tags the release, the v1 artefacts are re-bundled from the tag and the `driftRef` is dropped (#1238).

## Consequences

- When the host refuses the 0.8.0 context with a failure the fallback covers, server-side validation of a v1 credential continues with the bundled copy, which is logged as for any other bundled artefact. That says nothing about whether the credential is valid, and it does not promise signing, verification or rendering.
- The scheduled drift check can now fail because upstream changed `main`, not because the bundle is wrong. Its message says "re-pin", so the operator can tell this apart from a damaged bundle.
- The comparison with `main` adds nine requests to the specification repository per run: one to resolve `main` and eight file reads. A failure of any of them fails the check.
- While the pin is behind `main`, the scheduled check stays red every night until someone re-pins. A different failure on a later night does not change the colour of the run, though its log still names it.
- GitHub runs scheduled workflows only from the default branch, and sends their notifications to the person who last changed the schedule. The check covers this change only once it reaches the default branch, and the team that owns the workflow reads the scheduled run rather than relying on that notification.
- For 0.8.0, the published documentation no longer says that bundled artefacts are immutable. The operations page now says the 0.8.0 copies come from a pinned commit and can lag behind upstream.
- Credentials are checked against the pinned files whenever the bundled copy is the one served. The loaders try the publishing host first, so a file the host delivers is used as the host serves it, and the drift check does not compare the pin with the host. Each re-pin that reaches a deployment can change the result of a later Playground assessment, or a worker's recheck of a stored credential, when the bundled copy is served: a credential refused under one pin can be accepted under the next, or the reverse. Whether credentials keep verifying after #1238 is settled in that issue.

## Alternatives Considered

- **Read 0.8.0 from `main` on every refresh.** Rejected because the bundle would change without review, and a refresh could not be repeated with the same result.
- **Compare only with `main`, not with the pin.** Rejected because it would merge two different failures: a damaged or hand-edited copy (fix by restoring it from the pin) and upstream drift (fix by re-pinning).
- **A scheduled job that opens a re-pin pull request when `main` changes.** Deferred. Review, merge and publication would stay with the project, but the workflow would need write access to the repository, where it now only reads, and someone would have to own the automation and its failures. The check already names the change and the commit, so a person can open the same pull request by hand.
- **Refresh automatically when `main` changes, without review.** Deferred. It would ship unreviewed upstream changes into a published package, and nobody owns that job.
- **Wait for the release tag before bundling.** Rejected by the owner's 24 November 2026 ruling, because v1 issuance is needed before the tag exists.

## References

- `packages/untp-utils/scripts/refresh-artefacts.mjs` (`SPEC_VERSIONS`, `compareWithDriftRef`)
- `documentation/docs/reference-implementation/operations/bundled-untp-artefacts.md`
- ADR-003 (`docs/adrs/003-introduce-untp-utils-package.md`), update of 2026-09-07
- #1153, #1238
- Specification repository: https://opensource.unicc.org/un/unece/uncefact/spec-untp
- GitHub Actions `schedule` event: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule
