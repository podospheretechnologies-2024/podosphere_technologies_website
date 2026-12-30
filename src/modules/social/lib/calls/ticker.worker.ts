// A page in the background gets its timers about once a minute; a worker keeps the time.
self.onmessage = ({ data }: MessageEvent<number>) => {
  setInterval(() => self.postMessage(null), data);
};
export {};
