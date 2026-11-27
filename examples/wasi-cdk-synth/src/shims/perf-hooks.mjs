function unimplemented(name) {
  return () => {
    throw new Error(`perf_hooks.${name} is not supported in this environment`);
  };
}

function boundOrUnimplemented(name) {
  const fn = globalThis.performance[name];
  return typeof fn === 'function' ? fn.bind(globalThis.performance) : unimplemented(name);
}

export const performance = {
  now: boundOrUnimplemented('now'),
  mark: boundOrUnimplemented('mark'),
  measure: boundOrUnimplemented('measure'),
  clearMarks: boundOrUnimplemented('clearMarks'),
  timeOrigin: globalThis.performance.timeOrigin,
  nodeTiming: {},
  eventLoopUtilization: unimplemented('eventLoopUtilization'),
  timerify: unimplemented('timerify'),
};

export const PerformanceObserver = globalThis.PerformanceObserver;
export const constants = {};
export const monitorEventLoopDelay = unimplemented('monitorEventLoopDelay');

export default { performance, PerformanceObserver, constants, monitorEventLoopDelay };
