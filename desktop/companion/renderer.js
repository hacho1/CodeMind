import { labels, translate } from "/labels.js";

const body = document.body;
const bubble = document.querySelector("#bubble");
const status = document.querySelector("#status span");
const pet = document.querySelector("#pet");
const raster = document.querySelector("#raster");
const image = document.querySelector("#uploaded");
const builtin = document.querySelector("#mindy");
let timer;
let expires = 0;

function update(value) {
  if (!value) return;
  const message = labels(value.language, value.reason, value.alerts, value.exception);
  const motion = value.animate && !value.reducedMotion;
  document.documentElement.lang = value.language;
  document.documentElement.dataset.theme = value.theme;
  body.dataset.state = value.state;
  body.dataset.motion = motion ? "on" : "off";
  const title = message.title + (value.alerts > 0 ? " · " + value.alerts : "");
  if (status.textContent !== title) status.textContent = title;
  pet.setAttribute("aria-label", translate(value.language, "Show current CodeMind status") + " · " + title);
  pet.title = message.note;
  const next = value.appearance ? "/appearance.png?v=" + value.appearance.key : "";
  if (next && image.getAttribute("src") !== next) image.src = next;
  if (!next && image.hasAttribute("src")) image.removeAttribute("src");
  raster.dataset.mode = value.appearance?.mode ?? "";
  raster.hidden = !next;
  builtin.classList.toggle("replaced", Boolean(next));
  if (expires !== value.bubbleUntil) {
    expires = value.bubbleUntil;
    clearTimeout(timer);
    bubble.hidden = expires <= Date.now();
    if (!bubble.hidden) timer = setTimeout(() => { bubble.hidden = true; }, expires - Date.now());
  }
  const extra = value.state === "verifying" && value.missing ? labels(value.language, "missing-tests", value.missing).note : "";
  bubble.textContent = extra ? message.note + " " + extra : message.note;
}

pet.addEventListener("click", (event) => { if (event.detail <= 1) void window.mindy.open(); });
document.addEventListener("contextmenu", (event) => { event.preventDefault(); void window.mindy.menu(); });
pet.addEventListener("keydown", (event) => {
  if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") {
    event.preventDefault();
    void window.mindy.menu();
  }
});
// Subscribe first, then read an initial state in case the window loaded after a poll.
window.mindy.subscribe(update);
update(await window.mindy.state());
