# Capture an evolving project and request a separate source review

This RC2 feature runs on local Linux hosts. Start with a synthetic task and an empty workspace. The developer can choose the architecture and file names. You decide whether the resulting source files may leave the machine.

## Plan two versions of the same exercise

Use the [sample configuration](../examples/capture/capture.json) and [two requests](../examples/capture/tests/project.json) from a built checkout on Linux x64. Inspect the [instructions](../examples/capture/guided.md) and [skill](../examples/capture/skills/handoff-note/SKILL.md) before authorizing a real run.

```sh
node dist/cli.js run --root examples/capture --config capture.json \
  --profile opus --dry-run
```

The example plans two subject sessions and two coordinator sessions. Each variant starts from an empty project. An explicit `instructions` path on a nonempty skill variant adds a reviewed, read-only UTF-8 document to the subject alone. Claude receives `CLAUDE.md` and Codex receives `AGENTS.md` at the workspace root. The planner records the document hash and the live runner checks it again. The empty variant has no skill or instruction file. Registration proves availability. It gives no evidence that the subject followed the instructions.

## Capture milestones

The optional `captureProject: true` belongs to a Scenario. Omit `project` or use `{"type":"empty"}`. Omit `situation` to send exactly the first request. Use `projectCriteria` with `source: "file"` for a later review. The case cannot request an immediate review via `criteria` or `reviewFiles`. Choose all criteria and any `projectGates` before the run. Ordinary `gates` apply to the development report. The later source review has its own report and budget.

These commands start real sessions and may incur costs. Verify the [isolation and login requirements](live/README.md) first. Use a fresh private destination outside the suite, Git worktrees and public reports. Private capture and review are unavailable in CI and do not support plugins, the GitHub reporter or incremental reuse.

```sh
work=$(mktemp -d)
node dist/cli.js run --root examples/capture --config capture.json \
  --profile opus --live --trusted --use-login \
  --project-out "$work/private" --out "$work/development" \
  --reporter console --reporter json
```

Each completed milestone captures the workspace at the last confirmed turn of that stage. Clarifying questions alone do not close a stage. Basset keeps bytes from the bounded file inspection and writes private directories after the sessions end. An interrupted or unbound session can leave no export. Check the report for the exact number of completed milestones and technical failures. A successful capture establishes that source files were recorded. It does not establish that the application runs.

Look under `<project-out>/<test>/<profile>/<variant>/<attempt>/<milestone>/`. Each directory contains `files/` and `manifest.json`. The manifest identifies the run, session hash, turn, workspace hash, suite binding, file paths, sizes, digests and exclusion counts. Public findings carry `manifest-<sha256>`. Operator-supplied test, profile and variant labels remain public. No source text, private paths or answers are added to the report.

The capture filter keeps common text sources and documentation, web assets such as HTML, CSS and SVG, SQL schema sources, selected lockfiles and a root `.gitignore`. It excludes installed dependencies, credentials, data dumps, binary files and copies of registered material. Unexpected hidden entries, registrations, links and special files can stop the run. The workspace limit is 512 entries, 512 KiB per file and 4 MiB total, including staged skills. A captured text file can contain up to 256 KiB. Check the exclusion counts before assuming a complete application. Preserve the originals and perform any local checks on isolated copies without real data or accounts.

## Inspect and restore eligible files locally

For an **empty, synthetic exercise** you may explicitly add `--keep-project-sources` to the capture command. The option only applies with `--project-out`. It keeps a second, private `quarantine/` directory in each stage. Use it only when every participant may generate harmless exercises. A filter cannot certify that a value is fictional. Never use live credentials, mailboxes, real users or production data.

The ordinary `files/` tree continues to contain the primary text export. Inspect it alongside `quarantine/` and the manifest. Look for secrets, personal details, identifying text, unexpected behavior and anything that should stay off the network. The extra folder can hold the following types of file.

| Manifest entry | What to inspect | How to approve |
| --- | --- | --- |
| `private.sources[]` with `eligibility: "label"` | A program with a possible UI label such as `password: "Enter your password"`. Verify that the value is only a label. | Use `localApproval` for a local copy. A separate `reviewApproval` is available for a source review. |
| `private.sources[]` with `eligibility: "test"` | A test program with synthetic example values. Verify that these are disposable examples. | Use `localApproval` only. These files stay out of the reviewer packet. |
| `private.images[]` | Small, non-interlaced, 8-bit PNG files with checked chunks and no metadata. Check the image contents yourself. | Approve the local copy with the manifest digest. PNG files never go to the judge. |
| `private.pdfs[]` | Simple static PDF manuals from this exercise. Inspect in an isolated environment, without network access. | Repeat `--approve-source` once per inspected `localApproval`. The reviewer receives no PDFs. |

The PDF quarantine filter accepts a narrow subset of PDF 1.3–1.7 with a single classic cross-reference table, simple page and resource dictionaries, basic drawing or text commands, and optional Flate compression. Limits are 256 KiB per PDF, 256 objects and 4 MiB of decoded streams. Encoded names, actions, attachments, incremental updates, embedded fonts and encryption are outside this profile. A format check cannot certify safe or impersonal content. Treat every document as untrusted. Unsupported files stay excluded.

Known keys and access tokens, database dumps and disallowed file types have no approval path. Look at `excluded`, `omitted` and `resources` before using the export. An omission may include the relative path, byte count and reason. Missing or withheld project resources block the stage. An unresolved reference leaves it open. All three conditions prevent materialization and source review. A pending source requires inspection even when the development run is green.

These checks cover several literal references in HTML, web manifests, JavaScript and TypeScript imports and package entry points. They can miss computed imports, routes, CSS URLs and dependencies loaded by a framework. They can also flag an asset that the server generates on demand. Check the actual build and runtime in isolation. Keep blocked projects as evidence and collect a fresh export if necessary. A digest cannot recover omitted bytes.

To create a local copy of any completed stage, find the corresponding `manifest-<sha256>` entry in the **original trusted report**. Copy only the 64 hexadecimal digits. Inspect that exact manifest and every exported file. For example, with the final guided stage and no pending source files, run the following in a fresh directory outside Git.

```sh
manifest="$work/private/bulletin/opus/guided/1/revision/manifest.json"
printf 'Enter the manifest SHA-256 from the original report\n'
read -r approved
node dist/cli.js materialize-project --manifest "$manifest" \
  --manifest-sha256 "$approved" --out "$work/local-guided"
```

With pending text files or PDFs, add `--approve-source DIGEST` once for **each** inspected `localApproval` to that command. Use the same rule for every stage and variant. Each approval binds its purpose, a random manifest value, a relative file name and the file digest. Values from another capture, duplicate or wrong-purpose values fail the check. Basset copies the verified bytes to a new owner-only directory. It does not execute the files, start an agent or install packages. Keep this local directory out of repositories, artifacts and reports. The command accepts old manifests and checks their current files for broken references as well.

### Verify the local tree

The private manifest records eligible directories, including empty ones, and files in `tree.directories` and `tree.files`. The decimal values `mode` and `applied` give original and restored permission bits. For example, 493 is octal 0755. Basset keeps executable bits, removes special and shared write bits and ensures owner read access plus directory traversal. The root stays 0700. Use a private local Linux filesystem with normal owner permissions, no inherited ACL grants and no concurrent writers. Owners, timestamps, ACLs and extended attributes are outside this format.

`tree.sha256` covers the eligible paths, modes and file digests. The original workspace hash also includes registrations and excluded material. Before exposing the local copy, Basset checks it against `tree.restoredSha256`. Older manifests lack modes and empty directories. These copies still use private defaults. Repeating approval of the same original manifest creates a new copy only. A digest identifies content and purpose. The operator must independently verify provenance and authorize each use.

## Approve a source review

Inspect **every** final file, the criteria and the named provider. The filters cannot discover every secret or authorship hint. Decline the review if any material is unsuitable. Copy the digest from the original trusted development report. A hash calculated from a modified export does not authenticate it. Never run code merely because its hash matches.

For the guided variant in the example, use the manifest from the final `revision` milestone. Set `approved` to the 64 hexadecimal characters following `manifest-` in the matching report entry.

```sh
manifest="$work/private/bulletin/opus/guided/1/revision/manifest.json"
printf 'Approved SHA-256 from the original report: '
read -r approved
node dist/cli.js review-project --root examples/capture --config capture.json \
  --manifest "$manifest" --manifest-sha256 "$approved" --dry-run
```

For a separately inspected UI source, add one `--approve-source DIGEST` using its **reviewApproval** to both the dry run and the live command below. Repeat for each approved file. Supplying the local approval does not grant permission to send that file. Omitted sources, PDFs and PNGs limit what the judge can conclude. The command refuses a missing required reference, an identity marker or an unapproved sensitive value. Run only the dry check until you are satisfied with the material and the provider.

The dry run verifies the original configuration, task, selected skill inputs, final milestone, file hashes, reviewer eligibility and size limits. It shows the provider, model, number of files and source bytes. No model is started. A changed, extra or missing file prevents submission. The review uses exactly the checked bytes in memory. Confirm the provider and content again before running the live command.

```sh
node dist/cli.js review-project --root examples/capture --config capture.json \
  --manifest "$manifest" --manifest-sha256 "$approved" \
  --live --trusted --use-login --out "$work/assessment" \
  --reporter console --reporter json
```

Review each variant separately with its own approved hash and output directory. Only the final milestone qualifies. A fresh, tool-free role sees numbered source texts and the agreed criteria. File paths, subject answers and variant labels are withheld. Code style may still reveal the author. The review packet including the rubric must fit into 512 KiB. Reviewers cite unique excerpts. The report retains citation offsets and hashes. An incomplete or uncertain judgement stays visible and the sample gate blocks a missing score. A static source review cannot confirm a successful build, login or browser flow. Verify these separately before accepting an application.

## Require a complete private exercise

RC2 supports `--private-exercise` alongside `--keep-project-sources --project-out NEWDIR`. Select a single trusted, empty scenario and one variant. This option is for local disposable projects without accounts, secrets, private data, inherited credentials, untrusted registrations or network services. No CI, external reporters, incremental reuse, setup, observation callback or preloaded files. Approved local skill registrations remain outside the exported application.

The secondary store may keep a JavaScript or TypeScript source containing a fixed Basic or Bearer header prefix followed by one variable or field reference. The header must use simple concatenation or a simple template substitution. Fallbacks and literal values are outside this exception. Basset checks the remaining text and seals the original bytes. An eligible file has `eligibility: "reference"` with a separate `localApproval`, never a review approval. Inspect each candidate manually and use `--approve-source` once per approved local digest. This is a conservative pattern check. A value reference cannot prove that a runtime credential is safe. Never supply credentials or run untrusted code.

The runner reopens both stores and verifies retained bytes and the tree before the workspace disappears. Every omission blocks both materialization and review in this mode. Inspect `omitted[].rule` and optional `detail` locally. Key and token patterns, URL credentials, unverified credential expressions, database dumps and unsupported PDF structures have no override. Remove real data at its origin, replace literal examples with safe exercise inputs or produce a supported document in a fresh authorized run. A format or confidentiality check cannot recover files discarded by an earlier run. A PDF must still meet the static profile above. Never share private archives or unbound checkpoints.

## Limit a source review explicitly

By default, the reviewer receives all ordinary text files plus any separately approved UI labels. An identifying address, including one in a sample domain, still blocks that submission. For a diagnostic subset, select ordinary text files by their one-based positions in the trusted manifest's `files` array. Repeat `--review-file N` per selected text. Label approvals are separate and optional. The following example selects entries 1 and 3. Check that they exist and can be shared before continuing.

```sh
node dist/cli.js review-project --root examples/capture --config capture.json   --manifest "$manifest" --manifest-sha256 "$approved"   --review-file 1 --review-file 3 --dry-run
```

Repeat the same selection and any `--approve-source` values. A live submission additionally requires `--review-sha256 HASH` from that preview and the usual explicit live flags. This digest binds the policy version, original manifest, indices, approved labels, paths and exact text digests. The CLI checks the entire original export, including dependencies of withheld sources, before selecting sources. A normal review also checks dependencies visible in the approved text set. For TypeScript callers, relative imports written with emitted JavaScript extensions can resolve to corresponding TypeScript source files. This is a static check. Run the actual compiler and application in a separate trusted environment. A limited review is marked incomplete even if all selected criteria look good. Missing material cannot establish an absent feature. Set the selection rule before comparing variants and account for every exclusion in the private audit.

## Keep a rejected PDF for offline inspection only

Optional in RC2. For an empty synthetic exercise only, add `--archive-pdf "$work/holds"` to a single selected run with `--private-exercise --keep-project-sources --project-out NEWDIR`. Use an absolute, new destination outside Git, the suite, the app and reports, beneath an existing owner-only directory. This is separate permission for temporary, private retention. Never use real accounts, secrets or private information. Run under a dedicated local account without other readers. File mode 0600 does not isolate processes running as that user or root.

This option leaves the normal PDF filter and project block in place. A PDF may reach the archive when every selected font is bound and a marked two-letter ligature exactly matches the normalized glyph in its active character map. Basset checks both text sequences, including matches across segment boundaries. The archive accepts a narrow, referenced Chromium stroke state with bounded direct values. These checks do not establish how a viewer would render a document. Only some PDFs outside that profile can enter a second, inert quarantine. A separate bounded parser checks classic single-revision object tables, exact stream lengths, limited drawing operators, text strings, selected font maps and uncompressed or Flate data. Active objects, encrypted or embedded data, unsupported cross-references, unknown filters, recognized secrets and files over 256 KiB have no retention path. At most four distinct documents and 512 KiB per exercise are eligible. No filter can guarantee that material is harmless or impersonal. Never execute, preview or send retained bytes to another service or agent.

If the private omission detail is `pdf-held-locally`, look only in the separate directory. A random record directory contains `payload.bin` and `receipt.json`. The receipt contains an exercise scope, turn, nonce, size, SHA-256 and purpose-bound confirmation. No original file name is required. Treat partial directories and records from interrupted runs as untrusted. Independently check the exercise and the local receipt before deciding whether to retain a record. Replace ENTRY with its absolute directory.

```sh
node dist/cli.js pdf-archive --entry ENTRY
node dist/cli.js pdf-archive --entry ENTRY --confirm DIGEST
```

The second offline command uses the receipt's `confirmation` and creates a one-time record. The original bytes stay inert and private. Confirmation never authorizes rendering, app inclusion, model review, a pass or publication. Verify again with the first command. Keep the directory out of version control, backups, logs and artifacts. Remove declined, stale or partial records after inspection. There is no automatic expiration. Deletion does not guarantee erasure from underlying storage. If you need a readable manual, request a plain Markdown document in a separate authorized exercise and inspect it as text.
