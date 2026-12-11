---
title: Monitoring
description: The Prometheus metrics that a Storycreep server serves on its admin port, and the OpenTelemetry tracing and Sentry error reporting that an operator can turn on, which send nothing until they do.
section: run
order: 40
---

A Storycreep server tells its operator how it is doing in three ways: its log, one JSON object a line on standard error, which is always on; its Prometheus metrics, on the admin port; and tracing and error reporting, which are off until you turn them on, and send nothing anywhere until then.

## Metrics

The server serves `/metrics`, in Prometheus's text format, on its admin port, `STORYCREEP_ADMIN_ADDR`, which listens on the loopback interface by default. In a container, set it to `:9090` to let a Prometheus on the container's network scrape it, and set `STORYCREEP_METRICS_TOKEN` to require that token from the scraper as a bearer token, which hosted mode always requires. The [configuration reference](../../../../../docs/configuration.md) describes both keys.

Each server process counts what it did itself, so add up the processes of an instance. The job queue's counts of the jobs in the database, `storycreep_jobs`, are the same in every process.

| Metric | What it measures |
| --- | --- |
| `storycreep_http_requests_total` | Requests answered, by route, method, and status: their rate, and the errors among them. |
| `storycreep_http_request_duration_seconds` | How long requests took to answer, by route and method. The real-time channel's socket is counted, but its duration is not. |
| `storycreep_command_batches_total` | Batches of commands, the changes of a project's content, by result: `applied`, or why it was refused, such as `revision_conflict` for a change of something that changed meanwhile. |
| `storycreep_commands_applied_total` | Commands applied, by type: the command throughput. |
| `storycreep_command_revision_conflicts_total` | Batches refused for a revision that changed meanwhile, by the types of the commands that expected it: the conflict rate. |
| `storycreep_command_batch_duration_seconds` | How long batches took, by result. |
| `storycreep_offline_replay_batches_total` | Batches that the web app kept on its device while it could not reach the server, and sent once it could, by result: `revision_conflict` counts the conflicts that its users review. |
| `storycreep_websocket_connections`, `storycreep_websocket_subscriptions` | The real-time channel's open sockets, and the projects that they follow. |
| `storycreep_websocket_broadcast_lag_seconds` | How long after a change began to apply each socket that follows its project was sent it. A socket catching up on what it missed, as it reconnects, is not counted. It compares the database's clock with the server's, so keep both in time. |
| `storycreep_jobs` | Background jobs in the database, by queue and state, the queue's depth: waiting, running, `retryable` after a failure, and the failed ones kept for 7 days, `discarded` and `cancelled`. |
| `storycreep_job_attempts_total` | Attempts at jobs, by kind and outcome, failures among them. |
| `storycreep_job_duration_seconds` | How long the attempts at jobs took, by kind. |
| `storycreep_snapshot_build_duration_seconds` | How long the builds of releases took, by outcome: `ready`, `validation_failed`, `validation_changed`, `build_failed`, which counts a release that failed after every attempt at its build errored too, or `error`, an attempt that failed, as while the database did not answer, which is tried again. |
| `storycreep_db_pool_connections` | The database connections of each pool, in use (`acquired`), `idle`, and being opened (`constructing`). The pools are `requests`, the API's, `workers`, the background jobs' own, while the process runs jobs, and `maintenance`, once the server first needs it, as a job or the instance admin screens' overview does. |
| `storycreep_db_pool_max_connections` | The most connections that each pool opens. |
| `storycreep_db_pool_acquires_total`, `storycreep_db_pool_acquire_waits_total`, `storycreep_db_pool_acquire_wait_seconds_total`, `storycreep_db_pool_canceled_acquires_total` | Connections handed out by each pool; how many of them waited, as none was idle, for one to be released or opened, and for how long in all; and how many gave up waiting. A pool that waits often, with as many connections in use as it opens at most, is saturated: give the server more connections with `pool_max_conns` in `STORYCREEP_DATABASE_URL`. |

The metrics name routes, command types, and job kinds, never a project, a user, or anything that they wrote. Go's runtime and the process's own metrics, as `go_goroutines` and `process_resident_memory_bytes`, are there too.

## Tracing

Set `STORYCREEP_OTLP_TRACES_URL` to an OpenTelemetry collector's OTLP/HTTP traces endpoint, path and all, such as `http://otel-collector:4318/v1/traces`, or to a tracing service that takes OTLP, to have the server send traces there. Without it, the server records no trace.

It traces each request, but the health probes' and the real-time channel's socket, each batch of commands, each attempt at a background job, and each database query of those, with the route, the status, the request's ID, the query's SQL, and, of what failed, its error's type, but never the query's arguments, the error's message, a project's content, an email address, or a secret. A request from a proxy of `STORYCREEP_TRUSTED_PROXIES` that sends a `traceparent` header, as a proxy that traces does, continues the trace that the header names; the server ignores that header from anyone else. A proxy that does not trace passes its client's `traceparent` on, unless it is told to drop it, which would let a client choose whether its requests are traced, whatever the sampler says, and under which trace's ID: so have such a proxy drop it, as `header_up -traceparent` in Caddy's `reverse_proxy` does, or `proxy_set_header traceparent "";` in nginx. Once tracing is on, each line that the server logs about a traced request names its `trace_id`, which finds its trace, unless the sampler dropped it.

The OpenTelemetry SDK's standard variables tune the rest: `OTEL_EXPORTER_OTLP_TRACES_HEADERS` sends the credentials that a service asks for, as `authorization=Bearer%20<token>`, `OTEL_EXPORTER_OTLP_TRACES_CERTIFICATE` trusts a collector's own certificate authority, `OTEL_TRACES_SAMPLER` and `OTEL_TRACES_SAMPLER_ARG` keep a share of the traces rather than all of them, as `parentbased_traceidratio` and `0.1`, and `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` name the server, `storycreep` by default. None of them turns tracing on, and the URL names the endpoint whatever they say.

## Error reporting

Set `STORYCREEP_ERROR_REPORTING_DSN` to the DSN of a [Sentry](https://sentry.io) project, or of a service that takes Sentry's protocol, as a self-hosted Sentry or [GlitchTip](https://glitchtip.com), to have the server report its errors there. Without it, the server reports nothing.

Each record that the server logs at the `error` level is an event: a request whose handler panicked, with the panic's stack, or a job whose work panicked, among others. The event has the record's message, which groups the events of one kind, its fields, the IDs of the request, workspace, user, and trace that the record names as tags, and the server's version as its release, so it holds no more than that record of the log does, which the server keeps free of projects' content and of secrets. The job queue logs a job's panic outside the trace of its attempt, so that event names the job by its `job_id`, which the attempt's span holds as `storycreep.job.id`, rather than by the trace's ID. `SENTRY_ENVIRONMENT` names the environment of the events, `production` by default. An attempt at a job that fails otherwise is counted in `storycreep_job_attempts_total`, and logged at the `info` level, so it is not reported, unless its work logs an error of its own.

The server sends the events in the background, and the traces in batches, and sends those that wait as it stops, for 5 seconds at most. A service that does not answer delays neither the requests nor the jobs: the events or the spans of the moment are lost, and for the spans, the server logs a warning.

With Docker Compose, `STORYCREEP_OTLP_TRACES_URL` and `STORYCREEP_ERROR_REPORTING_DSN` go in `.env`; the `OTEL_` and `SENTRY_` variables go in a `docker-compose.override.yml`, which `COMPOSE_FILE` must name too with the Caddy variant, as [Self-hosting](../../../../../deploy/README.md#tracing-and-error-reporting) says.
