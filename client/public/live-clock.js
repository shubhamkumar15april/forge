// Ticks for a live class recording. Browsers slow down the timers of a tab that is not in front, but not those of a worker.
let timer;
onmessage = (event) => {
  clearInterval(timer);
  if (event.data) timer = setInterval(() => postMessage(0), event.data);
};
