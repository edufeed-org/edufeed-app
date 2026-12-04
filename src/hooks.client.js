import { installPerfRecorder } from '$lib/perf/perf-recorder.js';

// Opt-in per device (localStorage perf=1): must run before the first relay socket opens.
try {
  if (localStorage.getItem('perf') === '1') installPerfRecorder();
} catch {
  // storage blocked: no recorder
}
