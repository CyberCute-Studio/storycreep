// The entry point of the demo's page, web/app/demo.html, which the server
// serves at /demo (PRD FR-PUB-03): it says that the page is the demo before
// any module of the app loads, as some read whether the page has a
// connection as they do, and then loads the app, which no other page of the
// public site does (AC4).

import "../styles.css";
import { runAsDemo } from "./mode";

runAsDemo();
const container = document.getElementById("root");
if (container === null) {
  throw new Error("demo.html has no element with the ID root.");
}
void import("./start").then(({ start }) => start(container));
