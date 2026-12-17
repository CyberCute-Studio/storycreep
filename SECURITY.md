# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**, or go directly to <https://github.com/CyberCute-Studio/storycreep/security/advisories/new>. Do not open a public issue, pull request, or discussion for a suspected vulnerability.

A useful report says:

- which component is affected (server, web app, public site, Godot addon, container image, or published file format), and which version or commit;
- how to reproduce the issue, ideally with a minimal example;
- what an attacker gains, and under which deployment (self-hosted or hosted, HTTP or HTTPS).

## What happens next

- We aim to acknowledge the report within 5 working days.
- We confirm or rule out the issue, agree a disclosure date with you, and keep you informed until the fix is released.
- We credit you in the advisory unless you ask us not to.

## Disclosure

We follow a 90-day coordinated disclosure policy. We publish the advisory when a fixed release is available, or 90 days after the report, whichever comes first. The date can move by agreement with the reporter.

Security releases are announced in the changelog (`/changelog`) and in its Atom feed (`/changelog.atom`), whose entry of a security release says so in its title and its category, `security`.

## Supported versions

Security fixes go into the latest release. Until the first release, only the `main` branch is supported.

## Dependencies

CI checks the dependencies for known vulnerabilities on every pull request and every push to `main`, and every week, so that a newly published advisory fails a tree that has not changed:

- `govulncheck` checks the Go module, and the standard library of the newest patch release of the Go version that the container image is built with.
- `pnpm audit --audit-level high` checks the JavaScript packages.
- `osv-scanner` checks both lockfiles, `pnpm-lock.yaml` and `server/go.mod`, against the [OSV database](https://osv.dev), and scans the container image of each published platform: the Debian packages of its base image, and the Go modules and standard library of the server's binary. The image scanned is one that CI builds anew of the commit, not a release's, which never changes: a fix of the base image or of Go that a new build takes by itself reaches no instance of a release before the next one.

A vulnerability of high or critical severity, a CVSS score of 7.0 or more, fails the build, and is patched within 7 days of being found. `osv-scanner`'s advisories of lower severity, and those without a CVSS score, as the Go vulnerability database's, are listed in the CI job's summary and do not fail the build, while `govulncheck` fails on any vulnerability that the server's code calls, whatever its severity. `osv-scanner`'s findings count as it reports them by default, which leaves out an advisory whose vulnerable code its analysis finds the server never calls, or that the Linux distribution rates unimportant.

Where no fix exists yet, a high or critical advisory may be ignored in `osv-scanner.toml`, in the repository's root, with a reason, such as why Storycreep is not affected or what mitigates it, and an expiry date, after which the scan reports the advisory again. CI refuses an entry without either, and every other setting of that file.
