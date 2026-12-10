import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { adminFound, configurationQuery } from "../admin/queries";
import { Page } from "../ui/Page";

export const Route = createFileRoute("/admin/configuration")({
  loader: ({ context }) =>
    adminFound(context.queryClient.ensureQueryData(configurationQuery)),
  component: Configuration,
});

/**
 * Returns where a key's value came from in words: the environment, its
 * default, or nowhere, or else the configuration file's path and line, as
 * the server names it.
 */
function sourceLabel(t: TFunction, source: string): string {
  switch (source) {
    case "environment":
      return t("admin_config.source.environment");
    case "default":
      return t("admin_config.source.default");
    case "not set":
      return t("admin_config.source.unset");
  }
  return source;
}

/** The classes of a table's column heading. */
const columnHeading = "pb-2 pe-4 text-start text-fg-muted";

// The instance's effective configuration (PRD FR-ADMIN-03): the file that
// the server read, if any, the settings that are valid but probably not
// what the operator meant, the capabilities that it resolves to (§10.3),
// and every key's value and where it came from, with the server's secrets
// redacted, as the server writes them (AC2).
function Configuration() {
  const { t } = useTranslation();
  const configuration = useSuspenseQuery(configurationQuery).data;
  const warnings = configuration.warnings ?? [];
  const capabilities = configuration.capabilities ?? [];
  const entries = configuration.entries ?? [];
  return (
    <Page title={t("admin_config.title")} width="wide">
      <p>{t("admin_config.intro")}</p>
      <p className="break-words">
        {configuration.file === undefined
          ? t("admin_config.no_file")
          : t("admin_config.file", { file: configuration.file })}
      </p>
      {warnings.length > 0 && (
        <section
          className="space-y-1 rounded-md border border-danger px-4 py-3 text-danger"
          aria-labelledby="admin-config-warnings"
        >
          <h2 id="admin-config-warnings" className="font-semibold">
            {t("admin_config.warnings")}
          </h2>
          <ul className="list-disc space-y-1 ps-6">
            {warnings.map((w) => (
              <li key={w} className="break-words">
                {w}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section
        className="space-y-3"
        aria-labelledby="admin-config-capabilities"
      >
        <h2 id="admin-config-capabilities" className="text-lg font-semibold">
          {t("admin_config.capabilities")}
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">
              {t("admin_config.capabilities")}
            </caption>
            <thead>
              <tr>
                <th scope="col" className={columnHeading}>
                  {t("admin_config.capability")}
                </th>
                <th scope="col" className={columnHeading}>
                  {t("admin_config.value")}
                </th>
              </tr>
            </thead>
            <tbody>
              {capabilities.map((c) => (
                <tr key={c.name} className="border-t border-border">
                  <th
                    scope="row"
                    className="py-2 pe-4 text-start font-mono font-normal break-all"
                  >
                    {c.name}
                  </th>
                  <td className="py-2 pe-4 font-mono break-all">{c.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="space-y-3" aria-labelledby="admin-config-settings">
        <h2 id="admin-config-settings" className="text-lg font-semibold">
          {t("admin_config.settings")}
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <caption className="sr-only">{t("admin_config.settings")}</caption>
            <thead>
              <tr>
                <th scope="col" className={columnHeading}>
                  {t("admin_config.key")}
                </th>
                <th scope="col" className={columnHeading}>
                  {t("admin_config.value")}
                </th>
                <th scope="col" className={columnHeading}>
                  {t("admin_config.source_heading")}
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.key} className="border-t border-border align-top">
                  <th
                    scope="row"
                    className="py-2 pe-4 text-start font-mono font-normal break-all"
                  >
                    {e.key}
                  </th>
                  <td className="py-2 pe-4 font-mono break-all">
                    {e.value === "" ? (
                      <span className="font-sans text-fg-muted">
                        {t("admin_config.empty")}
                      </span>
                    ) : (
                      e.value
                    )}
                  </td>
                  <td className="py-2 break-words">
                    {sourceLabel(t, e.source)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </Page>
  );
}
