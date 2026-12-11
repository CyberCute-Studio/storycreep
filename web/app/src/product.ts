/** The product's name, which is not translated. */
export const PRODUCT_NAME = "Storycreep";

/**
 * How to serve an instance over HTTPS, with Caddy or behind a reverse proxy
 * of the operator's own, which installing the app and its offline features
 * need (PRD FR-OFF-01, NFR-SEC-15): the self-hosting guide's section, in the
 * deployment's README, which the documentation's self-hosting page shows.
 * The link leads to the README on GitHub rather than to the instance's own
 * documentation, which a self-hosted instance serves only once its public
 * site is on (STORYCREEP_PUBLIC_SITE), and the warning that links here is
 * shown on self-hosted instances above all (plan item 116).
 */
export const TLS_DOCS_URL =
  "https://github.com/CyberCute-Studio/storycreep/blob/main/deploy/README.md#serving-over-https";
